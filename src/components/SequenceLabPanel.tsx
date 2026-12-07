import { useMemo, useState } from 'react';
import { Dna, FileUp, GitCompare, RotateCcw, Scissors } from 'lucide-react';
import type { ProteinTarget, SequenceInputMode } from '../types/biodock.ts';
import {
  AA_THREE_LETTER,
  alignProteinSequences,
  analyzeDnaMetrics,
  analyzeProteinSequence,
  KYTE_DOOLITTLE,
  parseFastaInput,
  parsePdbToResidues,
  translateDnaToProtein,
} from '../utils/bioinformatics.ts';
import { HydropathyAndPropensityChart } from './SequenceCharts.tsx';

interface SequenceLabPanelProps {
  target: ProteinTarget;
  proteinSequence: string;
  variantSequence: string;
  sequenceMode: SequenceInputMode;
  pH: number;
  selectedResidueIndex: number | null;
  onSelectResidue: (index: number) => void;
  onUpdateSequence: (newProteinSeq: string, mode?: SequenceInputMode) => void;
  onUpdateVariantSequence: (newVarSeq: string) => void;
  onLoadPdbStructure: (pdbTitle: string, sequence: string, pdbRaw: string) => void;
  onResetToTargetWildType: () => void;
}

type LabSubTab = 'profile' | 'dna-orf' | 'alignment';

export function SequenceLabPanel({
  target,
  proteinSequence,
  variantSequence,
  sequenceMode,
  pH,
  selectedResidueIndex,
  onSelectResidue,
  onUpdateSequence,
  onUpdateVariantSequence,
  onLoadPdbStructure,
  onResetToTargetWildType,
}: SequenceLabPanelProps) {
  const [subTab, setSubTab] = useState<LabSubTab>('profile');
  const [dnaInput, setDnaInput] = useState<string>(target.dnaCodingSequence);
  const [fastaDraft, setFastaDraft] = useState<string>(`>${target.pdbId} | ${target.name}\n${proteinSequence}`);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  const metrics = useMemo(
    () => analyzeProteinSequence(proteinSequence, pH),
    [proteinSequence, pH]
  );

  const dnaMetrics = useMemo(() => analyzeDnaMetrics(dnaInput), [dnaInput]);

  const alignment = useMemo(
    () => alignProteinSequences(proteinSequence, variantSequence),
    [proteinSequence, variantSequence]
  );

  const activeSet = useMemo(() => new Set(target.activeSiteResidues), [target.activeSiteResidues]);
  const mutationPosSet = useMemo(
    () => new Set(alignment.mutations.map((m) => m.position)),
    [alignment.mutations]
  );

  const handleApplyFasta = () => {
    const parsed = parseFastaInput(fastaDraft);
    if (!parsed.sequence) {
      setUploadStatus('No valid sequence characters detected.');
      return;
    }
    if (parsed.detectedType === 'dna') {
      setDnaInput(parsed.sequence);
      const translated = translateDnaToProtein(parsed.sequence, 0);
      if (translated.length >= 5) {
        onUpdateSequence(translated, 'dna');
        setUploadStatus(`Translated DNA FASTA (${parsed.sequence.length} bp -> ${translated.length} aa).`);
      } else {
        setUploadStatus('DNA parsed, switch to DNA/ORF tab to inspect reading frames.');
      }
    } else {
      onUpdateSequence(parsed.sequence, 'protein');
      setUploadStatus(`Loaded protein FASTA: ${parsed.header} (${parsed.sequence.length} aa).`);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    if (file.name.toLowerCase().endsWith('.pdb')) {
      const parsed = parsePdbToResidues(text);
      if (parsed.residues.length === 0) {
        setUploadStatus('No C-alpha ATOM records found in PDB file.');
        return;
      }
      onLoadPdbStructure(parsed.pdbTitle, parsed.sequence, text);
      setFastaDraft(`>${parsed.pdbTitle}\n${parsed.sequence}`);
      setUploadStatus(`Parsed experimental PDB (${parsed.residues.length} CA residues).`);
    } else {
      setFastaDraft(text);
      const parsed = parseFastaInput(text);
      if (parsed.detectedType === 'dna') {
        setDnaInput(parsed.sequence);
        const translated = translateDnaToProtein(parsed.sequence, 0);
        if (translated.length >= 5) onUpdateSequence(translated, 'dna');
      } else if (parsed.sequence) {
        onUpdateSequence(parsed.sequence, 'protein');
      }
      setUploadStatus(`Imported ${file.name} (${parsed.sequence.length} residues/nt).`);
    }
    e.target.value = '';
  };

  const handleApplyResistanceMutation = () => {
    const mut = target.knownResistanceMutation;
    if (!mut) return;
    const mutated =
      proteinSequence.slice(0, mut.position - 1) +
      mut.mutant +
      proteinSequence.slice(mut.position);
    onUpdateVariantSequence(mutated);
    onSelectResidue(mut.position);
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Sub-navigation Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          <button
            type="button"
            onClick={() => setSubTab('profile')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'profile'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Physicochemical &amp; Hydropathy
          </button>
          <button
            type="button"
            onClick={() => setSubTab('dna-orf')}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'dna-orf'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Dna className="w-3.5 h-3.5" />
            DNA / ORF &amp; Restriction
          </button>
          <button
            type="button"
            onClick={() => setSubTab('alignment')}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'alignment'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" />
            Pairwise Alignment
          </button>
        </div>

        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0">
            <FileUp className="w-3.5 h-3.5" />
            Import .FASTA / .PDB
            <input
              type="file"
              accept=".fasta,.fa,.txt,.pdb"
              onChange={handleFileUpload}
              className="sr-only"
            />
          </label>
          <button
            type="button"
            onClick={() => {
              onResetToTargetWildType();
              setDnaInput(target.dnaCodingSequence);
              setFastaDraft(`>${target.pdbId} | ${target.name}\n${target.sequence}`);
              setUploadStatus('Restored wild-type reference sequence.');
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:text-slate-900 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Wild-Type
          </button>
        </div>
      </div>

      {uploadStatus && (
        <div className="text-xs font-mono text-cyan-800 bg-cyan-50 border border-cyan-200 px-3 py-2 rounded-lg">
          {uploadStatus}
        </div>
      )}

      {subTab === 'profile' && (
        <>
          {/* Physicochemical KPI Row */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="p-3.5 rounded-lg bg-white border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">Sequence Length</div>
              <div className="mt-1 flex items-baseline">
                <span className="text-xl font-mono font-semibold tabular-nums text-slate-900">
                  {metrics.length}
                </span>
                <span className="text-[11px] font-mono text-slate-400 ml-1">aa</span>
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-white border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">Molecular Weight</div>
              <div className="mt-1 flex items-baseline">
                <span className="text-xl font-mono font-semibold tabular-nums text-slate-900">
                  {metrics.molecularWeightKda.toFixed(2)}
                </span>
                <span className="text-[11px] font-mono text-slate-400 ml-1">kDa</span>
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-white border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">Theoretical pI</div>
              <div className="mt-1 flex items-baseline">
                <span className="text-xl font-mono font-semibold tabular-nums text-slate-900">
                  {metrics.theoreticalPi.toFixed(2)}
                </span>
                <span className="text-[11px] font-mono text-slate-400 ml-1">pH</span>
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-white border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">
                Net Charge (pH {pH.toFixed(1)})
              </div>
              <div className="mt-1 flex items-baseline">
                <span
                  className={`text-xl font-mono font-semibold tabular-nums ${
                    metrics.netCharge > 0
                      ? 'text-blue-700'
                      : metrics.netCharge < 0
                      ? 'text-rose-700'
                      : 'text-slate-900'
                  }`}
                >
                  {metrics.netCharge > 0 ? `+${metrics.netCharge.toFixed(2)}` : metrics.netCharge.toFixed(2)}
                </span>
                <span className="text-[11px] font-mono text-slate-400 ml-1">e</span>
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-white border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">Extinction ε280</div>
              <div className="mt-1 flex items-baseline">
                <span className="text-xl font-mono font-semibold tabular-nums text-slate-900">
                  {metrics.extinctionCoeff.toLocaleString()}
                </span>
                <span className="text-[11px] font-mono text-slate-400 ml-1">M⁻¹cm⁻¹</span>
              </div>
            </div>

            <div className="p-3.5 rounded-lg bg-white border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">GRAVY Hydropathy</div>
              <div className="mt-1 flex items-baseline">
                <span className="text-xl font-mono font-semibold tabular-nums text-slate-900">
                  {metrics.gravy > 0 ? `+${metrics.gravy.toFixed(3)}` : metrics.gravy.toFixed(3)}
                </span>
              </div>
            </div>
          </div>

          {/* Hydropathy & Propensity Dual Curve */}
          <div className="p-4 rounded-xl bg-white border border-slate-200">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Hydropathy &amp; Secondary Structure Propensity Profile
                </h3>
                <p className="text-xs text-slate-500">
                  Amber vertical bars mark catalytic active-site residues · Click anywhere along the trace to inspect in 3D
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500">
                Mode: {sequenceMode === 'dna' ? 'ORF-Translated' : 'Protein FASTA'}
              </span>
            </div>
            <HydropathyAndPropensityChart
              profile={metrics.hydropathyProfile}
              selectedResidueIndex={selectedResidueIndex}
              onSelectResidue={onSelectResidue}
              activeSiteResidues={target.activeSiteResidues}
            />
          </div>

          {/* Interactive Residue Map */}
          <div className="p-4 rounded-xl bg-white border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Interactive Primary Sequence Track
                </h3>
                <p className="text-xs text-slate-500">
                  Click any amino acid residue to focus its 3D coordinate · Amber = Active Site · Rose = Variant Difference
                </p>
              </div>
              {selectedResidueIndex !== null && proteinSequence[selectedResidueIndex - 1] && (
                <div className="text-xs font-mono text-cyan-800 bg-cyan-50 border border-cyan-200 px-2.5 py-1 rounded">
                  Selected: {AA_THREE_LETTER[proteinSequence[selectedResidueIndex - 1]]}
                  {selectedResidueIndex} · KD{' '}
                  {(KYTE_DOOLITTLE[proteinSequence[selectedResidueIndex - 1]] ?? 0).toFixed(1)}
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-1 font-mono text-xs max-h-44 overflow-y-auto p-2 bg-slate-50 rounded-lg border border-slate-200">
              {proteinSequence.split('').map((aa, idx) => {
                const resNum = idx + 1;
                const isSelected = selectedResidueIndex === resNum;
                const isActive = activeSet.has(resNum);
                const isMut = mutationPosSet.has(resNum);
                return (
                  <button
                    key={resNum}
                    type="button"
                    title={`${AA_THREE_LETTER[aa] ?? aa}${resNum}${isActive ? ' (Active Site)' : ''}`}
                    onClick={() => onSelectResidue(resNum)}
                    className={`w-6 h-6 rounded flex items-center justify-center tabular-nums transition-colors ${
                      isSelected
                        ? 'bg-cyan-600 text-white font-semibold'
                        : isMut
                        ? 'bg-rose-100 text-rose-800 border border-rose-300 font-semibold'
                        : isActive
                        ? 'bg-amber-100 text-amber-900 border border-amber-300 font-semibold'
                        : 'bg-white text-slate-700 border border-slate-200 hover:border-cyan-400'
                    }`}
                  >
                    {aa}
                  </button>
                );
              })}
            </div>
          </div>

          {/* FASTA Sequence Editor */}
          <div className="p-4 rounded-xl bg-white border border-slate-200">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold text-slate-900">FASTA Input / Custom Sequence</h3>
              <button
                type="button"
                onClick={handleApplyFasta}
                className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Analyze &amp; Sync Sequence
              </button>
            </div>
            <textarea
              aria-label="FASTA Sequence Input"
              rows={3}
              value={fastaDraft}
              onChange={(e) => setFastaDraft(e.target.value)}
              className="w-full font-mono text-xs p-3 rounded-lg border border-slate-300 bg-slate-50 text-slate-800 focus:outline-none focus:border-cyan-600"
            />
          </div>
        </>
      )}

      {subTab === 'dna-orf' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-white border border-slate-200 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Coding DNA / mRNA Input</h3>
              <span className="text-xs font-mono text-slate-500">
                {dnaMetrics.lengthBp} bp · GC {dnaMetrics.gcPercent}% · Tm {dnaMetrics.tmCelsius}°C
              </span>
            </div>
            <textarea
              aria-label="DNA Coding Sequence"
              rows={6}
              value={dnaInput}
              onChange={(e) => setDnaInput(e.target.value)}
              className="w-full font-mono text-xs p-3 rounded-lg border border-slate-300 bg-slate-50 text-slate-800 focus:outline-none focus:border-cyan-600"
            />
            <div className="grid grid-cols-4 gap-2 text-center font-mono text-xs">
              {(['A', 'T', 'G', 'C'] as const).map((nt) => (
                <div key={nt} className="p-2 rounded bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">{nt}</div>
                  <div className="font-semibold tabular-nums text-slate-900">
                    {dnaMetrics.counts[nt]}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <div className="p-4 rounded-xl bg-white border border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900 mb-2">
                Detected Open Reading Frames (ATG → Stop)
              </h3>
              {dnaMetrics.orfs.length === 0 ? (
                <p className="text-xs text-slate-500">No ORFs &ge; 15 amino acids detected.</p>
              ) : (
                <div className="flex flex-col gap-2 max-h-44 overflow-y-auto">
                  {dnaMetrics.orfs.slice(0, 5).map((orf, i) => (
                    <div
                      key={`${orf.frame}-${orf.startNt}-${i}`}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs"
                    >
                      <div className="font-mono text-slate-700">
                        Frame +{orf.frame} · nt {orf.startNt}–{orf.endNt} · {orf.lengthAa} aa
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateSequence(orf.protein, 'dna');
                          setSubTab('profile');
                        }}
                        className="px-2.5 py-1 text-xs font-medium text-white bg-cyan-600 rounded hover:bg-cyan-700 whitespace-nowrap shrink-0"
                      >
                        Load ORF to 3D
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 rounded-xl bg-white border border-slate-200">
              <div className="flex items-center gap-2 mb-2">
                <Scissors className="w-4 h-4 text-slate-500" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Restriction Endonuclease Sites
                </h3>
              </div>
              {dnaMetrics.restrictionHits.length === 0 ? (
                <p className="text-xs text-slate-500">No standard 6/8-bp palindromic cut sites found.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {dnaMetrics.restrictionHits.map((hit, idx) => (
                    <span
                      key={`${hit.enzyme}-${hit.position}-${idx}`}
                      className="text-xs font-mono text-slate-700 bg-slate-100 border border-slate-200 px-2 py-1 rounded"
                    >
                      {hit.enzyme} ({hit.site}) @ bp {hit.position}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {subTab === 'alignment' && (
        <div className="flex flex-col gap-4">
          <div className="p-4 rounded-xl bg-white border border-slate-200 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Needleman-Wunsch Global Pairwise Alignment
                </h3>
                <p className="text-xs text-slate-500">
                  Compare clinical resistance variants or orthologs against the active target sequence
                </p>
              </div>
              {target.knownResistanceMutation && (
                <button
                  type="button"
                  onClick={handleApplyResistanceMutation}
                  className="px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-100 border border-amber-300 rounded-lg hover:bg-amber-200 whitespace-nowrap shrink-0"
                >
                  Test Clinical Variant ({target.knownResistanceMutation.wildType}
                  {target.knownResistanceMutation.position}
                  {target.knownResistanceMutation.mutant})
                </button>
              )}
            </div>

            <textarea
              aria-label="Variant Protein Sequence"
              rows={3}
              value={variantSequence}
              onChange={(e) => onUpdateVariantSequence(e.target.value.toUpperCase())}
              className="w-full font-mono text-xs p-3 rounded-lg border border-slate-300 bg-slate-50 text-slate-800 focus:outline-none focus:border-cyan-600"
            />

            <div className="flex flex-wrap items-center gap-6 text-xs font-mono text-slate-700 pt-1">
              <span>Identity: {alignment.identityPercent}%</span>
              <span>Similarity: {alignment.similarityPercent}%</span>
              <span>Score: {alignment.score}</span>
              <span>Substitutions/Gaps: {alignment.mutations.length}</span>
            </div>

            {alignment.mutations.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs font-medium text-slate-600">Detected Variants:</span>
                {alignment.mutations.slice(0, 12).map((m) => (
                  <button
                    key={`${m.position}-${m.mutant}`}
                    type="button"
                    onClick={() => onSelectResidue(m.position)}
                    className="text-xs font-mono text-rose-800 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded hover:bg-rose-100"
                  >
                    {m.wildType}
                    {m.position}
                    {m.mutant}
                  </button>
                ))}
              </div>
            )}

            <div className="p-3 rounded-lg bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto leading-relaxed">
              <div className="whitespace-pre">WT : {alignment.alignedRef.slice(0, 100)}</div>
              <div className="whitespace-pre text-cyan-400">
                {'     '}
                {alignment.matchLine.slice(0, 100)}
              </div>
              <div className="whitespace-pre text-amber-300">
                VAR: {alignment.alignedVar.slice(0, 100)}
              </div>
              {alignment.alignedRef.length > 100 && (
                <div className="text-slate-500 mt-1">
                  Showing first 100 aligned positions of {alignment.alignedRef.length} total.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
