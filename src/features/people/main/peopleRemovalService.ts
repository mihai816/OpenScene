import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { placePeople, type BodyLook } from '../shared/bodyTracking';
import { groupPeople, trackFaces, type FaceLook, type FaceTrack } from '../shared/peopleGrouping';
import { carryChoice, FRESH_CHOICE, LOOKS_PER_SECOND, parsePeopleChoice, PEOPLE_SCAN_CLIPS, PEOPLE_SHOWN, planLengths, planPeople, scanOfFiles, type FaceStretch, type FoundPerson, type PeopleApplied, type PeopleApplyInput, type PeopleJob, type PeopleMemory, type PeopleProjectInput, type PeopleScan } from '../shared/peopleRemoval';
import { isPlainRecord } from '../../../shared/timelineValidationPrimitives';
import { frameSize, type readColourFrames, type readFacePicture } from './colourFrames';
import type { FacePool } from './facePool';
import type { ProjectStore } from '../../../main/projectStore';
import { replaceFile } from '../../../main/replaceFile';

/** Something the user can put right. The message is shown as written. */
export class PeopleRemovalError extends Error {}

type OpenedSource = { readonly filePath: string; readonly file: FileHandle };
type Dependencies = {
  /** What was found in each project, so the choice can be changed later without another search. */
  readonly directory: string;
  readonly projects: Pick<ProjectStore, 'open' | 'resolveDirectory' | 'saveLeftOut'>;
  readonly openAsset: (projectId: string, assetId: string) => Promise<OpenedSource | null>;
  readonly ffmpegPath: () => Promise<string>;
  readonly openPool: () => FacePool;
  readonly readFrames: typeof readColourFrames;
  readonly readPicture: typeof readFacePicture;
};
type Entry = { job: PeopleJob; readonly abort: AbortController; done: Promise<void> };

/** Each picture takes a moment to read. Past this many, somebody is shown as they look elsewhere. */
const MOST_CLIP_PICTURES = 400;
const PICTURES = 3, CLIPS_AT_ONCE = 3;
const MEMORY_VERSION = 1, PROJECT_ID = /^[A-Za-z0-9_-]{1,128}$/u;
const FAILED = 'The people in these videos could not be found. Check that the videos play, then try again.';

/** Run `work` for every item, a few at a time. The first failure stops the rest. */
async function eachOf<T>(items: readonly T[], atOnce: number, work: (item: T, index: number) => Promise<void>): Promise<void> {
  const waiting = [...items.entries()];
  const run = async (): Promise<void> => { for (let next = waiting.shift(); next; next = waiting.shift()) { try { await work(next[1], next[0]); } catch (error) { waiting.length = 0; throw error; } } };
  const failed = (await Promise.allSettled(Array.from({ length: atOnce }, run))).find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
}

/**
 * Finds everybody whose face is seen in a project, and notes which parts of its videos the user wants left out.
 *
 * No video is cut or copied: the times are kept with each file and an export leaves them out. Faces are compared on this
 * computer. What makes a face recognisable stays in memory and is gone when the search ends; the times and small pictures
 * are kept beside the app's own data until the project is deleted.
 */
export class PeopleRemovalService {
  private readonly jobs = new Map<string, Entry>();
  private tidied: Promise<void> | undefined;
  constructor(private readonly deps: Dependencies) {}

  get(jobId: string): PeopleJob | null { return this.jobs.get(jobId)?.job ?? null; }
  cancel(jobId: string): boolean {
    const entry = this.jobs.get(jobId);
    if (entry?.job.state !== 'running') return false;
    entry.abort.abort(new Error('Cancelled.'));
    return true;
  }
  async shutdown(): Promise<void> {
    for (const { abort } of this.jobs.values()) abort.abort(new Error('Cancelled.'));
    await Promise.allSettled([...this.jobs.values()].map(entry => entry.done));
  }
  /** For tests. */
  async settled(jobId: string): Promise<PeopleJob> { await this.jobs.get(jobId)?.done; return this.get(jobId)!; }

  startScan({ projectId }: PeopleProjectInput): PeopleJob {
    // The page follows one search of a project. A second press must not search twice.
    const running = [...this.jobs.values()].find(entry => entry.job.state === 'running' && entry.job.projectId === projectId);
    if (running) return running.job;
    for (const [old, entry] of this.jobs) if (entry.job.state !== 'running' && this.jobs.size > 10) this.jobs.delete(old);
    const id = randomUUID(), abort = new AbortController(), entry: Entry = { job: { id, projectId, state: 'running', stage: 'looking', percent: 0 }, abort, done: Promise.resolve() };
    this.jobs.set(id, entry);
    const end = (change: Partial<PeopleJob>): void => { const { percent: _percent, ...job } = entry.job; entry.job = { ...job, ...change }; };
    entry.done = (async () => {
      try { end({ memory: await this.scan(projectId, abort.signal, (stage, percent) => { if (entry.job.state === 'running') entry.job = { ...entry.job, stage, percent: Math.min(100, Math.max(0, Math.round(percent))) }; }), state: 'done' }); }
      catch (error) {
        if (abort.signal.aborted) end({ state: 'cancelled' });
        else { if (!(error instanceof PeopleRemovalError)) console.warn('[OpenScene] Finding people failed:', error); end({ state: 'failed', error: error instanceof PeopleRemovalError ? error.message : FAILED }); }
      }
    })();
    return entry.job;
  }

  /** What was found and chosen before in this project, or in the one it was made from. */
  async memory({ projectId }: PeopleProjectInput): Promise<PeopleMemory | null> {
    await this.tidyOnce();
    const project = await this.deps.projects.open(projectId);
    if (!project) return null;
    for (const id of new Set([projectId, project.editVersion?.parentProjectId, project.editVersion?.rootProjectId])) {
      const known = id === undefined ? null : await this.load(id);
      if (!known) continue;
      const scan = scanOfFiles(known.scan, new Set(project.assets.map(asset => asset.id)));
      if (scan.clips.length > 0) return { scan, choice: known.choice };
    }
    return null;
  }

  /** Notes with each video which parts to leave out. The same rules drew them on the page. */
  async apply({ projectId, scanId, choice, unsearched }: PeopleApplyInput): Promise<PeopleApplied> {
    const known = await this.memory({ projectId });
    if (known?.scan.id !== scanId) throw new PeopleRemovalError('Find the people again first.');
    const { scan } = known, plan = planPeople(scan, choice);
    if (plan.every(clip => clip.kept.length === 0)) throw new PeopleRemovalError('Nothing of your footage would be left. Choose other people, or change the settings.');
    const project = await this.deps.projects.saveLeftOut(projectId, new Map(plan.map(clip => [clip.assetId, clip.cuts])), assets => {
      // Somebody could be in a file nobody was looked for in. The user has to know about each of those.
      const searched = new Set([...scan.clips.map(clip => clip.assetId), ...unsearched]), unknown = assets.filter(asset => asset.kind !== 'audio' && !searched.has(asset.id));
      if (unknown.length > 0) throw new PeopleRemovalError(`${unknown.map(asset => asset.displayName).slice(0, 3).join(', ')} came after the search, so nobody was looked for in it. Search again first.`);
    });
    await this.save(projectId, { scan, choice });
    return { projectId, assets: project.assets, ...planLengths(scan, plan) };
  }

  /** Every part of every file may be used again. What was found stays, for another choice. */
  async clear({ projectId }: PeopleProjectInput): Promise<PeopleApplied> {
    const before = await this.deps.projects.open(projectId);
    if (!before) throw new PeopleRemovalError('Open the project first.');
    const { assets } = await this.deps.projects.saveLeftOut(projectId, new Map(before.assets.map(asset => [asset.id, null])));
    return { projectId, assets, cutMs: 0, keptMs: assets.reduce((sum, asset) => sum + (asset.kind === 'video' ? asset.metadata?.durationMs ?? 0 : 0), 0) };
  }

  /** The project was deleted, so nothing about the people in it stays. */
  async forget(projectId: string): Promise<void> {
    const running = [...this.jobs.values()].filter(entry => entry.job.projectId === projectId);
    for (const { abort } of running) abort.abort(new Error('Cancelled.'));
    await Promise.allSettled(running.map(entry => entry.done));
    for (const [id, entry] of this.jobs) if (entry.job.projectId === projectId) this.jobs.delete(id);
    if (PROJECT_ID.test(projectId)) await rm(this.file(projectId), { force: true });
  }

  private file(projectId: string): string { return join(this.deps.directory, `${projectId}.json`); }
  private async load(projectId: string): Promise<PeopleMemory | null> {
    if (!PROJECT_ID.test(projectId)) return null;
    try {
      const value: unknown = JSON.parse(await readFile(this.file(projectId), 'utf8')), choice = isPlainRecord(value) ? parsePeopleChoice(value.choice) : null;
      return isPlainRecord(value) && value.version === MEMORY_VERSION && choice && isPlainRecord(value.scan) ? { scan: value.scan as unknown as PeopleScan, choice } : null;
    } catch { return null; }
  }
  private async save(projectId: string, memory: PeopleMemory): Promise<void> {
    if (!PROJECT_ID.test(projectId)) throw new Error('Unknown project.');
    await mkdir(this.deps.directory, { recursive: true, mode: 0o700 });
    const file = this.file(projectId), temporary = `${file}.${randomUUID()}.tmp`;
    try { await writeFile(temporary, JSON.stringify({ version: MEMORY_VERSION, ...memory }), { mode: 0o600 }); await replaceFile(temporary, file); } finally { await rm(temporary, { force: true }); }
  }
  /** Pictures of people from a project that is gone have no use. Runs once, when the app starts. */
  tidyOnce(): Promise<void> { return this.tidied ??= this.tidy().catch(() => undefined); }
  private async tidy(): Promise<void> {
    for (const name of await readdir(this.deps.directory).catch(() => [])) {
      if (name.endsWith('.tmp') || (name.endsWith('.json') && await this.isGone(name.slice(0, -5)).catch(() => false))) await rm(join(this.deps.directory, name), { force: true });
    }
  }

  /** A project on a drive that is not connected is not gone. */
  private async isGone(projectId: string): Promise<boolean> {
    return await this.deps.projects.open(projectId) === null && await stat(dirname(await this.deps.projects.resolveDirectory(projectId))).then(() => true, () => false);
  }

  private async withFile<T>(projectId: string, assetId: string, use: (filePath: string) => Promise<T>): Promise<T> {
    const source = await this.deps.openAsset(projectId, assetId);
    if (!source) throw new PeopleRemovalError('One of the videos can no longer be opened. Import it again.');
    try { return await use(source.filePath); } finally { await source.file.close(); }
  }

  private async scan(projectId: string, signal: AbortSignal, progress: (stage: PeopleJob['stage'], percent: number) => void): Promise<PeopleMemory> {
    const project = await this.deps.projects.open(projectId);
    if (!project) throw new PeopleRemovalError('Open the project first.');
    const all = project.assets.filter(asset => asset.kind !== 'audio');
    if (all.length === 0) throw new PeopleRemovalError('Import at least one video first.');
    if (all.length > PEOPLE_SCAN_CLIPS) throw new PeopleRemovalError(`This works with up to ${PEOPLE_SCAN_CLIPS} videos and photos at a time. Remove some from the project first.`);
    // Leaving one out would let the person stay in it without a word.
    const unmeasured = all.filter(asset => !asset.metadata?.width || !asset.metadata.height || (asset.kind === 'video' && !asset.metadata.durationMs));
    if (unmeasured.length > 0) throw new PeopleRemovalError(`The size and length of ${unmeasured.map(asset => asset.displayName).slice(0, 3).join(', ')} are not known yet. Wait a moment and try again, or remove files that do not play.`);
    const ffmpegPath = await this.deps.ffmpegPath(), looks: FaceLook[][] = all.map(() => []), bodyLooks: BodyLook[][] = all.map(() => []);
    const expected = all.map(asset => asset.kind === 'video' ? Math.max(1, asset.metadata!.durationMs / 1000 * LOOKS_PER_SECOND) : 1), total = expected.reduce((sum, count) => sum + count, 0);
    let looked = 0;
    signal.throwIfAborted();
    const pool = this.deps.openPool();
    try {
      // Long clips first, so the end does not wait for a single one.
      await eachOf([...all.keys()].sort((left, right) => expected[right]! - expected[left]!), Math.min(CLIPS_AT_ONCE, pool.size), async index => {
        const asset = all[index]!, size = frameSize(asset.metadata!.width!, asset.metadata!.height!), busy = new Set<Promise<void>>();
        let failure: unknown;
        try {
          await this.withFile(projectId, asset.id, filePath => this.deps.readFrames({ ffmpegPath, filePath, signal, ...size, ...(asset.kind === 'video' ? { perSecond: LOOKS_PER_SECOND } : {}) }, async (frame, number) => {
            // People on a bench stay there for a while, so looking for them and for whole bodies every other time is enough.
            const task: Promise<void> = pool.read(frame, number % 2 === 0).then(({ faces, bodies }) => {
              const timeMs = number * 1000 / LOOKS_PER_SECOND;
              looks[index]!.push({ timeMs, faces });
              if (bodies) bodyLooks[index]!.push({ timeMs, bodies });
              looked += 1; progress('looking', looked / total * 96);
            }).catch((error: unknown) => { failure ??= error; }).finally(() => busy.delete(task));
            busy.add(task);
            if (busy.size > pool.size) await Promise.race(busy);
            if (failure) throw failure;
          }));
        } catch (error) {
          signal.throwIfAborted();
          if (failure || error instanceof PeopleRemovalError) throw failure ?? error;
          throw new PeopleRemovalError(`${asset.displayName} could not be read. Check that it plays, or remove it from the project.`);
        }
        await Promise.all(busy);
        if (failure) throw failure;
        for (const list of [looks[index]!, bodyLooks[index]!]) list.sort((left, right) => left.timeMs - right.timeMs);
      });
    } finally { await pool.close(); }
    signal.throwIfAborted();
    progress('grouping', 96);

    const grouped = groupPeople(looks.flatMap((clip, index) => trackFaces(index, clip))), { people, unclear } = grouped;
    const placed = placePeople(grouped, bodyLooks.map((bodies, index) => ({ looks: bodies, shape: all[index]!.metadata!.width! / all[index]!.metadata!.height! })));
    const shapeOf = (index: number): number => { const { width, height } = all[index]!.metadata!; return Math.min(width!, height!) / height!; };
    const stretch = (track: FaceTrack, sure: boolean): FaceStretch => ({ clip: track.clip, startMs: track.faces[0]!.timeMs, endMs: track.faces.at(-1)!.timeMs, size: Math.max(...track.faces.map(face => face.height)) / shapeOf(track.clip), sure });
    const shown = people.slice(0, PEOPLE_SHOWN), found: FoundPerson[] = [];
    let clipPictures = 0;
    await eachOf(shown, 4, async (person, index) => {
      const pictures: string[] = [], inClips: { clip: number; picture: string }[] = [], read = new Map<FaceTrack['faces'][number], string | null>();
      const pictureOf = async ({ track, face }: ReturnType<typeof bestPictures>[number]): Promise<string | null> => {
        const asset = all[track.clip]!, known = read.get(face);
        if (known !== undefined) return known;
        const picture = await this.withFile(projectId, asset.id, filePath => this.deps.readPicture({ ffmpegPath, filePath, timeMs: asset.kind === 'video' ? face.timeMs : null, width: asset.metadata!.width!, height: asset.metadata!.height!, face, signal }));
        read.set(face, picture);
        return picture;
      };
      for (const best of bestPictures(person.tracks)) { const picture = await pictureOf(best); if (picture) pictures.push(picture); }
      // The choice is made for each clip, so everybody is shown there as they look in it.
      for (const clip of [...new Set(person.tracks.map(track => track.clip))].sort((left, right) => left - right)) {
        if (clipPictures >= MOST_CLIP_PICTURES) break;
        clipPictures += 1;
        const picture = await pictureOf(bestPictures(person.tracks.filter(track => track.clip === clip))[0]!);
        if (picture) inClips.push({ clip, picture });
      }
      found[index] = { id: `person-${index + 1}`, pictures, looks: inClips, stays: placed[index]!.stays, stretches: placed[index]!.faces.map(({ track, sure }) => stretch(track, sure)) };
    });
    signal.throwIfAborted();
    const known = new Set(placed.flatMap(person => person.faces.map(face => face.track))), strangers = unclear.filter(item => !known.has(item.track) && item.track.faces.length > 1).length;
    const scan: PeopleScan = { id: randomUUID(), people: found, clips: all.map(asset => ({ assetId: asset.id, name: asset.displayName, durationMs: asset.kind === 'video' ? asset.metadata!.durationMs : null })),
      notes: [...(people.length > PEOPLE_SHOWN ? [`Only the ${PEOPLE_SHOWN} people seen the longest are shown.`] : []), ...(strangers > 0 ? ['Some faces are too small, blurred or turned away to compare with anybody. They are not shown here and stay in the video.'] : [])] };
    const before = await this.memory({ projectId }), memory: PeopleMemory = { scan, choice: before ? carryChoice(before, scan) : FRESH_CHOICE };
    signal.throwIfAborted();
    if (!await this.deps.projects.open(projectId)) throw new PeopleRemovalError('This project was deleted.');
    await this.save(projectId, memory);
    return memory;
  }
}

/** The clearest faces, from different moments. */
function bestPictures(tracks: readonly FaceTrack[]): readonly { readonly track: FaceTrack; readonly face: FaceTrack['faces'][number] }[] {
  const best = tracks.map(track => ({ track, face: track.faces.reduce((clearest, face) => face.clear * Math.sqrt(face.height) > clearest.clear * Math.sqrt(clearest.height) ? face : clearest) }));
  return best.sort((left, right) => right.face.clear * Math.sqrt(right.face.height) - left.face.clear * Math.sqrt(left.face.height)).slice(0, PICTURES);
}
