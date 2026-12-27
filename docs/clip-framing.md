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

### Following a subject automatically

This is off until you choose otherwise under **Video → Transform → Tracking**. The choice covers the whole app.

| Tracking | What happens |
|---|---|
| Off | No button, and the agent is not told that tracking exists. |
| On | The crop follows whatever is pointed at. |
| Auto | It follows too, but the crop stays still when the picture already fits the frame, the subject fills more than 80% of the crop, it wanders less than 15% of the crop, or it is not followed reliably. The reason is shown. |

Auto calls tracking unreliable when the subject is out of sight for more than a quarter of the clip, or when following it to either end and back does not return to where it started. It judges size only from what the agent reports, so a close-up chosen with the button is not recognised by size.

With tracking on, choose **Follow subject**, then click a person or thing in the picture. A face works better than plain clothing. The app follows that spot through the whole clip, forwards and backwards from the playhead, and writes ordinary position keyframes that can be edited or undone. The agent does the same with `followProjectSubject`, which saves a child edit.

- It compares brightness patterns in small frames decoded by FFmpeg, 8 a second, on this computer. There is no AI model and it does not know what a person is.
- The picture rests until the subject leaves a small zone, so small sways do not shake the shot.
- When the subject is covered, turns away or leaves, the picture waits where it was, and those times are reported.
- A clip that already has the shape of the frame has no room to move. With On, the button then moves in to 1.3×; the agent sets `zoom`.
- One shot at a time, up to 5 minutes. A cut inside the clip usually loses the subject.

### Cutting a clip to a shape

Under **Video → Shape**, a clip can be cut to a circle or a rounded square, for example a round face camera. **Across** and **Down** choose what is inside, **Size** how much of the picture's short side it takes, and four buttons place it in a corner at 32% of the frame's width. On vertical video the corners stay clear of the buttons social apps draw. Put the clip on a video track above the footage it should cover.

```json
{ "action": "clip.mask", "clipId": "face", "shape": "circle", "focusX": 0.6, "focusY": 0.2, "size": 0.4, "corner": "bottomRight", "width": 0.32 }
```

- The shape is measured in the source picture and does not move with a person. Position, scale and rotation then belong to the middle of the shape.
- `shape: "none"` brings back the whole picture where it was. A clip in a stacked row cannot be cut, and `clip.fit`, `clip.punch` and subject tracking refuse a cut clip.
- There is no border or shadow around the shape.
- The cut is made for every frame of the export. A small face camera adds little; a circle as tall as a 1080p picture adds about 1.5 seconds per second of video.
- OpenScene versions before this one cannot open a project that contains a shape.

### Punching in

`clip.punch` moves closer to a point from `atMs` to `endMs`, then returns to the framing it left. `zoom` is 1.02 to 4. `rampMs` 0 jumps like a cut to a closer shot; 150 to 400 pushes in. Without a point it zooms on what is already in the middle. It writes ordinary scale and position keyframes, so it can be edited by hand.

## Limits

- Someone has to point at the subject once. Nothing finds it automatically.
- A fit is a saved scale. Changing the frame later, or applying a canvas workflow, needs a new fit.
- A source needing more than 8× enlargement is refused. Enlarged footage looks soft.
- The frame is saved in the project timeline as an optional `output` key. OpenScene 0.12.0 and earlier cannot open a project that contains it, or a clip scaled above 2×.

The Program Monitor uses the same geometry as the export: it converts source-relative scale and output-pixel positions to the preview pane.

## Mirrored footage

Footage filmed through a gym mirror or with some front cameras shows its lettering backwards. Select the clip, open **Video** and press **Swap left and right**. Press **Show as filmed** to undo it. The agent uses `clip.mirror`, and [reel templates](reel-templates.md) do it by themselves when the model reads backwards words on clothes or weights.

A picture that fills the frame is flipped about the middle of the frame, so whoever stands in the middle stays there, and camera moves turn around with it. A sticker, a face in a corner or a panel row is flipped where it is. Points such as `pointX` always mean the source file, also after flipping. The rule is in `src/shared/clipMirror.ts`.
