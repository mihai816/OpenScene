import { writeFile } from 'node:fs/promises';
import { runFfmpegPreparationProbe } from './ffmpegEncoders';

/**
 * Windows caps a whole command line at 32,767 characters and Linux caps one
 * argument at 128 KiB. A captioned timeline passes both, so a long filter graph
 * travels in a file beside the staged media instead.
 */
const MAX_INLINE_FILTER_CHARACTERS = 16_000;

/** FFmpeg 7 replaced `-filter_complex_script` with the general `-/option` form. */
export function filterScriptOption(versionOutput: string): '-/filter_complex' | '-filter_complex_script' {
  const major = /^ffmpeg version n?(\d+)\./u.exec(versionOutput)?.[1];
  return major !== undefined && Number(major) < 7 ? '-filter_complex_script' : '-/filter_complex';
}

export async function moveLongFilterToScript(executablePath: string, args: readonly string[], scriptPath: string): Promise<readonly string[]> {
  const index = args.indexOf('-filter_complex');
  const graph = args[index + 1];
  if (index < 0 || graph === undefined || graph.length <= MAX_INLINE_FILTER_CHARACTERS) return args;
  const version = await runFfmpegPreparationProbe(executablePath, ['-version']);
  await writeFile(scriptPath, graph, { encoding: 'utf8', mode: 0o600 });
  return [...args.slice(0, index), filterScriptOption(version.stdout), scriptPath, ...args.slice(index + 2)];
}
