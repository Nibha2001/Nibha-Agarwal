import { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  Cloud,
  Copy,
  Download,
  FolderPlus,
  LogIn,
  LogOut,
  MessageSquarePlus,
  Users,
} from 'lucide-react';
import type {
  BioDockProject,
  CollaboratorPresence,
  ProteinTarget,
  ResidueAnnotation,
} from '../types/biodock.ts';
import { AA_THREE_LETTER } from '../utils/bioinformatics.ts';
import { PROTEIN_TARGETS } from '../data/presets.ts';

interface UnifiedProjectSummary {
  id: string;
  name: string;
  subtitle: string;
}

interface CollaborationPanelProps {
  project: BioDockProject;
  target: ProteinTarget;
  presence: CollaboratorPresence[];
  userName: string;
  userRole: string;
  onUpdateProfile: (name: string, role: string) => void;
  firebaseUser: User | null;
  onSignInGoogle: () => void;
  onSignOutGoogle: () => void;
  cloudSynced: boolean;
  savedProjects: UnifiedProjectSummary[];
  onRefreshProjects: () => void;
  onSwitchProject: (projectId: string) => void;
  onCreateProject: (name: string, targetId: string) => void;
  onAddAnnotation: (ann: Omit<ResidueAnnotation, 'id' | 'createdAt'>) => void;
  onSelectResidue: (index: number) => void;
}

export function CollaborationPanel({
  project,
  target,
  presence,
  userName,
  userRole,
  onUpdateProfile,
  firebaseUser,
  onSignInGoogle,
  onSignOutGoogle,
  cloudSynced,
  savedProjects,
  onRefreshProjects,
  onSwitchProject,
  onCreateProject,
  onAddAnnotation,
  onSelectResidue,
}: CollaborationPanelProps) {
  const [nameDraft, setNameDraft] = useState(userName);
  const [roleDraft, setRoleDraft] = useState(userRole);
  const [newProjName, setNewProjName] = useState('');
  const [newProjTarget, setNewProjTarget] = useState(PROTEIN_TARGETS[0].id);
  const [joinRoomId, setJoinRoomId] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  const [annResidue, setAnnResidue] = useState<number>(
    project.selectedResidueIndex ?? target.activeSiteResidues[0] ?? 1
  );
  const [annCategory, setAnnCategory] = useState<ResidueAnnotation['category']>('Catalytic');
  const [annNote, setAnnNote] = useState('');

  const shareUrl = `${window.location.origin}/?project=${encodeURIComponent(project.id)}`;

  const handleCopyShare = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard blocked in restricted frames
    }
  };

  const handleExportBundle = () => {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.id.toLowerCase()}-biodock-pipeline.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePostAnnotation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!annNote.trim()) return;
    const aa = project.customSequence[annResidue - 1] ?? 'X';
    const label = `${AA_THREE_LETTER[aa] ?? aa}${annResidue}`;
    onAddAnnotation({
      residueIndex: annResidue,
      residueLabel: label,
      author: userName,
      category: annCategory,
      note: annNote.trim(),
    });
    setAnnNote('');
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left Column: Cloud Storage, Auth, Sync Room & Active Devices */}
      <div className="lg:col-span-5 flex flex-col gap-5">
        <div className="p-4 rounded-xl bg-white border border-slate-200 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cloud className="w-4 h-4 text-cyan-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Firebase Cloud Storage &amp; Sync
              </h3>
            </div>
            <span
              className={`text-xs font-mono ${
                cloudSynced ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {firebaseUser
                ? cloudSynced
                  ? '● Firestore Synced'
                  : '▲ Connecting Firestore'
                : cloudSynced
                ? '● Local Room Synced'
                : '▲ Offline'}
            </span>
          </div>

          {firebaseUser ? (
            <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
              <div className="min-w-0">
                <div className="font-medium text-slate-900 truncate">
                  {firebaseUser.displayName || userName}
                </div>
                <div className="text-[11px] font-mono text-slate-500 truncate">
                  {firebaseUser.email}
                </div>
              </div>
              <button
                type="button"
                onClick={onSignOutGoogle}
                className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-cyan-50/70 border border-cyan-200 text-xs">
              <div className="text-slate-700 leading-snug">
                Sign in with Google to persist projects in Firebase Cloud Firestore across devices.
              </div>
              <button
                type="button"
                onClick={onSignInGoogle}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-cyan-600 rounded-md hover:bg-cyan-700 whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign in
              </button>
            </div>
          )}

          <div className="text-xs text-slate-600">
            Room ID <span className="font-mono font-semibold text-slate-900">{project.id}</span> ·
            Revision <span className="font-mono tabular-nums">v{project.version}</span> · Last
            saved by {project.updatedBy}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={shareUrl}
              aria-label="Shareable Cloud Sync Link"
              className="flex-1 font-mono text-xs px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-700"
            />
            <button
              type="button"
              onClick={handleCopyShare}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedLink ? 'Copied' : 'Copy Link'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Join Room ID..."
                value={joinRoomId}
                onChange={(e) => setJoinRoomId(e.target.value)}
                className="w-36 font-mono text-xs px-2.5 py-1.5 rounded-md border border-slate-300 bg-white"
              />
              <button
                type="button"
                onClick={() => {
                  if (joinRoomId.trim()) {
                    onSwitchProject(joinRoomId.trim());
                    setJoinRoomId('');
                  }
                }}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 whitespace-nowrap shrink-0"
              >
                Sync Room
              </button>
            </div>
            <button
              type="button"
              onClick={handleExportBundle}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-cyan-800 bg-cyan-50 border border-cyan-200 rounded-md hover:bg-cyan-100 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export Pipeline JSON
            </button>
          </div>
        </div>

        {/* Researcher Identity & Active Presence */}
        <div className="p-4 rounded-xl bg-white border border-slate-200 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Active Devices &amp; Collaborators ({presence.length})
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              aria-label="Your Researcher Name"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="Your name"
              className="sm:col-span-1 text-xs px-2.5 py-1.5 rounded-md border border-slate-300"
            />
            <select
              aria-label="Your Role"
              value={roleDraft}
              onChange={(e) => setRoleDraft(e.target.value)}
              className="text-xs px-2.5 py-1.5 rounded-md border border-slate-300 bg-white"
            >
              <option value="Student">Molecular Bio Student</option>
              <option value="Lab Partner">Lab Partner</option>
              <option value="TA / Mentor">Teaching Assistant</option>
              <option value="PI">Principal Investigator</option>
            </select>
            <button
              type="button"
              onClick={() => onUpdateProfile(nameDraft.trim() || 'Researcher', roleDraft)}
              className="px-3 py-1.5 text-xs font-medium text-white bg-cyan-600 rounded-md hover:bg-cyan-700 whitespace-nowrap shrink-0"
            >
              Update Identity
            </button>
          </div>

          <div className="flex flex-col divide-y divide-slate-100 border border-slate-200 rounded-lg bg-slate-50">
            {presence.map((p) => (
              <div key={p.clientId} className="flex items-center justify-between px-3 py-2 text-xs">
                <div>
                  <span className="font-medium text-slate-900">{p.name}</span>
                  <span className="text-slate-400 mx-1.5">·</span>
                  <span className="text-slate-500">{p.role}</span>
                </div>
                <div className="font-mono text-[11px] text-slate-500">
                  {p.activeTab}
                  {p.selectedResidue !== null ? ` · Res ${p.selectedResidue}` : ''}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Cloud Projects Directory */}
        <div className="p-4 rounded-xl bg-white border border-slate-200 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Saved Cloud Workspaces</h3>
            <button
              type="button"
              onClick={onRefreshProjects}
              className="text-xs text-cyan-700 hover:underline"
            >
              Refresh
            </button>
          </div>

          <div className="flex flex-col gap-2 max-h-44 overflow-y-auto">
            {savedProjects.map((sp) => (
              <button
                key={sp.id}
                type="button"
                onClick={() => onSwitchProject(sp.id)}
                className={`text-left p-2.5 rounded-lg border transition-colors ${
                  sp.id === project.id
                    ? 'border-cyan-500 bg-cyan-50/50'
                    : 'border-slate-200 bg-slate-50 hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-900 truncate">{sp.name}</span>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0 ml-2">
                    {sp.id}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 font-mono">{sp.subtitle}</div>
              </button>
            ))}
          </div>

          <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
            <div className="text-xs font-medium text-slate-700">Create New Cloud Project</div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="Pipeline title..."
                value={newProjName}
                onChange={(e) => setNewProjName(e.target.value)}
                className="flex-1 min-w-[140px] text-xs px-2.5 py-1.5 rounded-md border border-slate-300"
              />
              <select
                aria-label="New Project Target"
                value={newProjTarget}
                onChange={(e) => setNewProjTarget(e.target.value)}
                className="text-xs px-2 py-1.5 rounded-md border border-slate-300 bg-white"
              >
                {PROTEIN_TARGETS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.pdbId}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  onCreateProject(newProjName.trim() || 'New Discovery Study', newProjTarget);
                  setNewProjName('');
                }}
                className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                Create
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Right Column: Residue Annotations & Shared Docking History */}
      <div className="lg:col-span-7 flex flex-col gap-5">
        <div className="p-4 rounded-xl bg-white border border-slate-200 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <MessageSquarePlus className="w-4 h-4 text-cyan-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Collaborative 3D Residue Annotations
            </h3>
          </div>

          <form onSubmit={handlePostAnnotation} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <div className="sm:col-span-3 flex items-center gap-1.5">
              <label className="text-xs text-slate-500 whitespace-nowrap">Res #</label>
              <input
                type="number"
                min={1}
                max={Math.max(1, project.customSequence.length)}
                value={annResidue}
                onChange={(e) => setAnnResidue(parseInt(e.target.value, 10) || 1)}
                className="w-full font-mono text-xs px-2 py-1.5 rounded-md border border-slate-300"
              />
            </div>
            <select
              aria-label="Annotation Category"
              value={annCategory}
              onChange={(e) => setAnnCategory(e.target.value as ResidueAnnotation['category'])}
              className="sm:col-span-3 text-xs px-2 py-1.5 rounded-md border border-slate-300 bg-white"
            >
              <option value="Catalytic">Catalytic Mechanism</option>
              <option value="Binding">Ligand Binding</option>
              <option value="Mutation">Resistance Variant</option>
              <option value="Question">Student Question</option>
            </select>
            <input
              type="text"
              placeholder="Add structural observation for teammates..."
              value={annNote}
              onChange={(e) => setAnnNote(e.target.value)}
              className="sm:col-span-4 text-xs px-2.5 py-1.5 rounded-md border border-slate-300"
            />
            <button
              type="submit"
              className="sm:col-span-2 px-3 py-1.5 text-xs font-medium text-white bg-cyan-600 rounded-md hover:bg-cyan-700 whitespace-nowrap shrink-0"
            >
              Pin Note
            </button>
          </form>

          <div className="flex flex-col gap-2 max-h-60 overflow-y-auto pt-1">
            {project.annotations.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No residue annotations yet. Pin an observation to share across connected devices.
              </p>
            ) : (
              project.annotations.map((ann) => (
                <div
                  key={ann.id}
                  className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectResidue(ann.residueIndex)}
                        className="font-mono font-semibold text-cyan-800 hover:underline"
                      >
                        {ann.residueLabel}
                      </button>
                      <span className="text-slate-400">·</span>
                      <span className="font-medium text-slate-700">{ann.category}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600">{ann.author}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {new Date(ann.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">{ann.note}</p>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Shared Docking Benchmark Table */}
        <div className="p-4 rounded-xl bg-white border border-slate-200 flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Shared Drug Discovery Docking Ledger
          </h3>
          {project.dockingHistory.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No docking runs recorded yet. Launch a virtual docking simulation from the 3D Docking stage.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 font-medium">
                    <th className="py-2 pr-3">Ligand</th>
                    <th className="py-2 pr-3">ΔG (kcal/mol)</th>
                    <th className="py-2 pr-3">Est. Ki</th>
                    <th className="py-2 pr-3">H-Bonds</th>
                    <th className="py-2 pr-3">Lipinski</th>
                    <th className="py-2">Researcher</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {project.dockingHistory.map((run) => (
                    <tr key={run.id} className="text-slate-800">
                      <td className="py-2 pr-3 font-sans font-medium">{run.ligandName}</td>
                      <td className="py-2 pr-3 text-cyan-800 font-semibold">
                        {run.affinityKcalMol.toFixed(2)}
                      </td>
                      <td className="py-2 pr-3">{run.estimatedKiNm} nM</td>
                      <td className="py-2 pr-3">{run.hBondCount}</td>
                      <td className="py-2 pr-3">
                        {run.lipinskiViolations === 0 ? 'Pass (0)' : `${run.lipinskiViolations} viol.`}
                      </td>
                      <td className="py-2 font-sans text-slate-600">{run.author}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
