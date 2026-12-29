import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Keeps src/ in parts that can be changed one at a time. docs/architecture/features.md explains the layout.
 *
 * A failure names the file. Fix the import, or add it to a list below with the reason, when the link is meant to be there.
 * An entry nothing needs any more fails too, so the lists only describe what is true.
 */

/** Features that may use another feature, and why. Everything else shared by two features belongs in src/shared, src/main or src/renderer. */
const FEATURE_LINKS: Readonly<Record<string, string>> = {
  'ai-video -> music': 'a generated shot can get the chosen song',
  'ai-video -> voice': 'a generated shot can get narration',
  'music -> publishing': 'Instagram songs are read with the connected publishing account',
  'publishing -> music': 'a reel can be published with a song from Instagram',
  'reels -> music': 'a reel is cut to the tempo of the chosen song'
};

/** Files outside src/features that put the features together. No other file there may import one. */
const COMPOSITION: ReadonlySet<string> = new Set([
  'src/main/index.ts', 'src/main/agentStartup.ts', 'src/main/agentChatTools.ts', 'src/main/openVideoMcpServer.ts', 'src/main/providerIpc.ts',
  'src/preload/index.ts',
  'src/renderer/src/App.tsx', 'src/renderer/src/ProductionStudio.tsx', 'src/renderer/src/SettingsWorkspace.tsx', 'src/renderer/src/StudioChoices.tsx',
  'src/renderer/src/AgentChatPanel.tsx', 'src/renderer/src/AgentChatMessageView.tsx',
  'src/renderer/src/editor/AssetBin.tsx', 'src/renderer/src/editor/ExportPanel.tsx', 'src/renderer/src/editor/ProgramMonitor.tsx', 'src/renderer/src/editor/VideoConnectionCanvas.tsx'
]);

/** What each side of the app may import. Shared code runs everywhere, so it may not reach into either side. */
const MAY_USE: Readonly<Record<string, readonly string[]>> = {
  main: ['main', 'shared'], preload: ['preload', 'shared'], renderer: ['renderer', 'shared'], shared: ['shared']
};

/** Where the app starts. Every other file has to be reachable from one of these. */
const ENTRIES = ['src/main/index.ts', 'src/preload/index.ts', 'src/renderer/src/main.tsx'];

const listFiles = (directory: string): string[] => readdirSync(directory, { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? listFiles(`${directory}/${entry.name}`) : [`${directory}/${entry.name}`]);

const files = listFiles('src').filter(file => /\.(tsx?|css)$/.test(file) && !file.endsWith('.d.ts'));

function resolveImport(from: string, specifier: string): string | undefined {
  const path = specifier.replace(/\?.*$/, '');
  const base = posix.join(posix.dirname(from), path);
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(candidate => existsSync(candidate) && statSync(candidate).isFile());
}

const IMPORTS = [
  /\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g, /\bimport\s*['"]([^'"]+)['"]/g, /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /@import\s+(?:url\()?['"]([^'"]+)['"]/g
];

function importsOf(file: string, source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return IMPORTS.flatMap(pattern => [...code.matchAll(pattern)]).map(match => match[1]!).filter(specifier => specifier.startsWith('.'))
    .flatMap(specifier => resolveImport(file, specifier) ?? []).filter(target => target.startsWith('src/'));
}

const graph = new Map(files.map(file => [file, importsOf(file, readFileSync(file, 'utf8'))]));
const links = [...graph].flatMap(([from, targets]) => targets.map(to => ({ from, to })));
const featureOf = (file: string): string | undefined => /^src\/features\/([^/]+)\//.exec(file)?.[1];
const sideOf = (file: string): string => /^src\/(?:features\/[^/]+\/)?([^/]+)\//.exec(file)![1]!;

describe('module boundaries', () => {
  it('reads every kind of import used here', () => {
    const from = 'src/main/index.ts';
    for (const source of ["import { a } from './appContext';", "import {\n  a,\n  b\n} from './appContext';", "export { a } from './appContext';", "type A = import('./appContext').A;", "const a = await import('./appContext');", "import './appContext';", "import a from './appContext?modulePath';"]) {
      expect(importsOf(from, source), source).toEqual(['src/main/appContext.ts']);
    }
    expect(importsOf(from, "// import { a } from './appContext';\n/* import './appContext'; */")).toEqual([]);
    expect(links.length).toBeGreaterThan(1000);
  });

  it('has no file the app never uses', () => {
    const used = new Set<string>(), waiting = [...ENTRIES];
    for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
      if (used.has(file)) continue;
      used.add(file);
      waiting.push(...graph.get(file) ?? []);
    }
    expect(files.filter(file => !used.has(file)), 'Nothing in the app imports these files. Use them or delete them; a test alone does not count.').toEqual([]);
  });

  it('keeps features out of each other', () => {
    const between = links.flatMap(({ from, to }) => {
      const user = featureOf(from), used = featureOf(to);
      return user && used && user !== used ? [{ link: `${user} -> ${used}`, from, to }] : [];
    });
    expect(between.filter(({ link }) => !(link in FEATURE_LINKS)), 'Move what both features need out of them, or add the link to FEATURE_LINKS with its reason.').toEqual([]);
    expect(Object.keys(FEATURE_LINKS).filter(link => !between.some(item => item.link === link)), 'These links are gone. Remove them from FEATURE_LINKS.').toEqual([]);
  });

  it('puts features together only where the app is assembled', () => {
    const users = new Set(links.filter(({ from, to }) => !featureOf(from) && featureOf(to)).map(({ from }) => from));
    expect([...users].filter(file => !COMPOSITION.has(file)), 'The editor may not depend on a feature here. Move the shared part out of the feature.').toEqual([]);
    expect([...COMPOSITION].filter(file => !users.has(file)), 'These files no longer import a feature. Remove them from COMPOSITION.').toEqual([]);
  });

  it('keeps the desktop side, the screens and shared code apart', () => {
    expect([...new Set(files.map(sideOf))].filter(side => !(side in MAY_USE)), 'Put the file in main, preload, renderer or shared.').toEqual([]);
    expect(links.filter(({ from, to }) => !MAY_USE[sideOf(from)]?.includes(sideOf(to)))).toEqual([]);
  });
});
