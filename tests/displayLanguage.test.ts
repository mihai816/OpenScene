import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const translationsPath = '../src/renderer/src/translations';
const { translations } = await import(translationsPath) as {
  translations: Readonly<Record<string, { readonly ko: string; readonly en: string }>>;
};

describe('display language', () => {
  it('keeps main-screen Korean copy behind a translation with English text', () => {
    const files = [
      'src/renderer/src/AgentChatSessionPicker.tsx', 'src/renderer/src/editor/PlaybackTransport.tsx',
      'src/renderer/src/editor/SourceTrackTimeline.tsx', 'src/renderer/src/editor/SourceMediaPreview.tsx',
      'src/renderer/src/editor/VideoConnectionCanvas.tsx', 'src/renderer/src/editor/canvasApplyImpact.ts',
      'src/renderer/components/workspace/NodeWorkflowImpactPanel.tsx', 'src/renderer/src/ProjectSidebar.tsx', 'src/renderer/src/AppShell.tsx'
    ];
    const generatedNames = new Set(['편집 1']); // Localized by localizedVideoTabLabel.
    const hangul = /[가-힣]/;
    const literal = /'[^'\n]*'|"[^"\n]*"/g;
    for (const file of files) {
      const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      for (const copy of (source.match(literal) ?? []).map(value => value.slice(1, -1))) {
        if (!hangul.test(copy) || generatedNames.has(copy)) continue;
        expect(translations[copy]?.en, `${file}: ${copy}`).toMatch(/^[^가-힣]+$/);
      }
      // Bare JSX text and template literals cannot be translated; attributes must go through t().
      expect(source.replace(literal, ''), `${file}: Korean outside a string`).not.toMatch(hangul);
      expect(source, `${file}: Korean attribute without t()`).not.toMatch(/[\w-]+="[^"\n]*[가-힣]/);
    }
  });
});
