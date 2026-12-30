import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getOpenVideoMcpDefinition, OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { createAgentChatTools } from '../src/main/agentChatTools';
import { createReelTools } from '../src/features/reels/main/reelAgentTools';
import { REEL_SOUNDS, REEL_TEMPLATES } from '../src/features/reels/shared/reelTemplates';
import { REEL_SECONDS, REEL_WISH_LIMIT } from '../src/features/reels/shared/reelTemplateTypes';
import { REEL_FEEL_GOOD } from '../src/features/reels/shared/reelVoice';

const SKILLS_DIR = resolve(process.cwd(), '.agents/skills');
const mcpSource = readFileSync(resolve(process.cwd(), 'src/main/openVideoMcpServer.ts'), 'utf8');

const definedTools = new Set(getOpenVideoMcpDefinition()?.tools.map(tool => tool.name));

type Skill = { readonly name: string; readonly body: string; readonly allowedTools: readonly string[] };

function loadSkills(): readonly Skill[] {
  return readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const path = resolve(SKILLS_DIR, entry.name, 'SKILL.md');
      const body = existsSync(path) ? readFileSync(path, 'utf8') : '';
      const match = body.match(/^allowed-tools:\s*(.+)$/m);
      return {
        name: entry.name,
        body,
        allowedTools: (match?.[1] ?? '')
          .split(',')
          .map((tool) => tool.trim())
          .filter((tool) => tool.length > 0)
      };
    });
}

const skills = loadSkills();

describe('agent skill catalog', () => {
  it('found the skills to check', () => {
    expect(definedTools.size).toBeGreaterThan(10);
    expect(skills.map((skill) => skill.name)).not.toContain('video-from-scenario');
    expect(skills.map((skill) => skill.name)).toContain('ffmpeg-skill');
    expect(skills.map((skill) => skill.name)).toContain('cut-review');
  });

  it('gives every skill a SKILL.md', () => {
    for (const skill of skills) {
      expect(skill.body.length, `${skill.name} has an empty or missing SKILL.md`).toBeGreaterThan(200);
    }
  });

  it('only names tools registered for each skill’s execution surface', async () => {
    // The reel tools join the chat in the main process, with the services that make reels.
    const reelTools = createReelTools({} as never, () => 'No model.', {} as never);
    const chatTools = new Set([...await createAgentChatTools(new OpenVideoMcpServer()), ...reelTools].map(tool => tool.name));
    // A skill promising a tool that does not exist sends the agent hunting for
    // it mid-task, and the failure then reads as a model problem rather than a
    // documentation one.
    for (const skill of skills) {
      const availableTools = ['style-cut', 'social-video', 'reel-recipe'].includes(skill.name) ? chatTools : definedTools;
      for (const tool of skill.allowedTools) {
        expect(availableTools.has(tool), `${skill.name} names unknown tool ${tool}`).toBe(true);
      }
    }
  });

  it('keeps the reel recipe to formats, sounds and limits the reel tool has', () => {
    // The recipe is followed word for word. A format or beat that was renamed
    // would make every reel from it fail at the first call.
    const recipe = skills.find(skill => skill.name === 'reel-recipe')!.body;
    const table = recipe.split('\n').filter(line => line.startsWith('| ') && line.includes('`'));
    const formats = table.flatMap(line => [...line.split('|').at(-2)!.matchAll(/`([a-z-]+)`/g)].map(match => match[1]!));
    expect([...formats].sort()).toEqual(REEL_TEMPLATES.map(template => template.id).sort());
    expect(recipe).toContain(`templateId \`${REEL_FEEL_GOOD}\``);
    const sounds = [...recipe.split('\n').find(line => line.startsWith('- `sound`:'))!.matchAll(/`([a-z]+)`/g)].map(match => match[1]!).filter(name => name !== 'sound');
    expect(sounds.filter(name => name !== 'none' && name !== 'musicAssetId').sort()).toEqual(REEL_SOUNDS.map(sound => sound.id).sort());
    const example = /`wish`:.*For example: "([^"]+)"/.exec(recipe)?.[1] ?? '';
    expect(example.length).toBeGreaterThan(40);
    expect(example.length).toBeLessThanOrEqual(REEL_WISH_LIMIT);
    const seconds = Number(/`seconds`: (\d+)/.exec(recipe)?.[1]);
    expect(seconds).toBeGreaterThanOrEqual(REEL_SECONDS.min);
    expect(seconds).toBeLessThanOrEqual(REEL_SECONDS.max);
    // Every format that ends on an order to comment is one the recipe gives other closing words.
    const orders = REEL_TEMPLATES.filter(template => /comment/i.test(template.ending)).map(template => template.id);
    const replaced = [...recipe.split('\n').find(line => line.startsWith('- `ending`:'))!.matchAll(/`([a-z]+(?:-[a-z]+)+)`/g)].map(match => match[1]!);
    for (const id of orders) expect(replaced, `${id} still tells viewers to comment`).toContain(id);
  });

  it('does not describe the export quality preset that no longer exists', () => {
    // exportProjectVideo used to accept a preset, drop it, and echo it back as
    // though it had applied. Nothing should teach the agent to pass one.
    for (const skill of skills) {
      expect(skill.body, `${skill.name} mentions an export preset`).not.toMatch(
        /exportProjectVideo[^\n]*preset|preset[^\n]*exportProjectVideo/
      );
    }
    expect(mcpSource).not.toMatch(/preset: params\.preset/);
  });

  it('states where each skill is enforced, or is purely procedural', () => {
    // A skill read as a spec while the code does something else is worse than
    // no skill; the ones backed by code say which file backs them.
    const codeBacked = skills.filter((skill) => skill.body.includes('Where this is enforced'));
    expect(skills.find(skill => skill.name === 'cut-review')?.allowedTools).toContain('getProjectTimeline');
    for (const skill of codeBacked) {
      expect(skill.body, `${skill.name} should cite a source file`).toMatch(/src\/(main|shared)\/[A-Za-z]+\.ts/);
    }
  });

  it('keeps every spend-incurring skill pointed at the cost gate', () => {
    // Any skill whose steps reach a create*Job tool has to route through the
    // approval procedure rather than describing its own.
    const spendTools = ['createVideoJob', 'createSpeechJob', 'createImageJob'];
    for (const skill of skills) {
      if (!skill.allowedTools.some((tool) => spendTools.includes(tool))) continue;
      expect(skill.body, `${skill.name} spends but does not reference the cost gate`).toMatch(
        /generation-cost-approval|estimateGenerationCost/
      );
    }
  });
});
