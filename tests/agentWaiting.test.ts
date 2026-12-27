// @vitest-environment jsdom
import { act, createElement, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const path = '../src/renderer/src/AgentWaiting.tsx';
const { AgentWaiting } = await import(path) as { AgentWaiting: ComponentType<{ readonly model: string; readonly local: boolean }> };
const wait = (local: boolean, seconds: number): string => {
  const place = document.createElement('div'), root = createRoot(place);
  act(() => root.render(createElement(AgentWaiting, { model: 'qwen3.8:27b', local })));
  act(() => { vi.advanceTimersByTime(seconds * 1_000); });
  const text = place.textContent ?? '';
  act(() => root.unmount());
  return text;
};

it('names the model at once and explains the long first load of a local one', () => {
  expect(wait(true, 0)).toBe('qwen3.8:27b is thinking…');
  expect(wait(true, 9)).toContain('9 s');
  expect(wait(true, 9)).toContain('loaded into memory');
  expect(wait(false, 9)).not.toContain('loaded into memory');
});
