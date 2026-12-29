# Trending songs and sound left out of an export

## Songs from Instagram

**Choose a song from Instagram**, under Music on Make a reel, Shorts editing, Generate video and in the Audio tab of the editor, lists the songs or original sounds Instagram reports as trending, and searches the rest. It uses the Instagram account connected under Publishing Accounts, through Meta's [Audio API](https://developers.facebook.com/documentation/instagram-platform/content-publishing/audio-api). **Use** remembers a song for the open project. It is added when the project is published as a reel, from the export panel or by the agent.

- Only songs Meta clears for other apps are listed, so some that Instagram itself offers are missing.
- Instagram joins the song to the reel. OpenScene never puts it in a project or an MP4. Its preview is fetched when needed and is not saved.
- Meta's documentation has no setting for where the song starts.
- Song and video volume run from 1 to 100. To silence music that is already in the edit, leave it out of the export instead.

### Hearing it before choosing it

**Play** asks Instagram for its own preview, also when the list came without one. If there is none, or it does not play, the list plays a 30-second sample of the same song from Apple's public search, named as such and with a link. Only the song's title and artist are sent to Apple, and only after pressing Play. Apple allows its samples in a list but not beside a video, so the preview of an edit and the tempo of the cuts use Instagram's preview only. A sound that neither has, such as somebody's own recording, can be opened on Instagram when Instagram gives a link.

### Your own music folder

**Choose my music folder…** in the list of songs points OpenScene at a folder once. It looks through the folders below it for MP3, M4A, FLAC, WAV, OGG, Opus, AAC, AIFF and WMA files, and reads the title and artist from the file or from a name such as `Artist - Title.mp3`. A slowed, live or remixed version counts as another song.

A song that is there is marked **In my folder**. It plays in full in the list and with the video, also when Instagram has no preview, and reels are cut to its tempo. New files are found when the list is opened. The files are only read, are never sent anywhere, and the song still stays out of the project and the MP4: owning a recording does not allow publishing it, and Instagram adds its own licensed copy. Files with copy protection (M4P) cannot be used.

### Using your own song in shorts

**Choose a song from this computer**, under Music on Shorts editing, lists the songs in that folder and the sound files of the project, each with **Play** and **Use**. **Choose a file…** takes a song from anywhere else. Unlike a song from Instagram, it becomes part of the video: it is copied into the project and into every short, on a track named Music that starts at the first frame, and it is in the MP4. Kinds that projects do not keep, such as FLAC, are copied as M4A. The song steps back while somebody speaks, and the short is brought to the usual loudness. A project has one song at a time, so choosing one here replaces the one from Instagram and the other way round. Only post music you may use.

### Hearing it with the video

A chosen song plays with the video in the preview, from the first frame, with a line under the player to switch it off and set the song and video volume. The same volumes are used when publishing. This is an estimate of the reel: Instagram may start the song at another point and may balance the sound differently. The preview Instagram supplies can be shorter than the video; the line then says where it ends. Music already on an audio track is heard as well, as it would be in the reel unless it is left out of the export.

### What the daily list shows

While OpenScene is open and Instagram is connected, it asks for both lists once a day and saves the song names in `instagram-sounds.json` in the app's data folder, for 60 days. From the second day a song is marked new, or with the number of checked days it was listed, and songs that left are named. Days when the app was closed are not checked. Instagram gives no play counts, growth or documented order, so none are shown.

## Leaving a sound out of one export

Every audible track is exported by default. Under **Sound in this export**, clear an audio track to render that file without it, for example a song used to time the cuts that will be added again in TikTok or Instagram. The project keeps the track, and the choice returns to "everything" when another project is opened. The sound of the video clips stays. If the audio track runs longer than the picture, the file ends with the picture.

The export's provenance file names the tracks that were left out. The agent does the same with `excludedAudioTrackIds` on `exportProjectVideo`.

## For the agent

`findInstagramSounds` lists or searches songs and asks for approval each time, because it uses the account and sends the names to the chat model. `publishExportedVideo` accepts `song` for Instagram only, with the exact title Instagram gave, so the approval card names the real song.

## Checked

On 2026-12-26, in the real app window on Windows with a throwaway profile and a stand-in for Instagram: listing, preview, choosing, playing a chosen song with the video (within 0.07 seconds of the picture over four seconds), both exports and the publish request. The music was in the first file and absent from the second. **Not checked:** the real Instagram service, a published reel, macOS and Linux. Meta's example attaches a song to a video given as a link, while OpenScene uploads the file, so the first real reel should confirm that the song is there.

The code is in `src/features/music/main/instagramSounds.ts`, `src/features/music/shared/instagramSounds.ts` and `src/shared/exportSound.ts`.
