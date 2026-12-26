# Sound: ducking, cleaning, loudness, pauses and beats

- **Ducking.** `track.mix` accepts `duckDb` (0–30) on an audio track. The export lowers that track by up to that much whenever another track or a video clip is heard. 10–14 suits music under speech.
- **Noise reduction.** `clip.effects` accepts `denoise` (0–1) for steady background noise such as hiss or a fan. It removes roughly 6–18 dB. High values thin out soft consonants.
- **Loudness.** `audio.loudness` brings the whole export to one level in LUFS (−24 to −9); `null` turns it off. −14 suits social platforms. It is a single live pass, so a very uneven mix can land a little off target.
- **Pauses.** `removeProjectPauses` listens to the voice clips on the timeline, cuts quiet stretches from every track and timed title, and saves a child edit. Ducked music tracks play straight through. It works on sound level and does not detect filler words. Music under the voice in the same file hides the pauses.
- **Beats.** `findProjectBeats` returns the tempo and beat times of one clip in timeline time, for the first four minutes. It is read-only and does not mark bars or downbeats.

Ducking, noise reduction and loudness are heard in the exported video. The editor preview plays clips as recorded. Analysis runs locally with FFmpeg.

The rules are in `src/shared/audioRhythm.ts`, the decoding in `src/main/audioAnalysis.ts`, and the export filters in `src/shared/ffmpegTimelineCompiler.ts`.
