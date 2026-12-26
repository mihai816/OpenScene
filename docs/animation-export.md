# Keyframes and crossfades

`src/shared/clipKeyframes.ts` holds the one rule for animated clip properties (opacity, scale, positionX, positionY, rotation, volume). The Program Monitor samples it and `ffmpegTimelineCompiler.ts` compiles it to an FFmpeg expression, so an animated clip looks the same in the editor and the exported file.

- `interpolation` on a keyframe shapes the segment that starts there: `linear`, `hold`, `easeIn`, `easeOut` or `easeInOut`. The nearest value holds outside the keyframed range.
- Splitting, trimming and retaining a range sample the value at each new edge, so a cut inside an animation does not jump. A cut inside an eased segment keeps the edge values and restarts the easing curve from the cut.
- Animated opacity uses FFmpeg's `sendcmd` with expressions (FFmpeg 4.4 or later). Projects without opacity keyframes do not use it.

A `crossfade` is a true dissolve in the exported file. Clips on a track touch and never overlap, so each side borrows up to half the transition from footage trimmed off that clip, and holds its edge frame where there is none. Timeline positions, source ranges and sound are unchanged. `fade` and `dipToBlack` still pass through black.

The Program Monitor dissolves too: `crossfadeForClip` gives both pictures and their strength at a moment, and `ProgramMonitorDissolve.tsx` draws them. Both are loaded shortly before the crossfade. If one is not ready in time, the preview shows a plain cut.

## Zoom and whip transitions

`zoom` and `whip` keep the cut and move the pictures across it: the outgoing clip speeds up towards the cut, and the incoming one arrives still moving and settles. A whip also blurs around the cut. No extra footage is needed. The picture grows by twice what it travels, so one that filled the frame still fills it at full swing. The rule is `transitionMoveForClip` for the preview and `transitionMoveExprs` for the export, in `src/shared/timelineTransitionLogic.ts`.

## Shake

`clip.shake` jolts a clip from `atMs` and dies away over `durationMs` (100 to 2000, default 400). `strength` is 0.1 to 1. It writes ordinary scale and position keyframes, always the same ones for the same edit, and refuses a stretch where the framing already moves.

## Speed ramps and freeze frames

`clip.ramp` plays part of a clip at a different speed, easing over `rampMs` (default 200) at each side. A clip has one speed, so a ramp is a row of short clips cut from the same footage without a gap. Captions, beats and pause cutting therefore keep working on it.

`freezeProjectFrame` saves one frame at full size as a picture in a child edit and holds it for `holdMs`. The clip is silent during the hold.

Both move later clips on the same track so they still follow. Other tracks and titles keep their times. Both refuse a clip with a camera move over its whole length. The rules are in `src/shared/clipRetime.ts`.

## Overlays

A picture with transparency on a higher video track lies over the clips below it, in the export and in the preview. The preview also plays the sound of the clips underneath. Clips that fill a panel row refuse `clip.punch`, `clip.shake`, `clip.ramp`, freezing, and `zoom` or `whip` on their cuts, since these would cover or outlast the other rows. A crossfade on the top track hides the lower tracks in the preview while it runs; the export shows them.

`chromaKey` makes a green or blue studio screen transparent, and `chromaKeyStrength` sets how much of it goes. It is one straight-line rule, in `src/shared/chromaKey.ts`, so the preview filter and the export agree. It does not remove colour spilled onto the subject, and bright yellow or cyan clothing suffers.

`timeline.progressBar` draws a line along the top or bottom that fills as the video plays. It lies over titles and is part of the exported picture.
