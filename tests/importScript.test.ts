import { beforeEach, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { closeDB } from '../src/db/db';
import { listCharacters, listLines, listScenes } from '../src/db/repo';
import { importScriptAsNewShow, validateImport } from '../src/import/importScript';

beforeEach(async () => { await closeDB(); globalThis.indexedDB = new IDBFactory(); });

it('imports scenes, characters and lines with permanent IDs and review flags', async () => {
  const show = await importScriptAsNewShow(validateImport({
    format: 'script-rehearsal-import', version: 1, title: 'Sample',
    characters: [{ name: 'Bob', aliases: ['BOB'] }],
    scenes: [{ act: 1, number: 1, title: 'Act 1, Scene 1', lines: [
      { speakers: [], type: 'stage_direction', text: 'Dawn.' },
      { speakers: ['Bob', 'Sal'], type: 'song', text: 'LA LA', direction: 'Together.', flags: ['check'] },
    ] }],
  }));
  const [scene] = await listScenes(show.id);
  const lines = await listLines(scene.id);
  const chars = await listCharacters(show.id);
  expect(chars.map((c) => c.name)).toEqual(['Bob', 'Sal']);
  expect(lines[1].characterIds).toHaveLength(2);
  expect(lines[1].direction).toBe('Together.');
  expect(lines[1].reviewFlags).toEqual(['check']);
  expect(lines[0].id).toMatch(/^ln_/);
});

it('rejects other files', () => {
  expect(() => validateImport({ format: 'nope' })).toThrow(/not a script import file/);
});

it('imports into an existing empty show, reusing hand-added characters', async () => {
  const { createShow, addCharacter } = await import('../src/db/repo');
  const show = await createShow('Oklahoma!');
  const curly = await addCharacter(show.id, 'curly');
  await importScriptAsNewShow(validateImport({
    format: 'script-rehearsal-import', version: 1, title: 'Oklahoma!',
    characters: [{ name: 'Curly', aliases: ['CURLY'] }, { name: 'Laurey', aliases: [] }],
    scenes: [{ act: 1, number: 1, title: 'S1', lines: [{ speakers: ['Curly'], type: 'dialogue', text: 'Hi' }] }],
  }), show);
  const chars = await listCharacters(show.id);
  expect(chars).toHaveLength(2);
  const [scene] = await listScenes(show.id);
  expect((await listLines(scene.id))[0].characterIds).toEqual([curly.id]);
});

it('applies suggested voices from a file to an existing show', async () => {
  const { applyVoicesFromImport } = await import('../src/import/importScript');
  const base = { format: 'script-rehearsal-import', version: 1, title: 'X',
    scenes: [{ act: 1, number: 1, title: 'S', lines: [{ speakers: ['Ado Annie'], type: 'dialogue', text: 'Hi' }] }] };
  const show = await importScriptAsNewShow(validateImport({ ...base, characters: [{ name: 'Ado Annie', aliases: [] }] }));
  const n = await applyVoicesFromImport(show.id, validateImport({ ...base,
    characters: [{ name: 'Ado Annie', aliases: [], voice: { voice: 'shimmer', instructions: 'bubbly' } }] }));
  expect(n).toBe(1);
  expect((await listCharacters(show.id))[0].voice?.voice).toBe('shimmer');
});
