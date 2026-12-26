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

## Limits

- Fitting is centred. There is no subject detection or tracking.
- A fit is a saved scale. Changing the frame later, or applying a canvas workflow, needs a new fit.
- A source needing more than 8× enlargement is refused. Enlarged footage looks soft.
- The frame is saved in the project timeline as an optional `output` key. OpenScene 0.12.0 and earlier cannot open a project that contains it, or a clip scaled above 2×.

The Program Monitor uses the same geometry as the export: it converts source-relative scale and output-pixel positions to the preview pane.
