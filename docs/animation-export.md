# Keyframes and crossfades

`src/shared/clipKeyframes.ts` holds the one rule for animated clip properties (opacity, scale, positionX, positionY, rotation, volume). The Program Monitor samples it and `ffmpegTimelineCompiler.ts` compiles it to an FFmpeg expression, so an animated clip looks the same in the editor and the exported file.

- `interpolation` on a keyframe shapes the segment that starts there: `linear`, `hold`, `easeIn`, `easeOut` or `easeInOut`. The nearest value holds outside the keyframed range.
- Splitting, trimming and retaining a range sample the value at each new edge, so a cut inside an animation does not jump. A cut inside an eased segment keeps the edge values and restarts the easing curve from the cut.
- Animated opacity uses FFmpeg's `sendcmd` with expressions (FFmpeg 4.4 or later). Projects without opacity keyframes do not use it.

A `crossfade` is a true dissolve in the exported file. Clips on a track touch and never overlap, so each side borrows up to half the transition from footage trimmed off that clip, and holds its edge frame where there is none. Timeline positions, source ranges and sound are unchanged. `fade` and `dipToBlack` still pass through black.

The Program Monitor dissolves too: `crossfadeForClip` gives both pictures and their strength at a moment, and `ProgramMonitorDissolve.tsx` draws them. Both are loaded shortly before the crossfade. If one is not ready in time, the preview shows a plain cut.
