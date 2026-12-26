import { spawn } from 'node:child_process';
import { FOLLOW_ZOOM, fitScale, hasRoomToFollow, type PathPoint, type PicturePoint } from '../shared/clipFraming';
import { cameraPath, lostStretches, SubjectTracker, SUBJECT_SIZE, TRACKING_FRAME_PX, TRACKING_FRAMES_PER_SECOND, type GreyFrame, type TrackedPoint } from '../shared/subjectTracking';
import { outputFrameFor, type OutputFrame } from '../shared/outputFrame';
import type { ApiResponse } from '../shared/models';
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
export type FollowedSubject = { readonly path: readonly PathPoint[]; readonly lost: readonly { readonly startMs: number; readonly endMs: number }[] };

/** What can be refused without opening the video. */
export function checkSubjectRequest(clip: PersistedTimelineClip, asset: MediaAsset | undefined, frame: OutputFrame, { atMs, point, size = SUBJECT_SIZE.default, zoom = 1 }: SubjectRequest): { readonly x: boolean; readonly y: boolean } {
    if (asset?.kind !== 'video') throw new SubjectTrackingError('Choose a video clip. A still picture has nothing to follow.');
  if (clip.effects.panel) throw new SubjectTrackingError('This clip fills a panel row, which crops it already. Use clip.panel to reframe it.');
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
export async function followSubject(input: { readonly ffmpegPath: string; readonly filePath: string; readonly clip: PersistedTimelineClip; readonly asset: MediaAsset; readonly frame: OutputFrame; readonly request: SubjectRequest; readonly signal?: AbortSignal | undefined }): Promise<FollowedSubject> {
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
  const path = cameraPath(points, axes);
  return { path, lost: lostStretches(points) };
}

/** Find the clip, check the request and follow the subject. */
export async function followSubjectInProject(project: LocalProjectSnapshot, projectDirectory: string, clipId: string, request: SubjectRequest, signal?: AbortSignal): Promise<{ readonly clip: PersistedTimelineClip; readonly asset: MediaAsset; readonly followed: FollowedSubject }> {
  const clip = project.timeline.tracks.find((track) => track.kind === 'video' && track.clips.some((entry) => entry.id === clipId))?.clips.find((entry) => entry.id === clipId);
  const asset = project.assets.find((candidate) => candidate.id === clip?.assetId);
  if (!clip || !asset) throw new SubjectTrackingError('That video clip is not on this timeline.');
  const frame = outputFrameFor({ timeline: project.timeline, assets: project.assets });
  // Refuse a bad request before decoding anything.
  checkSubjectRequest(clip, asset, frame, request);
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') throw new SubjectTrackingError('FFmpeg is unavailable. Check FFmpeg readiness in Settings → Local Tools.');
  const filePath = (await confinedAssetPaths(project, projectDirectory, new Set([asset.id]))).get(asset.id);
  if (filePath === undefined) throw new SubjectTrackingError('That media file is not in this project.');
  return { clip, asset, followed: await followSubject({ ffmpegPath: ffmpeg.executablePath, filePath, clip, asset, frame, request, signal }) };
}

/** The editor asks with the edit on screen, which may not be saved yet. A newer request ends the one before it. */
export function createSubjectFollower(projects: { open(projectId: string): Promise<LocalProjectSnapshot | null>; resolveDirectory(projectId: string): Promise<string> }): (payload: unknown) => Promise<ApiResponse<FollowedSubject>> {
  let current: AbortController | null = null;
  return async (payload) => {
    current?.abort();
    const controller = current = new AbortController();
    const input = isPlainRecord(payload) ? payload : {}, timeline = parseTimelineDocument(input.timeline);
    const { projectId, clipId, atMs, pointX, pointY, zoom } = input;
    if (timeline === null || typeof projectId !== 'string' || typeof clipId !== 'string' || typeof atMs !== 'number' || typeof pointX !== 'number' || typeof pointY !== 'number' || (zoom !== undefined && typeof zoom !== 'number')) {
      return fail('INVALID_INPUT', 'Choose a clip and a point in its picture.');
    }
    try {
      const project = await projects.open(projectId);
      if (project === null) return fail('PROJECT_NOT_FOUND', 'This project could not be opened.');
      const { followed } = await followSubjectInProject({ ...project, timeline }, await projects.resolveDirectory(projectId), clipId, { atMs, point: { x: pointX, y: pointY }, zoom }, controller.signal);
      return ok(followed);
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
