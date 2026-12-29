# Agent focus and skills

How the chat agent is steered: what it is shown for a request, what it may change, working step by step, and instructions for how to change it.

## Permissions

One menu under the message box sets how much the agent does on its own. It is shown for every model, including local CLIs, and stays as chosen until you change it.

| Permission | What happens | Lasts for |
| --- | --- | --- |
| Plan only | The agent shows an edit with **Apply proposal**. Nothing changes until you press it | This chat |
| Ask for approval | Each change, export or transcription waits for you. The default | Every new chat |
| Auto-approve edits | Edits to the open project run without asking. Other work still asks | This chat |
| Full access | Edits, transcription and exports run without asking. Paid and external tools still ask | Every chat, until another permission is chosen |

Choosing Plan only also ends full access. A change made while the agent is working applies from the next message you write. Queued messages and running steps never gain access from it, but a stricter choice holds for them too: under Plan only, the step in progress ends and no other starts.

## Focus

The **Focus** menu sits next to the permission menu under the message box. It starts at **Auto** in each conversation and cannot change while a request is running.

### Auto

Every tool and instruction costs a model some of its attention, and small models lose the most. With Auto, the app first asks the same model one short question: which areas does this request need? It then shows the agent only the instructions and tools of those areas. The menu names what was picked, such as **Auto · Framing**.

Auto is not a limit. Any part of the edit may change, and approvals work as usual. If the first pick was too narrow, the agent opens more areas itself with `openEditingTools`.

- Open-ended requests, questions, requests that name a skill, and requests over more than three areas get the whole manual.
- Work most requests never touch stays closed until it is needed: shorts, planned reels, animated title cards, narration, publishing, Google Flow, the Nodes canvas, and external servers.
- If the first question fails, the agent gets the whole manual and the request goes on.
- Discussing an edit without applying it does not use Auto.

The areas are defined in `src/shared/agentAreas.ts`. A new tool that most requests do not need belongs in one of its jobs, not in every request.

### A focus you set


| Focus | The agent may change |
| --- | --- |
| Clips & order | Clips used, their length and sequence, cutting by ranges, removing pauses, tracks |
| Speed | Playback speed of a clip or part of one, and frozen frames. Later clips move to stay against it, in order and on their track |
| Framing | Output shape, fit and fill, scale, position, rotation, camera moves, rows of a stacked reel |
| Transitions | Transitions, fades, clip entrances and exits, opacity |
| Sound | Volume and noise of any clip; adding, moving, trimming and fading audio clips; track mix and ducking; overall loudness; narration |
| Titles & captions | Text, timing and text style; speech captions; subtitle files |
| Colour | Looks, brightness, contrast, saturation, hue, blur, definition and sharpness |

With a focus set, the model receives a short brief for that aspect and only the tools it needs, instead of the whole editor manual. Exporting stays available. Canvas workflows, shorts, reel planning, external MCP servers and paid video generation need **Everything** or **Auto**.

The limit does not depend on the model following instructions. The main process checks each call before asking for approval and refuses anything outside the focus, so an approval prompt never offers it. Rules that depend on the outcome, such as clip order under Speed, are checked before the new version is saved. A refused call, or an edit the editor rejects, saves nothing and goes back to the model to correct. Each corrected edit needs its own approval, and the fifth rejection in one request ends it. If the model says nothing, or describes the edit it was told to make without making it, it is asked again within the same limit.

A proposal keeps the focus it was made under, even if the focus is changed before it is applied.

## Step by step

**Step by step**, at the top of the Focus menu, is for a first draft or a request with several kinds of change. It is optional: every focus keeps working on its own, and **Auto** and **Everything** still send the whole request at once.

1. The model splits the request into steps, one per focus. This call has no tools and changes nothing.
2. The steps appear in the chat. Edit the wording, change the order, remove or add steps, then choose **Run steps**.
3. Steps run one at a time in the order shown. Each starts from the version the previous step saved, under its own focus limit, and the model sees only that step.
4. When all are saved, **Open the finished draft** opens the last version. Every version in between is kept, and the version you started from is unchanged.

A step that saves nothing pauses the plan, as does **Stop request**. The steps already saved stay. Change the wording and choose **Run the remaining steps**, remove the step, or use **Run again from here** on any step. Later steps then run again too, because they build on it. To take over by hand, open the version and pick a focus.

Running the steps counts as approval for their timeline edits, as with **Auto-approve edits**. Paid, external and other tools that normally ask still ask, and the plan waits. The suggested order is clips, speed, framing, colour, transitions, titles, sound. Change it when sound should lead, for example to cut to a beat. Stacked reels, shorts, Canvas workflows and external tools need **Everything**. An unfinished plan is not kept when the app closes; its saved versions are.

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

## The fixed agent test

`tests/eval/agentEditCases.ts` holds 27 plain requests on one small project, each with a check of the saved result. Use it before and after adding a tool, an operation or a sentence of instructions, and keep the change only if the score holds.

```sh
OPENSCENE_EVAL_MODEL=qwen3.5:9b npm run eval:agent
```

`OPENSCENE_EVAL_MODEL=claude-code/haiku` or `codex` uses that CLI instead, with its own login and usage limits; `OPENSCENE_EVAL_PARALLEL=3` then runs three requests at once.

It needs FFmpeg and the model, and uses the agent loop, tools and saved projects of the app without its window. Edits are approved; everything else, such as exports or paid calls, is denied. `OPENSCENE_EVAL_FOCUS` is `auto` (default), `everything` or `matching`, `OPENSCENE_EVAL_ONLY` takes case ids, `OPENSCENE_EVAL_ROUNDS` repeats, and `OPENSCENE_EVAL_OUT` appends one JSON line per request. Models vary between runs, so repeat before trusting a difference of one or two. The test says whether edits are correct, not whether a video is good.

The ordinary test run needs no model. It checks that every case accepts a correct answer and rejects an unchanged project.

### Results on 2026-12-26

These used the first 24 requests; two about fonts and one about shapes came later.

Requests with the right saved result. These were scripted conversations with real models and tools, not the app window.

| Model | Everything | Auto |
| --- | --- | --- |
| Qwen3.5 9B, revision `0962191`, one round | 12 of 24 | 22 of 24 |
| Qwen3.5 9B, revision `0590ddc` | 12 of 24, then 7 of 10 | 20 and 21 of 24 |
| Claude Haiku, `0590ddc`, one round | 18 of 24 | 23 of 24 |
| Claude Code default model (Opus 5.6), `0590ddc`, one round | 24 of 24 | 23 of 24 |

- Average time per request fell from 32 to 24 seconds with Haiku and from 34 to 19 with the default model.
- All six Haiku misses with Everything were tool requests wrapped in extra text, which the app took for a final answer. The app now reads those.
- Scored again at `deb69d7` with two font requests added, Haiku with Auto got 25 of 26, and 23 of the first 24. The miss was a tool request in broken JSON, which ended the turn. A CLI model is now told what was wrong and asked again, up to four times; it has not been scored since.
- The one miss of the default model with Auto, a fade-out, was not inspected: the test did not record edits then. It does now.
- One Qwen miss with Auto had set the music to -60 dB instead of muting it. The check refused that and has since been loosened.
- Qwen with Auto got the Korean request to move a clip wrong in both later rounds, after picking Framing for it.
- The last Qwen round with Everything stopped after ten requests because the graphics driver failed.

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

### Step by step against one request

On 2026-12-26, Qwen3.5 9B received five requests with three to five kinds of change each, three times each way: as one request with **Everything**, and as a plan run without any correction by a user. The project had three mixed-size clips and a music track. Two sets of requests were used. The second set was new: it was written after changes made because of the first, and run once those were in.

| | One request | Step by step |
| --- | --- | --- |
| First set: changes made | 19 of 51 | 41 of 51 |
| First set: whole request right | 5 of 15 | 6 of 15 |
| New set: changes made | 8 of 51 | 30 of 51 |
| New set: whole request right | 0 of 15 | 7 of 15 |
| New set: changes nobody asked for | 1 | 0 |
| New set: average time | 36 s | 49 s |

The first set ran each step to the end whatever happened; the second stopped at a failed step, as the app does. The most common failures in the new set were slowing a clip down and asking for a go-ahead the user had already given. Both were changed afterwards, so these figures are from before those fixes. Running the new set again with the fixes, twice and step by step only, made 28 of 34 changes and got 7 of 10 whole requests right. Those requests were no longer new, so this shows the fixes work and not how well other requests will go. A plan can still misread the request: in every later run of one request it tied "make it vertical" to the clip named just before it. Read the steps before running them.

On the same day, at revision `770d357`, the new set was run once each way through the Claude Code CLI with its default model. This used the agent loop from a script, not the app window.

| | One request | Step by step |
| --- | --- | --- |
| Changes made | 14 of 17 | 17 of 17 |
| Whole request right | 2 of 5 | 5 of 5 |
| Changes nobody asked for | 3 | 0 |
| Average time | 79 s | 61 s |

The gap is smaller than the table suggests. In all three requests marked wrong, one request made every change that was asked for, and the misses are up to 0.3 seconds trimmed from clips that the script expects whole. Two of those trims gave a dissolve moving footage to blend; without spare footage the app holds a still frame. The extra changes were shortening the music to match in two requests, and in one setting a landscape output and enlarging a clip to fill it. With one run of each request, this shows that a strong model can do either, and that steps keep it closer to what was asked.

## Skills

A skill is a named set of written instructions. In **Settings → AI → Agent Extensions**:

- **Create skill** writes one in the app. **Edit** changes a created or imported skill.
- **Import skill** reads a `SKILL.md` file of up to 64 KB.

Type `/` in chat and choose the skill. The agent reads it before editing. One built-in skill, **Reel Recipe**, also has a button in an empty chat: see [the reel recipe](reel-templates.md#the-reel-recipe). Skills guide the agent only: they cannot widen the focus, skip an approval or add a tool. Built-in skills cannot be edited, and a name can be used once. Skills are stored on this computer, not in a project.

Focus rules live in `src/shared/agentEditFocus.ts`, step rules in `src/shared/agentTaskPlan.ts` and the planner in `src/main/agentTaskPlanner.ts`; skill storage is in `src/main/agentExtensions.ts`.
