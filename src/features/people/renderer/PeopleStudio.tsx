import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactElement } from 'react';
import { joinRanges, rangesLength } from '../../../shared/leftOut';
import { choosesNobody, FRESH_CHOICE, planLengths, planPeople, type FoundPerson, type PeopleApplied, type PeopleChoice, type PeopleJob, type PeopleMemory, type PeopleScan } from '../shared/peopleRemoval';
import type { ApiResponse } from '../../../shared/models';
import { Button } from '../../../renderer/components/ui';
import { formatDuration } from '../../../renderer/src/format';
import { useI18n } from '../../../renderer/src/i18n';
import type { TimelineEditorController } from '../../../renderer/src/editor/useTimelineEditor';
import '../../reels/renderer/reelTemplateStudio.css';
import './peopleStudio.css';

const STAGES: Record<PeopleJob['stage'], string> = { looking: 'Looking for people…', grouping: 'Working out who is who…' };
/** Leaving the page and coming back finds what was not applied yet. The rest is kept with the project. */
type Remembered = { readonly jobId?: string | undefined; readonly scan?: PeopleScan | undefined; readonly choice: PeopleChoice; /** The choice as it was applied last. */ readonly applied?: PeopleChoice | undefined };
const remembered = new Map<string, Remembered>();
const FRESH: Remembered = { choice: FRESH_CHOICE };
const PERSON_ACTIONS = { without: ['Remove {name} from {where}', 'Keep {name} in {where}', 'Will be removed'], only: ['Make the video with {name}', 'Make the video without {name}', 'In the video'] } as const;

/** How long somebody is in one clip, with or without their face showing. */
const seenIn = (person: FoundPerson, clip?: number): number => {
  const places = [...person.stays, ...person.stretches.filter(stretch => stretch.sure)].filter(range => clip === undefined || range.clip === clip);
  return [...new Set(places.map(range => range.clip))].reduce((sum, index) => sum + rangesLength(joinRanges(places.filter(range => range.clip === index))), 0);
};
const isSeenIn = (person: FoundPerson, clip: number): boolean => [...person.stays, ...person.stretches.filter(stretch => stretch.sure)].some(range => range.clip === clip);

/** Somebody in one clip, or in all of them. */
function PersonCard({ name, pictures, where, mode, chosen, disabled, about, onToggle }: { readonly name: string; readonly pictures: readonly string[]; readonly where: string; readonly mode: PeopleChoice['mode']; readonly chosen: boolean; readonly disabled: boolean; readonly about: string; readonly onToggle: () => void }): ReactElement {
  const { t } = useI18n();
  const [first, ...others] = pictures, [choose, undo, label] = PERSON_ACTIONS[mode], action = t(chosen ? undo : choose, { name, where });
  return <button type="button" className="person-card" data-mode={mode} aria-pressed={chosen} disabled={disabled} onClick={onToggle}
    aria-label={action} title={action}>
    <span className="person-card__face">{first ? <img src={first} alt="" /> : <b>?</b>}</span>
    {others.length > 0 && <span className="person-card__more">{others.map(picture => <img key={picture} src={picture} alt="" />)}</span>}
    <strong>{chosen ? t(label) : name}</strong>
    <small>{about}</small>
  </button>;
}

export function PeopleStudio({ editor, disabled = false, onMakeReel }: { readonly editor: TimelineEditorController; readonly disabled?: boolean; readonly onMakeReel: (projectId: string) => void }): ReactElement {
  const { t } = useI18n();
  const project = editor.project, projectId = project?.id ?? '', footage = useMemo(() => (project?.assets ?? []).filter(asset => asset.kind !== 'audio'), [project?.assets]);
  const [state, setState] = useState<Remembered>(() => remembered.get(projectId) ?? FRESH);
  const [job, setJob] = useState<PeopleJob | null>(null), [error, setError] = useState(''), [done, setDone] = useState(''), [working, setWorking] = useState(false), [stopping, setStopping] = useState(false), [adding, setAdding] = useState(false), [dropping, setDropping] = useState(false);
  const change = (next: Partial<Remembered>): void => setState(current => { const changed = { ...current, ...next }; if (projectId) remembered.set(projectId, changed); return changed; });
  const { choice, jobId, scan: whole, applied } = state, { mode } = choice;
  const marked = footage.some(asset => asset.leftOut?.length);
  const choose = (next: Partial<PeopleChoice>): void => { setDone(''); change({ choice: { ...choice, ...next } }); };
  const take = (memory: PeopleMemory | null): void => { if (memory) change({ scan: memory.scan, choice: memory.choice }); };

  const asked = useRef('');
  useEffect(() => {
    // Files added on this page can start a project of their own.
    if (!projectId || asked.current === projectId) return;
    asked.current = projectId;
    const known = remembered.get(projectId);
    if (known) { setState(known); return; }
    setState(FRESH);
    void window.videoTool.peopleMemory({ projectId }).then(response => {
      if (asked.current !== projectId || remembered.has(projectId) || !response.ok || !response.value) return;
      change({ scan: response.value.scan, choice: response.value.choice, ...(marked ? { applied: response.value.choice } : {}) });
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each project
  }, [projectId]);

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
          // The marks of an earlier choice stay until it is applied again, now with what this search found.
          if (response.value.memory) { take(response.value.memory); change({ applied: undefined }); }
        } else { again = false; setJob(null); setError(response.error.message); }
        if (!again) { change({ jobId: undefined }); setStopping(false); }
      } catch { /* The next look can still find it. */ }
      if (active && again) timer = setTimeout(() => void poll(), 500);
    };
    void poll();
    return () => { active = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the running job decides when to look again
  }, [jobId]);

  const running = job?.state === 'running' || jobId !== undefined, busy = running || working || adding || disabled || editor.isBusy;
  /** The page changes the saved project, so what is not saved yet goes first. */
  const run = async (work: () => Promise<string | null>): Promise<void> => {
    setWorking(true); setError(''); setDone('');
    try {
      if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) { setError(t('The current edit could not be saved, so nothing was started.')); return; }
      const problem = await work();
      if (problem) setError(problem);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setWorking(false); }
  };
  const search = (): Promise<void> => { setJob(null); return run(async () => {
    const response = await window.videoTool.peopleScan({ projectId });
    if (!response.ok) return response.error.message;
    setJob(response.value); change({ jobId: response.value.id });
    return null;
  }); };
  const mark = (ask: () => Promise<ApiResponse<PeopleApplied>>, used: PeopleChoice | undefined, message: (applied: PeopleApplied) => string): Promise<void> => run(async () => {
    const response = await ask();
    if (!response.ok) return response.error.message;
    editor.mergeAssetsIntoProject(response.value.projectId, response.value.assets);
    change({ applied: used }); setDone(message(response.value));
    return null;
  });
  const add = async (files?: readonly File[]): Promise<void> => {
    setAdding(true); setError('');
    try { if (!await (files ? editor.importAssets(undefined, { files }) : editor.importAssets(['video']))) throw new Error('refused'); }
    catch { setError(t('The files could not be added.')); } finally { setAdding(false); }
  };
  const drop = (event: DragEvent): void => {
    event.preventDefault(); setDropping(false);
    if (!busy && event.dataTransfer.files.length > 0) void add([...event.dataTransfer.files]);
  };

  // Files that were taken out of the project since the search are not shown. New ones have to be searched first.
  const clips = useMemo(() => {
    if (!whole) return [];
    const plan = planPeople(whole, choice);
    return whole.clips.flatMap((clip, index) => footage.some(asset => asset.id === clip.assetId) ? [{ clip, index, plan: plan[index]!, people: whole.people.map((person, place) => ({ person, name: t('Person {number}', { number: place + 1 }), picture: person.looks.find(look => look.clip === index)?.picture ?? person.pictures[0] })).filter(item => isSeenIn(item.person, index)) }] : []);
  }, [whole, choice, footage, t]);
  const scan = whole && clips.length > 0 ? whole : undefined, unsearched = scan ? footage.filter(asset => !scan.clips.some(clip => clip.assetId === asset.id)) : [];
  const chosenIn = (assetId: string): readonly string[] => choice.clips.find(clip => clip.assetId === assetId)?.people ?? [];
  const toggled = (people: readonly string[], id: string, on = !people.includes(id)): readonly string[] => on ? [...people.filter(item => item !== id), id] : people.filter(item => item !== id);
  const inClips = (assetIds: readonly string[], id: string, on?: boolean): void => choose({ clips: [...choice.clips.filter(clip => !assetIds.includes(clip.assetId)), ...assetIds.map(assetId => ({ assetId, people: toggled(chosenIn(assetId), id, on) }))].filter(clip => clip.people.length > 0) });
  const withFaces = clips.filter(item => item.people.length > 0), faceless = clips.filter(item => item.people.length === 0), shown = mode === 'only' ? clips : withFaces;
  const nobody = choosesNobody(choice), lengths = planLengths({ clips: clips.map(item => item.clip) }, clips.map(item => item.plan)), total = lengths.cutMs + lengths.keptMs;
  const photos = clips.filter(item => item.clip.durationMs === null && item.plan.cuts.length > 0).length;
  const nothing = !nobody && clips.every(item => item.plan.cuts.length === 0), everything = !nobody && clips.length > 0 && clips.every(item => item.plan.kept.length === 0);
  const unread = footage.find(asset => !asset.metadata), broken = unread && editor.metadataProbeFailuresByAssetId[unread.id] !== undefined;
  const missing = footage.length === 0 ? t('Add your videos first.') : broken ? t('{name} cannot be read. Take it out or choose another file.', { name: unread.displayName }) : unread ? t('Reading your files…') : '';
  const blocked = nobody ? t('Choose at least one person.') : everything ? t(mode === 'only' ? 'They are never by themselves long enough. Keep moments with others in them, or choose more people.' : 'These people are in all of your footage, so nothing would be left.') : nothing ? t('With these settings there is nothing to leave out.') : '';
  const same = applied !== undefined && marked && JSON.stringify(applied) === JSON.stringify(choice);
  const cancel = running && <Button size="sm" disabled={stopping || !jobId} onClick={() => { setStopping(true); void window.videoTool.peopleCancel(jobId!).catch(() => setStopping(false)); }}>{t(stopping ? 'Stopping…' : 'Cancel')}</Button>;
  const options = <T extends string>(label: string, value: T, choices: readonly (readonly [T, string, string])[], onChoose: (value: T) => void): ReactElement => <div className="people-options" role="radiogroup" aria-label={t(label)}>
    {choices.map(([id, name, about]) => <button key={id} type="button" role="radio" className="people-option" aria-checked={value === id} disabled={busy} onClick={() => onChoose(id)}><strong>{t(name)}</strong><small>{t(about)}</small></button>)}
  </div>;
  const check = (checked: boolean, label: string, about: string, onChange: (checked: boolean) => void): ReactElement => <label className="people-check"><input type="checkbox" checked={checked} disabled={busy} onChange={event => onChange(event.target.checked)} />
    <span>{t(label)}<small>{t(about)}</small></span></label>;

  return <div className="reel-studio people-studio">
    <section className="reel-drop reel-draft" aria-labelledby="people-find" data-dropping={dropping || undefined} onDrop={drop}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDropping(true); } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); }}>
      <h2 id="people-find"><span aria-hidden="true">1</span>{t('Find the people')}</h2>
      <p>{t('Do this first, before making a reel or shorts. OpenScene looks for people in all your videos and photos, then you choose who may be seen. It happens on this computer, without a model, and nothing is sent anywhere.')}</p>
      <div className="reel-studio__row">
        <Button variant={footage.length === 0 ? 'primary' : 'default'} disabled={busy} title={t('Choose videos from this computer. You can also drop them here.')} onClick={() => void add()}>{t('Add videos…')}</Button>
        <Button variant={footage.length > 0 && (!scan || unsearched.length > 0) ? 'primary' : 'default'} disabled={busy || !!missing} title={missing || t('Looks at every video and photo of this project.')} onClick={() => void search()}>{t(scan ? 'Search again' : 'Find people')}</Button>
        {cancel}
        <span>{adding ? t('Adding your files…') : missing || (footage.length === 1 ? t('Looks at 1 file.') : t('Looks at {count} files.', { count: footage.length }))}</span>
      </div>
      {running && job && <div className="reel-progress" role="status"><span>{t(STAGES[job.stage])}</span><progress max={100} {...(job.percent === undefined ? {} : { value: job.percent })} aria-label={t(STAGES[job.stage])} /></div>}
      {job?.state === 'cancelled' && <p role="status">{t('Cancelled. Nothing was changed.')}</p>}
      {unsearched.length > 0 && !running && <p role="status" className="people-warning">{t('Added after the search, so everybody can still be seen in these. Press Search again to include them')}: {unsearched.map(asset => asset.displayName).join(', ')}</p>}
    </section>

    {scan && scan.people.length === 0 && <p role="status">{t('No faces were found that can be told apart, so there is nobody to choose.')}</p>}
    {scan && scan.people.length > 0 && <>
      <section aria-labelledby="people-choose">
        <h2 id="people-choose"><span aria-hidden="true">2</span>{t('Who may be seen?')}</h2>
        {options('What do you want to do?', mode, [['without', 'Take people out', 'Choose who goes, separately for each video.'], ['only', 'Only these people', 'Choose who the video is about. Only their moments stay.']], value => choose({ mode: value }))}
        <p>{t(mode === 'only' ? 'Click everybody who should be in it. If the same person is shown twice, click both.' : 'Every video has its own choice. Click a person to remove them from that video only. In the others they stay. If the same person is shown twice in a video, click both.')}</p>
        {mode === 'only' && <>
          <div className="people-grid" role="group" aria-label={t('Only these people')}>{scan.people.map((person, index) => { const count = clips.filter(item => isSeenIn(person, item.index)).length;
            return count > 0 && <PersonCard key={person.id} mode={mode} name={t('Person {number}', { number: index + 1 })} where="" pictures={person.pictures} chosen={choice.people.includes(person.id)} disabled={busy} about={t(count === 1 ? 'In 1 clip, {time}' : 'In {count} clips, {time}', { count, time: formatDuration(seenIn(person)) })} onToggle={() => choose({ people: toggled(choice.people, person.id) })} />; })}</div>
          {check(choice.withOthers, 'Keep moments with others in them too', 'Off: only when nobody else is close to the camera. People small in the background stay either way.', withOthers => choose({ withOthers }))}
        </>}
        <ul className="people-videos">{shown.map(({ clip, index, plan, people }) => {
          const photo = clip.durationMs === null, cuts = nobody ? [] : plan.cuts, chosen = chosenIn(clip.assetId), untouched = mode === 'only' ? nobody : chosen.length === 0;
          return <li key={clip.assetId} className="people-video">
            <div className="people-video__head"><strong><bdi title={clip.name}>{clip.name}</bdi></strong>
              <small>{untouched ? t('Stays as it is') : cuts.length === 0 ? t(mode === 'only' ? 'All of it stays' : 'Nothing to leave out with these settings') : plan.kept.length === 0 ? t(mode === 'only' ? 'Not used' : 'All of it goes') : t('{left} of {total} stays', { left: formatDuration(rangesLength(plan.kept)), total: formatDuration(clip.durationMs!) })}</small></div>
            {!photo && <span className="people-bar" role="img" aria-label={t('{cut} of {total} is left out', { cut: formatDuration(rangesLength(cuts)), total: formatDuration(clip.durationMs!) })} title={t('Green stays, red is left out.')}>
              {cuts.map(range => <i key={range.startMs} style={{ insetInlineStart: `${range.startMs / clip.durationMs! * 100}%`, inlineSize: `${(range.endMs - range.startMs) / clip.durationMs! * 100}%` }} />)}</span>}
            {mode === 'without' && <div className="people-grid" role="group" aria-label={t('People in {name}', { name: clip.name })}>{people.map(({ person, name, picture }) =>
              <PersonCard key={person.id} mode={mode} name={name} where={clip.name} pictures={picture ? [picture] : []} chosen={chosen.includes(person.id)} disabled={busy} about={photo ? t('In this photo') : seenIn(person, index) < 1_000 ? t('Seen briefly') : t('Seen for {time}', { time: formatDuration(seenIn(person, index)) })} onToggle={() => inClips([clip.assetId], person.id)} />)}</div>}
          </li>;
        })}</ul>
        {mode === 'without' && faceless.length > 0 && <p>{t('Nobody was recognised in these, so they stay as they are')}: {faceless.map(({ clip }) => clip.name).join(', ')}</p>}
        {mode === 'without' && withFaces.length > 1 && <details className="people-all"><summary title={t('A shortcut for somebody who should not be in any video.')}>{t('Remove somebody from all videos at once')}</summary>
          <div className="people-grid" role="group" aria-label={t('Remove somebody from all videos at once')}>{scan.people.map((person, index) => {
            const places = withFaces.filter(item => isSeenIn(person, item.index)), all = places.length > 0 && places.every(({ clip }) => chosenIn(clip.assetId).includes(person.id));
            return places.length > 0 && <PersonCard key={person.id} mode={mode} name={t('Person {number}', { number: index + 1 })} where={t('all videos')} pictures={person.pictures} chosen={all} disabled={busy} about={t(places.length === 1 ? 'In 1 clip, {time}' : 'In {count} clips, {time}', { count: places.length, time: formatDuration(seenIn(person)) })} onToggle={() => inClips(places.map(item => item.clip.assetId), person.id, !all)} />;
          })}</div></details>}
        {scan.notes.map(note => <p key={note}>{t(note)}</p>)}
      </section>

      {(mode === 'without' || !choice.withOthers) && <section aria-labelledby="people-settings">
        <h2 id="people-settings"><span aria-hidden="true">3</span>{t(mode === 'only' ? 'When does somebody else count?' : 'What counts?')}</h2>
        {options('How much is left out', choice.whole ? 'whole' : 'face', [['whole', 'Their whole time in the picture', 'From when they come in until they leave, also with their face turned away. Gives few, clean cuts.'], ['face', 'Only while their face shows', 'Their back, arms and clothes may stay. Keeps more footage, but cuts more often.']], value => choose({ whole: value === 'whole' }))}
        {mode === 'without' && options('Them in the background', choice.background ? 'all' : 'close', [['all', 'Leave them out in the background too', 'Also where they are small and far away.'], ['close', 'Keep them in the background', 'Only leaves out where they are close enough to notice. More of your footage stays.']], value => choose({ background: value === 'all' }))}
        {check(choice.doubtful, 'Also where it may be them', 'Blurred or turned away, so it is not certain. Turn this on if you still see them somewhere.', doubtful => choose({ doubtful }))}
      </section>}

      <section aria-labelledby="people-apply" className="reel-make">
        <h2 id="people-apply"><span aria-hidden="true">{mode === 'only' && choice.withOthers ? 3 : 4}</span>{t('Leave the rest out')}</h2>
        <p>{t('Your videos stay whole. OpenScene only remembers which parts to skip: the timeline shows them striped, playing jumps over them, reels and shorts do not use them, and they are cut when you export. You can change this at any time.')}</p>
        {!nobody && <p role="status">{t('{cut} of {total} is left out, {left} stays.', { cut: formatDuration(lengths.cutMs), total: formatDuration(total), left: formatDuration(lengths.keptMs) })}{photos > 0 && ` ${t(photos === 1 ? '1 photo is left out.' : '{count} photos are left out.', { count: photos })}`}</p>}
        <div className="reel-studio__row">
          <Button variant="primary" disabled={busy || !!blocked || same} title={blocked || t(same ? 'This choice is already in use.' : 'Nothing is cut now. The files stay as they are.')} onClick={() => void mark(() => window.videoTool.peopleApply({ projectId, scanId: scan.id, choice, unsearched: unsearched.map(asset => asset.id) }), choice, ({ cutMs, keptMs }) => t('Done. {cut} is left out, {left} stays. Watch it once before you post.', { cut: formatDuration(cutMs), left: formatDuration(keptMs) }))}>{t(same ? 'In use' : marked ? 'Use this choice instead' : 'Leave these parts out')}</Button>
          {blocked && <span>{blocked}</span>}
        </div>
      </section>
    </>}

    {marked && <article className="reel-result">
      <strong>{t('Parts of your videos are left out')}</strong>
      <p>{t('{left} of {total} is used.', { left: formatDuration(footage.reduce((sum, asset) => sum + (asset.kind === 'video' ? (asset.metadata?.durationMs ?? 0) - rangesLength(asset.leftOut ?? []) : 0), 0)), total: formatDuration(footage.reduce((sum, asset) => sum + (asset.kind === 'video' ? asset.metadata?.durationMs ?? 0 : 0), 0)) })}</p>
      <div className="reel-studio__row">
        <Button variant="primary" disabled={busy} title={t('Opens the Make a reel page. It only uses what stays.')} onClick={() => onMakeReel(projectId)}>{t('Make a reel')}</Button>
        <Button disabled={busy} title={t('Uses all of your videos again. The people found stay, so you can choose differently.')} onClick={() => void mark(() => window.videoTool.peopleClear({ projectId }), undefined, () => t('Everything is used again.'))}>{t('Use everything again')}</Button>
      </div>
    </article>}
    {done && <p role="status">{done}</p>}
    {(error || job?.state === 'failed') && <p role="alert">{t(error || job?.error || 'The people could not be found. Nothing was changed.')}</p>}
  </div>;
}
