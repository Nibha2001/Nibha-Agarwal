export type SecondaryStructureType = 'H' | 'E' | 'C'; // Helix, Sheet, Coil

export type SequenceInputMode = 'protein' | 'dna';

export interface ResidueCoord {
  index: number; // 1-based residue number
  aa: string; // 1-letter code
  chain: string;
  ss: SecondaryStructureType;
  x: number;
  y: number;
  z: number;
  bFactor: number;
  isActiveSite: boolean;
}

export interface LigandAtom {
  id: number;
  element: 'C' | 'N' | 'O' | 'S' | 'F' | 'Cl' | 'P';
  x: number;
  y: number;
  z: number;
  isDonor?: boolean;
  isAcceptor?: boolean;
}

export interface LigandBond {
  from: number;
  to: number;
  order: 1 | 2;
}

export interface LigandCompound {
  id: string;
  name: string;
  chemblId: string;
  formula: string;
  smiles: string;
  molecularWeight: number; // g/mol
  logP: number;
  hBondDonors: number;
  hBondAcceptors: number;
  tpsa: number; // A^2
  rotatableBonds: number;
  mechanism: string;
  atoms: LigandAtom[];
  bonds: LigandBond[];
  preferredPocketOffset: [number, number, number];
}

export interface ProteinTarget {
  id: string;
  pdbId: string;
  name: string;
  organism: string;
  classification: string;
  resolution: string;
  sequence: string;
  dnaCodingSequence: string;
  activeSiteResidues: number[];
  activeSiteLabel: string;
  bindingCenter: [number, number, number];
  defaultLigandId: string;
  notes: string;
  helixRanges: Array<[number, number]>;
  sheetRanges: Array<[number, number]>;
  knownResistanceMutation?: {
    position: number;
    wildType: string;
    mutant: string;
    clinicalNote: string;
  };
}

export interface DockingRun {
  id: string;
  timestamp: string;
  author: string;
  targetId: string;
  ligandId: string;
  ligandName: string;
  affinityKcalMol: number; // negative = stronger binding
  estimatedKiNm: number;
  hBondCount: number;
  hydrophobicContacts: number;
  stericClashScore: number;
  lipinskiViolations: number;
  gridRadiusA: number;
  exhaustiveness: number;
  poseOffset: [number, number, number];
  interactedResidues: number[];
}

export interface ResidueAnnotation {
  id: string;
  residueIndex: number;
  residueLabel: string;
  author: string;
  category: 'Catalytic' | 'Binding' | 'Mutation' | 'Question';
  note: string;
  createdAt: string;
}

export interface JourneyCheckpoint {
  id: string;
  stageNumber: number;
  title: string;
  objective: string;
  completed: boolean;
  completedBy?: string;
  completedAt?: string;
}

export interface DockingParams {
  pH: number;
  saltMolarity: number;
  gridRadiusA: number;
  exhaustiveness: number;
  pocketSeparation: number; // 0 to 1 exploded view for inspection
}

export interface BioDockProject {
  id: string;
  name: string;
  description: string;
  targetId: string;
  customSequence: string;
  sequenceMode: SequenceInputMode;
  variantSequence: string;
  selectedLigandId: string;
  selectedResidueIndex: number | null;
  dockingParams: DockingParams;
  dockingHistory: DockingRun[];
  annotations: ResidueAnnotation[];
  checkpoints: JourneyCheckpoint[];
  updatedAt: string;
  updatedBy: string;
  version: number;
}

export interface CollaboratorPresence {
  clientId: string;
  name: string;
  role: string;
  activeTab: string;
  selectedResidue: number | null;
  joinedAt: string;
}

export type ViewerRepresentation = 'ribbon' | 'backbone-atoms' | 'pocket-surface' | 'b-factor';
export type ViewerColorScheme = 'secondary' | 'hydrophobicity' | 'chain' | 'electrostatic';
export type CameraPreset = 'overview' | 'active-site' | 'ligand' | 'side';
