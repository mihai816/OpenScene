# Directed reels: a general engine instead of more templates

Status on 31 December 2026: built on the branch `feat/reel-director`. It follows up on the learnings from 91 scored test reels (branch `docs/first-draft-learnings`), which all came from one day in one gym.

## The task

Generate a reel from any footage with a few small settings and one plain sentence, and get a first draft that is worth 7.5 to 8 out of 10. The engine must not be tied to one kind of video. A personal style can become a template later, once it is found.

## Why the templates stayed at 5 to 7

A template fills fixed places by rule. The test reels that scored 8 and 9 were made differently: somebody watched the footage, decided on one idea, chose each shot because of the shot before it, looked at the result and changed it. So the engine now works in that order. More rules for filling places would not have closed the gap.

| Step | What happens | Where |
|---|---|---|
| Watch | Every clip is watched about once a second and written down as moments: what happens, who, how close, how good, and which instants cannot be used, such as a cut-off head | `main/footageLog.ts` |
| Listen | The song becomes bars, places to start from, and points where it gets quieter or louder | `shared/songMap.ts` |
| Direct | Claude chooses a way to tell it, one idea, one signature, and the shots | `main/reelDirector.ts`, `shared/reelSignatures.ts` |
| Build and check | Code gives every cut its beat, puts the great instant on the rise of the song, and lists what is wrong | `shared/reelDirection.ts` |
| Look and improve | Claude sees five instants of every shot as the export draws them, and improves the draft, twice at most | `main/reelDirector.ts` |

The result is an ordinary edit with ordinary clips, transitions and panels.

## What was kept from the gym learnings, and what was not

**Kept, because it is about editing and not about gyms:** natural colour, no transition sounds, no words on screen, one main idea with at most two helpers, plain cuts with a few soft changes, a calm start that promises something, one high point at about two thirds, the song stopping for a real voice, equal time for main people, whole heads, an ending that stays.

**Dropped as a fixed rule:** four seconds for every shot, 10 to 14 shots, 40 to 60 seconds, "at least 60% lifting", "somebody sits down at a machine", and matching repetitions. A ride through a river needs other lengths than a quiet walk. These now depend on the way it is told.

## Nine ways to tell it

Each has its own rhythm, number of soft changes and use of several pictures. Claude chooses, or the person does. No creator is named in the app, because a label should say what it does.

| Way | Inspired by | Most shots |
|---|---|---|
| Builds to a moment | Classic short documentary and event films | 2.5 to 5 s |
| Being there | Long-take companion vlogs | 4 to 8 s |
| Quiet moments | Slow lifestyle films about light, hands and home | 3.5 to 7 s |
| Pictures that answer each other | Match cuts in travel films | 1.8 to 4 s |
| One long movement | Hidden cuts and continuous travel edits | 2 to 4.5 s |
| Many things at once | Split-screen fashion and music films | 2.5 to 5 s |
| Close first, then the whole | Making and cooking films cut from details | 1.2 to 3 s |
| Action on the beat | Skate, surf and ride parts | 1.5 to 4 s |
| Straight and playful | Level, symmetrical pictures with dry humour | 1.8 to 3 s |

## What research added

Read on 30 December 2026. Numbers marked *estimate* are starting values and not findings.

- In a study of music videos the average shot was 4.8 seconds, and in about two thirds of them the most common shot length was one beat ([arXiv 2108.00970](https://arxiv.org/abs/2108.00970)). Cutting on beats is normal. Cutting on *every* beat is one choice among several.
- Neighbouring shots should differ clearly in one thing while something carries over. When everything changes it feels random.
- The length of a shot follows how fast it can be read: a face quickly, a wide view slowly.
- Cuts hide in movement and follow where the eye already is.
- Half to two thirds of the cuts on a beat, and at most a tenth of them more than a cut (*estimate*).
- Signs of a cheap automatic edit: equal lengths, near duplicates one after the other, cutting before the landing, camera shake taken for action, the high point too early, fast cuts over a quiet passage. `tasteProblems` checks what can be measured of these.

## What the first scores changed

Eighteen directed reels were scored by the person who uses the app: 7.3 on average, from 6 to 8. Eight of them got 8.

| What was said | What was behind it | What changed |
|---|---|---|
| "A mix of songs which have nothing to do with one another" | Two clips had loud music of their own, playing quietly under the song | A small sound network (YAMNet) hears music in a clip on this computer. Under a song that clip is silent |
| "Some parts don't need music, where a lot of human interaction is happening" | Talk was played at a fifth of its volume under the song, which is a mumble | A fourth way to hear a clip, *talk*: the song goes down to about a seventh, the voice comes up to the song, and nobody is cut off in the middle |
| "Weak ending", four times | The reels praised for their ending stopped up to 2 beats after a phrase of eight beats began. The weak ones stopped 4 to 7 beats in | The last shot is made up to three beats longer or shorter, so that the phrase is over. The director looks for something that is completed between people, with its own sound |
| "Bad start", twice | A half-hidden face, and two unrelated pictures | An opening that is weaker than most of the reel, or has a flaw, is named to the director |
| "Shaky" | Nothing told the director how much of the reel shook | More than three shaking shots in ten are named |

The songs are now chosen from the music folder: Claude picks six by name for what was seen in the clips, those six are listened to, and one is chosen by how it really goes. These changes were checked on four sets of clips by measuring and by looking at them. They have no scores yet.

### A pause made the drop come late

When a clip is heard alone, the song waits. The beats of that shot were still counted when the high point was put on the rise of the song, so the loud part came later than the picture it belonged to, by as long as the pause. The check that names a missed rise was left out in exactly that case, and the director was told to count every shot. In a real reel the high point fell in a quiet part of the song, more than six seconds before its drop. Now only beats that the song plays are counted, by the code, by the check and by the director. This was checked with tests of the plan, not yet with a newly directed reel.

## What is not built

- Somebody walks past the camera and the next place is behind them. It was the favourite transition of the test reels, and it needs people cut out of the picture. Claude can plan a plain cut at that instant.
- Sound that starts before its picture, or lasts longer.
- A song that winds down like a record. It stops and comes back on the beat.
- Words in the frozen picture. The place beside the person is there; add a title in the timeline.
- Lyrics are not used here. *Clean cut* can use them when that is allowed in Settings.

## How far to trust it

See [Directed by Claude](../reel-templates.md#directed-by-claude) for what was checked. A model that judged still pictures from four reels, without knowing which was which, told the best rated one from the others but put the two weaker ones in the wrong order. It cannot hear the song. Its scores were therefore used to find faults, never as proof of quality.
