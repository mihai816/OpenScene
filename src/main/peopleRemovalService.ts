import { randomUUID } from 'node:crypto';
import { open, stat, type FileHandle } from 'node:fs/promises';
import { groupPeople, trackFaces, type FaceLook, type FaceTrack } from '../shared/peopleGrouping';
import { LOOKS_PER_SECOND, PEOPLE_SCAN_CLIPS, PEOPLE_SHOWN, planRemoval, timelineWithoutPeople, type CleanPiece, type FaceStretch, type FoundPerson, type PeopleJob, type PeopleRemoveInput, type PeopleScan, type PeopleScanInput } from '../shared/peopleRemoval';
import type { TimelineRange } from '../shared/retainTimelineRanges';
import type { LocalProjectSnapshot, MediaAsset } from '../shared/timelineTypes';
import { frameSize, type readColourFrames, type readFacePicture } from './colourFrames';
import type { FacePool } from './facePool';
import type { ProjectStore } from './projectStore';
import type { extractVideoSection } from './videoSection';

/** Something the user can put right. The message is shown as written. */
export class PeopleRemovalError extends Error {}

type OpenedSource = { readonly filePath: string; readonly file: FileHandle };
type Dependencies = {
  readonly projects: Pick<ProjectStore, 'open' | 'list' | 'createEditVersion'>;
  readonly openAsset: (projectId: string, assetId: string) => Promise<OpenedSource | null>;
  readonly ffmpegPath: () => Promise<string>;
  readonly openPool: () => FacePool;
  readonly readFrames: typeof readColourFrames;
  readonly readPicture: typeof readFacePicture;
  readonly cutSection: typeof extractVideoSection;
  /** FFmpeg's arguments for the quickest encoder on this computer, or null for the usual one. */
  readonly encoder: (ffmpegPath: string, width: number, height: number) => Promise<readonly string[] | null>;
  readonly measure: (ffmpegPath: string, filePath: string) => Promise<{ readonly durationMs: number; readonly width: number; readonly height: number } | null>;
  readonly onChildSaved?: (projectId: string) => void;
};
type Entry = { job: PeopleJob; readonly abort: AbortController; done: Promise<void> };

/** Each picture takes a moment to read. Past this many, somebody is shown as they look elsewhere. */
const MOST_CLIP_PICTURES = 400;
const PICTURES = 3, CLIPS_AT_ONCE = 3, SECTIONS_AT_ONCE = 3, SCANS_KEPT = 4;
/** A new file is a little longer than its piece, so the last frame is there to be shown. Cuts leave far more room than this around a face. */
const TAIL_MS = 50;
const FAILED = { scan: 'The people in these videos could not be found. Check that the videos play, then try again.', remove: 'The new edit could not be made. Nothing was changed.' } as const;

/** Run `work` for every item, a few at a time. The first failure stops the rest. */
async function eachOf<T>(items: readonly T[], atOnce: number, work: (item: T, index: number) => Promise<void>): Promise<void> {
  const waiting = [...items.entries()];
  const run = async (): Promise<void> => { for (let next = waiting.shift(); next; next = waiting.shift()) { try { await work(next[1], next[0]); } catch (error) { waiting.length = 0; throw error; } } };
  const failed = (await Promise.allSettled(Array.from({ length: atOnce }, run))).find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
}

/**
 * Finds everybody whose face is seen in a project, and makes an edit without the ones the user chooses.
 *
 * Faces are compared on this computer. What makes a face recognisable stays in memory and is gone when the search ends; only
 * the times and small pictures are kept, until the app closes.
 */
export class PeopleRemovalService {
  private readonly jobs = new Map<string, Entry>();
  private readonly scans = new Map<string, PeopleScan>();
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

  startScan({ projectId }: PeopleScanInput): PeopleJob {
    return this.run('scan', projectId, 'looking', async (signal, progress) => ({ scan: await this.scan(projectId, signal, progress) }));
  }

  startRemoval({ scanId, choice }: PeopleRemoveInput): PeopleJob | null {
    const scan = this.scans.get(scanId);
    return scan ? this.run('remove', scan.projectId, 'cutting', async (signal, progress) => ({ result: await this.remove(scan, choice, signal, progress) })) : null;
  }

  private run(kind: PeopleJob['kind'], projectId: string, stage: PeopleJob['stage'], work: (signal: AbortSignal, progress: (stage: PeopleJob['stage'], percent: number) => void) => Promise<Pick<PeopleJob, 'scan' | 'result'>>): PeopleJob {
    // The page follows one job of a project. A second press must not search twice.
    const running = [...this.jobs.values()].find(entry => entry.job.state === 'running' && entry.job.projectId === projectId && entry.job.kind === kind);
    if (running) return running.job;
    for (const [old, entry] of this.jobs) if (entry.job.state !== 'running' && this.jobs.size > 10) this.jobs.delete(old);
    const id = randomUUID(), abort = new AbortController(), entry: Entry = { job: { id, projectId, kind, state: 'running', stage, percent: 0 }, abort, done: Promise.resolve() };
    this.jobs.set(id, entry);
    const end = (change: Partial<PeopleJob>): void => { const { percent: _percent, ...job } = entry.job; entry.job = { ...job, ...change }; };
    entry.done = (async () => {
      try { end({ ...await work(abort.signal, (next, percent) => { if (entry.job.state === 'running') entry.job = { ...entry.job, stage: next, percent: Math.min(100, Math.max(0, Math.round(percent))) }; }), state: 'done' }); }
      catch (error) {
        if (abort.signal.aborted) end({ state: 'cancelled' });
        else { if (!(error instanceof PeopleRemovalError)) console.warn('[OpenScene] Removing people failed:', error); end({ state: 'failed', error: error instanceof PeopleRemovalError ? error.message : FAILED[kind] }); }
      }
    })();
    return entry.job;
  }

  private async withFile<T>(projectId: string, assetId: string, use: (filePath: string) => Promise<T>): Promise<T> {
    const source = await this.deps.openAsset(projectId, assetId);
    if (!source) throw new PeopleRemovalError('One of the videos can no longer be opened. Import it again.');
    try { return await use(source.filePath); } finally { await source.file.close(); }
  }

  private async scan(projectId: string, signal: AbortSignal, progress: (stage: PeopleJob['stage'], percent: number) => void): Promise<PeopleScan> {
    const project = await this.deps.projects.open(projectId);
    if (!project) throw new PeopleRemovalError('Open the project first.');
    const all = project.assets.filter(asset => asset.kind !== 'audio');
    if (all.length === 0) throw new PeopleRemovalError('Import at least one video first.');
    if (all.length > PEOPLE_SCAN_CLIPS) throw new PeopleRemovalError(`This works with up to ${PEOPLE_SCAN_CLIPS} videos and photos at a time. Remove some from the project first.`);
    // Leaving one out would let the person stay in it without a word.
    const unmeasured = all.filter(asset => !asset.metadata?.width || !asset.metadata.height || (asset.kind === 'video' && !asset.metadata.durationMs));
    if (unmeasured.length > 0) throw new PeopleRemovalError(`The size and length of ${unmeasured.map(asset => asset.displayName).slice(0, 3).join(', ')} are not known yet. Wait a moment and try again, or remove files that do not play.`);
    const ffmpegPath = await this.deps.ffmpegPath(), looks: FaceLook[][] = all.map(() => []);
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
            // People on a bench stay there for a while, so looking for them every other time is enough.
            const task: Promise<void> = pool.read(frame, number % 2 === 0).then(faces => {
              looks[index]!.push({ timeMs: number * 1000 / LOOKS_PER_SECOND, faces });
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
        looks[index]!.sort((left, right) => left.timeMs - right.timeMs);
      });
    } finally { await pool.close(); }
    signal.throwIfAborted();
    progress('grouping', 96);

    const { people, unclear } = groupPeople(looks.flatMap((clip, index) => trackFaces(index, clip)));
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
      found[index] = { id: `person-${index + 1}`, pictures, looks: inClips, stretches: [...person.tracks.map(track => stretch(track, true)), ...unclear.filter(item => item.maybe === index).map(item => stretch(item.track, false))] };
    });
    signal.throwIfAborted();
    const strangers = unclear.filter(item => item.maybe === null && item.track.faces.length > 1).length;
    const scan: PeopleScan = { id: randomUUID(), projectId, people: found, clips: all.map(asset => ({ assetId: asset.id, name: asset.displayName, durationMs: asset.kind === 'video' ? asset.metadata!.durationMs : null })),
      notes: [...(people.length > PEOPLE_SHOWN ? [`Only the ${PEOPLE_SHOWN} people seen the longest are shown.`] : []), ...(strangers > 0 ? ['Some faces are too small, blurred or turned away to compare with anybody. They are not shown here and stay in the video.'] : [])] };
    this.scans.set(scan.id, scan);
    for (const old of this.scans.keys()) if (this.scans.size > SCANS_KEPT) this.scans.delete(old);
    return scan;
  }

  private async remove(scan: PeopleScan, choice: PeopleRemoveInput['choice'], signal: AbortSignal, progress: (stage: PeopleJob['stage'], percent: number) => void): Promise<NonNullable<PeopleJob['result']>> {
    const project = await this.deps.projects.open(scan.projectId);
    if (!project) throw new PeopleRemovalError('Open the project first.');
    const assets = new Map(project.assets.map(asset => [asset.id, asset]));
    if (scan.clips.some(clip => !assets.has(clip.assetId)) || project.assets.some(asset => asset.kind !== 'audio' && !scan.clips.some(clip => clip.assetId === asset.id))) throw new PeopleRemovalError('Videos were added or removed after the search. Find the people again first.');
    const plan = planRemoval(scan, choice), changed = plan.filter(clip => clip.cuts.length > 0);
    if (changed.length === 0) throw new PeopleRemovalError('With these settings there is nothing to cut.');
    if (plan.every(clip => clip.kept.length === 0)) throw new PeopleRemovalError('These people are in every part of your footage, so nothing would be left. Choose fewer people, or keep faces in the background.');
    const ffmpegPath = await this.deps.ffmpegPath(), made = new Map<string, { readonly asset: MediaAsset; readonly path: string }>(), discard: (() => Promise<void>)[] = [];
    const pieces = new Map<string, CleanPiece[]>(changed.map(clip => [clip.assetId, []]));
    const work = changed.flatMap(clip => clip.kept.map((range, part) => ({ source: assets.get(clip.assetId)!, range, part, parts: clip.kept.length })));
    const lengthOf = (range: TimelineRange): number => range.endMs - range.startMs, total = work.reduce((sum, item) => sum + lengthOf(item.range), 0);
    let cut = 0;
    try {
      await eachOf(work, SECTIONS_AT_ONCE, async ({ source, range, part, parts }) => {
        const { width, height, durationMs } = source.metadata!, until = Math.min(durationMs, range.endMs + TAIL_MS);
        const encoder = await this.deps.encoder(ffmpegPath, width!, height!);
        const section = await this.withFile(scan.projectId, source.id, async filePath => {
          const piece = { startMs: range.startMs, endMs: until };
          if (!encoder) return await this.deps.cutSection(ffmpegPath, filePath, piece, signal);
          // A graphics card can refuse a video that its test picture did not show.
          return await this.deps.cutSection(ffmpegPath, filePath, piece, signal, encoder).catch((error: unknown) => { signal.throwIfAborted(); if (error instanceof PeopleRemovalError) throw error; return this.deps.cutSection(ffmpegPath, filePath, piece, signal); });
        });
        discard.push(section.discard);
        const measured = await this.deps.measure(ffmpegPath, section.path);
        if (!measured || measured.durationMs < lengthOf(range) - 200) throw new Error(`A piece of ${source.displayName} came out too short.`);
        const id = randomUUID(), now = new Date().toISOString();
        const asset: MediaAsset = { id, displayName: pieceName(source.displayName, part, parts), projectRelativePath: `assets/${id}/original.mp4`, kind: 'video', mimeType: 'video/mp4', byteLength: (await stat(section.path)).size, metadata: { durationMs: measured.durationMs, width: measured.width, height: measured.height }, createdAt: now, updatedAt: now };
        made.set(id, { asset, path: section.path });
        pieces.get(source.id)!.push({ ...range, asset });
        cut += lengthOf(range); progress('cutting', cut / total * 90);
      });
      for (const list of pieces.values()) list.sort((left, right) => left.startMs - right.startMs);
      signal.throwIfAborted();
      progress('saving', 90);
      const taken = new Set((await this.deps.projects.list()).map(item => item.name)), names = ['People removed', ...Array.from({ length: taken.size + 1 }, (_, index) => `People removed ${index + 2}`)];
      const child: LocalProjectSnapshot = await this.deps.projects.createEditVersion(scan.projectId, async (projectId, assetId) => {
        const piece = made.get(assetId);
        return piece ? await open(piece.path, 'r') : (await this.deps.openAsset(projectId, assetId))?.file ?? null;
      }, new Date(), source => timelineWithoutPeople(source.timeline, pieces), {
        signal, name: names.find(name => !taken.has(name))!, onProgress: percent => progress('saving', 90 + percent / 10),
        // In the order of the footage. The cutting finishes them in any order.
        extraAssets: [...pieces.values()].flat().map(({ asset }) => ({ asset, sourceProjectId: scan.projectId, sourceAssetId: asset.id })),
        replaceAssets: new Map([...pieces].map(([assetId, list]) => [assetId, list.map(piece => piece.asset.id)]))
      });
      this.deps.onChildSaved?.(child.id);
      return { projectId: child.id, name: child.name, clips: child.assets.filter(asset => asset.kind !== 'audio').length, leftOut: changed.filter(clip => clip.kept.length === 0).map(clip => assets.get(clip.assetId)!.displayName),
        cutMs: changed.flatMap(clip => assets.get(clip.assetId)!.kind === 'video' ? clip.cuts : []).reduce((sum, range) => sum + lengthOf(range), 0), keptMs: plan.flatMap(clip => assets.get(clip.assetId)!.kind === 'video' ? clip.kept : []).reduce((sum, range) => sum + lengthOf(range), 0) };
    } finally { await Promise.allSettled(discard.map(clean => clean())); }
  }
}

function pieceName(name: string, part: number, parts: number): string {
  const plain = name.replace(/\.[^.]+$/u, '').slice(0, 180);
  return parts > 1 ? `${plain} part ${part + 1}.mp4` : `${plain}.mp4`;
}

/** The clearest faces, from different moments. */
function bestPictures(tracks: readonly FaceTrack[]): readonly { readonly track: FaceTrack; readonly face: FaceTrack['faces'][number] }[] {
  const best = tracks.map(track => ({ track, face: track.faces.reduce((clearest, face) => face.clear * Math.sqrt(face.height) > clearest.clear * Math.sqrt(clearest.height) ? face : clearest) }));
  return best.sort((left, right) => right.face.clear * Math.sqrt(right.face.height) - left.face.clear * Math.sqrt(left.face.height)).slice(0, PICTURES);
}
