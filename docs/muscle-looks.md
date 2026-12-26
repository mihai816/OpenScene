# Muscle looks

Select a clip, open **Effects**, and pick a look under **Muscle definition**. **Strength** fades it in from 1 to 100%.

| Look | Result |
| --- | --- |
| Muscle pop | Clearer muscle lines with natural skin |
| Shredded | Hard cuts and veins, muted colour |
| Stage light | Lit muscles against a darker gym |
| Iron | Gritty black and white |

Two sliders under **Adjustments** do the same by hand and combine with any other look:

- **Definition** deepens the shading between muscles.
- **Sharpness** brings out veins and fine detail. It also brings out noise in dark footage, so keep it low there.

They apply to the whole picture, not only to the person. The agent can use them through `clip.look` (`muscle-pop`, `shredded`, `stage-light`, `iron`) and `clip.effects` (`definition`, `sharpness`, 0 to 1).

## How it works

`src/shared/clipDetail.ts` adds back the difference between the picture's brightness and a blurred copy of it. Blur sizes are a share of the picture's short side, so resolution and preview size do not change the look. The export computes it with FFmpeg's `gblur` and `mix`; the Program Monitor uses an SVG filter with the same sum. Colour is left alone, so skin does not shift.

`gradeCssFilter` draws brightness and contrast in the preview along the same line as FFmpeg's `eq`. Saturation is exported with `hue`, because `eq` left black and white slightly green.
