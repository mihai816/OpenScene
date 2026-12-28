// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act, createElement, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  EDITOR_LAYOUT_DEFAULT_PREFERENCE,
  getNextChatPreviewPercentFromKey,
  parseEditorLayoutPreference,
  serializeEditorLayoutPreference,
  setEditorChatPreviewPercent
} from '../src/renderer/src/editor/editorLayoutPreferences';

// The Node type check does not read TSX, so the components are loaded by path.
const load = async (name: string): Promise<Record<string, ComponentType<Record<string, unknown>>>> => import(`../src/renderer/src/editor/${name}.tsx`);
const PlaybackTransport = (await load('PlaybackTransport')).PlaybackTransport!;
const ChatPreviewSplitter = (await load('TimelineEditorLayoutControls')).ChatPreviewSplitter!;

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('the saved chat preview size', () => {
  it('is absent until chosen, survives a restart and can be cleared', () => {
    expect(EDITOR_LAYOUT_DEFAULT_PREFERENCE.chatPreviewPercent).toBeUndefined();
    const sized = setEditorChatPreviewPercent(EDITOR_LAYOUT_DEFAULT_PREFERENCE, 63.24);
    expect(sized.chatPreviewPercent).toBe(63.2);
    expect(parseEditorLayoutPreference(serializeEditorLayoutPreference(sized))).toEqual(sized);
    expect(setEditorChatPreviewPercent(sized, null)).toEqual(EDITOR_LAYOUT_DEFAULT_PREFERENCE);
  });

  it('stops where the chat needs its room', () => {
    expect(getNextChatPreviewPercentFromKey({ currentPercent: 65, key: 'ArrowDown', maxPercent: 68, shiftKey: true })).toBe(68);
    expect(getNextChatPreviewPercentFromKey({ currentPercent: 50, key: 'End', maxPercent: 68, shiftKey: false })).toBe(68);
    expect(getNextChatPreviewPercentFromKey({ currentPercent: 21, key: 'ArrowUp', maxPercent: 68, shiftKey: false })).toBe(20);
    expect(getNextChatPreviewPercentFromKey({ currentPercent: 50, key: 'a', maxPercent: 68, shiftKey: false })).toBeNull();
  });
});

it('drags the divider between the preview and the chat, and resets on a double click', () => {
  const onPercentChange = vi.fn();
  act(() => root.render(createElement('div', { id: 'content' },
    createElement(ChatPreviewSplitter, { percent: undefined, onPercentChange }),
    createElement('div', { id: 'chat', style: { minHeight: '260px' } }))));
  const content = host.querySelector('#content') as HTMLElement;
  vi.spyOn(content, 'getBoundingClientRect').mockReturnValue({ top: 100, height: 1000 } as DOMRect);
  const divider = host.querySelector('.chat-preview-splitter') as HTMLElement;
  let captured = false;
  Object.assign(divider, {
    setPointerCapture: () => { captured = true; },
    releasePointerCapture: () => { captured = false; },
    hasPointerCapture: () => captured
  });
  const pointer = (type: string, clientY: number): void => act(() => { divider.dispatchEvent(new MouseEvent(type, { bubbles: true, clientY })); });

  pointer('pointermove', 700);
  expect(onPercentChange).not.toHaveBeenCalled();
  pointer('pointerdown', 520);
  pointer('pointermove', 700);
  expect(onPercentChange).toHaveBeenLastCalledWith(60);
  pointer('pointermove', 1090);
  expect(onPercentChange).toHaveBeenLastCalledWith(74);
  pointer('pointerup', 1090);
  pointer('pointermove', 300);
  expect(onPercentChange).toHaveBeenCalledTimes(2);
  act(() => { divider.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
  expect(onPercentChange).toHaveBeenLastCalledWith(null);
});

it('fills the screen with the preview around the controls and says so when it cannot', async () => {
  act(() => root.render(createElement('section', { className: 'program-monitor' },
    createElement(PlaybackTransport, { positionMs: 0, durationMs: 1000, playing: false, disabled: false, onSeek: () => {}, onToggle: () => {} }))));
  const monitor = host.querySelector('.program-monitor') as HTMLElement;
  const button = host.querySelector('.playback-transport__full-screen') as HTMLButtonElement;
  const requestFullscreen = vi.fn(async () => {});
  Object.assign(monitor, { requestFullscreen });
  await act(async () => button.click());
  expect(requestFullscreen).toHaveBeenCalledOnce();

  const exitFullscreen = vi.fn(async () => {});
  Object.assign(document, { exitFullscreen });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: monitor });
  act(() => { document.dispatchEvent(new Event('fullscreenchange')); });
  await act(async () => button.click());
  expect(exitFullscreen).toHaveBeenCalledOnce();

  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
  act(() => { document.dispatchEvent(new Event('fullscreenchange')); });
  requestFullscreen.mockRejectedValueOnce(new Error('denied'));
  await act(async () => button.click());
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
});

it('keeps the timeline divider at the widths where the stacked layout hides the others', () => {
  const css = readFileSync('src/renderer/src/editor/editorWorkbench.css', 'utf8');
  const rule = /\.desktop-shell \.os-editor-workbench--unified[^{]*> \.editor-program-splitter\s*\{([^}]+)\}/.exec(css)?.[1];
  expect(rule).toContain('display: block;');
});
