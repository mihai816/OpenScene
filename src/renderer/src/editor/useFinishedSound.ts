import { useEffect, useMemo, useState } from 'react';
import { finishedSoundTimeline, needsFinishedSound } from '../../../shared/finishedSound';
import type { LocalProjectSnapshot, TimelineDocument } from '../../../shared/timelineTypes';

/** Long enough to finish dragging a slider. */
const SETTLE_MS = 500;

export type FinishedSound = { readonly status: 'raw' | 'preparing' | 'silent' } | { readonly status: 'ready'; readonly url: string } | { readonly status: 'failed'; readonly message: string };

/** The export's own sound for the edit on screen. Until it is ready the clips play as recorded. */
export function useFinishedSound(project: LocalProjectSnapshot | null): FinishedSound {
  const projectId = project?.id ?? null, timeline = project?.timeline;
  // Text, so an edit that cannot be heard leaves it equal and nothing is rendered again.
  const heard = useMemo(() => timeline === undefined || !needsFinishedSound(timeline) ? null : JSON.stringify(finishedSoundTimeline(timeline)), [timeline]);
  const key = projectId === null || heard === null ? null : `${projectId}:${heard}`;
  const [result, setResult] = useState<{ readonly key: string; readonly sound: FinishedSound } | null>(null);
  useEffect(() => {
    if (key === null || projectId === null || heard === null) return;
    let active = true;
    const settle = (sound: FinishedSound): void => { if (active) setResult({ key, sound }); };
    const timer = window.setTimeout(() => {
      void window.videoTool.prepareFinishedSound({ projectId, timeline: JSON.parse(heard) as TimelineDocument }).then(
        response => settle(!response.ok ? { status: 'failed', message: response.error.message } : response.value === null ? { status: 'silent' } : { status: 'ready', url: response.value.url }),
        (error: unknown) => settle({ status: 'failed', message: error instanceof Error ? error.message : String(error) }));
    }, SETTLE_MS);
    return () => { active = false; window.clearTimeout(timer); };
  }, [key]);
  return key === null ? { status: 'raw' } : result?.key === key ? result.sound : { status: 'preparing' };
}
