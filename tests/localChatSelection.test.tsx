import { expect, it } from 'vitest';
import { readLocalChatSelection } from '../src/renderer/src/localChatSelection';

it('remembers a usable model and ignores anything else that was stored', () => {
  const chosen = { runtime: 'claude-code', model: { id: 'claude-sonnet-5-6', label: 'Sonnet 5.6', efforts: ['low', 'high'], isDefault: true } };
  expect(readLocalChatSelection(JSON.stringify(chosen))).toEqual(chosen);
  expect(readLocalChatSelection(JSON.stringify({ runtime: 'codex', model: { id: '../x', label: 'X' } }))).toEqual({ runtime: 'codex', model: null });
  for (const raw of [null, '{broken', '[]', JSON.stringify({ runtime: 'agy' })]) expect(readLocalChatSelection(raw)).toEqual({ runtime: null, model: null });
});
