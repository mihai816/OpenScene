import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactElement } from 'react';
import { LOCAL_CHAT_MODEL_IDS } from '../../shared/agentChat';
import { beatWav } from '../../shared/beatSynth';
import { needsModel, REEL_SOUNDS, REEL_TEMPLATES, type ReelSoundId, type ReelTemplate, type ReelTemplateId } from '../../shared/reelTemplates';
import { REEL_DRAFT, REEL_TEMPLATE_CLIPS, REEL_TEXT_LIMIT, REEL_WISH_LIMIT, REEL_WEIGHT_LIMIT, type ReelTemplateJob, type ReelTemplateStage } from '../../shared/reelTemplateTypes';
import type { MediaAsset } from '../../shared/timelineTypes';
import { VISUAL_EFFECT_PRESETS } from '../../shared/visualEffectPresets';
import { Button, Input, Textarea } from '../components/ui';
import { useAgentChat } from './AgentChatContext';
import { ClaudeFootageConsent } from './ClaudeFootageConsent';
import { formatDuration } from './format';
import { useI18n } from './i18n';
import { takeSongOver, useInstagramSong } from './editor/instagramSongPreference';
import { StudioModel, StudioMusic } from './StudioChoices';
import { useLlmModel } from './LlmProviderContext';
import { ReelReviewCard } from './ReelReviewCard';
import { VideoResultActions, type OpenVideoResult } from './VideoResultActions';
import { useClipUrlWhenNear } from './editor/clipPicture';
import type { TimelineEditorController } from './editor/useTimelineEditor';
import './reelTemplateStudio.css';

const STAGES: Record<ReelTemplateStage, string> = { 'analyzing-footage': 'Watching the clips…', planning: 'Planning the cuts…', 'copying-media': 'Building the reel…' };
/** The project whose reel is being made outlives this page, so leaving and coming back finds it. */
const runningJobs = new Map<string, string>();
/** Reels that are made for the Instagram song of their project, and so take it over. */
const songJobs = new Set<string>();
/** What was typed stays while somebody connects a model or Instagram in Settings. */
const typedWishes = new Map<string, string>();

/** Each template drawn as its own rhythm: the shots along the bottom, the picture above. */
const PICTURES: Record<ReelTemplateId, { readonly beats: readonly number[]; readonly big: string; readonly grid?: true }> = {
  'who-did-it-best': { beats: [1, 1, 1, 1, 3, 3, 3, 7], big: '1 2 3', grid: true },
  'rep-relay': { beats: [4, 4, 2, 2, 2, 1, 1, 1, 1, 4], big: '∞' },
  'which-one-are-you': { beats: [1, 1, 1, 3, 3, 3, 4, 4], big: '☺ ?', grid: true },
  'first-rep-last-rep': { beats: [4, 2, 2, 2, 2, 2, 2, 4, 4], big: '☺ → 😖' },
  'count-the-reps': { beats: [3, 2, 2, 1, 1, 1, 6], big: '12' },
  'wait-for-it': { beats: [6, 5, 1, 4], big: '…!' },
  'pick-one': { beats: [1, 1, 1, 3, 3, 3, 6], big: '1 ? 3', grid: true },
  'day-in-seconds': { beats: [2, 2, 1, 1, 2, 1, 1, 2, 2, 2], big: '24h' }
};

function TemplatePicture({ id }: { readonly id: ReelTemplateId }): ReactElement {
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
  const card = useRef<HTMLButtonElement>(null), video = useRef<HTMLVideoElement>(null);
  const url = useClipUrlWhenNear(card, projectId, asset.id);
  const middle = (asset.metadata?.durationMs ?? 2_000) / 2_000, chosen = order > 0;
  const play = (): void => { void video.current?.play()?.catch(() => {}); };
  const rest = (): void => { if (video.current) { video.current.pause(); video.current.currentTime = middle; } };
  return <button ref={card} type="button" className="reel-clip" aria-pressed={chosen} disabled={disabled} title={asset.displayName}
    aria-label={t(chosen ? 'Leave out {name}' : 'Use {name}', { name: asset.displayName })}
    onClick={onToggle} onPointerEnter={play} onPointerLeave={rest} onFocus={play} onBlur={rest}>
    <span className="reel-clip__picture">{url && <video ref={video} src={`${url}#t=${middle}`} muted loop playsInline preload="metadata" tabIndex={-1} />}</span>
    <span className="reel-clip__mark" aria-hidden="true">{chosen ? '✓' : ''}</span>
    <span className="reel-clip__name"><bdi>{label}</bdi></span>
    {asset.metadata && <span className="reel-clip__length">{formatDuration(asset.metadata.durationMs)}</span>}
  </button>;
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
  const [templateId, setTemplateId] = useState<ReelTemplateId>('who-did-it-best');
  const template = REEL_TEMPLATES.find(item => item.id === templateId)! as ReelTemplate;
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set()), [onlyClip, setOnlyClip] = useState('');
  /** What to make in the user's own words, and whether the last reel came from those or from a template. */
  const [wish, setWish] = useState(() => typedWishes.get(projectId) ?? typedWishes.get('') ?? ''), [fromWish, setFromWish] = useState(true);
  const { song } = useInstagramSong(project?.id);
  const [copied, setCopied] = useState<string | null>(null);
  const [hook, setHook] = useState(''), [ending, setEnding] = useState(''), [weight, setWeight] = useState('');
  const [sound, setSound] = useState(''), [look, setLook] = useState('');
  const [job, setJob] = useState<ReelTemplateJob | null>(null), [starting, setStarting] = useState(false), [error, setError] = useState('');
  const [dropping, setDropping] = useState(false), [adding, setAdding] = useState<'' | 'busy' | 'failed'>('');
  const preview = useSoundPreview();
  const single = template.maxClips === 1;
  const chosen = single ? videos.filter(video => video.id === (videos.some(item => item.id === onlyClip) ? onlyClip : videos[0]?.id)) : videos.filter(video => !leftOut.has(video.id));
  // The length is known only once the reel is planned, which then fills in the seconds.
  const filled = (line: string): string => line.replaceAll('{count}', String(Math.max(chosen.length, template.minClips))).replaceAll('{seconds}', '…');
  const running = job?.state === 'running', busy = starting || running;
  /** The reel that was told to stop. That takes a moment, and without a word people press again. */
  const [stopping, setStopping] = useState('');
  const modelId = localChatRuntime ? `${LOCAL_CHAT_MODEL_IDS[localChatRuntime]}${localChatModel ? `/${localChatModel.id}` : ''}` : selectedModel.id;

  // The page is long. What happens after pressing the button should not happen below the edge of the window.
  const outcome = useRef<HTMLDivElement>(null), jobState = job?.state;
  useEffect(() => { if (jobState) outcome.current?.scrollIntoView?.({ block: jobState === 'running' ? 'nearest' : 'start', behavior: 'smooth' }); }, [jobState]);
  const jobId = job?.id;
  useEffect(() => {
    const id = running ? jobId : runningJobs.get(projectId);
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
          if (response.value.state === 'done') {
            if (response.value.result && songJobs.delete(id)) takeSongOver(projectId, response.value.result.projectId);
            void editor.refreshProjects();
          }
        } else { again = false; setJob(null); setError(response.error.message); }
        if (!again) runningJobs.delete(projectId);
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
  const addSong = async (): Promise<void> => {
    const added = await add(['audio']);
    if (added?.[0]) setSound(`song:${added[0].id}`);
  };
  const drop = (event: DragEvent): void => {
    event.preventDefault();
    setDropping(false);
    if (!busy && event.dataTransfer.files.length > 0) void addClips([...event.dataTransfer.files]);
  };
  const make = async (draft?: { readonly hook?: string }): Promise<void> => {
    if (busy || !project) return;
    setFromWish(draft !== undefined);
    preview.stop();
    setStarting(true);
    setError('');
    try {
      if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;
      const response = await window.videoTool.reelTemplateStart({
        projectId, ...(draft ? { templateId: REEL_DRAFT, ...(wish.trim() ? { wish: wish.trim() } : {}), ...(draft.hook ? { hook: draft.hook } : {}), ...(song ? { instagramSongId: song.id } : {}) } : { templateId, assetIds: chosen.map(video => video.id),
        ...(hook.trim() ? { hook: hook.trim() } : {}), ...(ending.trim() ? { ending: ending.trim() } : {}), ...(templateId === 'count-the-reps' && weight.trim() ? { weight: weight.trim() } : {}),
        ...(sound.startsWith('song:') ? { musicAssetId: sound.slice(5) } : sound ? { sound: sound as ReelSoundId | 'none' } : song ? { instagramSongId: song.id } : {}),
        ...(look ? { look } : {}) }), ...(modelReady ? { modelId, ...(providerConfig.ollamaBaseUrl ? { ollamaBaseUrl: providerConfig.ollamaBaseUrl } : {}) } : {})
      });
      if (response.ok) { runningJobs.set(projectId, response.value.id); if (song && (draft || !sound)) songJobs.add(response.value.id); setJob(response.value); } else setError(response.error.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setStarting(false); }
  };

  // The length of a new file is read in the background and is there within a moment.
  const needed = [...chosen, ...songs.filter(song => sound === `song:${song.id}`)], unreadable = needed.find(asset => !asset.metadata && editor.metadataProbeFailuresByAssetId[asset.id] !== undefined);
  const missing = !project || videos.length === 0 ? t('Add your clips first.')
    : chosen.length < template.minClips ? t('This template needs at least {count} clips.', { count: template.minClips })
    : chosen.length > REEL_TEMPLATE_CLIPS ? t('Choose {count} clips or fewer.', { count: REEL_TEMPLATE_CLIPS })
    : unreadable ? t('{name} cannot be read. Take it out or choose another file.', { name: unreadable.displayName })
    : needed.some(asset => !asset.metadata) ? t('Reading your files…')
    : needsModel(template) && !modelReady ? t('This template needs a model that can see pictures. Choose one in the chat model menu.') : '';
  const draftMissing = videos.length === 0 ? t('Add your videos first.')
    : !modelReady ? t('Choose a model first, such as Claude Code. It has to see your videos.')
    : videos.some(asset => !asset.metadata && editor.metadataProbeFailuresByAssetId[asset.id] === undefined) ? t('Reading your files…') : '';
  const soundId = (REEL_SOUNDS.find(item => item.id === (sound || template.sound))?.id ?? null);
  const result = job?.state === 'done' ? job.result : undefined;

  const cancelButton = running && <Button size="sm" disabled={stopping === job.id} onClick={() => { setStopping(job.id); void window.videoTool.reelTemplateCancel(job.id).then(response => { if (!response.ok || !response.value.accepted) setStopping(''); }).catch(() => setStopping('')); }}>{t(stopping === job.id ? 'Stopping…' : 'Cancel')}</Button>;
  const outcomeView = <>
      <div aria-live="polite" ref={outcome}>
        {running && <div className="reel-progress"><span>{t(STAGES[job.stage])}</span><progress max={100} {...(job.percent === undefined ? {} : { value: job.percent })} aria-label={t(STAGES[job.stage])} />
          {job.stage === 'analyzing-footage' && modelReady && modelId.startsWith('local_ollama/') && <small>{t('A model on this computer can need a few minutes the first time. Another reel from the same clips is much faster.')}</small>}</div>}
        {job?.state === 'cancelled' && <p>{t('Cancelled. Nothing was changed.')}</p>}
        {result && <article className="reel-result">
          <strong>{t('Your reel is ready')}: {result.name} ({formatDuration(result.durationMs)})</strong>
          {result.summary.split('\n').filter(line => line && !/^(?:Clips|Suggested post text):/u.test(line)).map(line => <p key={line}>{t(line)}</p>)}
          <VideoResultActions projectId={result.projectId} onOpen={onOpenResult} disabled={editor.isBusy || chatBusy || !!pendingApproval} />
          <ReelReviewCard projectId={result.projectId} modelId={modelReady ? modelId : undefined} modelName={localChatRuntime === 'claude-code' ? 'Claude' : selectedModel.label} ollamaBaseUrl={providerConfig.ollamaBaseUrl} disabled={busy} />
          {result.words && <div className="reel-words">
            <span>{t('Post text')}</span>
            <Textarea readOnly rows={3} value={`${result.words.caption}\n${result.words.hashtags.join(' ')}`} aria-label={t('Post text')} onFocus={event => event.target.select()} />
            <div className="reel-studio__row"><Button size="sm" title={t('Copies the text and hashtags, to paste them into your post.')} onClick={() => void navigator.clipboard.writeText(`${result.words!.caption}\n${result.words!.hashtags.join(' ')}`).then(() => setCopied(result.projectId), () => setCopied(''))}>{t('Copy post text')}</Button>
              <span role="status">{copied === result.projectId ? t('Copied') : copied === '' ? t('Could not copy. Select the text and press Ctrl+C.') : null}</span></div>
            {result.words.hooks.length > 0 && <><span>{t('Other opening words to try')}</span>
              <div className="reel-studio__row">{result.words.hooks.map(line => <Button key={line} size="sm" disabled={busy} title={t(fromWish ? 'Makes the draft again with these words.' : 'Use these words, then make the reel again.')} onClick={() => { if (fromWish) void make({ hook: line }); else setHook(line); }}>{line.replaceAll('\n', ' ')}</Button>)}</div></>}
          </div>}
        </article>}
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

  return <div className="reel-studio">
    <section aria-labelledby="reel-draft" className="reel-drop reel-draft" {...dropTarget}>
      <h2 id="reel-draft">{t('Say what you want, or let OpenScene decide')}</h2>
      <p>{t('It looks at all your videos, picks the best moments, puts them in order and adds words and music. You get a first draft that you can change.')}</p>
      <Textarea rows={3} value={wish} maxLength={REEL_WISH_LIMIT} disabled={busy} aria-label={t('What should the video be about? (optional)')}
        placeholder={t('Optional. For example: a funny video of our weekend, end with the jump into the water.')} onChange={event => { setWish(event.target.value); typedWishes.set(projectId, event.target.value); }} />
      <StudioModel note="Looks at your videos and decides. The chat uses the same one." />
      {localChatRuntime === 'claude-code' && <ClaudeFootageConsent />}
      <StudioMusic projectId={project?.id} without="Until you choose one, a built-in beat is used." />
      <div className="reel-studio__row">
        <Button variant={videos.length === 0 ? 'primary' : 'default'} disabled={editor.isBusy || busy} title={t('Choose videos from this computer. You can also drop them here.')} onClick={() => void addClips()}>{t('Add videos…')}</Button>
        <Button variant={videos.length === 0 ? 'default' : 'primary'} disabled={busy || editor.isBusy || !!draftMissing} title={draftMissing || t('Saves the draft as a new edit. Your videos and current edit stay as they are.')} onClick={() => void make({})}>{t(busy && fromWish ? 'Making your draft…' : 'Make a first draft')}</Button>
        {fromWish && cancelButton}
        <span>{draftMissing || t(videos.length === 1 ? 'Uses your 1 video.' : 'Uses all {count} videos.', { count: videos.length })}</span>
      </div>
      {addingView}
      {fromWish && outcomeView}
    </section>

    <p className="reel-studio__or">{t('Or choose a template yourself')}</p>
    <section aria-labelledby="reel-step-template">
      <h2 id="reel-step-template"><span aria-hidden="true">1</span>{t('Choose a template')}</h2>
      <div className="reel-templates" role="radiogroup" aria-labelledby="reel-step-template">
        {REEL_TEMPLATES.map(item => <button type="button" role="radio" key={item.id} className="reel-template" aria-checked={item.id === templateId} disabled={busy}
          title={t(item.footage)} onClick={() => { setTemplateId(item.id); setHook(''); setEnding(''); }}>
          <TemplatePicture id={item.id} />
          <strong>{t(item.name)}</strong><span>{t(item.promise)}</span><small>{t('Best with')}: {t(item.footage)}</small>
        </button>)}
      </div>
      <details className="reel-film">
        <summary>{t('What to film for it')}: {t(template.name)}</summary>
        <ul>{template.film.map(tip => <li key={tip}>{t(tip)}</li>)}</ul>
      </details>
    </section>

    <section aria-labelledby="reel-step-clips" className="reel-drop" {...dropTarget}>
      <h2 id="reel-step-clips"><span aria-hidden="true">2</span>{t(single ? 'Choose one clip' : 'Choose the clips')}</h2>
      <div className="reel-studio__row">
        <Button size="sm" variant={videos.length === 0 ? 'primary' : 'default'} disabled={editor.isBusy || busy} title={t('Choose videos from this computer. You can also drop them here.')} onClick={() => void addClips()}>{t('Add clips…')}</Button>
        {videos.length > 0 && <span>{t('or drop them here')}</span>}
        {!single && videos.length > 0 && <>
          <Button size="sm" disabled={busy || leftOut.size === 0} onClick={() => setLeftOut(new Set())}>{t('Use all')}</Button>
          <Button size="sm" disabled={busy || chosen.length === 0} onClick={() => setLeftOut(new Set(videos.map(video => video.id)))}>{t('Use none')}</Button>
          <span>{t('{count} of {total} clips chosen', { count: chosen.length, total: videos.length })}</span>
        </>}
      </div>
      {videos.length === 0
        ? <p className="reel-drop__empty">{t('Drop your videos here, or use Add clips. The originals are never changed.')}</p>
        : <div className="reel-clips">{videos.map((video, index) => <ClipCard key={video.id} asset={video} label={labels[index]!} projectId={projectId} disabled={busy} order={chosen.indexOf(video) + 1}
          onToggle={() => { if (single) setOnlyClip(video.id); else setLeftOut(current => { const next = new Set(current); if (!next.delete(video.id)) next.add(video.id); return next; }); }} />)}</div>}
    </section>

    <section aria-labelledby="reel-step-words">
      <h2 id="reel-step-words"><span aria-hidden="true">3</span>{t('Make it yours (optional)')}</h2>
      <div className="reel-fields">
        <label title={t('The first words on screen. They decide whether someone keeps watching.')}>{t('Opening words')}
          <Textarea rows={2} value={hook} maxLength={REEL_TEXT_LIMIT} disabled={busy} placeholder={filled(template.hooks[0]!)} onChange={event => setHook(event.target.value)} /></label>
        <label title={t('The last words on screen. A question gets more comments.')}>{t('Closing words')}
          <Input value={ending} maxLength={REEL_TEXT_LIMIT} disabled={busy} placeholder={template.ending.replaceAll('\n', ' ').replaceAll('{count}', single ? '10' : String(Math.max(chosen.length, template.minClips))) || t('None')} onChange={event => setEnding(event.target.value)} /></label>
        {templateId === 'count-the-reps' && <label title={t('Shown in the opening and closing words. A number of reps means little without it.')}>{t('Weight')}
          <Input value={weight} maxLength={REEL_WEIGHT_LIMIT} disabled={busy} placeholder={t('For example +20 kg')} onChange={event => setWeight(event.target.value)} /></label>}
        <label title={t('The cuts follow the beat. With your own song, they follow its tempo.')}>{t('Sound')}
          <select className="os-ui-input" value={sound} disabled={busy} onChange={event => { preview.stop(); setSound(event.target.value); }}>
            {song && <option value="">{t('Instagram song')}: {song.title}</option>}
            {!song && <option value="">{t('Match the template')} ({t(REEL_SOUNDS.find(item => item.id === template.sound)!.label)})</option>}
            {REEL_SOUNDS.map(item => <option key={item.id} value={item.id}>{t(item.label)}</option>)}
            {songs.map(song => <option key={song.id} value={`song:${song.id}`}>{song.displayName}</option>)}
            <option value="none">{t('No music')}</option>
          </select></label>
        <label title={t('The colour and detail of the whole reel.')}>{t('Look')}
          <select className="os-ui-input" value={look} disabled={busy} onChange={event => setLook(event.target.value)}>
            <option value="">{t('Match the template')}</option>
            {VISUAL_EFFECT_PRESETS.map(item => <option key={item.id} value={item.id} title={t(item.description)}>{t(item.label)}</option>)}
          </select></label>
      </div>
      <div className="reel-studio__row">
        {soundId && !sound.startsWith('song:') && sound !== 'none' && <Button size="sm" disabled={busy} aria-pressed={preview.playing === soundId} onClick={() => preview.toggle(soundId)}>{t(preview.playing === soundId ? 'Stop' : 'Listen')}</Button>}
        <Button size="sm" disabled={busy || editor.isBusy} title={t('Use a song from this computer. Only post music you may use.')} onClick={() => void addSong()}>{t('Add your own song…')}</Button>
      </div>
      <div className="reel-template__hooks" aria-label={t('Ideas for the opening words')} role="group">
        <span>{t('Ideas')}:</span>
        {template.hooks.map(line => { const text = filled(line); return <Button key={line} size="sm" variant="ghost" disabled={busy} onClick={() => setHook(line.includes('{seconds}') ? '' : text)}>{text.replaceAll('\n', ' ')}</Button>; })}
      </div>
    </section>

    <section aria-labelledby="reel-step-make" className="reel-make">
      <h2 id="reel-step-make"><span aria-hidden="true">4</span>{t('Make the reel')}</h2>
      <p>{single && !modelReady ? t('No model is needed. The reps are found from the movement itself.')
        : modelReady ? t(template.finds === 'reps' ? '{model} looks at still pictures from each clip to tell people apart and find their best moments. Everything else happens on this computer.' : '{model} watches still pictures from each clip to find its best moment. Everything else happens on this computer.', { model: localChatRuntime === 'claude-code' ? 'Claude' : selectedModel.label })
        : !needsModel(template) ? t('No model is chosen, so each clip counts as a different person. Choose a model in chat to tell people apart.') : null}</p>
      <div className="reel-studio__row">
        <Button variant="primary" disabled={busy || editor.isBusy || !!missing} title={missing || t('Saves the reel as a new edit. Your clips and current edit stay as they are.')} onClick={() => void make()}>{t(busy && !fromWish ? 'Making your reel…' : 'Make reel')}</Button>
        {!fromWish && cancelButton}
        {missing && <span>{missing}</span>}
      </div>
      {!fromWish && outcomeView}
    </section>
  </div>;
}
