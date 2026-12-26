import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const TOKEN = 'CLAUDE_CODE_OAUTH_TOKEN';

export function parseRegistryToken(output: string): string | undefined {
  return new RegExp(`^\\s*${TOKEN}\\s+REG_(?:EXPAND_)?SZ\\s+(\\S+)\\s*$`, 'mu').exec(output)?.[1];
}

async function readWindowsUserToken(): Promise<string | undefined> {
  const reg = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  try {
    const { stdout } = await run(reg, ['query', 'HKCU\\Environment', '/v', TOKEN], { windowsHide: true, timeout: 5_000, maxBuffer: 64 * 1024 });
    return parseRegistryToken(stdout);
  } catch { return undefined; }
}

/**
 * Environment for the user-installed Claude Code binary.
 *
 * Windows gives a program the variables that existed when its parent started, so
 * a token saved later is missing here although every new terminal has it. Read
 * the saved user variable in that case. Only the Claude process receives it: it
 * is never written to process.env, logged or stored. macOS and Linux have no
 * comparable per-user store, so there the inherited environment is used as is.
 */
export async function claudeCodeEnvironment(readSavedToken = readWindowsUserToken): Promise<NodeJS.ProcessEnv> {
  const env = { ...process.env };
  delete env.CLAUDECODE;
  if (process.platform === 'win32' && !env[TOKEN]) {
    const token = await readSavedToken();
    if (token) env[TOKEN] = token;
  }
  return env;
}
