/**
 * Whether crops may follow a moving subject. The user's choice, for the whole app.
 *
 * `off` hides it from the editor and the agent. `on` follows whatever is pointed
 * at. `auto` follows too, but keeps the movement only where it helps.
 */
export const SUBJECT_TRACKING_MODES = ['off', 'on', 'auto'] as const;
export type SubjectTrackingMode = (typeof SUBJECT_TRACKING_MODES)[number];
export const isSubjectTrackingMode = (value: unknown): value is SubjectTrackingMode => (SUBJECT_TRACKING_MODES as readonly unknown[]).includes(value);

export const FOLLOW_SUBJECT_TOOL = 'followProjectSubject';

/** Why automatic tracking left the crop still. */
export const STILL_REASONS = {
  'no-room': 'The picture already fits this frame, so there is nowhere to move.',
  'too-close': 'The subject fills too much of the picture for a crop that follows it.',
  'barely-moves': 'The subject hardly moves, so a still crop looks better.',
  unreliable: 'The subject could not be followed reliably. Pointing at a face or a pattern works better than plain clothing.'
} as const;
export type StillReason = keyof typeof STILL_REASONS;

/** What the agent is told, only while tracking is allowed. */
export function subjectTrackingPrompt(mode: SubjectTrackingMode): string {
  if (mode === 'off') return '';
  return ` To keep a moving person or thing inside a crop, look at one frame, then call ${FOLLOW_SUBJECT_TOOL} with that moment and the point, instead of writing a clip.fit path by hand. For a person, point at the face.` +
    (mode === 'auto' ? ' The app keeps the movement only where it helps and otherwise saves a still crop; tell the user which it was, from followed and reason.' : '');
}
