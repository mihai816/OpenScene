# Agent focus and skills

Two ways to steer the chat agent: limit what it may change, and tell it how to change it.

## Focus

The **Focus** menu sits next to the approval setting under the message box. It starts at **Everything** in each conversation and cannot change while a request is running.

| Focus | The agent may change |
| --- | --- |
| Clips & order | Clips used, their length and sequence, cutting by ranges, tracks |
| Speed | Playback speed. Clips may move to close a gap or make room, but stay in order and on their track |
| Framing | Output shape, fit and fill, scale, position, rotation, camera moves |
| Transitions | Transitions, fades, clip entrances and exits, opacity |
| Sound | Volume of any clip; adding, moving, trimming and fading audio clips; track mix; narration |
| Titles & captions | Text, timing and text style; subtitle files |
| Colour | Looks, brightness, contrast, saturation, hue and blur |

With a focus set, the model receives a short brief for that aspect and only the tools it needs, instead of the whole editor manual. Exporting stays available. Canvas workflows, shorts, external MCP servers and paid video generation need **Everything**.

The limit does not depend on the model following instructions. The main process checks each call before asking for approval and refuses anything outside the focus, so an approval prompt never offers it. Rules that depend on the outcome, such as clip order under Speed, are checked before the new version is saved. A refused call, or an edit the editor rejects, saves nothing and goes back to the model to correct. Each corrected edit needs its own approval, and the third rejection in one request ends it. An empty reply is asked for once more. With **Everything**, the first failed edit still ends the request.

Side effects of a permitted edit still happen: shortening or deleting a clip can remove a transition that no longer has a cut.

### Checked with a small local model

On 2026-12-26, Qwen3.5 9B in Ollama received three plain requests, three times each, on a project of three mixed-size test clips. Every proposed edit was approved, and the saved timeline was checked. These were scripted conversations with the real model and tools, not the app window.

| Request | Everything | Matching focus |
| --- | --- | --- |
| Make this a vertical video where every clip fills the frame | 0 of 3 | 3 of 3 |
| Put the last clip first and remove one clip | 0 of 3 | 1 of 3 |
| Make every clip black and white | 1 of 3 | 3 of 3 |

Without a focus the model mostly guessed field names. Both focused failures described the edit without making it. The largest prompt was about 3,600 to 4,500 tokens with a focus and 8,200 to 12,300 without. This is a small sample; other requests and models will differ.

## Skills

A skill is a named set of written instructions. In **Settings → AI → Agent Extensions**:

- **Create skill** writes one in the app. **Edit** changes a created or imported skill.
- **Import skill** reads a `SKILL.md` file of up to 64 KB.

Type `/` in chat and choose the skill. The agent reads it before editing. Skills guide the agent only: they cannot widen the focus, skip an approval or add a tool. Built-in skills cannot be edited, and a name can be used once. Skills are stored on this computer, not in a project.

Rules live in `src/shared/agentEditFocus.ts`; skill storage is in `src/main/agentExtensions.ts`.
