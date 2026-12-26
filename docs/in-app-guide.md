# In-app guide

An overlay for people learning the editor. A ring marks the control a step is about, and a card beside it explains what to do. The app stays fully usable underneath, so the guide can be left on while working.

## Turning it on and off

- The **Guide** switch at the right end of the status bar
- `F1`
- **Help** (`?`) in the sidebar

It turns on by itself once, after first-run setup. After that the last choice and step are remembered on this computer. It is hidden in Settings.

The card can be dragged by its header. Moving through the guide opens the view a step needs. Switching views yourself never moves the guide; the card then offers a button back.

## What it teaches

| Chapter | Advice |
| --- | --- |
| Get started | Add a video, the three views, choosing a model |
| Ask for an edit | One change at a time; set Focus; mark a part and give its times; check before approving; go back to a good version instead of patching a bad one |
| Work in order | Frame, story, pauses and speed first; then transitions, colour, sound and captions |
| Finish | Small fixes by hand, Nodes, watching the edit through, export |

**Put in message box** writes an example request and sets the matching Focus. It never sends anything. Trying another example replaces the last one; text you wrote is kept.

### Limiting the agent to part of a video

Two limits work together, and only one is enforced:

- **Focus** limits what kind of change is allowed. The app refuses anything else.
- **Times** limit where. They are an instruction in the message, so the result needs checking on both sides of the part.

Colour, speed and framing apply to whole clips. To change part of one, split it at both ends in Edit and select the piece. The guide then fills in that piece's timeline times.

### Why the order matters

The order follows the built-in `social-video` skill, with speed and colour added. Steps that change the length come first because transitions, music and captions are placed against the final timing. Pauses and captions use **Everything**, since the tools for them are not available in a narrower focus.

## Changing it

Steps and stages are in `src/renderer/src/guide/editorGuideSteps.ts`, with Korean in `editorGuideTranslations.ts`. A step names its control through a `data-guide` attribute. `tests/editorGuide.test.ts` fails if a control or a translation is missing.
