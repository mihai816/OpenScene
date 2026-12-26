// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Box = { left: number; right: number; top: number; bottom: number };
type Size = { width: number; height: number };
// The Node project checks tests without JSX, so the component is loaded by path.
const componentPath = '../src/renderer/src/ButtonHints';
const { ButtonHints, buttonHintText, placeButtonHint } = await import(componentPath) as {
  ButtonHints: () => null; buttonHintText: (element: HTMLElement) => string | null;
  placeButtonHint: (target: Box, hint: Size, window: Size) => { left: number; top: number };
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
const hint = () => document.querySelector('[role="tooltip"]')?.textContent ?? null;
const over = (element: Element) => act(() => { element.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })); });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="app"></div><p id="away">x</p><button id="cut" title="Cut the clip"><svg></svg></button><button id="snap" aria-label="Toggle snapping"><i></i></button><button id="save" aria-label="Save">Save</button>';
  root = createRoot(document.getElementById('app')!);
  act(() => root.render(createElement(ButtonHints)));
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); });

describe('button hints', () => {
  it('shows what a button does after a short pause, and gives the title back', () => {
    const cut = document.getElementById('cut')!;
    over(cut.firstElementChild!);
    expect(hint()).toBeNull();
    expect(cut.hasAttribute('title')).toBe(false);
    wait(400);
    expect(hint()).toBe('Cut the clip');
    over(document.getElementById('away')!);
    expect(hint()).toBeNull();
    expect(cut.getAttribute('title')).toBe('Cut the clip');
  });

  it('shows the next button at once, and hides on a press', () => {
    over(document.getElementById('cut')!); wait(400);
    over(document.getElementById('snap')!);
    expect(hint()).toBe('Toggle snapping');
    act(() => { document.getElementById('snap')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
    expect(hint()).toBeNull();
  });

  it('does not repeat a button that already says what it is', () => {
    expect(buttonHintText(document.getElementById('save')!)).toBeNull();
  });

  it('stays inside the window', () => {
    const size = { width: 200, height: 30 }, view = { width: 800, height: 600 };
    expect(placeButtonHint({ left: 0, right: 20, top: 100, bottom: 120 }, size, view)).toEqual({ left: 6, top: 126 });
    expect(placeButtonHint({ left: 780, right: 800, top: 570, bottom: 595 }, size, view)).toEqual({ left: 594, top: 534 });
  });
});
