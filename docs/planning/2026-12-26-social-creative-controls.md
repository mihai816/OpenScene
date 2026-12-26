# Social video creative controls

Goal: give people and the editing agent the controls that short vertical videos depend on, in order of effect on the result. Framing (output size and clip fit) is a separate change that this branch builds on.

| # | Phase | What it adds | Status |
|---|---|---|---|
| 1 | Real motion in exports | Keyframes, hold, true crossfades | Done |
| 2 | Watch the edit | `watchProjectEdit` renders frames of the finished timeline for the agent | Done |
| 3 | Spoken captions | Word timing, highlighted word, entrances, `captionProjectEdit`, `captions.restyle` | Done; real Whisper timings not yet checked |
| 4 | Sound | Ducking, noise reduction, loudness, `removeProjectPauses`, `findProjectBeats` | Done |
| 5 | Social editing | `social-video` skill, safe area, `lower` caption placement | Done; not yet tried with a model |
| 6 | Seeing the footage and the edit | `readProjectTranscript`, `mapProjectSource`, `measureProjectEdit` | Done; not yet tried with a model or real Whisper |
| 7 | Motion | Subject point and path in `clip.fit`, `clip.punch`, `clip.shake`, `zoom` and `whip` transitions, `clip.ramp`, `freezeProjectFrame` | Done |
| 8 | Overlays | Layered preview, transparent stickers, `chromaKey`, `timeline.progressBar` | Done; shapes added later with `clip.mask` |
| 9 | Publishing from chat | `publishExportedVideo`, `getPublishedVideoStats` | Done against stubbed platforms; not yet tried with a real account |

## Decisions

- One FFmpeg graph draws both the export and the frames the agent checks, so the agent never reviews an approximation.
- Agent tools that change an edit save a child and need approval. The original is never rewritten.
- Transcription, pause detection and beat detection stay on the computer.
- The safe area is one cautious box. The platforms do not publish a shared figure for ordinary posts, and commonly quoted margins disagree.
- Filler words are not cut automatically. Whisper often leaves them out, and its word times are not precise enough to cut on without checking by ear.

## Next, in order

Done on 2026-12-26: shaped masks, subject tracking (off by default), added fonts, and hearing the finished sound in the preview. See [framing](../clip-framing.md), [added fonts](../added-fonts.md) and [sound](../audio-polish.md).
