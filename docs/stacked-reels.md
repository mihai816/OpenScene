# Stacked reels

Turn two to four recordings into one vertical video with the pictures stacked as equal rows.

## Ask for one

Import the videos, choose a local Ollama model that can see images, and ask in the project chat:

> Create a 15-second 9:16 Reel from these three videos. Show three panels stacked for the full duration and use the first video's audio.

1. `planReel` watches each whole recording on this computer and picks moments. It saves nothing in the project.
2. The approval card lists each panel, its times and why each moment was chosen.
3. Approving saves one new editable version. The project you started from is unchanged. Exporting is a separate request.

With fewer videos than panels, a video is used again with different moments. The card says so when there is not enough different footage. The panel you hear stays in one take so its sound is not cut up; ask for more moments to change that.

## Change one part

- "Move the middle panel slightly left" moves the framing of that row only. A picture with nothing hidden on that side is enlarged just enough to move.
- "Replace only the bottom panel with a closer shot" picks new moments for that row and keeps everything else.

Planning needs Focus on **Auto** or **Everything**; **Framing** is enough to move or zoom a row.

## By hand

1. Drag each video from the media library or your file manager onto the timeline. A video dropped where another one plays gets its own track.
2. Press **Stack** in the timeline toolbar. Videos that play at the same time become equal rows, with the top track as the top row. **Unstack** gives them the whole frame back.
3. To choose what shows in a row, select its clip, open **Video** in its properties and use **Panel**. For four videos two by two, choose **2 rows** and give each clip the left or right half under **Width**.
4. Mute the tracks you do not want to hear. Muting a video track keeps its picture.

## How moments are found

The app reads each source once at thumbnail size to measure what changes, then takes frames evenly across the whole length plus a few at the busiest points. The local model describes those frames and chooses among them by ID. The app works out every time range itself, so a model cannot propose a time outside the video. Speech is added when local transcription is set up.

The same notes answer questions such as "when does the dog appear?" through `findFootageMoments`.

Notes are kept in the app's data folder, separately for each project, and are remade when the file or the model changes. Frames are sent only to a local Ollama model. Cloud models are refused for this step.

## Limits

- 3 to 60 seconds, 2 to 4 rows, up to 5 moments in a row, and 64 changes in one edit.
- Framing is fixed within each moment. It is centred on where the subject usually is, and does not follow it.
- A crossfade between two moments of one row previews as a cut. The exported video dissolves it.
- With **Auto-approve edits** or **Full access**, a planned reel can be saved without the approval card. The project you started from still stays unchanged.
- Older versions of OpenScene cannot open a project that uses rows.
