# OpenScene as a creative engine: improvement list

Source: a night of making reels in the real app (27 December 2026) with `qwen3.8:27b` through Ollama and with Claude Code, from two folders of real footage. Fresh Claude reviewers scored each reel out of 100 against a fixed rubric, without knowing which version they saw. One score can be off by about five points.

## What the scores say

| Reel | First version | Best version |
|---|---|---|
| "Make a viral reel" with the old tools | 27 | replaced by templates |
| Which one are you? (new) | 69 | 74 |
| Rep relay | 58 | 66 |
| First rep, last rep (new) | 63 | 66 |
| Who did it best? | 52 | 66 |
| Pick one | 50 | 67 |
| Wait for it | 51 | 66 |
| Count the reps | 62 | 62 |
| A day in seconds | 42 | 54 |

"Best" is the best score a version got, so it leans high. *Which one are you?* is the strongest: its later versions got between 62 and 74, mostly around 70. *Who did it best?* got 66 once and usually 54 to 62. Differences of a few points between two versions mean nothing.

Three things moved the score most, in this order:

1. **A person with an expression in the first frame.** Exercise alone stops at about 60.
2. **A question that can be answered with one number or one tag.**
3. **An ending that adds something.** A repeat of the beginning costs points every time.

More cuts, effects and louder beats hardly mattered. Neither did names written as thoughts ("Nobody saw that") in place of types that everyone knows ("Forgot the count"): reviewers found them vaguer.

## Done on this branch

| Problem found | What changed |
|---|---|
| A plain request for a viral reel failed, or took seven minutes | Eight templates, a **Reel templates** page and starter ideas in the chat. The same request now takes about two and a half minutes with the local model |
| The chat showed nothing for the first minute | It names the model, counts the seconds and explains the first load |
| Ollama had to be set up in buried settings | One click in the model menu |
| Importing asked for a folder first | Projects are made in the app's own storage |
| Media library tiles were blank | Every clip shows a picture |
| The guide covered the video and stayed on finished steps | It moves on by itself and rests in a corner |
| Twenty versions of one project took 21 GB | Versions share their footage. A project in a folder of your own is still copied, because other programs can change files there |
| Lamps made footage flicker | **Remove flicker**, by hand or automatic |
| Every version was called "Edit 7" | Reels carry the name of their template |
| The top of a lift was measured up to half a second off when arms take turns | The top is now where the weight stands still, so everyone gets a whole lift and all of them reach the top together |
| Each person was judged on something else | One question for everyone, with their weights beside the numbers when all could be read |
| A count looked faked by jump cuts | Every repetition is shown whole |
| A joke and its answer were seconds apart | They play back to back, and the vote comes after them |
| Heads left the picture during close-ups | The picture leaves room for where the head goes |
| The beat was mostly bass, which phones hardly play | Four to five decibels more where phone speakers are heard |
| Nobody could tell a good reel from a weak one before posting | **Review this reel** gives a strict opinion with times and things to try |
| Cancel seemed to do nothing for seconds | It says that it is stopping |
| The gym's own music played under the beat and changed with every cut | A clip with only steady noise or music is silent. Laughs, voices and bangs stay |
| Footage filmed through a gym mirror showed backwards lettering | **Swap left and right** on every clip. Templates do it by themselves when words read backwards |
| A count named somebody else's weight when several clips were chosen | Only the clip that is counted is shown to the model |
| Files, Audio, Subtitles, Effects and Properties were hidden behind an unlabelled "⋯" at the normal window size | Labelled tabs at the top of the right panel, at every size |
| Opening a reel in the editor showed empty tracks, and the time ruler scrolled away | The first used track is in view and the ruler stays on top |
| Every reel stayed open as a tab, and the open one was out of view | The original, the eight newest and the open one are tabs. The others are in a menu with their number, newest first |
| A soft background looked nine times softer in the preview than in the exported video | Both blur the same |
| Importing the first clips reset the chosen template and the typed words | The choices stay |
| Editing the timeline while a reel was being made threw the reel away | The reel is saved as its own version all the same |
| One broken or very short video made the whole reel fail | It is left out, and the result says which one |
| An answer that failed once was kept for every later try | Only complete answers are kept |
| The local model called somebody "Smiling Underweight" | Names and opening words about a body or looks are never shown |
| The templates page was silent while files were added, and when they were refused | It says both, with the reason |
| "Which one are you?" measured every clip and only then said that it needs a model | It says so before anything starts |
| The post text said "Comment 1 to 5" under a reel with four people | It never names a number that is not in the reel |
| Contests asked about things the picture did not show | Questions fit the moment that is held and the part that stays in view |
| Good footage needs planning | **What to film for it** under every template |
| A finished reel had to be opened before anything else | Export, post text and other opening words stand right on the result |
| Own songs and clips dropped on the page failed | They work, at any tempo, and the drop of a song lands on the big moment |
| The progress bar stood still for minutes, below the edge of the window | It moves with every question to the model and scrolls into view |
| Sidebar Export exported an empty original | It is off, and says why |
| A picture in a wide window drifted out of view | It follows its subject |
| Words sat under the app's own buttons | Every template keeps numbers and words inside what TikTok and Reels leave free |
| Four faces side by side were strips | A panel can take half a row, so four videos fit two by two |

## Next, most useful first

1. **Three versions from one press.** Different opening words and a different first shot, side by side, so the user picks. The clips are already understood by then, so each extra version costs only an export. *Done on 28 December 2026: **How many versions** on Make a reel.*
2. **Let a review fix the reel.** The review names problems with a time and a fix. One press could apply the ones the app can do itself, such as other opening words, a shorter shot or a wider picture.
3. **Ask for what only the user knows.** The weight is a field now. Names, "who won?" and one true fact about a place would lift the count, the vote and the day reels, because reviewers keep asking for them and no model can see them. A winner chosen by the model was tried: it scored no better (57 against 58) and once named the wrong person, so it was taken out.
4. **Sound effects.** A plate, a whoosh or a record scratch on the joke. Reviewers call the music clean but generic. A real laugh in a clip is already kept.
5. **Even out colour inside one clip.** Light that changes from warm to cool in one shot costs points in every reel from the living room. Lamp flicker is solved; slow drift is not.
6. **Cover picture.** Offer the liveliest face with the opening words as the cover for the grid of a profile.
7. **More templates that start from a face.** "Before / after", "Expectation / reality", "Guess the weight", "Things people say at the gym".
8. **Preview the flicker removal.** It only shows in the export now.
9. **Learn from results.** Published numbers can already be read. Show which template and which opening words kept people watching.
10. **Shorter approval cards in the chat.** Full file names push the buttons out of view.
11. **Avoid shots where the camera loses focus.** Autofocus sometimes jumps to the wall for half a second. Comparing the sharpness of parts of the picture was tried on all 44 gym clips and could not tell this from a moving weight.
12. **A line to measure against.** In a contest about height, a drawn line at the same spot in every picture would settle it. Every review of a contest asks for this, because the grid shows the lifts again but does not decide anything.
13. **Tidy up many versions.** The tabs show the newest reels now, but the sidebar still lists the oldest first. A filter by template or a "delete the ones I did not export" would help.
14. **One request at the end of "Which one are you?"** It asks for a number and then for a tag, and every late review calls that one too many. Try the tag only in the post text, and a last shot of one second. More time for person 1 would help too.

## How this was checked

Revision checked: the last code commit of `feat/reel-templates` on 27 December 2026, on Windows 11.

- **In the real app:** 299 videos were made and exported through the app, with Claude Code and with `qwen3.8:27b`, in a separate test profile.
- **Automated:** typecheck and build pass. All tests with a time limit of 60 seconds: 2469 passed, 1 failed, 31 skipped. The failure compares the line endings of a licence file and comes from the Windows checkout. With the usual limit of 5 seconds, one to four slow FFmpeg tests also run out of time on this computer, different ones each time. The slowest of them takes 5.7 seconds, on the original code as well.
- **Reviewed:** two code reviews by fresh Claude agents. What they found is fixed, except for the two points below.
- **Not checked:** the mobile app (this checkout has no `mobile` folder), macOS, Linux, and how a reel does after it is posted.

Known and left: measuring a clip of ten minutes blocks the app for about three seconds, and a cancelled reel can keep FFmpeg busy for up to half a minute in the background.

## Limits that stay

- No template makes a story out of footage without people. The day reel stays the weakest for that reason.
- The local model is weaker at this than Claude: it took rows for curls, and its names are blander. It needs about five minutes for the first reel of a set of clips, Claude one or two.
- Expressions are chosen by a model. Look at the names before posting; they are about real people.
- Scores come from a model that looks at still pictures and sound levels. They rank versions; they do not predict views.
