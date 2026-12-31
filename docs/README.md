# OpenScene documentation

OpenScene is a natural-language video editor. Describe what you want, review the result, and refine it with timeline and node-based editing.

The editing flow is natural-language requests → precise Timeline refinement → Canvas workflows and quick-start recipes over supplied media. A core desktop workflow turns local video files into multiple reviewable, editable shorts and batch exports; see [current scope](local-shorts-backend.md) and [verification limits](shorts-media-validation.md). Existing node graphs and quick starts are implemented; broader reusable recipes, CUA and Jev integration remain roadmap work. These guides distinguish current capabilities from planned work.

## Using the editor

- [Product and setup](../README.md): editing flow, installation and commands.
- [Canvas workflows](canvas-workflows.md): quick starts, 12 blocks, original inputs and arrangement.
- [Menus and layout](editor-menu-layout.md): desktop controls.
- [Precise clip manipulation](timeline-snapping.md): snapping, trims and manual checks.
- [Framing mixed sources](clip-framing.md): output shape, Fit frame and Fill frame.
- [In-app guide](in-app-guide.md): the overlay that teaches the editor, and the advice it gives.
- [Agent focus and skills](agent-focus-and-skills.md): how the app picks the agent's tools, limiting it to one aspect, working step by step, the fixed agent test, and writing skills.
- [Keyframes and crossfades](animation-export.md): animated clip properties and dissolves in the exported file.
- [Where exports are saved](export-folder.md): the project folder, or one folder for all projects.
- [The list of edits](edit-list.md): pictures, stars, export marks and cleaning up old edits.
- [Clips from footage without speech](visual-cue-clips.md): gym, sport and other action, picked by a description of what to look for.
- [Remove people](remove-people.md): leave people you choose out of a project, or keep only some of them, without cutting the files.
- [Reel guide](reel-guide.md): what to film and what to set for each kind of clips, to get a good reel on the first try.
- [Reel templates](reel-templates.md): finished upright reels from imported clips, with or without a model, the Feel-good reel format, how a wide video sits in the upright frame, the reel recipe for uplifting reels made the same way every time, and a script that tries it on real footage.
- [Directed reels](planning/2026-12-31-directed-reels.md): how Claude directs a reel without a template, the nine ways to tell it, and what is not built.
- [Remove flicker](remove-flicker.md): even out lamps that flicker or change colour.
- [Muscle looks](muscle-looks.md): filters and sliders that bring out muscle definition.
- [Added fonts](added-fonts.md): using a font file in titles and captions.
- [Word-timed captions](word-captions.md): spoken captions with a highlighted word.
- [Publishing from the agent](agent-publishing.md): uploads with approval, and reading a video's numbers.
- [Reading footage and measuring an edit](edit-perception.md): whole transcripts, source maps, pacing, text and sound measurements.
- [Where the agent's cuts land](cut-placement.md): cuts on pauses, scene changes and beats, and what the agent sees and hears.
- [Clip notes](clip-notes.md): background descriptions of new videos, their model, and correcting them.
- [Trending songs and sound left out of an export](instagram-songs.md): Instagram's song list, daily tracking, and exporting without a track.
- [Sound](audio-polish.md): ducking, noise reduction, loudness, pause cutting and beats.
- [Hiding tracks and text](hide-tracks.md): see the video without a track or its text, in the preview and in exports.
- [Matching the pictures to the song](planning/2026-12-29-song-and-picture-match.md): the task, what was measured on five songs, a first design and three tests to run first. Not built; open questions first.
- [Improve loop for reels](planning/2026-12-29-reel-improve-loop.md): a first design for make, compare, review and fix in rounds, with a record to read. Not built; open questions first.
- [Creative engine improvements](planning/2026-12-27-creative-engine-improvements.md): what a night of reviewed reels showed, what changed and what to build next.
- [Social creative controls plan](planning/2026-12-26-social-creative-controls.md): phases, decisions and what comes next.
- [Desktop UX plan](planning/2026-12-26-desktop-ux-plan.md): phased navigation and usability work.
- [Caption delivery](planning/2026-09-07-subtitle-delivery.md): burn-in and sidecar rules.

- [Desktop-first scope](desktop-focus.md): mobile suspension and restoration boundary.

## Developing

- [Editor design](../DESIGN.md): interaction and processing semantics.
- [Where code lives](architecture/features.md): the editor, the feature folders and the check that keeps them apart.
- [Shared project architecture](architecture/editor-project.md): timeline, graph and platform ownership.
- [Agent capabilities and boundaries](hybrid-ai-editor-direction.md): discovery, atomic edits and multimodal evidence.
- [OpenScene-owned editor surface](adr/0002-openscene-owned-editor-surface.md) and [OpenCut retirement note](opencut-integration.md): workbench ownership and superseded [ADR 0001](adr/0001-opencut-presentation-boundary.md).
- [FFmpeg integration](ffmpeg-skill-integration.md): coding-agent skill versus in-app tools.
- [Legacy metadata](architecture/ai-project-domain.md): compatibility with earlier projects.
- [Stable builds](stable-builds.md): a personal installer beside the development app, and where each keeps its data.
- [Contributing](../CONTRIBUTING.md) and [agent guide](../AGENTS.md): development requirements.

## Verification and delivery

- [Canvas-to-export verification](canvas-export-verification.md): recorded execution and acceptance checks.
- [Linux media-analysis environment](media-analysis-environment.md): media tools, full-suite checks and Windows integration.
- [Menu and bridge analysis](rea-editor-evidence.md): optional analysis of OpenScene's own build.

Test records describe their named revision and environment. Device tests, model conversations and static analysis have separate verification scopes.
