/**
 * What reels cost in tokens, from the history the app keeps: npm run tokens:reels [-- <token-use.jsonl> [how many runs]]
 *
 * Shows each run, then where the tokens of the last one went. Read only.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const [given, most = '10'] = process.argv.slice(2);
const data = process.platform === 'win32' ? process.env.APPDATA ?? ''
  : process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support')
  : process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config');
const file = given ?? join(data, 'OpenScene', 'reel-plans', 'token-use.jsonl');
if (!existsSync(file)) {
  console.error(`No reel was counted yet: ${file}`);
  process.exit(1);
}
const runs = readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap(line => {
  try { return [JSON.parse(line)]; } catch { return []; }
});

const number = value => Math.round(value).toLocaleString('en-US');
const dollars = value => `$${value.toFixed(2)}`;
const sum = (calls, pick) => calls.reduce((total, call) => total + (pick(call) ?? 0), 0);
const add = calls => ({
  calls: calls.length,
  failed: calls.filter(call => !call.answered).length,
  pictures: sum(calls, call => call.pictures),
  letters: sum(calls, call => call.letters),
  minutes: sum(calls, call => call.ms) / 60_000,
  costUsd: sum(calls, call => call.use.costUsd),
  fresh: sum(calls, call => call.use.fresh),
  cacheWrite: sum(calls, call => call.use.cacheWrite),
  cacheRead: sum(calls, call => call.use.cacheRead),
  output: sum(calls, call => call.use.output),
  thinking: sum(calls, call => call.use.thinking)
});
const all = use => use.fresh + use.cacheWrite + use.cacheRead + use.output;

function table(rows) {
  const widths = rows[0].map((_, column) => Math.max(...rows.map(row => String(row[column]).length)));
  for (const row of rows) console.log(row.map((cell, column) => column === 0 ? String(cell).padEnd(widths[0]) : String(cell).padStart(widths[column])).join('  '));
}

table([
  ['when', 'format', 'state', 'clips', 'footage s', 'reels', 'calls', 'tokens', 'written', 'list price'],
  ...runs.slice(-Number(most)).map(run => {
    const use = add(run.calls);
    return [new Date(run.at).toLocaleString('sv-SE').slice(0, 16), run.format, run.state, run.clips, number(run.footageSeconds), run.reelSeconds.length, use.calls, number(all(use)), number(use.output), dollars(use.costUsd)];
  })
]);

const last = runs.at(-1);
if (last) {
  const row = (name, use) => [name, use.calls, use.failed, use.pictures, number(use.letters), number(use.fresh), number(use.cacheWrite), number(use.cacheRead), number(use.output), number(use.thinking), use.minutes.toFixed(1), dollars(use.costUsd)];
  const steps = [...new Set(last.calls.map(call => call.step))];
  console.log(`\nThe last one, ${last.model}, ${(last.ms / 60_000).toFixed(1)} minutes:`);
  table([
    ['step', 'calls', 'failed', 'pictures', 'letters', 'fresh', 'to cache', 'from cache', 'written', 'thinking', 'minutes', 'list price'],
    ...steps.map(step => row(step, add(last.calls.filter(call => call.step === step)))),
    row('all', add(last.calls))
  ]);
}
