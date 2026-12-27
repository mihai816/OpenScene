import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react';

import { AGENT_FOCUS_CHOICE_LABELS } from '../../../shared/agentEditFocus';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '../../components/ui';
import { useAgentChat } from '../AgentChatContext';
import { readChatDraft, writeChatDraft } from '../agentChatDraft';
import type { TimelineEditorController } from '../editor/useTimelineEditor';
import { formatDuration } from '../format';
import { useI18n } from '../i18n';
import { setEditorGuideEnabled, setEditorGuideStep, useEditorGuide } from './editorGuidePreference';
import { GUIDE_CHAPTERS, GUIDE_STAGES, GUIDE_STEPS, guideStepIndex, type GuideExample, type GuideStep, type GuideView } from './editorGuideSteps';
import { clampGuideCard, placeGuideCard, type GuideRect } from './guidePlacement';
import { guideRange } from './guideRange';
import './editorGuide.css';

const VIEW_LABELS: Readonly<Record<GuideView, string>> = { chat: '채팅', timeline: '편집', canvas: '노드' };
const RING_INSET = 4;
/** Panels appear, move and close without telling the guide, so it looks again at this pace. */
/** Long enough to see the tick. */
const DONE_PAUSE_MS = 1_500;
const MEASURE_INTERVAL_MS = 250;

type Point = { readonly left: number; readonly top: number };
type Layout = { readonly ring: GuideRect | null; readonly card: Point };

type EditorGuideProps = {
  /** Null while a screen outside the three editing views is open. */
  readonly view: GuideView | null;
  readonly onOpenView?: ((view: GuideView) => void) | undefined;
  readonly locked: boolean;
  readonly editor?: Pick<TimelineEditorController, 'project' | 'selectedClip'> | undefined;
};

function rectOf(element: Element): GuideRect {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
}

/** The control to ring, and the area the card must leave clear: a control in the message box keeps the whole box usable. */
function findTarget(name: string): { readonly ring: GuideRect; readonly keepClear: GuideRect } | null {
  for (const element of document.querySelectorAll(`[data-guide="${name}"]`)) {
    const ring = rectOf(element);
    if (ring.width === 0 || ring.height === 0) continue;
    const group = element.parentElement?.closest('[data-guide]');
    return { ring, keepClear: group ? rectOf(group) : ring };
  }
  return null;
}

/** The space between the title bar and the status bar. */
function guideArea(): GuideRect {
  const top = document.querySelector('.desktop-shell__chrome')?.getBoundingClientRect().bottom ?? 0;
  const bottom = document.querySelector('.provider-usage-bar')?.getBoundingClientRect().top ?? window.innerHeight;
  return { left: 0, top, width: window.innerWidth, height: bottom - top };
}

export function EditorGuide({ view, onOpenView, locked, editor }: EditorGuideProps): ReactElement {
  const { t } = useI18n();
  const { input, setInput, setEditFocus, modelReady } = useAgentChat();
  const { stepId } = useEditorGuide();
  const index = guideStepIndex(stepId);
  const step: GuideStep = GUIDE_STEPS[index]!;
  const cardRef = useRef<HTMLElement | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [dragged, setDragged] = useState<Point | null>(null);
  const [stageId, setStageId] = useState<string>(GUIDE_STAGES[0].id);
  const [focusComposer, setFocusComposer] = useState(false);
  const lastExample = useRef('');
  /** Someone who goes back to a finished step wants to read it. */
  const walked = useRef(false);
  const inView = view === step.view;

  const measure = useCallback((): void => {
    const card = cardRef.current;
    if (!card) return;
    const size = { width: card.offsetWidth, height: card.offsetHeight };
    const area = guideArea();
    const target = findTarget(step.target);
    const next: Layout = {
      ring: target?.ring ?? null,
      card: dragged ? clampGuideCard(size, area, dragged.left, dragged.top) : placeGuideCard(inView ? target?.keepClear ?? null : null, size, area, findTarget('composer')?.keepClear ?? null)
    };
    setLayout(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
  }, [dragged, inView, step.target]);

  // Runs after every render: the card's own height changes with its content.
  useLayoutEffect(measure);
  useEffect(() => {
    const timer = window.setInterval(measure, MEASURE_INTERVAL_MS);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [measure]);

  useEffect(() => {
    if (!focusComposer || view !== 'chat') return;
    setFocusComposer(false);
    document.getElementById('edit-agent-prompt')?.focus();
  }, [focusComposer, view]);

  const goTo = (next: number): void => {
    walked.current = true;
    const target = GUIDE_STEPS[next];
    if (!target) return;
    setDragged(null);
    setEditorGuideStep(target.id);
    if (target.view !== view && !locked) onOpenView?.(target.view);
  };

  const applyExample = ({ focus, prompt }: GuideExample): void => {
    const draft = readChatDraft(input);
    const existing = draft.text.trim();
    // Trying another example replaces the last one; anything the person wrote stays.
    const text = existing === '' || existing === lastExample.current ? prompt : `${existing}\n${prompt}`;
    lastExample.current = text === prompt ? prompt : '';
    setEditFocus(focus);
    setInput(writeChatDraft({ ...draft, text }));
    if (view !== 'chat') onOpenView?.('chat');
    setFocusComposer(true);
  };

  const startDrag = (event: ReactPointerEvent<HTMLElement>): void => {
    const card = cardRef.current;
    const pressed = event.target as Element;
    // The step menu is a portal: its presses reach this handler through React without being in the header.
    if (!card || event.button !== 0 || !event.currentTarget.contains(pressed) || pressed.closest('button')) return;
    const origin = card.getBoundingClientRect();
    const offset = { left: event.clientX - origin.left, top: event.clientY - origin.top };
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent): void => setDragged({ left: next.clientX - offset.left, top: next.clientY - offset.top });
    const end = (): void => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  const range = guideRange(editor?.project?.timeline ?? null, editor?.selectedClip ?? null);
  const times = { start: formatDuration(range.startMs), end: formatDuration(range.endMs) };
  const audio = range.clip?.kind === 'audio';
  const rangeExample: GuideExample = {
    focus: audio ? 'sound' : 'colour',
    prompt: t(audio
      ? 'On the timeline, change only {start} to {end}: lower the volume by half. Leave everything else as it is.'
      : 'On the timeline, change only {start} to {end}: make the picture brighter. Leave everything else as it is.', times)
  };
  const stage = GUIDE_STAGES.find(item => item.id === stageId) ?? GUIDE_STAGES[0];
  const done = (step.id === 'import' && (editor?.project?.assets.length ?? 0) > 0) || (step.id === 'model' && modelReady);
  // A step that is already done has nothing left to say, so the guide does not wait there.
  useEffect(() => {
    const next = GUIDE_STEPS[index + 1];
    if (!done || walked.current || !next) return;
    const timer = window.setTimeout(() => setEditorGuideStep(next.id), DONE_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [done, index]);

  const renderExample = (example: GuideExample): ReactElement => <div className="editor-guide__example">
    <p className="editor-guide__prompt">{example.prompt}</p>
    <div className="editor-guide__example-actions">
      <span>{t('Focus')}: {t(AGENT_FOCUS_CHOICE_LABELS[example.focus].label)}</span>
      <Button size="sm" variant="default" disabled={locked} onClick={() => applyExample(example)}>{t('Put in message box')}</Button>
    </div>
  </div>;

  return <>
    {inView && layout?.ring && <div className="editor-guide__ring" aria-hidden="true" style={{
      left: layout.ring.left - RING_INSET, top: layout.ring.top - RING_INSET,
      width: layout.ring.width + RING_INSET * 2, height: layout.ring.height + RING_INSET * 2
    }} />}
    <aside ref={cardRef} className="editor-guide" aria-label={t('Guide')} style={layout?.card ?? { visibility: 'hidden' }}
      onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') event.stopPropagation(); }}>
      <header className="editor-guide__header" onPointerDown={startDrag} title={t('Drag to move')}>
        <span className="editor-guide__chapter">{t(step.chapter)}</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" aria-label={t('All guide steps')} title={t('All guide steps')}>
              {t('{current} of {total}', { current: index + 1, total: GUIDE_STEPS.length })}
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={4} className="editor-guide__menu">
            {GUIDE_CHAPTERS.map(chapter => <div key={chapter} role="group" aria-label={t(chapter)}>
              <DropdownMenuLabel>{t(chapter)}</DropdownMenuLabel>
              {GUIDE_STEPS.map((item, position) => item.chapter === chapter && <DropdownMenuItem key={item.id}
                aria-current={position === index ? 'step' : undefined} onSelect={() => goTo(position)}>{t(item.title)}</DropdownMenuItem>)}
            </div>)}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon" aria-label={t('Turn off guide')} title={t('Turn off guide (F1)')} onClick={() => setEditorGuideEnabled(false)}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" /></svg>
        </Button>
      </header>
      <div className="editor-guide__content">
        <div aria-live="polite">
          <h2>{t(step.title)}{done && <span className="editor-guide__done">✓ {t('Done')}</span>}</h2>
          <p>{t(step.body)}</p>
        </div>
        {!inView && onOpenView && <div className="editor-guide__elsewhere">
          <span>{t('This step is in {view}.', { view: t(VIEW_LABELS[step.view]) })}</span>
          <Button size="sm" variant="default" disabled={locked} onClick={() => onOpenView(step.view)}>{t('Open {view}', { view: t(VIEW_LABELS[step.view]) })}</Button>
        </div>}
        {inView && layout !== null && layout.ring === null && <p className="editor-guide__elsewhere">
          {t(editor?.project ? 'This control is hidden in the current layout.' : 'This control appears after you add a video.')}
        </p>}
        {(step.detail === 'range' || step.detail === 'range-request') && <figure className="editor-guide__range">
          <div className="editor-guide__track" aria-hidden="true">
            <span style={{ left: `${range.startMs / range.totalMs * 100}%`, width: `${(range.endMs - range.startMs) / range.totalMs * 100}%` }} />
          </div>
          <figcaption>
            <strong>{times.start} – {times.end}</strong>{' '}
            {range.clip ? t('Selected clip: {name}', { name: range.clip.name }) : t('Example times. Select a clip in Edit to use its own.')}
          </figcaption>
        </figure>}
        {step.detail === 'range-request' && renderExample(rangeExample)}
        {step.example && renderExample({ ...step.example, prompt: t(step.example.prompt) })}
        {step.detail === 'order' && <>
          <ol className="editor-guide__stages">
            {GUIDE_STAGES.map((item, position) => <li key={item.id}>
              {item.group !== GUIDE_STAGES[position - 1]?.group && <span className="editor-guide__group">{t(item.group)}</span>}
              <Button variant="navigation" size="sm" aria-pressed={item.id === stage.id} onClick={() => setStageId(item.id)}>
                <span aria-hidden="true">{position + 1}</span>{t(item.label)}
              </Button>
            </li>)}
          </ol>
          <p>{t(stage.why)}</p>
          {renderExample({ focus: stage.focus, prompt: t(stage.prompt) })}
        </>}
        {step.tip && <p className="editor-guide__tip"><strong>{t('Tip')}</strong> {t(step.tip)}</p>}
      </div>
      <footer className="editor-guide__footer">
        <Button size="sm" variant="ghost" disabled={index === 0} onClick={() => goTo(index - 1)}>{t('Back')}</Button>
        {index === GUIDE_STEPS.length - 1
          ? <Button size="sm" variant="primary" onClick={() => { setEditorGuideStep(GUIDE_STEPS[0].id); setEditorGuideEnabled(false); }}>{t('Finish guide')}</Button>
          : <Button size="sm" variant="primary" onClick={() => goTo(index + 1)}>{t('Next')}</Button>}
      </footer>
    </aside>
  </>;
}

/** Always in the status bar, so the guide is one click away in every layout. */
export function EditorGuideToggle(): ReactElement {
  const { t } = useI18n();
  const { enabled } = useEditorGuide();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'F1' || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      setEditorGuideEnabled(!enabled);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
  return <Button variant="ghost" size="sm" role="switch" aria-checked={enabled} className="editor-guide-toggle"
    title={t(enabled ? 'Turn off guide (F1)' : 'Turn on guide (F1)')} onClick={() => setEditorGuideEnabled(!enabled)}>
    {t('Guide')}<span className="editor-guide-toggle__track" aria-hidden="true" />
  </Button>;
}
