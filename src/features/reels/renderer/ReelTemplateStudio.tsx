import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactElement } from 'react';
import { LOCAL_CHAT_MODEL_IDS } from '../../../shared/agentChat';
import { beatWav } from '../shared/beatSynth';
import { CLIP_SOUNDS, needsModel, REEL_SOUNDS, REEL_STYLES, REEL_TEMPLATES, type ClipSound, type ReelSoundId, type ReelStyle, type ReelTemplate, type ReelTemplateId } from '../shared/reelTemplates';
import { REEL_APPROACHES, type ReelApproachId } from '../shared/reelApproaches';
import { isReelDraft, REEL_DIRECTED, REEL_DRAFT, REEL_DRAFT_CLIPS, SHORTEST_SONG_MS, REEL_SECONDS, REEL_TEMPLATE_CLIPS, REEL_TEXT_LIMIT, REEL_VERSIONS, REEL_WISH_LIMIT, REEL_WEIGHT_LIMIT, type ReelResult, type ReelShape, type ReelTemplateJob, type ReelTemplateStage, type ReelTemplateStartInput } from '../shared/reelTemplateTypes';
import { FEEL_GOOD, REEL_FEEL_GOOD } from '../shared/reelVoice';
import type { MediaAsset } from '../../../shared/timelineTypes';
import { REEL_FRAMINGS, type ReelFraming } from '../shared/reelFraming';
import { VISUAL_EFFECT_PRESETS } from '../../../shared/visualEffectPresets';
import { Button, Input, Textarea } from '../../../renderer/components/ui';
import { useAgentChat } from '../../../renderer/src/AgentChatContext';
import { ClaudeFootageConsent } from '../../../renderer/src/ClaudeFootageConsent';
import { formatDuration } from '../../../renderer/src/format';
import { useI18n } from '../../../renderer/src/i18n';
import { takeSongOver, useInstagramSong } from '../../music/renderer/instagramSongPreference';
import { StudioModel, StudioMusic } from '../../../renderer/src/StudioChoices';
import { useLlmModel } from '../../../renderer/src/LlmProviderContext';
import { REEL_GUIDE, type ReelGuide } from '../shared/reelGuide';
import { useReelChoice } from './reelChoices';
import { ReelGuidePanel } from './ReelGuidePanel';
import { ReelMusic } from './ReelMusic';
import { ReelTokens } from './ReelTokens';
import { ReelReviewCard } from './ReelReviewCard';
import { VideoResultActions, type OpenVideoResult } from '../../../renderer/src/VideoResultActions';
import { ClipStill, useClipUrlWhenNear } from '../../../renderer/src/editor/clipPicture';
import type { TimelineEditorController } from '../../../renderer/src/editor/useTimelineEditor';
import './reelTemplateStudio.css';

const STAGES: Record<ReelTemplateStage, string> = { 'analyzing-footage': 'Watching the clips…', planning: 'Planning the cuts…', 'copying-media': 'Building the reel…' };
/** 0 is as short as the format allows. The choice is kept, because people mostly make videos of about the same length. */
const LENGTH_KEY = 'openscene-reel-seconds', USUAL_SECONDS = 30;
/** A directed reel is as long as the clips are good for, unless somebody says how long. */
const DIRECTED_LENGTH_KEY = 'openscene-reel-directed-seconds';
const savedLength = (key: string, usual: number): number => {
  try { const kept = localStorage.getItem(key), value = Number(kept); return kept !== null && (value === 0 || REEL_SECONDS.choices.some(item => item === value)) ? value : usual; } catch { return usual; }
};
/** The last reel of each project outlives this page, so leaving and coming back finds it, and the versions to choose from. */
const latestJobs = new Map<string, string>();
const deletedVersions = new Set<string>();
const NONE: ReadonlySet<string> = new Set();
/** The format is a choice like any other: a template, or whatever fits what was asked for. */
type Format = ReelTemplateId | typeof REEL_DIRECTED | typeof REEL_DRAFT | typeof REEL_FEEL_GOOD;
/** Reels that are made for the Instagram song of their project, and so take it over. */
const songJobs = new Set<string>();
/** What each reel was made from, to make the same one with other opening words. */
const madeFrom = new Map<string, ReelTemplateStartInput>();

/** One press instead of thinking about how to say it. */
const WISHES: readonly { readonly name: string; readonly wish: string }[] = [
  { name: 'The best moments', wish: 'An engaging reel with the best moments of these clips' },
  { name: 'Full of energy', wish: 'Energetic and fast, with the strongest action on the beat' },
  { name: 'Funny', wish: 'Funny and playful, with the laughs and the silly moments' },
  { name: 'Calm and beautiful', wish: 'Calm and warm: light, faces and small moments' },
  { name: 'What people say', wish: 'Let people be heard: the funny and warm things they say to each other' }
];

/** Each template drawn as its own rhythm: the shots along the bottom, the picture above. */
const PICTURES: Record<Format, { readonly beats: readonly number[]; readonly big: string; readonly grid?: true }> = {
  [REEL_DIRECTED]: { beats: [4, 3, 2, 4, 2, 1, 2, 7, 3, 5], big: '✦' },
  [REEL_DRAFT]: { beats: [3, 1, 2, 1, 1, 4], big: '“…”' },
  [REEL_FEEL_GOOD]: { beats: [3, 2, 2, 2, 5], big: '☺ ♥' },
  'who-did-it-best': { beats: [1, 1, 1, 1, 3, 3, 3, 7], big: '1 2 3', grid: true },
  'rep-relay': { beats: [4, 4, 2, 2, 2, 1, 1, 1, 1, 4], big: '∞' },
  'which-one-are-you': { beats: [1, 1, 1, 3, 3, 3, 4, 4], big: '☺ ?', grid: true },
  'first-rep-last-rep': { beats: [4, 2, 2, 2, 2, 2, 2, 4, 4], big: '☺ → 😖' },
  'count-the-reps': { beats: [3, 2, 2, 1, 1, 1, 6], big: '12' },
  'wait-for-it': { beats: [6, 5, 1, 4], big: '…!' },
  'pick-one': { beats: [1, 1, 1, 3, 3, 3, 6], big: '1 ? 3', grid: true },
  'day-in-seconds': { beats: [2, 2, 1, 1, 2, 1, 1, 2, 2, 2], big: '24h' },
  'clean-cut': { beats: [3, 3, 3, 3, 3, 6], big: '▬' }
};

function TemplatePicture({ id }: { readonly id: Format }): ReactElement {
  const { beats, big, grid } = PICTURES[id], total = beats.reduce((sum, beat) => sum + beat, 0);
  return <span className="reel-template__picture" aria-hidden="true">
    {grid ? <span className="reel-template__grid">{[1, 2, 3, 4].map(number => <i key={number}>{number}</i>)}</span> : <b>{big}</b>}
    <span className="reel-template__beats">{beats.map((beat, index) => <i key={index} style={{ inlineSize: `${beat / total * 100}%`, animationDelay: `${index * 0.12}s` }} />)}</span>
  </span>;
}

/** Cameras and other tools give a whole folder nearly the same names. Only the part that differs helps. */
function shortNames(names: readonly string[]): readonly string[] {
  const plain = names.map(name => name.replace(/\.[^.]+$/u, ''));
  if (plain.length < 2) return plain;
  let same = 0;
  while (plain.every(name => name.length > same + 1 && name.at(-1 - same) === plain[0]!.at(-1 - same))) same += 1;
  // Cut only at a separator, so a name never loses half a word or number.
  while (same > 0 && !/[_\-. ]/u.test(plain[0]!.at(-same)!)) same -= 1;
  return plain.map(name => name.slice(0, name.length - same));
}

function ClipCard({ asset, label, projectId, order, disabled, onToggle }: { readonly asset: MediaAsset; readonly label: string; readonly projectId: string; readonly order: number; readonly disabled: boolean; readonly onToggle: () => void }): ReactElement {
  const { t } = useI18n();
  const card = useRef<HTMLButtonElement>(null), [playing, setPlaying] = useState(false);
  const url = useClipUrlWhenNear(card, projectId, asset.id);
  const middle = (asset.metadata?.durationMs ?? 2_000) / 2_000, chosen = order > 0;
  const play = (): void => setPlaying(true), rest = (): void => setPlaying(false);
  return <button ref={card} type="button" className="reel-clip" aria-pressed={chosen} disabled={disabled} title={asset.displayName}
    aria-label={t(chosen ? 'Leave out {name}' : 'Use {name}', { name: asset.displayName })}
    onClick={onToggle} onPointerEnter={play} onPointerLeave={rest} onFocus={play} onBlur={rest}>
    <span className="reel-clip__picture">{url && <ClipStill assetId={asset.id} url={url} atMs={middle * 1_000} />}{url && playing && <video src={`${url}#t=${middle}`} autoPlay muted loop playsInline tabIndex={-1} />}</span>
    <span className="reel-clip__mark" aria-hidden="true">{chosen ? '✓' : ''}</span>
    <span className="reel-clip__name"><bdi>{label}</bdi></span>
    {asset.metadata && <span className="reel-clip__length">{formatDuration(asset.metadata.durationMs)}</span>}
  </button>;
}

/** One finished version, to watch it beside the others. */
function VersionCard({ result, number, chosen, disabled, onChoose }: { readonly result: ReelResult; readonly number: number; readonly chosen: boolean; readonly disabled: boolean; readonly onChoose: () => void }): ReactElement {
  const { t } = useI18n();
  const [url, setUrl] = useState(''), [problem, setProblem] = useState('');
  useEffect(() => {
    let active = true;
    void window.videoTool.reelPreview(result.projectId).then(response => { if (active) { if (response.ok) setUrl(response.value.url); else setProblem(response.error.message); } })
      .catch(() => { if (active) setProblem('The preview could not be drawn. Open this version in the editor to see it.'); });
    return () => { active = false; };
  }, [result.projectId]);
  const name = t('Version {number}', { number });
  return <li className="reel-version" data-chosen={chosen || undefined}>
    {url ? <video src={url} controls loop playsInline preload="auto" aria-label={name}
      onPlay={event => { for (const other of event.currentTarget.closest('ol')?.querySelectorAll('video') ?? []) if (other !== event.currentTarget) other.pause(); }} />
      : <span className="reel-version__waiting" role={problem ? 'alert' : 'status'}>{t(problem || 'Drawing the preview…')}</span>}
    <strong>{name} · {formatDuration(result.durationMs)}</strong>
    <span>{result.name}</span>
    {result.opening && <span>“{result.opening}”</span>}
    <Button size="sm" variant={chosen ? 'primary' : 'default'} aria-pressed={chosen} disabled={disabled} title={t('Shows what you can do with this version.')} onClick={onChoose}>{t(chosen ? 'Chosen' : 'Choose this one')}</Button>
  </li>;
}

/** A few seconds of the chosen beat, through its drop. */
function useSoundPreview(): { readonly playing: string; readonly toggle: (id: ReelSoundId) => void; readonly stop: () => void } {
  const [playing, setPlaying] = useState(''), context = useRef<AudioContext | null>(null);
  const stop = (): void => { void context.current?.close().catch(() => {}); context.current = null; setPlaying(''); };
  useEffect(() => () => { void context.current?.close().catch(() => {}); }, []);
  return { playing, stop, toggle: id => {
    const again = playing === id;
    stop();
    if (again) return;
    const bpm = REEL_SOUNDS.find(sound => sound.id === id)!.bpm, beat = 60_000 / bpm;
    const player = new AudioContext(), wav = beatWav({ sound: id, bpm, durationMs: beat * 20, dropMs: beat * 4 });
    context.current = player;
    setPlaying(id);
    void player.decodeAudioData(wav.slice().buffer as ArrayBuffer).then(buffer => {
      if (context.current !== player) return;
      const source = new AudioBufferSourceNode(player, { buffer });
      source.connect(player.destination);
      source.onended = () => { if (context.current === player) stop(); };
      source.start();
    }).catch(() => { if (context.current === player) stop(); });
  } };
}

export function ReelTemplateStudio({ editor, onOpenResult }: { readonly editor: TimelineEditorController; readonly onOpenResult: OpenVideoResult }): ReactElement {
  const { t } = useI18n();
  const { isBusy: chatBusy, pendingApproval, selectedModel, modelReady, localChatRuntime, localChatModel } = useAgentChat();
  const { providerConfig } = useLlmModel();
  const project = editor.project, projectId = project?.id ?? '';
  const videos = useMemo(() => (project?.assets ?? []).filter(asset => asset.kind === 'video'), [project?.assets]);
  const labels = useMemo(() => shortNames(videos.map(video => video.displayName)), [videos]);
  const songs = (project?.assets ?? []).filter(asset => asset.kind === 'audio');
  /** Those a directed reel can choose from. */
  const fitting = songs.filter(song => (song.metadata?.durationMs ?? 0) > SHORTEST_SONG_MS);
  const [templateId, setTemplateId] = useReelChoice(projectId, 'templateId', localChatRuntime === 'claude-code' ? REEL_DIRECTED : REEL_DRAFT), directed = templateId === REEL_DIRECTED, own = directed || isReelDraft(templateId), feelGood = templateId === REEL_FEEL_GOOD;
  const template = REEL_TEMPLATES.find(item => item.id === templateId) as ReelTemplate | undefined;
  const [leftOut, setLeftOut] = useReelChoice(projectId, 'leftOut', NONE), [onlyClip, setOnlyClip] = useReelChoice(projectId, 'onlyClip', '');
  const [wish, setWish] = useReelChoice(projectId, 'wish', '');
  const [versions, setVersions] = useReelChoice(projectId, 'versions', 1), [picked, setPicked] = useReelChoice(projectId, 'picked', ''), [removing, setRemoving] = useState<'' | 'ask' | 'busy' | 'failed'>('');
  const [approach, setApproach] = useReelChoice(projectId, 'approach', ''), [shape, setShape] = useReelChoice(projectId, 'shape', '');
  const [templateSeconds, setTemplateSeconds] = useState(() => savedLength(LENGTH_KEY, USUAL_SECONDS)), [directedSeconds, setDirectedSeconds] = useState(() => savedLength(DIRECTED_LENGTH_KEY, 0)), seconds = directed ? directedSeconds : templateSeconds;
  const chooseLength = (value: number): void => { (directed ? setDirectedSeconds : setTemplateSeconds)(value); try { localStorage.setItem(directed ? DIRECTED_LENGTH_KEY : LENGTH_KEY, String(value)); } catch { /* It still counts for this reel. */ } };
  const { song, choose: chooseInstagram } = useInstagramSong(project?.id);
  const [copied, setCopied] = useState<string | null>(null);
  const [hook, setHook] = useReelChoice(projectId, 'hook', ''), [ending, setEnding] = useReelChoice(projectId, 'ending', ''), [weight, setWeight] = useReelChoice(projectId, 'weight', '');
  const [keptSound, setSound] = useReelChoice(projectId, 'sound', ''), [look, setLook] = useReelChoice(projectId, 'look', ''), [framing, setFraming] = useReelChoice(projectId, 'framing', '');
  const [clipSound, setClipSound] = useReelChoice(projectId, 'clipSound', ''), [style, setStyle] = useReelChoice(projectId, 'style', '');
  // The song may have been taken out of the project while somebody was on another page.
  const sound = keptSound.startsWith('song:') && !songs.some(item => keptSound === `song:${item.id}`) ? '' : keptSound;
  const [job, setJob] = useState<ReelTemplateJob | null>(null), [starting, setStarting] = useState(false), [error, setError] = useState('');
  const [dropping, setDropping] = useState(false), [adding, setAdding] = useState<'' | 'busy' | 'failed'>('');
  const preview = useSoundPreview();
  const single = template?.maxClips === 1, minClips = template?.minClips ?? 1;
  const chosen = single ? videos.filter(video => video.id === (videos.some(item => item.id === onlyClip) ? onlyClip : videos[0]?.id)) : videos.filter(video => !leftOut.has(video.id));
  // The length is known only once the reel is planned, which then fills in the seconds.
  const filled = (line: string): string => line.replaceAll('{count}', String(Math.max(chosen.length, minClips))).replaceAll('{seconds}', '…');
  const running = job?.state === 'running', busy = starting || running || removing === 'busy';
  /** Reps can be counted in whatever is made from own words too. */
  const asksWeight = own && !directed || templateId === 'count-the-reps';
  const usualFraming: ReelFraming = template?.framing ?? 'fill';
  /** A format without words on screen: the two fields for words stay, switched off, and say why. */
  const wordless = directed || template?.wordless === true, noWords = 'This format shows no words on screen.';
  /** Whether Claude may see the clips. Not known for a moment after the page opens. */
  const [mayLook, setMayLook] = useState<boolean | null>(null);
  /** The reel that was told to stop. That takes a moment, and without a word people press again. */
  const [stopping, setStopping] = useState('');
  const modelId = localChatRuntime ? `${LOCAL_CHAT_MODEL_IDS[localChatRuntime]}${localChatModel ? `/${localChatModel.id}` : ''}` : selectedModel.id;

  // The page is long. What happens after pressing the button should not happen below the edge of the window.
  const outcome = useRef<HTMLDivElement>(null), jobState = job?.state;
  useEffect(() => { if (jobState) outcome.current?.scrollIntoView?.({ block: jobState === 'running' ? 'nearest' : 'start', behavior: 'smooth' }); }, [jobState]);
  const jobId = job?.id;
  useEffect(() => {
    const id = running ? jobId : latestJobs.get(projectId);
    if (!id) return;
    let active = true, timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async (): Promise<void> => {
      let again = true;
      try {
        const response = await window.videoTool.reelTemplateGet(id);
        if (!active) return;
        if (response.ok) {
          setJob(response.value);
          again = response.value.state === 'running';
          if (response.value.state !== 'running' && response.value.results.length > 0) {
            void editor.refreshProjects();
          }
          if (songJobs.has(id)) for (const result of response.value.results) takeSongOver(projectId, result.projectId);
          if (!again) { songJobs.delete(id); if (response.value.results.length === 0) latestJobs.delete(projectId); }
        } else { again = false; setJob(null); latestJobs.delete(projectId); if (running) setError(response.error.message); }
      } catch { /* The next look can still find it. */ }
      if (active && again) timer = setTimeout(() => void poll(), 700);
    };
    void poll();
    return () => { active = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the running job decides when to look again
  }, [projectId, jobId, running]);

  /** Copying large files takes a while, and a file that is refused has to be mentioned here: the editor's own message is on another page. */
  const add: typeof editor.importAssets = async (...request) => {
    setAdding('busy');
    // Nothing comes back when it failed, and an empty list when somebody closed the window for choosing files.
    const added = await editor.importAssets(...request).catch(() => undefined);
    setAdding(added ? '' : 'failed');
    return added;
  };
  const addClips = async (files?: readonly File[]): Promise<void> => {
    setError('');
    const added = await (files ? add(undefined, { files }) : add(['video']));
    const first = added?.find(asset => asset.kind === 'video');
    if (first) setOnlyClip(first.id);
  };
  const choose = (id: Format): void => {
    // Words of your own stay. An idea belongs to its template.
    if (template?.hooks.some(line => filled(line) === hook)) setHook('');
    setTemplateId(id);
  };
  const drop = (event: DragEvent): void => {
    event.preventDefault();
    setDropping(false);
    if (!busy && event.dataTransfer.files.length > 0) void addClips([...event.dataTransfer.files]);
  };
  const request = (): ReelTemplateStartInput => ({
    projectId, templateId, ...(own && chosen.length === videos.length ? {} : { assetIds: chosen.map(video => video.id) }), ...(wish.trim() ? { wish: wish.trim() } : {}),
    ...(hook.trim() && !wordless ? { hook: hook.trim() } : {}), ...(ending.trim() && !wordless ? { ending: ending.trim() } : {}), ...(asksWeight && weight.trim() ? { weight: weight.trim() } : {}),
    ...(sound.startsWith('song:') ? { musicAssetId: sound.slice(5) } : sound ? { sound: sound as ReelSoundId | 'none' } : song ? { instagramSongId: song.id } : {}),
    ...(directed ? { ...(approach ? { approach: approach as ReelApproachId } : {}), ...(shape ? { shape: shape as ReelShape } : {}) } : { ...(look ? { look } : {}), ...(framing ? { framing: framing as ReelFraming } : {}) }), ...(clipSound && (!directed || clipSound === 'off') ? { clipSound: clipSound as ClipSound } : {}), ...(style && template?.styles ? { style: style as ReelStyle } : {}), ...(seconds ? { seconds } : {}), ...(versions > 1 ? { versions } : {}), ...(modelReady ? { modelId, ...(providerConfig.ollamaBaseUrl ? { ollamaBaseUrl: providerConfig.ollamaBaseUrl } : {}) } : {})
  });
  const make = async (input: ReelTemplateStartInput): Promise<void> => {
    if (busy || !project) return;
    preview.stop();
    setStarting(true);
    setError('');
    setPicked('');
    setRemoving('');
    try {
      if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;
      const response = await window.videoTool.reelTemplateStart(input);
      if (response.ok) { madeFrom.set(response.value.id, input); latestJobs.set(projectId, response.value.id); if (input.instagramSongId) songJobs.add(response.value.id); setJob(response.value); } else setError(response.error.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setStarting(false); }
  };
  const removeOthers = async (ids: readonly string[]): Promise<void> => {
    setRemoving('busy');
    try {
      const response = await window.videoTool.deleteProjectEdits({ rootProjectId: project!.editVersion?.rootProjectId ?? projectId, projectIds: ids });
      if (response.ok) for (const id of response.value.deletedIds) deletedVersions.add(id);
      setRemoving(response.ok && response.value.failedIds.length === 0 ? '' : 'failed');
    } catch { setRemoving('failed'); }
    void editor.refreshProjects();
  };

  // The length of a new file is read in the background and is there within a moment.
  // Own words work with whatever can be read. A template shows exactly the clips that were chosen.
  const failed = (asset: MediaAsset): boolean => !asset.metadata && editor.metadataProbeFailuresByAssetId[asset.id] !== undefined;
  const needed = [...chosen.filter(asset => !own || !failed(asset)), ...songs.filter(song => sound === `song:${song.id}`)], unreadable = needed.find(failed);
  // All of them may be more than can be looked at. The result then says which were.
  const most = !own ? REEL_TEMPLATE_CLIPS : chosen.length === videos.length ? Infinity : REEL_DRAFT_CLIPS;
  const missing = !project || videos.length === 0 ? t('Add your clips first.')
    : chosen.length === 0 ? t('Choose at least one clip.')
    : chosen.length < minClips ? t('This template needs at least {count} clips.', { count: minClips })
    : chosen.length > most ? t('Choose {count} clips or fewer.', { count: most })
    : unreadable ? t('{name} cannot be read. Take it out or choose another file.', { name: unreadable.displayName })
    : needed.some(asset => !asset.metadata) ? t('Reading your files…')
    : directed && !(modelReady && localChatRuntime === 'claude-code') ? t('A directed reel needs Claude Code. Choose it in step 4, or choose another format.')
    : own && modelReady && localChatRuntime === 'claude-code' && mayLook === false ? t('Tick the box above, so that Claude can see your clips.')
    : own && !modelReady ? t('Choose a model first, such as Claude Code. It has to see your videos.')
    : template && needsModel(template) && !modelReady ? t('This template needs a model that can see pictures. Choose one in the chat model menu.') : '';
  const soundId = (REEL_SOUNDS.find(item => item.id === (sound || template?.sound))?.id ?? null);
  const results = (job?.results ?? []).filter(item => !deletedVersions.has(item.projectId)), several = (job?.making?.of ?? 1) > 1;
  const result = several ? results.find(item => item.projectId === picked) : results[0], others = results.filter(item => item !== result).map(item => item.projectId);

  const cancelButton = running && <Button size="sm" disabled={stopping === job.id} onClick={() => { setStopping(job.id); void window.videoTool.reelTemplateCancel(job.id).then(response => { if (!response.ok || !response.value.accepted) setStopping(''); }).catch(() => setStopping('')); }}>{t(stopping === job.id ? 'Stopping…' : 'Cancel')}</Button>;
  const outcomeView = <>
      <div aria-live="polite" ref={outcome}>
        {running && <div className="reel-progress"><span>{job.making && `${t('Version {number} of {count}', { number: job.making.version, count: job.making.of })}: `}{t(STAGES[job.stage])}</span><progress max={100} {...(job.percent === undefined ? {} : { value: job.percent })} aria-label={t(STAGES[job.stage])} />
          {directed && <small>{t('Claude watches the clips, plans, and looks at its own draft. Each version usually takes 5 to 12 minutes. You can go on working.')}</small>}
          {job.stage === 'analyzing-footage' && modelReady && modelId.startsWith('local_ollama/') && <small>{t('A model on this computer can need a few minutes the first time. Another reel from the same clips is much faster.')}</small>}</div>}
        {job?.state === 'cancelled' && <p>{t(results.length ? 'Stopped. The versions that were ready are kept.' : 'Cancelled. Nothing was changed.')}</p>}
        {several && results.length > 0 && <section className="reel-choice" aria-label={t('Versions')}>
          <strong>{t(running ? 'Watch the first ones while the rest is made' : 'Watch them and choose the one you like')}</strong>
          <ol className="reel-versions">{results.map(item => <VersionCard key={item.projectId} result={item} number={job!.results.indexOf(item) + 1} chosen={item === result} disabled={removing === 'busy'} onChoose={() => { setPicked(item.projectId); setRemoving(''); }} />)}</ol>
          {job!.note && !running && <p>{t(job!.note)}</p>}
          {song && <p>{t('Your Instagram song is added when you publish, so you do not hear it here.')}</p>}
          <p>{t('Each version is saved as its own edit of this project.')}</p>
        </section>}
        {result && <article className="reel-result">
          <strong>{several ? t('Version {number}', { number: job!.results.indexOf(result) + 1 }) : t('Your reel is ready')}: {result.name} ({formatDuration(result.durationMs)})</strong>
          {result.summary.split('\n').filter(line => line && !/^(?:Clips|Suggested post text):/u.test(line)).map(line => <p key={line}>{t(line)}</p>)}
          <VideoResultActions projectId={result.projectId} onOpen={onOpenResult} disabled={editor.isBusy || chatBusy || !!pendingApproval} />
          {several && !running && others.length > 0 && <div className="reel-studio__row">
            {removing === 'ask' || removing === 'busy' ? <>
              <span role="alert">{t('Delete the other versions for good? Your videos and other edits stay. Versions: {count}.', { count: others.length })}</span>
              <Button size="sm" variant="destructive" disabled={removing === 'busy'} onClick={() => void removeOthers(others)}>{t(removing === 'busy' ? 'Deleting…' : 'Delete the others')}</Button>
              <Button size="sm" disabled={removing === 'busy'} onClick={() => setRemoving('')}>{t('Keep all')}</Button>
            </> : <Button size="sm" title={t('Deletes the versions you did not choose. It asks first.')} onClick={() => setRemoving('ask')}>{t('Keep only this version')}</Button>}
            {removing === 'failed' && <span role="alert">{t('Some versions could not be deleted. Try again.')}</span>}
          </div>}
          <ReelReviewCard projectId={result.projectId} modelId={modelReady ? modelId : undefined} modelName={localChatRuntime === 'claude-code' ? 'Claude' : selectedModel.label} ollamaBaseUrl={providerConfig.ollamaBaseUrl} disabled={busy} />
          {result.words && <div className="reel-words">
            <span>{t('Post text')}</span>
            <Textarea readOnly rows={3} value={`${result.words.caption}\n${result.words.hashtags.join(' ')}`} aria-label={t('Post text')} onFocus={event => event.target.select()} />
            <div className="reel-studio__row"><Button size="sm" title={t('Copies the text and hashtags, to paste them into your post.')} onClick={() => void navigator.clipboard.writeText(`${result.words!.caption}\n${result.words!.hashtags.join(' ')}`).then(() => setCopied(result.projectId), () => setCopied(''))}>{t('Copy post text')}</Button>
              <span role="status">{copied === result.projectId ? t('Copied') : copied === '' ? t('Could not copy. Select the text and press Ctrl+C.') : null}</span></div>
            {!several && result.words.hooks.length > 0 && <><span>{t('Other opening words to try')}</span>
              <div className="reel-studio__row">{result.words.hooks.map(line => <Button key={line} size="sm" disabled={busy} title={t('Makes the reel again with these words.')} onClick={() => { const { versions: _versions, ...same } = madeFrom.get(job!.id) ?? request(); setHook(line); void make({ ...same, hook: line }); }}>{line.replaceAll('\n', ' ')}</Button>)}</div></>}
          </div>}
        </article>}
        {job?.tokens && !running && <ReelTokens tokens={job.tokens} />}
      </div>
      {(error || job?.state === 'failed') && <p role="alert">{t(error || job?.error || 'The reel could not be made.')}</p>}
  </>;
  const dropTarget = {
    'data-dropping': dropping || undefined, onDrop: drop,
    onDragOver: (event: DragEvent) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDropping(true); } },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); }
  };
  const addingView = <>
    {adding === 'busy' && <p role="status">{t('Adding your files…')}</p>}
    {adding === 'failed' && <p role="alert">{t('The files could not be added.')} {editor.statusMessage?.tone === 'danger' ? t(editor.statusMessage.text) : ''}</p>}
  </>;

  const formatName = feelGood ? FEEL_GOOD.name : directed ? 'Directed by Claude' : template?.name ?? 'Your own words';
  /** The model is asked for in the open only when nothing can be made without choosing one. */
  const modelFirst = !modelReady || directed && localChatRuntime !== 'claude-code';
  /** What was changed in a closed menu is still said, so that nothing is set without being seen. */
  const changed = [
    ...(directed && approach ? [t(REEL_APPROACHES.find(item => item.id === approach)?.name ?? '')] : []), ...(seconds && (directed || seconds !== USUAL_SECONDS) ? [t('{count} s', { count: seconds })] : []), ...(versions > 1 ? [t('{count} versions', { count: versions })] : []),
    ...(directed && shape ? [t(shape === 'wide' ? 'Wide (16:9)' : 'Upright (9:16)')] : []), ...(clipSound && (!directed || clipSound === 'off') ? [`${t('Your clips\' sound')}: ${t(CLIP_SOUNDS.find(item => item.id === clipSound)!.label)}`] : []),
    ...(!directed && look ? [t(VISUAL_EFFECT_PRESETS.find(item => item.id === look)?.label ?? '')] : []), ...(!wordless && hook.trim() ? [`“${hook.trim().replaceAll('\n', ' ')}”`] : [])
  ];
  const useGuide = (guide: ReelGuide): void => {
    if (localChatRuntime === 'claude-code') setTemplateId(REEL_DIRECTED);
    // A sentence of one's own stays.
    if (!wish.trim() || REEL_GUIDE.some(item => t(item.wish) === wish) || WISHES.some(item => t(item.wish) === wish)) setWish(t(guide.wish));
    setApproach(guide.approach ?? '');
    setDirectedSeconds(guide.seconds ?? 0);
    try { localStorage.setItem(DIRECTED_LENGTH_KEY, String(guide.seconds ?? 0)); } catch { /* It still counts for this reel. */ }
  };

  return <div className="reel-studio" {...dropTarget}>
    <section aria-labelledby="reel-step-clips" className="reel-drop">
      <h2 id="reel-step-clips"><span aria-hidden="true">1</span>{t(single ? 'Choose one clip' : 'Add your clips')}</h2>
      <div className="reel-studio__row">
        <Button size="sm" variant={videos.length === 0 ? 'primary' : 'default'} disabled={editor.isBusy || busy} title={t('Choose videos from this computer. You can also drop them here.')} onClick={() => void addClips()}>{t('Add clips…')}</Button>
        {videos.length > 0 && <span>{t('or drop them here')}</span>}
        {!single && videos.length > 0 && <>
          <Button size="sm" disabled={busy || leftOut.size === 0} onClick={() => setLeftOut(new Set())}>{t('Use all')}</Button>
          <Button size="sm" disabled={busy || chosen.length === 0} onClick={() => setLeftOut(new Set(videos.map(video => video.id)))}>{t('Use none')}</Button>
          <span>{t('{count} of {total} clips chosen', { count: chosen.length, total: videos.length })}</span>
        </>}
      </div>
      {addingView}
      {own && chosen.filter(failed).map(asset => <p key={asset.id} role="alert">{t('{name} cannot be read. It is left out.', { name: asset.displayName })}</p>)}
      {own && videos.length > 0 && <p>{t('It uses the best of the clips you choose here. Leave out what must not be in it.')}</p>}
      {videos.length === 0
        ? <p className="reel-drop__empty">{t('Drop your videos here, or use Add clips. The originals are never changed.')}</p>
        : <div className="reel-clips">{videos.map((video, index) => <ClipCard key={video.id} asset={video} label={labels[index]!} projectId={projectId} disabled={busy} order={chosen.indexOf(video) + 1}
          onToggle={() => { if (single) setOnlyClip(video.id); else setLeftOut(current => { const next = new Set(current); if (!next.delete(video.id)) next.add(video.id); return next; }); }} />)}</div>}
      <ReelGuidePanel disabled={busy} onUse={useGuide} />
    </section>

    <section aria-labelledby="reel-step-wish">
      <h2 id="reel-step-wish"><span aria-hidden="true">2</span>{t('Say what you want')}</h2>
      <Textarea rows={2} value={wish} maxLength={REEL_WISH_LIMIT} disabled={busy} aria-label={t('What should the video be about? (optional)')}
        placeholder={t('One sentence is enough. For example: a funny video of our weekend, end with the jump into the water.')} onChange={event => setWish(event.target.value)} />
      <div className="reel-studio__row" role="group" aria-label={t('Ideas to start with')}>
        <span>{t('Ideas')}:</span>
        {WISHES.map(item => <Button key={item.name} size="sm" disabled={busy} title={t(item.wish)} onClick={() => setWish(t(item.wish))}>{t(item.name)}</Button>)}
      </div>
      <p>{t(directed ? 'Claude watches every clip, decides how to tell it, looks at its own draft and improves it. One sentence is enough, and an empty box is fine too.' : feelGood ? 'OpenScene picks the format that carries a warm feeling, and keeps the words kind. What you write here still counts.' : own ? 'OpenScene picks the format, the clips and their order to match this. Leave it empty and it decides.' : modelReady ? 'The template sets the format, and the words on screen follow what you write here.' : 'The template sets the format. Choose a model in step 4 and the words on screen follow what you write here.')}</p>
    </section>

    <section aria-labelledby="reel-step-music">
      <h2 id="reel-step-music"><span aria-hidden="true">3</span>{t('Music')}</h2>
      <ReelMusic editor={editor} directed={directed} sound={sound} instagram={song && !sound ? `${song.title}${song.by ? ` · ${song.by}` : ''}` : null} other={REEL_SOUNDS.some(item => item.id === sound) ? t(REEL_SOUNDS.find(item => item.id === sound)!.label) : null}
        usual={template?.ownMusic ? t('The sound of your clips') : template ? `${t('Match the template')} (${t(REEL_SOUNDS.find(item => item.id === template.sound)!.label)})` : t('Match the video')}
        inProject={fitting.map(item => item.displayName)} disabled={busy} onChoose={next => { preview.stop(); if (song) chooseInstagram(null); setSound(next); }} />
    </section>

    <section aria-label={t('More options')}>
      <details className="reel-fold">
        <summary title={t('Everything here is optional.')}><strong>{t('More options')}</strong><span>{changed.length ? changed.join(' · ') : t(directed ? 'Way to tell it, length, versions, shape, sound' : 'Words, length, versions, look, sound')}</span></summary>
        <div className="reel-fold__body">
          {directed && <div className="reel-ways">
            <strong id="reel-ways-title">{t('How to tell it')}</strong>
            <div className="reel-studio__row" role="radiogroup" aria-labelledby="reel-ways-title">
              {[{ id: '', name: 'Let Claude decide', hint: 'Claude chooses the way that brings out the best in your clips. With several versions, each is told in another way.' }, ...REEL_APPROACHES].map(item => <Button key={item.id} size="sm" role="radio" variant={approach === item.id ? 'primary' : 'default'} aria-checked={approach === item.id} disabled={busy} title={t(item.hint)} onClick={() => setApproach(item.id)}>{t(item.name)}</Button>)}
            </div>
            <span>{t(REEL_APPROACHES.find(item => item.id === approach)?.hint ?? 'Claude chooses the way that brings out the best in your clips. With several versions, each is told in another way.')}</span>
          </div>}
          <div className="reel-studio__row" role="radiogroup" aria-label={t('How long')}>
            <strong>{t('How long')}</strong>
            {[0, ...REEL_SECONDS.choices].map(value => <Button key={value} size="sm" role="radio" variant={value === seconds ? 'primary' : 'default'} aria-checked={value === seconds} disabled={busy} title={value ? t('Makes a reel of about {count} seconds.', { count: value }) : t(directed ? 'As long as your clips are good for, up to 50 seconds.' : 'As short as the format allows, mostly 6 to 15 seconds.')} onClick={() => chooseLength(value)}>{value ? t('{count} s', { count: value }) : t(directed ? 'Let Claude decide' : 'Shortest')}</Button>)}
            <span>{t(directed ? seconds ? 'The best of your clips in this time. A minute and more needs many good clips.' : 'As long as your clips are good for, up to 50 seconds.' : !seconds ? 'As short as the format allows, mostly 6 to 15 seconds.' : single ? 'Counts more of the set, at its real speed. It cannot last longer than the set.' : 'Shows more moments of your clips. When they are not enough, the reel is shorter and says so.')}</span>
          </div>
          <div className="reel-studio__row" role="radiogroup" aria-label={t('How many versions')}>
            <strong>{t('How many versions')}</strong>
            {Array.from({ length: REEL_VERSIONS }, (_, index) => index + 1).map(count => <Button key={count} size="sm" role="radio" variant={count === versions ? 'primary' : 'default'} aria-checked={count === versions} disabled={busy} title={t(count === 1 ? 'Makes one reel.' : 'Makes several with these settings, so you can watch them and choose.')} onClick={() => setVersions(count)}>{count}</Button>)}
            <span>{t(versions === 1 ? 'Make more than one to compare them and choose.' : directed ? 'Each version has another idea, another opening and, if you left it open, another way to tell it.' : own ? 'What you filled in stays the same in each. What you left open differs, such as the format, the opening words, the first clip or the beat.' : 'What you filled in stays the same in each. What you left open differs, such as the opening words, the first clip or the beat.')}</span>
          </div>
          <div className="reel-fields">
            {!directed && <><label title={t(wordless ? noWords : 'The first words on screen. They decide whether someone keeps watching.')}>{t('Opening words')}
              <Textarea rows={2} value={wordless ? '' : hook} maxLength={REEL_TEXT_LIMIT} disabled={busy || wordless} placeholder={wordless ? t('None') : template ? filled(template.hooks[0]!) : t('Written for your video')} onChange={event => setHook(event.target.value)} /></label>
            <label title={t(wordless ? noWords : 'The last words on screen. A question gets more comments.')}>{t('Closing words')}
              <Input value={wordless ? '' : ending} maxLength={REEL_TEXT_LIMIT} disabled={busy || wordless} placeholder={template ? template.ending.replaceAll('\n', ' ').replaceAll('{count}', single ? '10' : String(Math.max(chosen.length, minClips))) || t('None') : t('Fits the format')} onChange={event => setEnding(event.target.value)} /></label></>}
            {asksWeight && <label title={t(own ? 'Shown when the video counts repetitions.' : 'Shown in the opening and closing words. A number of reps means little without it.')}>{t('Weight')}
              <Input value={weight} maxLength={REEL_WEIGHT_LIMIT} disabled={busy} placeholder={t('For example +20 kg')} onChange={event => setWeight(event.target.value)} /></label>}
            <label title={t('The cuts follow the beat. With your own song, they follow its tempo.')}>{t('Sound')}
              <select className="os-ui-input" value={sound} disabled={busy} onChange={event => { preview.stop(); setSound(event.target.value); }}>
                {song && <option value="">{t('Instagram song')}: {song.title}</option>}
                {!song && <option value="">{directed && fitting.length > 1 ? t('The one of your songs that fits') : directed && fitting[0] ? fitting[0].displayName : template?.ownMusic ? t('The sound of your clips') : template ? `${t('Match the template')} (${t(REEL_SOUNDS.find(item => item.id === template.sound)!.label)})` : t('Match the video')}</option>}
                {REEL_SOUNDS.map(item => <option key={item.id} value={item.id}>{t(item.label)}</option>)}
                {songs.map(song => <option key={song.id} value={`song:${song.id}`}>{song.displayName}</option>)}
                <option value="none">{t('No music')}</option>
              </select></label>
            {directed && <label title={t('The shape of the finished video. Clips of the other shape are cut, or shown two or three at once.')}>{t('Shape')}
              <select className="os-ui-input" value={shape} disabled={busy} onChange={event => setShape(event.target.value)}>
                <option value="">{t('Like most of your clips')}</option>
                <option value="tall">{t('Upright (9:16)')}</option>
                <option value="wide">{t('Wide (16:9)')}</option>
              </select></label>}
            {!directed && <><label title={t('The colour and detail of the whole reel.')}>{t('Look')}
              <select className="os-ui-input" value={look} disabled={busy} onChange={event => setLook(event.target.value)}>
                <option value="">{t(own ? 'Match the video' : 'Match the template')}</option>
                {VISUAL_EFFECT_PRESETS.map(item => <option key={item.id} value={item.id} title={t(item.description)}>{t(item.label)}</option>)}
              </select></label>
            <label title={t('How a video filmed wide sits in the upright screen. Upright videos stay as they are.')}>{t('Picture')}
              <select className="os-ui-input" value={framing === usualFraming ? '' : framing} disabled={busy} title={t(REEL_FRAMINGS.find(item => item.id === (framing || usualFraming))!.hint)} onChange={event => setFraming(event.target.value)}>
                {/* What the format does by itself is the empty choice, so nothing is sent for it. */}
                {REEL_FRAMINGS.map(item => <option key={item.id} value={item.id === usualFraming ? '' : item.id} title={t(item.hint)}>{t(item.label)}</option>)}
              </select></label></>}
            <label title={t('How the sound of your clips goes with the music.')}>{t('Your clips\' sound')}
              <select className="os-ui-input" value={directed && clipSound !== 'off' ? '' : clipSound} disabled={busy} title={t(directed && clipSound !== 'off' ? 'Claude brings a clip up where a laugh, a voice or a sound belongs to the picture.' : CLIP_SOUNDS.find(item => item.id === clipSound)?.hint ?? 'How the sound of your clips goes with the music.')} onChange={event => setClipSound(event.target.value)}>
                <option value="">{t(directed ? 'Where it belongs' : 'Usual for this format')}</option>
                {CLIP_SOUNDS.filter(item => !directed || item.id === 'off').map(item => <option key={item.id} value={item.id} title={t(item.hint)}>{t(item.label)}</option>)}
              </select></label>
            {!directed && <label title={t(template?.styles ? 'The way the clips are cut together.' : 'This format has one way of cutting. Clean cut has several.')}>{t('Style')}
              <select className="os-ui-input" value={template?.styles ? style : ''} disabled={busy || !template?.styles} title={t(template?.styles ? REEL_STYLES.find(item => item.id === (style || 'calm'))!.hint : 'This format has one way of cutting. Clean cut has several.')} onChange={event => setStyle(event.target.value)}>
                {/* Calm is what the format does by itself, so nothing is sent for it. */}
                {REEL_STYLES.map(item => <option key={item.id} value={item.id === 'calm' ? '' : item.id} title={t(item.hint)}>{t(item.label)}</option>)}
              </select></label>}
          </div>
          <div className="reel-studio__row">
            {soundId && !sound.startsWith('song:') && sound !== 'none' && <Button size="sm" disabled={busy} aria-pressed={preview.playing === soundId} onClick={() => preview.toggle(soundId)}>{t(preview.playing === soundId ? 'Stop' : 'Listen')}</Button>}
          </div>
          {template && !wordless && <div className="reel-template__hooks" aria-label={t('Ideas for the opening words')} role="group">
            <span>{t('Ideas')}:</span>
            {template.hooks.map(line => { const text = filled(line); return <Button key={line} size="sm" variant="ghost" disabled={busy} onClick={() => setHook(line.includes('{seconds}') ? '' : text)}>{text.replaceAll('\n', ' ')}</Button>; })}
          </div>}
          <StudioMusic projectId={project?.id} without="Until you choose one, the music in step 3 is used." />
          {!modelFirst && <StudioModel {...(own ? { note: 'Looks at your videos and decides. The chat uses the same one.' } : {})} />}
        </div>
      </details>
      <details className="reel-fold">
        <summary title={t('Formats with a fixed idea, such as a comparison or a count.')}><strong>{t('Other formats')}</strong><span>{t('Now: {name}', { name: t(formatName) })}</span></summary>
        <div className="reel-fold__body">
          <div className="reel-templates" role="radiogroup" aria-label={t('Format')}>
            <button type="button" role="radio" className="reel-template" aria-checked={directed} disabled={busy} title={t('No template and no words on screen. It takes a few minutes the first time, and is quicker with the same clips.')} onClick={() => choose(REEL_DIRECTED)}>
              <TemplatePicture id={REEL_DIRECTED} />
              <strong>{t('Directed by Claude')}</strong><span>{t('Edited shot by shot like a person would: the best moments, on your song, with one idea.')}</span><small>{t('Best with')}: {t('Anything. The more different clips, the better.')}</small>
            </button>
            <button type="button" role="radio" className="reel-template" aria-checked={templateId === REEL_DRAFT} disabled={busy} title={t('Every other choice still works: clips, words, sound and look.')} onClick={() => choose(REEL_DRAFT)}>
              <TemplatePicture id={REEL_DRAFT} />
              <strong>{t('Your own words')}</strong><span>{t('Makes what you describe above, in the format that fits it best.')}</span><small>{t('Best with')}: {t('Anything. It looks at your clips and uses the best moments.')}</small>
            </button>
            <button type="button" role="radio" className="reel-template" aria-checked={feelGood} disabled={busy} title={t('Every other choice still works: clips, words, sound and look. What you fill in is used as it is.')} onClick={() => choose(REEL_FEEL_GOOD)}>
              <TemplatePicture id={REEL_FEEL_GOOD} />
              <strong>{t(FEEL_GOOD.name)}</strong><span>{t(FEEL_GOOD.promise)}</span><small>{t('Best with')}: {t(FEEL_GOOD.footage)}</small>
            </button>
            {REEL_TEMPLATES.map(item => <button type="button" role="radio" key={item.id} className="reel-template" aria-checked={item.id === templateId} disabled={busy}
              title={t(item.footage)} onClick={() => choose(item.id)}>
              <TemplatePicture id={item.id} />
              <strong>{t(item.name)}</strong><span>{t(item.promise)}</span><small>{t('Best with')}: {t(item.footage)}</small>
            </button>)}
          </div>
          {feelGood && <details className="reel-film">
            <summary>{t('What to film for it')}: {t(FEEL_GOOD.name)}</summary>
            <ul>{FEEL_GOOD.film.map(tip => <li key={tip}>{t(tip)}</li>)}</ul>
          </details>}
          {template && <details className="reel-film">
            <summary>{t('What to film for it')}: {t(template.name)}</summary>
            <ul>{template.film.map(tip => <li key={tip}>{t(tip)}</li>)}</ul>
          </details>}
        </div>
      </details>
    </section>

    <section aria-labelledby="reel-step-make" className="reel-make">
      <h2 id="reel-step-make"><span aria-hidden="true">4</span>{t('Make the reel')}</h2>
      {localChatRuntime === 'claude-code' && <ClaudeFootageConsent brief onChange={setMayLook} />}
      {modelFirst && <StudioModel {...(own ? { note: 'Looks at your videos and decides. The chat uses the same one.' } : {})} />}
      {template && <p>{single && !modelReady ? t('No model is needed. The reps are found from the movement itself.')
        : modelReady ? t(template.finds === 'reps' ? '{model} looks at still pictures from each clip to tell people apart and find their best moments. Everything else happens on this computer.' : '{model} watches still pictures from each clip to find its best moment. Everything else happens on this computer.', { model: localChatRuntime === 'claude-code' ? 'Claude' : selectedModel.label })
        : !needsModel(template) ? t('No model is chosen, so each clip counts as a different person. Choose a model in chat to tell people apart.') : null}</p>}
      <div className="reel-studio__row">
        <Button variant="primary" disabled={busy || editor.isBusy || !!missing} title={missing || t('Saves the reel as a new edit. Your clips and current edit stay as they are.')} onClick={() => void make(request())}>{busy ? t(removing === 'busy' ? 'Make reel' : 'Making your reel…') : versions > 1 ? t('Make {count} versions', { count: versions }) : t('Make reel')}</Button>
        {cancelButton}
        {missing && <span>{missing}</span>}
      </div>
      {outcomeView}
    </section>
  </div>;
}
