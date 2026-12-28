# Remove people

Takes people you choose out of your footage before you make anything from it. You choose for each video: one person can go from one video and somebody else from another. Every part in which their face shows is cut. You get a new edit with the cleaned files, and reels, shorts and the chat only have those to work with.

## Using it

1. Open **Remove people** in the sidebar, above **Make a reel**. Add your videos, or drop them on the page.
2. Press **Find people**. Every video is listed with the people recognised in it, as they look in that video.
3. In each video, click who should go. They stay in the videos where you do not click them. If the same person is shown twice in a video, click both. The bar shows what is cut. To take somebody out everywhere, open **Remove somebody from all videos at once**.
4. Choose what counts, for all videos together, and press **Cut them out**.
5. **Make a reel from it**, or open the new edit in the editor.

Your originals and the current edit are not changed.

## What counts

Only faces. A back, an arm or clothes stay in the video.

- **Cut background faces too** cuts every face of that person, also small and far away. This is the default.
- **Keep background faces** only cuts where their face is at least 5% as tall as the short side of the picture. A person filmed from head to toe is above that.
- **Also cut faces that may be theirs** adds faces that are blurred or seen from the side, in clips where that person was also seen clearly. Turn it off when too much is cut.

A photo with their face is left out as a whole.

## What is cut

- 0.35 seconds before and after each time the face is seen.
- Whatever is left between two such moments when it is shorter than 3 seconds. The person is mostly still there.
- A rest shorter than a second at the start or end of a clip.

Each part that stays becomes a clip of its own, named "… part 1", "… part 2", so no clip jumps in the middle. Videos in which you chose nobody are used as they are, without a new file. On a timeline all tracks close up together; music that ducks under speech plays on.

## Limits

- Watch the result once before you post. A face that shows for less than a quarter of a second can be missed, and so can one that is mostly covered, seen from behind or very blurred.
- People who look much alike can be taken for one person, and somebody who looks very different in two clips can be shown twice.
- The voice of a removed person stays where their face does not show.
- Up to 200 videos and photos at a time.
- The page is for the desktop app. The chat cannot choose people, because that needs your eyes.

## Privacy

No model has to be chosen, and nothing leaves this computer. What makes a face recognisable is kept in memory during the search only. The small pictures and times stay in memory until the app closes. Nothing about faces is written to disk.

## Speed

15 clips of 1080p at 60 frames per second, 4 minutes 50 in all, took 45 seconds to search on a Ryzen 7 5800X3D with an RTX 4070 Ti SUPER, and 31 seconds to cut. The time depends on the length of the footage, not on the number of people.

Decoding uses an NVIDIA card when there is one, then other graphics hardware, then the processor. Macs with an Intel processor use a slower version of the face search, because its runtime has no native files for them.

## Code

| Part | Where |
|---|---|
| Finding and comparing faces | `src/main/faceReader.ts`, run by `faceWorker.ts` in the workers of `facePool.ts` |
| Reading frames | `src/main/colourFrames.ts` |
| Who is who | `src/shared/peopleGrouping.ts` |
| What is cut, and the new timeline | `src/shared/peopleRemoval.ts` |
| Search and new edit | `src/main/peopleRemovalService.ts` |
| Page | `src/renderer/src/PeopleStudio.tsx` |

The networks are in `resources/face-models`. Their sources and licences are in `THIRD_PARTY_NOTICES.md`.
