# Reading footage and measuring an edit

Three agent tools cover what sampled frames cannot show: what is said, what is loud, and what the finished edit measures. Everything is analysed on this computer with FFmpeg and whisper.cpp. Results are kept in memory until the app closes.

| Tool | Approval | Returns |
| --- | --- | --- |
| `readProjectTranscript` | Yes, with other transcription | Every phrase in one whole source, with source times and where it plays on the timeline. Without `assetId` it transcribes the mix of the finished edit. |
| `mapProjectSource` | No | Picture cuts, loudest moments, quiet stretches and a level curve for one whole source. |
| `measureProjectEdit` | No | Pacing, text placement, and the sound of the finished edit. |

The transcript is sent to the chat model, which is why it asks. The other two return numbers only.

## What the measurements mean

- **`staticStretches`**: more than 4 seconds with no cut, camera move or title change. Movement inside the shot is not measured, and speech captions are not counted.
- **`outsideSafeArea`**: text under the buttons of social apps on a vertical frame. **`outsideFrame`** is text off the picture.
- **`tooShortToRead`**: a title shown for less time than reading it takes, at 15 characters a second. Captions are skipped, because they are also heard.
- **`musicUnderVoice`**: the usual distance between voice and music while someone speaks, and the stretches where it is under 6 dB. Music means tracks with `duckDb`, plus any named in `musicTrackIds`.
- **`cutsThroughSound`**: a clip edge with sound right up to both sides of the cut, usually a clipped word. Clips over steady noise cannot be judged and are left out.
- **`loudness`**: integrated loudness, true peak and range of the mix, before AAC encoding.
- **`slips`** in a transcript: fillers, immediate repeats, and lines started over within 25 seconds. They are candidates. Whisper often leaves fillers out, and a repeat can be intended.

None of this predicts reach or retention.

## Limits

- A first reading decodes the whole file, so a long recording takes a while. Later calls reuse it.
- Mixing the sound of a long edit takes longest; `sound: false` skips it.
- Speech needs whisper.cpp and its model from Settings → Local Tools.

The rules are in `src/shared/editReview.ts` and `src/shared/sourceEvidence.ts`, and the decoding in `src/main/editPerception.ts`. The sound is mixed by the export graph through `soundOnly` in `src/shared/ffmpegTimelineCompiler.ts`, so what is measured is what an export carries.
