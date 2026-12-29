# Clips from footage without speech

AutoClip can pick clips by what is on screen. Use it for gym sets, sport, or any long recording where nobody explains what is happening.

## Ask for them

Open the project, choose a local Ollama model that can see images (or [Claude](#using-claude)), and say what the clips should show:

> Make clips of every working set. Skip the rest periods.

> Make three clips of the deadlifts, 20 seconds at most.

The agent passes your description to `createAutoClipShorts` as `visualCue`. In **Shorts editing** it is the **What to look for** field.

Describe what can be seen: the exercise, the equipment, clothing, someone walking up to the bar. The app sees still pictures, so it cannot count repetitions, judge form or tell which set was hardest.

Each clip becomes an editable version with an MP4, like other shorts. Leave the number out to get every part that fits, up to 12. If there are more, the result says where they are.

## How parts are found

1. FFmpeg reads the video once at thumbnail size to measure movement.
2. The model looks at one frame every 4 seconds, up to 240, plus up to 24 at the busiest moments of a recording longer than about 24 minutes. For each one it says whether it shows what you asked for.
3. Frames that fit are joined into parts. A pause of up to 10 seconds stays inside a part; a longer one separates two.
4. The model looks closer around the start and end of each part, to about a second.
5. The model is asked again, in different words, about up to 8 frames of each part. A part that fewer than half of them confirm is dropped, and the result says where it was.
6. A part longer than the limit keeps its busiest stretch. Movement also decides which parts come first when there are more than you asked for.

The model only answers whether a frame fits. The app works out every time, so a clip cannot lie outside the video.

Speech and music are not used: nothing is transcribed, and song lyrics cannot be chosen or shown as captions.

Without a description, a video in which no speech is found is searched for physical action in the same way. If the selected model cannot see images, AutoClip falls back to scene cuts.

## Framing

A clip fills the upright frame around the person when their whole body stays inside the crop. If they move across the picture, or their place is not clear, the whole picture is kept with bars. **Show the whole picture instead of filling the frame** always keeps it. Either way it is ordinary clip framing and can be changed in the editor.

## Long recordings

- An untouched recording on the timeline is read directly. An edited timeline is rendered first.
- Each clip keeps its own part of the source with 10 seconds of room on both sides, not a copy of the whole file.
- In a recording longer than 16 minutes the frames are more than 4 seconds apart, up to 15 seconds at one hour. A shorter action can fall between them.

## Using Claude

Footage stays on this computer unless you turn on **Let Claude look at my footage**, in **Settings → Data & Privacy** or under **What to look for** when Claude Code is the selected model. It is off by default, and the agent cannot turn it on.

When it is on and Claude Code is selected, still pictures and your description go to Anthropic through the Claude Code program and account you are signed in with. OpenScene does not read that sign-in. The video file and its sound are not sent.

Every request counts towards your plan's limits: one for every four pictures. A search of a 5-minute video took 19 to 35 requests; one of an hour needs at least 66. Turning the switch off stops a running search at its next request, and so do two failures in a row, such as being signed out.

Other cloud models are refused when you give a description. Reels made from footage search still need a local model.

## Code

The rules are in `src/shared/visualCue.ts`, the looking in `src/main/visualCueFinder.ts`, and the cutting in `src/features/shorts/main/videoSection.ts`.
