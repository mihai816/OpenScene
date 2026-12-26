# Agent focus and skills

Three ways to steer the chat agent: limit what it may change, have it work step by step, and tell it how to change things.

## Focus

The **Focus** menu sits next to the approval setting under the message box. It starts at **Everything** in each conversation and cannot change while a request is running.

| Focus | The agent may change |
| --- | --- |
| Clips & order | Clips used, their length and sequence, cutting by ranges, removing pauses, tracks |
| Speed | Playback speed. Clips may move to close a gap or make room, but stay in order and on their track |
| Framing | Output shape, fit and fill, scale, position, rotation, camera moves, rows of a stacked reel |
| Transitions | Transitions, fades, clip entrances and exits, opacity |
| Sound | Volume and noise of any clip; adding, moving, trimming and fading audio clips; track mix and ducking; overall loudness; narration |
| Titles & captions | Text, timing and text style; speech captions; subtitle files |
| Colour | Looks, brightness, contrast, saturation, hue and blur |

With a focus set, the model receives a short brief for that aspect and only the tools it needs, instead of the whole editor manual. Exporting stays available. Canvas workflows, shorts, reel planning, external MCP servers and paid video generation need **Everything**.

The limit does not depend on the model following instructions. The main process checks each call before asking for approval and refuses anything outside the focus, so an approval prompt never offers it. Rules that depend on the outcome, such as clip order under Speed, are checked before the new version is saved. A refused call, or an edit the editor rejects, saves nothing and goes back to the model to correct. Each corrected edit needs its own approval, and the fifth rejection in one request ends it. If the model says nothing, or describes the edit it was told to make without making it, it is asked again within the same limit.

A proposal keeps the focus it was made under, even if the focus is changed before it is applied.

## Step by step

**Step by step**, at the top of the Focus menu, is for a first draft or a request with several kinds of change. It is optional: every focus keeps working on its own, and **Everything** still sends the whole request at once.

1. The model splits the request into steps, one per focus. This call has no tools and changes nothing.
2. The steps appear in the chat. Edit the wording, change the order, remove or add steps, then choose **Run steps**.
3. Steps run one at a time in the order shown. Each starts from the version the previous step saved, under its own focus limit, and the model sees only that step.
4. When all are saved, **Open the finished draft** opens the last version. Every version in between is kept, and the version you started from is unchanged.

A step that saves nothing pauses the plan, as does **Stop request**. The steps already saved stay. Change the wording and choose **Run the remaining steps**, remove the step, or use **Run again from here** on any step. Later steps then run again too, because they build on it. To take over by hand, open the version and pick a focus.

Running the steps counts as approval for their timeline edits, as with Auto-edit. Paid, external and other tools that normally ask still ask, and the plan waits. The suggested order is clips, speed, framing, colour, transitions, titles, sound. Change it when sound should lead, for example to cut to a beat. Stacked reels, shorts, Canvas workflows and external tools need **Everything**. An unfinished plan is not kept when the app closes; its saved versions are.

## Changing the order of clips

`clip.reorder` takes the clips of one track in their new order and places them back to back from where the track started before the edit, so deleting the opening clip leaves no black:

```json
[
  { "action": "clip.delete", "clipId": "small" },
  { "action": "clip.reorder", "clipIds": ["tall", "wide"] }
]
```

Every clip on the track must be listed once; a missing or repeated one is refused with the ids to use. Effects, speed and keyframes stay with their clip. Gaps on that track close. Other tracks, titles and captions keep their times, so check captions after reordering clips with speech. A transition is removed when its two clips no longer meet.

## Side effects

Side effects of a permitted edit still happen: shortening or deleting a clip can remove a transition that no longer has a cut.

## Checked with local models

On 2026-12-26, Qwen3.5 9B in Ollama received three plain requests, three times each, on a project of three mixed-size test clips. Every proposed edit was approved, and the saved timeline was checked. These were scripted conversations with the real model and tools, not the app window.

| Request | Everything | Matching focus |
| --- | --- | --- |
| Make this a vertical video where every clip fills the frame | 0 of 3 | 3 of 3 |
| Put the last clip first and remove one clip | 0 of 3 | 1 of 3 |
| Make every clip black and white | 1 of 3 | 3 of 3 |

Without a focus the model mostly guessed field names. Both focused failures described the edit without making it. The largest prompt was about 3,600 to 4,500 tokens with a focus and 8,200 to 12,300 without. This is a small sample; other requests and models will differ.

Those runs came before `clip.reorder`. With it, on the same project and the **Clips & order** focus:

| Reordering requests | Qwen3.5 9B | Qwen3.8 27B |
| --- | --- | --- |
| Three phrasings close to the examples in the brief | 8 of 9 | 3 of 3 |
| Three other phrasings | 7 of 9 | 3 of 3 |

One further 27B run is not counted: the graphics driver failed while another program was using the card. The 27B model did not fit in 16 GB of video memory and took about 1 to 3 minutes a request, some of it while sharing the card, against 5 to 25 seconds for the 9B.

## Skills

A skill is a named set of written instructions. In **Settings → AI → Agent Extensions**:

- **Create skill** writes one in the app. **Edit** changes a created or imported skill.
- **Import skill** reads a `SKILL.md` file of up to 64 KB.

Type `/` in chat and choose the skill. The agent reads it before editing. Skills guide the agent only: they cannot widen the focus, skip an approval or add a tool. Built-in skills cannot be edited, and a name can be used once. Skills are stored on this computer, not in a project.

Focus rules live in `src/shared/agentEditFocus.ts`, step rules in `src/shared/agentTaskPlan.ts` and the planner in `src/main/agentTaskPlanner.ts`; skill storage is in `src/main/agentExtensions.ts`.
