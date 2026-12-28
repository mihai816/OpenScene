import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { leftOutOnTimeline } from '../../../shared/leftOut';
import type { LocalProjectSnapshot, TimelineDocument } from '../../../shared/timelineTypes';
import { clampPlayheadMs, findPlaybackClipAt } from './editorTimelineView';

/** Longer than this and the computer was asleep or stuck, not playing. */
const MAX_STEP_MS = 1_500;

export function useTimelinePlayback(project: LocalProjectSnapshot | null) {
  const [playheadMs, setPlayheadMsState] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const positionByProject = useRef(new Map<string, number>());
  const currentPosition = useRef({ projectId: project?.id ?? null, playheadMs });
  const activePlaybackClip = useMemo(
    () => project === null ? null : findPlaybackClipAt(project.timeline, project.assets, playheadMs),
    [playheadMs, project]
  );

  useLayoutEffect(() => {
    currentPosition.current = { projectId: project?.id ?? null, playheadMs };
  }, [project?.id, playheadMs]);

  const resetPlayback = useCallback((nextProject: LocalProjectSnapshot | null) => {
    const previous = currentPosition.current;
    if (previous.projectId !== null) positionByProject.current.set(previous.projectId, previous.playheadMs);
    const nextPosition = nextProject === null ? 0 : clampPlayheadMs(nextProject.timeline, positionByProject.current.get(nextProject.id) ?? 0);
    setPlayheadMsState(nextPosition);
    setIsPlaying(false);
  }, []);

  const setPlayheadMs = useCallback((value: number, timeline?: TimelineDocument) => {
    setPlayheadMsState((current) => {
      const targetTimeline = timeline ?? project?.timeline;
      return targetTimeline === undefined ? current : clampPlayheadMs(targetTimeline, value);
    });
  }, [project]);

  const clampToTimeline = useCallback((timeline?: TimelineDocument) => {
    const targetTimeline = timeline ?? project?.timeline;
    if (targetTimeline !== undefined) setPlayheadMsState((current) => clampPlayheadMs(targetTimeline, current));
  }, [project]);

  useEffect(() => {
    if (!isPlaying || project === null) return undefined;
    // Timers run late. Counting ticks would fall behind the media, which would then be pulled back.
    let last = performance.now();
    // An export leaves these out, so playing jumps over them. Moving the playhead by hand still shows them.
    const gone = leftOutOnTimeline(project.timeline, project.assets);
    const interval = window.setInterval(() => {
      const now = performance.now(), elapsedMs = Math.min(MAX_STEP_MS, Math.round(now - last));
      last = now;
      setPlayheadMsState((current) => {
        const endMs = clampPlayheadMs(project.timeline, Number.MAX_SAFE_INTEGER);
        const reached = current + elapsedMs, skipped = gone.find(range => reached >= range.startMs && reached < range.endMs);
        const next = clampPlayheadMs(project.timeline, skipped?.endMs ?? reached);
        if (next >= endMs) setIsPlaying(false);
        return next;
      });
    }, 100);
    return () => window.clearInterval(interval);
  }, [isPlaying, project]);

  return { activePlaybackClip, clampToTimeline, isPlaying, playheadMs, resetPlayback, setIsPlaying, setPlayheadMs };
}
