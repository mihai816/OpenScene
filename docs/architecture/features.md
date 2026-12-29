# Where code lives

OpenScene is an editor with features around it. The editor is the project, the timeline, the canvas, the agent and export. It lives in `src/main`, `src/shared` and `src/renderer`. Everything you could switch off and still have an editor is a feature, and each one has its own folder in `src/features`.

| Folder | What it does |
| --- | --- |
| `reels` | Reels from templates or planned with the agent, their previews and review |
| `shorts` | Picks the best parts of a long recording and makes a short from each |
| `people` | Finds who is in the footage and marks what to leave out |
| `music` | The user's own songs, and songs trending on Instagram |
| `publishing` | YouTube, TikTok and Instagram accounts, and sending exports to them |
| `clip-notes` | Describes new videos in the background |
| `voice` | Narration from the user's voice accounts |
| `ai-video` | Generated shots, reference pictures and titles |

## Inside a feature

- `main/`: work on the desktop side, such as files, FFmpeg, keys and network. `main/index.ts` is the way in. Its `create…` function builds the feature from an `AppContext` and returns `registerIpc()`, `shutdown()` and whatever the rest of the app needs, such as `agentTools()`.
- `shared/`: rules and types used on both sides. No files, no Electron.
- `renderer/`: screens, with the styles only this feature uses.

`src/main/appContext.ts` holds what the editor lends to every feature: the stores, the workspace window, messages to the screens and FFmpeg. `src/main/index.ts` creates the editor's services, then the features, and `src/main/agentStartup.ts` gathers all agent tools.

## Adding a feature

1. Make `src/features/<name>` with a `main/index.ts` like the one in `voice`, the smallest.
2. Create it in `src/main/index.ts` and add it to `features`. Its requests and its shutdown then run by themselves.
3. Add its channels and methods to `src/preload/index.ts`.
4. If the agent uses it, add its tools in `src/main/agentStartup.ts`.
5. Import its screen where it opens.

## What may use what

`tests/moduleBoundaries.test.ts` checks this in every test run:

- Every file is reachable from where the app starts. A file only a test imports is not used.
- A feature does not import another feature, except for the few links listed there with their reasons.
- The editor imports features only in the files that put the app together, also listed there.
- `renderer` does not import `main`, and `shared` imports neither.

When two features need the same thing, move it to `src/shared`, `src/main` or `src/renderer`. Add a link to the list only when one feature really is built on the other.

## Large files

Size alone is not a reason to split a file. Split one when you are already changing it and the part you are changing can stand on its own. Move that part in its own commit, without changing what it does, so the move and the change can be read separately. Do not split files nobody is working on.
