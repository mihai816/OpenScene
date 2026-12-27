# Desktop UX plan

Source: a walkthrough of the running 0.12.0 desktop build (`542040c`) on Windows, with an empty profile and sample media, from first launch through import, editing and the export dialog. No model was connected, so chat replies and generated-shorts review were not exercised. macOS and Linux were not run.

Goal: everyday controls are visible, the app speaks the user's language, and the sidebar answers one question ("which project?") instead of three.

## Phase 1: Quick fixes

One branch, no layout redesign.

| # | Change | Done when |
|---|---|---|
| 1.1 | Default to English | The app starts in English on every system; a language chosen in Settings always wins |
| 1.2 | Translate leftover Korean on the main screens | Transport, source preview, model prompt, chat sessions, nodes and project dialogs follow the display language |
| 1.3 | Show Undo and Redo in the title bar | Both work from Chat, Edit and Nodes |
| 1.4 | Show Save, and whether work is saved | The button reads Save when there are changes and Saved when there are none |
| 1.5 | Label Export | The button has visible text |
| 1.6 | Keep errors out of the navigation | The message stays inside the workspace, can be dismissed, omits internal codes and names the rejected file |
| 1.7 | Use the shared dropdown for project menus | The list does not move; Escape and an outside click close the menu |
| 1.8 | Fix the `?` shown as the selected-tool mark | A tick is shown |

## Phase 2: Core journeys

| # | Change | Done when |
|---|---|---|
| 2.1 | Show Properties when a timeline clip is selected | Trim, speed, fades and colour are one click from the timeline at 1220 px |
| 2.2 | Give the empty workspace one clear action | "Import video" is the main action in Chat, Edit, Shorts and Generate |
| 2.3 | Create a project without a folder prompt | Import asks only for the media; the storage folder can be chosen in New project |
| 2.4 | Say when an import was placed on the timeline | A dismissible confirmation offers Undo |
| 2.5 | Fit the player controls at the minimum window size | At 980 × 680 the transport row is not cut off by the timeline |
| 2.6 | Translate leftover English in Korean mode, and the shorts review screens in English mode | Both languages are complete on every reachable screen |
| 2.7 | Closing the last edit tab keeps the project open | Closing a project is a separate, named action |

2.3 decided on 2026-12-26: import saves new projects in the app's own storage; New project still offers a custom folder. Done on 2026-12-27.

## Phase 3: Navigation structure

| # | Change | Done when |
|---|---|---|
| 3.1 | Move Chat, Timeline and Nodes to tabs above the workspace | View switching is no longer in the sidebar |
| 3.2 | Keep only projects and their edits in the sidebar | One row is selected at a time and rows do not shift |
| 3.3 | Move Shorts and Generate into a Create menu | Tools are separate from views |
| 3.4 | Rename "Edit" (view), "Edit 1" (version) and "Video editing" (section) | Each term has one meaning in both languages |
| 3.5 | Make File → Projects show projects | Opening a folder is its own command |

Review a mock-up before building this phase. It replaces the layout described in [the menu guide](../editor-menu-layout.md), which must change with it.

## Verification for each phase

- `npm run typecheck`, `npm test` and `npm run build`.
- Repeat the walkthrough in the running app in Korean and English, at 980, 1220 and 1920 px wide.
- Report macOS and Linux as unverified until they are run.
