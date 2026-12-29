import { expect, it } from 'vitest';
import { localizedVideoTabLabel } from '../src/renderer/src/agentChatSessions';
import { projectAssetReference } from '../src/renderer/src/editor/mediaAssetDrag';
import { formatShortsStageLabel } from '../src/features/shorts/renderer/shortsReviewState';
import { translate, type Translate } from '../src/renderer/src/i18n';
import { translations } from '../src/renderer/src/translations';
import { THEME_PRESETS } from '../src/renderer/src/theme';
import { UNSELECTED_DOMAIN_MODEL } from '../src/shared/aiDomainModels';
import { UNSELECTED_LLM_MODEL } from '../src/shared/llmModels';
import type { ShortsJobStage } from '../src/features/shorts/shared/shortsTypes';

const hangul = /\p{Script=Hangul}/u;
const placeholders = (text: string): string[] => [...text.matchAll(/\{\w+\}/g)].map(match => match[0]).sort();
const en: Translate = (message, values) => translate(message, 'en', values);
const ko: Translate = (message, values) => translate(message, 'ko', values);

it('has no Korean in English text and keeps the same placeholders in both languages', () => {
  for (const [key, entry] of Object.entries(translations)) {
    expect(entry.en, key).not.toMatch(hangul);
    expect(placeholders(entry.en), key).toEqual(placeholders(entry.ko));
  }
});

it('shows generated edit names in the display language, including names saved in Korean', () => {
  expect(['편집 2', '쇼츠 1', 'Edit 2', 'Shorts 1'].map(name => localizedVideoTabLabel(name, en))).toEqual(['Edit 2', 'Shorts 1', 'Edit 2', 'Shorts 1']);
  expect(['편집 2', '쇼츠 1', 'Edit 2', 'Shorts 1'].map(name => localizedVideoTabLabel(name, ko))).toEqual(['편집 2', '쇼츠 1', '편집 2', '쇼츠 1']);
  expect(localizedVideoTabLabel('My cut', en)).toBe('My cut');
});

it('translates theme and unselected-model text defined outside the interface components', () => {
  for (const { label, description } of [...THEME_PRESETS, UNSELECTED_DOMAIN_MODEL, UNSELECTED_LLM_MODEL]) {
    expect(en(label)).not.toMatch(hangul);
    expect(en(description)).not.toMatch(hangul);
  }
});

it('translates shorts stages and asset references', () => {
  const stages: readonly ShortsJobStage[] = ['transcribing', 'selecting', 'review', 'creating', 'exporting', 'completed', 'partial', 'failed', 'cancelling', 'cancelled'];
  for (const stage of stages) for (const clean of [true, false]) expect(en(formatShortsStageLabel(stage, clean)), stage).not.toMatch(hangul);
  expect(projectAssetReference({ displayName: 'take.mp4', id: 'a1' }, en)).toBe('[Project file: take.mp4 · Asset ID: a1]');
});
