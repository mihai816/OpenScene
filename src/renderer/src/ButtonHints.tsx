import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';

const SHOW_AFTER_MS = 350;
/** Moving along a toolbar shows the next hint at once. */
const KEEP_WARM_MS = 400;
const EDGE_GAP_PX = 6;

type Hint = { readonly text: string; readonly target: HTMLElement };
type Box = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
type Size = { readonly width: number; readonly height: number };

/** Its description, or its spoken name when the button does not already show it. */
export function buttonHintText(element: HTMLElement): string | null {
  const title = element.getAttribute('title')?.trim();
  if (title) return title;
  const label = element.getAttribute('aria-label')?.trim();
  if (!label) return null;
  const shown = element.textContent?.replace(/\s+/g, ' ').trim().toLowerCase() ?? '';
  return shown.length > 1 && (shown.includes(label.toLowerCase()) || label.toLowerCase().includes(shown)) ? null : label;
}

/** Under the button, or over it when there is no room, and always inside the window. */
export function placeButtonHint(target: Box, hint: Size, window: Size): { readonly left: number; readonly top: number } {
  const below = target.bottom + EDGE_GAP_PX;
  const top = below + hint.height <= window.height - EDGE_GAP_PX ? below : Math.max(EDGE_GAP_PX, target.top - EDGE_GAP_PX - hint.height);
  const centred = (target.left + target.right - hint.width) / 2;
  return { left: Math.max(EDGE_GAP_PX, Math.min(centred, window.width - hint.width - EDGE_GAP_PX)), top };
}

/**
 * One hover hint for every button in the app. It reads the `title` and
 * `aria-label` buttons already have, so a new button gets a hint without wiring.
 */
export function ButtonHints(): ReactElement | null {
  const [hint, setHint] = useState<Hint | null>(null);
  const [place, setPlace] = useState<{ readonly left: number; readonly top: number } | null>(null);
  const box = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let current: HTMLElement | null = null;
    let heldTitle: string | null = null;
    let timer: number | undefined;
    let shown = false;
    let hiddenAt = -Infinity;

    // The browser would draw its own box over this one, so the title is lent out while hovering.
    const holdTitle = (element: HTMLElement): void => {
      const title = element.getAttribute('title');
      if (!title) return;
      heldTitle = title;
      element.removeAttribute('title');
    };
    // A click can change what the button does, such as Mute to Unmute.
    const changes = new MutationObserver(() => {
      if (current === null || !current.getAttribute('title')) return;
      const text = buttonHintText(current);
      holdTitle(current);
      if (shown && text !== null) setHint({ text, target: current });
    });
    const hide = (): void => {
      window.clearTimeout(timer);
      if (shown) hiddenAt = performance.now();
      shown = false;
      setHint(null);
    };
    const release = (): void => {
      hide();
      changes.disconnect();
      if (current !== null && heldTitle !== null && !current.hasAttribute('title')) current.setAttribute('title', heldTitle);
      current = null;
      heldTitle = null;
    };
    const enter = (element: HTMLElement, holdNative: boolean): void => {
      const text = buttonHintText(element);
      if (text === null) return;
      current = element;
      if (holdNative) {
        holdTitle(element);
        changes.observe(element, { attributes: true, attributeFilter: ['title'] });
      }
      const show = (): void => {
        if (!element.isConnected) return;
        shown = true;
        setHint({ text: heldTitle ?? text, target: element });
      };
      if (performance.now() - hiddenAt < KEEP_WARM_MS) show();
      else timer = window.setTimeout(show, SHOW_AFTER_MS);
    };
    const buttonAt = (target: EventTarget | null): HTMLElement | null =>
      target instanceof Element ? target.closest<HTMLElement>('button, [role="button"], [role="tab"], summary') : null;

    const onOver = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return;
      const next = buttonAt(event.target);
      if (next === current) return;
      release();
      if (next !== null && event.buttons === 0) enter(next, true);
    };
    const onLeaveWindow = (event: PointerEvent): void => { if (event.relatedTarget === null) release(); };
    const onFocus = (event: FocusEvent): void => {
      const next = buttonAt(event.target);
      if (next === null || next === current || !next.matches(':focus-visible')) return;
      release();
      enter(next, false);
    };
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') hide(); };

    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerout', onLeaveWindow);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('dragstart', hide, true);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', release);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('scroll', hide, true);
    window.addEventListener('blur', release);
    return () => {
      release();
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onLeaveWindow);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('dragstart', hide, true);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', release);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', release);
    };
  }, []);

  useLayoutEffect(() => {
    const size = box.current?.getBoundingClientRect();
    setPlace(hint === null || size === undefined ? null
      : placeButtonHint(hint.target.getBoundingClientRect(), size, { width: window.innerWidth, height: window.innerHeight }));
  }, [hint]);

  if (hint === null) return null;
  return createPortal(
    <div ref={box} role="tooltip" className="os-ui-tooltip__content button-hint" style={place ?? { left: 0, top: 0, visibility: 'hidden' }}>{hint.text}</div>,
    document.body
  );
}
