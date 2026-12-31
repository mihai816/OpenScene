# Reel templates

A template turns imported clips into a finished upright reel: it picks the moments, cuts them to a beat, writes the opening words and adds sound. The result is an ordinary edit. Open it in the timeline and change anything.

Open **Make a reel** in the sidebar, or ask for one in the chat ("Make a rep relay from my pull-up clips"). The original project is never changed; every reel is saved as its own edit, named after its template.

## Directed by Claude

The page asks for clips, one sentence and music. **More options** and **Other formats** stay closed until you want them, and say in one line what was changed inside. For what to film and what to set by kind of clips, see the [reel guide](reel-guide.md).

**Directed by Claude** is chosen for you when Claude Code is the chat model. It uses no template. Claude watches every clip, decides on one idea, chooses and orders the shots for your song, looks at drawn pictures of its own draft and improves it. One plain sentence is enough, such as "I want an engaging reel with the best moments". An empty box works too.

| Setting | What it does | Left alone |
|---|---|---|
| How to tell it | One of nine ways, such as *Builds to a moment*, *Quiet moments* or *Many things at once*. Point at one to read what it does | Claude chooses the way that fits your clips |
| How long | About this many seconds | As long as the clips are good for, 30 to 50 seconds. Shorter when there is little to show |
| Shape | Upright or wide | The shape most of your clips have |
| Music | Your song, or none | With songs in the project, the one that fits. Otherwise one from your music folder, and rather not one of your last six. Without a folder, a built-in beat |
| Your clips' sound | *Off* mutes them | A laugh, a voice or a splash is heard where it belongs, as loud as the song. When people say something worth hearing, the song goes nearly silent. A clip with music of its own is never heard under the song |
| How many versions | Each has another idea, and another way to tell it if you left that open | One |

There are no words on screen, no filters and no transition sounds. The great instant of the reel falls where the song gets louder. Each reel has one signature, the thing people remember:

- pictures that glide in together and answer each other
- a picture that stops on somebody for a second
- the song stopping for a real voice or sound
- one movement that carries from one place into another
- one shot that runs much longer than the others
- an ending that returns to the beginning, changed

The next reel gets another signature than the last three you saved, in any project, so that your reels do not all have the same trick. It also prefers another way to tell it than those three. When you ask for something in your own words, that counts more.

The result is an ordinary edit. A frozen instant is a still picture on the timeline, with room to add a name.

It needs Claude Code, because the clips have to be looked at closely. It takes several minutes the first time, longer with many or large clips. What was seen in the clips is kept, so another version or another sentence is quicker. Small pictures of your clips are sent to Claude, as the page says. Parts you left out with Remove people are never sent or shown.

When a plan still has a mistake after it was sent back twice, the shot that is wrong is left out. If the review of the draft fails, the first plan is kept.

At the end Claude looks once more at the first and last picture of every shot. When a head leaves the picture, something covers the camera or the camera swings away, the shot is moved a little in its clip. The cuts stay on the beat, and the great instant is never moved.

What goes wrong is said, not hidden: a file that cannot be read is left out and named, and so is a song that is too short or has no steady beat. Three clips, or one, are enough. The reel is then shorter: about 10 to 20 seconds from one recording.

**How this was checked**, on 31 December 2026, branch `feat/reel-director`:

- Automated tests with a stand-in model cover planning, corrections, the draft it looks at, saving, left-out parts and the messages.
- Real reels were directed by Claude Opus through the same service as the app, without its window, from seven kinds of footage: a car trip, snow, a city trip, a night out, a gym, a track day and a long city drive. The last two were first used after the engine was finished, to see that it does not only fit the clips it was built with. Each reel had one sentence as the wish. Each of the nine ways was used in at least one finished reel. They were exported and looked at as rows of still pictures.
- The last look was compared on one plan, with and without it. It moved four of fourteen shots, and the three bad edges seen before were gone. Most of the trial reels were made before it was added.
- Awkward cases were directed too: one clip of 14 seconds, one long recording, three phone clips, no song, and unrelated upright and wide clips together.
- A separate review of the whole branch found twelve faults. They were fixed. Most of the fixes have a test; stopping the drawing of a draft was only read through.
- The page was drawn on its own in a browser without a window, with invented clips: ready, running, done, failed, empty, light and in Korean.
- Planning took three to twelve minutes, with other work running on the computer.
- **Not checked:** the page inside the running app, a reel heard and scored by the person who asked for it, and other computers.

The reasons behind it, and what is not built, are in [Directed reels](planning/2026-12-31-directed-reels.md).

## Your own words

**Your own words** picks one of the templates for you. Say what the video should be about and OpenScene picks the format, the clips and their order to match. Leave the text empty and it decides on its own. It needs a model that can see.

Everything else on the page works with it as with any template: which clips it may use, the opening and closing words, the weight, the sound and the look. What you fill in is used as it is, and the rest is decided for you. A weight shows only when the video counts repetitions.

What you write also works with a template. The template then sets the format, and the words on screen follow your text. That needs a model too.

## Feel-good reel

**Feel-good reel** has its own card in the list of formats. Like **Your own words** it looks at your clips and picks the format, the clips and their order. It picks for one warm feeling, such as pride in an effort, friends together, a real surprise or a good day, and it holds the reel to the voice of [the reel recipe](#the-reel-recipe):

- The opening words, labels, names and the post text are written warm and true to what is seen. An opening that baits, such as "Nobody was ready for this", is neither used nor offered under **Ideas**.
- *Rep relay*, *Which one are you?* and *Pick one* end on "Send to a friend" in place of "Comment your number".
- The beat is **Sunny day out** or **Build and drop**, never **Gym phonk**. A second version takes the other one.
- The post text does not ask for comments.

What you fill in yourself is used as it is: your opening and closing words, your sound and your clips. What you write under "What should the video be about?" counts too, and comes before the voice. It needs a model that can see. In the chat the agent can use it as the format `feel-good`.

The card makes the reel and stops there. Looking at the finished reel and fixing it once is what the [Reel Recipe skill](#the-reel-recipe) does in the chat. A loop that reviews and improves a reel on this page is [planned](planning/2026-12-29-reel-improve-loop.md), not built.

Checked on 29 December 2026 with automated tests and a stand-in model: the voice reaches the model that picks the format and the one that writes the words, a bait opening is dropped, the closing words and the beat change, and what the user fills in stays. Through the chat, the format `feel-good` then made reels with Claude Sonnet and Opus from real footage: see [how the recipe was checked](#how-this-was-checked). The card has not been looked at in the app window.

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
| Clean cut | No words on screen. Opens on the best moment, then goes through your clips, at their real speed: about two seconds for each, up to twice that but never more than four seconds for the opening and the liveliest moments, and twice a plain shot for the last clip. The opening never comes from the last clip, which is the ending. A short reel leaves out the dullest clips but keeps one from every place you filmed in. Another version opens on the next best moment and leaves the rest as it was. Wide videos stay whole. It is cut to a song of yours; without one you hear the clips. | 3–20 clips from one day, session or trip. They are shown in the order they stand in the project, so import them in the order they were filmed; OpenScene does not read the recording time. Needs a model that can see |

Film with the camera on a stand for the exercise templates. A moving camera hides the repetitions.

### What Clean cut does with your clips

*Clean cut* has no words to carry it, so the cut itself does more:

- **An order that fits the song.** With a song of yours, a Claude model and the **Calm** style, Claude chooses the moments, their order, how long each stays and which part of the song is used. It is told what happens in each moment, how the moment feels, how loud the song is over time and roughly what is sung. The words are used only when you turn on **Also send the words of my songs** in Settings, Data & Privacy, and need the speech recognition from Settings. Without them Claude goes by the name of the song. Claude gets small pictures of your clips and the name and level of the song, and the rough words when you allow it, but never its sound. The note with the finished reel says what Claude took the song to be, and warns when words in the part used do not suit the video. To correct it, write in **What should the video be about?**, for example "this song is about getting back up", or "keep the order I filmed". With another model, with the built-in beat, in the other styles, or when no order can be built, the clips stay in the order you filmed them.
- **Two at once.** When two clips that follow each other were filmed from the same place and both show repetitions, they are two sets of one exercise: two people, or one person twice. After each was seen alone, both are shown together for a moment, with the last clean repetition of each reaching its far end on the same beat. One above the other in an upright reel, side by side in a wide video, and as two of the three pictures when three are below each other. One such moment for every 15 seconds of reel.
- **The song's shape.** The song is started so that its biggest lift falls on the first two at once, or else on the liveliest moment of the middle. Before the lift the opening and the liveliest moments stay longer; after it every cut is short.
- **Light moments.** The model is also asked where someone laughs, jokes or looks at the camera. One for each part of the day is kept as a short breather, even when the clip has better pictures, and a clip with one is dropped later than its best picture alone would say.
- **Your own sound.** OpenScene measures the part of each clip's sound where voices and the knock of plates are. Where that stands 7 dB or more above what the clip usually sounds like, the cut goes there: the nearest moment moves to include it, or it becomes a moment of its own. The clip is heard for about a second and the song steps back for it, once for every 15 seconds of reel at most and never twice within eight seconds. Everywhere else a clip with only steady noise stays silent, as in the other templates. The result names the times, because the model that checks the reel cannot hear it.
- **Even light.** How light the person is, where the movement is or where the moment was found, is compared between the clips. A clip that is dark there, such as someone against a window, is lifted by up to 0.12, and a very bright one is taken down by up to 0.05.
- **The ending.** The picture and the sound fade out over the last two beats, 0.9 seconds at most.
- **Nothing dead.** A moment in which the picture hardly moves compared with the rest of its video, because somebody gets ready, waits or has just left, is passed over for one in which something happens, or the shot moves to the liveliest part that still shows it. That goes for a smile too: from far away, a smile on somebody who stands still looks like waiting.
- **Slow motion only when there are pictures for it.** *Restless* and *Composed* slow one moment to half speed. That is done only with a clip filmed at 48 pictures a second or more. A clip filmed at 25 would show twelve, which stutters, so it stays at its speed and the plan says so.
- **Longer than 40 seconds.** Every shot gets more time, about three seconds, or two when three are below each other, because a longer video is watched more like a film. Each clip may show more than three moments when there are few clips for the length.

### Six ways to cut it

**Style** on **Make a reel** changes how *Clean cut* puts the same clips together. Each style is a handful of habits that film editors are known for, said as what is done to your clips. In the chat, name a style or a filmmaker whose way of cutting you have in mind, and the agent takes the nearest style and says which habits it took.

| Style | What it does | Colour |
|---|---|---|
| **Calm** | Unhurried shots. With your own song and a Claude model they are arranged to fit the song, otherwise they stay in the order you filmed them. The usual way | As filmed |
| **Two threads** | Cuts back and forth between the first and the second half of the day. The shots get shorter, from about four seconds to one, until two clips are on screen at once. No light moments on the way, and it ends on a hard cut | As filmed |
| **Restless** | A cut about every second. Most moments are shown and then shown closer. One long take in the middle, and the best moment after the song lifts at half speed | As filmed |
| **Faces** | Light moments first, up to every second shot. Long shots, each shown whole and then closer. Only one pair of clips at once | Soft |
| **Chapters** | Starts with a glimpse of the ending. Then the day in parts, with a beat of black between them: one long take that is heard as it was, then quick cuts. It ends on a hard cut | Vivid |
| **Composed** | A moment is shown whole and then closer, without moving on in between. The best moment after the song lifts is at half speed. The last picture stays for up to six seconds and fades for longer | As filmed |

- A **Look** you choose yourself wins over the colour of the style.
- Going closer cuts into the picture, so it shows in a wide video and when the picture fills the screen. With **Whole picture, soft behind** and **Three below each other** the picture stays whole and the style keeps its order and its pace only.
- With three below each other, *Chapters* has no black between its parts.
- Most styles keep the colours as you filmed them. The first tries had a dark look for *Two threads* and black and white for *Composed*: over clips filmed against windows the machines went solid black and the windows white, and the person whose clips they were called it low quality.
- The other formats have one way of cutting, and **Style** says so.

## What to film

Editing cannot add people, faces or a story. Under the templates, **What to film for it** gives three tips for the chosen one. What helps every reel:

- Hold the phone upright. Wide footage is shown in a smaller window.
- Faces first. A laugh or a struggle stops people from scrolling; a view does not.
- Keep filming for five seconds after it is over. Reactions come late.

## The reel recipe

The templates decide how a reel is cut. The **Reel Recipe** skill decides what it is for: an uplifting video that a stranger watches to the end and sends to one person. It makes inspiring, positive, lifestyle and fun reels, and it leaves out clickbait. The agent follows the same six steps every time.

Start it in the chat in one of three ways:

- Press **Feel-good reel** in an empty chat, and add what the video is about if you like.
- Type `/` and choose `/reel-recipe`.
- Ask in your own words for an inspiring, uplifting, feel-good, positive, lifestyle or wholesome reel.

It needs a model that can see, like the templates it uses. On the **Make a reel** page the same voice is the [Feel-good reel](#feel-good-reel) card, without the look at the finished reel.

| Step | What the agent does |
|---|---|
| 1. One sentence | Reads the notes on your videos and writes "After this video, somebody feels ___ because they saw ___". The feeling decides the format. Without a person in any video it still makes a reel, and says what to film |
| 2. The voice | Holds every word on screen and in the post text to five rules, listed below |
| 3. Make it | Plans a reel of about 30 seconds from the matching template, with a warmer beat than the gym one. If the opening is bait, it plans again with a better one. It saves the reel after you approve |
| 4. Look at it | Looks at 15 pictures of the finished reel: a person in the first picture, no two pictures alike, an ending that adds something, everyone shown as they would like, every word in the voice, and whether the feeling arrives |
| 5. Fix once | Changes words, tries another opening, leaves out a dull video or takes the other format of that feeling. One round, and at most two saved reels for a request. What it cannot change, such as a head cut off by the frame, it reports with the time |
| 6. Hand it over | Says what it saw and could not check, offers the other openings and a post text, names one thing to film next time, and ends with a **Recipe** line |

The feeling decides the format:

| Feeling | Footage | Template |
|---|---|---|
| Real and close: "I was there with them" | Clips from one day, session or trip, in the order they were filmed | Clean cut |
| Proud of the effort | One person fresh and near the end, or a whole set that gets hard and is finished | First rep, last rep; Count the reps |
| Together | Several people sharing one thing, faces in view | Which one are you?; Rep relay |
| Delight | A real reaction, reveal or surprise | Wait for it |
| A good day | Clips from one day, trip or event | A day in seconds |
| A friendly game | People or things to compare side by side | Who did it best?; Pick one |

*Clean cut* comes first. The agent takes it when you leave the style open, or ask for something clean, refined, cinematic, calm, natural or without text. The other rows are for when you ask for what they have: words on screen, a question, a count, a game or names.

The voice:

- True and about this video. A line that fits any video is left out.
- Warm. Nobody is the joke, and nothing is said about a body, looks, age or origin.
- The words come from what happens in the video. Words you wrote yourself are used as they are. If you ask for a quote and give none, the agent writes one plain line about what is seen, puts no name under it and says that it wrote it.
- At most one invitation at the end, such as "Send this to a friend". Never "Follow for more" or an order to comment. *Rep relay*, *Which one are you?* and *Pick one* normally end on "Comment your number"; the recipe gives them a small question or an invitation in its place.
- No bait: nothing the video does not pay off, no made-up numbers, no shouting.

### Making the same video again

Every reel from the recipe ends with one line, for example:

```text
Recipe: day-in-seconds · a good day · opening "Sunday by the canal" · ending "" · 30 s · sunny
```

Paste that line into the chat of another project. The agent uses the same format, feeling, length, sound and closing words, and the same [framing](#how-a-wide-video-sits-in-the-frame) when the line ends with one, such as `· stack`. The opening is written new for the new footage, in the same form. That is how a series keeps its shape.

### Changing the recipe

The recipe is one file, `.agents/skills/reel-recipe/SKILL.md`. Built-in skills cannot be edited in the app. To try your own rules, copy the file, give it another `name`, change it, and add it with **Settings → AI → Agent Extensions → Import skill**. It then appears under `/` beside the built-in one. A test keeps the built-in file to the templates, beats and limits that exist.

### Why these rules

- In the reviews of 27 December 2026, a person with an expression in the first picture, one simple idea and an ending that adds something moved the score most. More cuts, effects and louder beats hardly mattered. See [the improvement list](planning/2026-12-27-creative-engine-improvements.md).
- The head of Instagram named watch time, likes and sends as the signals that count most in January 2025, with sends counting most for reaching people who do not follow you yet. An order to comment does not serve any of the three.
- A study of what people pass on (Berger and Milkman, 2012, on news articles, not video) found that positive content spreads more than negative, and that feelings which stir people up, such as awe and amusement, spread more than calm ones. So the recipe asks for a moment that can be seen, not a quiet montage.

None of this predicts views.

### Trying it on real footage

`tests/reelRecipeTrial.test.ts` makes reels from a folder of clips with a real model, on the agent, the tools, the saved projects and the export the app uses, without its window:

```text
OPENSCENE_TRIAL_FOOTAGE=E:/clips OPENSCENE_TRIAL_OUT=E:/trial OPENSCENE_TRIAL_MODELS=claude-code/sonnet,claude-code/opus npx vitest run tests/reelRecipeTrial.test.ts --disable-console-intercept
```

- It imports the clips and songs once into a project store under the output folder, never into OpenScene's own data, and writes the clip notes with the first model.
- Every request is put to every model in a chat of its own. It approves saving the reel and edits to it, and nothing else.
- The newest version each chat saved is exported to `reels/`, with a text file of every step beside it. `review.html` shows the reels of one request side by side, with a choice, a box for notes and a button that copies the review as text.
- `OPENSCENE_TRIAL_SET` chooses the requests: `recipe` asks for five different feelings, `framing` asks for the whole wide picture in [three ways](#how-a-wide-video-sits-in-the-frame), `clean` and `clean2` ask for reels without text, in each of the three ways and to a named song, `long` asks for the same at 45 to 90 seconds, `styles` asks for one wide video in each of five [styles](#six-ways-to-cut-it) by the name of a filmmaker, and `sound` asks for the clips to be heard under the song all the way. A second run makes only the reels that are missing.
- It sends pictures of the footage to the model that is named, as the app does once **Let Claude look at my footage** is on.

### How this was checked

On 29 December 2026, on Windows 11, at the revision that added the recipe:

- **Automated:** a test holds the recipe to the templates, beats, lengths and tool names that exist, and another checks the button in the chat.
- **Read by a model, on paper:** four projects were written out as notes and tool results: friends lifting, a day out, a Recipe line with new clips, and views without people. A small Claude model (Haiku) got only the recipe and the tool descriptions and wrote down the calls it would make. It chose the expected format, length and sound in all four, refused the opening "Nobody was ready for this", and replaced a name about a body. Its mistakes changed the recipe: it had refused to make a reel without people, refused a quote the user asked for, and put a placeholder on screen. The two projects that went wrong were read again after the changes.
- **Made with real models, without the app window:** on the trial branch that also holds the Feel-good format and the Picture choice, twenty reels were made from fifteen wide 4K gym clips of two friends, ten with Claude Sonnet and ten with Claude Opus through Claude Code, by the script above. All twenty were saved and exported at 1080 by 1920, between 11 and 30 seconds long, in about 4 to 12 minutes each. In every chat the agent read the recipe, planned, saved, looked at the reel, saved at least one changed version and ended with a Recipe line. Seventeen changed words or their place on the saved reel, and three planned again. The first ten asked for five feelings and came out as *A day in seconds*, *Count the reps*, *First rep, last rep* and *Rep relay*. The second ten asked for a framing in the user's own words, and every agent passed the matching `framing`: four soft, four stacked, two plain. One picture strip of each reel was looked at afterwards.
- **What that showed:** agents named a head or face cut off by the frame in ten of the twenty reels, which is mostly how the clips were filmed. One fix moved a label over a face. One chat edited the saved reel four times, although the recipe allows one round. One *Count the reps* reel started its count partway through the set. An agent asked to stack three clips said the Recipe line could not carry that, so the line now ends with the framing.
- **Not checked:** nobody has watched the twenty reels with sound yet, the **Feel-good reel** card and the **Picture** choice have not been looked at in the app window, and the Recipe line with a framing has not been pasted back. Nothing here shows how such a reel does after it is posted.

## Making a reel

1. Import clips, or drop them on the page.
2. Say what you want, and keep **Your own words** or choose a template. Untick clips that do not belong.
3. Write your own opening words, or leave them empty.
4. Choose a sound: a built-in beat, a song from the project, or none. A song sets the tempo of the cuts, and its drop lands on the big moment of the reel.
5. Choose a look, [how a wide video sits in the frame](#how-a-wide-video-sits-in-the-frame), how [your clips' sound](#sound) goes with the music and, for *Clean cut*, a [style](#six-ways-to-cut-it).
6. Choose [how many versions](#several-versions-to-choose-from) to make.
7. Press **Make reel**. The page shows what it is doing. When it is ready you can export the video, copy the post text, try other opening words, or open the reel in the editor.

You can go to another page while the reel is made. It keeps being made, and its progress and your settings are there when you come back. Each project keeps its own settings until you close OpenScene. Closing OpenScene stops a reel that is not finished.

The exported video has as many pictures a second as your clips, [when they agree](export-folder.md). Clips filmed under lamps that flicker are [evened out](remove-flicker.md) on their own. You see that in the exported video.

Making the same reel again with other words or another sound takes seconds, because the clips are looked at only once.

## How a wide video sits in the frame

A reel is upright, and most cameras film wide. Choose **Picture** beside **Look**:

| Picture | What you get |
|---|---|
| **Fill the screen** | The picture is cut so it fills the upright screen. A wide video keeps about a third of its width. This is what a template does when nothing is chosen. |
| **Whole picture, soft behind** | The whole wide picture across the middle, over a blurred copy of itself. The opening words stand in the soft part above it and the closing words below. |
| **Whole picture, nothing behind** | The whole wide picture in its own shape, with nothing behind it. A reel with words is still upright, with black above and below the picture. A reel without words made only of wide videos, which is what *Clean cut* gives, comes out wide itself at 1920 by 1080: the picture fills the video, and the app you post to decides how it is shown. |
| **Three below each other** | Three wide videos play at once, one below the other. Every cut of the template changes one of them: the one that shows the same video, or else the one that has been there longest. So the cuts stay on the beat and each picture stays about three times as long. A label stands at the top of its own picture. |

The choice changes only shots that fill the screen and come from a video that is wide. Upright videos stay as they are. So do the rows, tiles and windows that a format places itself: *Who did it best?*, *Pick one* and *Rep relay* already show wide videos whole. A run of fewer than three shots, or a video too short to stay for three cuts, is shown whole over a soft copy instead of in a row.

*Clean cut* keeps the whole picture over a soft copy of itself when nothing is chosen, so **Whole picture, soft behind** is its empty choice and **Fill the screen** has to be chosen. Below each other its shots turn sooner and all stay equally long, because three are in view at once.

In the chat, say how you want it ("keep the whole picture with a blurred background", "stack three clips"). The agent passes it to the reel tool as `framing`: `soft`, `plain` or `stack`. The reel is 1080 by 1920, except for the wide video just described. The other upright shapes Instagram shows, 4:5 and 3:4, are not offered: the editor has wide, upright and square.

On the same day, at the revision that added *Clean cut*:

- **Automated:** tests cover the order of the clips, the opening and the ending, two clips at once in each picture layout, the song's lift, light moments, a clip's own sound coming up and the music stepping back, even light, the fade, the wide output, moments in which nobody moves, where a song starts, and the decoder limit of the export. The whole suite passed except one test of a licence file's line endings, which this work does not touch. Both type checks and the build passed.
- **Made with a real model, without the app window:** twelve reels from the same fifteen clips with Claude Sonnet through Claude Code: five `clean`, five `clean2` and the first two of five `long`, cut to five songs of the user's. The `clean` and `clean2` reels are 29 to 33 seconds long. One wide reel was measured at 1920 by 1080. Picture strips of six reels were looked at.
- **What that showed, and what was changed:** the person whose clips they are rated the first twenty reels 2 to 5 out of 10, the `clean` reels 5 to 6 and the `clean2` reels 5.5 to 6. Their notes led to the wide output, to two clips at once, to the clips' own sound and to the calmer pace. Three faults were found in the `clean2` reels and fixed afterwards: with three pictures below each other the wrong second of a clip was heard, two reels to a song with a long quiet opening had next to no music for eleven seconds, and two shots showed somebody standing still. The export of a reel with twenty-two 4K clips took 13.7 GB of memory and was stopped by Windows once. With two decoder threads for each clip it takes 5.9 GB, as long as before, and writes the same file byte for byte.
- **Not checked:** the three fixes were checked by tests and by planning the same reels again from saved measurements, not yet by new reels. The first two `long` reels came out at 38 and 40 seconds instead of 45. Nobody on the development side has heard a reel: levels were measured, not listened to. The **Clean cut** card, the wide preview and the **Picture** choice have not been looked at in the app window. The mobile type check was not run.

Later the same day, at the revision that put the cuts on the song's beats (`7cf84c4`):

- **Automated:** tests cover each of the six styles in every picture layout, the three ways the clips' own sound is mixed, the two new controls on the page, cuts moved onto the beats of a song that speeds up, the frame rate an export keeps, and slow motion only for clips with enough pictures a second. The whole suite passed, 2,841 tests, except the same test of a licence file's line endings. Both type checks and the build passed.
- **Made with a real model, without the app window:** seventeen reels with Claude Sonnet through Claude Code. Five `styles`, one for each filmmaker's name, came first. After they were rated, five `styles2`, two `sound` and five `long` were made with the fixes. The `long` reels came out at 44.5, 44.7, 59.5, 76.8 and 91.0 seconds for the 45, 45, 60, 75 and 90 that were asked. The agent chose the intended style for every name. The style reels are wide at 1920 by 1080 and 42 to 48 seconds long for the 45 that were asked, the `sound` reels upright at 1080 by 1920. The twelve made after the fixes have 25 pictures a second like the clips. Picture strips of eight of them were looked at.
- **Measured:** in the five `styles` reels the cuts were up to 300 ms away from the beats the app itself had found in the song, everywhere but at the lift. In the seven reels made after the fix every cut is within 15 ms of such a beat: 136 cuts. Folding the sound of one reel at the song's tempo showed its attacks spread evenly over the beat before, and gathered at the cuts after. One song was measured going from 91 to 97 beats a minute.
- **What the ratings showed, and what was changed:** the person whose clips they are rated the five `styles` reels 5 to 6 out of 10. They named the song being out of step in the two reels with long shots, slow motion that stuttered, and the dark and the black and white look as low quality. They liked going closer on moments of effort, relief and fun, and an order that jumps between hard and light moments. That led to the cuts on the song's beats, the export at the clips' frame rate, the slow motion rule, the colours as filmed, and *Faces* going closer.
- **Not checked:** nobody has rated the reels made after these fixes. *Follows the action* has been heard by nobody on the development side. **Style** and **Your clips' sound** have not been looked at in the app window. The cuts of the five `long` reels were not compared with the beats. Mobile support is deferred, so there is no mobile check.

## How long the reel is

Choose **How long** above the button that makes the reel: **Shortest**, or about 15, 30, 45, 60 or 90 seconds. It starts at 30 and remembers your last choice. In the chat, name the length ("make a 45-second video of this").

A longer reel shows more of your footage. No repetition is added twice:

- **Repetitions:** everyone shows more of their set before their best moment. *Count the reps* counts more of the set at its real speed, *First rep, last rep* shows the ones in between, and *Rep relay* goes round more often.
- **Moments:** the model picks up to seven moments of each clip instead of two or three. *Wait for it* builds up for longer, *Pick one* shows each thing from more sides, and *A day in seconds* uses more of the day.

The opening, the big moment and the ending keep their design. The length follows whole bars of the music, so it can differ by a few seconds. When your clips are not enough, the reel is shorter and says so. **Your own words** first tries other formats that may fill it. From 20 seconds on, the first look at the clips takes longer, because the model looks at more pictures.

**Shortest** is as short as the format allows, mostly 6 to 15 seconds.

## Several versions to choose from

Set **How many versions** to 2, 3 or 4 to get several reels from the same settings. What you filled in is the same in each. What you left open differs:

- **Your own words:** the second version uses the model's second idea for the format. Later ones go back to the first two with other words, another beat and, in most formats, another clip first.
- **A template:** other opening words, another built-in beat, and in most templates another person, thing or moment first.

The versions appear beside each other as small videos, each as soon as it is ready. Press **Choose this one** to export it, open it or have it reviewed. **Keep only this version** deletes the others after asking. Until then each version is an edit of the project.

The small videos are drawn the way the export draws them. An Instagram song is not in them, because Instagram adds it when you publish. If your settings leave too little open, you get fewer versions and the page says so.

## Reviewing a reel before you post it

Press **Review this reel** on a finished reel. The chosen model looks at 16 pictures of the finished video, drawn the way the export draws them, and gives a score, what works, and up to three problems with the time and something to try. It takes about 15 seconds with Claude and about a minute with `qwen3.8:27b`.

It is an opinion from still pictures. It can be wrong, it cannot hear the sound, and a score does not predict views. 50 stands for an ordinary post and 70 for a good one. Nothing in the edit changes. Claude reviews only when **Let Claude look at my footage** is on.

## Which model it uses

- *Who did it best?*, *Rep relay* and *Count the reps* find repetitions by measuring movement on this computer. They work without any model. With one that can see, OpenScene also knows who is who and which end of the movement is the top.
- *Which one are you?*, *First rep, last rep*, *Wait for it*, *Pick one*, *A day in seconds* and *Clean cut* need a model that can see.
- A local Ollama model such as `qwen3.8:27b` keeps the footage on this computer. One look at the clips takes one to three minutes on a 16 GB graphics card. *Which one are you?* asks more and needs about five minutes the first time.
- Claude Code is quicker, and sees still frames of the chosen clips. OpenScene asks first; allow it with **Let Claude look at my footage**.

**Ollama speed:** most of the time goes into the words the model writes. A very large context window pushes part of the model out of graphics memory. If `ollama ps` shows less than 100% GPU, a smaller context length in Ollama's settings helps.

## Sound

The built-in beats are generated by OpenScene, so they carry no copyright. Posting apps favour their own trending sounds: choose **No music**, or with the beat low, and add the trending sound when you post.

A song of yours is started so that its biggest lift, the beat after which it gets much louder and stays loud, falls on the big moment of the reel. A reel does not wait in a quiet opening for that for more than about four seconds. When the biggest lift follows a long quiet opening, another lift with the song already playing is used, or else the big one comes in a few seconds into the reel, on a cut. The result says where the song starts.

Every cut is on a beat that the song really has. A reel is planned at the average tempo of the song, and a band speeds up and slows down: one of the songs the reels were tried with goes from 91 to 97 beats a minute. Planned at the average alone, the cuts were up to a third of a second away from the beats. So the time of every cut is counted in beats from the cut on which the lift lands, and moved to where the song has that beat. Shots get up to a few hundredths of a second longer or shorter for that, and no clip changes its speed. The beats of the first seven minutes of a song are listened to.

*Clean cut* has no built-in beat. Choose one of your imported songs under **Sound** and the cuts follow its tempo. With nothing chosen the clips are heard as they are, the cuts come every two seconds or so, and the result tells you to add a song.

**Your clips' sound** on **Make a reel** says how the sound of your clips goes with the music, in every format:

| Choice | What you hear |
|---|---|
| **Usual for this format** | What the format does by itself, as described below |
| **Where something stands out** | A clip is heard for about a second where a voice or a knock stands 7 dB or more out of it, and the music steps back to a third. Once for every 15 seconds at most |
| **Follows the action** | Every clip is heard under the music, between 8% and 24% of its level by how much the picture moves compared with the rest of that clip, and two at once each a little lower. What stands 5 dB or more out of a clip comes to the front, by more the more it stands out, up to once every six seconds, and the music steps back by as much. Clips with steady noise are not silenced |
| **Not heard** | Only the music |

*Follows the action* is new and has been heard by nobody on the development side. Try it on one reel before you rely on it: in a room with its own music, that music is under your song all the way.

A clip's own sound plays under the beat only when it says something, such as a laugh, a voice or a dropped weight. Clips recorded in a room with constant noise or music are silent, because pieces of another song would change with every cut. The result says so, and a clip's volume in the editor brings it back. With **No music** the clips keep their own sound, so turn that down in the posting app when you add a trending sound there.

## Limits

- Exercise detection needs at least 3 repetitions in view and a camera that stays still. When none is found the page says so instead of guessing.
- The model can mistake two people in similar clothes for one. Choose clips by hand when that happens.
- The model reads a weight from a plate or dumbbell only when it can. Check those numbers, and every name, before you post.
- Suggested post texts are ideas. Read them before you post, and ask the people in the video.
- Templates are a desktop feature.

## How many tokens a reel uses

Below a finished reel, **Tokens used** opens a table with every step: how many questions were asked, what was read and
written, and the list price. It is also there when a reel failed or was stopped. With a Claude plan nothing is paid per
token; they count towards the limits of the plan.

The app keeps a history in `reel-plans/token-use.jsonl` in its data folder. It has counts, times and lengths, and no names,
words or pictures. To compare runs, for example before and after a change:

```bash
npm run tokens:reels                                  # the installed app on this computer
npm run tokens:reels -- path/to/token-use.jsonl 20    # another history, the last 20 runs
```

| Column | Meaning |
|---|---|
| fresh | Read at the full price |
| to cache | Read and kept for later. Claude Code keeps it for an hour, at twice the price of fresh |
| from cache | Read again from what was kept, for a twentieth of the price |
| written | The answers, including thinking. The dearest kind, at five times fresh |
| failed | Questions that failed or were stopped. What they had read still counts |

The first measured reel, on 31 December 2026 with Opus 5.6: 29 clips, 19 minutes of footage never seen before, one reel of
32 seconds.

| Step | Questions | Tokens | List price |
|---|---|---|---|
| Watching the clips, and who is in them | 12 | 132,072 | $1.09 |
| Choosing a song | 2 | 11,901 | $0.10 |
| Planning the cuts | 1 | 38,614 | $0.41 |
| Looking at the draft and improving it | 3 | 137,490 | $1.30 |
| Checking where shots begin and end | 1 | 8,592 | $0.07 |
| All | 19 | 328,669 | $2.97 |

Watching is done once for each set of clips. Background descriptions of new videos are a separate feature and are not in
these numbers.
