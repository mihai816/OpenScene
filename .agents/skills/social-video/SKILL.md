---
name: social-video
description: >
  Cut footage into a short vertical video that holds attention on TikTok, Reels
  or Shorts. Covers the opening, pacing, captions, sound, safe areas and the
  ending, using the editor's own tools. Use when the user asks for a social
  video, a reel, a TikTok, a short, or something more engaging.
allowed-tools: freezeProjectFrame, mapProjectSource, readProjectTranscript, measureProjectEdit, getProjectTimeline, getEditingCapabilities, watchProjectVideo, watchProjectEdit, transcribeProjectVideoRange, createProjectEdit, removeProjectPauses, findProjectBeats, captionProjectEdit
---

# Social video

These are starting points, not rules. The user's direction, their brand style and what the footage actually contains come first.

## 1. Find the point

Read the timeline. For each source call `mapProjectSource` and `readProjectTranscript`, then watch the moments that look strongest. Write one sentence saying what a viewer gets from this video. If the footage does not support one, say so and ask what it should be about.

Ask only what changes the cut: platform, target length, and who it is for. Without an answer, assume vertical 1080x1920 and 20 to 40 seconds.

## 2. Open on the strongest moment

The first two seconds decide whether anyone stays. Pick one:

- the result, shown before how it was made
- a claim or question the rest of the video answers
- something already moving, or a reaction

Start on the first word or the first movement. Cut greetings, logos and "in this video". If the hook is a later line, move it to the front with `clip.add` from the same source range.

Whatever the opening promises must happen later. Do not write a hook the footage cannot pay off.

## 3. Build in this order

Each step works on the saved child of the one before it. Order matters: captions and music are placed against final timing.

1. **Frame.** `output.set` shape portrait, then `clip.fit` cover with `pointX`/`pointY` on the face or product, so it stays in view. If the subject moves, give a `path`.
2. **Structure.** Keep only ranges that serve the sentence from step 1. Remove repeats and false starts; `slips` in the transcript lists likely ones.
3. **Pauses.** `removeProjectPauses` for talking footage. Leave a pause that lands a joke or a reveal: raise `minPauseMs`, or skip this step.
4. **Movement.** Change something on screen every two to four seconds: a new shot, a cutaway, a punch-in or a title. For a punch-in, use `clip.punch` on the subject: zoom 1.1 to 1.2 to vary a talking shot, up to 1.5 on a key word. Use `clip.ramp` to dwell on the best second of an action, and `freezeProjectFrame` for one reveal, both before captions. Save `clip.shake` for one impact or drop, and `zoom` or `whip` transitions for a change of scene. Hard cuts are the default. Use a crossfade only for a change of time or place.
5. **Sound.** Keep the voice clear: `duckDb` 10 to 14 on the music track, `denoise` near 0.4 only if there is audible hiss, and `audio.loudness` -14. For montage, call `findProjectBeats` and cut on its times, usually every second or fourth beat. New cuts settle on the nearest pause, scene change or beat by themselves; leave them there.
6. **Captions.** `captionProjectEdit` last. Two to four words at a time. In vertical video it places them clear of app controls.

## 4. Keep text where it can be seen

In a vertical frame, app buttons and captions cover the edges. `getProjectTimeline` returns `safeArea` in output pixels. Keep titles, faces and products inside it. Use caption placement `lower`, `center` or `top`, not `bottom`. Paid placements need more space below.

A hook title should be under eight words and stay up long enough to read twice.

## 5. End on purpose

Stop as soon as the promise is paid. Do not fade to black or add an outro unless asked. If the last frame can lead back into the first, the replay is seamless. Ask for one action at most, and only if the user wants one.

## 6. Check it

Call `measureProjectEdit`, naming the music tracks. Fix text outside the safe area, buried speech and clip edges that cut through a word. Judge long still stretches and silences yourself: some are meant.

Then use `watchProjectEdit` with `atMs` for 0, 1000, 2000, each new layout and the last moment. Ask of the frames:

- Would the first frame make sense with the sound off?
- Is any text cut off, covering a face or outside the safe area?
- Does any stretch longer than four seconds look the same?

Fix what fails once, then report. After heavy cutting, `readProjectTranscript` without `assetId` shows what a listener hears. Say what you could not check.

## Do not

- Promise views, reach or retention.
- Invent quotes, statistics or results for a hook.
- Use music the user has not supplied or does not have the right to use.
