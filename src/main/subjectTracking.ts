import { spawn } from 'node:child_process';
import { mirroredPoint } from '../shared/clipMirror';
import { FOLLOW_ZOOM, fitClipToFrame, fitScale, followInFrame, hasRoomToFollow, withoutFramingKeyframes, type PathPoint, type PicturePoint } from '../shared/clipFraming';
import { cameraPath, lostStretches, SubjectTracker, SUBJECT_SIZE, TRACKING_FRAME_PX, TRACKING_FRAMES_PER_SECOND, type GreyFrame, type TrackedPoint } from '../shared/subjectTracking';
import { outputFrameFor, type OutputFrame } from '../shared/outputFrame';
import type { ApiResponse } from '../shared/models';
import type { StillReason, SubjectTrackingMode } from '../shared/subjectTrackingMode';
import { parseTimelineDocument } from '../shared/timelineValidators';
import { isPlainRecord } from '../shared/timelineValidationPrimitives';
import { clipTimelineEndMs, sourceTimeMsAt, timelineTimeMsAt } from '../shared/timelineClipGeometry';
import type { LocalProjectSnapshot, MediaAsset, PersistedTimelineClip } from '../shared/timelineTypes';
import { confinedAssetPaths } from './editedFrameRenderer';
import { discoverFfmpeg } from './ffmpegDiscovery';
import { fail, ok } from './ipcResponses';
import { localProcesses } from './localProcesses';

/** Frames are kept in memory, about 20 KB each, because the subject is followed both ways from the chosen moment. */
const MAX_TRACK_MS = 5 * 60_000;
const DECODE_TIMEOUT_MS = 5 * 60_000;
const FRAMES_PER_TURN = 8;

export class SubjectTrackingError extends Error {}

export type SubjectRequest = { readonly atMs: number; readonly point: PicturePoint; readonly size?: number | undefined; readonly zoom?: number | undefined };
/** A path to follow, or the one place to keep a still crop around, with the reason. */
export type FollowedSubject = { readonly path: readonly PathPoint[]; readonly still: { readonly reason: StillReason; readonly point: PicturePoint } | null; readonly lost: readonly { readonly startMs: number; readonly endMs: number }[] };

/** Automatic tracking keeps the crop still past these. */
const AUTO_LIMITS = {
  /** Part of the crop's width or height the subject may fill. */
  fill: 0.8,
  /** How far the subject must wander, as a part of the crop. */
  travel: 0.15,
  lostShare: 0.25,
  /** How far from the start it may end up when followed there and back, as a part of the picture. */
  drift: 0.08
} as const;

/** What can be refused without opening the video. */
export function checkSubjectRequest(clip: PersistedTimelineClip, asset: MediaAsset | undefined, frame: OutputFrame, { atMs, point, size = SUBJECT_SIZE.default, zoom = 1 }: SubjectRequest): { readonly x: boolean; readonly y: boolean } {
    if (asset?.kind !== 'video') throw new SubjectTrackingError('Choose a video clip. A still picture has nothing to follow.');
  if (clip.effects.panel) throw new SubjectTrackingError('This clip fills a panel row, which crops it already. Use clip.panel to reframe it.');
  if (clip.effects.mask) throw new SubjectTrackingError('This clip is cut to a shape. Follow the subject before cutting it, or bring back the whole picture first.');
  if (fitScale(asset.metadata, frame, 'cover') === null) throw new SubjectTrackingError('The source size is unknown. Open the project in the editor to read it.');
  if (atMs < clip.timelineStartMs || atMs >= clipTimelineEndMs(clip)) throw new SubjectTrackingError(`Choose a moment inside the clip, ${Math.round(clip.timelineStartMs)} to ${Math.round(clipTimelineEndMs(clip))} ms.`);
  if (![point.x, point.y].every((value) => value >= 0 && value <= 1)) throw new SubjectTrackingError('pointX and pointY run from 0 (left, top) to 1 (right, bottom) of the picture.');
  if (!(size >= SUBJECT_SIZE.min && size <= SUBJECT_SIZE.max)) throw new SubjectTrackingError(`size runs from ${SUBJECT_SIZE.min} to ${SUBJECT_SIZE.max}.`);
  if (!(zoom >= FOLLOW_ZOOM.min && zoom <= FOLLOW_ZOOM.max)) throw new SubjectTrackingError(`zoom runs from ${FOLLOW_ZOOM.min} to ${FOLLOW_ZOOM.max}.`);
  if (clip.sourceEndMs - clip.sourceStartMs > MAX_TRACK_MS) throw new SubjectTrackingError('A subject can be followed for up to 5 minutes. Split the clip and follow it in parts.');
  const axes = hasRoomToFollow(asset.metadata, frame, zoom);
  if (!axes.x && !axes.y) throw new SubjectTrackingError('The whole picture already fits this frame, so there is no room to move. Set zoom to 1.3 or more, or choose another output shape first.');
  return axes;
}

/** Follow the subject through a clip, on the timeline clock. */
export async function followSubject(input: { readonly ffmpegPath: string; readonly filePath: string; readonly clip: PersistedTimelineClip; readonly asset: MediaAsset; readonly frame: OutputFrame; readonly request: SubjectRequest; readonly auto?: boolean; readonly signal?: AbortSignal | undefined }): Promise<FollowedSubject> {
  const { clip, asset, request, signal } = input, axes = checkSubjectRequest(clip, asset, input.frame, request);
  const frames = await readGreyFrames(input.ffmpegPath, input.filePath, clip, asset.metadata!.width! / asset.metadata!.height!, signal);
  if (frames.length < 2) throw new SubjectTrackingError('This clip is too short to follow a subject in. Use clip.fit with pointX and pointY.');
  const frameMs = 1_000 / TRACKING_FRAMES_PER_SECOND;
  const start = Math.min(frames.length - 1, Math.max(0, Math.round((sourceTimeMsAt(clip, request.atMs) - clip.sourceStartMs) / frameMs)));
  const tracked: TrackedPoint[] = new Array<TrackedPoint>(frames.length);
  tracked[start] = { ...request.point, found: true };
  for (const step of [1, -1]) {
    const tracker = SubjectTracker.start(frames[start]!, request.point, request.size);
    if (tracker === null) throw new SubjectTrackingError('There is too little detail at that point to recognise it again. Choose a spot with an edge or a pattern, such as a face or clothing.');
    for (let index = start + step, turn = 0; index >= 0 && index < frames.length; index += step, turn += 1) {
      tracked[index] = tracker.next(frames[index]!);
      if (turn % FRAMES_PER_TURN === FRAMES_PER_TURN - 1) {
        // The rest of the app waits on this thread.
        await new Promise<void>((resolve) => { setImmediate(resolve); });
        if (signal?.aborted) throw new SubjectTrackingError('Following the subject was cancelled.');
      }
    }
  }
  const endMs = clipTimelineEndMs(clip);
  const onClip = (atMs: number): number => Math.min(endMs, Math.max(clip.timelineStartMs, Math.round(atMs)));
  const points = tracked.map((point, index) => ({ ...point, atMs: onClip(timelineTimeMsAt(clip, clip.sourceStartMs + index * frameMs)) }))
    .filter((point, index, all) => index === 0 || point.atMs > all[index - 1]!.atMs);
  const lost = lostStretches(points), path = cameraPath(points, axes);
  if (!input.auto) return { path, still: null, lost };
  const still = (reason: StillReason, point: PicturePoint): FollowedSubject => ({ path: [], still: { reason, point }, lost });
  if (points.filter((point) => !point.found).length > points.length * AUTO_LIMITS.lostShare || await drifts(frames, tracked, start, request, signal)) return still('unreliable', request.point);
  const shown = cropShare(asset, input.frame, request.zoom), travel = (axis: 'x' | 'y'): number => {
    const places = points.map((point) => point[axis]).sort((left, right) => left - right);
    // The ends are left out, so one bad frame does not look like a journey.
    return places[Math.floor(places.length * 0.95)]! - places[Math.floor(places.length * 0.05)]!;
  };
  if ((!axes.x || travel('x') < AUTO_LIMITS.travel * shown.x) && (!axes.y || travel('y') < AUTO_LIMITS.travel * shown.y)) {
    const middle = (axis: 'x' | 'y'): number => points.map((point) => point[axis]).sort((left, right) => left - right)[Math.floor(points.length / 2)]!;
    return still('barely-moves', { x: middle('x'), y: middle('y') });
  }
  return { path, still: null, lost };
}

/** How much of the picture a crop shows, from 0 to 1 each way. */
function cropShare(asset: MediaAsset, frame: OutputFrame, zoom = 1): PicturePoint {
  const scale = (fitScale(asset.metadata, frame, 'cover') ?? 1) * zoom;
  return { x: Math.min(1, frame.width / (asset.metadata!.width! * scale)), y: Math.min(1, frame.height / (asset.metadata!.height! * scale)) };
}

/** Followed to an end and back, a tracker that slid onto something else does not come home. */
async function drifts(frames: readonly GreyFrame[], tracked: readonly TrackedPoint[], start: number, { point, size }: SubjectRequest, signal?: AbortSignal): Promise<boolean> {
  for (const step of [1, -1]) {
    let end = step === 1 ? frames.length - 1 : 0;
    while (end !== start && !tracked[end]!.found) end -= step;
    if (end === start) continue;
    const tracker = SubjectTracker.start(frames[end]!, tracked[end]!, size);
    if (tracker === null) return true;
    let home: TrackedPoint = tracked[end]!;
    for (let index = end - step, turn = 0; index !== start - step; index -= step, turn += 1) {
      home = tracker.next(frames[index]!);
      if (turn % FRAMES_PER_TURN === FRAMES_PER_TURN - 1) {
        await new Promise<void>((resolve) => { setImmediate(resolve); });
        if (signal?.aborted) throw new SubjectTrackingError('Following the subject was cancelled.');
      }
    }
    if (Math.hypot(home.x - point.x, home.y - point.y) > AUTO_LIMITS.drift) return true;
  }
  return false;
}

/** Find the clip, check the request and follow the subject. */
export async function followSubjectInProject(project: LocalProjectSnapshot, projectDirectory: string, clipId: string, request: SubjectRequest, mode: SubjectTrackingMode, signal?: AbortSignal): Promise<{ readonly clip: PersistedTimelineClip; readonly asset: MediaAsset; readonly followed: FollowedSubject }> {
  if (mode === 'off') throw new SubjectTrackingError('Subject tracking is off. The user can turn it on under Video, Transform, Tracking.');
  const clip = project.timeline.tracks.find((track) => track.kind === 'video' && track.clips.some((entry) => entry.id === clipId))?.clips.find((entry) => entry.id === clipId);
  const asset = project.assets.find((candidate) => candidate.id === clip?.assetId);
  if (!clip || !asset) throw new SubjectTrackingError('That video clip is not on this timeline.');
  const frame = outputFrameFor({ timeline: project.timeline, assets: project.assets });
  // Refuse a bad request before decoding anything.
  const auto = mode === 'auto', still = (reason: StillReason) => ({ clip, asset, followed: { path: [], still: { reason, point: request.point }, lost: [] } });
  const room = hasRoomToFollow(asset.metadata, frame, request.zoom);
  if (auto && !room.x && !room.y && fitScale(asset.metadata, frame, 'cover') !== null && !clip.effects.panel && !clip.effects.mask) return still('no-room');
  checkSubjectRequest(clip, asset, frame, request);
  const shown = cropShare(asset, frame, request.zoom), short = Math.min(asset.metadata!.width!, asset.metadata!.height!) * (request.size ?? 0);
  if (auto && ((room.x && short > AUTO_LIMITS.fill * shown.x * asset.metadata!.width!) || (room.y && short > AUTO_LIMITS.fill * shown.y * asset.metadata!.height!))) return still('too-close');
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') throw new SubjectTrackingError('FFmpeg is unavailable. Check FFmpeg readiness in Settings → Local Tools.');
  const filePath = (await confinedAssetPaths(project, projectDirectory, new Set([asset.id]))).get(asset.id);
  if (filePath === undefined) throw new SubjectTrackingError('That media file is not in this project.');
  return { clip, asset, followed: await followSubject({ ffmpegPath: ffmpeg.executablePath, filePath, clip, asset, frame, request, auto, signal }) };
}

/** Write the answer onto the clip. A string says why it does not fit. */
export function frameFollowedClip(clip: PersistedTimelineClip, asset: MediaAsset, frame: OutputFrame, { path, still }: Pick<FollowedSubject, 'path' | 'still'>, zoom = 1): PersistedTimelineClip | string {
  if (still === null) return followInFrame(clip, asset, frame, 'cover', path, { zoom });
  const fit = fitClipToFrame(asset, frame, 'cover', mirroredPoint(clip, still.point), zoom);
  return fit.success ? { ...withoutFramingKeyframes(clip), effects: { ...clip.effects, ...fit.effects } } : fit.error;
}

/** The editor asks with the edit on screen, which may not be saved yet. A newer request ends the one before it. */
export function createSubjectFollower(projects: { open(projectId: string): Promise<LocalProjectSnapshot | null>; resolveDirectory(projectId: string): Promise<string> }, mode: () => SubjectTrackingMode): (payload: unknown) => Promise<ApiResponse<FollowedSubject & { readonly zoom: number }>> {
  let current: AbortController | null = null;
  return async (payload) => {
    current?.abort();
    const controller = current = new AbortController();
    const input = isPlainRecord(payload) ? payload : {}, timeline = parseTimelineDocument(input.timeline);
    const { projectId, clipId, atMs, pointX, pointY } = input;
    if (timeline === null || typeof projectId !== 'string' || typeof clipId !== 'string' || typeof atMs !== 'number' || typeof pointX !== 'number' || typeof pointY !== 'number') {
      return fail('INVALID_INPUT', 'Choose a clip and a point in its picture.');
    }
    try {
      const project = await projects.open(projectId);
      if (project === null) return fail('PROJECT_NOT_FOUND', 'This project could not be opened.');
      const chosen = mode(), assetId = timeline.tracks.flatMap((track): readonly PersistedTimelineClip[] => track.clips).find((clip) => clip.id === clipId)?.assetId;
      const room = hasRoomToFollow(project.assets.find((asset) => asset.id === assetId)?.metadata, outputFrameFor({ timeline, assets: project.assets }));
      // A picture that already fits must come closer before it can move. Automatic tracking leaves it alone.
      const zoom = room.x || room.y || chosen === 'auto' ? 1 : 1.3;
      const { followed } = await followSubjectInProject({ ...project, timeline }, await projects.resolveDirectory(projectId), clipId, { atMs, point: { x: pointX, y: pointY }, zoom }, chosen, controller.signal);
      return ok({ ...followed, zoom });
    } catch (error) {
      return fail('UNKNOWN_ERROR', error instanceof SubjectTrackingError ? error.message : 'The subject could not be followed.');
    } finally { if (current === controller) current = null; }
  };
}

function readGreyFrames(ffmpegPath: string, filePath: string, clip: PersistedTimelineClip, aspect: number, signal?: AbortSignal): Promise<readonly GreyFrame[]> {
  const width = Math.max(16, Math.round(aspect >= 1 ? TRACKING_FRAME_PX : TRACKING_FRAME_PX * aspect)), height = Math.max(16, Math.round(aspect >= 1 ? TRACKING_FRAME_PX / aspect : TRACKING_FRAME_PX));
  const size = width * height, limit = Math.ceil((clip.sourceEndMs - clip.sourceStartMs) / 1_000 * TRACKING_FRAMES_PER_SECOND) + 1;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new SubjectTrackingError('Following the subject was cancelled.')); return; }
    const child = localProcesses.launch(() => spawn(ffmpegPath, [
      '-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-ss', (clip.sourceStartMs / 1_000).toFixed(3), '-t', ((clip.sourceEndMs - clip.sourceStartMs) / 1_000).toFixed(3), '-i', filePath,
      '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', `fps=${TRACKING_FRAMES_PER_SECOND},scale=${width}:${height}:flags=area,format=gray`, '-frames:v', String(limit), '-f', 'rawvideo', '-'
    ], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }));
    const frames: GreyFrame[] = [];
    let open = new Uint8Array(size), filled = 0;
    child.stdout!.on('data', (chunk: Buffer) => {
      for (let at = 0; at < chunk.length;) {
        const part = chunk.subarray(at, at + size - filled);
        open.set(part, filled);
        filled += part.length;
        at += part.length;
        if (filled === size) { frames.push({ width, height, pixels: open }); open = new Uint8Array(size); filled = 0; }
      }
    });
    const stop = (): void => { child.kill('SIGKILL'); };
    const timeout = setTimeout(stop, DECODE_TIMEOUT_MS);
    signal?.addEventListener('abort', stop, { once: true });
    const finish = (ok: boolean): void => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', stop);
      if (ok) resolve(frames);
      else reject(new SubjectTrackingError(signal?.aborted ? 'Following the subject was cancelled.' : 'FFmpeg could not read the picture of this clip.'));
    };
    child.once('error', () => finish(false));
    child.once('close', (code) => finish(code === 0));
  });
}
