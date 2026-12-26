// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const i18nPath = '../src/renderer/src/i18n';

async function bootstrap(): Promise<string> {
  vi.resetModules();
  const { bootstrapLanguage } = await import(i18nPath) as { bootstrapLanguage: () => void };
  bootstrapLanguage();
  return document.documentElement.lang;
}

beforeEach(() => { localStorage.clear(); document.documentElement.lang = ''; });
afterEach(() => { localStorage.clear(); });

it('starts in English when no language has been chosen', async () => {
  expect(await bootstrap()).toBe('en');
});

it('falls back to English for an unsupported saved language', async () => {
  localStorage.setItem('openscene.language', 'fr');
  expect(await bootstrap()).toBe('en');
});

it.each(['ko', 'en'])('keeps an explicitly saved %s preference', async saved => {
  localStorage.setItem('openscene.language', saved);
  expect(await bootstrap()).toBe(saved);
});
