# Reel templates

A template turns imported clips into a finished upright reel: it picks the moments, cuts them to a beat, writes the opening words and adds sound. The result is an ordinary edit. Open it in the timeline and change anything.

Open **Reel templates** in the sidebar, or ask for one in the chat ("Make a rep relay from my pull-up clips"). The original project is never changed; every reel is saved as its own edit, named after its template.

## Choosing a template

| Template | What it does | Footage it needs |
|---|---|---|
| Who did it best? | Everyone does the same move with a number and is judged on one question, such as "Whose arms lock out best?". With four or more people only the way up is shown. At the end all of them reach the hardest point together and stay there, so viewers can compare and answer with a number. The weights stand beside the numbers when every one of them could be read. Wide footage is shown as head-to-head rounds. | 3–6 people doing the same exercise, one clip each |
| Rep relay | One movement that never stops while the person keeps changing. Everyone gets one turn with a name, then it speeds up. The person with the liveliest face stays "???" until the last shot. | 2 or more people, same exercise, same camera position |
| Which one are you? | Everyone gets a playful name at the moment their face says it best, then all of them side by side with their numbers. The liveliest person comes last and can answer their own joke. It ends by asking viewers to tag a friend like that. | 3–6 people with their faces in view, one clip each. Needs a model that can see |
| First rep, last rep | The same person fresh and near the end of the set, side by side, then everyone in turn, and a vote on who felt it most. The number is the repetition that was really counted in the clip. The best face is kept for the end. | 2–4 people with their faces in view, one whole set each. Needs a model that can see |
| Count the reps | One set with a big counter that lands at the top of every repetition. Each one is shown whole, so nobody doubts the count. The last one is slow, then viewers get a number to beat. Fill in **Weight** to show it in the opening and closing words. | One clip with at least 4 repetitions |
| Wait for it | About six seconds. Opens on a glimpse of the reaction, counts up what may have caused it, and gives the answer on the drop. | 1–4 clips with a reveal, reaction or surprise |
| Pick one | Every clip gets a number, then all of them side by side. It ends with a cheeky verdict, after a real laugh when a clip has one. | 3–6 things to choose from: outfits, gifts, meals, places |
| A day in seconds | Starts with a question about one thing in your clips, answers it for each of the others as a running joke, and ends on it. Dull clips are short or left out. | 3–14 clips from one day or trip |

Film with the camera on a stand for the exercise templates. A moving camera hides the repetitions.

## What to film

Editing cannot add people, faces or a story. Under the templates, **What to film for it** gives three tips for the chosen one. What helps every reel:

- Hold the phone upright. Wide footage is shown in a smaller window.
- Faces first. A laugh or a struggle stops people from scrolling; a view does not.
- Keep filming for five seconds after it is over. Reactions come late.

## Making a reel

1. Import clips, or drop them on the page.
2. Choose a template. Untick clips that do not belong.
3. Write your own opening words, or leave them empty.
4. Choose a sound: a built-in beat, a song from the project, or none. A song sets the tempo of the cuts, and its drop lands on the big moment of the reel.
5. Press **Make reel**. The page shows what it is doing. When it is ready you can export the video, copy the post text, try other opening words, or open the reel in the editor.

Clips filmed under lamps that flicker are [evened out](remove-flicker.md) on their own. You see that in the exported video.

Making the same reel again with other words or another sound takes seconds, because the clips are looked at only once.

## Reviewing a reel before you post it

Press **Review this reel** on a finished reel. The chosen model looks at 16 pictures of the finished video, drawn the way the export draws them, and gives a score, what works, and up to three problems with the time and something to try. It takes about 15 seconds with Claude and about a minute with `qwen3.8:27b`.

It is an opinion from still pictures. It can be wrong, it cannot hear the sound, and a score does not predict views. 50 stands for an ordinary post and 70 for a good one. Nothing in the edit changes. Claude reviews only when **Let Claude look at my footage** is on.

## Which model it uses

- *Who did it best?*, *Rep relay* and *Count the reps* find repetitions by measuring movement on this computer. They work without any model. With one that can see, OpenScene also knows who is who and which end of the movement is the top.
- *Which one are you?*, *First rep, last rep*, *Wait for it*, *Pick one* and *A day in seconds* need a model that can see.
- A local Ollama model such as `qwen3.8:27b` keeps the footage on this computer. One look at the clips takes one to three minutes on a 16 GB graphics card. *Which one are you?* asks more and needs about five minutes the first time.
- Claude Code is quicker, and sees still frames of the chosen clips. OpenScene asks first; allow it with **Let Claude look at my footage**.

**Ollama speed:** most of the time goes into the words the model writes. A very large context window pushes part of the model out of graphics memory. If `ollama ps` shows less than 100% GPU, a smaller context length in Ollama's settings helps.

## Sound

The built-in beats are generated by OpenScene, so they carry no copyright. Posting apps favour their own trending sounds: choose **No music**, or with the beat low, and add the trending sound when you post.

A clip's own sound plays under the beat only when it says something, such as a laugh, a voice or a dropped weight. Clips recorded in a room with constant noise or music are silent, because pieces of another song would change with every cut. The result says so, and a clip's volume in the editor brings it back. With **No music** the clips keep their own sound, so turn that down in the posting app when you add a trending sound there.

## Limits

- Exercise detection needs at least 3 repetitions in view and a camera that stays still. When none is found the page says so instead of guessing.
- The model can mistake two people in similar clothes for one. Choose clips by hand when that happens.
- The model reads a weight from a plate or dumbbell only when it can. Check those numbers, and every name, before you post.
- Suggested post texts are ideas. Read them before you post, and ask the people in the video.
- Templates are a desktop feature.
