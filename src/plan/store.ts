import { getDB } from '../db/db';
import { getSetting, getShow, listLinesForShow, listScenes, listShows, setSetting, updateShow } from '../db/repo';
import type { ID, Line, LineScore, Rating, Rehearsal, Session, Show } from '../db/schema';
import { dayStart, todayDay, type Day } from '../lib/dates';
import { newId } from '../lib/ids';
import { bitsForScene, type Bit } from './bits';
import { bitState, makePlan, rate, type BitState, type Kind, type PlanInput, type PlanItem } from './schedule';

export interface ShowPlan {
  show: Show;
  states: BitState[];
  input: PlanInput;
  /** Today's bits still to do. */
  todo: PlanItem[];
  /** Rated today, planned or not. */
  done: BitState[];
}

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
    bitsForScene(s, (byScene.get(s.id) ?? []).sort((a, b) => a.order - b.order), mine, !show.planSkipsSongs));
}

/** The day's list as first drawn up, so finishing or failing a bit doesn't shuffle the rest. */
interface SavedDay { day: Day; basis: string; items: { id: ID; kind: Kind }[] }
const savedKey = (showId: ID) => `todayPlan:${showId}`;

export async function loadPlan(showId: ID, today: Day = todayDay()): Promise<ShowPlan | null> {
  const show = await getShow(showId);
  if (!show) return null;
  const scores = new Map((await (await getDB()).getAllFromIndex('lineScores', 'byShow', showId)).map((s) => [s.lineId, s]));
  const states = (await listBits(show)).map((b) => bitState(b, scores));
  const { offBookDate, rehearsals, dailyMinutes, workedSceneIds } = show;
  const input: PlanInput = { states, today, offBookDate, rehearsals, dailyMinutes, workedSceneIds };
  const done = states.filter((s) => s.lastOn === today);
  if (!show.planSetAt) return { show, states, input, todo: [], done };

  // Draw up a new list when the day, the settings or the script change; otherwise keep to it.
  const basis = JSON.stringify([offBookDate, rehearsals, dailyMinutes, workedSceneIds, states.map((s) => s.bit.id)]);
  let saved = await getSetting<SavedDay | null>(savedKey(showId), null);
  if (saved?.day !== today || saved.basis !== basis) {
    saved = { day: today, basis, items: makePlan(input).map((i) => ({ id: i.bit.id, kind: i.kind })) };
    await setSetting(savedKey(showId), saved);
  }
  const byId = new Map(states.map((s) => [s.bit.id, s]));
  const todo = saved.items.flatMap(({ id, kind }) => {
    const s = byId.get(id);
    if (!s || s.lastOn === today) return [];
    const rehearsal = rehearsals?.find((r) => r.date >= today && r.sceneIds.includes(s.bit.scene.id));
    return [{ bit: s.bit, kind, ...(rehearsal ? { rehearsal } : {}) }];
  });
  return { show, states, input, todo, done };
}

/** Plans for every show that has a script and a part ticked, whether or not the plan is set up. */
export async function loadAllPlans(today: Day = todayDay()): Promise<ShowPlan[]> {
  const plans = await Promise.all((await listShows()).map((s) => loadPlan(s.id, today)));
  return plans.filter((p): p is ShowPlan => !!p?.states.length);
}

export async function rateLines(showId: ID, lineIds: ID[], rating: Rating, isCheck = false, day: Day = todayDay()): Promise<void> {
  const tx = (await getDB()).transaction('lineScores', 'readwrite');
  for (const lineId of lineIds) {
    const prev = await tx.store.get(lineId);
    const { dueOn, ...patch } = rate(prev, rating, day, isCheck);
    const next: LineScore = {
      lineId, showId, lastAccuracy: prev?.lastAccuracy ?? null,
      ...patch, nextReviewAt: dayStart(dueOn), updatedAt: Date.now(),
    };
    await tx.store.put(next);
  }
  await tx.done;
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

// ---------- Rehearsals ----------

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
