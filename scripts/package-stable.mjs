/**
 * Builds a personal installer from the current commit: npm run package:stable
 *
 * The version carries the date and commit, so the installed app can say exactly
 * which source it came from. That is only true of a clean tree, so a dirty one
 * is refused.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const fail = message => { console.error(`\n${message}`); process.exit(1); };

const changes = git('status', '--porcelain');
if (changes) fail(`Commit your changes first; a stable build must match a commit.\n${changes}`);

const licence = 'external/autoclip/LICENSE';
if (!existsSync(join(root, licence))) fail(`${licence} is missing. Run: git submodule update --init`);

const { version: base } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const now = new Date();
const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('');
// The "g" keeps an all-digit hash from being an invalid numeric semver identifier.
const version = `${base}-stable.${date}.g${git('rev-parse', '--short', 'HEAD')}`;

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const npm = process.env.npm_execpath;
if (!npm) fail('Run this through npm: npm run package:stable');
run(process.execPath, [npm, 'run', 'build']);
run(process.execPath, [createRequire(import.meta.url).resolve('electron-builder/cli.js'),
  // The installer alone: a target list in the stable config would be added to the release one, not replace it.
  ...(process.platform === 'win32' ? ['--win', 'nsis'] : []),
  '--config', 'electron-builder.stable.yml', `-c.extraMetadata.version=${version}`, '--publish', 'never'],
{ ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' });

const dist = join(root, 'dist');
const feeds = readdirSync(dist, { recursive: true }).filter(name => /app-update\.yml$/.test(String(name)));
if (feeds.length > 0) fail(`This build would update itself from the public releases: ${feeds.join(', ')}`);

console.log(`\nStable build ${version}`);
for (const name of readdirSync(dist)) if (name.includes(version) && !name.endsWith('.blockmap')) console.log(`  ${join(dist, name)}`);
