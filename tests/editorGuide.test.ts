// @vitest-environment jsdom
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AGENT_FOCUS_CHOICES } from '../src/shared/agentEditFocus';
import { EDITOR_GUIDE_STORAGE_KEY, offerEditorGuide, parseEditorGuidePreference, setEditorGuideEnabled, setEditorGuideStep } from '../src/renderer/src/guide/editorGuidePreference';
import { GUIDE_STAGES, GUIDE_STEPS, type GuideStep } from '../src/renderer/src/guide/editorGuideSteps';
import { placeGuideCard } from '../src/renderer/src/guide/guidePlacement';
import { guideRange } from '../src/renderer/src/guide/guideRange';
import { translations } from '../src/renderer/src/translations';

const RENDERER = 'src/renderer/src';
const chat = vi.hoisted(() => ({ input: '', setInput: vi.fn(), setEditFocus: vi.fn(), modelReady: false }));
vi.mock('../src/renderer/src/AgentChatContext', () => ({ useAgentChat: () => chat }));
const guidePath = '../src/renderer/src/guide/EditorGuide';
const { EditorGuide, EditorGuideToggle } = await import(guidePath);

const clip = (id: string, timelineStartMs: number, lengthMs: number, speed = 1) => ({
  id, assetId: 'a', timelineStartMs, sourceStartMs: 0, sourceEndMs: lengthMs, sourceDurationMs: lengthMs, effects: { speed }, keyframes: []
}) as any;

describe('guide content', () => {
  const steps: readonly GuideStep[] = GUIDE_STEPS;

  it('translates every string it shows into Korean', async () => {
    const component = await readFile(join(RENDERER, 'guide/EditorGuide.tsx'), 'utf8');
    const literals = [...component.matchAll(/\bt\('([^']+)'/g)].map(match => match[1]!);
    const copy = [
      ...literals,
      ...steps.flatMap(step => [step.chapter, step.title, step.body, step.tip, step.example?.prompt]),
      ...GUIDE_STAGES.flatMap(stage => [stage.group, stage.label, stage.why, stage.prompt])
    ].filter((text): text is string => text !== undefined);
    expect(copy.filter(text => !/[가-힣]/.test(translations[text]?.ko ?? ''))).toEqual([]);
  });

  it('points every step at a control that exists', async () => {
    const files = (await readdir(RENDERER, { recursive: true })).filter(file => file.endsWith('.tsx'));
    const source = (await Promise.all(files.map(file => readFile(join(RENDERER, file), 'utf8')))).join('\n');
    for (const step of steps) expect(source, step.id).toContain(`data-guide="${step.target}"`);
  });

  it('uses real focus values and puts everything that changes length before the finishing steps', () => {
    for (const stage of GUIDE_STAGES) expect(AGENT_FOCUS_CHOICES).toContain(stage.focus);
    expect(GUIDE_STAGES.map(stage => stage.id)).toEqual(['frame', 'story', 'pauses', 'speed', 'transitions', 'colour', 'sound', 'captions']);
  });
});

describe('guide preference', () => {
  it('separates never chosen from off and recovers from bad values', () => {
    expect(parseEditorGuidePreference(null)).toBeNull();
    expect(parseEditorGuidePreference('{broken')).toBeNull();
    expect(parseEditorGuidePreference('{"enabled":"yes"}')).toBeNull();
    expect(parseEditorGuidePreference('{"enabled":false,"stepId":"range"}')).toEqual({ enabled: false, stepId: 'range' });
    expect(parseEditorGuidePreference('{"enabled":true,"stepId":"removed-step"}')).toEqual({ enabled: true, stepId: 'import' });
  });
});

describe('guide placement', () => {
  const area = { left: 0, top: 40, width: 1220, height: 730 }, card = { width: 300, height: 400 };
  const covers = (target: typeof area, at: { left: number; top: number }) =>
    at.left < target.left + target.width && at.left + card.width > target.left && at.top < target.top + target.height && at.top + card.height > target.top;

  it.each([
    ['a sidebar control', { left: 8, top: 83, width: 216, height: 92 }],
    ['a control at the right edge', { left: 953, top: 95, width: 126, height: 47 }],
    ['the message box', { left: 264, top: 642, width: 660, height: 110 }]
  ])('stays inside the window and clear of %s', (_name, target) => {
    const at = placeGuideCard(target, card, area);
    expect(covers(target, at)).toBe(false);
    expect(at.left).toBeGreaterThanOrEqual(0);
    expect(at.top).toBeGreaterThanOrEqual(area.top);
    expect(at.left + card.width).toBeLessThanOrEqual(area.width);
    expect(at.top + card.height).toBeLessThanOrEqual(area.top + area.height);
  });

  it('rests in the bottom right corner without a target', () => {
    expect(placeGuideCard(null, card, area)).toEqual({ left: 910, top: 360 });
  });

  it('leaves the message box free while it waits for another view', () => {
    const messageBox = { left: 868, top: 627, width: 340, height: 145 };
    expect(placeGuideCard(null, { width: 300, height: 255 }, area, messageBox).top + 255).toBeLessThanOrEqual(messageBox.top);
    // Without room above it the corner is still the best place.
    expect(placeGuideCard(null, { width: 300, height: 700 }, area, messageBox)).toEqual(placeGuideCard(null, { width: 300, height: 700 }, area));
  });
});

describe('guide range', () => {
  const timeline = { tracks: [{ clips: [clip('one', 0, 4000), clip('two', 4000, 8000, 2)] }] } as any;

  it('uses the selected clip on the timeline clock, including its speed', () => {
    const selection = { clip: timeline.tracks[0].clips[1], asset: { displayName: 'b.mp4' }, track: { kind: 'video' as const } };
    expect(guideRange(timeline, selection)).toEqual({ startMs: 4000, endMs: 8000, totalMs: 8000, clip: { name: 'b.mp4', kind: 'video' } });
  });

  it('marks its times as an example when nothing is selected or the timeline is empty', () => {
    expect(guideRange(timeline, null).clip).toBeNull();
    expect(guideRange({ tracks: [] } as any, null)).toEqual({ startMs: 10000, endMs: 20000, totalMs: 30000, clip: null });
  });
});

describe('guide overlay', () => {
  let host: HTMLElement, root: Root;
  const button = (name: string) => [...document.querySelectorAll('button')].find(item => item.textContent?.trim() === name || item.getAttribute('aria-label') === name)!;
  const render = (props: object = {}) => act(async () => root.render(createElement(EditorGuide, { view: 'chat', locked: false, onOpenView: vi.fn(), ...props } as any)));

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    chat.input = ''; chat.setInput.mockReset(); chat.setEditFocus.mockReset();
    chat.setInput.mockImplementation((text: string) => { chat.input = text; });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    setEditorGuideStep('import');
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

  it('turns on and off from the switch and F1, remembers it, and does not come back once turned off', async () => {
    setEditorGuideEnabled(false);
    await act(async () => root.render(createElement(EditorGuideToggle)));
    const toggle = host.querySelector<HTMLButtonElement>('[role=switch]')!;
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    await act(async () => toggle.click());
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1' })); });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    offerEditorGuide();
    expect(JSON.parse(window.localStorage.getItem(EDITOR_GUIDE_STORAGE_KEY)!)).toMatchObject({ enabled: false });
  });

  it('moves to the view a step needs, but only when the person moves the guide', async () => {
    const onOpenView = vi.fn();
    setEditorGuideStep('focus');
    await render({ onOpenView });
    await act(async () => button('Next').click());
    expect(onOpenView).toHaveBeenCalledExactlyOnceWith('timeline');
    // Still in Chat: the card offers the way there instead of switching by itself.
    expect(button('Open Edit')).toBeDefined();
    await render({ onOpenView, view: 'timeline' });
    expect(button('Open Edit')).toBeUndefined();
    expect(onOpenView).toHaveBeenCalledOnce();
  });

  it('sets the matching focus with an example, replaces the last example and keeps written text', async () => {
    setEditorGuideStep('order');
    await render();
    await act(async () => button('Put in message box').click());
    expect(chat.setEditFocus).toHaveBeenLastCalledWith('framing');
    expect(chat.input).toBe(GUIDE_STAGES[0].prompt);
    await render();
    await act(async () => host.querySelectorAll<HTMLButtonElement>('.editor-guide__stages button')[6]!.click());
    await act(async () => button('Put in message box').click());
    expect(chat.setEditFocus).toHaveBeenLastCalledWith('sound');
    expect(chat.input).toBe(GUIDE_STAGES[6].prompt);
    chat.input = 'My own request';
    await render();
    await act(async () => button('Put in message box').click());
    expect(chat.input).toBe(`My own request\n${GUIDE_STAGES[6].prompt}`);
  });

  it('writes the selected clip’s times into the request and does nothing while the agent works', async () => {
    const timeline = { tracks: [{ clips: [clip('one', 0, 4000), clip('two', 4000, 3500)] }] };
    const editor = { project: { assets: [], timeline }, selectedClip: { clip: timeline.tracks[0]!.clips[1], asset: { displayName: 'b.mp4' }, track: { kind: 'video' } } };
    setEditorGuideStep('range');
    await render({ editor });
    await act(async () => button('Put in message box').click());
    expect(chat.input).toContain('00:04.0 to 00:07.5');
    expect(chat.setEditFocus).toHaveBeenLastCalledWith('colour');
    await render({ editor, locked: true });
    expect(button('Put in message box').disabled).toBe(true);
  });
});
