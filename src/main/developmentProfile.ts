import { join } from 'node:path';

export type DevelopmentProfileInput = {
  readonly packaged: boolean;
  readonly appData: string;
  readonly appName: string;
  readonly userData: string;
};

/**
 * Where a source run keeps its data, or undefined to leave the path alone.
 *
 * Electron derives `userData` from the product name, which a source run and an
 * installed app share. Without this, trying out unfinished work edits the
 * projects, settings and credentials of the installed app.
 *
 * Only the default location is replaced: a harness that chose its own profile,
 * through `--user-data-dir` or `app.setPath`, keeps it.
 */
export function developmentUserDataPath(input: DevelopmentProfileInput): string | undefined {
  if (input.packaged) return undefined;
  if (input.userData !== join(input.appData, input.appName)) return undefined;
  return join(input.appData, `${input.appName}-dev`);
}
