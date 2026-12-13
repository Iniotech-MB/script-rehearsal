import { getDB } from '../db/db';
import { newId } from '../lib/ids';
import { normaliseText, textHash } from '../lib/hash';
import type { Character, Line, Scene, Show } from '../db/schema';
import { OPENAI_TTS_MODEL, VOICE_GENDER } from '../voice/openai';
import { IMPORT_FORMAT, type ScriptImport } from './parseText';

export function validateImport(data: unknown): ScriptImport {
  const d = data as ScriptImport;
  if (d?.format !== IMPORT_FORMAT) throw new Error('This file is not a script import file.');
  if (d.version !== 1) throw new Error('This import file was made by a newer version of the app.');
  if (!Array.isArray(d.scenes) || !Array.isArray(d.characters)) throw new Error('The import file is missing scenes or characters.');
  return d;
}

/**
 * Creates a new show from an import file in one transaction. Every scene and line gets a
 * fresh permanent ID here. Re-importing later (script revisions) will need matching against
 * existing lines instead, so that IDs survive; that is a separate, later feature.
 */
export async function importScriptAsNewShow(data: ScriptImport, into?: Show): Promise<Show> {
  const t = Date.now();
  const show: Show = into
    ? { ...into, updatedAt: t }
    : { id: newId('sh'), title: data.title, myCharacterIds: [], createdAt: t, updatedAt: t };
  if (data.voiceStyle && !show.voiceStyle) show.voiceStyle = data.voiceStyle;
  const db0 = await getDB();
  const existing = new Map<string, Character>();
  if (into) {
    if ((await db0.getAllFromIndex('scenes', 'byShow', into.id)).length) throw new Error('This show already has a script.');
    // Keep characters the user already added by hand, matched by name.
    for (const c of await db0.getAllFromIndex('characters', 'byShow', into.id)) existing.set(c.name.toLowerCase(), c);
  }

  const byName = new Map<string, Character>();
  for (const c of data.characters) {
    const prior = existing.get(c.name.toLowerCase());
    if (prior) {
      const v = prior.voice ?? (c.voice ? { provider: 'openai' as const, model: OPENAI_TTS_MODEL, voice: c.voice.voice, instructions: c.voice.instructions } : null);
      byName.set(c.name, { ...prior, aliases: c.aliases ?? [], voice: v, updatedAt: t });
      continue;
    }
    const voice = c.voice ? { provider: 'openai' as const, model: OPENAI_TTS_MODEL, voice: c.voice.voice, instructions: c.voice.instructions } : null;
    byName.set(c.name, {
      id: newId('ch'), showId: show.id, name: c.name, aliases: c.aliases ?? [], voice, isMe: false, createdAt: t, updatedAt: t,
      ...(c.gender ? { gender: c.gender } : {}),
    });
  }
  const charFor = (name: string) => {
    let ch = byName.get(name);
    if (!ch) {
      ch = { id: newId('ch'), showId: show.id, name, aliases: [], voice: null, isMe: false, createdAt: t, updatedAt: t };
      byName.set(name, ch);
    }
    return ch.id;
  };

  const scenes: Scene[] = [];
  const lines: Line[] = [];
  for (const [si, s] of data.scenes.entries()) {
    const scene: Scene = { id: newId('sc'), showId: show.id, act: s.act, number: s.number, title: s.title, order: si + 1, createdAt: t, updatedAt: t };
    scenes.push(scene);
    for (const [li, l] of s.lines.entries()) {
      const line: Line = {
        id: newId('ln'), showId: show.id, sceneId: scene.id, characterIds: l.speakers.map(charFor), order: li + 1,
        text: normaliseText(l.text), type: l.type, textHash: await textHash(l.text), createdAt: t, updatedAt: t,
      };
      if (l.direction) line.direction = l.direction;
      if (l.sourcePage !== undefined) line.sourcePage = l.sourcePage;
      if (l.flags?.length) line.reviewFlags = l.flags;
      lines.push(line);
    }
  }

  const db = await getDB();
  const tx = db.transaction(['shows', 'characters', 'scenes', 'lines'], 'readwrite');
  await tx.objectStore('shows').put(show);
  for (const c of byName.values()) await tx.objectStore('characters').put(c);
  for (const s of scenes) await tx.objectStore('scenes').put(s);
  for (const l of lines) await tx.objectStore('lines').put(l);
  await tx.done;
  return show;
}

/**
 * Copies the suggested voices from an import file onto an existing show's characters,
 * matched by name. Lines whose voice changes get new audio next time they're generated.
 */
export async function applyVoicesFromImport(showId: string, data: ScriptImport): Promise<number> {
  const db = await getDB();
  const chars = await db.getAllFromIndex('characters', 'byShow', showId);
  const byName = new Map(data.characters.map((c) => [c.name.toLowerCase(), c]));
  let changed = 0;
  const tx = db.transaction('characters', 'readwrite');
  for (const ch of chars) {
    const v = byName.get(ch.name.toLowerCase())?.voice;
    if (!v) continue;
    const vg = VOICE_GENDER[v.voice];
    await tx.store.put({
      ...ch, updatedAt: Date.now(),
      gender: ch.gender === 'group' ? 'group' : vg === 'neutral' ? ch.gender : vg,
      voice: { provider: 'openai', model: OPENAI_TTS_MODEL, voice: v.voice, instructions: v.instructions },
    });
    changed++;
  }
  await tx.done;
  return changed;
}
