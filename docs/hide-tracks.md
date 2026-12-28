# Hiding tracks and text

Press **Hide** on a video track, or on the **Text** row, to see the video without it. Press **Show** to bring it back. Nothing is deleted, and undo works.

- A hidden video track loses its picture and keeps its sound. Use mute for the sound. Audio tracks have no picture, so they have mute only.
- The Text row holds every title, caption and imported subtitle, so they are hidden together.
- Exports leave hidden things out, like the preview. The export panel names what is hidden. A separate subtitle file is still written when it is chosen.
- Hiding never changes the length, the frame size or the sound. Where only a hidden track has a clip, the picture is black.
- Adding a title or captions shows the text again, so new words are never invisible.
- It is saved with the project and kept when an edit is cut into a new version.

The agent uses `track.visibility` (`trackId`, `hidden`) and `title.visibility` (`hidden`), and sees what is hidden when it reads the timeline.

The rule is `shownTimeline` in `src/shared/trackVisibility.ts`. Everything that draws or measures the picture reads it.
