import { useEffect, useMemo, useState, type DragEvent, type ReactElement } from 'react';
import { planRemoval, type PeopleJob, type PeopleScan, type RemovalChoice } from '../../shared/peopleRemoval';
import { Button } from '../components/ui';
import { formatDuration } from './format';
import { useI18n } from './i18n';
import { VideoResultActions, type OpenVideoResult } from './VideoResultActions';
import type { TimelineEditorController } from './editor/useTimelineEditor';
import './reelTemplateStudio.css';
import './peopleStudio.css';

const STAGES: Record<PeopleJob['stage'], string> = { looking: 'Looking for faces…', grouping: 'Working out who is who…', cutting: 'Cutting the videos…', saving: 'Saving the new edit…' };
/** What belongs to a project outlives this page, so leaving and coming back finds it. */
type Remembered = { readonly jobId?: string | undefined; readonly scan?: PeopleScan | undefined; /** Who goes, for each clip. */ readonly chosen: Readonly<Record<string, readonly string[]>>; readonly background: boolean; readonly doubtful: boolean };
const remembered = new Map<string, Remembered>();
const FRESH: Remembered = { chosen: {}, background: true, doubtful: true };

const lengthOf = (ranges: readonly { readonly startMs: number; readonly endMs: number }[]): number => ranges.reduce((sum, range) => sum + range.endMs - range.startMs, 0);

/** Somebody in one clip, or in all of them. */
function PersonCard({ name, pictures, where, chosen, disabled, about, onToggle }: { readonly name: string; readonly pictures: readonly string[]; readonly where: string; readonly chosen: boolean; readonly disabled: boolean; readonly about: string; readonly onToggle: () => void }): ReactElement {
  const { t } = useI18n();
  const [first, ...others] = pictures, action = t(chosen ? 'Keep {name} in {where}' : 'Remove {name} from {where}', { name, where });
  return <button type="button" className="person-card" aria-pressed={chosen} disabled={disabled} onClick={onToggle}
    aria-label={action} title={action}>
    <span className="person-card__face">{first ? <img src={first} alt="" /> : <b>?</b>}</span>
    {others.length > 0 && <span className="person-card__more">{others.map(picture => <img key={picture} src={picture} alt="" />)}</span>}
    <strong>{chosen ? t('Will be removed') : name}</strong>
    <small>{about}</small>
  </button>;
}

export function PeopleStudio({ editor, disabled = false, onOpenResult, onMakeReel }: { readonly editor: TimelineEditorController; readonly disabled?: boolean; readonly onOpenResult: OpenVideoResult; readonly onMakeReel: (projectId: string) => void }): ReactElement {
  const { t } = useI18n();
  const project = editor.project, projectId = project?.id ?? '', footage = useMemo(() => (project?.assets ?? []).filter(asset => asset.kind !== 'audio'), [project?.assets]);
  const [state, setState] = useState<Remembered>(() => remembered.get(projectId) ?? FRESH);
  const [job, setJob] = useState<PeopleJob | null>(null), [error, setError] = useState(''), [starting, setStarting] = useState(false), [stopping, setStopping] = useState(false), [adding, setAdding] = useState(false), [dropping, setDropping] = useState(false);
  const change = (next: Partial<Remembered>): void => setState(current => { const changed = { ...current, ...next }; if (projectId) remembered.set(projectId, changed); return changed; });
  const { chosen, background, doubtful, jobId } = state;
  // Files that came or went since the search are not in it.
  const scan = state.scan && state.scan.clips.length === footage.length && state.scan.clips.every(clip => footage.some(asset => asset.id === clip.assetId)) ? state.scan : undefined;

  useEffect(() => {
    if (!jobId) return;
    let active = true, timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async (): Promise<void> => {
      let again = true;
      try {
        const response = await window.videoTool.peopleGet(jobId);
        if (!active) return;
        if (response.ok) {
          setJob(response.value);
          again = response.value.state === 'running';
          if (response.value.scan) change({ scan: response.value.scan, chosen: {} });
          if (response.value.result) void editor.refreshProjects();
        } else { again = false; setJob(null); setError(response.error.message); }
        if (!again) { change({ jobId: undefined }); setStopping(false); }
      } catch { /* The next look can still find it. */ }
      if (active && again) timer = setTimeout(() => void poll(), 500);
    };
    void poll();
    return () => { active = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the running job decides when to look again
  }, [jobId]);

  const running = job?.state === 'running' || jobId !== undefined, busy = running || starting || adding || disabled || editor.isBusy;
  const start = async (ask: () => ReturnType<typeof window.videoTool.peopleScan>): Promise<void> => {
    setStarting(true); setError(''); setJob(null);
    try {
      if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) { setError(t('The current edit could not be saved, so nothing was started.')); return; }
      const response = await ask();
      if (response.ok) { setJob(response.value); change({ jobId: response.value.id }); } else setError(response.error.message);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setStarting(false); }
  };
  const add = async (files?: readonly File[]): Promise<void> => {
    setAdding(true); setError('');
    try { if (!await (files ? editor.importAssets(undefined, { files }) : editor.importAssets(['video']))) throw new Error('refused'); }
    catch { setError(t('The files could not be added.')); } finally { setAdding(false); }
  };
  const drop = (event: DragEvent): void => {
    event.preventDefault(); setDropping(false);
    if (!busy && event.dataTransfer.files.length > 0) void add([...event.dataTransfer.files]);
  };

  const choice = useMemo((): RemovalChoice => ({ clips: Object.entries(chosen).filter(([, people]) => people.length > 0).map(([assetId, people]) => ({ assetId, people })), background, doubtful }), [chosen, background, doubtful]);
  const nobody = choice.clips.length === 0, plan = useMemo(() => scan && !nobody ? planRemoval(scan, choice) : null, [scan, nobody, choice]);
  const clips = scan ? scan.clips.map((clip, index) => ({ clip, plan: plan?.[index], people: scan.people.map((person, place) => ({ person, name: t('Person {number}', { number: place + 1 }), seen: person.stretches.filter(stretch => stretch.clip === index && stretch.sure), picture: person.looks.find(look => look.clip === index)?.picture ?? person.pictures[0] })).filter(item => item.seen.length > 0) })) : [];
  const videos = clips.filter(item => item.clip.durationMs !== null), withFaces = clips.filter(item => item.people.length > 0), faceless = clips.filter(item => item.people.length === 0);
  const toggle = (assetId: string, id: string): void => { const now = chosen[assetId] ?? []; change({ chosen: { ...chosen, [assetId]: now.includes(id) ? now.filter(item => item !== id) : [...now, id] } }); };
  /** Everywhere they are seen, or nowhere. */
  const toggleAll = (id: string, remove: boolean): void => change({ chosen: { ...chosen, ...Object.fromEntries(clips.filter(item => item.people.some(({ person }) => person.id === id)).map(({ clip }) => { const others = (chosen[clip.assetId] ?? []).filter(item => item !== id); return [clip.assetId, remove ? [...others, id] : others]; })) } });
  const total = videos.reduce((sum, { clip }) => sum + clip.durationMs!, 0), cut = videos.reduce((sum, item) => sum + lengthOf(item.plan?.cuts ?? []), 0);
  const photos = plan ? plan.filter((item, index) => item.cuts.length > 0 && scan!.clips[index]!.durationMs === null).length : 0;
  const nothing = !!plan && plan.every(item => item.cuts.length === 0), everything = !!plan && plan.every(item => item.kept.length === 0);
  const unread = footage.find(asset => !asset.metadata), broken = unread && editor.metadataProbeFailuresByAssetId[unread.id] !== undefined;
  const missing = footage.length === 0 ? t('Add your videos first.') : broken ? t('{name} cannot be read. Take it out or choose another file.', { name: unread.displayName }) : unread ? t('Reading your files…') : '';
  const blocked = nobody ? t('Choose at least one person.') : nothing ? t('With these settings there is nothing to cut.') : everything ? t('These people are in all of your footage, so nothing would be left.') : '';
  const result = job?.state === 'done' ? job.result : undefined;
  const cancel = running && <Button size="sm" disabled={stopping || !jobId} onClick={() => { setStopping(true); void window.videoTool.peopleCancel(jobId!).catch(() => setStopping(false)); }}>{t(stopping ? 'Stopping…' : 'Cancel')}</Button>;
  const progress = running && job && <div className="reel-progress" role="status"><span>{t(STAGES[job.stage])}</span><progress max={100} {...(job.percent === undefined ? {} : { value: job.percent })} aria-label={t(STAGES[job.stage])} /></div>;
  const removing = job?.kind === 'remove';

  return <div className="reel-studio people-studio">
    <section className="reel-drop reel-draft" aria-labelledby="people-find" data-dropping={dropping || undefined} onDrop={drop}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDropping(true); } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); }}>
      <h2 id="people-find"><span aria-hidden="true">1</span>{t('Find the people')}</h2>
      <p>{t('Do this first, before making a reel or shorts. OpenScene looks for faces in all your videos and photos, and for each one you choose who should not be in it. It happens on this computer, without a model, and nothing is sent anywhere.')}</p>
      <div className="reel-studio__row">
        <Button variant={footage.length === 0 ? 'primary' : 'default'} disabled={busy} title={t('Choose videos from this computer. You can also drop them here.')} onClick={() => void add()}>{t('Add videos…')}</Button>
        <Button variant={footage.length > 0 && !scan ? 'primary' : 'default'} disabled={busy || !!missing} title={missing || t('Looks at every video and photo of this project.')} onClick={() => void start(() => window.videoTool.peopleScan({ projectId }))}>{t(scan ? 'Search again' : 'Find people')}</Button>
        {running && !removing && cancel}
        <span>{adding ? t('Adding your files…') : missing || t(footage.length === 1 ? 'Looks at 1 file.' : 'Looks at {count} files. You choose for each one.', { count: footage.length })}</span>
      </div>
      {!removing && progress}
      {job?.state === 'cancelled' && <p role="status">{t('Cancelled. Nothing was changed.')}</p>}
      {state.scan && !scan && !running && <p role="status">{t('Your files have changed since the last search. Find the people again.')}</p>}
    </section>

    {scan && scan.people.length === 0 && <p role="status">{t('No faces were found that can be told apart, so there is nobody to remove.')}</p>}
    {scan && scan.people.length > 0 && <>
      <section aria-labelledby="people-choose">
        <h2 id="people-choose"><span aria-hidden="true">2</span>{t('Who should go from each video?')}</h2>
        <p>{t('Every video has its own choice. Click a person to remove them from that video only. In the others they stay. If the same person is shown twice in a video, click both.')}</p>
        <ul className="people-videos">{withFaces.map(({ clip, plan: item, people }) => {
          const cuts = item?.cuts ?? [], photo = clip.durationMs === null;
          return <li key={clip.assetId} className="people-video">
            <div className="people-video__head"><strong><bdi title={clip.name}>{clip.name}</bdi></strong>
              <small>{cuts.length === 0 ? t((chosen[clip.assetId] ?? []).length > 0 ? 'Nothing to cut with these settings' : 'Stays as it is') : item!.kept.length === 0 ? t('All of it goes') : t('{left} of {total} stays', { left: formatDuration(lengthOf(item!.kept)), total: formatDuration(clip.durationMs!) })}</small></div>
            {!photo && <span className="people-bar" role="img" aria-label={t('{cut} of {total} is cut', { cut: formatDuration(lengthOf(cuts)), total: formatDuration(clip.durationMs!) })}>
              {cuts.map(range => <i key={range.startMs} style={{ insetInlineStart: `${range.startMs / clip.durationMs! * 100}%`, inlineSize: `${(range.endMs - range.startMs) / clip.durationMs! * 100}%` }} />)}</span>}
            <div className="people-grid" role="group" aria-label={t('People in {name}', { name: clip.name })}>{people.map(({ person, name, seen, picture }) =>
              <PersonCard key={person.id} name={name} where={clip.name} pictures={picture ? [picture] : []} chosen={(chosen[clip.assetId] ?? []).includes(person.id)} disabled={busy} about={photo ? t('In this photo') : lengthOf(seen) < 1_000 ? t('Seen briefly') : t('Seen for {time}', { time: formatDuration(lengthOf(seen)) })} onToggle={() => toggle(clip.assetId, person.id)} />)}</div>
          </li>;
        })}</ul>
        {faceless.length > 0 && <p>{t('Nobody was recognised in these, so they stay as they are')}: {faceless.map(({ clip }) => clip.name).join(', ')}</p>}
        {withFaces.length > 1 && <details className="people-all"><summary title={t('A shortcut for somebody who should not be in any video.')}>{t('Remove somebody from all videos at once')}</summary>
          <div className="people-grid" role="group" aria-label={t('Remove somebody from all videos at once')}>{scan.people.map((person, index) => {
            const places = withFaces.filter(item => item.people.some(other => other.person.id === person.id)), all = places.every(({ clip }) => chosen[clip.assetId]?.includes(person.id));
            return <PersonCard key={person.id} name={t('Person {number}', { number: index + 1 })} where={t('all videos')} pictures={person.pictures} chosen={all} disabled={busy} about={t(places.length === 1 ? 'In 1 clip, {time}' : 'In {count} clips, {time}', { count: places.length, time: formatDuration(lengthOf(person.stretches.filter(stretch => stretch.sure))) })} onToggle={() => toggleAll(person.id, !all)} />;
          })}</div></details>}
        {scan.notes.map(note => <p key={note}>{t(note)}</p>)}
      </section>

      <section aria-labelledby="people-settings">
        <h2 id="people-settings"><span aria-hidden="true">3</span>{t('What counts?')}</h2>
        <p>{t('Only faces count. A back, an arm or their clothes stay in the video.')}</p>
        <div className="people-options" role="radiogroup" aria-label={t('Their face in the background')}>
          {([[true, 'Cut background faces too', 'Their face never shows, also not small and far away.'], [false, 'Keep background faces', 'Only cuts where their face is close enough to notice. More of your footage stays.']] as const).map(([value, label, about]) =>
            <button key={label} type="button" role="radio" className="people-option" aria-checked={background === value} disabled={busy} onClick={() => change({ background: value })}><strong>{t(label)}</strong><small>{t(about)}</small></button>)}
        </div>
        <label className="people-check"><input type="checkbox" checked={doubtful} disabled={busy} onChange={event => change({ doubtful: event.target.checked })} />
          <span>{t('Also cut faces that may be theirs')}<small>{t('Blurred or from the side, so it is not certain. Turn this off if too much is cut.')}</small></span></label>
      </section>

      <section aria-labelledby="people-cut" className="reel-make">
        <h2 id="people-cut"><span aria-hidden="true">4</span>{t('Cut them out')}</h2>
        {plan && <p role="status">{t('{cut} of {total} goes, {left} stays.', { cut: formatDuration(cut), total: formatDuration(total), left: formatDuration(total - cut) })}{photos > 0 && ` ${t(photos === 1 ? '1 photo goes.' : '{count} photos go.', { count: photos })}`}</p>}
        <div className="reel-studio__row">
          <Button variant="primary" disabled={busy || !!blocked} title={blocked || t('Saves a new edit with new files. Your originals and the current edit stay as they are.')} onClick={() => void start(() => window.videoTool.peopleRemove({ scanId: scan.id, choice }))}>{t(running && removing ? 'Cutting…' : 'Cut them out')}</Button>
          {running && removing && cancel}
          {blocked && <span>{blocked}</span>}
        </div>
        {removing && progress}
      </section>
    </>}

    {result && <article className="reel-result" role="status">
      <strong>{t('Ready')}: {result.name}</strong>
      <p>{t('{cut} was cut, {left} is left. The new edit has the cleaned videos, and the ones you did not choose anybody in as they were. Watch it once before you post.', { cut: formatDuration(result.cutMs), left: formatDuration(result.keptMs) })}</p>
      {result.leftOut.length > 0 && <p>{t('Left out completely')}: {result.leftOut.join(', ')}</p>}
      <div className="reel-studio__row"><Button variant="primary" disabled={disabled || editor.isBusy} title={t('Opens the new edit on the Make a reel page.')} onClick={() => onMakeReel(result.projectId)}>{t('Make a reel from it')}</Button></div>
      <VideoResultActions projectId={result.projectId} onOpen={onOpenResult} disabled={disabled || editor.isBusy} />
    </article>}
    {(error || job?.state === 'failed') && <p role="alert">{t(error || job?.error || 'The new edit could not be made. Nothing was changed.')}</p>}
  </div>;
}
