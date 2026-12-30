import { ClipFadeControls } from './ClipFadeControls';
import { ClipPanelControls } from './ClipPanelControls';
import { PropertyGroup, PropertyRow, TimingInput } from './InspectorControls';
import { useI18n } from '../i18n';
import { TypographyInspector } from './TypographyInspector';
import { VisualEffectsInspector } from './VisualEffectsInspector';
import { useEffect, useState, type ReactElement } from 'react';

import { fitClipToFrame, type ClipFitMode } from '../../../shared/clipFraming';
import { AUDIO_TRACK_MIX_RANGES, CLIP_EFFECT_RANGES, CLIP_SCALE_CONTROL_MAX, DEFAULT_CLIP_EFFECTS, TRANSITION_TYPES } from '../../../shared/timelineTypes';
import { DEFAULT_CHROMA_KEY_STRENGTH, type ChromaKey } from '../../../shared/chromaKey';
import type { TransitionType } from '../../../shared/timelineTypes';
import { clipDurationMs, clipTimelineEndMs } from '../../../shared/timelineClipGeometry';
import { timelineDurationMs } from '../../../shared/timelineLogic';
import { STILL_DEFAULT_HOLD_MS } from '../../../shared/timelineStills';
import { formatDuration, formatTimestamp } from '../format';
import { Button, MetadataList, PanelHeading, TabPanel, Tabs } from '../ui';
import type { TabDefinition } from '../ui';
import {
  effectDbToVolume,
  effectPercentToOpacity,
  effectPercentToScale,
  effectUnitToPercent,
  effectVolumeToDb
} from './clipEffectControls';
import { ClipMaskControls } from './ClipMaskControls';
import { SubjectTrackingControls } from './SubjectTrackingControls';
import { useExportFrame } from './exportFramePreference';
import type { InspectorTabId } from './TimelineEditor';
import type { TimelineEditorController } from './useTimelineEditor';

type InspectorPanelProps = {
  readonly activeTabId: InspectorTabId;
  readonly editor: TimelineEditorController;
  readonly onActiveTabChange: (tabId: InspectorTabId) => void;
  readonly tabs: readonly TabDefinition<InspectorTabId>[];
};

type InspectorContentProps = {
  readonly editor: TimelineEditorController;
};

/*
  Transitions.

  Between two clips, so there is nothing to select and the playhead is the only
  thing that can point at one. Park it near a cut and these controls apply to
  that cut; away from every cut they say so rather than disappearing, because a
  control that vanishes reads as a broken build.
*/
const TRANSITION_LABELS: Readonly<Record<TransitionType, string>> = {
  fade: 'Fade',
  crossfade: 'Crossfade',
  dipToBlack: 'Dip to black',
  zoom: 'Zoom',
  whip: 'Whip pan',
  slideLeft: 'Slide left',
  slideRight: 'Slide right',
  slideUp: 'Slide up',
  slideDown: 'Slide down',
  defocus: 'Out of focus'
};

function TransitionControls({ editor }: InspectorContentProps): ReactElement {
  const cut = editor.cutAtPlayhead;
  const transition = editor.transitionAtPlayhead;

  return (
    <PropertyGroup title="Transition">
      {cut === null ? (
        <div className="empty-slate">
          Move the playhead to a cut — where two clips touch — to put a transition on it.
        </div>
      ) : (
        <>
          <div className="inspector-action-grid" role="toolbar" aria-label="Transition controls">
            {TRANSITION_TYPES.map((type) => (
              <Button
                key={type}
                className="inspector-action"
                variant={transition?.type === type ? 'primary' : 'default'}
                onClick={() => editor.setTransitionAtPlayhead(type)}
              >
                {TRANSITION_LABELS[type]}
              </Button>
            ))}
            {transition !== null && (
              <Button className="inspector-action" variant="stop" onClick={editor.removeTransitionAtPlayhead}>
                Remove
              </Button>
            )}
          </div>

          <PropertyRow label="At"><span className="property-value-chip">{formatDuration(cut.cutMs)}</span></PropertyRow>

          {transition !== null && (
            <PropertyRow label="Length">
              <input
                className="property-number-input"
                type="number"
                aria-label="Transition length in milliseconds"
                value={transition.durationMs}
                min={100}
                step={100}
                onChange={(event) =>
                  editor.setTransitionAtPlayhead(transition.type, Number(event.currentTarget.value))
                }
              />
            </PropertyRow>
          )}
        </>
      )}
    </PropertyGroup>
  );
}

function SelectionInspector({ editor }: InspectorContentProps): ReactElement {
  const { t } = useI18n();
  const [section, setSection] = useState<'edit' | 'video' | 'effects' | 'audio' | 'text'>('edit');
  const clip = editor.selectedClip;
  const effects = clip?.clip.effects ?? DEFAULT_CLIP_EFFECTS;
  const opacityPercent = effectUnitToPercent(effects.opacity);
  const scalePercent = effectUnitToPercent(effects.scale);
  const volumeDb = effectVolumeToDb(effects.volume);
  const frame = useExportFrame(editor.project);
  const fitTo = (mode: ClipFitMode) => clip === null || frame === null || effects.mask ? null : fitClipToFrame(clip.asset ?? undefined, frame, mode);
  const fits = { contain: fitTo('contain'), cover: fitTo('cover') };
  const canCut = clip !== null && editor.playheadMs > clip.clip.timelineStartMs && editor.playheadMs < clipTimelineEndMs(clip.clip);
  const projectTimelineDurationMs = editor.project === null ? 0 : timelineDurationMs(editor.project.timeline);
  useEffect(() => {
    if (((section === 'video' || section === 'effects') && clip?.asset?.kind === 'audio') || (section === 'audio' && clip?.asset?.kind === 'image')) setSection('edit');
  }, [clip?.asset?.kind, section]);

  return (
    <section className="clip-controls inspector-section" aria-label="Selected clip controls">
      <h3 className="inspector-section__title">
        {section === 'text' ? 'Titles & captions' : clip === null ? 'No clip selected' : clip.asset?.displayName ?? 'Missing asset'}
      </h3>
      <div className="inspector-categories" role="group" aria-label="Clip editing categories">
        {(['edit', 'video', 'effects', 'audio', 'text'] as const).map(id => <button key={id} type="button" aria-pressed={section === id}
          disabled={((id === 'video' || id === 'effects') && clip?.asset?.kind === 'audio') || (id === 'audio' && clip?.asset?.kind === 'image')}
          onClick={() => setSection(id)}>{({ edit: 'Edit', video: 'Video', effects: 'Effects', audio: 'Audio', text: 'Text' })[id]}</button>)}
      </div>

      {editor.project === null ? (
        <div className="empty-slate">Create or open a project before editing clips.</div>
      ) : clip === null && section !== 'text' ? (
        <div className="empty-slate">Select a clip on the timeline to edit its timing, picture and sound.</div>
      ) : clip === null ? null : (
        <>
          <div className="inspector-selection-summary"><span>{clip.asset?.kind ?? 'Clip'} · {clip.track.name}</span><strong>{formatDuration(clipDurationMs(clip.clip))}</strong></div>
          <fieldset className="inspector-fields" disabled={editor.isBusy}>
          <ClipFadeControls effects={effects} durationMs={clipDurationMs(clip.clip)} onChange={editor.updateSelectedClipEffects} resetKey={`${editor.project?.id}/${clip.clip.id}`} disabled={editor.isBusy} />
          <div hidden={section !== 'edit'}>
          <PropertyGroup title="Cut & trim">
            <p className="inspector-help">Cuts use the playhead position. Move it inside the selected clip.</p>
            <PropertyRow label="Playhead (s)">
              <TimingInput
                label="Playhead position in seconds"
                valueMs={editor.playheadMs}
                minMs={0}
                maxMs={projectTimelineDurationMs}
                disabled={editor.isBusy}
                resetKey={editor.project.id}
                onCommit={editor.setPlayheadMs}
              />
            </PropertyRow>
            <div className="inspector-action-grid" role="toolbar" aria-label="Selected clip trim controls">
              <Button className="inspector-action inspector-action--wide" disabled={!canCut} onClick={editor.splitAtPlayhead}>Split at playhead</Button>
              <Button className="inspector-action" disabled={!canCut} onClick={() => editor.trimClipTo(clip.clip.id, 'left', editor.playheadMs)}>Trim start here</Button>
              <Button className="inspector-action" disabled={!canCut} onClick={() => editor.trimClipTo(clip.clip.id, 'right', editor.playheadMs)}>Trim end here</Button>
              <Button className="inspector-action" onClick={editor.duplicateSelectedClip}>Duplicate clip</Button>
              <Button className="inspector-action" variant="stop" onClick={editor.deleteSelectedClip}>Delete selection</Button>
            </div>
          </PropertyGroup>

          <PropertyGroup title="Timing">
            <PropertyRow label="Start (s)"><TimingInput key={`clip-start-${clip.clip.id}`} resetKey={clip.clip.id} disabled={editor.isBusy} label="Clip timeline start in seconds" valueMs={clip.clip.timelineStartMs} onCommit={ms => editor.moveSelectedClip(ms - clip.clip.timelineStartMs)} /></PropertyRow>
            <PropertyRow label="End (s)"><TimingInput key={`clip-end-${clip.clip.id}`} resetKey={clip.clip.id} disabled={editor.isBusy} label="Clip timeline end in seconds" valueMs={clipTimelineEndMs(clip.clip)} onCommit={ms => editor.trimClipTo(clip.clip.id, 'right', ms)} /></PropertyRow>
            <MetadataList
              className="editor-meta"
              items={[
                { term: 'Source in', description: formatDuration(clip.clip.sourceStartMs) },
                { term: 'Source out', description: formatDuration(clip.clip.sourceEndMs) }
              ]}
            />
          </PropertyGroup>

          {/*
            Speed sits with timing rather than with the transform: it is the one
            control here that changes how much room the clip takes, and putting
            it beside opacity would suggest otherwise.
          */}
          <PropertyGroup title="Speed" onReset={() => editor.updateSelectedClipEffects({ speed: 1 })}>
            <PropertyRow label="Rate">
              <input
                className="property-number-input"
                type="number"
                aria-label="Clip speed"
                value={effects.speed ?? 1}
                min={CLIP_EFFECT_RANGES.speed.min}
                max={CLIP_EFFECT_RANGES.speed.max}
                step={0.25}
                onChange={(event) => editor.updateSelectedClipEffects({ speed: Number(event.currentTarget.value) })}
              />
            </PropertyRow>
            <PropertyRow label="Length">
              <span className="property-value-chip">{formatDuration(clipDurationMs(clip.clip))}</span>
            </PropertyRow>
          </PropertyGroup>
          <TransitionControls editor={editor} />
          </div>
          <div hidden={section !== 'video'}>

          <PropertyGroup title="Colour" onReset={() => editor.updateSelectedClipEffects({ brightness: 0, contrast: 1, saturation: 1, ...((effects.chromaKey ?? 'none') === 'none' ? {} : { chromaKey: 'none' as const }) })}>
            <PropertyRow label="Brightness">
              <input
                className="property-slider"
                type="range"
                aria-label="Clip brightness"
                value={effects.brightness ?? 0}
                min={CLIP_EFFECT_RANGES.brightness.min}
                max={CLIP_EFFECT_RANGES.brightness.max}
                step={0.05}
                onChange={(event) => editor.updateSelectedClipEffects({ brightness: Number(event.currentTarget.value) })}
              />
              <span className="property-value-chip">{(effects.brightness ?? 0).toFixed(2)}</span>
            </PropertyRow>
            <PropertyRow label="Contrast">
              <input
                className="property-slider"
                type="range"
                aria-label="Clip contrast"
                value={effects.contrast ?? 1}
                min={CLIP_EFFECT_RANGES.contrast.min}
                max={CLIP_EFFECT_RANGES.contrast.max}
                step={0.05}
                onChange={(event) => editor.updateSelectedClipEffects({ contrast: Number(event.currentTarget.value) })}
              />
              <span className="property-value-chip">{(effects.contrast ?? 1).toFixed(2)}</span>
            </PropertyRow>
            <PropertyRow label="Saturation">
              <input
                className="property-slider"
                type="range"
                aria-label="Clip saturation"
                value={effects.saturation ?? 1}
                min={CLIP_EFFECT_RANGES.saturation.min}
                max={CLIP_EFFECT_RANGES.saturation.max}
                step={0.05}
                onChange={(event) => editor.updateSelectedClipEffects({ saturation: Number(event.currentTarget.value) })}
              />
              <span className="property-value-chip">{(effects.saturation ?? 1).toFixed(2)}</span>
            </PropertyRow>
            <PropertyRow label="Screen">
              <select className="property-text-input" aria-label="Remove a studio screen" value={effects.chromaKey ?? 'none'}
                onChange={(event) => editor.updateSelectedClipEffects({ chromaKey: event.currentTarget.value as ChromaKey })}>
                <option value="none">Keep</option>
                <option value="green">Remove green</option>
                <option value="blue">Remove blue</option>
              </select>
            </PropertyRow>
            {(effects.chromaKey ?? 'none') !== 'none' && (
              <PropertyRow label="Strength">
                <input className="property-slider" type="range" aria-label="Screen removal strength" min={0} max={100}
                  value={Math.round((effects.chromaKeyStrength ?? DEFAULT_CHROMA_KEY_STRENGTH) * 100)}
                  onChange={(event) => editor.updateSelectedClipEffects({ chromaKeyStrength: Number(event.currentTarget.value) / 100 })} />
                <span className="property-value-chip">{Math.round((effects.chromaKeyStrength ?? DEFAULT_CHROMA_KEY_STRENGTH) * 100)}%</span>
              </PropertyRow>
            )}
          </PropertyGroup>

          <PropertyGroup title={t('Mirror')}>
            <div className="inspector-action-grid">
              <Button className="inspector-action inspector-action--wide" aria-pressed={effects.mirrored === true} disabled={frame === null} title={t('For footage filmed through a mirror, when words read backwards')}
                onClick={() => { if (frame) editor.mirrorSelectedClip(effects.mirrored !== true, frame); }}>{t(effects.mirrored ? 'Show as filmed' : 'Swap left and right')}</Button>
            </div>
          </PropertyGroup>

          <ClipPanelControls panel={effects.panel} onChange={panel => editor.updateSelectedClipEffects({ panel })} />

          {effects.panel === undefined && <ClipMaskControls effects={effects} source={clip?.asset?.metadata ?? undefined} frame={frame} onChange={editor.updateSelectedClipEffects} />}

          {effects.panel === undefined && <PropertyGroup title="Transform" onReset={() => editor.updateSelectedClipEffects({ positionX: 0, positionY: 0, scale: 1, rotation: 0 })}>
            <div className="inspector-action-grid" role="toolbar" aria-label="Fit clip to the output frame">
              {(['contain', 'cover'] as const).map((mode) => {
                const fit = fits[mode];
                return (
                  <Button
                    key={mode}
                    className="inspector-action"
                    disabled={fit === null || !fit.success}
                    title={fit?.success === false ? fit.error : mode === 'contain' ? 'Show the whole picture inside the frame' : 'Fill the frame, cropping what does not fit'}
                    onClick={() => { if (fit?.success) editor.updateSelectedClipEffects(fit.effects); }}
                  >
                    {mode === 'contain' ? 'Fit frame' : 'Fill frame'}
                  </Button>
                );
              })}
            </div>
            {clip?.asset?.kind === 'video' && <SubjectTrackingControls editor={editor} ready={frame !== null} />}
            <PropertyRow label="Position">
              <span className="property-axis-label" aria-hidden="true">X</span>
              <input
                className="property-number-input"
                type="number"
                aria-label="Clip effect position X"
                value={effects.positionX}
                min={CLIP_EFFECT_RANGES.positionX.min}
                max={CLIP_EFFECT_RANGES.positionX.max}
                onChange={(event) => editor.updateSelectedClipEffects({ positionX: Number(event.currentTarget.value) })}
              />
              <span className="property-axis-label" aria-hidden="true">Y</span>
              <input
                className="property-number-input"
                type="number"
                aria-label="Clip effect position Y"
                value={effects.positionY}
                min={CLIP_EFFECT_RANGES.positionY.min}
                max={CLIP_EFFECT_RANGES.positionY.max}
                onChange={(event) => editor.updateSelectedClipEffects({ positionY: Number(event.currentTarget.value) })}
              />
            </PropertyRow>
            <PropertyRow label="Scale">
              <input
                className="property-slider"
                type="range"
                aria-label="Clip effect scale"
                min={CLIP_EFFECT_RANGES.scale.min * 100}
                max={Math.max(CLIP_SCALE_CONTROL_MAX * 100, scalePercent)}
                value={scalePercent}
                onChange={(event) => editor.updateSelectedClipEffects({ scale: effectPercentToScale(Number(event.currentTarget.value)) })}
              />
              <span className="property-value-chip">{scalePercent}%</span>
            </PropertyRow>
            <PropertyRow label="Rotation">
              <input
                className="property-slider"
                type="range"
                aria-label="Clip effect rotation"
                min="0"
                max="360"
                value={effects.rotation}
                onChange={(event) => editor.updateSelectedClipEffects({ rotation: Number(event.currentTarget.value) })}
              />
              <span className="property-dial" aria-hidden="true" title="Rotation Angle Indicator">
                <span className="property-dial__needle" style={{ transform: `translate(-50%, -100%) rotate(${effects.rotation}deg)` }} />
              </span>
              <span className="property-value-chip">{effects.rotation}°</span>
            </PropertyRow>
          </PropertyGroup>}

          <PropertyGroup title="Opacity" onReset={() => editor.updateSelectedClipEffects({ opacity: 1 })}>
            <PropertyRow label="Opacity">
              <input
                className="property-slider"
                type="range"
                aria-label="Clip effect opacity"
                min={CLIP_EFFECT_RANGES.opacity.min * 100}
                max={CLIP_EFFECT_RANGES.opacity.max * 100}
                value={opacityPercent}
                onChange={(event) => editor.updateSelectedClipEffects({ opacity: effectPercentToOpacity(Number(event.currentTarget.value)) })}
              />
              <span className="property-value-chip">{opacityPercent}%</span>
            </PropertyRow>
          </PropertyGroup>
          </div>
          <div hidden={section !== 'effects'}><VisualEffectsInspector editor={editor} /></div>
          <div hidden={section !== 'audio'}>

          <PropertyGroup title="Audio" onReset={() => editor.updateSelectedClipEffects({ volume: 1, denoise: 0 })}>
            <PropertyRow label="Volume">
              <input
                className="property-slider"
                type="range"
                aria-label="Clip effect volume"
                min={CLIP_EFFECT_RANGES.volumeDb.min}
                max={CLIP_EFFECT_RANGES.volumeDb.max}
                value={volumeDb}
                onChange={(event) => editor.updateSelectedClipEffects({ volume: effectDbToVolume(Number(event.currentTarget.value)) })}
              />
              <span className="property-value-chip">{volumeDb} dB</span>
            </PropertyRow>
            <PropertyRow label="Noise">
              <input className="property-slider" type="range" aria-label="Noise reduction" title="Heard after a moment in the preview, and in the exported video"
                min={0} max={100} value={Math.round((effects.denoise ?? 0) * 100)}
                onChange={(event) => editor.updateSelectedClipEffects({ denoise: Number(event.currentTarget.value) / 100 })} />
              <span className="property-value-chip">{Math.round((effects.denoise ?? 0) * 100)}%</span>
            </PropertyRow>
            {clip.track.kind === 'audio' && (
              <PropertyRow label="Duck">
                <input className="property-slider" type="range" aria-label="Lower this track under speech" title="Lowers the whole track while other sound plays. Heard after a moment in the preview, and in the exported video"
                  min={AUDIO_TRACK_MIX_RANGES.duckDb.min} max={AUDIO_TRACK_MIX_RANGES.duckDb.max} value={clip.track.mix.duckDb ?? 0}
                  onChange={(event) => editor.setTrackDucking(clip.track.id, Number(event.currentTarget.value))} />
                <span className="property-value-chip">{clip.track.mix.duckDb ? `−${clip.track.mix.duckDb} dB` : 'Off'}</span>
              </PropertyRow>
            )}
            <PropertyRow label="Loudness">
              <select className="property-text-input" aria-label="Export loudness" value={editor.project?.timeline.loudnessLufs ?? ''}
                onChange={(event) => editor.setExportLoudness(event.currentTarget.value === '' ? null : Number(event.currentTarget.value))}>
                <option value="">As mixed</option>
                {[...new Set([-14, -16, -23, ...(editor.project?.timeline.loudnessLufs === undefined ? [] : [editor.project.timeline.loudnessLufs])])]
                  .map((lufs) => <option key={lufs} value={lufs}>{lufs === -14 ? 'Social (−14 LUFS)' : `${lufs} LUFS`}</option>)}
              </select>
            </PropertyRow>
            {clip.asset?.kind === 'video' && (
              <PropertyRow label="Embedded">
                <Button
                  className="inspector-action"
                  disabled={editor.isBusy}
                  title="Extract the native sound, align it on an audio track, and mute this video clip"
                  onClick={() => void editor.detachSelectedClipAudio()}
                >
                  {editor.isBusy ? 'Extracting…' : 'Detach audio'}
                </Button>
              </PropertyRow>
            )}
          </PropertyGroup>
          </div>
          </fieldset>
        </>
      )}

      {editor.project !== null && <div hidden={section !== 'text'}><TypographyInspector editor={editor} /></div>}

      {editor.activePlaybackClip !== null && section === 'edit' && (
        <PropertyGroup title="Playback">
          <PropertyRow label="Playhead"><span className="property-value-chip">{formatDuration(editor.playheadMs)}</span></PropertyRow>
          <PropertyRow label="Source time"><span className="property-value-chip">{formatDuration(editor.activePlaybackClip.sourceTimeMs)}</span></PropertyRow>
        </PropertyGroup>
      )}
    </section>
  );
}

function AssetInspector({ editor }: InspectorContentProps): ReactElement {
  const asset = editor.selectedAsset;

  if (editor.project === null) {
    return <div className="empty-slate">Create or open a project before inspecting asset metadata.</div>;
  }

  if (asset === null) {
    return <div className="empty-slate">Select an imported asset to inspect its local metadata.</div>;
  }

  return (
    <section className="clip-controls inspector-section" aria-label="Selected asset metadata">
      <h3 className="inspector-section__title">{asset.displayName}</h3>
      <PropertyGroup title="Details">
        <PropertyRow label="Imported"><span className="property-value-chip">{formatTimestamp(asset.createdAt)}</span></PropertyRow>
        <PropertyRow label="Kind"><span className="property-value-chip property-value-chip--capitalize">{asset.kind}</span></PropertyRow>
        <PropertyRow label={asset.kind === 'image' ? 'Default hold' : 'Duration'}>
          <span className="property-value-chip">
            {asset.kind === 'image' ? formatDuration(STILL_DEFAULT_HOLD_MS) : asset.metadata === null ? 'Pending' : formatDuration(asset.metadata.durationMs)}
          </span>
        </PropertyRow>
      </PropertyGroup>
    </section>
  );
}

export function InspectorPanel({ activeTabId, editor, onActiveTabChange, tabs }: InspectorPanelProps): ReactElement {
  return (
    <aside className="inspector-panel" aria-labelledby="inspector-title">
      <PanelHeading>
        <h2 id="inspector-title" className="inspector-panel__title">Properties</h2>
      </PanelHeading>

      <Tabs activeTabId={activeTabId} idBase="inspector" tabs={tabs} onActiveTabChange={onActiveTabChange} aria-label="Inspector sections" />

      <div className="inspector-panel__content">
        <TabPanel activeTabId={activeTabId} idBase="inspector" tabId="selection">
          <SelectionInspector editor={editor} />
        </TabPanel>

        <TabPanel activeTabId={activeTabId} idBase="inspector" tabId="asset">
          <AssetInspector editor={editor} />
        </TabPanel>

      </div>
    </aside>
  );
}
