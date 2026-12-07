import { useState } from 'react';
import type { LigandCompound } from '../types/biodock.ts';
import { AA_THREE_LETTER } from '../utils/bioinformatics.ts';

interface HydropathyPoint {
  index: number;
  aa: string;
  kd: number;
  helix: number;
  sheet: number;
}

interface HydropathyChartProps {
  profile: HydropathyPoint[];
  selectedResidueIndex: number | null;
  onSelectResidue: (index: number) => void;
  activeSiteResidues: number[];
}

export function HydropathyAndPropensityChart({
  profile,
  selectedResidueIndex,
  onSelectResidue,
  activeSiteResidues,
}: HydropathyChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const width = 760;
  const height = 210;
  const padL = 44;
  const padR = 20;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  if (profile.length === 0) {
    return (
      <div className="h-52 flex items-center justify-center text-xs text-slate-500 border border-slate-200 rounded-lg bg-slate-50">
        Enter a valid protein sequence to compute Kyte-Doolittle hydropathy and secondary structure propensities.
      </div>
    );
  }

  const maxIdx = Math.max(1, profile.length - 1);
  const toX = (i: number) => padL + (i / maxIdx) * plotW;
  const toKdY = (kd: number) => padT + ((4.5 - kd) / 9.0) * plotH;
  const toHelixY = (h: number) => padT + ((1.8 - h) / 1.4) * plotH;

  const kdPath = profile
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toKdY(p.kd).toFixed(1)}`)
    .join(' ');

  const helixPath = profile
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toHelixY(p.helix).toFixed(1)}`)
    .join(' ');

  const zeroY = toKdY(0);
  const activeSet = new Set(activeSiteResidues);

  const inspectPoint =
    hoverIdx !== null
      ? profile[hoverIdx]
      : selectedResidueIndex !== null
      ? profile[selectedResidueIndex - 1] ?? null
      : null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4 text-slate-600">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-0.5 bg-cyan-600" />
            Kyte-Doolittle Hydropathy (Solid)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-0.5 border-t-2 border-dashed border-amber-500" />
            α-Helix Propensity (Dashed)
          </span>
        </div>
        <div className="font-mono tabular-nums text-[11px] text-slate-700 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded">
          {inspectPoint ? (
            <span>
              {AA_THREE_LETTER[inspectPoint.aa] ?? inspectPoint.aa}
              {inspectPoint.index} · KD: {inspectPoint.kd >= 0 ? '+' : ''}
              {inspectPoint.kd.toFixed(2)} · Helix: {inspectPoint.helix.toFixed(2)} · Sheet:{' '}
              {inspectPoint.sheet.toFixed(2)}
            </span>
          ) : (
            <span>Hover curve to probe residue · Click to focus 3D</span>
          )}
        </div>
      </div>

      <div className="w-full overflow-hidden rounded-lg border border-slate-200 bg-white">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto cursor-crosshair block"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * width;
            const norm = Math.max(0, Math.min(1, (relX - padL) / plotW));
            const idx = Math.round(norm * maxIdx);
            setHoverIdx(idx);
          }}
          onMouseLeave={() => setHoverIdx(null)}
          onClick={() => {
            if (hoverIdx !== null && profile[hoverIdx]) {
              onSelectResidue(profile[hoverIdx].index);
            }
          }}
        >
          {/* Horizontal coordinate gridlines */}
          {[-3, 0, 3].map((val) => {
            const y = toKdY(val);
            return (
              <g key={val}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke={val === 0 ? '#cbd5e1' : '#f1f5f9'}
                  strokeWidth={val === 0 ? 1.2 : 1}
                />
                <text
                  x={padL - 8}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] font-mono"
                >
                  {val > 0 ? `+${val}` : val}
                </text>
              </g>
            );
          })}

          {/* Active site residue markers */}
          {profile.map((p, i) =>
            activeSet.has(p.index) ? (
              <line
                key={p.index}
                x1={toX(i)}
                y1={padT}
                x2={toX(i)}
                y2={height - padB}
                stroke="#f59e0b"
                strokeOpacity={0.22}
                strokeWidth={2}
              />
            ) : null
          )}

          {/* Zero line label */}
          <line
            x1={padL}
            y1={zeroY}
            x2={width - padR}
            y2={zeroY}
            stroke="#94a3b8"
            strokeDasharray="2 3"
            strokeWidth={0.8}
          />

          {/* Curves */}
          <path d={kdPath} fill="none" stroke="#0891b2" strokeWidth={1.8} />
          <path
            d={helixPath}
            fill="none"
            stroke="#f59e0b"
            strokeWidth={1.4}
            strokeDasharray="4 3"
          />

          {/* Selected Residue Crosshair */}
          {selectedResidueIndex !== null && profile[selectedResidueIndex - 1] && (
            <line
              x1={toX(selectedResidueIndex - 1)}
              y1={padT}
              x2={toX(selectedResidueIndex - 1)}
              y2={height - padB}
              stroke="#0891b2"
              strokeWidth={1.5}
            />
          )}

          {/* Hover Hairline */}
          {hoverIdx !== null && profile[hoverIdx] && (
            <g>
              <line
                x1={toX(hoverIdx)}
                y1={padT}
                x2={toX(hoverIdx)}
                y2={height - padB}
                stroke="#0f172a"
                strokeWidth={1}
                strokeDasharray="2 2"
              />
              <circle
                cx={toX(hoverIdx)}
                cy={toKdY(profile[hoverIdx].kd)}
                r={3.5}
                fill="#0891b2"
                stroke="#ffffff"
                strokeWidth={1.5}
              />
            </g>
          )}

          {/* X-axis Residue Ticks */}
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const idx = Math.round(frac * maxIdx);
            const resNum = profile[idx]?.index ?? 1;
            return (
              <text
                key={frac}
                x={toX(idx)}
                y={height - 8}
                textAnchor="middle"
                className="fill-slate-400 text-[10px] font-mono"
              >
                {resNum}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

interface RadarChartProps {
  ligand: LigandCompound;
}

export function DrugLikenessRadarChart({ ligand }: RadarChartProps) {
  const size = 240;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 78;

  const axes = [
    { label: 'MW / 500', norm: Math.min(1.2, ligand.molecularWeight / 500) },
    { label: 'LogP / 5', norm: Math.min(1.2, Math.max(0.1, ligand.logP / 5)) },
    { label: 'HBD / 5', norm: Math.min(1.2, Math.max(0.1, ligand.hBondDonors / 5)) },
    { label: 'HBA / 10', norm: Math.min(1.2, Math.max(0.1, ligand.hBondAcceptors / 10)) },
    { label: 'TPSA / 140', norm: Math.min(1.2, Math.max(0.1, ligand.tpsa / 140)) },
    { label: 'RotB / 10', norm: Math.min(1.2, Math.max(0.1, ligand.rotatableBonds / 10)) },
  ];

  const getPoint = (angleIdx: number, scale: number) => {
    const angle = (angleIdx / axes.length) * Math.PI * 2 - Math.PI / 2;
    return {
      x: cx + Math.cos(angle) * radius * scale,
      y: cy + Math.sin(angle) * radius * scale,
    };
  };

  const boundaryPts = axes.map((_, i) => getPoint(i, 1.0));
  const valuePts = axes.map((a, i) => getPoint(i, Math.min(1.05, a.norm)));

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="w-full max-w-[240px] mx-auto block">
      {[0.33, 0.66, 1.0].map((ring) => {
        const pts = axes
          .map((_, i) => {
            const p = getPoint(i, ring);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          })
          .join(' ');
        return (
          <polygon
            key={ring}
            points={pts}
            fill="none"
            stroke={ring === 1.0 ? '#94a3b8' : '#e2e8f0'}
            strokeDasharray={ring === 1.0 ? '3 2' : undefined}
            strokeWidth={1}
          />
        );
      })}

      {axes.map((a, i) => {
        const end = getPoint(i, 1.0);
        const labelPt = getPoint(i, 1.24);
        return (
          <g key={a.label}>
            <line
              x1={cx}
              y1={cy}
              x2={end.x}
              y2={end.y}
              stroke="#e2e8f0"
              strokeWidth={1}
            />
            <text
              x={labelPt.x}
              y={labelPt.y + 3}
              textAnchor="middle"
              className="fill-slate-600 text-[9px] font-mono"
            >
              {a.label}
            </text>
          </g>
        );
      })}

      <polygon
        points={boundaryPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
        fill="none"
        stroke="#0f172a"
        strokeOpacity={0.18}
        strokeWidth={1}
      />

      <polygon
        points={valuePts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
        fill="#06b6d4"
        fillOpacity={0.2}
        stroke="#0891b2"
        strokeWidth={2}
      />

      {valuePts.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={3} fill="#0891b2" />
      ))}
    </svg>
  );
}
