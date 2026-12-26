# Sound: ducking, cleaning, loudness, pauses and beats

- **Ducking.** `track.mix` accepts `duckDb` (0–30) on an audio track. The export lowers that track by up to that much whenever another track or a video clip is heard. 10–14 suits music under speech.
- **Noise reduction.** `clip.effects` accepts `denoise` (0–1) for steady background noise such as hiss or a fan. It removes roughly 6–18 dB. High values thin out soft consonants.
- **Loudness.** `audio.loudness` brings the whole export to one level in LUFS (−24 to −9); `null` turns it off. −14 suits social platforms. It is a single live pass, so a very uneven mix can land a little off target.
- **Pauses.** `removeProjectPauses` listens to the voice clips on the timeline, cuts quiet stretches from every track and timed title, and saves a child edit. Ducked music tracks play straight through. It works on sound level and does not detect filler words. Music under the voice in the same file hides the pauses.
- **Beats.** `findProjectBeats` returns the tempo and beat times of one clip in timeline time, for the first four minutes. It is read-only and does not mark bars or downbeats.

## Hearing it in the preview

When an edit uses ducking, noise reduction, loudness, panning, a boosted track or a changed clip speed, the app renders its sound half a second after the last change and plays that file in the preview instead of the clips. It comes from the same FFmpeg graph as the export. Until it is ready, and if it cannot be made, the clips play as recorded and a line under the picture says so. Changes to the picture or titles do not render the sound again. The files are uncompressed, about 12 MB a minute; the last four are kept in the app's data folder and removed when the app closes. Ten minutes of sound takes about 3 seconds to prepare on the development computer, or 17 with loudness on.

Checked on 2026-12-26 in the real app window on Windows, driven by a script with a throwaway profile: a 20-second edit with ducking was ready 2.7 seconds after the change, stayed within about 50 ms of the picture for five seconds without a jump, and left no files after closing. Nobody has listened to it yet. AutoClip's own candidate preview still plays clips as recorded.

Analysis runs locally with FFmpeg.

The rules are in `src/shared/audioRhythm.ts`, the decoding in `src/main/audioAnalysis.ts`, and the export filters in `src/shared/ffmpegTimelineCompiler.ts`.
