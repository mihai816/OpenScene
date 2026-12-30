import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import type { ReelTemplateId } from '../shared/reelTemplates';
import type { REEL_DIRECTED, REEL_DRAFT } from '../shared/reelTemplateTypes';
import type { REEL_FEEL_GOOD } from '../shared/reelVoice';

/** Everything somebody can set on the Make a reel page. */
export interface ReelChoices {
  readonly wish: string;
  readonly templateId: ReelTemplateId | typeof REEL_DIRECTED | typeof REEL_DRAFT | typeof REEL_FEEL_GOOD;
  readonly leftOut: ReadonlySet<string>;
  readonly onlyClip: string;
  readonly hook: string;
  readonly ending: string;
  readonly weight: string;
  readonly sound: string;
  readonly look: string;
  /** How a wide video sits in the upright screen. Empty fills the screen. */
  readonly framing: string;
  /** How the clips' own sound goes with the music. Empty is what the format does. */
  readonly clipSound: string;
  /** The way the clips are cut. Empty is calm. */
  readonly style: string;
  /** How a directed reel is told, and its shape. Empty lets Claude decide from the clips. */
  readonly approach: string;
  readonly shape: string;
  readonly versions: number;
  /** The finished version that was chosen, by its project. */
  readonly picked: string;
}

/** The page is taken down when somebody goes elsewhere. The choices of each project outlive it, until the app closes. */
const kept = new Map<string, Partial<ReelChoices>>();
/** Choices made before there is a project wait here, and go to the first project that is opened after. */
const NO_PROJECT = '';

export function useReelChoice<K extends keyof ReelChoices>(projectId: string, name: K, initial: ReelChoices[K]): readonly [ReelChoices[K], Dispatch<SetStateAction<ReelChoices[K]>>] {
  const [value, setValue] = useState<ReelChoices[K]>(() => (kept.get(projectId) ?? kept.get(NO_PROJECT))?.[name] ?? initial);
  useEffect(() => {
    kept.set(projectId, { ...kept.get(projectId), [name]: value });
    if (projectId !== NO_PROJECT) kept.delete(NO_PROJECT);
  }, [projectId, name, value]);
  return [value, setValue];
}

export function forgetReelChoices(): void { kept.clear(); }
