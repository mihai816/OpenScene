# Publishing from the agent

The in-app agent can upload a finished export and read how a published video is doing. It uses the accounts connected under Publishing Accounts. These tools are not offered to outside MCP clients, which have no approval card.

| Tool | Approval | What it does |
| --- | --- | --- |
| `listPublishingAccounts` | No | Lists connected accounts from local settings. |
| `publishExportedVideo` | Every time, also under full access | Uploads one completed export. |
| `findInstagramSounds` | Every time | Lists trending Instagram songs or searches them. See [trending songs](instagram-songs.md). |
| `getPublishedVideoStats` | Every time | Reads the numbers of one of the account's own videos. |

What happens on each platform:

- **YouTube**: uploaded with the chosen privacy. Statistics are views, likes and comments. Retention needs the YouTube Analytics permission, which the connection does not ask for.
- **Instagram**: published at once as a public reel. Views, reach, saves, shares and average watch time need `instagram_manage_insights` on the connected token; without it only likes and comments are returned.
- **TikTok**: sent as a draft to the inbox, to be captioned and posted in the app. Its statistics are not available here.

The numbers are sent to the selected chat model. Nothing is stored, so the agent knows only the videos named in the conversation.

The code is in `src/features/publishing/main/publishAgentTools.ts`, `src/features/publishing/main/publishStats.ts` and `src/features/publishing/main/publishingService.ts`.
