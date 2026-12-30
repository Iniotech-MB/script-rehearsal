import type { Line, Scene } from '../db/schema';

/**
 * A "bit" is a few minutes of one scene: a handful of my lines with the cues around them.
 * Bits are worked out from the script each time and never stored. Progress is kept per line
 * (LineScore), so editing the script can move a bit's edges without losing anything.
 */
export interface Bit {
  /** ID of my first line in the bit; used in links. */
  id: string;
  scene: Scene;
  /** 1-based position among the scene's bits. */
  number: number;
  /** How many bits the scene has. */
  of: number;
  /** My lines in it. */
  myLineIds: string[];
  /** Index range in the scene's lines to play, including the lead-in cue. */
  from: number;
  to: number;
  myWords: number;
  otherWords: number;
  /** Opening words of my first line, to recognise it by. */
  opening: string;
}

const MAX_LINES = 8;
const MAX_WORDS = 150;
/** Other people's lines between two of mine before it's worth starting a new bit. */
const MAX_GAP = 10;
/** Cue lines played before my first line. */
const LEAD_IN = 2;

export const countWords = (t: string) => t.split(/\s+/).filter(Boolean).length;
const isSpoken = (l: Line) => l.type !== 'stage_direction' && l.characterIds.length > 0;

export function bitsForScene(scene: Scene, lines: Line[], mine: Set<string>): Bit[] {
  const isMine = (l: Line) => isSpoken(l) && l.characterIds.some((c) => mine.has(c));
  type Group = { idx: number[]; words: number; gapBefore: boolean };
  const groups: Group[] = [];
  let gap = 0;
  lines.forEach((l, i) => {
    if (!isMine(l)) { if (isSpoken(l)) gap++; return; }
    const w = countWords(l.text);
    const cur = groups[groups.length - 1];
    const farApart = gap > MAX_GAP;
    if (!cur || farApart || cur.idx.length >= MAX_LINES || cur.words + w > MAX_WORDS) {
      groups.push({ idx: [i], words: w, gapBefore: farApart });
    } else {
      cur.idx.push(i);
      cur.words += w;
    }
    gap = 0;
  });
  // A line or two left over isn't worth its own session: join it to the bit before.
  for (let g = groups.length - 1; g > 0; g--) {
    const x = groups[g];
    if (x.idx.length <= 2 && x.words < 25 && !x.gapBefore) {
      groups[g - 1].idx.push(...x.idx);
      groups[g - 1].words += x.words;
      groups.splice(g, 1);
    }
  }
  return groups.map((g, n) => {
    const first = g.idx[0], to = g.idx[g.idx.length - 1];
    let from = first;
    for (let i = first - 1, cues = 0; i >= 0 && cues < LEAD_IN; i--) if (isSpoken(lines[i])) { from = i; cues++; }
    const inBit = new Set(g.idx);
    let otherWords = 0;
    for (let i = from; i <= to; i++) if (isSpoken(lines[i]) && !inBit.has(i)) otherWords += countWords(lines[i].text);
    const words = lines[first].text.split(/\s+/);
    return {
      id: lines[first].id, scene, number: n + 1, of: groups.length, myLineIds: g.idx.map((i) => lines[i].id),
      from, to, myWords: g.words, otherWords,
      opening: words.slice(0, 7).join(' ').replace(/[,;:.]+$/, '') + (words.length > 7 ? '…' : ''),
    };
  });
}

/** Rough minutes for one session: my words are paused for and then played, new bits run twice. */
export function bitMinutes(b: Bit, isNew: boolean, wpm = 150): number {
  return Math.max(1, Math.round(((b.otherWords + b.myWords * 2.2) / wpm) * (isNew ? 2 : 1)));
}

export const shortScene = (s: Scene) => s.title.split(':')[0];
export const bitName = (b: Bit) => `${shortScene(b.scene)}${b.of > 1 ? `, part ${b.number} of ${b.of}` : ''}`;
