# Real talk: plan for gym videos with a voice

Status on 29 December 2026: a plan. Nothing in the app is built yet.

## The goal

In the user's words: a vibe like Sam Sulek's, but "higher energy, more positive, engaging and emotional". They also said that "software can only take me so far", so half of this plan is about filming.

What that means here:

- **The voice comes first.** People stay for the talking and the two friends, not for the cuts.
- **One mission that goes on.** Each video is the next part of something, such as a lift they are working toward.
- **Energy from reactions,** not from faster cuts. The recipe's voice stays: true, warm, no bait.

## Decisions

| Question | Decision | Why |
|---|---|---|
| Horizontal or vertical? | **Film horizontal.** The main video is 16:9, and vertical reels are cut from it | Sulek's long videos are horizontal. A 9:16 cut from 4K is 1215 × 2160, still more than the 1080 × 1920 a reel needs, so nothing is lost in sharpness |
| Must a clip start with a face? | **No.** The app puts the best face or line first | It is an edit. It only needs one good look or line somewhere in the session |
| Which frame rate? | **4K at 25 fps, shutter 1/50.** This is what the camera already does | Romanian mains is 50 Hz, so lamps pulse 100 times a second. 1/50 s covers two whole pulses, so every frame gets the same light |
| 50 fps or slow motion? | **No** | Talking does not need it. On this camera 50 fps means Full HD, which leaves too few pixels for a vertical cut. The manual of the older X-T30 says high-speed clips have no sound |
| Tight framing? | **A wider lens later, workarounds until then** | The files say 35 mm f/2, which is a narrow view on this camera |

## Part 1: the next session

No app work is needed for this part.

### Camera

- Keep 4K, 25 fps, 1/50 s. The five recordings of 28 December all start at 1/50 s, f/2, ISO 160 to 400. No lamp flicker was found in the stretches that were measured.
- If another gym shows dark bands, try 1/100 s. Some LED lamps pulse at other speeds, so look at the screen before the first set. Never 24, 30 or 60 fps here.
- Put windows behind the camera. Where that is impossible, as at the dips, brighten the picture until the face looks right and let the window go white.

### Sound: the most important change

- Get a microphone close to the mouth. The camera has a 2.5 mm input for a microphone or a remote: check the plug, and set **MIC/REMOTE RELEASE** to **MIC** in the movie settings.
- Free first test: a phone in a pocket or on the bench, recording sound. Clap once in view of the camera at the start, so the two can be lined up.
- Test before training: ten seconds of talking with the gym music on, then listen with headphones.

### Framing with the 35 mm lens

- Step back. For the view of a 23 mm lens the camera has to stand about 1.5 times as far away, and for 16 mm about 2.2 times.
- When there is no room, choose faces over equipment. Cut off the plates before a head.
- Bench: stand to the side near the head end, high enough to see past the plates, with lifter and spotter both in view. Take a test picture with the bar down, because that is when the face disappears.
- Keep whoever talks near the middle, and stand close together. A vertical cut keeps about a third of the width.

### Talking: three moments, one minute in all

1. **Before:** what today is about, and why it matters. "Last week I failed this. Today I want it."
2. **In the middle:** how it is really going, right after a hard set, still out of breath.
3. **After:** how it felt, and what comes next.

Say them to the lens or to each other. Do one of them with the camera in the hand, because everything so far was filmed from a stand. Keep recording for ten seconds after each set: the help, the laugh and the high five come late.

### The second camera: a GoPro

Two cameras, two jobs. The Fujifilm films faces from close by. The GoPro is wide and small, so it goes where the other one does not fit. Give it one job for each session, or nobody will want to edit the result.

| Job | Where | What it adds |
|---|---|---|
| **1. The bench.** Try this first | On a small stand or clamp near the head end, low, looking up at the lifter with the spotter behind | Both faces during the set, which the 35 mm lens cannot get. Everything else on the bench was filmed from the side |
| **2. The talking camera** | In the hand or on a small stand, within a metre of whoever talks | The wide view for the three moments, and perhaps the voice: it stands much closer than the Fujifilm. Test it against the phone |
| **3. The spotter's eyes** | On the chest of whoever helps | The hands reaching in and the face of the one who struggles. Best for a last hard set |
| **4. The front view** | Facing the dips or the machine, with the window behind the GoPro | Lit faces where the first camera sees only shadows |
| **5. The fly on the wall** | High in a corner, running through the rest periods | The jokes between sets, which nobody repeats for a camera |

- **Settings:** 4K, 25 fps, and **50 Hz** or **PAL** under *Anti-Flicker* or *Regional Format*, depending on the model. Shutter 1/50 where it can be set. The **Linear** lens, because the widest one bends faces near the edge.
- **Lining up:** start both cameras, then clap once where both can see it.
- **Safety:** outside the path of the bar and the plates, never where the spotter stands or steps, and fixed so that it cannot fall on anybody. Ask the gym first, and keep other people out of the wide picture.

### Ready when

- Every word of the three moments can be understood with the gym music on.
- Both faces are in the picture for at least one whole set.
- One sentence says why this session matters.

## Part 2: the app

In this order. Each step is useful without the next one.

| Step | What changes | Done when |
|---|---|---|
| 1. Do not mute voices | Below a sound range of 10.5 dB, templates silence a clip (`STEADY_SOUND_DB`, `withoutSteadySound` in `src/shared/reelTemplates.ts`). All 15 clips of 28 December measured 3.4 to 7.1 dB. Add **Clip sound** to Make a reel: Automatic, Keep voices, Silent. Automatic keeps a clip whose transcript or note says somebody talks | A test with a talking clip of 5 dB range keeps its sound, and a clip with only music stays silent |
| 2. Match the frame rate | Exports are always 30 fps (`EXPORT_DEFAULTS`), so 25 fps footage repeats every fifth picture. Export at 25 when the footage is 25. Slow motion only as slow as the footage allows: *First rep, last rep* plays at half speed, made for 60 fps phones | An export of 25 fps clips has 25 pictures a second and no repeated ones |
| 3. **Real talk** format | See below | One video from a session with a microphone, watched to the end by the user |
| 4. Ask what is at stake | One field, **Why does today matter?**, on Real talk and Feel-good reel. It leads the opening words. Left empty, nothing is invented | The opening uses the answer, and never a made-up reason |
| 5. The mission | A project remembers a mission and an episode number, such as "Road to 100 kg, week 3". It can show it small on screen and in the post text | The second video carries on from the first without typing it again |
| 6. The recipe | `reel-recipe` gets a first row for "a person I want to spend time with", which leads to Real talk, and a check that the voice can be heard | The recipe test covers the new row |
| 7. Filming tips | "Hold the phone upright" becomes: horizontal in 4K is fine, keep faces near the middle. Tips for sound come first | The tips fit a camera as well as a phone |

### Real talk

The app already has most of the parts. Shorts finds passages of speech, adds captions and lowers a song by 14 dB under speech. It takes one video at a time, makes only vertical clips and shows wide footage with bars.

What is new:

- **Several clips, in the order of the day.** Before, middle, after, with the hardest set between them.
- **A face first.** The first one to three seconds are the best look or line of the session, then the video starts from its beginning.
- **Long shots.** A shot lasts as long as the sentence. Cuts fall on pauses, which cut placement already does.
- **Three lengths from one session.** The three cuts of [part 3](#part-3-find-the-format): short and vertical, one story, and long at 16:9. Vertical ones are filled and centred on whoever talks.
- **Subtitles in Romanian,** which the user corrects before export. Other languages later.
- **Music low or off.** Never cut to the beat.

Without words that can be understood it says so and offers Feel-good reel. It does not guess what was said.

Not in the first version: lining up a phone or a second camera automatically. The clap in the editor comes first. If two cameras prove worth it, the app can line them up by their sound, because both hear the same gym music.

## Part 3: find the format

The length is open on purpose. The aim until the end of April 2027 is a style that carries the energy of the two friends, so that it is ready when they start to document a longer journey.

**Film the same way every time, and change only the edit.** Nobody should train differently because a certain video is planned. That is how the energy survives.

### Three cuts from one session

| Cut | Length | What it is | Where |
|---|---|---|---|
| **A. The moment** | 15 to 30 s | One reaction, laugh or rescue. Hardly any explanation | Instagram |
| **B. The set** | 60 to 90 s | One line before, one hard set, one line after | Instagram, YouTube Shorts |
| **C. The session** | 6 to 10 min | Training with the two of them, with the talk between sets | YouTube |

B is the best guess: long enough for a reason and a feeling, short enough to finish. It is only a guess.

### The rounds

1. **January:** all three cuts from each of three or four sessions.
2. **February:** keep the two that work best. Change one thing each time: who talks, which camera opens, music or none.
3. **March:** choose one main format, and one short cut taken from it.
4. **April:** make it every week without changing it. A format that is only possible in a good week is not the one.

### Choosing

Write down four answers for every video, on the day it is made:

1. Was it fun to film, and did the camera change how we trained?
2. Does it feel like us? Each answers alone, before talking about it.
3. Did a friend watch it to the end without being asked to?
4. After a week: how much of it did people watch, and how often was it sent on?

The first two count most at the start. Numbers from a handful of posts swing too much to decide anything, and a style that is no fun will not last long enough to grow.

### What to keep the same from the first week

One lift, filmed once a week with the same weight, from the same spot, by the same camera. It costs a minute. After months it shows change better than any edit, and nobody can film it afterwards.

## Part 4: the wider lens

Buy it after the microphone. A 35 mm lens can be worked around, and a voice that was not recorded cannot be brought back.

| Lens, Fujifilm X | Width in view from the same spot | Good for |
|---|---|---|
| 35 mm, today | 1 × | Faces and close-ups. Keep it for these |
| 23 mm | about 1.5 × | One person and the machine |
| 16 to 18 mm | about 2 × | Two people, the bench, and filming by hand |

For two people in a crowded gym, 16 to 18 mm is the better first choice. Try the width before buying: borrow a lens, or use a zoom set to 16 or 18 mm. Autofocus on faces matters more than f/1.4.

## From the footage of 28 December

It can still make a reel driven by faces, with music, which is a first try at cut A. It is no test of Real talk, because most of what is said cannot be understood.

| Clip | Use |
|---|---|
| `003…seg7`, 1:00 to 1:16 | The story: a hard set, and the partner steps in to help |
| `003…seg6`, 0:40 to 1:16 | Laughing, then a hard set |
| `004…seg5`, 0:20 to 0:38 | Struggle, a proud flex, a roar at the camera. A strong first shot |
| `002…seg11`, 1:18 to 1:21 | Leans into the lens |
| `006…seg4`, 0:05 to 0:18 | Posing together. A good ending |
| `004…seg3`, from the folder above | Smiles through most of it |

Leave out `002…seg06`, `002…seg09` and both dips clips.

## Open questions

1. **What is the mission?** The two friends have to agree on it, and on what each of them is happy to show. Until then the weekly lift stands in for it.
2. **Which GoPro is it?** The names of the settings and the small-stand options depend on the model.

Decided on 29 December 2026: Romanian only at first. Length stays open until part 3 has answered it.

## How this was checked

Pictures from all 15 clips every two seconds, their sound measured with the app's own rule, speech transcribed with a local model, lens and shutter read from the five original recordings, and the code read at `5035619` and `feat/feel-good-template`. No reel was made. Nobody listened to the clips. The width of each lens is calculated from its focal length.
