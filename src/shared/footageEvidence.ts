/** Something seen or heard at a known time in one source. Times are measured by the app, never written by a model. */
export type FootageEvidence = {
  readonly id: string;
  readonly assetId: string;
  readonly kind: 'frame' | 'speech';
  readonly startMs: number;
  readonly endMs: number;
  /** The exact moment, for a frame. */
  readonly timeMs: number;
  readonly text: string;
  /** 0..10, the model's opinion. */
  readonly interest: number;
  /** 0..1, measured from the picture. */
  readonly activity: number;
  /** Where the main subject is, 0..1 from the left and top. */
  readonly subject?: { readonly x: number; readonly y: number };
};
