# Matching the pictures to the song: starting point

**There is now [a plan](2026-12-29-song-match-plan.md).** It replaces the first design, the measurements to make and the order of work below. The rest of this page is the background.

Status on 29 December 2026: a task with a first design. Nothing is built. This document is written so that a new session can start from it, question the design and then build it.

To start: open a session in the fork and say "Read `docs/planning/2026-12-29-song-and-picture-match.md`. I want to refine the approach before anything is built." Work through [the open questions](#open-questions) first.

## The task

In the user's words, on 29 December 2026, after rating reels made by *Clean cut*:

> Simply because the smiling sequences don't really work with this song, but the editing is quite cool.

> The song starts too late so the song doesn't really match the video.

> The appropriate song helps it a lot, and the clips chosen for the song are great.

> It's stupid to have a smiles and laughs switch, we just need better matching of video to song.

> I suppose in reality we should have some kind of sentiment analysis both on the song and video to match them, or do you have better ideas?

So the task is: a reel should show the moments that suit its song, at the places in the song where they suit, without the user setting anything.

## Why it is worth doing

The same fifteen clips were cut to five songs. The reels to the rock song were rated 5.5 to 6 out of 10 and the note was that the song helped a lot. A reel with the same editing and a metal song got 5.5, and the only complaint was that smiles do not go with that song. The editing is no longer the weakest part: the fit of song and picture is.

## What exists today

| Part | Where | What it does |
|---|---|---|
| The beat | `findBeats` in `src/shared/audioRhythm.ts` | Tempo and the time of every beat, from the bass and the whole sound |
| The sound's power | `readSoundEnergy` in `src/main/audioAnalysis.ts` | Power of the whole sound and of the bass, one value for every 10 ms, for up to three minutes. A filter can be given, as for the voice band of a clip |
| Where the song starts | `songStart` in `src/shared/audioRhythm.ts` | The beat after which the song gets much louder and stays loud is put on the big moment of the reel. Since this revision it waits in a quiet opening for four seconds at most |
| The song in a plan | `music` in `src/features/reels/main/templateReelService.ts` | Tempo and start. Nothing about what kind of song it is, and nothing about its parts |
| A song from Instagram | [Instagram songs](../instagram-songs.md) | Tempo only |
| The look at the clips | `glance` and `pick` in `src/features/reels/main/templateReelService.ts` | A model sees twelve small pictures of each clip and names the best, the second best, up to five more and one light picture: a laugh, a joke, a look at the camera. It gives one `interest` from 0 to 10 for the whole clip and eight words about the best picture |
| A moment | `ReelLook` in `src/features/reels/shared/reelTemplates.ts` | A time, the eight words, the interest, where the subject is, and `reaction` for the light one. Nothing says whether a moment is hard work, play, rest or a pose |
| Movement | `RepMotion` in the same file | Repetitions with their turning points, how much the picture changes twelve times a second, and a small picture of the scene |
| How lively a part is | `liveliness` in the same file | Movement in a part of a clip against what is usual for that clip. Used to pass over moments in which nobody moves |
| The clips' own sound | `telling` in the same file | Where a voice or a knock stands out of a clip's sound |
| The builder | `cleanCut` in the same file | Filmed order. Opens on the best moment, puts the song's lift on two clips at once, keeps one light moment for each part of the day and at most one for every five shots, whatever the song |
| Notes on each video | [Clip notes](../clip-notes.md) | A few sentences about every imported video, written in the background |
| The review | `ReelReviewService` in `src/features/reels/main/reelReviewService.ts` | Sees pictures of the finished reel. Hears nothing |
| Words of a song | `src/main/transcriptionService.ts` | Speech to text for clips. Not tried on singing |
| The trial | `tests/reelRecipeTrial.test.ts` | Makes reels from a folder with a real model, without the app window. See [trying it on real footage](../reel-templates.md#trying-it-on-real-footage) |

## What was measured

The first three minutes of the five songs in the trial, on 29 December 2026, with a throwaway script:

| Song | Sound between 2 and 6 kHz | Sound below 150 Hz | Spread of its level | Time well below its loud level |
|---|---|---|---|---|
| Metal (*Indestructible*) | 11% | 53% | 2.9 dB | 12% |
| Hard rock (*Back In Black*) | 20% | 21% | 3.9 dB | 14% |
| House | 5% | 64% | 6.2 dB | 29% |
| Party song 1 | 3% | 44% | 3.0 dB | 12% |
| Party song 2 | 4% | 12% | 5.2 dB | 20% |

- Loud guitars show between 2 and 6 kHz. That separates the two guitar songs from the other three.
- Nothing in this table separates the metal song, where smiles did not fit, from the rock song, where nobody minded them. How dark or bright a song is does not show in loudness and tone alone. Five songs are also too few to set a limit from.
- How much the level moves does show where a song eases off. The house song does that a third of the time, the metal song almost never.
- The metal song is quiet for its first 22 seconds, about 11 dB below the rest. Two reels sat in that for eleven seconds. That part is fixed.

## A better frame than sentiment

One number for the mood of a song and one for the mood of a video is too little. Four changes to the idea:

1. **Two things, not one.** How intense it is, from calm to all-out, and how it feels, from dark to bright. A hard set and a laugh can both be intense. Only the second says whether a smile fits.
2. **Over time, not for the whole.** A song has parts: an opening, a verse, a build-up, the loud part, a break. A day of clips has moments. The match is between parts and moments, so a light moment can sit in a break and the hardest repetition in the loudest part. A song with no break has no place for a light moment, and that needs no rule about kinds of music.
3. **Say what a moment is, instead of guessing its sentiment.** The model already looks at every clip. It can say for each picture what happens there: hard work, strain, play, rest, getting ready, a pose, arriving, a view. And how intense it is. That is easier to get right than a mood score, and it also replaces the single interest number that every moment of a clip shares today.
4. **Use the match in both directions.** The same numbers that choose moments for a song can rank the user's songs for a day of clips, and say which kind of song is missing. The user asked for song suggestions on the same day.

The result should say what it took the song to be, in a sentence, so a wrong reading is seen at once. A correction belongs in the user's own words, "this is a fun song", not in a switch.

## What can hear a song

Nothing in OpenScene hears music today. The choices, from cheap to costly:

| Way | What it gives | What it costs |
|---|---|---|
| Measuring | Tempo, parts, how intense each part is, where it eases off, how much guitar and bass | Exists in part. Reliable for intensity, weak for dark or bright |
| The key | Major or minor, from which notes sound most | A known method and a small amount of code. A weak sign of mood: much happy dance music is in a minor key |
| The name | What a model knows about a song called that | One short question to the model that already looks at the clips. Nothing for a song it does not know, or a file called `track01` |
| The words | What is sung, as text | The transcription that exists is made for speech. Singing over a band is hard for it |
| A local model for sound and words together | Tags such as "aggressive", "happy", "calm" for any song, without a name | A new model to download and run. It shares the graphics card with the app and with the local chat model |
| A hosted model that takes sound | The same, and a description of the parts | The song leaves the computer, which needs the user's consent as pictures do. The Claude models the app uses take text and pictures, not sound: check before relying on that |

## First design

This is a starting point to argue with, not a decision.

```text
the song                               the clips
  parts with a start and an end          moments with a time
  how intense each part is  (measured)   what happens there   (the model that looks)
  how dark or bright it is  (see above)  how intense it is    (the model, and movement)
              \                               /
               one fit for every moment at every place in the song
                              |
        the builder chooses moments and places that fit, in the order it is given
                              |
        the result says what the song was taken to be and what that changed
```

1. **Parts of the song.** From the power that is already measured: where it gets louder or quieter for good, in whole bars. Each part gets a level against the loud parts of the song.
2. **Kinds of moments.** The look at the clips returns a kind and an intensity for each picture it names. The `light` picture becomes one kind among others.
3. **Dark or bright.** Start with the name and the key, and say in the result when neither told anything. Add a model that hears only if the trial shows that this is where reels go wrong.
4. **The fit.** A small table: which kinds of moments suit which kind of part, and how well. Hard work suits a loud part of any song. Play suits a bright song and a break. Getting ready suits an opening.
5. **The builder.** *Clean cut* keeps the filmed order, so the choice is which moments are shown and how long each stays, not where they go. For formats without an order it is a full assignment.
6. **Both directions.** A list of the project's songs by how well they fit the chosen clips, on **Make a reel** beside **Sound**.

## Open questions

These are the user's to decide, roughly in the order they block the build.

1. **What does a good match look like?** Three reels the user calls well matched and three that are not, with a sentence each on why. Without that the fit table is a guess.
2. **May the song leave the computer?** A hosted model that hears is the shortest way to dark or bright. The pictures already go to Claude when the user allows it.
3. **Is a new local model acceptable?** It costs a download, memory and time on a card the app also needs.
4. **Should the match change the order?** *Clean cut* promises the day as it was filmed. Moving a laugh into a break breaks that promise.
5. **Which wins when they disagree:** the best picture of a clip, or the picture that fits the song?
6. **Every format or only *Clean cut*?** The formats with a built-in beat know their own music. The user's songs and Instagram songs are the open cases.
7. **How much may the first look cost?** Kinds and intensities for every picture make the question to the model longer. With a local model that is minutes.
8. **Should the app suggest songs it does not have,** or only rank the ones in the project?

## Risks

- **A confident wrong reading.** A song taken as hard when it is not loses every smile. The result has to say what it assumed, and the user's words have to win over it.
- **Built on five songs.** Limits tuned on one person's playlist will fail on the next. Measure on more songs before fixing numbers.
- **Kinds that fit one sort of video.** "Strain" and "repetition" are gym words. The kinds have to work for a trip, a party and a recipe too.
- **The model names a song it does not know.** It may answer anyway. Ask it to say when it does not know, and test with made-up names.
- **Time and the graphics card.** A second model beside the one that sees makes the first look slower.

## Measure before building

Three small tests answer the largest unknowns. All can run from a script, without the app window.

1. **Can the name be trusted?** Twenty song names the user labels dark, bright or neither, and five made-up names. Ask the model. Count the wrong answers, and how often it says it does not know the made-up ones.
2. **Do the parts come out right?** For the five songs of the trial, mark by ear where the loud part starts and where the breaks are. Compare with what the measuring finds.
3. **Does the model name kinds the same way twice?** Ask for kinds and intensities of the same fifteen clips three times. If a third of the pictures change kind, the question needs work before anything is built on it.

A reel can be planned again from saved measurements without asking a model, by giving the service the saved answer of an earlier look. That was done by hand in this session to check two fixes. As a small tool it would make every step below cheap to try.

## A possible order of work

1. The three tests above, written up with their numbers.
2. The tool that plans again from saved measurements.
3. Parts of a song, as a function with tests.
4. Kinds and intensities from the look at the clips, with the old answers still read.
5. The fit and the builder's use of it in *Clean cut*, with tests.
6. The sentence in the result, and the user's words winning over it.
7. Five reels to the same five songs as before, rated by the user against the reels of 29 December 2026.
8. Songs ranked for the chosen clips.

## Not part of this

- Choosing or downloading music for the user.
- Changing a song: cutting it shorter, looping it, changing its tempo.
- Words on screen that follow the song's words.
- Learning from the numbers of published reels.
