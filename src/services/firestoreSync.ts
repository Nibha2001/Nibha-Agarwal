import type { User } from 'firebase/auth';
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  BioDockProject,
  CollaboratorPresence,
  DockingRun,
  ResidueAnnotation,
} from '../types/biodock.ts';
import { createSeedProject, PROTEIN_TARGETS } from '../data/presets.ts';
import { db, handleFirestoreError, OperationType } from '../firebase.ts';

function sanitizeId(raw: string, fallback = 'BIODOCK-6LU7'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned.length >= 2 ? cleaned : fallback;
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export interface CloudProjectSummary {
  id: string;
  name: string;
  role: string;
  lastActiveAt: string;
}

export async function upsertUserProfile(user: User, role: string): Promise<void> {
  const path = `users/${user.uid}`;
  const validRole = ['Student', 'Lab Partner', 'TA / Mentor', 'PI'].includes(role)
    ? role
    : 'Student';
  const safeDisplayName = (
    user.displayName?.trim() ||
    user.email?.split('@')[0]?.trim() ||
    'Researcher'
  ).slice(0, 64);
  const safeEmail = (user.email?.trim() || 'user@example.com').slice(0, 160);
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName: safeDisplayName,
        email: safeEmail,
        role: validRole,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName: safeDisplayName,
        role: validRole,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function joinOrInitializeCloudProject(
  rawProjectId: string,
  user: User,
  displayName: string
): Promise<void> {
  const projectId = sanitizeId(rawProjectId);
  const projectPath = `projects/${projectId}`;
  const memberPath = `projects/${projectId}/members/${user.uid}`;

  try {
    const projRef = doc(db, 'projects', projectId);
    const projSnap = await getDoc(projRef);
    const safeName = (
      displayName.trim() ||
      user.displayName?.trim() ||
      user.email?.split('@')[0]?.trim() ||
      'Researcher'
    ).slice(0, 64);

    if (!projSnap.exists()) {
      const seed = createSeedProject(projectId);
      const batch = writeBatch(db);

      batch.set(projRef, {
        id: projectId,
        ownerId: user.uid,
        name: seed.name.slice(0, 120),
        description: seed.description.slice(0, 500),
        targetId: seed.targetId,
        customSequence: seed.customSequence.slice(0, 1500),
        sequenceMode: seed.sequenceMode,
        variantSequence: seed.variantSequence.slice(0, 1500),
        selectedLigandId: seed.selectedLigandId,
        selectedResidueIndex: seed.selectedResidueIndex ?? 0,
        allowRoomJoin: true,
        dockingParams: seed.dockingParams,
        checkpoints: seed.checkpoints.slice(0, 10),
        updatedBy: safeName,
        version: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const memberRef = doc(db, 'projects', projectId, 'members', user.uid);
      batch.set(memberRef, {
        uid: user.uid,
        projectId,
        projectName: seed.name.slice(0, 120),
        displayName: safeName,
        role: 'Owner',
        activeTab: 'pipeline',
        selectedResidue: seed.selectedResidueIndex ?? 0,
        lastActiveAt: serverTimestamp(),
      });

      await batch.commit();
      return;
    }

    const projData = projSnap.data();
    const memberRef = doc(db, 'projects', projectId, 'members', user.uid);
    const memberSnap = await getDoc(memberRef);

    if (!memberSnap.exists()) {
      const memberRole = projData.ownerId === user.uid ? 'Owner' : 'Collaborator';
      await setDoc(memberRef, {
        uid: user.uid,
        projectId,
        projectName: String(projData.name || projectId).slice(0, 120),
        displayName: safeName,
        role: memberRole,
        activeTab: 'pipeline',
        selectedResidue: Number(projData.selectedResidueIndex || 0),
        lastActiveAt: serverTimestamp(),
      });
    } else {
      await updateDoc(memberRef, {
        displayName: safeName,
        lastActiveAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${projectPath} | ${memberPath}`);
  }
}

export function subscribeToCloudWorkspace(
  rawProjectId: string,
  onProjectUpdate: (partial: Partial<BioDockProject>) => void,
  onPresenceUpdate: (members: CollaboratorPresence[]) => void,
  onDockingRunsUpdate: (runs: DockingRun[]) => void,
  onAnnotationsUpdate: (annotations: ResidueAnnotation[]) => void,
  onError: (err: Error) => void
): () => void {
  const projectId = sanitizeId(rawProjectId);

  const projRef = doc(db, 'projects', projectId);
  const unsubProj = onSnapshot(
    projRef,
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data({ serverTimestamps: 'estimate' });
      onProjectUpdate({
        id: d.id,
        name: d.name,
        description: d.description,
        targetId: d.targetId,
        customSequence: d.customSequence,
        sequenceMode: d.sequenceMode,
        variantSequence: d.variantSequence,
        selectedLigandId: d.selectedLigandId,
        selectedResidueIndex: d.selectedResidueIndex === 0 ? null : d.selectedResidueIndex,
        dockingParams: d.dockingParams,
        checkpoints: d.checkpoints || [],
        updatedBy: d.updatedBy,
        updatedAt: toIsoString(d.updatedAt),
        version: d.version || 1,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `projects/${projectId}`);
      } catch (e) {
        onError(e as Error);
      }
    }
  );

  const membersQ = query(collection(db, 'projects', projectId, 'members'), limit(25));
  const unsubMembers = onSnapshot(
    membersQ,
    (snap) => {
      const list: CollaboratorPresence[] = snap.docs.map((docSnap) => {
        const d = docSnap.data({ serverTimestamps: 'estimate' });
        return {
          clientId: d.uid,
          name: d.displayName,
          role: d.role,
          activeTab: d.activeTab || 'pipeline',
          selectedResidue: d.selectedResidue > 0 ? d.selectedResidue : null,
          joinedAt: toIsoString(d.lastActiveAt),
        };
      });
      onPresenceUpdate(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, `projects/${projectId}/members`);
      } catch (e) {
        onError(e as Error);
      }
    }
  );

  const runsQ = query(
    collection(db, 'projects', projectId, 'dockingRuns'),
    orderBy('createdAt', 'desc'),
    limit(25)
  );
  const unsubRuns = onSnapshot(
    runsQ,
    (snap) => {
      const runs: DockingRun[] = snap.docs.map((docSnap) => {
        const d = docSnap.data({ serverTimestamps: 'estimate' });
        return {
          id: d.id,
          timestamp: toIsoString(d.createdAt),
          author: d.author,
          targetId: d.targetId,
          ligandId: d.ligandId,
          ligandName: d.ligandName,
          affinityKcalMol: d.affinityKcalMol,
          estimatedKiNm: d.estimatedKiNm,
          hBondCount: d.hBondCount,
          hydrophobicContacts: d.hydrophobicContacts,
          stericClashScore: d.stericClashScore,
          lipinskiViolations: d.lipinskiViolations,
          gridRadiusA: d.gridRadiusA,
          exhaustiveness: d.exhaustiveness,
          poseOffset: d.poseOffset,
          interactedResidues: d.interactedResidues || [],
        };
      });
      onDockingRunsUpdate(runs);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, `projects/${projectId}/dockingRuns`);
      } catch (e) {
        onError(e as Error);
      }
    }
  );

  const annQ = query(
    collection(db, 'projects', projectId, 'annotations'),
    orderBy('createdAt', 'desc'),
    limit(50)
  );
  const unsubAnn = onSnapshot(
    annQ,
    (snap) => {
      const list: ResidueAnnotation[] = snap.docs.map((docSnap) => {
        const d = docSnap.data({ serverTimestamps: 'estimate' });
        return {
          id: d.id,
          residueIndex: d.residueIndex,
          residueLabel: d.residueLabel,
          author: d.author,
          category: d.category,
          note: d.note,
          createdAt: toIsoString(d.createdAt),
        };
      });
      onAnnotationsUpdate(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, `projects/${projectId}/annotations`);
      } catch (e) {
        onError(e as Error);
      }
    }
  );

  return () => {
    unsubProj();
    unsubMembers();
    unsubRuns();
    unsubAnn();
  };
}

export async function updateCloudProjectScientificFields(
  rawProjectId: string,
  patch: Partial<BioDockProject>,
  updatedBy: string,
  nextVersion: number
): Promise<void> {
  const projectId = sanitizeId(rawProjectId);
  const path = `projects/${projectId}`;

  const payload: Record<string, unknown> = {
    updatedBy: updatedBy.slice(0, 64) || 'Researcher',
    version: Math.max(1, Math.round(nextVersion)),
    updatedAt: serverTimestamp(),
  };

  if (patch.targetId !== undefined) payload.targetId = sanitizeId(patch.targetId);
  if (patch.customSequence !== undefined) {
    payload.customSequence = patch.customSequence.slice(0, 1500) || 'A';
  }
  if (patch.sequenceMode !== undefined) payload.sequenceMode = patch.sequenceMode;
  if (patch.variantSequence !== undefined) {
    payload.variantSequence = patch.variantSequence.slice(0, 1500);
  }
  if (patch.selectedLigandId !== undefined) {
    payload.selectedLigandId = sanitizeId(patch.selectedLigandId);
  }
  if (patch.selectedResidueIndex !== undefined) {
    payload.selectedResidueIndex = patch.selectedResidueIndex ?? 0;
  }
  if (patch.dockingParams !== undefined) {
    payload.dockingParams = {
      pH: Number(patch.dockingParams.pH),
      saltMolarity: Number(patch.dockingParams.saltMolarity),
      gridRadiusA: Number(patch.dockingParams.gridRadiusA),
      exhaustiveness: Math.round(patch.dockingParams.exhaustiveness),
      pocketSeparation: Number(patch.dockingParams.pocketSeparation),
    };
  }
  if (patch.checkpoints !== undefined) {
    payload.checkpoints = patch.checkpoints.slice(0, 10);
  }

  try {
    await updateDoc(doc(db, 'projects', projectId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveCloudDockingRun(
  rawProjectId: string,
  run: DockingRun,
  user: User
): Promise<void> {
  const projectId = sanitizeId(rawProjectId);
  const runId = sanitizeId(run.id, `run-${Date.now().toString(36)}`);
  const path = `projects/${projectId}/dockingRuns/${runId}`;

  try {
    await setDoc(doc(db, 'projects', projectId, 'dockingRuns', runId), {
      id: runId,
      authorId: user.uid,
      author: (run.author.trim() || 'Researcher').slice(0, 64),
      targetId: sanitizeId(run.targetId),
      ligandId: sanitizeId(run.ligandId),
      ligandName: (run.ligandName.trim() || 'Ligand').slice(0, 120),
      affinityKcalMol: Number(run.affinityKcalMol),
      estimatedKiNm: Number(run.estimatedKiNm),
      hBondCount: Math.max(0, Math.min(50, Math.round(run.hBondCount))),
      hydrophobicContacts: Math.max(0, Math.min(100, Math.round(run.hydrophobicContacts))),
      stericClashScore: Number(run.stericClashScore),
      lipinskiViolations: Math.max(0, Math.min(4, Math.round(run.lipinskiViolations))),
      gridRadiusA: Number(run.gridRadiusA),
      exhaustiveness: Math.max(1, Math.min(32, Math.round(run.exhaustiveness))),
      poseOffset: run.poseOffset.slice(0, 3).map((v) => Number(v)),
      interactedResidues: run.interactedResidues.slice(0, 32).map((v) => Math.round(v)),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveCloudAnnotation(
  rawProjectId: string,
  ann: ResidueAnnotation,
  user: User
): Promise<void> {
  const projectId = sanitizeId(rawProjectId);
  const annId = sanitizeId(ann.id, `ann-${Date.now().toString(36)}`);
  const path = `projects/${projectId}/annotations/${annId}`;

  try {
    await setDoc(doc(db, 'projects', projectId, 'annotations', annId), {
      id: annId,
      authorId: user.uid,
      author: (ann.author.trim() || 'Researcher').slice(0, 64),
      residueIndex: Math.max(1, Math.min(2000, Math.round(ann.residueIndex))),
      residueLabel: (ann.residueLabel.trim() || 'Res1').slice(0, 32),
      category: ann.category,
      note: (ann.note.trim() || 'Note').slice(0, 600),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCloudMemberPresence(
  rawProjectId: string,
  user: User,
  projectName: string,
  displayName: string,
  activeTab: string,
  selectedResidue: number | null
): Promise<void> {
  const projectId = sanitizeId(rawProjectId);
  const path = `projects/${projectId}/members/${user.uid}`;
  try {
    await updateDoc(doc(db, 'projects', projectId, 'members', user.uid), {
      projectName: projectName.slice(0, 120) || projectId,
      displayName: displayName.slice(0, 64) || 'Researcher',
      activeTab: activeTab.slice(0, 32),
      selectedResidue: selectedResidue ?? 0,
      lastActiveAt: serverTimestamp(),
    });
  } catch {
    // Ignore transient presence race before member doc creation finishes
  }
}

export async function createNewCloudProject(
  name: string,
  targetId: string,
  user: User,
  displayName: string
): Promise<string> {
  const newId = sanitizeId(`BIODOCK-${Math.random().toString(36).slice(2, 7).toUpperCase()}`);
  const target = PROTEIN_TARGETS.find((t) => t.id === targetId) || PROTEIN_TARGETS[0];
  const seed = createSeedProject(newId);
  const safeName = (displayName || user.displayName || 'Researcher').slice(0, 64);

  const variantSeq = target.knownResistanceMutation
    ? target.sequence.slice(0, target.knownResistanceMutation.position - 1) +
      target.knownResistanceMutation.mutant +
      target.sequence.slice(target.knownResistanceMutation.position)
    : target.sequence;

  try {
    const batch = writeBatch(db);
    const projRef = doc(db, 'projects', newId);
    batch.set(projRef, {
      id: newId,
      ownerId: user.uid,
      name: (name || `${target.pdbId} Discovery Pipeline`).slice(0, 120),
      description: target.notes.slice(0, 500),
      targetId: target.id,
      customSequence: target.sequence.slice(0, 1500),
      sequenceMode: 'protein',
      variantSequence: variantSeq.slice(0, 1500),
      selectedLigandId: target.defaultLigandId,
      selectedResidueIndex: target.activeSiteResidues[0] ?? 1,
      allowRoomJoin: true,
      dockingParams: seed.dockingParams,
      checkpoints: seed.checkpoints.slice(0, 10),
      updatedBy: safeName,
      version: 1,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const memberRef = doc(db, 'projects', newId, 'members', user.uid);
    batch.set(memberRef, {
      uid: user.uid,
      projectId: newId,
      projectName: (name || `${target.pdbId} Discovery Pipeline`).slice(0, 120),
      displayName: safeName,
      role: 'Owner',
      activeTab: 'pipeline',
      selectedResidue: target.activeSiteResidues[0] ?? 1,
      lastActiveAt: serverTimestamp(),
    });

    await batch.commit();
    return newId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `projects/${newId}`);
  }
}

export async function listUserCloudWorkspaces(user: User): Promise<CloudProjectSummary[]> {
  try {
    const q = query(
      collectionGroup(db, 'members'),
      where('uid', '==', user.uid),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        id: d.projectId,
        name: d.projectName || d.projectId,
        role: d.role,
        lastActiveAt: toIsoString(d.lastActiveAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'members');
  }
}
