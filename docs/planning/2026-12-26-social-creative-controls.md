# Social video creative controls

Goal: give people and the editing agent the controls that short vertical videos depend on, in order of effect on the result. Framing (output size and clip fit) is a separate change that this branch builds on.

| # | Phase | What it adds | Status |
|---|---|---|---|
| 1 | Real motion in exports | Keyframes, hold, true crossfades | Done |
| 2 | Watch the edit | `watchProjectEdit` renders frames of the finished timeline for the agent | Done |
| 3 | Spoken captions | Word timing, highlighted word, entrances, `captionProjectEdit`, `captions.restyle` | Done; real Whisper timings not yet checked |
| 4 | Sound | Ducking, noise reduction, loudness, `removeProjectPauses`, `findProjectBeats` | Done |
| 5 | Social editing | `social-video` skill, safe area, `lower` caption placement | Done; not yet tried with a model |

## Decisions

- One FFmpeg graph draws both the export and the frames the agent checks, so the agent never reviews an approximation.
- Agent tools that change an edit save a child and need approval. The original is never rewritten.
- Transcription, pause detection and beat detection stay on the computer.
- The safe area is one cautious box. The platforms do not publish a shared figure for ordinary posts, and commonly quoted margins disagree.
- Filler words are not cut automatically. Whisper often leaves them out, and its word times are not precise enough to cut on without checking by ear.

## Next, in order

1. Punch-in towards a chosen point, whip and zoom transitions, shake.
2. Speed ramps and freeze frames.
3. Transparent overlays: stickers, lower thirds, progress bars, green screen, masks.
4. Subject tracking for reframing.
5. Custom fonts.
6. Hearing ducking, noise reduction and loudness in the editor preview.
