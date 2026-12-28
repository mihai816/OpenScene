import { useEffect, useRef, useState, type ReactElement } from 'react';
import { sourceTransportTargetMs } from '../../../shared/sourceMediaPreview';
import { SourceTransportIcon } from './SourceTransportIcon';
import { formatDuration } from '../format';
import { useI18n } from '../i18n';
import { PlayheadScrubber } from './workbench/PlayheadScrubber';

type PlaybackTransportProps = {
  readonly positionMs: number; readonly durationMs: number; readonly playing: boolean; readonly disabled: boolean;
  readonly onSeek: (ms: number) => void; readonly onToggle: () => void; readonly muted?: boolean; readonly onMute?: () => void;
};

export function ReviewPlaybackTransport({ seekDisabled = false, ...transport }: PlaybackTransportProps & { readonly seekDisabled?: boolean }): ReactElement {
  return (
    <div className="program-monitor__transport">
      <PlayheadScrubber playheadMs={transport.positionMs} durationMs={transport.durationMs} disabled={seekDisabled || transport.disabled}
        formatTime={formatDuration} onSeek={transport.onSeek} />
      <PlaybackTransport {...transport} />
    </div>
  );
}

/** Fills the screen with the preview these controls belong to. */
function FullScreenButton(): ReactElement {
  const { t } = useI18n();
  const button = useRef<HTMLButtonElement>(null);
  const [full, setFull] = useState(false);
  const [failed, setFailed] = useState(false);
  const preview = (): Element | null => button.current?.closest('.program-monitor, .source-media-preview') ?? null;
  useEffect(() => {
    const update = (): void => setFull(document.fullscreenElement !== null && document.fullscreenElement === preview());
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  const toggle = async (): Promise<void> => {
    try {
      setFailed(false);
      if (full) await document.exitFullscreen();
      else await preview()?.requestFullscreen();
    } catch { setFailed(true); }
  };
  const label = t(full ? 'Exit full screen' : 'Full screen');
  return <>
    <button ref={button} type="button" className="playback-transport__full-screen" aria-label={label}
      title={t(full ? 'Exit full screen (Esc)' : 'Show the video on the full screen. Press Esc to go back.')}
      onClick={event => {
        // After a mouse click, Space should play the video rather than press this again.
        if (event.detail > 0) event.currentTarget.blur();
        void toggle();
      }}>
      <SourceTransportIcon name={full ? 'exitFullScreen' : 'fullScreen'} /><span>{label}</span>
    </button>
    {failed && <span role="alert">{t('Full screen could not be opened.')}</span>}
  </>;
}

export function PlaybackTransport({ positionMs, durationMs, playing, disabled, onSeek, onToggle, muted, onMute }: PlaybackTransportProps): ReactElement {
  const { t } = useI18n();
  return <div className="playback-transport" role="group" aria-label={t('영상 재생 제어')}>
    <output className="playback-transport__time" aria-label={t('현재 위치 및 전체 길이')}>{formatDuration(positionMs)} / {formatDuration(durationMs)}</output>
    {(['start', 'back', 'play', 'forward', 'end'] as const).map(action => {
      const label = action === 'start' ? t('처음으로') : action === 'back' ? t('5초 뒤로') : action === 'forward' ? t('5초 앞으로') : action === 'end' ? t('끝으로') : playing ? t('일시정지') : t('재생');
      return <button key={action} type="button" aria-label={label} title={label} disabled={disabled}
        onClick={() => action === 'play' ? onToggle() : onSeek(sourceTransportTargetMs(positionMs, durationMs, action))}>
        <SourceTransportIcon name={action === 'play' && playing ? 'pause' : action} />
      </button>;
    })}
    {onMute && <button type="button" aria-label={muted ? t('소리 켜기') : t('음소거')} title={muted ? t('소리 켜기') : t('음소거')} aria-pressed={muted} disabled={disabled} onClick={onMute}><SourceTransportIcon name={muted ? 'muted' : 'sound'} /></button>}
    <FullScreenButton />
  </div>;
}
