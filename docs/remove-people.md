# Remove people

Decides who may be seen before you make anything from your footage. You can take people out, or keep only the moments of some of them. Your videos stay whole: OpenScene remembers which parts to skip and cuts them when you export.

## Using it

1. Open **Remove people** in the sidebar, above **Make a reel**. Add your videos, or drop them on the page.
2. Press **Find people**. OpenScene shows everybody it recognised.
3. Choose what you want:
   - **Take people out**: every video has its own choice. Click who should go from it. In the videos where you do not click them they stay. **Remove somebody from all videos at once** is a shortcut.
   - **Only these people**: click everybody the video is about. Only their moments stay, from all videos. Turn on **Keep moments with others in them too** when other people may be next to them.
4. Look at the bars. Green stays, red is left out. They change as you click.
5. Press **Leave these parts out**, then **Make a reel**, or go on in the editor.

If the same person is shown twice, click both.

## Nothing is cut until you export

The times are kept with each file in the project. No file is copied, split or changed.

- **Timeline**: left-out parts are striped red. You can still move the playhead there to look.
- **Playing** jumps over them.
- **Media list**: shows how much of a video is used, for example "03:20 of 17:41 used".
- **Make a reel, shorts and the chat** do not choose moments from them.
- **Export** skips them and closes the gaps. The export panel says how long the video becomes. Sound is cut with the picture; music that ducks under speech plays on.

Come back to the page to change your mind. The people found and your choice are still there, so no new search is needed. **Use everything again** takes all marks away. Edits made from this project get the same marks when they are made; a later change here does not change those edits.

Videos you add after the search are not marked, so everybody can be seen in them. The page names them and asks you to search again.

## What counts

- **Their whole time in the picture** (default) runs from when somebody comes in until they leave, also while their face is turned away or covered. OpenScene follows their body and clothes for this. It gives few, clean cuts.
- **Only while their face shows** keeps their back, arms and clothes. More footage stays, with more cuts.
- **Keep them in the background** only counts them where their face is at least 5% as tall as the short side of the picture, or their body at least 45% of its height.
- **Also where it may be them** adds faces that are too blurred or turned to be sure.

With **Only these people**, somebody else counts only when they are close: a face of 11% or a body of 75% of the picture. Strangers in the background do not spoil a moment.

A photo is used or left out as a whole.

### Room and short pieces

- 1 second around a stay, 0.4 seconds around a face.
- What is left between two moments of a person who was taken out goes too when it is shorter than 6 seconds.
- With **Only these people**, moments shorter than 2.5 seconds are not used.

## Limits

- Watch the result once before you post. A person can be missed when they show for less than a quarter of a second, are mostly covered, or are never seen with a clear face.
- Somebody without a visible head, such as a person standing behind a bench, does not count as seen, and may stay in the video.
- People who wear the same colours can be mixed up while their faces are hidden. People who look much alike can be taken for one person.
- The voice of a removed person stays where they are not in the picture.
- Up to 200 videos and photos at a time.
- The page is for the desktop app. The chat cannot choose people, because that needs your eyes.

## Privacy

No model has to be chosen, and nothing leaves this computer. What makes a face or clothes recognisable is kept in memory during the search only.

So that you can change your choice later, OpenScene keeps small pictures of the people found, the times they are seen and your choice, in the `people` folder of its app data, one file for each project. The file is deleted with the project.

## Speed

The search looks at 4 pictures of each second. It depends on the length of the footage, not on the number of people. Marking takes a moment, because nothing is written but the times.

Decoding uses an NVIDIA card when there is one, then other graphics hardware, then the processor. Macs with an Intel processor use a slower version of the search, because its runtime has no native files for them.

## Code

| Part | Where |
|---|---|
| Finding and comparing faces | `src/features/people/main/faceReader.ts` |
| Finding bodies and the colours they wear | `src/features/people/main/bodyReader.ts` |
| Running both in workers | `src/features/people/main/faceWorker.ts`, `facePool.ts` |
| Reading frames | `src/features/people/main/colourFrames.ts` |
| Who is who | `src/features/people/shared/peopleGrouping.ts` |
| How long somebody stays | `src/features/people/shared/bodyTracking.ts` |
| What is left out for a choice | `src/features/people/shared/peopleRemoval.ts` |
| Marks on files, on the timeline and in an export | `src/shared/leftOut.ts`, `usableFootage.ts` |
| Search, choice and marks of a project | `src/features/people/main/peopleRemovalService.ts` |
| Page | `src/features/people/renderer/PeopleStudio.tsx` |

The networks are in `resources/face-models`. Their sources and licences are in `THIRD_PARTY_NOTICES.md`.
