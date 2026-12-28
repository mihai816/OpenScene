import type { AgentFocusChoice } from '../../../shared/agentEditFocus';

export type GuideView = 'chat' | 'timeline' | 'canvas';
export const GUIDE_CHAPTERS = ['Get started', 'Ask for an edit', 'Work in order', 'Finish'] as const;

/** Copy is English source text; the overlay translates it. `target` names a `data-guide` attribute. */
export type GuideStep = {
  readonly id: string;
  readonly chapter: (typeof GUIDE_CHAPTERS)[number];
  readonly title: string;
  readonly body: string;
  readonly tip?: string;
  readonly view: GuideView;
  readonly target: string;
  /** Extra content the overlay draws for this step. */
  readonly detail?: 'range' | 'range-request' | 'order';
  readonly example?: GuideExample;
};

export type GuideExample = { readonly focus: AgentFocusChoice; readonly prompt: string };

export const GUIDE_STEPS = [
  {
    id: 'import', chapter: 'Get started', view: 'chat', target: 'import',
    title: 'Add your video',
    body: 'Import a video. The first one goes on the timeline and the rest wait in the media library. Your original files are never changed.'
  },
  {
    id: 'views', chapter: 'Get started', view: 'chat', target: 'views',
    title: 'One project, three views',
    body: 'Chat is for asking, Edit is for exact changes by hand, and Nodes is for combining clips. All three show the same project, so you can switch at any time.'
  },
  {
    id: 'model', chapter: 'Get started', view: 'chat', target: 'model',
    title: 'Choose a model',
    body: 'The model does the editing you ask for in Chat. Connect a provider in Settings, then choose a model here.',
    tip: 'Choose a model that can see images when the edit depends on what is in the picture.'
  },
  {
    id: 'ask', chapter: 'Ask for an edit', view: 'chat', target: 'composer',
    title: 'Ask for one change at a time',
    body: 'Say what to change, where, and how much. Check the result, then ask for the next change.',
    tip: 'Type @ to name a file and / to use a skill.',
    example: { focus: 'cuts', prompt: 'Cut this down to about 30 seconds. Keep the parts that explain the main point, and end on a complete sentence.' }
  },
  {
    id: 'focus', chapter: 'Ask for an edit', view: 'chat', target: 'focus',
    title: 'Limit what the agent may change',
    body: 'Focus keeps the agent to one kind of change, such as Sound or Framing. The app blocks everything else, even if the model tries it.',
    tip: 'Each new chat starts at Auto: the app gives the agent only the tools a request needs, but limits nothing.'
  },
  {
    id: 'mark', chapter: 'Ask for an edit', view: 'timeline', target: 'timeline',
    title: 'Mark the part you want to change',
    body: 'Colour, speed and framing apply to a whole clip. To change only part of one, select it, move the playhead to where the part starts and press S to split. Do the same where it ends, then select the piece in the middle.',
    detail: 'range'
  },
  {
    id: 'range', chapter: 'Ask for an edit', view: 'chat', target: 'composer',
    title: 'Point the agent at that part',
    body: 'Give the start and end times in your message, and say to leave the rest alone.',
    tip: 'Focus is enforced by the app. Times are only an instruction to the model, so check just before and after the part too.',
    detail: 'range-request'
  },
  {
    id: 'approve', chapter: 'Ask for an edit', view: 'chat', target: 'approval',
    title: 'Check before you approve',
    body: 'The agent asks before it changes anything. Open the request details to see which clips it will touch. If it is not what you meant, deny it and say why.',
    tip: 'This menu sets how much the agent does on its own. Choose Plan only to see each edit before it is made.'
  },
  {
    id: 'versions', chapter: 'Ask for an edit', view: 'chat', target: 'versions',
    title: 'Go back instead of patching',
    body: 'Each agent edit is saved as a new version in its own tab, and the earlier ones stay as they were. If a result is wrong, open the last good version and ask again from there.',
    tip: 'Name the version in your message, for example “start again from Edit 1”.'
  },
  {
    id: 'order', chapter: 'Work in order', view: 'chat', target: 'composer',
    title: 'Edit in this order',
    body: 'Later steps depend on earlier ones. Captions and music placed too early have to be redone when the cut changes. Skip any step you do not need.',
    detail: 'order'
  },
  {
    id: 'finetune', chapter: 'Finish', view: 'timeline', target: 'timeline',
    title: 'Fix small things by hand',
    body: 'Drag a clip to move it and drag its edges to trim. For a change you can point at, this is quicker than asking.',
    tip: 'Ctrl/Cmd+Z undoes a change and Ctrl/Cmd+S saves.'
  },
  {
    id: 'stack', chapter: 'Finish', view: 'timeline', target: 'timeline',
    title: 'Stack videos one above the other',
    body: 'Drag each video onto the timeline so it gets its own track, line them up, then press Stack. The top track becomes the top row. Press Unstack to go back.',
    tip: 'To choose what shows in a row, select its clip and use Panel under Video. Mute the tracks you do not want to hear.'
  },
  {
    id: 'nodes', chapter: 'Finish', view: 'canvas', target: 'canvas',
    title: 'Combine clips in Nodes',
    body: 'Use blocks to join clips, mix audio or put one picture over another. The timeline does not change until you apply a block.',
    tip: 'You can skip this view for a simple cut.'
  },
  {
    id: 'export', chapter: 'Finish', view: 'chat', target: 'export',
    title: 'Watch it through, then export',
    body: 'Play the whole edit once with sound. Check the opening, each cut and the last few seconds, then export an MP4.',
    tip: 'Play the exported file too. It is the final result; the preview is only close to it.'
  }
] as const satisfies readonly GuideStep[];

export type GuideStepId = (typeof GUIDE_STEPS)[number]['id'];

export type GuideStage = GuideExample & {
  readonly id: string;
  readonly group: 'Shape and length first' | 'Then finish on the final timing';
  readonly label: string;
  readonly why: string;
};

/** Follows the built-in social-video skill. Each example can be done within the focus it names. */
export const GUIDE_STAGES = [
  { id: 'frame', group: 'Shape and length first', label: 'Frame', focus: 'framing',
    why: 'The output shape decides what fits in every shot.',
    prompt: 'Make this vertical and fill the frame. Keep faces in view.' },
  { id: 'story', group: 'Shape and length first', label: 'Story', focus: 'cuts',
    why: 'Choose what stays before you polish it. Do not spend time on clips you will cut.',
    prompt: 'Keep only the parts that explain the main point. Cut repeats and false starts.' },
  { id: 'pauses', group: 'Shape and length first', label: 'Pauses', focus: 'auto',
    why: 'Cutting silences shortens the edit, so do it before anything is timed to it.',
    prompt: 'Cut the long pauses between phrases.' },
  { id: 'speed', group: 'Shape and length first', label: 'Speed', focus: 'speed',
    why: 'Speed changes how long a clip lasts and moves everything after it.',
    prompt: 'Speed up the slowest clip to 1.5x and close the gap after it.' },
  { id: 'transitions', group: 'Then finish on the final timing', label: 'Transitions', focus: 'transitions',
    why: 'A transition belongs to a cut, so the cuts must be settled.',
    prompt: 'Add a short crossfade only where the place or time changes. Leave the other cuts as they are.' },
  { id: 'colour', group: 'Then finish on the final timing', label: 'Colour', focus: 'colour',
    why: 'Match the clips that ended up next to each other.',
    prompt: 'Give every clip the soft look at half strength.' },
  { id: 'sound', group: 'Then finish on the final timing', label: 'Sound', focus: 'sound',
    why: 'Music has to fit the final length.',
    prompt: 'Lower the music while people speak, and fade it out over the last two seconds.' },
  { id: 'captions', group: 'Then finish on the final timing', label: 'Captions', focus: 'auto',
    why: 'Captions follow the speech, so any later cut would put them out of step.',
    prompt: 'Add captions for the speech, a few words at a time.' }
] as const satisfies readonly GuideStage[];

export function guideStepIndex(id: string | null | undefined): number {
  return Math.max(0, GUIDE_STEPS.findIndex(step => step.id === id));
}
