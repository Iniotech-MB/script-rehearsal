import { getDB, SHOW_STORES } from './db';
import { newId } from '../lib/ids';
import { normaliseText, textHash } from '../lib/hash';
import type {
  Character, ID, Line, LineType, Note, NoteKind, Pronunciation, Scene, Show, VoiceSettings,
} from './schema';

const now = () => Date.now();

// ---------- Shows ----------

export async function createShow(title: string): Promise<Show> {
  const t = now();
  const show: Show = { id: newId('sh'), title: title.trim(), myCharacterIds: [], createdAt: t, updatedAt: t };
  await (await getDB()).put('shows', show);
  return show;
}

export async function listShows(): Promise<Show[]> {
  const shows = await (await getDB()).getAll('shows');
  return shows.sort((a, b) => a.title.localeCompare(b.title));
}

export async function getShow(id: ID): Promise<Show | undefined> {
  return (await getDB()).get('shows', id);
}

export async function updateShow(id: ID, patch: Partial<Omit<Show, 'id' | 'createdAt'>>): Promise<Show> {
  const db = await getDB();
  const show = await db.get('shows', id);
  if (!show) throw new Error(`Show ${id} not found`);
  const next = { ...show, ...patch, id, updatedAt: now() };
  await db.put('shows', next);
  return next;
}

/** Deletes a show and everything that belongs to it. */
export async function deleteShow(id: ID): Promise<void> {
  const db = await getDB();
  const tx = db.transaction([...SHOW_STORES], 'readwrite');
  for (const name of SHOW_STORES) {
    if (name === 'shows') continue;
    const store = tx.objectStore(name);
    const keys = await store.index('byShow').getAllKeys(id);
    for (const key of keys) await store.delete(key);
  }
  await tx.objectStore('shows').delete(id);
  await tx.done;
}

// ---------- Characters ----------

export async function addCharacter(showId: ID, name: string, opts: { isMe?: boolean; voice?: VoiceSettings | null } = {}): Promise<Character> {
  const t = now();
  const ch: Character = {
    id: newId('ch'), showId, name: name.trim(), aliases: [], voice: opts.voice ?? null,
    isMe: !!opts.isMe, createdAt: t, updatedAt: t,
  };
  await (await getDB()).put('characters', ch);
  return ch;
}

export async function listCharacters(showId: ID): Promise<Character[]> {
  const list = await (await getDB()).getAllFromIndex('characters', 'byShow', showId);
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

export async function updateCharacter(id: ID, patch: Partial<Omit<Character, 'id' | 'showId' | 'createdAt'>>): Promise<Character> {
  const db = await getDB();
  const ch = await db.get('characters', id);
  if (!ch) throw new Error(`Character ${id} not found`);
  const next = { ...ch, ...patch, id, updatedAt: now() };
  await db.put('characters', next);
  return next;
}

/** "My character" can be more than one. Keeps Show.myCharacterIds and Character.isMe in step. */
export async function setMyCharacters(showId: ID, characterIds: ID[]): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['shows', 'characters'], 'readwrite');
  const show = await tx.objectStore('shows').get(showId);
  if (!show) throw new Error(`Show ${showId} not found`);
  const t = now();
  const mine = new Set(characterIds);
  const chars = await tx.objectStore('characters').index('byShow').getAll(showId);
  for (const ch of chars) {
    if (ch.isMe !== mine.has(ch.id)) await tx.objectStore('characters').put({ ...ch, isMe: mine.has(ch.id), updatedAt: t });
  }
  await tx.objectStore('shows').put({ ...show, myCharacterIds: chars.filter((c) => mine.has(c.id)).map((c) => c.id), updatedAt: t });
  await tx.done;
}

// ---------- Scenes ----------

export async function addScene(showId: ID, s: { act: number; number: number; title?: string; order?: number }): Promise<Scene> {
  const db = await getDB();
  const existing = await db.getAllFromIndex('scenes', 'byShow', showId);
  const t = now();
  const scene: Scene = {
    id: newId('sc'), showId, act: s.act, number: s.number, title: s.title ?? `Act ${s.act}, Scene ${s.number}`,
    order: s.order ?? (existing.reduce((m, x) => Math.max(m, x.order), 0) + 1), createdAt: t, updatedAt: t,
  };
  await db.put('scenes', scene);
  return scene;
}

export async function listScenes(showId: ID): Promise<Scene[]> {
  const list = await (await getDB()).getAllFromIndex('scenes', 'byShow', showId);
  return list.sort((a, b) => a.order - b.order);
}

// ---------- Lines ----------

export interface NewLine {
  characterIds: ID[];
  text: string;
  type: LineType;
  direction?: string;
  sourcePage?: number;
  reviewFlags?: string[];
}

function buildLine(showId: ID, sceneId: ID, l: NewLine, order: number, hash: string, t: number): Line {
  const line: Line = {
    id: newId('ln'), showId, sceneId, characterIds: [...l.characterIds], order,
    text: normaliseText(l.text), type: l.type, textHash: hash, createdAt: t, updatedAt: t,
  };
  if (l.direction) line.direction = l.direction.trim();
  if (l.sourcePage !== undefined) line.sourcePage = l.sourcePage;
  if (l.reviewFlags?.length) line.reviewFlags = [...l.reviewFlags];
  return line;
}

/** Appends lines to the end of a scene, giving each a permanent ID. */
export async function appendLines(sceneId: ID, lines: NewLine[]): Promise<Line[]> {
  const db = await getDB();
  const scene = await db.get('scenes', sceneId);
  if (!scene) throw new Error(`Scene ${sceneId} not found`);
  const existing = await db.getAllFromIndex('lines', 'byScene', sceneId);
  let order = existing.reduce((m, x) => Math.max(m, x.order), 0);
  const t = now();
  const created: Line[] = [];
  for (const l of lines) {
    order += 1;
    created.push(buildLine(scene.showId, sceneId, l, order, await textHash(l.text), t));
  }
  const tx = db.transaction('lines', 'readwrite');
  for (const l of created) await tx.store.put(l);
  await tx.done;
  return created;
}

/** Inserts one line between two neighbours using a fractional order (no renumbering). */
export async function insertLineAfter(afterLineId: ID | null, sceneId: ID, l: NewLine): Promise<Line> {
  const lines = await listLines(sceneId);
  const idx = afterLineId ? lines.findIndex((x) => x.id === afterLineId) : -1;
  if (afterLineId && idx === -1) throw new Error(`Line ${afterLineId} not in scene ${sceneId}`);
  const before = idx >= 0 ? lines[idx].order : 0;
  const after = lines[idx + 1]?.order ?? before + 2;
  const scene = await (await getDB()).get('scenes', sceneId);
  if (!scene) throw new Error(`Scene ${sceneId} not found`);
  const t = now();
  const line = buildLine(scene.showId, sceneId, l, (before + after) / 2, await textHash(l.text), t);
  await (await getDB()).put('lines', line);
  return line;
}

export async function listLines(sceneId: ID): Promise<Line[]> {
  const list = await (await getDB()).getAllFromIndex('lines', 'byScene', sceneId);
  return list.sort((a, b) => a.order - b.order);
}

/** Lines spoken or sung by a character (including shared lines), across the show. */
export async function listLinesForCharacter(characterId: ID): Promise<Line[]> {
  return (await getDB()).getAllFromIndex('lines', 'byCharacter', characterId);
}

export async function getLine(id: ID): Promise<Line | undefined> {
  return (await getDB()).get('lines', id);
}

/**
 * Edits a line. The ID never changes, so notes, scores and props stay attached.
 * A text change updates textHash; the cached audio is then stale (its cacheKey no longer
 * matches) and the generation queue will redo it.
 */
export async function updateLine(id: ID, patch: Partial<Pick<Line, 'text' | 'characterIds' | 'type' | 'order' | 'sceneId' | 'direction' | 'reviewFlags'>>): Promise<Line> {
  const db = await getDB();
  const line = await db.get('lines', id);
  if (!line) throw new Error(`Line ${id} not found`);
  const next: Line = { ...line, ...patch, id, updatedAt: now() };
  if (patch.text !== undefined) {
    next.text = normaliseText(patch.text);
    next.textHash = await textHash(patch.text);
  }
  await db.put('lines', next);
  return next;
}

/**
 * Deletes a line and what hangs off it (audio, score). Notes are kept but moved to the
 * previous line in the scene, so nothing typed by hand is lost.
 */
export async function deleteLine(id: ID): Promise<void> {
  const db = await getDB();
  const line = await db.get('lines', id);
  if (!line) return;
  const siblings = (await listLines(line.sceneId)).filter((l) => l.id !== id);
  const prev = [...siblings].reverse().find((l) => l.order < line.order) ?? siblings[0];
  const tx = db.transaction(['lines', 'audio', 'lineScores', 'notes'], 'readwrite');
  for (const note of await tx.objectStore('notes').index('byLine').getAll(id)) {
    if (prev) await tx.objectStore('notes').put({ ...note, lineId: prev.id, updatedAt: now() });
    else await tx.objectStore('notes').delete(note.id);
  }
  await tx.objectStore('audio').delete(id);
  await tx.objectStore('lineScores').delete(id);
  await tx.objectStore('lines').delete(id);
  await tx.done;
}

// ---------- Pronunciations ----------

export async function addPronunciation(showId: ID, word: string, respelling: string): Promise<Pronunciation> {
  const t = now();
  const p: Pronunciation = { id: newId('pr'), showId, word: word.trim(), respelling: respelling.trim(), createdAt: t, updatedAt: t };
  await (await getDB()).put('pronunciations', p);
  return p;
}

export async function deletePronunciation(id: ID): Promise<void> {
  await (await getDB()).delete('pronunciations', id);
}

export async function listLinesForShow(showId: ID): Promise<Line[]> {
  return (await getDB()).getAllFromIndex('lines', 'byShow', showId);
}

export async function listPronunciations(showId: ID): Promise<Pronunciation[]> {
  return (await getDB()).getAllFromIndex('pronunciations', 'byShow', showId);
}

// ---------- Notes ----------

export async function addNote(lineId: ID, kind: NoteKind, text: string, source: Note['source'] = 'typed'): Promise<Note> {
  const db = await getDB();
  const line = await db.get('lines', lineId);
  if (!line) throw new Error(`Line ${lineId} not found`);
  const t = now();
  const note: Note = { id: newId('nt'), showId: line.showId, lineId, kind, text: text.trim(), source, createdAt: t, updatedAt: t };
  await db.put('notes', note);
  return note;
}

export async function listNotesForLine(lineId: ID): Promise<Note[]> {
  const list = await (await getDB()).getAllFromIndex('notes', 'byLine', lineId);
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export async function listNotesForShow(showId: ID): Promise<Note[]> {
  return (await getDB()).getAllFromIndex('notes', 'byShow', showId);
}

// ---------- Settings ----------

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const rec = await (await getDB()).get('settings', key);
  return rec ? (rec.value as T) : fallback;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await (await getDB()).put('settings', { key, value });
}

export const SETTING_KEYS = {
  openaiApiKey: 'openaiApiKey',
  anthropicApiKey: 'anthropicApiKey',
  speakingRateWpm: 'speakingRateWpm',
  pauseAfterCueMs: 'pauseAfterCueMs',
  playbackRate: 'playbackRate',
  /** 'HH:MM', or '' when off. */
  reminderTime: 'reminderTime',
} as const;
