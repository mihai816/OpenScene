/** Parts of a recording worth keeping, found by what is said or what is seen. */
export type ShortsCandidate = {
  id: string; startMs: number; endMs: number; reason: string; evidenceIds: readonly string[];
  context: { completeThought: boolean; notes: string };
  /** Centre of the subject, 0..1 from the left and top. Present when an upright crop around it keeps it in view. */
  focus?: { x: number; y: number };
};
export type ShortsSelectionResult = {
  status: 'completed' | 'insufficient-evidence'; candidates: readonly ShortsCandidate[]; warnings: readonly string[];
};
