# Remove flicker

Gym and living-room lamps often flicker faster than the eye sees. On video the picture then jumps in brightness, or between yellow and blue.

Select a clip, open **Effects**, and raise **Remove flicker** under **Adjustments**. 0.5 suits most footage. The agent can set it with `clip.effects` (`deflicker`, 0 to 1).

[Reel templates](reel-templates.md) measure every clip and use it on their own where the flicker is visible.

## Limits

- You see the result in the exported video, not in the preview. It needs the frames before and after, which the preview does not have.
- It evens out whole frames. Dark bands that roll through a picture stay.
- A higher value also softens quick real changes, such as stage lights.
- It makes an export slower: about 20 seconds for a ten-second reel in which every clip needs it.

## How it works

`src/shared/clipFlicker.ts` splits the picture into red, green and blue and runs FFmpeg's `deflicker` on each. FFmpeg's filter alone only evens out brightness, which leaves the colour jumping. On one lamp-lit clip the jump in colour went from 2.15 to 0.47 steps per frame; brightness alone left it at 2.16.

`readFlicker` in `src/main/motionProfile.ts` takes six short looks at a clip and reports the worst.
