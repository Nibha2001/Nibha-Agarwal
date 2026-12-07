import type {
  DockingParams,
  DockingRun,
  LigandCompound,
  ProteinTarget,
  ResidueCoord,
  SecondaryStructureType,
} from '../types/biodock.ts';

export const AA_THREE_LETTER: Record<string, string> = {
  A: 'Ala', R: 'Arg', N: 'Asn', D: 'Asp', C: 'Cys',
  Q: 'Gln', E: 'Glu', G: 'Gly', H: 'His', I: 'Ile',
  L: 'Leu', K: 'Lys', M: 'Met', F: 'Phe', P: 'Pro',
  S: 'Ser', T: 'Thr', W: 'Trp', Y: 'Tyr', V: 'Val',
};

export const AA_WEIGHTS: Record<string, number> = {
  A: 89.09, R: 174.20, N: 132.12, D: 133.10, C: 121.16,
  Q: 146.15, E: 147.13, G: 75.07, H: 155.16, I: 131.17,
  L: 131.17, K: 146.19, M: 149.21, F: 165.19, P: 115.13,
  S: 105.09, T: 119.12, W: 204.23, Y: 181.19, V: 117.15,
};

export const KYTE_DOOLITTLE: Record<string, number> = {
  I: 4.5, V: 4.2, L: 3.8, F: 2.8, C: 2.5, M: 1.9, A: 1.8,
  G: -0.4, T: -0.7, S: -0.8, W: -0.9, Y: -1.3, P: -1.6,
  H: -3.2, E: -3.5, Q: -3.5, D: -3.5, N: -3.5, K: -3.9, R: -4.5,
};

const CHOU_FASMAN_HELIX: Record<string, number> = {
  E: 1.51, M: 1.45, A: 1.42, L: 1.21, K: 1.16, F: 1.13, Q: 1.11,
  W: 1.08, I: 1.08, V: 1.06, D: 1.01, H: 1.00, R: 0.98, T: 0.83,
  S: 0.77, C: 0.70, Y: 0.69, N: 0.67, P: 0.57, G: 0.57,
};

const CHOU_FASMAN_SHEET: Record<string, number> = {
  V: 1.70, I: 1.60, Y: 1.47, F: 1.38, W: 1.37, L: 1.30, T: 1.19,
  C: 1.19, Q: 1.10, M: 1.05, R: 0.93, N: 0.89, H: 0.87, A: 0.83,
  S: 0.75, G: 0.75, K: 0.74, P: 0.55, D: 0.54, E: 0.37,
};

const CODON_TABLE: Record<string, string> = {
  TTT: 'F', TTC: 'F', TTA: 'L', TTG: 'L',
  CTT: 'L', CTC: 'L', CTA: 'L', CTG: 'L',
  ATT: 'I', ATC: 'I', ATA: 'I', ATG: 'M',
  GTT: 'V', GTC: 'V', GTA: 'V', GTG: 'V',
  TCT: 'S', TCC: 'S', TCA: 'S', TCG: 'S',
  CCT: 'P', CCC: 'P', CCA: 'P', CCG: 'P',
  ACT: 'T', ACC: 'T', ACA: 'T', ACG: 'T',
  GCT: 'A', GCC: 'A', GCA: 'A', GCG: 'A',
  TAT: 'Y', TAC: 'Y', TAA: '*', TAG: '*',
  CAT: 'H', CAC: 'H', CAA: 'Q', CAG: 'Q',
  AAT: 'N', AAC: 'N', AAA: 'K', AAG: 'K',
  GAT: 'D', GAC: 'D', GAA: 'E', GAG: 'E',
  TGT: 'C', TGC: 'C', TGA: '*', TGG: 'W',
  CGT: 'R', CGC: 'R', CGA: 'R', CGG: 'R',
  AGT: 'S', AGC: 'S', AGA: 'R', AGG: 'R',
  GGT: 'G', GGC: 'G', GGA: 'G', GGG: 'G',
};

const RESTRICTION_ENZYMES: Array<{ name: string; site: string; cutOffset: number }> = [
  { name: 'EcoRI', site: 'GAATTC', cutOffset: 1 },
  { name: 'BamHI', site: 'GGATCC', cutOffset: 1 },
  { name: 'HindIII', site: 'AAGCTT', cutOffset: 1 },
  { name: 'XhoI', site: 'CTCGAG', cutOffset: 1 },
  { name: 'NotI', site: 'GCGGCCGC', cutOffset: 2 },
  { name: 'NdeI', site: 'CATATG', cutOffset: 2 },
  { name: 'KpnI', site: 'GGTACC', cutOffset: 5 },
  { name: 'SalI', site: 'GTCGAC', cutOffset: 1 },
  { name: 'PstI', site: 'CTGCAG', cutOffset: 5 },
  { name: 'XbaI', site: 'TCTAGA', cutOffset: 1 },
];

export function parseFastaInput(raw: string): { header: string; sequence: string; detectedType: 'dna' | 'protein' } {
  const lines = raw.trim().split(/\r?\n/);
  let header = 'Custom Sequence';
  const seqLines: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('>')) {
      header = trimmed.slice(1).trim() || header;
    } else {
      seqLines.push(trimmed.replace(/[^A-Za-z*]/g, '').toUpperCase());
    }
  }
  const sequence = seqLines.join('');
  const dnaChars = sequence.replace(/[^ATGCNU]/g, '').length;
  const detectedType = sequence.length > 0 && dnaChars / sequence.length > 0.9 ? 'dna' : 'protein';
  return { header, sequence, detectedType };
}

export function translateDnaToProtein(dna: string, frame: 0 | 1 | 2 = 0): string {
  const clean = dna.toUpperCase().replace(/U/g, 'T').replace(/[^ATGC]/g, '');
  let out = '';
  for (let i = frame; i + 2 < clean.length; i += 3) {
    const codon = clean.slice(i, i + 3);
    const aa = CODON_TABLE[codon] ?? 'X';
    if (aa === '*') break;
    out += aa;
  }
  return out;
}

export function findOpenReadingFrames(dna: string): Array<{
  frame: number;
  startNt: number;
  endNt: number;
  lengthAa: number;
  protein: string;
}> {
  const clean = dna.toUpperCase().replace(/U/g, 'T').replace(/[^ATGC]/g, '');
  const orfs: Array<{ frame: number; startNt: number; endNt: number; lengthAa: number; protein: string }> = [];
  for (let frame = 0; frame < 3; frame++) {
    let i = frame;
    while (i + 2 < clean.length) {
      if (clean.slice(i, i + 3) === 'ATG') {
        let prot = '';
        let j = i;
        while (j + 2 < clean.length) {
          const aa = CODON_TABLE[clean.slice(j, j + 3)] ?? 'X';
          if (aa === '*') {
            break;
          }
          prot += aa;
          j += 3;
        }
        if (prot.length >= 15) {
          orfs.push({
            frame: frame + 1,
            startNt: i + 1,
            endNt: j + 3,
            lengthAa: prot.length,
            protein: prot,
          });
        }
        i = j + 3;
      } else {
        i += 3;
      }
    }
  }
  return orfs.sort((a, b) => b.lengthAa - a.lengthAa);
}

export function analyzeDnaMetrics(dna: string) {
  const clean = dna.toUpperCase().replace(/U/g, 'T').replace(/[^ATGC]/g, '');
  const counts = { A: 0, T: 0, G: 0, C: 0 };
  for (const ch of clean) {
    if (ch === 'A' || ch === 'T' || ch === 'G' || ch === 'C') counts[ch]++;
  }
  const len = clean.length || 1;
  const gcPercent = ((counts.G + counts.C) / len) * 100;
  const tmBasic =
    clean.length < 14
      ? 2 * (counts.A + counts.T) + 4 * (counts.G + counts.C)
      : 64.9 + (41 * (counts.G + counts.C - 16.4)) / len;

  const restrictionHits: Array<{ enzyme: string; site: string; position: number }> = [];
  for (const enz of RESTRICTION_ENZYMES) {
    let idx = clean.indexOf(enz.site);
    while (idx !== -1) {
      restrictionHits.push({ enzyme: enz.name, site: enz.site, position: idx + 1 });
      idx = clean.indexOf(enz.site, idx + 1);
    }
  }

  return {
    lengthBp: clean.length,
    counts,
    gcPercent: Number(gcPercent.toFixed(2)),
    tmCelsius: Number(tmBasic.toFixed(1)),
    restrictionHits: restrictionHits.sort((a, b) => a.position - b.position),
    orfs: findOpenReadingFrames(clean),
  };
}

export function computeNetChargeAtPh(seq: string, pH: number): number {
  const clean = seq.toUpperCase().replace(/[^ACDEFGHIKLMNPQRSTVWY]/g, '');
  if (!clean) return 0;

  let nD = 0, nE = 0, nC = 0, nY = 0, nH = 0, nK = 0, nR = 0;
  for (const ch of clean) {
    if (ch === 'D') nD++;
    else if (ch === 'E') nE++;
    else if (ch === 'C') nC++;
    else if (ch === 'Y') nY++;
    else if (ch === 'H') nH++;
    else if (ch === 'K') nK++;
    else if (ch === 'R') nR++;
  }

  const pos =
    1 / (1 + Math.pow(10, pH - 8.0)) + // N-terminus
    nH / (1 + Math.pow(10, pH - 6.0)) +
    nK / (1 + Math.pow(10, pH - 10.5)) +
    nR / (1 + Math.pow(10, pH - 12.5));

  const neg =
    1 / (1 + Math.pow(10, 3.1 - pH)) + // C-terminus
    nD / (1 + Math.pow(10, 3.9 - pH)) +
    nE / (1 + Math.pow(10, 4.1 - pH)) +
    nC / (1 + Math.pow(10, 8.3 - pH)) +
    nY / (1 + Math.pow(10, 10.1 - pH));

  return pos - neg;
}

export function analyzeProteinSequence(seq: string, pH = 7.4) {
  const clean = seq.toUpperCase().replace(/[^ACDEFGHIKLMNPQRSTVWY]/g, '');
  const length = clean.length;
  if (length === 0) {
    return {
      length: 0,
      molecularWeightDa: 0,
      molecularWeightKda: 0,
      theoreticalPi: 7.0,
      netCharge: 0,
      extinctionCoeff: 0,
      gravy: 0,
      aromaticity: 0,
      composition: {} as Record<string, number>,
      hydropathyProfile: [] as Array<{ index: number; aa: string; kd: number; helix: number; sheet: number }>,
    };
  }

  let mw = 18.015; // H2O cap
  let kdSum = 0;
  let aromaticCount = 0;
  const composition: Record<string, number> = {};

  for (const ch of clean) {
    mw += (AA_WEIGHTS[ch] ?? 110) - 18.015;
    kdSum += KYTE_DOOLITTLE[ch] ?? 0;
    if (ch === 'F' || ch === 'W' || ch === 'Y') aromaticCount++;
    composition[ch] = (composition[ch] ?? 0) + 1;
  }

  // Theoretical pI via bisection
  let low = 0.0;
  let high = 14.0;
  for (let iter = 0; iter < 40; iter++) {
    const mid = (low + high) / 2;
    const charge = computeNetChargeAtPh(clean, mid);
    if (charge > 0) low = mid;
    else high = mid;
  }
  const theoreticalPi = (low + high) / 2;
  const netCharge = computeNetChargeAtPh(clean, pH);
  const extinctionCoeff =
    (composition['W'] ?? 0) * 5500 +
    (composition['Y'] ?? 0) * 1490 +
    Math.floor((composition['C'] ?? 0) / 2) * 125;

  // Sliding window (size 7) hydropathy & Chou-Fasman curves
  const halfWin = 3;
  const hydropathyProfile = Array.from({ length }, (_, idx) => {
    const start = Math.max(0, idx - halfWin);
    const end = Math.min(length - 1, idx + halfWin);
    const count = end - start + 1;
    let kdW = 0;
    let hW = 0;
    let sW = 0;
    for (let j = start; j <= end; j++) {
      const aa = clean[j];
      kdW += KYTE_DOOLITTLE[aa] ?? 0;
      hW += CHOU_FASMAN_HELIX[aa] ?? 1.0;
      sW += CHOU_FASMAN_SHEET[aa] ?? 1.0;
    }
    return {
      index: idx + 1,
      aa: clean[idx],
      kd: Number((kdW / count).toFixed(2)),
      helix: Number((hW / count).toFixed(2)),
      sheet: Number((sW / count).toFixed(2)),
    };
  });

  return {
    length,
    molecularWeightDa: Math.round(mw),
    molecularWeightKda: Number((mw / 1000).toFixed(2)),
    theoreticalPi: Number(theoreticalPi.toFixed(2)),
    netCharge: Number(netCharge.toFixed(2)),
    extinctionCoeff,
    gravy: Number((kdSum / length).toFixed(3)),
    aromaticity: Number(((aromaticCount / length) * 100).toFixed(1)),
    composition,
    hydropathyProfile,
  };
}

export interface AlignmentResult {
  alignedRef: string;
  alignedVar: string;
  matchLine: string;
  identityPercent: number;
  similarityPercent: number;
  mutations: Array<{ position: number; wildType: string; mutant: string }>;
  score: number;
}

export function alignProteinSequences(refSeq: string, varSeq: string): AlignmentResult {
  const a = refSeq.toUpperCase().replace(/[^ACDEFGHIKLMNPQRSTVWY]/g, '').slice(0, 420);
  const b = varSeq.toUpperCase().replace(/[^ACDEFGHIKLMNPQRSTVWY]/g, '').slice(0, 420);
  const n = a.length;
  const m = b.length;

  const GAP = -2;
  const MATCH = 2;
  const MISMATCH = -1;

  // Needleman-Wunsch DP
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 0; i <= n; i++) dp[i][0] = i * GAP;
  for (let j = 0; j <= m; j++) dp[0][j] = j * GAP;

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const diag = dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? MATCH : MISMATCH);
      const up = dp[i - 1][j] + GAP;
      const left = dp[i][j - 1] + GAP;
      dp[i][j] = Math.max(diag, up, left);
    }
  }

  let i = n;
  let j = m;
  let alignedRef = '';
  let alignedVar = '';
  let matchLine = '';
  let matches = 0;
  let positives = 0;
  const mutations: Array<{ position: number; wildType: string; mutant: string }> = [];

  while (i > 0 || j > 0) {
    if (
      i > 0 &&
      j > 0 &&
      dp[i][j] === dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? MATCH : MISMATCH)
    ) {
      const ca = a[i - 1];
      const cb = b[j - 1];
      alignedRef = ca + alignedRef;
      alignedVar = cb + alignedVar;
      if (ca === cb) {
        matchLine = '|' + matchLine;
        matches++;
        positives++;
      } else {
        const kdDiff = Math.abs((KYTE_DOOLITTLE[ca] ?? 0) - (KYTE_DOOLITTLE[cb] ?? 0));
        matchLine = (kdDiff < 1.5 ? ':' : '.') + matchLine;
        if (kdDiff < 1.5) positives++;
        mutations.unshift({ position: i, wildType: ca, mutant: cb });
      }
      i--;
      j--;
    } else if (i > 0 && dp[i][j] === dp[i - 1][j] + GAP) {
      alignedRef = a[i - 1] + alignedRef;
      alignedVar = '-' + alignedVar;
      matchLine = ' ' + matchLine;
      mutations.unshift({ position: i, wildType: a[i - 1], mutant: '-' });
      i--;
    } else {
      alignedRef = '-' + alignedRef;
      alignedVar = b[j - 1] + alignedVar;
      matchLine = ' ' + matchLine;
      j--;
    }
  }

  const total = alignedRef.length || 1;
  return {
    alignedRef,
    alignedVar,
    matchLine,
    identityPercent: Number(((matches / total) * 100).toFixed(2)),
    similarityPercent: Number(((positives / total) * 100).toFixed(2)),
    mutations,
    score: dp[n][m],
  };
}

function getSecondaryStructureAt(index: number, target: ProteinTarget, aa: string): SecondaryStructureType {
  for (const [s, e] of target.helixRanges) {
    if (index >= s && index <= e) return 'H';
  }
  for (const [s, e] of target.sheetRanges) {
    if (index >= s && index <= e) return 'E';
  }
  if ((CHOU_FASMAN_HELIX[aa] ?? 1) > 1.28) return 'H';
  if ((CHOU_FASMAN_SHEET[aa] ?? 1) > 1.32) return 'E';
  return 'C';
}

export function generateProteinStructure(target: ProteinTarget, sequenceOverride?: string): ResidueCoord[] {
  const seq = (sequenceOverride || target.sequence)
    .toUpperCase()
    .replace(/[^ACDEFGHIKLMNPQRSTVWY]/g, '');
  const activeSet = new Set(target.activeSiteResidues);
  const coords: ResidueCoord[] = [];
  const n = seq.length;
  const [bx, by, bz] = target.bindingCenter;

  // Deterministic pseudo-folded globular backbone with realistic helix coils, pleated sheets, and concave binding pocket
  let x = -4.5;
  let y = 0;
  let z = 0;
  let dirX = 0.65;
  let dirY = 0.35;
  let dirZ = 0.55;

  for (let idx = 0; idx < n; idx++) {
    const resNum = idx + 1;
    const aa = seq[idx];
    const ss = getSecondaryStructureAt(resNum, target, aa);

    // Smooth global fold trajectory wrapping around a globular core while carving a pocket at bindingCenter
    const t = idx / Math.max(1, n - 1);
    const domainAngle = t * Math.PI * 5.2;
    const targetX = Math.cos(domainAngle) * (6.2 + Math.sin(t * Math.PI * 2) * 2.2);
    const targetY = (t - 0.5) * 11.5 + Math.sin(domainAngle * 1.3) * 2.1;
    const targetZ = Math.sin(domainAngle) * (6.2 + Math.cos(t * Math.PI * 2) * 2.0);

    // Blend local tangent toward fold trajectory
    dirX = dirX * 0.72 + (targetX - x) * 0.14;
    dirY = dirY * 0.72 + (targetY - y) * 0.14;
    dirZ = dirZ * 0.72 + (targetZ - z) * 0.14;

    const norm = Math.hypot(dirX, dirY, dirZ) || 1;
    dirX /= norm;
    dirY /= norm;
    dirZ /= norm;

    let step = 1.15;
    let ox = 0;
    let oy = 0;
    let oz = 0;

    if (ss === 'H') {
      // Alpha-helix spiral geometry (~3.6 residues/turn)
      const theta = idx * ((2 * Math.PI) / 3.6);
      step = 0.88;
      ox = Math.cos(theta) * 0.65;
      oy = Math.sin(theta) * 0.65;
      oz = Math.sin(theta + 1.1) * 0.35;
    } else if (ss === 'E') {
      // Beta-strand zig-zag pleat
      step = 1.25;
      const pleat = idx % 2 === 0 ? 0.32 : -0.32;
      oy = pleat;
      oz = -pleat * 0.5;
    } else {
      // Loop / coil
      step = 1.08;
      ox = Math.sin(idx * 0.9) * 0.25;
      oz = Math.cos(idx * 0.7) * 0.25;
    }

    x += dirX * step + ox * 0.35;
    y += dirY * step + oy * 0.35;
    z += dirZ * step + oz * 0.35;

    let px = x + ox;
    let py = y + oy;
    let pz = z + oz;

    // Pull active-site residues onto the rim of the binding pocket around bindingCenter
    if (activeSet.has(resNum)) {
      const slotIdx = target.activeSiteResidues.indexOf(resNum);
      const aAngle = (slotIdx / Math.max(1, target.activeSiteResidues.length)) * Math.PI * 2;
      const pocketR = 3.2 + (slotIdx % 2) * 0.65;
      const rx = bx + Math.cos(aAngle) * pocketR;
      const ry = by + Math.sin(aAngle * 0.85) * 2.1;
      const rz = bz + Math.sin(aAngle) * pocketR;
      px = px * 0.25 + rx * 0.75;
      py = py * 0.25 + ry * 0.75;
      pz = pz * 0.25 + rz * 0.75;
    }

    const kd = KYTE_DOOLITTLE[aa] ?? 0;
    const bFactor = Number(
      (
        22 +
        (ss === 'C' ? 18 : ss === 'H' ? 6 : 4) +
        (activeSet.has(resNum) ? -6 : 0) +
        Math.max(0, -kd * 2.5)
      ).toFixed(1)
    );

    coords.push({
      index: resNum,
      aa,
      chain: 'A',
      ss,
      x: Number(px.toFixed(3)),
      y: Number(py.toFixed(3)),
      z: Number(pz.toFixed(3)),
      bFactor,
      isActiveSite: activeSet.has(resNum),
    });
  }

  // Center coordinates around origin for clean camera framing
  if (coords.length > 0) {
    let cx = 0, cy = 0, cz = 0;
    for (const c of coords) {
      cx += c.x;
      cy += c.y;
      cz += c.z;
    }
    cx /= coords.length;
    cy /= coords.length;
    cz /= coords.length;
    for (const c of coords) {
      c.x = Number((c.x - cx).toFixed(3));
      c.y = Number((c.y - cy).toFixed(3));
      c.z = Number((c.z - cz).toFixed(3));
    }
  }

  return coords;
}

const THREE_TO_ONE: Record<string, string> = Object.fromEntries(
  Object.entries(AA_THREE_LETTER).map(([k, v]) => [v.toUpperCase(), k])
);

export function parsePdbToResidues(pdbContent: string): {
  residues: ResidueCoord[];
  sequence: string;
  pdbTitle: string;
} {
  const lines = pdbContent.split(/\r?\n/);
  let pdbTitle = 'Uploaded PDB Structure';
  const helixRanges: Array<[number, number]> = [];
  const sheetRanges: Array<[number, number]> = [];
  const rawCoords: ResidueCoord[] = [];

  for (const line of lines) {
    if (line.startsWith('TITLE')) {
      pdbTitle = line.slice(10).trim() || pdbTitle;
    } else if (line.startsWith('HELIX')) {
      const start = parseInt(line.slice(21, 25).trim(), 10);
      const end = parseInt(line.slice(33, 37).trim(), 10);
      if (!Number.isNaN(start) && !Number.isNaN(end)) helixRanges.push([start, end]);
    } else if (line.startsWith('SHEET')) {
      const start = parseInt(line.slice(22, 26).trim(), 10);
      const end = parseInt(line.slice(33, 37).trim(), 10);
      if (!Number.isNaN(start) && !Number.isNaN(end)) sheetRanges.push([start, end]);
    } else if (line.startsWith('ATOM  ') && line.slice(12, 16).trim() === 'CA') {
      const resName = line.slice(17, 20).trim().toUpperCase();
      const chain = line.slice(21, 22).trim() || 'A';
      const resSeq = parseInt(line.slice(22, 26).trim(), 10);
      const x = parseFloat(line.slice(30, 38).trim());
      const y = parseFloat(line.slice(38, 46).trim());
      const z = parseFloat(line.slice(46, 54).trim());
      const bFactor = parseFloat(line.slice(60, 66).trim()) || 25;
      if ([x, y, z, resSeq].some((v) => Number.isNaN(v))) continue;

      let ss: SecondaryStructureType = 'C';
      if (helixRanges.some(([s, e]) => resSeq >= s && resSeq <= e)) ss = 'H';
      else if (sheetRanges.some(([s, e]) => resSeq >= s && resSeq <= e)) ss = 'E';

      rawCoords.push({
        index: rawCoords.length + 1,
        aa: THREE_TO_ONE[resName] ?? 'A',
        chain,
        ss,
        x: x * 0.38,
        y: y * 0.38,
        z: z * 0.38,
        bFactor,
        isActiveSite: false,
      });
    }
  }

  if (rawCoords.length > 0) {
    let cx = 0, cy = 0, cz = 0;
    for (const c of rawCoords) {
      cx += c.x;
      cy += c.y;
      cz += c.z;
    }
    cx /= rawCoords.length;
    cy /= rawCoords.length;
    cz /= rawCoords.length;
    for (const c of rawCoords) {
      c.x = Number((c.x - cx).toFixed(3));
      c.y = Number((c.y - cy).toFixed(3));
      c.z = Number((c.z - cz).toFixed(3));
    }
    // Mark central pocket residues near centroid
    rawCoords.forEach((c) => {
      if (Math.hypot(c.x, c.y, c.z) < 4.5) c.isActiveSite = true;
    });
  }

  return {
    residues: rawCoords.slice(0, 600),
    sequence: rawCoords.slice(0, 600).map((r) => r.aa).join(''),
    pdbTitle,
  };
}

export function evaluateLipinskiAndVeber(ligand: LigandCompound) {
  const checks = [
    {
      rule: 'Molecular Weight <= 500 Da',
      value: `${ligand.molecularWeight.toFixed(2)} Da`,
      passed: ligand.molecularWeight <= 500,
    },
    {
      rule: 'LogP (Lipophilicity) <= 5.0',
      value: ligand.logP.toFixed(2),
      passed: ligand.logP <= 5,
    },
    {
      rule: 'H-Bond Donors <= 5',
      value: `${ligand.hBondDonors}`,
      passed: ligand.hBondDonors <= 5,
    },
    {
      rule: 'H-Bond Acceptors <= 10',
      value: `${ligand.hBondAcceptors}`,
      passed: ligand.hBondAcceptors <= 10,
    },
    {
      rule: 'TPSA <= 140 Å² (Veber)',
      value: `${ligand.tpsa.toFixed(1)} Å²`,
      passed: ligand.tpsa <= 140,
    },
    {
      rule: 'Rotatable Bonds <= 10 (Veber)',
      value: `${ligand.rotatableBonds}`,
      passed: ligand.rotatableBonds <= 10,
    },
  ];
  const lipinskiViolations = checks.slice(0, 4).filter((c) => !c.passed).length;
  return { checks, lipinskiViolations };
}

export function runVirtualDocking(
  target: ProteinTarget,
  residues: ResidueCoord[],
  ligand: LigandCompound,
  params: DockingParams,
  author: string
): DockingRun {
  const { lipinskiViolations } = evaluateLipinskiAndVeber(ligand);

  // Check if target's known resistance mutation is present in current sequence
  let mutationPenalty = 0;
  if (target.knownResistanceMutation) {
    const pos = target.knownResistanceMutation.position;
    const res = residues[pos - 1];
    if (res && res.aa === target.knownResistanceMutation.mutant) {
      mutationPenalty = 2.15; // kcal/mol steric & H-bond loss
    }
  }

  // Target-Ligand structural complementarity
  const matchedNative = target.defaultLigandId === ligand.id ? -3.4 : -1.2;
  const activeResidues = residues.filter((r) => r.isActiveSite);
  const polarActiveCount = activeResidues.filter((r) =>
    ['H', 'C', 'S', 'T', 'Y', 'D', 'E', 'K', 'R', 'N', 'Q'].includes(r.aa)
  ).length;
  const hydrophobicActiveCount = activeResidues.length - polarActiveCount;

  const hBondCount = Math.min(
    ligand.hBondDonors + ligand.hBondAcceptors,
    Math.max(1, Math.round(polarActiveCount * 0.45) + (target.defaultLigandId === ligand.id ? 1 : 0))
  );
  const hydrophobicContacts = Math.max(
    2,
    Math.round(hydrophobicActiveCount * 1.1 + ligand.logP * 1.2)
  );

  // pH & ionic screening modulation
  const phDeviation = Math.abs(params.pH - 7.4) * 0.24;
  const saltScreening = Math.abs(params.saltMolarity - 0.15) * 0.45;
  const exhaustBonus = Math.min(0.65, (params.exhaustiveness - 4) * 0.04);
  const gridPenalty = params.gridRadiusA < 8 ? 1.1 : params.gridRadiusA > 20 ? 0.35 : 0;
  const clashScore = Number(
    (0.08 + mutationPenalty * 0.22 + (ligand.molecularWeight > 480 ? 0.06 : 0.02)).toFixed(2)
  );

  const rawDeltaG =
    matchedNative -
    hBondCount * 0.82 -
    hydrophobicContacts * 0.28 -
    exhaustBonus +
    phDeviation +
    saltScreening +
    gridPenalty +
    mutationPenalty;

  const affinityKcalMol = Number(Math.min(-2.1, Math.max(-12.8, rawDeltaG)).toFixed(2));
  // ΔG = RT ln(Ki) -> Ki (M) = exp(ΔG / (0.001987 * 298.15)) -> convert to nM (* 1e9)
  const rt = 0.0019872 * 298.15;
  const kiMolar = Math.exp(affinityKcalMol / rt);
  const estimatedKiNm = Math.max(1, Math.round(kiMolar * 1e9));

  const interactedResidues = activeResidues
    .slice(0, Math.min(activeResidues.length, Math.max(3, hBondCount)))
    .map((r) => r.index);

  return {
    id: `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    timestamp: new Date().toISOString(),
    author,
    targetId: target.id,
    ligandId: ligand.id,
    ligandName: ligand.name,
    affinityKcalMol,
    estimatedKiNm,
    hBondCount,
    hydrophobicContacts,
    stericClashScore: clashScore,
    lipinskiViolations,
    gridRadiusA: params.gridRadiusA,
    exhaustiveness: params.exhaustiveness,
    poseOffset: [
      Number((ligand.preferredPocketOffset[0] + (mutationPenalty > 0 ? 0.55 : 0)).toFixed(2)),
      Number((ligand.preferredPocketOffset[1] + (mutationPenalty > 0 ? 0.35 : 0)).toFixed(2)),
      Number(ligand.preferredPocketOffset[2].toFixed(2)),
    ],
    interactedResidues,
  };
}
