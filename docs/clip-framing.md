# Framing mixed sources

Clips are drawn at their source pixel size times their scale, centred in the output frame. Sources of different sizes therefore need fitting before they share one video.

## In the editor

Select a clip and open **Video → Transform**. **Fit frame** shows the whole picture, with black bars where the shapes differ. **Fill frame** covers the frame and crops the overflow equally from both sides. Both recentre the clip and can be undone. Adjust Position afterwards to choose what a crop keeps.

Both buttons use the frame selected under **Export → Frame**. When a project has its own frame, that menu lists it as **Project**; another choice there applies to exports from this computer and is not visible to the agent.

## In an edit batch

```json
[
  { "action": "output.set", "shape": "portrait" },
  { "action": "clip.fit", "mode": "cover" }
]
```

`output.set` accepts `portrait` (1080×1920), `landscape` (1920×1080), `square` (1080×1080), or an even `width` and `height` from 16 to 7680. `source` removes the setting, and the leading clip decides again.

`clip.fit` accepts `contain` or `cover`. Without `clipId` it fits every video clip, including overlays such as picture in picture.

### Keeping a subject in view

`pointX` and `pointY` say where the subject is in the source picture, from 0 (left, top) to 1 (right, bottom). The crop centres there and stops at the edge of the picture. For a subject that moves, give one clip a `path`:

```json
{ "action": "clip.fit", "clipId": "clip-1", "mode": "cover", "path": [
  { "atMs": 0, "pointX": 0.3, "pointY": 0.4 }, { "atMs": 2500, "pointX": 0.7, "pointY": 0.4 } ] }
```

A point or a path replaces earlier scale and position keyframes on that clip.

### Punching in

`clip.punch` moves closer to a point from `atMs` to `endMs`, then returns to the framing it left. `zoom` is 1.02 to 4. `rampMs` 0 jumps like a cut to a closer shot; 150 to 400 pushes in. Without a point it zooms on what is already in the middle. It writes ordinary scale and position keyframes, so it can be edited by hand.

## Limits

- The points come from whoever watched the footage. There is no automatic subject detection or tracking.
- A fit is a saved scale. Changing the frame later, or applying a canvas workflow, needs a new fit.
- A source needing more than 8× enlargement is refused. Enlarged footage looks soft.
- The frame is saved in the project timeline as an optional `output` key. OpenScene 0.12.0 and earlier cannot open a project that contains it, or a clip scaled above 2×.

The Program Monitor uses the same geometry as the export: it converts source-relative scale and output-pixel positions to the preview pane.
