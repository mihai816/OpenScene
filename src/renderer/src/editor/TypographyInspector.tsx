import { useEffect, useState, type ReactElement } from 'react';
import { applyCaptionPreset, CAPTION_ANIMATIONS, CAPTION_FONT_WEIGHTS, CAPTION_PLACEMENTS, CAPTION_STYLE_PRESETS, isAutomaticCaptionId, isSubtitleCaptionId, resolvedTitleStyle, type CaptionAnimation } from '../../../shared/captionStyle';
import { DEFAULT_TITLE, type TimelineTitleStyle } from '../../../shared/timelineTypes';
import { DEFAULT_TITLE_SHADOW, TITLE_FONT_FAMILIES, TITLE_FONT_LABELS, isCustomTitleFont, type TitleFontFamily } from '../../../shared/titleTypography';
import { Button } from '../ui';
import { PropertyGroup, PropertyRow, TimingInput } from './InspectorControls';
import { useCustomTitleFonts } from './useCustomTitleFonts';
import type { TimelineEditorController } from './useTimelineEditor';

const ANIMATION_LABELS: Readonly<Record<CaptionAnimation, string>> = { none: 'None', pop: 'Pop', fade: 'Fade', slideUp: 'Slide up' };

export function TypographyInspector({ editor }: { readonly editor: TimelineEditorController }): ReactElement {
  const [selectedId, setSelectedId] = useState('');
  const added = useCustomTitleFonts();
  const titles = editor.project?.timeline.titles ?? [];
  const title = titles.find(entry => entry.id === selectedId) ?? editor.titleAtPlayhead;
  const style = title ? resolvedTitleStyle(title) : null;
  const shadow = style?.shadow ?? DEFAULT_TITLE_SHADOW;
  const automaticCount = titles.filter(entry => isAutomaticCaptionId(entry.id)).length;
  useEffect(() => {
    const selected = titles.find(entry => entry.id === selectedId);
    if (selected && (editor.playheadMs < selected.timelineStartMs || editor.playheadMs >= selected.timelineEndMs)) setSelectedId('');
  }, [editor.playheadMs, selectedId, titles]);
  const changeStyle = (changes: Partial<TimelineTitleStyle>): void => {
    if (title && style) editor.editTitle(title.id, { style: { ...style, ...changes } });
  };

  return <section aria-label="Typography editor" className="typography-inspector">
    <fieldset className="inspector-fields" disabled={editor.isBusy}>
      <PropertyGroup title="Text">
        <div className="inspector-action-grid" role="toolbar" aria-label="Title controls">
          <Button className="inspector-action" onClick={() => setSelectedId(editor.addTitleAtPlayhead() ?? '')}>Add title</Button>
          <Button className="inspector-action" variant="stop" disabled={!title} onClick={() => { if (title) editor.deleteTitle(title.id); }}>Delete title</Button>
        </div>
        {titles.length > 0 && <select className="property-text-input" aria-label="Select title or caption" value={title?.id ?? ''} onChange={event => {
          const next = titles.find(entry => entry.id === event.currentTarget.value);
          if (next) { setSelectedId(next.id); editor.setPlayheadMs(next.timelineStartMs); }
        }}>
          <option value="" disabled>Select a title…</option>
          {titles.map(entry => <option key={entry.id} value={entry.id}>{entry.text.slice(0, 40) || 'Untitled'}</option>)}
        </select>}
        {title ? <input className="property-text-input typography-inspector__text" type="text" aria-label="Title text" value={title.text}
          onChange={event => editor.editTitle(title.id, { text: event.currentTarget.value })} />
          : <p className="inspector-help">Add a title at the playhead, or choose an existing title to edit its typography.</p>}
      </PropertyGroup>

      {title && style && <>
        <PropertyGroup title="Typography" onReset={() => editor.editTitle(title.id, { sizePx: DEFAULT_TITLE.sizePx, color: DEFAULT_TITLE.color, style: { ...style, fontWeight: 'regular', fontFamily: 'sans' } })}>
          <PropertyRow label="Font"><select className="property-text-input" aria-label="Title font family" value={style.fontFamily ?? 'sans'}
            onChange={event => changeStyle({ fontFamily: event.currentTarget.value as TitleFontFamily })}>
            {TITLE_FONT_FAMILIES.map(family => <option key={family} value={family}>{TITLE_FONT_LABELS[family]}</option>)}
            {added.fonts.map(font => <option key={font.family} value={font.family}>{font.label}</option>)}
            {isCustomTitleFont(style.fontFamily) && !added.fonts.some(font => font.family === style.fontFamily) && <option value={style.fontFamily}>Font not on this computer</option>}
          </select></PropertyRow>
          <Button className="inspector-action" onClick={() => void added.add().then(font => { if (font) changeStyle({ fontFamily: font.family }); })}>Add a font file…</Button>
          {added.error && <p className="inspector-help" role="alert">{added.error}</p>}
          <PropertyRow label="Size (px)"><input className="property-number-input" type="number" aria-label="Title size" value={title.sizePx} min={8} max={512}
            onChange={event => editor.editTitle(title.id, { sizePx: Number(event.currentTarget.value) })} /></PropertyRow>
          <PropertyRow label="Weight"><select className="property-text-input" aria-label="Title font weight" value={style.fontWeight} disabled={isCustomTitleFont(style.fontFamily)} title={isCustomTitleFont(style.fontFamily) ? 'An added font file has one weight.' : undefined}
            onChange={event => changeStyle({ fontWeight: event.currentTarget.value as TimelineTitleStyle['fontWeight'] })}>
            {CAPTION_FONT_WEIGHTS.map(weight => <option key={weight} value={weight}>{weight === 'bold' ? 'Bold' : 'Regular'}</option>)}
          </select></PropertyRow>
          <PropertyRow label="Colour"><input className="property-color-input" type="color" aria-label="Title colour" value={title.color}
            onChange={event => editor.editTitle(title.id, { color: event.currentTarget.value })} /><span className="property-value-chip">{title.color.toUpperCase()}</span></PropertyRow>
        </PropertyGroup>

        <PropertyGroup title="Text styles">
          <div className="text-style-presets" role="group" aria-label="Text style presets">
            {CAPTION_STYLE_PRESETS.map(preset => <button key={preset.id} type="button" title={preset.description} aria-label={`Apply ${preset.label} text style`}
              onClick={() => {
                const next = applyCaptionPreset(title, preset.id);
                editor.editTitle(title.id, { sizePx: next.sizePx, color: next.color, positionX: next.positionX, positionY: next.positionY, style: next.style });
              }}><span aria-hidden="true" style={{ color: preset.color, fontWeight: preset.style.fontWeight === 'bold' ? 700 : 400,
                WebkitTextStroke: `${Math.min(1.5, preset.style.outlineWidthPx / 4)}px ${preset.style.outlineColor}`, paintOrder: 'stroke fill',
                backgroundColor: preset.style.backgroundOpacity > 0 ? preset.style.backgroundColor : 'transparent' }}>Aa</span><small>{preset.label}</small></button>)}
          </div>
        </PropertyGroup>

        <PropertyGroup title="Spoken words" onReset={() => { const { highlightColor: _highlight, animation: _animation, ...plain } = style; editor.editTitle(title.id, { style: plain }); }}>
          <label className="inspector-toggle"><input type="checkbox" aria-label="Highlight the spoken word" checked={style.highlightColor !== undefined}
            onChange={event => { const { highlightColor: _highlight, ...plain } = style; editor.editTitle(title.id, { style: event.currentTarget.checked ? { ...plain, highlightColor: '#ffe14a' } : plain }); }} />Highlight the word being said</label>
          {style.highlightColor !== undefined && <PropertyRow label="Colour"><input className="property-color-input" type="color" aria-label="Spoken word colour" value={style.highlightColor}
            onChange={event => changeStyle({ highlightColor: event.currentTarget.value })} /></PropertyRow>}
          <PropertyRow label="Entrance"><select className="property-text-input" aria-label="Caption entrance" value={style.animation ?? 'none'}
            onChange={event => changeStyle({ animation: event.currentTarget.value as CaptionAnimation })}>
            {CAPTION_ANIMATIONS.map(animation => <option key={animation} value={animation}>{ANIMATION_LABELS[animation]}</option>)}
          </select></PropertyRow>
          {isSubtitleCaptionId(title.id) && <PropertyRow label="Split into"><select className="property-text-input" aria-label="Words per caption" value=""
            onChange={event => editor.restyleSpeechCaptions({ maxWords: Number(event.currentTarget.value) })}>
            <option value="" disabled>Words per caption…</option>
            {[1, 2, 3, 4, 6].map(count => <option key={count} value={count}>{count === 1 ? '1 word' : `${count} words`}</option>)}
          </select></PropertyRow>}
        </PropertyGroup>

        <PropertyGroup title="Outline" onReset={() => changeStyle({ outlineWidthPx: 0, outlineColor: '#000000' })}>
          <label className="inspector-toggle"><input type="checkbox" aria-label="Enable title outline" checked={style.outlineWidthPx > 0}
            onChange={event => changeStyle({ outlineWidthPx: event.currentTarget.checked ? 3 : 0 })} />Outline</label>
          <PropertyRow label="Colour"><input className="property-color-input" type="color" aria-label="Title outline colour" value={style.outlineColor}
            onChange={event => changeStyle({ outlineColor: event.currentTarget.value })} /></PropertyRow>
          <PropertyRow label="Width (px)"><input className="property-number-input" type="number" aria-label="Title outline width" min={0} max={24} value={style.outlineWidthPx}
            onChange={event => changeStyle({ outlineWidthPx: Number(event.currentTarget.value) })} /></PropertyRow>
        </PropertyGroup>

        <PropertyGroup title="Shadow" onReset={() => changeStyle({ shadow: { ...DEFAULT_TITLE_SHADOW } })}>
          <label className="inspector-toggle"><input type="checkbox" aria-label="Enable title shadow" checked={shadow.opacity > 0}
            onChange={event => changeStyle({ shadow: { ...shadow, opacity: event.currentTarget.checked ? 0.7 : 0 } })} />Text shadow</label>
          <PropertyRow label="Colour"><input className="property-color-input" type="color" aria-label="Title shadow colour" value={shadow.color}
            onChange={event => changeStyle({ shadow: { ...shadow, color: event.currentTarget.value } })} /></PropertyRow>
          <PropertyRow label="Opacity"><input className="property-slider" type="range" aria-label="Title shadow opacity" min={0} max={1} step={0.01} value={shadow.opacity}
            onChange={event => changeStyle({ shadow: { ...shadow, opacity: Number(event.currentTarget.value) } })} /><span className="property-value-chip">{Math.round(shadow.opacity * 100)}%</span></PropertyRow>
          <PropertyRow label="Offset X"><input className="property-number-input" type="number" aria-label="Title shadow offset X" min={-100} max={100} value={shadow.offsetX}
            onChange={event => changeStyle({ shadow: { ...shadow, offsetX: Number(event.currentTarget.value) } })} /></PropertyRow>
          <PropertyRow label="Offset Y"><input className="property-number-input" type="number" aria-label="Title shadow offset Y" min={-100} max={100} value={shadow.offsetY}
            onChange={event => changeStyle({ shadow: { ...shadow, offsetY: Number(event.currentTarget.value) } })} /></PropertyRow>
        </PropertyGroup>
        <PropertyGroup title="Background" onReset={() => changeStyle({ backgroundColor: '#000000', backgroundOpacity: 0, paddingPx: 0 })}>
          <label className="inspector-toggle"><input type="checkbox" aria-label="Enable title background" checked={style.backgroundOpacity > 0}
            onChange={event => changeStyle({ backgroundOpacity: event.currentTarget.checked ? 0.72 : 0 })} />Background plate</label>
          <PropertyRow label="Colour"><input className="property-color-input" type="color" aria-label="Title background colour" value={style.backgroundColor}
            onChange={event => changeStyle({ backgroundColor: event.currentTarget.value })} /></PropertyRow>
          <PropertyRow label="Opacity"><input className="property-slider" type="range" aria-label="Title background opacity" min={0} max={1} step={0.01} value={style.backgroundOpacity}
            onChange={event => changeStyle({ backgroundOpacity: Number(event.currentTarget.value) })} /><span className="property-value-chip">{Math.round(style.backgroundOpacity * 100)}%</span></PropertyRow>
          <PropertyRow label="Padding (px)"><input className="property-number-input" type="number" aria-label="Title background padding" min={0} max={64} value={style.paddingPx}
            onChange={event => changeStyle({ paddingPx: Number(event.currentTarget.value) })} /></PropertyRow>
        </PropertyGroup>

        <PropertyGroup title="Layout & timing" defaultExpanded={false}>
          <PropertyRow label="Anchor"><select className="property-text-input" aria-label="Title safe-area anchor" value={style.placement}
            onChange={event => changeStyle({ placement: event.currentTarget.value as TimelineTitleStyle['placement'] })}>
            {CAPTION_PLACEMENTS.map(placement => <option key={placement} value={placement}>{placement[0]?.toUpperCase()}{placement.slice(1)}</option>)}
          </select></PropertyRow>
          <PropertyRow label="Position X"><input className="property-number-input" type="number" aria-label="Title position X" value={title.positionX}
            onChange={event => editor.editTitle(title.id, { positionX: Number(event.currentTarget.value) })} /></PropertyRow>
          <PropertyRow label="Position Y"><input className="property-number-input" type="number" aria-label="Title position Y" value={title.positionY}
            onChange={event => editor.editTitle(title.id, { positionY: Number(event.currentTarget.value) })} /></PropertyRow>
          <PropertyRow label="Start (s)"><TimingInput key={`title-start-${title.id}`} resetKey={title.id} disabled={editor.isBusy} label="Title start in seconds" valueMs={title.timelineStartMs} onCommit={ms => editor.editTitle(title.id, { timelineStartMs: ms })} /></PropertyRow>
          <PropertyRow label="End (s)"><TimingInput key={`title-end-${title.id}`} resetKey={title.id} disabled={editor.isBusy} label="Title end in seconds" valueMs={title.timelineEndMs} onCommit={ms => editor.editTitle(title.id, { timelineEndMs: ms })} /></PropertyRow>
        </PropertyGroup>
        <Button className="inspector-action caption-style-apply" disabled={automaticCount === 0} onClick={() => editor.applyTitleStyleToAutomaticCaptions(title.id)}>
          Apply appearance to {automaticCount} automatic caption{automaticCount === 1 ? '' : 's'}
        </Button>
      </>}
    </fieldset>
  </section>;
}
