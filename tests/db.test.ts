import { beforeEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { closeDB } from '../src/db/db';
import {
  addCharacter, addNote, addScene, appendLines, createShow, deleteShow, insertLineAfter, listCharacters,
  listLines, listLinesForCharacter, listNotesForLine, listShows, setMyCharacters, getShow, updateLine,
  getSetting, setSetting,
} from '../src/db/repo';
import { exportBackup, importBackup } from '../src/db/backup';
import { applyPronunciations, audioCacheKey } from '../src/lib/hash';
import { newId } from '../src/lib/ids';
import type { Pronunciation, VoiceSettings } from '../src/db/schema';

beforeEach(async () => {
  await closeDB();
  globalThis.indexedDB = new IDBFactory();
});

async function seed() {
  const show = await createShow('Oklahoma!');
  const curly = await addCharacter(show.id, 'Curly');
  const eller = await addCharacter(show.id, 'Aunt Eller');
  const scene = await addScene(show.id, { act: 1, number: 1 });
  const lines = await appendLines(scene.id, [
    { characterIds: [eller.id], text: 'Line one', type: 'dialogue' },
    { characterIds: [curly.id], text: 'Line two', type: 'dialogue' },
    { characterIds: [curly.id, eller.id], text: 'Shared lyric', type: 'song', direction: 'Together.' },
  ]);
  return { show, curly, eller, scene, lines };
}

describe('ids', () => {
  it('are prefixed, unique and time-sortable', () => {
    const a = newId('ln', 1000), b = newId('ln', 2000);
    expect(a).toMatch(/^ln_[0-9A-Z]{26}$/);
    expect(a < b).toBe(true);
    expect(new Set(Array.from({ length: 1000 }, () => newId('ln'))).size).toBe(1000);
  });
});

describe('shows and characters', () => {
  it('supports several shows side by side', async () => {
    await createShow('The Snow Queen');
    await seed();
    expect((await listShows()).map((s) => s.title)).toEqual(['Oklahoma!', 'The Snow Queen']);
  });

  it('keeps myCharacterIds and isMe in step, allowing more than one', async () => {
    const { show, curly, eller } = await seed();
    await setMyCharacters(show.id, [curly.id, eller.id]);
    expect((await getShow(show.id))!.myCharacterIds.sort()).toEqual([curly.id, eller.id].sort());
    await setMyCharacters(show.id, [curly.id]);
    const chars = await listCharacters(show.id);
    expect(chars.find((c) => c.id === eller.id)!.isMe).toBe(false);
    expect(chars.find((c) => c.id === curly.id)!.isMe).toBe(true);
  });
});

describe('lines', () => {
  it('keeps the ID and attached notes when text is edited', async () => {
    const { lines } = await seed();
    const line = lines[1];
    await addNote(line.id, 'blocking', 'Cross to the churn');
    const edited = await updateLine(line.id, { text: 'Line two, revised in rehearsal' });
    expect(edited.id).toBe(line.id);
    expect(edited.textHash).not.toBe(line.textHash);
    expect((await listNotesForLine(line.id)).map((n) => n.text)).toEqual(['Cross to the churn']);
  });

  it('ignores whitespace-only edits for the hash', async () => {
    const { lines } = await seed();
    const edited = await updateLine(lines[0].id, { text: '  Line   one ' });
    expect(edited.textHash).toBe(lines[0].textHash);
  });

  it('inserts between lines without renumbering', async () => {
    const { scene, lines, curly } = await seed();
    const inserted = await insertLineAfter(lines[0].id, scene.id, { characterIds: [curly.id], text: 'New', type: 'dialogue' });
    const after = await listLines(scene.id);
    expect(after.map((l) => l.id)).toEqual([lines[0].id, inserted.id, lines[1].id, lines[2].id]);
    expect(after.find((l) => l.id === lines[1].id)!.order).toBe(lines[1].order);
  });

  it('finds shared lines for each character', async () => {
    const { curly, eller } = await seed();
    expect((await listLinesForCharacter(curly.id)).map((l) => l.text).sort()).toEqual(['Line two', 'Shared lyric']);
    expect((await listLinesForCharacter(eller.id)).length).toBe(2);
  });
});

describe('deleteShow', () => {
  it('removes only that show’s data', async () => {
    const other = await createShow('The Snow Queen');
    await addCharacter(other.id, 'Gerda');
    const { show } = await seed();
    await deleteShow(show.id);
    expect((await listShows()).map((s) => s.id)).toEqual([other.id]);
    expect((await listCharacters(other.id)).length).toBe(1);
    expect((await listCharacters(show.id)).length).toBe(0);
  });
});

describe('backup', () => {
  it('round-trips and never exports the API key', async () => {
    const { show, lines, scene } = await seed();
    await addNote(lines[0].id, 'prop', 'Bring the churn');
    await setSetting('openaiApiKey', 'sk-secret');
    await setSetting('anthropicApiKey', 'sk-ant-secret');
    await setSetting('speakingRateWpm', 140);
    const backup = await exportBackup();
    expect(JSON.stringify(backup)).not.toContain('sk-secret');
    expect(JSON.stringify(backup)).not.toContain('sk-ant-secret');

    await closeDB();
    globalThis.indexedDB = new IDBFactory();
    await importBackup(JSON.parse(JSON.stringify(backup)));
    expect((await getShow(show.id))!.title).toBe('Oklahoma!');
    expect((await listLines(scene.id)).map((l) => l.id)).toEqual(lines.map((l) => l.id));
    expect((await listNotesForLine(lines[0].id))[0].text).toBe('Bring the churn');
    expect(await getSetting('speakingRateWpm', 0)).toBe(140);
    expect(await getSetting('openaiApiKey', '')).toBe('');
  });

  it('merge keeps the newer local copy', async () => {
    const { lines } = await seed();
    const backup = await exportBackup();
    await new Promise((r) => setTimeout(r, 5));
    await updateLine(lines[0].id, { text: 'Edited after backup' });
    await importBackup(backup, 'merge');
    expect((await listLines(lines[0].sceneId))[0].text).toBe('Edited after backup');
  });

  it('rejects files that are not backups', async () => {
    await expect(importBackup({ foo: 1 } as never)).rejects.toThrow(/not a Script Rehearsal backup/);
  });
});

describe('pronunciation and audio keys', () => {
  const p = (word: string, respelling: string): Pronunciation =>
    ({ id: word, showId: 's', word, respelling, createdAt: 0, updatedAt: 0 });

  it('respells whole words only, keeping capitals', () => {
    const list = [p('purty', 'pur-tee'), p("mornin'", 'mornin')];
    expect(applyPronunciations("Purty mornin', purtyish", list)).toBe('Pur-tee mornin, purtyish');
  });

  it('changes the cache key when voice, text or direction change', async () => {
    const v: VoiceSettings = { provider: 'openai', model: 'gpt-4o-mini-tts', voice: 'ash', instructions: 'Warm drawl' };
    const base = await audioCacheKey('Hello', v);
    expect(await audioCacheKey('Hello', v)).toBe(base);
    expect(await audioCacheKey('Hello!', v)).not.toBe(base);
    expect(await audioCacheKey('Hello', { ...v, voice: 'coral' })).not.toBe(base);
    expect(await audioCacheKey('Hello', v, 'Whispered.')).not.toBe(base);
  });
});
