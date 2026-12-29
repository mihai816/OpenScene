# Where the agent's cuts land

A model is good at choosing what to keep and bad at saying where that starts to the tenth of a second. So the agent chooses, and the app sets the exact time when `createProjectEdit` saves the edit. Everything is measured on this computer with FFmpeg.

Each cut the edit made is checked in this order:

1. **Somebody speaks there:** it moves to the nearest pause. Finishing a phrase is preferred over dropping its last word.
2. **The picture jumps within a quarter of a second inside the clip:** it moves to the jump, so no frames of another shot flash by.
3. **Music plays and nobody speaks:** it moves to the nearest beat, at most a quarter of a second away.

Kept ranges move up to 1 second and everything after them moves along. Placed or trimmed clips move up to 0.6 seconds and share the difference with their neighbour, so music and titles stay in step. `cutsSettled` in the answer lists every move.

## What stays where it was put

- Everything, with `exact: true`. The agent sends it when the user named exact times.
- Cuts that were there before the edit, and splits that take nothing out.
- Clips with keyframes, cuts with a transition, and cuts that share their moment with a different clip on another track.
- Timelines that already have speech captions, canvas edits, and edits limited to one aspect such as sound.
- Anything that could not be measured within 25 seconds. Measuring never refuses an edit.

A cut never moves into a part that was left out by Remove people.

## How speech is recognised

If the file was transcribed before, the measured words decide. Otherwise the sound has to rise and fall clearly, which music and a loud room do not. Over music, a video whose [clip note](clip-notes.md) does not say `talking` follows the beat. Reading the transcript first gives the most reliable cuts in talking footage.

## Watching footage

`watchProjectVideo` gives every shot at least one frame when the picture cuts, up to its number of frames, and names the cuts in source time. Ranges over 3 minutes are searched only if `mapProjectSource` already read the file. After `readProjectTranscript` was approved for a file, the frames come with what is said around them, in that chat and with that model only.

The rules are in `src/shared/cutPlacement.ts` and the measuring in `src/main/editPerception.ts`.
