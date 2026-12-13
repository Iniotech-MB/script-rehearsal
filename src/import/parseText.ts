/**
 * Turns the plain text of an acting-edition script (as extracted from its PDF) into the
 * import format. Self-contained (no imports) so it runs both in Node at dev time and,
 * later, in the app.
 *
 * Conventions it relies on, common to acting editions:
 * - Speaker tags are upper-case names followed by a full stop: "CURLY." or "CURLY & AUNT ELLER."
 * - Sung lyrics are upper case; spoken dialogue is mixed case.
 * - Stage and delivery directions are in (parentheses); music cues are in [brackets].
 * - Acts are "ACT I"/"ACT II" lines, scenes are "Scene One" etc. followed by a title line.
 * - Page furniture (running heads, page numbers) is noise to strip.
 */

export const IMPORT_FORMAT = 'script-rehearsal-import';

export interface ImportLine {
  speakers: string[];
  type: 'dialogue' | 'song' | 'stage_direction';
  text: string;
  direction?: string;
  sourcePage?: number;
  /** Things a human should check on the review screen. */
  flags?: string[];
}

export interface ImportScene {
  act: number;
  number: number;
  title: string;
  lines: ImportLine[];
}

export interface ImportCharacter {
  name: string;
  aliases: string[];
  /** Suggested starting voice, e.g. { voice: 'coral', instructions: 'hearty woman about fifty' }. */
  voice?: { voice: string; instructions: string };
  gender?: 'female' | 'male' | 'group';
}

export interface ScriptImport {
  format: typeof IMPORT_FORMAT;
  version: 1;
  title: string;
  /** Voice style for the whole show (accent, period), if known. */
  voiceStyle?: string;
  characters: ImportCharacter[];
  scenes: ImportScene[];
}

export interface ParseConfig {
  title: string;
  /** Display name -> tags used in the script, e.g. { "Will Parker": ["WILL", "WILL PARKER"] }. */
  characters: Record<string, string[]>;
  /** Regex sources for running heads to drop, e.g. ["OKLAHOMA!\\s*$"]. */
  runningHeads?: string[];
  /** Suggested starting voices per display name. */
  voices?: Record<string, { voice: string; instructions: string }>;
  /** A line (exact, trimmed) after which the play text starts, e.g. the scene-1 heading. */
  startAfterLine?: RegExp | string;
  /** How many matches of startAfterLine to skip (e.g. 1 to skip the contents list). */
  startAfterOccurrence?: number;
}

export interface ParseReport {
  lines: number;
  byType: Record<string, number>;
  bySpeaker: Record<string, number>;
  unknownTags: Record<string, number>;
  flagged: number;
}

const SCENE_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

function romanToInt(s: string): number | null {
  const t = s.toUpperCase().replace(/[L1]/g, 'I').replace(/\s+/g, '');
  const map: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5 };
  return map[t] ?? (/^\d+$/.test(t) ? Number(t) : null);
}

function isUpperText(s: string): boolean {
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (letters.length < 2) return false;
  const upper = letters.replace(/[^A-Z]/g, '').length;
  return upper / letters.length > 0.85;
}

const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/\s+([,.!?;:])/g, '$1').trim();
const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** Splits a line into text and (parenthetical) pieces, tracking parens that span lines. */
function splitParens(line: string, depthIn: number): { pieces: { paren: boolean; text: string }[]; depth: number } {
  const pieces: { paren: boolean; text: string }[] = [];
  let depth = depthIn;
  let buf = '';
  for (const ch of line) {
    if (ch === '(') {
      if (depth === 0 && buf.trim()) { pieces.push({ paren: false, text: buf }); buf = ''; }
      depth++;
      if (depth === 1) continue;
    } else if (ch === ')' && depth > 0) {
      depth--;
      if (depth === 0) { pieces.push({ paren: true, text: buf }); buf = ''; continue; }
    }
    buf += ch;
  }
  if (buf.trim()) pieces.push({ paren: depth > 0, text: buf });
  return { pieces, depth };
}

export function parseScriptText(raw: string, config: ParseConfig): { script: ScriptImport; report: ParseReport } {
  // ---- speaker tag lookup ----
  const tagToName = new Map<string, string>();
  for (const [name, tags] of Object.entries(config.characters)) {
    for (const t of [name, ...tags]) tagToName.set(t.toUpperCase().replace(/\s+/g, ' ').trim(), name);
  }
  const resolveTag = (tag: string): string[] | null => {
    const parts = tag.toUpperCase().replace(/\s+/g, ' ').split(/\s*(?:&|,|\bAND\b)\s*/).map((p) => p.trim()).filter(Boolean);
    if (!parts.length) return null;
    const names = parts.map((p) => tagToName.get(p));
    return names.every(Boolean) ? (names as string[]) : null;
  };
  const tagRe = /^([A-Z][A-Z .'&,/-]*?[A-Z])\s*\.(?:\s+(.*))?$/;

  const heads = (config.runningHeads ?? []).map((h) => new RegExp(h));
  const isNoise = (l: string) =>
    !l || /^[\W_]*$/.test(l) || /^[\W_]*\d{1,3}[\W_]*$/.test(l) || heads.some((h) => h.test(l)) || /^\[This note is not part/.test(l);

  // ---- find the start of the play text ----
  // OCR often reads a closing `")` as `'?`.
  let rawLines = raw
    .replace(/[\u00AD\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD-\uFFFF]/g, '')
    .replace(/'\?(?=\s|$)/gm, '")').split(/\r?\n/).map((l) => l.replace(/\s+$/, ''));
  if (config.startAfterLine) {
    const re = typeof config.startAfterLine === 'string' ? new RegExp(`^${config.startAfterLine}$`) : config.startAfterLine;
    let seen = 0;
    const skip = config.startAfterOccurrence ?? 0;
    const idx = rawLines.findIndex((l) => re.test(l.trim()) && seen++ === skip);
    if (idx >= 0) rawLines = rawLines.slice(idx);
  }

  const scenes: ImportScene[] = [];
  const unknownTags: Record<string, number> = {};
  let act = 1;
  let scene: ImportScene | null = null;
  let page: number | undefined;

  let speakers: string[] = [];
  let seg: { type: 'dialogue' | 'song'; text: string[]; direction?: string; page?: number } | null = null;
  let pendingDirection: string | undefined;
  let paren: { text: string[]; page?: number } | null = null;
  let parenDepth = 0;
  let music: string[] | null = null;
  let awaitingSceneTitle = false;

  const ensureScene = () => {
    if (!scene) {
      scene = { act, number: 1, title: `Act ${act}`, lines: [] };
      scenes.push(scene);
    }
    return scene;
  };

  const flushSeg = () => {
    if (seg && seg.text.length) {
      const text = clean(seg.text.join(' '));
      const line: ImportLine = { speakers: [...speakers], type: seg.type, text };
      if (seg.direction) line.direction = seg.direction;
      if (seg.page !== undefined) line.sourcePage = seg.page;
      if (!speakers.length) line.flags = ['No speaker found: is this a stage direction or a missed name?'];
      ensureScene().lines.push(line);
    }
    seg = null;
  };

  const addText = (text: string) => {
    const t = text.trim();
    if (!t) return;
    const type = isUpperText(t) ? 'song' : 'dialogue';
    if (seg && seg.type !== type) flushSeg();
    if (!seg) {
      seg = { type, text: [], page };
      if (pendingDirection) { seg.direction = pendingDirection; pendingDirection = undefined; }
    }
    seg.text.push(t);
  };

  const endParen = () => {
    if (!paren) return;
    const text = clean(paren.text.join(' '));
    const p = paren.page;
    paren = null;
    if (!text) return;
    // A short parenthetical right before a speaker's words is a delivery direction.
    const startOfSpeech = speakers.length > 0 && !seg;
    if (startOfSpeech && wordCount(text) <= 14) {
      pendingDirection = pendingDirection ? `${pendingDirection} ${text}` : text;
      return;
    }
    flushSeg();
    if (pendingDirection) { // a direction with no words after it: keep it visible
      ensureScene().lines.push({ speakers: [], type: 'stage_direction', text: pendingDirection, sourcePage: p });
      pendingDirection = undefined;
    }
    ensureScene().lines.push({ speakers: [], type: 'stage_direction', text, sourcePage: p });
  };

  const newSpeaker = (names: string[]) => {
    flushSeg();
    if (pendingDirection) {
      ensureScene().lines.push({ speakers: [], type: 'stage_direction', text: pendingDirection });
      pendingDirection = undefined;
    }
    speakers = names;
  };

  for (const rawLine of rawLines) {
    const line = rawLine.trim();

    // Page numbers: in this layout odd numbers sit at the foot of a page and even at the head.
    const pn = /^[\W_]*(\d{1,3})[\W_]*$/.exec(line);
    if (pn && parenDepth === 0) {
      const n = Number(pn[1]);
      page = n % 2 === 1 ? n + 1 : n;
      continue;
    }
    if (isNoise(line)) continue;

    // OCR sometimes loses a closing ")". If a parenthetical runs into a speaker tag, a music
    // cue or a scene heading, close it there and flag it.
    if (parenDepth > 0) {
      const tm = tagRe.exec(line);
      const startsSomething =
        /^\[MUSIC/i.test(line) || /^Scene\s+\w+\.?\s*$/i.test(line) || /^ACT\s*[IVX1l]+\s*$/i.test(line) ||
        (tm && resolveTag(tm[1]) && (!tm[2] || !isUpperText(tm[2]) || tm[2].startsWith('(')));
      if (startsSomething) {
        const before = ensureScene().lines.length;
        endParen();
        parenDepth = 0;
        const added = ensureScene().lines.slice(before).reverse().find((l) => l.type === 'stage_direction');
        if (added) (added.flags ??= []).push('Closing bracket was missing in the PDF text; check where this ends.');
      }
    }

    // Music cues: [MUSIC NO. 01 "..."], possibly over two lines.
    if (music || (parenDepth === 0 && /^\[MUSIC/i.test(line))) {
      music = [...(music ?? []), line];
      if (line.includes(']') || music.length > 3) {
        const text = clean(music.join(' ').replace(/^\[|\]$/g, ''));
        music = null;
        flushSeg();
        ensureScene().lines.push({ speakers: [], type: 'stage_direction', text: `♪ ${text}`, sourcePage: page });
      }
      continue;
    }

    if (parenDepth === 0) {
      const actM = /^ACT\s*([IVX1l]+|\d)\s*$/i.exec(line);
      if (actM && romanToInt(actM[1])) {
        flushSeg();
        act = romanToInt(actM[1])!;
        scene = null;
        speakers = [];
        continue;
      }
      const sceneM = /^Scene\s+(\w+)\.?\s*$/i.exec(line);
      if (sceneM && (SCENE_WORDS[sceneM[1].toLowerCase()] || /^\d+$/.test(sceneM[1]))) {
        flushSeg();
        const number = SCENE_WORDS[sceneM[1].toLowerCase()] ?? Number(sceneM[1]);
        // Cues before the first scene heading of an act (e.g. the overture) join that scene.
        const carried: ImportLine[] = [];
        const cur = scene as ImportScene | null;
        if (cur && cur.title === `Act ${act}` && cur.lines.every((l) => l.type === 'stage_direction')) {
          carried.push(...cur.lines);
          scenes.splice(scenes.indexOf(cur), 1);
        }
        scene = { act, number, title: `Act ${act}, Scene ${number}`, lines: carried };
        scenes.push(scene);
        speakers = [];
        awaitingSceneTitle = true;
        continue;
      }
      if (awaitingSceneTitle && !line.startsWith('(')) {
        awaitingSceneTitle = false;
        scene!.title = `Act ${act}, Scene ${scene!.number}: ${clean(line)}`;
        continue;
      }
      awaitingSceneTitle = false;

      const tm = tagRe.exec(line);
      if (tm) {
        const names = resolveTag(tm[1]);
        if (names) {
          newSpeaker(names);
          if (!tm[2]) continue;
          // fall through with the rest of the line
          processPieces(tm[2]);
          continue;
        }
        // Looks like a tag but isn't a known name. Lyrics also end in full stops, so only
        // report short ones followed by text, which are the likely missed names.
        if (tm[2] && wordCount(tm[1]) <= 3 && !isUpperText(tm[2])) unknownTags[tm[1]] = (unknownTags[tm[1]] ?? 0) + 1;
      }
    }
    processPieces(line);
  }
  endParen();
  flushSeg();

  function processPieces(text: string) {
    const { pieces, depth } = splitParens(text, parenDepth);
    const wasOpen = parenDepth > 0;
    pieces.forEach((p, i) => {
      if (p.paren) {
        if (!paren) paren = { text: [], page };
        paren.text.push(p.text);
        const closes = i < pieces.length - 1 || depth === 0;
        if (closes) endParen();
      } else {
        if (wasOpen && i === 0 && paren) endParen();
        addText(p.text);
      }
    });
    parenDepth = depth;
  }

  // ---- characters and report ----
  const bySpeaker: Record<string, number> = {};
  const byType: Record<string, number> = {};
  let total = 0, flagged = 0;
  for (const s of scenes) for (const l of s.lines) {
    total++;
    byType[l.type] = (byType[l.type] ?? 0) + 1;
    for (const sp of l.speakers) bySpeaker[sp] = (bySpeaker[sp] ?? 0) + 1;
    if (l.flags?.length) flagged++;
  }
  const characters: ImportCharacter[] = Object.entries(config.characters)
    .filter(([name]) => bySpeaker[name])
    .map(([name, tags]) => {
      const c: ImportCharacter = { name, aliases: tags };
      if (config.voices?.[name]) c.voice = config.voices[name];
      return c;
    });

  return {
    script: { format: IMPORT_FORMAT, version: 1, title: config.title, characters, scenes: scenes.filter((s) => s.lines.length) },
    report: { lines: total, byType, bySpeaker, unknownTags, flagged },
  };
}
