# Improve loop for reels: starting point

Status on 29 December 2026: an idea with a first design. Nothing is built. This document is written so that a new session can start from it, question the design and then build it.

To start: open a session in the fork and say "Read `docs/planning/2026-12-29-reel-improve-loop.md`. I want to refine the approach before anything is built." Work through [the open questions](#open-questions) first.

## The idea

In the user's words, on 29 December 2026:

> We use the make a reel, and have an option for adversarial review, where it generates 3 videos, it picks the best and then that gets an adversarial review and gets iterated on x amount of times like this. Reel generated, reel review, apply reviews, repeat x times. And maybe I can get the reasoning traces somewhere so I can follow its thinking process and maybe tweak it in the future.

So there are four parts:

1. **Make several.** Three reels from the same settings.
2. **Pick one.** The app chooses the best.
3. **Improve it.** A strict review, then the fixes are applied, a set number of times.
4. **Show the work.** A record of what was said and what was changed, to read and to tune from.

## Why it is worth trying

On the night of 27 December 2026 this loop was done by hand: reels were made, fresh reviewers scored them, the templates were changed and the reels were made again. Scores went from 52 to 66 for *Who did it best?* and from 50 to 67 for *Pick one*. See [the improvement list](2026-12-27-creative-engine-improvements.md), where "Let a review fix the reel" is second.

Those gains came from changing the templates, not from changing one reel. Whether a loop on a single reel gains as much is not known. That is the first thing to measure.

## What exists today

| Part | Where | What it does |
|---|---|---|
| Several versions | `TemplateReelService.start` in `src/features/reels/main/templateReelService.ts` | Plans and saves up to four reels in a row. The clips are looked at once. Each next version gets the list `made`, so it differs in what the user left open: other opening words, another beat, another clip first, or the second format in **Your own words** |
| The settings | `TemplateReelInput` in `src/features/reels/shared/reelTemplateTypes.ts` | `templateId`, `wish`, `assetIds`, `hook`, `ending`, `weight`, `sound`, `musicAssetId`, `look`, `framing`, `seconds` |
| Other openings | `ReelWords.hooks` in the result | Three opening lines the model wrote for these clips. Only one is used |
| The review | `ReelReviewService.review` in `src/features/reels/main/reelReviewService.ts` | Draws 16 pictures of the finished edit as the export would, and asks one model for a score out of 100, what works, and up to three problems, each with a time and one thing to try. One review at a time. Nothing changes in the edit |
| The reviewer's instructions | `INSTRUCTIONS` in the same file | Fixed in the code: a sceptical editor who looks for a first second that stops someone and "one simple idea to argue about or to send to a friend" |
| The review on screen | `src/features/reels/renderer/ReelReviewCard.tsx` | A button on a finished reel. The answer is shown and then lost: it is not saved anywhere |
| The page | `src/features/reels/renderer/ReelTemplateStudio.tsx` | **Make a reel**: formats, clips, words, sound, **How long**, **How many versions**, and the results side by side |
| Edits to a saved reel | `title.update` and the other operations in `src/shared/editorOperations.ts` | A saved reel is an ordinary edit. Words, clips and framing can be changed without planning it again |
| The recipe | `.agents/skills/reel-recipe/SKILL.md` | The voice for uplifting reels: true, warm, no bait, no orders to comment. The chat agent follows it |
| The feel-good format | `src/features/reels/shared/reelVoice.ts`, the **Feel-good reel** card | The same voice on the page: it picks the format, drops bait openings, replaces "Comment your number" and keeps the beat light. It does not look at the finished reel. The reviewer does not know the voice |

## What the evidence says about the design

1. **One score can be off by about five points.** Differences of a few points between two versions mean nothing. Picking the best of three by score is close to a coin toss unless one stands out.
2. **A choice made by a model was tried and taken out.** A winner picked by the model scored no better (57 against 58) and once named the wrong person. That was a winner among people in a contest, not among reels, but it is a warning.
3. **What moved scores:** a person with an expression in the first picture, one simple question or idea, and an ending that adds something. More cuts, effects and louder beats hardly mattered. A loop that adds effects will not help.
4. **The reviewer sees still pictures and hears nothing.** It cannot judge the beat, the cut on the drop or a laugh.
5. **The reviewer asks for things only the user knows or only new footage can give:** names, who won, a line to measure against. Those cannot be applied.
6. **The reviewer and the recipe disagree.** The reviewer rewards "something to argue about". The recipe forbids bait. Left as it is, the loop would pull an uplifting reel back toward bait.
7. **A local model is slow and shares the graphics card with the app.** A review takes about 15 seconds with Claude and about a minute with `qwen3.8:27b`.

## First design

This is a starting point to argue with, not a decision.

### The flow

```text
make N versions            (exists)
  -> compare them          (new: pairs, not scores)
  -> keep the best
  -> repeat up to X times:
       review the best     (exists, with a rubric that fits the reel)
       choose fixes        (new: only fixes the app can make)
       make the next one   (new: plan again or edit, as a new version)
       compare old and new (new)
       keep the better one, stop if the new one is not better
  -> show every version and the record
```

### Picking: compare pairs, do not rank scores

Show the model two reels and ask which one a stranger would rather send to a friend, and why. Ask each pair twice with the order swapped, and count a win only when both answers agree. This costs more calls than three scores, but an answer that flips with the order is thrown away instead of trusted.

The pick is a suggestion. Every version stays, the user sees all of them, and **Choose this one** works as it does now.

### Reviewing: one rubric, in one place

The reviewer needs the same rules as the maker. Two ways:

- The review takes the voice of the recipe as extra instructions when the reel was made in that voice.
- The rubric moves out of the code into a file the user can read and change, beside the recipe.

The second serves "tweak it in the future" better. It also means a bad edit to the file can make every review worse, so it needs a default to go back to.

### Applying: a short list of fixes the app can make

The reviewer already has to name one thing to try. The loop maps it to one of these, and anything else goes into the record as "not possible here".

| What the review says | What the loop can do | Cost |
|---|---|---|
| The opening is weak, vague or bait | Plan again with another line of `ReelWords.hooks` as `hook` | Seconds: the clips are already looked at |
| The first picture has no face or is dull | Plan again with another clip first (the way a second version does it today) | Seconds |
| A stretch is dull or repeats | Plan again without that clip, through `assetIds` | Needs checking: a changed list of clips may make the model look at them again, which takes minutes with a local model |
| Words cannot be read, cover a face or sit under app buttons | `title.update` on the saved reel: position, time or text | None |
| A name or label is unkind or about a body | `title.update` with new words. Never a placeholder | One short question to the model |
| The ending repeats the opening or orders a comment | Plan again with other closing words as `ending` | Seconds |
| The format does not carry the idea | Plan again with the other format | Minutes the first time for that format |
| It is too long or too short | Plan again with other `seconds` | Seconds to minutes |
| Needs new footage, a name, a fact, a sound | Nothing. Record it as a tip for the user | None |

One fix per round is easier to judge than three at once: when the next version is better or worse, the record says why.

### Stopping

- Stop after X rounds. Start with a default of 2 and a limit of 3.
- Stop when the new version does not win the comparison against the one before.
- Stop when the review names nothing the app can change.
- Always keep the best so far, never the last one made.
- **Stop** on the page ends the loop and keeps what is saved, as **Cancel** does today.

### The record

The user asked for "reasoning traces". Two different things could be meant:

- **What was decided and why.** Every review, every comparison, every fix and its result. The app has all of it and can save it.
- **What the model thought before it answered.** A local model can return its thinking, and the app can keep it. Claude through the command line does not return it in a form the app can count on.

The first is what tuning needs. A sketch of one record, saved beside the reel:

```json
{
  "version": 1,
  "made": "2026-12-29T14:02:11Z",
  "settings": { "templateId": "auto", "wish": "…", "seconds": 30, "rounds": 2 },
  "models": { "maker": "claude-code/sonnet", "critic": "claude-code/sonnet" },
  "rubric": "reel-review-rubric@3",
  "candidates": [
    { "reel": "<projectId>", "opening": "Which curl face are you?" }
  ],
  "comparisons": [
    { "a": "<projectId>", "b": "<projectId>", "winner": "a", "agreed": true, "why": "…" }
  ],
  "rounds": [
    {
      "reviewed": "<projectId>",
      "review": { "score": 61, "works": "…", "problems": [{ "timeMs": 0, "what": "…", "fix": "…" }] },
      "fix": { "kind": "other-opening", "from": "…", "to": "…" },
      "skipped": [{ "what": "…", "why": "needs new footage" }],
      "result": "<projectId>",
      "kept": "new",
      "seconds": 41
    }
  ],
  "stopped": "the new version did not win"
}
```

On the page, each finished reel gets **How this reel was made**: the rounds in order, in plain words, with the pictures the reviewer saw. The file itself is for tuning: comparing runs, and seeing which fixes help and which never do.

### On the page

One more setting on **Make a reel**, beside **How many versions**: **Improve it**, with Off, 1, 2 or 3 rounds. Off is the default until the loop has shown that it helps. It works with every format, and every other control keeps working. While it runs, the page says which step it is on and what the last review said.

## Open questions

These are the user's to decide, roughly in the order they block the build.

1. **What is "better"?** A stranger who would send it to a friend, the recipe's voice, or the score of today's reviewer? The comparison question has to say one thing.
2. **One reviewer or two?** The same model that made the reel may like its own work. A second model, or the same model told to find faults only, is more adversarial. With one local model there is no second.
3. **Who picks?** The app picks and goes on, or the user picks the version to improve and the loop starts from there. The second is slower and keeps the user in charge of taste.
4. **One fix a round, or all three?** One is clearer in the record. Three is faster.
5. **How many reels may it leave behind?** Three versions and two rounds can leave five edits in the project. Keep all, or keep the winner and the record?
6. **Where does the rubric live?** In the code, in a file beside the recipe, or as a skill the user can edit in Settings?
7. **Which model, and how long may it take?** With Claude a loop of three versions and two rounds is about ten calls. With a local model that is many minutes on a card the app also needs.
8. **Does the record leave the computer?** It holds words about real people and pictures of them. It should stay in the project folder.
9. **Should the chat agent get the loop too?** The recipe already tells the agent to look once and fix once. The loop could replace that step.

## Risks

- **The loop learns to please the reviewer.** After a few rounds a reel can say what the rubric rewards and still be dull. Keep the rounds few, and check now and then with a reviewer that was not in the loop.
- **Noise looks like progress.** Without the swapped comparison, a third round can "win" by chance.
- **Sameness.** Every reel pushed through one rubric ends up alike. The record should show when the loop makes the same fix every time: that fix belongs in the template, not in the loop.
- **Kindness.** New names and words written in a loop are about real people. The rule that nothing is said about a body or looks has to hold for every word the loop writes, and the user reads them before posting.
- **Time and the graphics card.** A loop that takes ten minutes and slows the editor will not be used.

## Measure before building

Two small tests answer the largest unknowns. Both can run from a script, without the app window, on projects that already hold finished reels.

Such projects exist since 29 December 2026: `tests/reelRecipeTrial.test.ts` made twenty reels with Claude Sonnet and Opus from one folder of gym clips, each with a record of every step and a page to review them on. See [trying it on real footage](../reel-templates.md#trying-it-on-real-footage). That run already shows one round of the loop as the chat agent does it: look at fifteen pictures, change words once. In it, the round changed words in every reel, could not change a head cut off by the frame, and once made a reel worse by moving a label over a face. The owner's own review of those twenty is the missing half.

1. **How steady is the reviewer?** Review the same finished reel five times, and compare ten pairs twice with the order swapped. If scores spread by more than five points or pairs flip often, the loop needs the comparison design, or a better reviewer, before anything else.
2. **Does one round help?** Take ten finished reels. Apply one fix by hand from each review. Let a fresh reviewer that has seen neither compare before and after, without being told which is which. If fewer than seven of ten get better, the fixes are the weak part, not the loop.

## A possible order of work

1. The two tests above, written up with their numbers.
2. Save reviews with the reel, and show them again when the reel is opened. Small, and useful without the loop.
3. The comparison of two reels, as a function with tests.
4. The fix list, each fix as a function from a review problem to new settings or an edit, with tests.
5. The loop in `TemplateReelService`, with the record, behind **Improve it**.
6. **How this reel was made** on the page.
7. The same ten reels as in test 2, through the finished loop.

## Not part of this

- Learning from the numbers of published reels. That is item 9 of the improvement list and needs posts first.
- Changing the templates themselves from what the records show. The records should make that possible later.
- Sound. No part of the loop can hear.
