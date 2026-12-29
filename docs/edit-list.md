# The list of edits

Every project in the sidebar lists its edits as rows with a picture. The newest is first and the original is last. An edit made from another edit does not move inward; its row says "from Edit 6" instead.

A row shows a picture of the finished edit, its length, how many clips it has, when it last changed and what it was made from. Pictures are drawn in the background, one at a time. The open edit gets a new picture when you open another one.

- **Star** the edits you like. They stay at the top.
- **Exported** marks an edit once a video of it is finished. Videos exported before this existed are recognized by the receipt saved beside them. The mark stays when you change the edit afterwards.
- **Clean up…** lists all edits and ticks the ones to delete: those without a star that were never exported and are not open. Change the ticks, then confirm. If nothing is starred, nothing is ticked. Deleting is permanent; the original, your videos and your chats stay.
- **Group edits…** keeps several edits in a folder, as before.

Stars and export marks are saved in `edit-marks.json` in the app's data folder and pictures in `edit-pictures`, not in the project. Older versions of OpenScene can still open the projects, and a project folder moved to another computer arrives without them.
