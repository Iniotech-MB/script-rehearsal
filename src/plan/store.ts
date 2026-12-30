import { getDB } from '../db/db';
import { getShow, listScenes, listLinesForShow, listShows, updateShow } from '../db/repo';
import type { ID, Line, LineScore, Rating, Rehearsal, Session, Show } from '../db/schema';
import { addDays, dayStart, todayDay, type Day } from '../lib/dates';
import { newId } from '../lib/ids';
import { bitsForScene, type Bit } from './bits';
import { bitState, makePlan, rate, type BitState, type Plan, type PlanInput } from './schedule';

export interface ShowPlan { show: Show; states: BitState[]; plan: Plan; input: PlanInput }

/** All the bits of a show, in script order. */
export async function listBits(show: Show): Promise<Bit[]> {
  const mine = new Set(show.myCharacterIds);
  if (!mine.size) return [];
  const byScene = new Map<ID, Line[]>();
  for (const l of await listLinesForShow(show.id)) {
    const list = byScene.get(l.sceneId);
    if (list) list.push(l); else byScene.set(l.sceneId, [l]);
  }
  return (await listScenes(show.id)).flatMap((s) =>
    bitsForScene(s, (byScene.get(s.id) ?? []).sort((a, b) => a.order - b.order), mine));
}

export async function loadPlan(showId: ID, today: Day = todayDay()): Promise<ShowPlan | null> {
  const show = await getShow(showId);
  if (!show) return null;
  const scores = new Map((await (await getDB()).getAllFromIndex('lineScores', 'byShow', showId)).map((s) => [s.lineId, s]));
  const states = (await listBits(show)).map((b) => bitState(b, scores));
  const input: PlanInput = { states, today, offBookDate: show.offBookDate, rehearsals: show.rehearsals };
  return { show, states, input, plan: makePlan(input) };
}

/** Plans for every show that has a script and a part ticked. */
export async function loadAllPlans(today: Day = todayDay()): Promise<ShowPlan[]> {
  const plans = await Promise.all((await listShows()).map((s) => loadPlan(s.id, today)));
  return plans.filter((p): p is ShowPlan => !!p?.states.length);
}

export async function rateLines(showId: ID, lineIds: ID[], rating: Rating, day: Day = todayDay()): Promise<void> {
  const tx = (await getDB()).transaction('lineScores', 'readwrite');
  for (const lineId of lineIds) {
    const prev = await tx.store.get(lineId);
    const { dueOn, ...patch } = rate(prev, rating, day);
    const next: LineScore = {
      lineId, showId, lastAccuracy: prev?.lastAccuracy ?? null,
      ...patch, nextReviewAt: dayStart(dueOn), updatedAt: Date.now(),
    };
    await tx.store.put(next);
  }
  await tx.done;
}

/**
 * For lines learned before the app was keeping track. Dated yesterday, so they don't use up
 * today's bits and come round for a check over the next days.
 */
export async function markKnown(showId: ID, lineIds: ID[]): Promise<void> {
  const scores = (await getDB());
  const unrated: ID[] = [];
  for (const id of lineIds) if (!(await scores.get('lineScores', id))?.rating) unrated.push(id);
  await rateLines(showId, unrated, 'got', addDays(todayDay(), -1));
}

/** Logs a run of the player, so the app knows what was rehearsed or only listened to. */
export async function saveSession(s: Omit<Session, 'id' | 'results'>): Promise<void> {
  await (await getDB()).put('sessions', { ...s, id: newId('ss'), results: [] });
}

/** When each scene was last played, and whether it was rehearsed or just heard. */
export async function lastPlayed(showId: ID): Promise<Map<ID, { at: number; kind: 'rehearsed' | 'listened' }>> {
  const out = new Map<ID, { at: number; kind: 'rehearsed' | 'listened' }>();
  for (const s of await (await getDB()).getAllFromIndex('sessions', 'byShow', showId)) {
    for (const id of s.sceneIds) {
      if ((out.get(id)?.at ?? 0) < s.startedAt) out.set(id, { at: s.startedAt, kind: s.kind ?? 'rehearsed' });
    }
  }
  return out;
}

// ---------- Dates ----------

export const setOffBookDate = (showId: ID, date: Day | undefined) => updateShow(showId, { offBookDate: date });

export async function saveRehearsal(showId: ID, r: Omit<Rehearsal, 'id'> & { id?: ID }): Promise<Show> {
  const show = await getShow(showId);
  if (!show) throw new Error(`Show ${showId} not found`);
  const rec: Rehearsal = { ...r, id: r.id ?? newId('rh') };
  const rest = (show.rehearsals ?? []).filter((x) => x.id !== rec.id);
  return updateShow(showId, { rehearsals: [...rest, rec].sort((a, b) => a.date.localeCompare(b.date)) });
}

export async function deleteRehearsal(showId: ID, id: ID): Promise<Show> {
  const show = await getShow(showId);
  return updateShow(showId, { rehearsals: (show?.rehearsals ?? []).filter((r) => r.id !== id) });
}
