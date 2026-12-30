import type { LineScore, Rating, Rehearsal } from '../db/schema';
import { addDays, daysBetween, toDay, type Day } from '../lib/dates';
import { runMinutes, type Bit } from './bits';

/**
 * The daily plan. Everything here is a pure function of the script, the line scores and the
 * dates, worked out on the phone. So a missed day needs no handling: what's left is simply
 * spread over the days that remain.
 */

/** Days until a bit comes back, by its step (roughly: separate days it has gone well). */
const INTERVALS = [1, 1, 3, 7, 14];
/** Learned means it has gone well on at least this many separate days. */
export const SOLID_STEP = 3;
export const DEFAULT_MINUTES = 15;
/** Return visits happen every day, even when new bits use up the time. */
const MIN_REVIEWS = 2;
/** The most new bits a day will ask for, however close the date is. */
const MAX_NEW = 5;
const MAX_NEW_FOR_REHEARSAL = 3;
const MAX_CHECKS = 5;
/** With time to spare, how many new bits to take on in a day. */
const MAX_NEW_AHEAD = 2;

// ---------- Rating ----------

type ScorePatch = Pick<LineScore, 'step' | 'baseStep' | 'rating' | 'firstOn' | 'lastOn' | 'confidence' | 'attempts'> & { dueOn: Day };

/**
 * New score for a line after "got it / shaky / not yet". A day moves a line at most one step
 * up, so repeating a bit ten times tonight doesn't count as knowing it next week. Passing the
 * check on a scene I'd already worked on starts it further along.
 */
export function rate(prev: LineScore | undefined, rating: Rating, day: Day, isCheck = false): ScorePatch {
  const sameDay = prev?.lastOn === day;
  const base = isCheck && !prev?.rating ? 1 : (sameDay ? prev?.baseStep : prev?.step) ?? 0;
  let step: number;
  if (rating === 'got') step = sameDay && prev?.rating !== 'got' ? 1 : Math.min(base + 1, INTERVALS.length - 1);
  else if (rating === 'shaky') step = Math.max(0, Math.min(base, 2) - 1);
  else step = 0;
  return {
    step, baseStep: base, rating,
    firstOn: prev?.firstOn ?? day, lastOn: day,
    confidence: rating === 'got' ? [0.1, 0.5, 0.7, 0.9, 1][step] : rating === 'shaky' ? 0.3 : 0.1,
    attempts: (prev?.attempts ?? 0) + 1,
    dueOn: addDays(day, rating === 'got' ? INTERVALS[step] : 1),
  };
}

// ---------- Where each bit stands ----------

/** new: never rated. not-yet and shaky: as last rated. learning: going well. solid: learned. */
export type Level = 'new' | 'not-yet' | 'shaky' | 'learning' | 'solid';
export interface BitState { bit: Bit; level: Level; step: number; due: Day | null; firstOn: Day | null; lastOn: Day | null }

/** A bit is only as good as its weakest line. */
export function bitState(bit: Bit, scores: Map<string, LineScore>): BitState {
  const rated = bit.myLineIds.map((id) => scores.get(id)).filter((s): s is LineScore => !!s?.rating);
  // Mostly unrated (say, after lines were added to the script): treat it as new.
  if (!rated.length || rated.length * 2 < bit.myLineIds.length) return { bit, level: 'new', step: 0, due: null, firstOn: null, lastOn: null };
  const step = Math.min(...rated.map((s) => s.step ?? 0));
  const has = (r: Rating) => rated.some((s) => s.rating === r);
  const days = (f: (s: LineScore) => Day | undefined) => rated.map(f).filter((d): d is Day => !!d).sort();
  return {
    bit, step,
    level: has('not-yet') ? 'not-yet' : has('shaky') ? 'shaky' : step >= SOLID_STEP ? 'solid' : 'learning',
    due: days((s) => (s.nextReviewAt ? toDay(s.nextReviewAt) : undefined))[0] ?? null,
    firstOn: days((s) => s.firstOn)[0] ?? null,
    lastOn: days((s) => s.lastOn).pop() ?? null,
  };
}

// ---------- What a session of each kind involves ----------

/** new and relearn: learn it from the page up. shaky: with help, then without. Others: straight from memory. */
export type Kind = 'new' | 'check' | 'relearn' | 'shaky' | 'review';
export type Round = 'read' | 'letters' | 'hide';
export const ROUNDS: Record<Kind, Round[]> = {
  new: ['read', 'letters', 'hide'],
  relearn: ['read', 'letters', 'hide'],
  shaky: ['letters', 'hide'],
  check: ['hide'],
  review: ['hide'],
};

export interface PlanItem { bit: Bit; kind: Kind; rehearsal?: Rehearsal }
const exactMinutes = (i: { bit: Bit; kind: Kind }) => runMinutes(i.bit) * ROUNDS[i.kind].length;
export const itemMinutes = (...items: PlanItem[]) => Math.max(1, Math.round(items.reduce((n, i) => n + exactMinutes(i), 0)));

// ---------- The plan ----------

export interface PlanInput {
  states: BitState[];
  today: Day;
  offBookDate?: Day;
  rehearsals?: Rehearsal[];
  dailyMinutes?: number;
  workedSceneIds?: string[];
}

/** How a bit should be practised next, given where it stands. */
export function kindFor(s: BitState, workedSceneIds: string[] = []): Kind {
  if (s.level === 'new') return workedSceneIds.includes(s.bit.scene.id) ? 'check' : 'new';
  return s.level === 'not-yet' ? 'relearn' : s.level === 'shaky' ? 'shaky' : 'review';
}

const NEVER = '9999';

function context({ states, today, rehearsals = [], workedSceneIds }: PlanInput) {
  const ahead = rehearsals.filter((r) => r.date >= today && r.sceneIds.length).sort((a, b) => a.date.localeCompare(b.date));
  const nextFor = (s: BitState) => ahead.find((r) => r.sceneIds.includes(s.bit.scene.id));
  /** Set when the scene is being rehearsed today or tomorrow. */
  const soon = (s: BitState) => {
    const r = nextFor(s);
    return r && daysBetween(today, r.date) <= 1 ? r : undefined;
  };
  const order = new Map(states.map((s, i) => [s, i]));
  const item = (s: BitState): PlanItem => {
    const r = s.level === 'new' ? nextFor(s) : soon(s);
    return { bit: s.bit, kind: kindFor(s, workedSceneIds), ...(r ? { rehearsal: r } : {}) };
  };
  const weak = (s: BitState) => (s.level === 'not-yet' || s.level === 'shaky' ? 1 : 0);
  // Next rehearsal first, then checks (quick, and they show how much there is to learn), then script order.
  const byUrgency = (a: BitState, b: BitState) =>
    (nextFor(a)?.date ?? NEVER).localeCompare(nextFor(b)?.date ?? NEVER)
    || Number(kindFor(b, workedSceneIds) === 'check') - Number(kindFor(a, workedSceneIds) === 'check')
    || order.get(a)! - order.get(b)!;
  // Scenes about to be rehearsed, then weak ones, then the longest overdue.
  const byNeed = (a: BitState, b: BitState) =>
    Number(!!soon(b)) - Number(!!soon(a)) || weak(b) - weak(a)
    || (a.due ?? '').localeCompare(b.due ?? '') || order.get(a)! - order.get(b)!;
  return { ahead, nextFor, soon, item, byUrgency, byNeed };
}

/**
 * Picks the day's bits. Enough new ones to be ready in time, then return visits to fill the
 * day's minutes, then a head start on more if there's room.
 */
export function makePlan(input: PlanInput): PlanItem[] {
  const { states, today, offBookDate } = input;
  const { ahead, nextFor, soon, item, byUrgency, byNeed } = context(input);
  const fresh = states.filter((s) => s.level === 'new').sort(byUrgency);
  const done = states.filter((s) => s.lastOn === today);
  const startedToday = done.filter((s) => s.firstOn === today);

  // Meet everything once well before the off-book date: it takes several good days to stick.
  const toGo = offBookDate ? daysBetween(today, offBookDate) : -1;
  let quota = 1;
  if (toGo >= 0) {
    const settle = Math.min(14, Math.floor(toGo * 0.25));
    quota = Math.min(MAX_NEW, Math.ceil((fresh.length + startedToday.length) / Math.max(1, toGo - settle)));
  }
  for (const { date } of ahead) {
    const inTime = (s: BitState) => (nextFor(s)?.date ?? NEVER) <= date;
    const n = fresh.filter(inTime).length + startedToday.filter(inTime).length;
    quota = Math.max(quota, Math.min(MAX_NEW_FOR_REHEARSAL, Math.ceil(n / Math.max(1, daysBetween(today, date)))));
  }

  let left = (input.dailyMinutes ?? DEFAULT_MINUTES)
    - done.reduce((n, s) => n + exactMinutes({ bit: s.bit, kind: s.firstOn === today && !input.workedSceneIds?.includes(s.bit.scene.id) ? 'new' : 'review' }), 0);
  const intake = fresh.slice(0, Math.max(0, quota - startedToday.length)).map(item);
  for (const i of intake) left -= exactMinutes(i);

  const reviews: PlanItem[] = [];
  const minReviews = MIN_REVIEWS - (done.length - startedToday.length);
  for (const s of states.filter((x) => x.level !== 'new' && x.lastOn !== today && (!x.due || x.due <= today || soon(x))).sort(byNeed)) {
    const i = item(s);
    if (reviews.length >= minReviews && exactMinutes(i) > left) continue;
    reviews.push(i);
    left -= exactMinutes(i);
  }

  // Time to spare: get ahead.
  let checks = intake.filter((i) => i.kind === 'check').length + startedToday.length;
  let news = intake.filter((i) => i.kind === 'new').length + startedToday.length;
  for (const s of fresh.slice(intake.length)) {
    const i = item(s);
    if (i.kind === 'check' ? checks >= MAX_CHECKS : news >= MAX_NEW_AHEAD) continue;
    if (exactMinutes(i) > left) break; // keep to script order
    intake.push(i);
    if (i.kind === 'check') checks++; else news++;
    left -= exactMinutes(i);
  }
  return [...reviews, ...intake];
}

/** Something to offer once the day's bits are done: the weakest one, or the next new one. */
export function pickExtra(input: PlanInput): PlanItem | null {
  const { item, byUrgency, byNeed } = context(input);
  const open = input.states.filter((s) => s.lastOn !== input.today);
  const weak = open.filter((s) => s.level === 'shaky' || s.level === 'not-yet').sort(byNeed)[0];
  const next = weak ?? open.filter((s) => s.level === 'new').sort(byUrgency)[0] ?? open.sort(byNeed)[0];
  return next ? item(next) : null;
}

export interface Forecast {
  /** The days after today. */
  days: { day: Day; items: PlanItem[] }[];
  /** Day everything would be learned if each day gets done and goes well; null if not within the horizon. */
  learnedBy: Day | null;
}

/** Plays the plan forward, assuming each day's bits get done and go well. */
export function forecast(input: PlanInput, todayItems: PlanItem[], horizon = 180): Forecast {
  let states = input.states;
  const days: Forecast['days'] = [];
  for (let n = 0; n <= horizon; n++) {
    const day = addDays(input.today, n);
    const items = n === 0 ? todayItems : makePlan({ ...input, states, today: day });
    if (n > 0) days.push({ day, items });
    const kinds = new Map(items.map((t) => [t.bit.id, t.kind]));
    states = states.map((s) => {
      const kind = kinds.get(s.bit.id);
      if (!kind) return s;
      const prev = s.level === 'new' ? undefined
        : ({ step: s.step, rating: 'got', firstOn: s.firstOn ?? undefined, lastOn: s.lastOn ?? undefined } as LineScore);
      const r = rate(prev, 'got', day, kind === 'check');
      return { ...s, step: r.step!, level: r.step! >= SOLID_STEP ? 'solid' : 'learning', due: r.dueOn, firstOn: r.firstOn!, lastOn: day };
    });
    if (states.every((s) => s.level === 'solid')) return { days, learnedBy: day };
  }
  return { days, learnedBy: null };
}
