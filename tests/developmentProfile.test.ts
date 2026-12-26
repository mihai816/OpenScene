import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { developmentUserDataPath } from '../src/main/developmentProfile';

const appData = join('/', 'home', 'editor', 'config');
const installed = join(appData, 'OpenScene');

describe('development profile', () => {
  it('moves a source run away from the installed app data', () => {
    expect(developmentUserDataPath({ packaged: false, appData, appName: 'OpenScene', userData: installed }))
      .toBe(join(appData, 'OpenScene-dev'));
  });

  it('never moves an installed app', () => {
    expect(developmentUserDataPath({ packaged: true, appData, appName: 'OpenScene', userData: installed })).toBeUndefined();
  });

  it('keeps a profile that was chosen explicitly', () => {
    const chosen = join('/', 'tmp', 'fixture-profile');
    expect(developmentUserDataPath({ packaged: false, appData, appName: 'OpenScene', userData: chosen })).toBeUndefined();
  });

  it('is applied before anything in main resolves the data folder', () => {
    const main = readFileSync(resolve(process.cwd(), 'src/main/index.ts'), 'utf8');
    const applied = main.indexOf("app.setPath('userData'");
    expect(applied).toBeGreaterThan(-1);
    expect(applied).toBeLessThan(main.indexOf('new RecordingFileStore('));
    expect(applied).toBeLessThan(main.indexOf('new ProjectLocationRegistry('));
  });
});
