# Plan: a reel arranged to fit its song

Status on 29 December 2026: the order that fits the song was rated higher for both trial songs (step 2), and Sonnet's descriptions hold still (step 3). Arranging works in the app's *Clean cut* (steps 5 and part of 6), merged into `dev` and not yet rated. This follows [the starting brief](2026-12-29-song-and-picture-match.md) and replaces its first design and its order of work.

## In short

1. The app learns what a song sounds like, what its words say and how it moves from part to part.
2. The look at the clips says what happens in each moment and how it feels.
3. Claude puts the moments in the order that fits the song and gives a reason for each.
4. The app keeps the timing: cuts on the beat, no dead moments, sets kept together.

There is no switch and no table of rules such as "no smiles in metal". A proud grin after a last repetition can fit a metal song, and joking around may not. That depends on the moment, the part of the song and what stands around it.

**The first step is a trial of two reels, before anything is added to the app.** If the new order is not better than the filmed order, the rest is not built.

## What is decided

By the user, on 29 December 2026:

- No yes-or-no rule for smiles.
- The order of the clips may change to fit the song, as long as each clip fits where it stands.
- Songs need finer labels than dark, bright or neither.
- Sonnet and Haiku should be tried with a sample of the song, together with Essentia.
- The scores below, with a higher triumph for the Alex Botea song and a seventh score, *moving*.
- The two trial reels of step 2.

## What was tested

The five songs of the trial, on 29 December 2026, with throwaway scripts. Claude cannot take sound: its API has no such input. A "sample" is therefore what other tools hear, written down.

| What the model was given | Sonnet | Haiku |
|---|---|---|
| The name only | Both rock songs right. No scores for the other three | The same |
| Essentia's readings only, no name | Metal, rock and tech house right, with where they hit and dip. Took *Trage de fiare* for smooth deep house | About as good, with the same mistake |
| A picture of the sound only, no name | Took the metal song and *Back In Black* for electronic music | Not tried |
| **Name, readings and rough words** | **Best. See below** | Nearly as good. Found the same chorus and verses, but took more of the misheard words at face value and missed the drops in the Mau P song |

What the words added:

- ***Trage de fiare*** has verses about beating somebody up. Its chorus, from about 0:58 to 1:28, says go to the gym, pump iron, get big. Sonnet found both and said to use the chorus only. The title gives half of that and the sound gives none of it.
- **The Alex Botea song** is about being born a champion and afraid of nobody. By its sound it is only a party song.

What each tool is for:

| Tool | Use | Note |
|---|---|---|
| [Essentia's mood models](https://essentia.upf.edu/models.html) | How it sounds, part by part | About 25 MB, 1 to 2 seconds for a song, on the processor. [Licence](#risks) |
| Whisper small, which the app already uses | Rough words with their times | 37 seconds for the first 100 seconds of a song on half the processor, once for each song. The words differ a little from run to run. Enough of the sense came through in Romanian and English, with many mistakes |
| Whisper large turbo | Not needed | Clearer lines, but it missed the chorus of *Trage de fiare* and made up a line about subscribing to a channel |
| CLAP | Dropped | Rated the party song the most aggressive of the five |
| A picture of the sound | Dropped | See above |

**How far to trust this:** five songs, one run for each question, and nobody has yet said what the right scores are. It shows which way to go and proves nothing.

## How it works

```text
song  -> beat and level (exists) -> parts in whole bars
      -> Essentia -> how each part sounds
      -> Whisper  -> what is sung in each part
      -> name                                    -> Claude -> song profile (saved)

clips -> the look at the clips (exists) -> what happens in each moment,
                                           how intense, how it feels (saved)

song profile + moments + the user's words -> Claude -> order, with a reason each
                                                    -> checks -> Clean cut -> reel
```

### 1. The song profile

New: `src/main/songProfile.ts`. Made once for each song and saved.

- **Parts:** from `readSoundEnergy` and `findBeats`, split where the song changes for good, in whole bars. The test used blocks of 15 seconds, so real parts are still to be shown to work.
- **For each part:** level, Essentia's six readings and the words sung in it.
- **For the song:** what it is about, six scores, what it suits, what it clashes with, a warning about the words, and how sure the model is.
- **Seven scores from 0 to 10:** intensity, joy, menace, playful, triumph, swagger and moving, which is how much it touches you.
- **What may be missing:** without words, without Whisper or without a known name it still works, and is less sure.

Essentia runs the way the face models do in `src/features/people/main/faceWorker.ts`. Only what is written down goes to Claude: the name, the readings and the words. The sound stays on the computer.

### 2. The moments

`pick` in `src/features/reels/main/templateReelService.ts` already shows a model twelve pictures of each clip. For every picture it names it would also give:

- what happens, in a few words: "last rep, face straining, friend shouting";
- the same scores as for a song, where a picture can show them;
- whether it is a start, a peak or an aftermath, so that a grin after a lift is not put before it.

This replaces the one `interest` that all moments of a clip share, and `reaction` becomes one description among others. The words are free, so they also work for a trip or a party.

### 3. The order

New: one question to Claude, text only. It gets the song's parts, the moments, the length, the style and what the user wrote. It returns where in the song to start and a list: which moment, over which part, short, usual or held, and why.

The app then checks the answer:

- every moment exists and is used once;
- no moment in which nothing moves;
- shots of one set stay next to each other, and in the order they were filmed;
- the length is what was asked;
- the song has at most four quiet seconds before its hit, as today. The user disliked reels that sat in a quiet opening and shots of getting ready in which nothing happens.

A failed answer is asked for once more with the reason. If that fails too, the reel is made in the filmed order as today, and the result says so.

### 4. The reel

`cleanCut` in `src/features/reels/shared/reelTemplates.ts` takes this list instead of choosing for itself. `songStart` looks only in the part that was chosen. Timing, sound, light and the fade stay as they are. *Calm* comes first. The other five styles have habits of order of their own and follow once *Calm* works.

"Keep it in the order we filmed it", in the user's own words, still gives that.

### 5. What the user sees

- One sentence on the song: "Taken as dark and intense, about being unbreakable. It starts four seconds before the guitars come in, on the hands closing around the bar."
- The reason for each shot.
- A warning when the words do not suit the reel, with the part that does.
- To correct it, the user writes it: "this is a fun song for us". That wins over everything measured and is remembered for that song.

### 6. Which song to use

The same scores rank the project's songs for the chosen clips, each with a reason. When none fits, the app says what kind of song is missing. **Fit comes first, and how well known a song is only decides between equals.** No study was found that compares the two for short videos, and [one study of adverts](https://riunet.upv.es/bitstream/10251/180978/1/AusinBigneMarin-Morales%20-%20The%20background%20music-content%20congruence%20of%20TV%20advertisements%20A%20neurophy....pdf) found more attention with music that did not match.

## Steps

Each step has a test it must pass before the next one starts.

| Step | What is done | Passes when |
|---|---|---|
| 1. Songs labelled | Done for five songs. About fifteen more before step 4 | Each song has scores and a sentence |
| 2. **Two trial reels** | *Indestructible* and Alex Botea, the same fifteen clips, arranged by Sonnet through the trial runner. Each is made in the filmed order as well | The user prefers the new order for both songs without being told which is which. If not, stop and rethink |
| 3. Moments that hold still | The same clips are described three times by Sonnet and by Haiku | Fewer than one in ten moments change what happens, and scores move by two points at most |
| 4. Song profile | Parts, Essentia and words in the app, with tests | Three quarters of the scores are within two points of the user's, and the loud part starts within one bar of where it is heard |
| 5. Arranging in the app | The question, the checks, the fallback and *Clean cut* using them | Tests pass, and five reels to the five songs are rated higher than those of 29 December, which got 5.5 to 6 |
| 6. What the user sees | The sentence, the reasons, the warning and corrections | A correction changes the next reel |
| 7. Song ranking | The list beside **Sound** | The user's own choice is in the first two for three sets of clips |
| 8. The other styles | One at a time | Each is rated no lower than before |

**Which model:** step 3 decides for the clips, and step 4 for the songs. Haiku is taken wherever it is as good. Arranging starts with Sonnet, because it is the hardest question and has not been tried with any model.

## The trial of step 2

`tests/songMatchTrial.test.ts` makes each reel in the filmed order and in an order chosen by Sonnet, about 30 seconds long, from the same fifteen clips. `src/features/reels/shared/reelArrangement.ts` checks the order, and *Clean cut* builds it. Only the trial asks for an order: the app has no `arrange` yet.

- Sonnet described 80 moments in four questions of 14 to 22 seconds, asked at once, and arranged each song in one question of 15 to 20 seconds. Both answers passed the checks at the first try.
- The two versions of a reel can also start at different places in the song, because choosing the place is part of arranging.
- **Two faults were found by looking at the reels, and fixed for both versions.** *Two at once* showed somebody getting up from a machine as a repetition, which is a fault of the app today. A chosen moment could lie outside its own shot, which then showed an empty room.
- So a reel should be looked at before the user gets it. In step 5 the model could be shown the finished shots and asked whether each shows what its reason says.
- **The result, rated without knowing which was which:** *Indestructible* got 6.7 in the new order and 5 as filmed; Alex Botea got 6 and 5. The user wrote "I love how the clips are matched to the song" about the first, and that the filmed order does not match the song and brings the video down. About Alex Botea: the clips being matched works really well, but the song itself does not suit this video. So the order helps, and does not rescue a song that does not fit, which is what step 7 is for. For *Indestructible* the question which one is better was left empty; the scores and notes are clear.

## The trial of step 3

81 moments, each described three times by the same model:

| | Sonnet | Haiku |
|---|---|---|
| Largest change of a score | 2 | 7 |
| Moments whose phase changed | 12% | 49% |
| The same, with *starting* counted as *working* and *getting ready* as *resting* | 5% | 40% |

So Sonnet passes with those phases joined, which the app does, and Haiku does not. The same people were also named differently from sheet to sheet, so the app has them named once first. Neither change has been measured again yet.

## What is built, and what is not

`src/features/reels/main/reelArranger.ts` asks and checks, `src/features/reels/shared/reelArrangement.ts` holds the checks, and *Clean cut* in the *Calm* style builds the order. The trial runner uses the same code.

- **Checked with the real model and the fifteen clips, without the app window:** two reels, `metal-app-arranged.mp4` and `party-app-arranged.mp4`, looked at as one picture a second. An order took 33 to 64 seconds for a song, and 80 with describing the clips.
- **Found by reading the first plans, and fixed:** the last shots showed the same seconds of a clip twice, which the rated reels did for about a second too. No seconds of a clip in single shots are shown twice now. Shots of a second were too many, side by side was not used, and the opening showed too much getting ready, so Claude is told about all three. Those three are requests to the model, not checks.
- **Not built from step 4:** the readings of Essentia. The app gives the song's name, its level over time and rough words. The trial also gave the readings and the user's own scores, so the reels of the app were made with less than the rated ones.
- **No words yet on the user's computer,** because speech recognition is not installed in the app there, and the switch **Also send the words of my songs** is off until the user turns it on. Without them Claude goes by the name of the song.
- **Not checked:** the app window, the words through the app's own speech recognition, three below each other with a real model, and reels longer than 40 seconds.
- **Not built:** keeping a correction for the next reel with the same song (step 6), and suggesting a song (step 7).

## The labels

Sonnet's scores from name, readings and words, as the user agreed them on 29 December 2026:

| Song | Intensity | Joy | Menace | Playful | Triumph | Swagger | About |
|---|---|---|---|---|---|---|---|
| Back In Black | 8 | 8 | 3 | 5 | 8 | 9 | A comeback |
| Alex Botea | 5 | 6 | 1 | 7 | **7** | 6 | Born a champion, not afraid |
| Trage de fiare | 6 | 5 | 3 | 7 | 3 | 8 | Threats in the verses, the gym in the chorus |
| Indestructible | 10 | 1 | 8 | 0 | 8 | 7 | Going into battle, unbreakable |
| Mau P | 7 | 6 | 2 | 7 | 4 | 7 | A little bit more |

- Triumph for the Alex Botea song was 4. The user agreed to raise it, and 7 is what Haiku said.
- *Moving* is agreed as a score but has no values yet. The trial used 5 for *Indestructible* and 4 for Alex Botea, which are guesses.
- Menace 3 for *Trage de fiare* is right for its chorus and not for its verses. The song profile scores each part.

## Risks

- **The reel feels jumbled.** The user's first review called the sequencing "all over the place", and the filmed order was the answer to that. Step 2 tests this first, and sets are kept together.
- **Essentia's licence.** The models are CC BY-NC-SA 4.0: no commercial use. Fine for the user's own reels. They are not to be packed into a build that others get before this is settled with the makers, who also sell a licence. The rest works without them, less surely.
- **A confident wrong reading.** The result says what the song was taken for, and the user's words win.
- **Made-up words.** Speech models invent lines over music. The model is told the words are rough, and a warning says "seems to".
- **Built on five songs.** Fifteen more are labelled in step 1, and the limits are set on those.

## Needed from the user

1. A choice between the two versions of each trial reel.
2. Later, about fifteen more songs of different kinds.
