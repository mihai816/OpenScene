import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { claudeCodeEnvironment, parseRegistryToken } from '../src/main/claudeCodeEnvironment';

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const setPlatform = (value: string): void => { Object.defineProperty(process, 'platform', { ...platform, value }); };

beforeEach(() => {
  setPlatform('win32');
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', undefined);
  vi.stubEnv('CLAUDECODE', '1');
});
afterEach(() => { Object.defineProperty(process, 'platform', platform); vi.unstubAllEnvs(); });

it('uses the saved Windows user token when the app started without it', async () => {
  const env = await claudeCodeEnvironment(async () => 'saved-token');
  expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('saved-token');
  expect(env.CLAUDECODE).toBeUndefined();
  // Other child processes must not inherit the token.
  expect(process.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
});

it('keeps an inherited token without reading the saved one', async () => {
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'inherited-token');
  const read = vi.fn(async () => 'saved-token');
  expect((await claudeCodeEnvironment(read)).CLAUDE_CODE_OAUTH_TOKEN).toBe('inherited-token');
  expect(read).not.toHaveBeenCalled();
});

it('leaves the token unset when none is saved', async () => {
  expect(await claudeCodeEnvironment(async () => undefined)).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN', expect.any(String));
});

it.each(['darwin', 'linux'])('uses only the inherited environment on %s', async value => {
  setPlatform(value);
  const read = vi.fn(async () => 'saved-token');
  expect((await claudeCodeEnvironment(read)).CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
});

it('reads the token from reg.exe output', () => {
  const row = (name: string, type: string, value: string): string => `\r\nHKEY_CURRENT_USER\\Environment\r\n    ${name}    ${type}    ${value}\r\n\r\n`;
  expect(parseRegistryToken(row('CLAUDE_CODE_OAUTH_TOKEN', 'REG_SZ', 'abc-123_x'))).toBe('abc-123_x');
  expect(parseRegistryToken(row('CLAUDE_CODE_OAUTH_TOKEN', 'REG_EXPAND_SZ', 'abc'))).toBe('abc');
  expect(parseRegistryToken(row('CLAUDE_CODE_OAUTH_TOKEN_OLD', 'REG_SZ', 'abc'))).toBeUndefined();
  expect(parseRegistryToken('')).toBeUndefined();
});
