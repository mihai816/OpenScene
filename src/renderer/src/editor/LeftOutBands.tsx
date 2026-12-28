import type { ReactElement } from 'react';
import { leftOutInClip } from '../../../shared/leftOut';
import { clipDurationMs } from '../../../shared/timelineClipGeometry';
import type { MediaAsset, TimelineClip } from '../../../shared/timelineTypes';
import { formatDuration } from '../format';
import { useI18n } from '../i18n';

/** Marks the parts of a clip that playing and exporting skip. */
export function LeftOutBands({ clip, assets }: { readonly clip: TimelineClip; readonly assets: readonly MediaAsset[] }): ReactElement | null {
  const { t } = useI18n(), asset = assets.find(item => item.id === clip.assetId), length = clipDurationMs(clip);
  if (!asset?.leftOut || length <= 0) return null;
  return <>{leftOutInClip(clip, asset).map(range => <span key={range.startMs} className="timeline-clip__left-out"
    style={{ insetInlineStart: `${(range.startMs - clip.timelineStartMs) / length * 100}%`, inlineSize: `${(range.endMs - range.startMs) / length * 100}%` }}
    title={t('Left out under Remove people, {time}. Playing and exporting skip this part.', { time: formatDuration(range.endMs - range.startMs) })} />)}</>;
}
