import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Circle,
  Loader2,
  LogIn,
  Play,
  Share2,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  BioDockProject,
  CollaboratorPresence,
  ResidueAnnotation,
  ResidueCoord,
  SequenceInputMode,
} from './types/biodock.ts';
import { createSeedProject, LIGAND_COMPOUNDS, PROTEIN_TARGETS } from './data/presets.ts';
import {
  alignProteinSequences,
  evaluateLipinskiAndVeber,
  generateProteinStructure,
  parsePdbToResidues,
  runVirtualDocking,
} from './utils/bioinformatics.ts';
import { auth, googleProvider } from './firebase.ts';
import {
  createNewCloudProject,
  joinOrInitializeCloudProject,
  listUserCloudWorkspaces,
  saveCloudAnnotation,
  saveCloudDockingRun,
  subscribeToCloudWorkspace,
  updateCloudMemberPresence,
  updateCloudProjectScientificFields,
  upsertUserProfile,
} from './services/firestoreSync.ts';
import { ProteinViewer3D } from './components/ProteinViewer3D.tsx';
import { DrugLikenessRadarChart } from './components/SequenceCharts.tsx';
import { SequenceLabPanel } from './components/SequenceLabPanel.tsx';
import { CollaborationPanel } from './components/CollaborationPanel.tsx';
import { InfoTooltip } from './components/InfoTooltip.tsx';

type WorkspaceTab = 'pipeline' | 'sequence' | 'docking' | 'collaborate';

interface UnifiedProjectSummary {
  id: string;
  name: string;
  subtitle: string;
}

function getInitialProjectId(): string {
  const params = new URLSearchParams(window.location.search);
  return params.get('project') || 'BIODOCK-6LU7';
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('pipeline');
  const [projectId, setProjectId] = useState<string>(getInitialProjectId);
  const [project, setProject] = useState<BioDockProject>(() => createSeedProject(getInitialProjectId()));
  const [presence, setPresence] = useState<CollaboratorPresence[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [firestoreConnected, setFirestoreConnected] = useState(false);
  const [savedProjects, setSavedProjects] = useState<UnifiedProjectSummary[]>([]);
  const [customPdbResidues, setCustomPdbResidues] = useState<ResidueCoord[] | null>(null);
  const [customPdbTitle, setCustomPdbTitle] = useState<string | null>(null);
  const [isDockingAnimating, setIsDockingAnimating] = useState(false);
  const [copiedBanner, setCopiedBanner] = useState(false);

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [cloudError, setCloudError] = useState<Error | null>(null);

  const [userName, setUserName] = useState<string>(() => {
    return localStorage.getItem('biodock_user_name') || 'Molecular Bio Student';
  });
  const [userRole, setUserRole] = useState<string>(() => {
    return localStorage.getItem('biodock_user_role') || 'Student';
  });

  if (cloudError) {
    throw cloudError; // Forward async Firestore listener errors to ErrorBoundary
  }

  const wsRef = useRef<WebSocket | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const dockingAnimTimerRef = useRef<number | null>(null);
  const cloudInitPromiseRef = useRef<Promise<void> | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;

  useEffect(() => {
    return () => {
      if (dockingAnimTimerRef.current) {
        clearTimeout(dockingAnimTimerRef.current);
      }
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        const preferred = localStorage.getItem('biodock_user_name');
        if (!preferred && user.displayName) {
          setUserName(user.displayName);
          localStorage.setItem('biodock_user_name', user.displayName);
        }
        void upsertUserProfile(user, userRole).catch((err) => setCloudError(err as Error));
      } else {
        setFirestoreConnected(false);
      }
    });
    return unsub;
  }, [userRole]);

  const fetchSavedProjects = useCallback(async () => {
    if (firebaseUser) {
      try {
        const cloudList = await listUserCloudWorkspaces(firebaseUser);
        setSavedProjects(
          cloudList.map((c) => ({
            id: c.id,
            name: c.name,
            subtitle: `Cloud Firestore · ${c.role}`,
          }))
        );
        return;
      } catch (err) {
        setCloudError(err as Error);
        return;
      }
    }
    try {
      const res = await fetch('/api/projects');
      if (res.ok) {
        const data = (await res.json()) as {
          projects: Array<{
            id: string;
            name: string;
            version: number;
            runsCount: number;
            annotationsCount: number;
          }>;
        };
        setSavedProjects(
          (data.projects || []).map((p) => ({
            id: p.id,
            name: p.name,
            subtitle: `v${p.version} · ${p.runsCount} runs · ${p.annotationsCount} notes`,
          }))
        );
      }
    } catch {
      // Non-fatal network fetch error
    }
  }, [firebaseUser]);

  // Firestore Cloud Sync subscription (only when authReady && firebaseUser)
  useEffect(() => {
    if (!authReady || !firebaseUser) {
      cloudInitPromiseRef.current = null;
      return;
    }

    let cancelled = false;
    let unsubFirestore: (() => void) | null = null;

    const initFirestoreRoom = async () => {
      try {
        await joinOrInitializeCloudProject(projectId, firebaseUser, userName);
        if (cancelled) return;

        unsubFirestore = subscribeToCloudWorkspace(
          projectId,
          (partial) => {
            setFirestoreConnected(true);
            setProject((prev) => ({
              ...prev,
              ...partial,
            }));
          },
          (members) => {
            setPresence(members);
          },
          (runs) => {
            setProject((prev) => ({ ...prev, dockingHistory: runs }));
          },
          (annotations) => {
            setProject((prev) => ({ ...prev, annotations }));
          },
          (err) => {
            setCloudError(err);
          }
        );

        void fetchSavedProjects();
      } catch (err) {
        if (!cancelled) setCloudError(err as Error);
      }
    };

    const initPromise = initFirestoreRoom();
    cloudInitPromiseRef.current = initPromise;

    return () => {
      cancelled = true;
      cloudInitPromiseRef.current = null;
      if (unsubFirestore) unsubFirestore();
    };
  }, [authReady, firebaseUser, projectId, userName, fetchSavedProjects]);

  // Local WebSocket room fallback when not signed into Firebase Auth
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('project', projectId);
    window.history.replaceState({}, '', url.toString());

    if (!authReady || firebaseUser) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
      return;
    }

    let disposed = false;
    let reconnectTimer = 0;

    const connectWs = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws?projectId=${encodeURIComponent(
        projectId
      )}&name=${encodeURIComponent(userName)}&role=${encodeURIComponent(userRole)}`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        setWsConnected(true);
        void fetchSavedProjects();
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            type: string;
            project?: BioDockProject;
            presence?: CollaboratorPresence[];
          };
          if (msg.type === 'project:init' && msg.project) {
            setProject(msg.project);
            if (msg.presence) setPresence(msg.presence);
          } else if (msg.type === 'project:synced' && msg.project) {
            setProject(msg.project);
          } else if (msg.type === 'presence:update' && msg.presence) {
            setPresence(msg.presence);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setWsConnected(false);
        wsRef.current = null;
        reconnectTimer = window.setTimeout(connectWs, 1800);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connectWs();

    return () => {
      disposed = true;
      clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [authReady, firebaseUser, projectId, userName, userRole, fetchSavedProjects]);

  // Update presence on tab or residue selection change
  useEffect(() => {
    if (firebaseUser) {
      void updateCloudMemberPresence(
        projectId,
        firebaseUser,
        projectRef.current.name,
        userName,
        activeTab,
        project.selectedResidueIndex
      );
      return;
    }
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'presence:cursor',
          activeTab,
          selectedResidue: project.selectedResidueIndex,
          name: userName,
        })
      );
    }
  }, [firebaseUser, projectId, activeTab, project.selectedResidueIndex, userName]);

  const syncProjectPatch = useCallback(
    (patch: Partial<BioDockProject>, debounceMs = 0) => {
      const nextVersion = projectRef.current.version + 1;
      setProject((prev) => ({
        ...prev,
        ...patch,
        updatedAt: new Date().toISOString(),
        updatedBy: userName,
        version: prev.version + 1,
      }));

      if (firebaseUser) {
        const pushCloud = () => {
          void updateCloudProjectScientificFields(projectId, patch, userName, nextVersion).catch(
            (err) => setCloudError(err as Error)
          );
        };
        if (debounceMs > 0) {
          if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = window.setTimeout(pushCloud, debounceMs);
        } else {
          pushCloud();
        }
        return;
      }

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'project:update', patch }));
      } else {
        void fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
      }
    },
    [firebaseUser, projectId, userName]
  );

  const activeTarget = useMemo(
    () => PROTEIN_TARGETS.find((t) => t.id === project.targetId) || PROTEIN_TARGETS[0],
    [project.targetId]
  );

  const activeLigand = useMemo(
    () => LIGAND_COMPOUNDS.find((l) => l.id === project.selectedLigandId) || LIGAND_COMPOUNDS[0],
    [project.selectedLigandId]
  );

  const residues = useMemo(() => {
    if (customPdbResidues && customPdbResidues.length > 0) {
      return customPdbResidues;
    }
    return generateProteinStructure(activeTarget, project.customSequence);
  }, [activeTarget, project.customSequence, customPdbResidues]);

  const alignment = useMemo(
    () => alignProteinSequences(project.customSequence, project.variantSequence),
    [project.customSequence, project.variantSequence]
  );

  const mutationPositions = useMemo(
    () => alignment.mutations.map((m) => m.position),
    [alignment.mutations]
  );

  const lipinskiEval = useMemo(() => evaluateLipinskiAndVeber(activeLigand), [activeLigand]);

  const latestRun = project.dockingHistory[0] ?? null;

  const handleSignInGoogle = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      console.error('Google Sign-In failed:', err);
    }
  };

  const handleSignOutGoogle = async () => {
    try {
      await signOut(auth);
    } catch (err) {
      console.error('Sign-Out failed:', err);
    }
  };

  const handleSelectTarget = (targetId: string) => {
    const t = PROTEIN_TARGETS.find((item) => item.id === targetId);
    if (!t) return;
    setCustomPdbResidues(null);
    setCustomPdbTitle(null);
    const variantSeq = t.knownResistanceMutation
      ? t.sequence.slice(0, t.knownResistanceMutation.position - 1) +
        t.knownResistanceMutation.mutant +
        t.sequence.slice(t.knownResistanceMutation.position)
      : t.sequence;

    syncProjectPatch({
      targetId: t.id,
      customSequence: t.sequence,
      variantSequence: variantSeq,
      sequenceMode: 'protein',
      selectedLigandId: t.defaultLigandId,
      selectedResidueIndex: t.activeSiteResidues[0] ?? 1,
    });
  };

  const handleRunDocking = async () => {
    if (dockingAnimTimerRef.current) {
      clearTimeout(dockingAnimTimerRef.current);
    }
    setIsDockingAnimating(true);

    if (activeTab === 'sequence' || activeTab === 'collaborate') {
      setActiveTab('docking');
    }

    const run = runVirtualDocking(
      activeTarget,
      residues,
      activeLigand,
      project.dockingParams,
      userName
    );
    const stage4NeedsUpdate = project.checkpoints.some(
      (cp) => cp.id === 'stage-4' && !cp.completed
    );
    const updatedCheckpoints = stage4NeedsUpdate
      ? project.checkpoints.map((cp) =>
          cp.id === 'stage-4' && !cp.completed
            ? {
                ...cp,
                completed: true,
                completedBy: userName,
                completedAt: new Date().toISOString(),
              }
            : cp
        )
      : project.checkpoints;

    if (firebaseUser) {
      setProject((prev) => ({
        ...prev,
        dockingHistory: [run, ...prev.dockingHistory.filter((r) => r.id !== run.id)].slice(0, 25),
      }));

      if (stage4NeedsUpdate) {
        syncProjectPatch({ checkpoints: updatedCheckpoints });
      }

      try {
        if (cloudInitPromiseRef.current) {
          await cloudInitPromiseRef.current;
        }
        await saveCloudDockingRun(projectId, run, firebaseUser);
      } catch (err) {
        setCloudError(err as Error);
      }
    } else {
      syncProjectPatch({
        dockingHistory: [run, ...project.dockingHistory].slice(0, 25),
        ...(stage4NeedsUpdate ? { checkpoints: updatedCheckpoints } : {}),
      });
    }

    dockingAnimTimerRef.current = window.setTimeout(() => {
      setIsDockingAnimating(false);
      dockingAnimTimerRef.current = null;
    }, 1100);
  };

  const handleToggleCheckpoint = (checkpointId: string) => {
    const next = project.checkpoints.map((cp) => {
      if (cp.id !== checkpointId) return cp;
      const nowDone = !cp.completed;
      return {
        ...cp,
        completed: nowDone,
        completedBy: nowDone ? userName : undefined,
        completedAt: nowDone ? new Date().toISOString() : undefined,
      };
    });
    syncProjectPatch({ checkpoints: next });
  };

  const handleCreateProject = async (name: string, targetId: string) => {
    if (firebaseUser) {
      try {
        const newId = await createNewCloudProject(name, targetId, firebaseUser, userName);
        setCustomPdbResidues(null);
        setCustomPdbTitle(null);
        setProjectId(newId);
        void fetchSavedProjects();
      } catch (err) {
        setCloudError(err as Error);
      }
      return;
    }
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, targetId, author: userName }),
      });
      if (res.ok) {
        const data = (await res.json()) as { project: BioDockProject };
        setCustomPdbResidues(null);
        setCustomPdbTitle(null);
        setProjectId(data.project.id);
        setProject(data.project);
        void fetchSavedProjects();
      }
    } catch {
      // Ignore error
    }
  };

  const handleAddAnnotation = (ann: Omit<ResidueAnnotation, 'id' | 'createdAt'>) => {
    const newAnn: ResidueAnnotation = {
      ...ann,
      id: `ann-${Date.now().toString(36)}`,
      createdAt: new Date().toISOString(),
    };
    const updatedCheckpoints = project.checkpoints.map((cp) =>
      cp.id === 'stage-5' && !cp.completed
        ? {
            ...cp,
            completed: true,
            completedBy: userName,
            completedAt: new Date().toISOString(),
          }
        : cp
    );

    if (firebaseUser) {
      void saveCloudAnnotation(projectId, newAnn, firebaseUser).catch((err) =>
        setCloudError(err as Error)
      );
      syncProjectPatch({ checkpoints: updatedCheckpoints });
    } else {
      syncProjectPatch({
        annotations: [newAnn, ...project.annotations].slice(0, 60),
        checkpoints: updatedCheckpoints,
      });
    }
  };

  const handleShareQuick = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedBanner(true);
      window.setTimeout(() => setCopiedBanner(false), 2000);
    } catch {
      setActiveTab('collaborate');
    }
  };

  const completedStages = project.checkpoints.filter((c) => c.completed).length;
  const isCloudSynced = firebaseUser ? firestoreConnected : wsConnected;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: Single row, 3 zones separated by gap-8 */}
      <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-8">
        {/* Zone 1: Single-element brand wordmark */}
        <a
          href={`/?project=${encodeURIComponent(project.id)}`}
          className="text-xl font-display font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          BioDock
        </a>

        {/* Zone 2: 4 clean single-line text nav links */}
        <nav className="flex items-center gap-6 overflow-x-auto">
          {(
            [
              ['pipeline', 'Pipeline'],
              ['sequence', 'Sequence Lab'],
              ['docking', '3D Docking'],
              ['collaborate', 'Team Sync'],
            ] as Array<[WorkspaceTab, string]>
          ).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`text-sm font-medium pb-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab
                  ? 'border-cyan-600 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        {/* Zone 3: 1 Primary CTA button */}
        <div className="shrink-0">
          {firebaseUser ? (
            <button
              type="button"
              onClick={handleShareQuick}
              className="flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Share2 className="w-3.5 h-3.5" />
              {copiedBanner ? 'Link Copied' : 'Share Sync'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSignInGoogle()}
              className="flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-cyan-600 rounded-lg hover:bg-cyan-700 transition-colors whitespace-nowrap shrink-0"
            >
              <LogIn className="w-3.5 h-3.5" />
              Sign in to Cloud
            </button>
          )}
        </div>
      </header>

      {/* Top Instrument Telemetry Ribbon (36px - 44px) */}
      <div className="bg-slate-100 border-b border-slate-200 px-6 py-2 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-slate-700">
          <span className="font-semibold text-slate-900">{project.name}</span>
          <span aria-hidden="true" className="text-slate-400">
            ·
          </span>
          <span className="font-mono text-slate-600">
            {customPdbTitle || `PDB ${activeTarget.pdbId}`} · {residues.length} aa ·{' '}
            {activeTarget.resolution}
          </span>
          <span aria-hidden="true" className="text-slate-400">
            ·
          </span>
          <span className="font-mono text-slate-600">
            Journey {completedStages}/{project.checkpoints.length}
          </span>
        </div>

        <div className="flex items-center gap-4 font-mono text-[11px]">
          <span className="text-slate-600">
            Room {project.id} · v{project.version} · {presence.length} online
          </span>
          <span className={isCloudSynced ? 'text-emerald-700' : 'text-amber-700'}>
            {firebaseUser
              ? isCloudSynced
                ? '● Firestore Synced'
                : '▲ Syncing Cloud'
              : isCloudSynced
              ? '● Local Room Synced'
              : '▲ Reconnecting'}
          </span>
        </div>
      </div>

      {/* Main Asymmetric Split Console */}
      <div className="flex-1 flex flex-col lg:flex-row">
        {/* Left Control & Bioinformatic Journey Column (340px) */}
        <aside className="w-full lg:w-[340px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 p-5 flex flex-col gap-6">
          {/* Section 1: Target & Ligand Configuration */}
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Molecular Target &amp; Ligand</h2>
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="target-select" className="text-xs font-medium text-slate-600">
                Protein Target Structure
              </label>
              <select
                id="target-select"
                value={project.targetId}
                onChange={(e) => handleSelectTarget(e.target.value)}
                className="w-full text-xs px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-slate-900 focus:outline-none focus:border-cyan-600"
              >
                {PROTEIN_TARGETS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.pdbId} — {t.name}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 leading-snug">{activeTarget.activeSiteLabel}</p>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="ligand-select" className="text-xs font-medium text-slate-600">
                Candidate Small Molecule
              </label>
              <select
                id="ligand-select"
                value={project.selectedLigandId}
                onChange={(e) => syncProjectPatch({ selectedLigandId: e.target.value })}
                className="w-full text-xs px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-slate-900 focus:outline-none focus:border-cyan-600"
              >
                {LIGAND_COMPOUNDS.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.formula})
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 leading-snug">{activeLigand.mechanism}</p>
            </div>
          </section>

          <hr className="border-slate-200" />

          {/* Section 2: Assay & Docking Parameters */}
          <section className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold text-slate-900">Assay &amp; Docking Parameters</h2>

            <div className="flex flex-col gap-1">
              <div className="flex justify-between items-center text-xs">
                <span className="inline-flex items-center gap-1.5 text-slate-600">
                  Buffer pH
                  <InfoTooltip
                    title="Buffer pH"
                    description="Controls the protonation state of ionizable side chains (His, Cys, Asp, Glu, Lys, Arg) and ligand polar groups, shifting hydrogen bonding and pocket electrostatics."
                    impactNote="Model impact: Optimal near pH 7.4; deviations add a +0.24 kcal/mol/pH penalty to ΔG and update net protein charge."
                  />
                </span>
                <span className="font-mono tabular-nums font-medium text-slate-900">
                  {project.dockingParams.pH.toFixed(1)}
                </span>
              </div>
              <input
                type="range"
                aria-label="Buffer pH"
                min={2.0}
                max={12.0}
                step={0.1}
                value={project.dockingParams.pH}
                onChange={(e) =>
                  syncProjectPatch(
                    {
                      dockingParams: {
                        ...project.dockingParams,
                        pH: parseFloat(e.target.value),
                      },
                    },
                    1000
                  )
                }
                className="w-full accent-cyan-600 cursor-pointer"
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex justify-between items-center text-xs">
                <span className="inline-flex items-center gap-1.5 text-slate-600">
                  Ionic Strength (NaCl)
                  <InfoTooltip
                    title="Ionic Strength (NaCl)"
                    description="Dissolved Na⁺ and Cl⁻ ions screen long-range electrostatic interactions and salt bridges between the ligand and charged pocket residues (Debye–Hückel screening)."
                    impactNote="Model impact: Physiological 0.15 M minimizes screening loss; deviations add +0.45 kcal/mol per M difference to ΔG."
                    panelOffsetClass="-left-24"
                  />
                </span>
                <span className="font-mono tabular-nums font-medium text-slate-900">
                  {project.dockingParams.saltMolarity.toFixed(2)} M
                </span>
              </div>
              <input
                type="range"
                aria-label="Ionic Strength"
                min={0}
                max={0.5}
                step={0.05}
                value={project.dockingParams.saltMolarity}
                onChange={(e) =>
                  syncProjectPatch(
                    {
                      dockingParams: {
                        ...project.dockingParams,
                        saltMolarity: parseFloat(e.target.value),
                      },
                    },
                    1000
                  )
                }
                className="w-full accent-cyan-600 cursor-pointer"
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex justify-between items-center text-xs">
                <span className="inline-flex items-center gap-1.5 text-slate-600">
                  Grid Box Radius
                  <InfoTooltip
                    title="Grid Box Radius (Å)"
                    description="Sets the 3D conformational search radius around the active-site pocket. Too small a box clips valid poses; overly large boxes dilute sampling into off-target regions."
                    impactNote="Model impact: Ideal window 8–20 Å; <8 Å adds +1.10 kcal/mol confinement penalty and >20 Å adds +0.35 kcal/mol."
                    panelOffsetClass="-left-16"
                  />
                </span>
                <span className="font-mono tabular-nums font-medium text-slate-900">
                  {project.dockingParams.gridRadiusA} Å
                </span>
              </div>
              <input
                type="range"
                aria-label="Grid Box Radius"
                min={6}
                max={24}
                step={1}
                value={project.dockingParams.gridRadiusA}
                onChange={(e) =>
                  syncProjectPatch(
                    {
                      dockingParams: {
                        ...project.dockingParams,
                        gridRadiusA: parseInt(e.target.value, 10),
                      },
                    },
                    1000
                  )
                }
                className="w-full accent-cyan-600 cursor-pointer"
              />
            </div>

            <button
              type="button"
              disabled={isDockingAnimating}
              onClick={() => void handleRunDocking()}
              className="mt-1 w-full flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-cyan-600 rounded-lg hover:bg-cyan-700 disabled:bg-cyan-700/80 disabled:cursor-wait transition-colors whitespace-nowrap shrink-0"
            >
              {isDockingAnimating ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Docking Pose...
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  Run Virtual Docking
                </>
              )}
            </button>
            {latestRun && (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-900 truncate">
                    {latestRun.ligandName}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500 shrink-0">
                    {latestRun.ligandId === activeLigand.id && latestRun.targetId === activeTarget.id
                      ? 'Current'
                      : 'Prev. pose'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                  <div className="bg-white border border-slate-200 rounded px-2 py-1">
                    <div className="text-[10px] font-sans text-slate-500">ΔG Affinity</div>
                    <div className="font-semibold text-cyan-800">
                      {latestRun.affinityKcalMol.toFixed(2)} kcal/mol
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded px-2 py-1">
                    <div className="text-[10px] font-sans text-slate-500">Est. Ki</div>
                    <div className="font-semibold text-slate-900">
                      {latestRun.estimatedKiNm.toLocaleString()} nM
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded px-2 py-1">
                    <div className="text-[10px] font-sans text-slate-500">H-Bonds / Hyd.</div>
                    <div className="font-semibold text-slate-900">
                      {latestRun.hBondCount} / {latestRun.hydrophobicContacts}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded px-2 py-1">
                    <div className="text-[10px] font-sans text-slate-500">Clash Score</div>
                    <div className="font-semibold text-slate-900">
                      {latestRun.stericClashScore.toFixed(2)}
                    </div>
                  </div>
                </div>
                {latestRun.interactedResidues.length > 0 && (
                  <div className="text-[10px] font-mono text-slate-600 truncate">
                    Pocket: Res {latestRun.interactedResidues.join(', ')}
                  </div>
                )}
              </div>
            )}
          </section>

          <hr className="border-slate-200" />

          {/* Section 3: Student Bioinformatic Journey Checkpoints */}
          <section className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Bioinformatic Journey</h2>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {completedStages}/{project.checkpoints.length}
              </span>
            </div>

            <div className="flex flex-col gap-2">
              {project.checkpoints.map((cp) => (
                <button
                  key={cp.id}
                  type="button"
                  onClick={() => handleToggleCheckpoint(cp.id)}
                  className={`text-left p-2.5 rounded-lg border transition-colors flex items-start gap-2.5 ${
                    cp.completed
                      ? 'bg-emerald-50/60 border-emerald-200'
                      : 'bg-slate-50 border-slate-200 hover:bg-white'
                  }`}
                >
                  {cp.completed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <Circle className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 leading-snug">
                      0{cp.stageNumber}. {cp.title}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                      {cp.objective}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        </aside>

        {/* Main Workspace Stage */}
        <main className="flex-1 p-5 lg:p-6 flex flex-col gap-6 min-w-0">
          {activeTab === 'pipeline' && (
            <>
              {/* Hero 3D Visualization Viewport */}
              <div className="h-[520px] w-full">
                <ProteinViewer3D
                  residues={residues}
                  ligand={activeLigand}
                  selectedResidueIndex={project.selectedResidueIndex}
                  onSelectResidue={(idx) => syncProjectPatch({ selectedResidueIndex: idx })}
                  latestRun={latestRun}
                  pocketSeparation={project.dockingParams.pocketSeparation}
                  onPocketSeparationChange={(val) =>
                    syncProjectPatch(
                      {
                        dockingParams: { ...project.dockingParams, pocketSeparation: val },
                      },
                      1000
                    )
                  }
                  bindingCenter={activeTarget.bindingCenter}
                  isDockingAnimating={isDockingAnimating}
                  mutationPositions={mutationPositions}
                />
              </div>

              {/* Docking & Drug-Likeness Telemetry Row */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                <div className="xl:col-span-4 p-4 rounded-xl bg-white border border-slate-200 flex flex-col justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Lipinski &amp; Veber Oral Profile
                    </h3>
                    <p className="text-xs text-slate-500">
                      {activeLigand.name} · {activeLigand.chemblId}
                    </p>
                  </div>
                  <DrugLikenessRadarChart ligand={activeLigand} />
                  <div className="text-xs font-mono text-slate-600 text-center">
                    {lipinskiEval.lipinskiViolations === 0
                      ? '● Passes Lipinski Rule of 5 (0 violations)'
                      : `▲ ${lipinskiEval.lipinskiViolations} Rule-of-5 Violation(s)`}
                  </div>
                </div>

                <div className="xl:col-span-8 p-4 rounded-xl bg-white border border-slate-200 flex flex-col gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Docking Affinity &amp; Binding Pocket Telemetry
                      </h3>
                      <p className="text-xs text-slate-500">
                        Real-time energetic scoring synced to collaborative project {project.id}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('sequence')}
                      className="text-xs font-medium text-cyan-700 hover:underline whitespace-nowrap"
                    >
                      Open Full Sequence Lab →
                    </button>
                  </div>

                  {latestRun ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">Binding Affinity ΔG</div>
                        <div className="mt-1 flex items-baseline">
                          <span className="text-2xl font-mono font-semibold tabular-nums text-cyan-800">
                            {latestRun.affinityKcalMol.toFixed(2)}
                          </span>
                          <span className="text-xs font-mono text-slate-400 ml-1">kcal/mol</span>
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">Inhibition Constant Ki</div>
                        <div className="mt-1 flex items-baseline">
                          <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                            {latestRun.estimatedKiNm}
                          </span>
                          <span className="text-xs font-mono text-slate-400 ml-1">nM</span>
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">Pocket H-Bonds</div>
                        <div className="mt-1 flex items-baseline">
                          <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                            {latestRun.hBondCount}
                          </span>
                          <span className="text-xs font-mono text-slate-400 ml-1">bonds</span>
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">Hydrophobic Contacts</div>
                        <div className="mt-1 flex items-baseline">
                          <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                            {latestRun.hydrophobicContacts}
                          </span>
                          <span className="text-xs font-mono text-slate-400 ml-1">sites</span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="p-6 text-center text-xs text-slate-500 border border-slate-200 rounded-lg bg-slate-50">
                      Click “Run Virtual Docking” in the left console to evaluate {activeLigand.name}{' '}
                      against {activeTarget.pdbId}.
                    </div>
                  )}

                  {/* Quick ADMET Table */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    {lipinskiEval.checks.map((c) => (
                      <div
                        key={c.rule}
                        className="flex items-center justify-between px-3 py-2 rounded-lg border border-slate-200 bg-slate-50"
                      >
                        <span className="text-slate-600 truncate pr-2">{c.rule.split(' <= ')[0]}</span>
                        <span
                          className={`font-mono tabular-nums font-medium shrink-0 ${
                            c.passed ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {c.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Integrated Sequence & Hydropathy Summary */}
              <SequenceLabPanel
                target={activeTarget}
                proteinSequence={project.customSequence}
                variantSequence={project.variantSequence}
                sequenceMode={project.sequenceMode}
                pH={project.dockingParams.pH}
                selectedResidueIndex={project.selectedResidueIndex}
                onSelectResidue={(idx) => syncProjectPatch({ selectedResidueIndex: idx })}
                onUpdateSequence={(seq, mode?: SequenceInputMode) => {
                  setCustomPdbResidues(null);
                  setCustomPdbTitle(null);
                  syncProjectPatch({
                    customSequence: seq,
                    sequenceMode: mode || 'protein',
                  });
                }}
                onUpdateVariantSequence={(varSeq) => syncProjectPatch({ variantSequence: varSeq })}
                onLoadPdbStructure={(pdbTitle, seq, pdbRaw) => {
                  const parsed = parsePdbToResidues(pdbRaw);
                  setCustomPdbResidues(parsed.residues);
                  setCustomPdbTitle(pdbTitle);
                  syncProjectPatch({
                    customSequence: seq,
                    sequenceMode: 'protein',
                    selectedResidueIndex: 1,
                  });
                }}
                onResetToTargetWildType={() => {
                  setCustomPdbResidues(null);
                  setCustomPdbTitle(null);
                  syncProjectPatch({
                    customSequence: activeTarget.sequence,
                    sequenceMode: 'protein',
                  });
                }}
              />
            </>
          )}

          {activeTab === 'sequence' && (
            <SequenceLabPanel
              target={activeTarget}
              proteinSequence={project.customSequence}
              variantSequence={project.variantSequence}
              sequenceMode={project.sequenceMode}
              pH={project.dockingParams.pH}
              selectedResidueIndex={project.selectedResidueIndex}
              onSelectResidue={(idx) => syncProjectPatch({ selectedResidueIndex: idx })}
              onUpdateSequence={(seq, mode?: SequenceInputMode) => {
                setCustomPdbResidues(null);
                setCustomPdbTitle(null);
                syncProjectPatch({
                  customSequence: seq,
                  sequenceMode: mode || 'protein',
                });
              }}
              onUpdateVariantSequence={(varSeq) => syncProjectPatch({ variantSequence: varSeq })}
              onLoadPdbStructure={(pdbTitle, seq, pdbRaw) => {
                const parsed = parsePdbToResidues(pdbRaw);
                setCustomPdbResidues(parsed.residues);
                setCustomPdbTitle(pdbTitle);
                syncProjectPatch({
                  customSequence: seq,
                  sequenceMode: 'protein',
                  selectedResidueIndex: 1,
                });
              }}
              onResetToTargetWildType={() => {
                setCustomPdbResidues(null);
                setCustomPdbTitle(null);
                syncProjectPatch({
                  customSequence: activeTarget.sequence,
                  sequenceMode: 'protein',
                });
              }}
            />
          )}

          {activeTab === 'docking' && (
            <div className="flex flex-col gap-6">
              <div className="h-[600px] w-full">
                <ProteinViewer3D
                  residues={residues}
                  ligand={activeLigand}
                  selectedResidueIndex={project.selectedResidueIndex}
                  onSelectResidue={(idx) => syncProjectPatch({ selectedResidueIndex: idx })}
                  latestRun={latestRun}
                  pocketSeparation={project.dockingParams.pocketSeparation}
                  onPocketSeparationChange={(val) =>
                    syncProjectPatch(
                      {
                        dockingParams: { ...project.dockingParams, pocketSeparation: val },
                      },
                      1000
                    )
                  }
                  bindingCenter={activeTarget.bindingCenter}
                  isDockingAnimating={isDockingAnimating}
                  mutationPositions={mutationPositions}
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-4 p-4 rounded-xl bg-white border border-slate-200">
                  <h3 className="text-sm font-semibold text-slate-900 mb-1">
                    Drug-Likeness Calibration
                  </h3>
                  <p className="text-xs text-slate-500 mb-3">{activeLigand.name}</p>
                  <DrugLikenessRadarChart ligand={activeLigand} />
                </div>

                <div className="lg:col-span-8 p-4 rounded-xl bg-white border border-slate-200 flex flex-col gap-4">
                  {latestRun && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">Binding Affinity ΔG</div>
                        <div className="mt-1 flex items-baseline">
                          <span className="text-xl font-mono font-semibold tabular-nums text-cyan-800">
                            {latestRun.affinityKcalMol.toFixed(2)}
                          </span>
                          <span className="text-xs font-mono text-slate-400 ml-1">kcal/mol</span>
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">Inhibition Constant Ki</div>
                        <div className="mt-1 flex items-baseline">
                          <span className="text-xl font-mono font-semibold tabular-nums text-slate-900">
                            {latestRun.estimatedKiNm.toLocaleString()}
                          </span>
                          <span className="text-xs font-mono text-slate-400 ml-1">nM</span>
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">Pocket H-Bonds</div>
                        <div className="mt-1 flex items-baseline">
                          <span className="text-xl font-mono font-semibold tabular-nums text-slate-900">
                            {latestRun.hBondCount}
                          </span>
                          <span className="text-xs font-mono text-slate-400 ml-1">bonds</span>
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[11px] text-slate-500">Steric Clash</div>
                        <div className="mt-1 flex items-baseline">
                          <span className="text-xl font-mono font-semibold tabular-nums text-slate-900">
                            {latestRun.stericClashScore.toFixed(2)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 mb-3">
                      Docking Pose History ({project.dockingHistory.length})
                    </h3>
                    {project.dockingHistory.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        Run virtual docking from the left panel to benchmark candidate ligands.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 text-slate-500">
                              <th className="py-2 pr-3">Ligand</th>
                              <th className="py-2 pr-3">ΔG (kcal/mol)</th>
                              <th className="py-2 pr-3">Ki (nM)</th>
                              <th className="py-2 pr-3">Clash</th>
                              <th className="py-2">Interacting Residues</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                            {project.dockingHistory.map((r) => (
                              <tr key={r.id}>
                                <td className="py-2 pr-3 font-sans font-medium text-slate-900">
                                  {r.ligandName}
                                </td>
                                <td className="py-2 pr-3 text-cyan-800 font-semibold">
                                  {r.affinityKcalMol.toFixed(2)}
                                </td>
                                <td className="py-2 pr-3">{r.estimatedKiNm.toLocaleString()}</td>
                                <td className="py-2 pr-3">{r.stericClashScore.toFixed(2)}</td>
                                <td className="py-2 text-slate-600">
                                  {r.interactedResidues.join(', ')}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'collaborate' && (
            <CollaborationPanel
              project={project}
              target={activeTarget}
              presence={presence}
              userName={userName}
              userRole={userRole}
              onUpdateProfile={(name, role) => {
                setUserName(name);
                setUserRole(role);
                localStorage.setItem('biodock_user_name', name);
                localStorage.setItem('biodock_user_role', role);
                if (firebaseUser) {
                  void upsertUserProfile(firebaseUser, role);
                }
              }}
              firebaseUser={firebaseUser}
              onSignInGoogle={() => void handleSignInGoogle()}
              onSignOutGoogle={() => void handleSignOutGoogle()}
              cloudSynced={isCloudSynced}
              savedProjects={savedProjects}
              onRefreshProjects={() => void fetchSavedProjects()}
              onSwitchProject={(id) => {
                setCustomPdbResidues(null);
                setCustomPdbTitle(null);
                setProjectId(id);
              }}
              onCreateProject={(name, targetId) => void handleCreateProject(name, targetId)}
              onAddAnnotation={handleAddAnnotation}
              onSelectResidue={(idx) => {
                syncProjectPatch({ selectedResidueIndex: idx });
                setActiveTab('docking');
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
