import { useSyncExternalStore } from 'react';

import { GUIDE_STEPS, guideStepIndex, type GuideStepId } from './editorGuideSteps';

export const EDITOR_GUIDE_STORAGE_KEY = 'openscene-editor-guide-v1';

export type EditorGuidePreference = { readonly enabled: boolean; readonly stepId: GuideStepId };

const FIRST_STEP_ID: GuideStepId = GUIDE_STEPS[0].id;

/** Null means the person has never turned the guide on or off. */
export function parseEditorGuidePreference(raw: string | null): EditorGuidePreference | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || !('enabled' in value) || typeof value.enabled !== 'boolean') return null;
    const stepId = 'stepId' in value && typeof value.stepId === 'string' ? value.stepId : null;
    return { enabled: value.enabled, stepId: GUIDE_STEPS[guideStepIndex(stepId)]!.id };
  } catch {
    return null;
  }
}

function readStored(): EditorGuidePreference | null {
  try {
    return typeof window === 'undefined' ? null : parseEditorGuidePreference(window.localStorage.getItem(EDITOR_GUIDE_STORAGE_KEY));
  } catch {
    return null;
  }
}

const OFF: EditorGuidePreference = { enabled: false, stepId: FIRST_STEP_ID };
const listeners = new Set<() => void>();
let chosen = readStored();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function update(next: EditorGuidePreference): void {
  chosen = next;
  try {
    window.localStorage.setItem(EDITOR_GUIDE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // The guide still works for this session without storage.
  }
  for (const listener of listeners) listener();
}

export function setEditorGuideEnabled(enabled: boolean): void {
  update({ ...(chosen ?? OFF), enabled });
}

export function setEditorGuideStep(stepId: GuideStepId): void {
  update({ ...(chosen ?? OFF), stepId });
}

/** Turns the guide on after first-run setup, unless the person has already chosen. */
export function offerEditorGuide(): void {
  if (chosen === null) update({ enabled: true, stepId: FIRST_STEP_ID });
}

export function useEditorGuide(): EditorGuidePreference {
  return useSyncExternalStore(subscribe, () => chosen ?? OFF, () => OFF);
}
