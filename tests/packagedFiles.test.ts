import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const config = readFileSync(join(import.meta.dirname, '../electron-builder.yml'), 'utf8').replace(/\r/gu, '');

it('packs the app and not the checkout it was built from', () => {
  // A list under mac, win or linux that only leaves things out starts from every file in the folder.
  expect(config.match(/^ +files:/gmu)).toBeNull();
  const files = /^files:\n((?: {2}.*\n)+)/mu.exec(config)![1]!.split('\n').filter(line => /^ {2}- /u.test(line)).map(line => line.slice(4).replaceAll("'", ''));
  expect(files.filter(file => !/^!?node_modules\/onnxruntime-/u.test(file))).toEqual(['out/**', 'package.json']);
});
