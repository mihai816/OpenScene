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

The limit does not depend on the model following instructions. The main process checks each call before asking for approval and refuses anything outside the focus, so an approval prompt never offers it. Rules that depend on the outcome, such as clip order under Speed, are checked before the new version is saved. A refused call is returned to the model with the allowed operations; the third refusal in one request ends it.

Side effects of a permitted edit still happen: shortening or deleting a clip can remove a transition that no longer has a cut.

## Skills

A skill is a named set of written instructions. In **Settings → AI → Agent Extensions**:

- **Create skill** writes one in the app. **Edit** changes a created or imported skill.
- **Import skill** reads a `SKILL.md` file of up to 64 KB.

Type `/` in chat and choose the skill. The agent reads it before editing. Skills guide the agent only: they cannot widen the focus, skip an approval or add a tool. Built-in skills cannot be edited, and a name can be used once. Skills are stored on this computer, not in a project.

Rules live in `src/shared/agentEditFocus.ts`; skill storage is in `src/main/agentExtensions.ts`.
