import type { LineScore, Rating, Rehearsal } from '../db/schema';
import { addDays, daysBetween, toDay, type Day } from '../lib/dates';
import type { Bit } from './bits';

/**
 * The daily plan. Everything here is a pure function of the script, the line scores and the
 * dates, worked out afresh each time. So a missed day needs no handling: what's left is simply
 * spread over the days that remain.
 */

/** Days until a bit comes back, by how many separate days it has gone well. */
const INTERVALS = [1, 2, 4, 8, 14];
/** Refreshers in a normal day, and on the day of (or before) a rehearsal of those scenes. */
const REVIEWS_PER_DAY = 3;
const REVIEWS_BEFORE_REHEARSAL = 5;
/** The most new bits a day will ask for, however close the date is. */
const MAX_NEW = 5;
const MAX_NEW_FOR_REHEARSAL = 3;

// ---------- Rating ----------

type ScorePatch = Pick<LineScore, 'step' | 'baseStep' | 'rating' | 'firstOn' | 'lastOn' | 'confidence' | 'attempts'> & { dueOn: Day };

/**
 * New score for a line after "got it / shaky / not yet". A day moves a line at most one step
 * up, so repeating a bit ten times tonight doesn't count as knowing it next week.
 */
export function rate(prev: LineScore | undefined, rating: Rating, day: Day): ScorePatch {
  const sameDay = prev?.lastOn === day;
  const base = (sameDay ? prev?.baseStep : prev?.step) ?? 0;
  let step: number;
  if (rating === 'got') step = sameDay && prev?.rating !== 'got' ? 1 : Math.min(base + 1, INTERVALS.length - 1);
  else if (rating === 'shaky') step = Math.max(0, Math.min(base, 2) - 1);
  else step = 0;
  return {
    step, baseStep: base, rating,
    firstOn: prev?.firstOn ?? day, lastOn: day,
    confidence: rating === 'got' ? [0.1, 0.5, 0.75, 0.9, 1][step] : rating === 'shaky' ? 0.3 : 0.1,
    attempts: (prev?.attempts ?? 0) + 1,
    dueOn: addDays(day, rating === 'got' ? INTERVALS[step] : 1),
  };
}

// ---------- Where each bit stands ----------

export type Level = 'new' | 'shaky' | 'learning' | 'solid';
export interface BitState { bit: Bit; level: Level; due: Day | null; firstOn: Day | null; lastOn: Day | null }

/** A bit is only as good as its weakest line. */
export function bitState(bit: Bit, scores: Map<string, LineScore>): BitState {
  const rated = bit.myLineIds.map((id) => scores.get(id)).filter((s): s is LineScore => !!s?.rating);
  if (!rated.length || rated.length * 2 < bit.myLineIds.length) return { bit, level: 'new', due: null, firstOn: null, lastOn: null };
  const weak = rated.some((s) => s.rating !== 'got');
  const step = Math.min(...rated.map((s) => s.step ?? 0));
  const days = (f: (s: LineScore) => Day | undefined) => rated.map(f).filter((d): d is Day => !!d).sort();
  return {
    bit,
    level: weak ? 'shaky' : step >= 2 ? 'solid' : 'learning',
    due: days((s) => (s.nextReviewAt ? toDay(s.nextReviewAt) : undefined))[0] ?? null,
    firstOn: days((s) => s.firstOn)[0] ?? null,
    lastOn: days((s) => s.lastOn).pop() ?? null,
  };
}

// ---------- The plan ----------

export type Reason = 'new' | 'new-rehearsal' | 'shaky' | 'review' | 'rehearsal';
export interface PlanItem { bit: Bit; reason: Reason; isNew: boolean; rehearsal?: Rehearsal }
export interface Plan {
  todo: PlanItem[];
  /** Bits already rated today. */
  done: BitState[];
  /** Something to offer when today's bits are finished. */
  extra: PlanItem | null;
  newLeft: number;
  /** New bits a day needed to hit the off-book date; null without a date ahead. */
  pace: number | null;
  /** The pace is more than a day will ask for. */
  tooMuch: boolean;
  /** Day by which everything should have been learned once, leaving time to settle it. */
  learnBy: Day | null;
}
export interface PlanInput { states: BitState[]; today: Day; offBookDate?: Day; rehearsals?: Rehearsal[] }

export function makePlan({ states, today, offBookDate, rehearsals = [] }: PlanInput): Plan {
  const fresh = states.filter((s) => s.level === 'new');
  const done = states.filter((s) => s.lastOn === today);
  const newDone = done.filter((s) => s.firstOn === today).length;
  const open = states.filter((s) => s.level !== 'new' && s.lastOn !== today);

  const ahead = rehearsals.filter((r) => r.date >= today && r.sceneIds.length).sort((a, b) => a.date.localeCompare(b.date));
  const nextFor = (sceneId: string) => ahead.find((r) => r.sceneIds.includes(sceneId));

  // Learn everything once a little before the off-book date, so there's time to go over it.
  const toGo = offBookDate ? daysBetween(today, offBookDate) : null;
  const hasDate = toGo !== null && toGo >= 0;
  const settle = hasDate ? Math.min(7, Math.floor(toGo * 0.2)) : 0;
  const learnBy = hasDate ? addDays(offBookDate!, -settle) : null;

  // New bits, most urgent first. What was started today counts, so finishing one doesn't add another.
  const pace = hasDate ? Math.ceil((fresh.length + newDone) / Math.max(1, toGo - settle)) : null;
  const byRehearsal = fresh.filter((s) => nextFor(s.bit.scene.id));
  let rehearsalPace = 0;
  for (const day of new Set(ahead.map((r) => r.date))) {
    const due = byRehearsal.filter((s) => nextFor(s.bit.scene.id)!.date <= day).length;
    const startedToday = done.filter((s) => s.firstOn === today && (nextFor(s.bit.scene.id)?.date ?? '9') <= day).length;
    rehearsalPace = Math.max(rehearsalPace, Math.ceil((due + startedToday) / Math.max(1, daysBetween(today, day))));
  }
  const quota = Math.max(Math.min(pace ?? 1, MAX_NEW), Math.min(rehearsalPace, MAX_NEW_FOR_REHEARSAL));
  const order = new Map(states.map((s, i) => [s, i]));
  const freshOrder = [...fresh].sort((a, b) =>
    (nextFor(a.bit.scene.id)?.date ?? '9').localeCompare(nextFor(b.bit.scene.id)?.date ?? '9') || order.get(a)! - order.get(b)!);
  const asNew = (s: BitState): PlanItem => {
    const r = nextFor(s.bit.scene.id);
    return { bit: s.bit, isNew: true, reason: r ? 'new-rehearsal' : 'new', rehearsal: r };
  };
  const newItems = freshOrder.slice(0, Math.max(0, quota - newDone)).map(asNew);

  // Refreshers: scenes about to be rehearsed, then shaky ones, then the longest overdue.
  const soon = (s: BitState) => {
    const r = nextFor(s.bit.scene.id);
    return r && daysBetween(today, r.date) <= 1 ? r : undefined;
  };
  const isDue = (s: BitState) => !s.due || s.due <= today;
  const reviews = open.filter((s) => isDue(s) || soon(s)).sort((a, b) =>
    Number(!!soon(b)) - Number(!!soon(a))
    || Number(b.level === 'shaky') - Number(a.level === 'shaky')
    || (a.due ?? '').localeCompare(b.due ?? '')
    || order.get(a)! - order.get(b)!);
  const cap = reviews.some(soon) ? REVIEWS_BEFORE_REHEARSAL : REVIEWS_PER_DAY;
  const asReview = (s: BitState): PlanItem => {
    const r = soon(s);
    return { bit: s.bit, isNew: false, reason: r ? 'rehearsal' : s.level === 'shaky' ? 'shaky' : 'review', rehearsal: r };
  };
  const reviewItems = reviews.slice(0, Math.max(0, cap - (done.length - newDone))).map(asReview);

  const todo = [...reviewItems, ...newItems];
  let extra: PlanItem | null = null;
  if (!todo.length) {
    const nextNew = freshOrder[0];
    const nextOld = [...open].sort((a, b) => Number(b.level === 'shaky') - Number(a.level === 'shaky') || (a.due ?? '').localeCompare(b.due ?? ''))[0];
    extra = nextNew ? asNew(nextNew) : nextOld ? asReview(nextOld) : null;
  }
  return { todo, done, extra, newLeft: fresh.length, pace, tooMuch: (pace ?? 0) > MAX_NEW, learnBy };
}

/** What the coming days look like if each day's bits get done and go well. */
export function forecast(input: PlanInput, days: number): { day: Day; items: PlanItem[] }[] {
  let states = input.states;
  // One score stands in for each bit; the real ones are per line but move together.
  const sim = new Map<string, LineScore>();
  const out: { day: Day; items: PlanItem[] }[] = [];
  for (let n = 0; n <= days; n++) {
    const day = addDays(input.today, n);
    const { todo } = makePlan({ ...input, states, today: day });
    if (n > 0) out.push({ day, items: todo });
    const doneIds = new Set(todo.map((t) => t.bit.id));
    states = states.map((s) => {
      if (!doneIds.has(s.bit.id)) return s;
      const step = s.level === 'solid' ? 2 : s.level === 'learning' ? 1 : 0;
      const prev = sim.get(s.bit.id) ?? ({ step, firstOn: s.firstOn ?? undefined, lastOn: s.lastOn ?? undefined } as LineScore);
      const r = rate(prev, 'got', day);
      sim.set(s.bit.id, { ...prev, ...r } as LineScore);
      return { ...s, level: r.step! >= 2 ? 'solid' : 'learning', due: r.dueOn, firstOn: r.firstOn!, lastOn: day };
    });
  }
  return out;
}
