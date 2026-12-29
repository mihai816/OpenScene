# Where exports are saved

A finished video is saved in the `exports` folder inside its project. **Save to** in the export window, or **Settings → Export folder**, picks one folder for all projects instead. **Use project folder** goes back.

- **Edits.** An edit's videos go to the project it belongs to, so deleting the edit keeps them. Finished shorts made with AutoClip go there too.
- **Projects in the app's storage.** Their folder is `projects/<id>` in the app's data. **Reveal** opens it. When such a project is deleted, its videos move to `exports` in the app's data.
- **A missing folder.** If the chosen folder cannot be found, for example because its drive is not connected, the export stops and says so. The folder is not created again.
- **Older videos.** A change applies to the next export. Videos stay where they were saved, and Open and Reveal still find them.
- **Pictures a second.** An export keeps the rate its videos were filmed at when they agree: 24, 25 or 30, and half of 48, 50 or 60. Videos filmed at 25 used to be exported at 30, which shows every fifth picture twice and stutters in every movement. When the videos differ, or a rate cannot be read, the export has 30. Shorts made with AutoClip ask for 30 themselves. The code is `footageFrameRate` in `src/shared/exportTypes.ts`.
- **Working files.** Copies of the footage used during an export, and videos the app only needs for a moment, stay in the app's data.

The choice is in `export-folder.json` in the app's data. The window is told the folder's name only; its path stays in the main process. The code is in `src/main/exportFolder.ts`.
