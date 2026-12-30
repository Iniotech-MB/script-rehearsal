import { beforeEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { closeDB } from '../src/db/db';
import { addCharacter, addScene, appendLines, createShow, insertLineAfter, setMyCharacters, updateShow } from '../src/db/repo';
import { exportBackup, importBackup } from '../src/db/backup';
import type { Line, LineScore, Rating, Scene } from '../src/db/schema';
import { addDays, dayStart, daysBetween, toDay } from '../src/lib/dates';
import { bitsForScene, type Bit } from '../src/plan/bits';
import { bitState, forecast, kindFor, makePlan, pickExtra, rate, type BitState, type PlanInput } from '../src/plan/schedule';
import { deleteRehearsal, lastPlayed, loadPlan, rateLines, saveRehearsal, saveSession } from '../src/plan/store';

const TODAY = '2027-01-04';
const scene = (id: string) => ({ id, title: `Scene ${id}: Somewhere` }) as Scene;
const line = (i: number, who: string[], text = 'some words to say here', type: Line['type'] = 'dialogue') =>
  ({ id: `l${i}`, characterIds: who, text, type, order: i }) as Line;
const ME = new Set(['me']);

/** n bits of roughly 2 minutes a run in one scene. */
const makeBits = (n: number, sceneId = 'A'): Bit[] => Array.from({ length: n }, (_, i) => ({
  id: `${sceneId}${i}`, scene: scene(sceneId), number: i + 1, of: n, myLineIds: [`${sceneId}${i}`], from: 0, to: 1,
  myWords: 100, otherWords: 80, opening: '',
}));
const fresh = (bits: Bit[]) => bits.map((b) => bitState(b, new Map()));
const known = (b: Bit, o: Partial<BitState>): BitState =>
  ({ bit: b, level: 'learning', step: 1, due: TODAY, firstOn: '2027-01-01', lastOn: '2027-01-03', ...o });
const asScore = (p: ReturnType<typeof rate>): LineScore => ({ ...p, nextReviewAt: dayStart(p.dueOn) }) as unknown as LineScore;

describe('dates', () => {
  it('counts calendar days across clock changes', () => {
    expect(daysBetween('2027-03-27', '2027-03-29')).toBe(2);
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(toDay(dayStart('2027-03-28'))).toBe('2027-03-28');
  });
});

describe('bits', () => {
  it('splits a scene by my lines, starting each with its cue', () => {
    const lines = Array.from({ length: 40 }, (_, i) => line(i, [i % 2 ? 'me' : 'you']));
    const bits = bitsForScene(scene('A'), lines, ME);
    expect(bits.flatMap((b) => b.myLineIds)).toEqual(lines.filter((_, i) => i % 2).map((l) => l.id));
    expect(bits.map((b) => b.myLineIds.length)).toEqual([8, 8, 4]);
    expect(bits[1].from).toBeLessThan(17);
    expect(bits[2].to).toBe(39);
  });

  it('does not run through a long stretch without me', () => {
    const lines = [line(0, ['me']), ...Array.from({ length: 30 }, (_, i) => line(i + 1, ['you'])), line(31, ['me'])];
    const bits = bitsForScene(scene('A'), lines, ME);
    expect(bits).toHaveLength(2);
    expect(bits[1].from).toBe(29);
  });

  it('can leave songs out', () => {
    const lines = [line(0, ['you']), line(1, ['me']), line(2, ['me'], 'la la la', 'song'), line(3, ['me'])];
    expect(bitsForScene(scene('A'), lines, ME, false)[0].myLineIds).toEqual(['l1', 'l3']);
    expect(bitsForScene(scene('A'), lines, ME, true)[0].myLineIds).toEqual(['l1', 'l2', 'l3']);
  });
});

describe('rating', () => {
  const run = (days: [string, Rating][], check = false) =>
    days.reduce<LineScore | undefined>((prev, [d, r]) => asScore(rate(prev, r, d, check)), undefined)!;
  const level = (s: LineScore) => bitState(makeBits(1)[0], new Map([['A0', s]])).level;

  it('needs three separate good days to count as learned', () => {
    expect(level(run([['2027-01-04', 'got'], ['2027-01-04', 'got'], ['2027-01-04', 'got']]))).toBe('learning');
    expect(level(run([['2027-01-04', 'got'], ['2027-01-05', 'got']]))).toBe('learning');
    expect(level(run([['2027-01-04', 'got'], ['2027-01-05', 'got'], ['2027-01-08', 'got']]))).toBe('solid');
  });

  it('brings back anything shaky or not known tomorrow, even after a good second go', () => {
    for (const r of ['shaky', 'not-yet'] as const) {
      expect(rate(run([['2027-01-01', 'got'], ['2027-01-02', 'got']]), r, TODAY).dueOn).toBe('2027-01-05');
      expect(rate(run([[TODAY, r]]), 'got', TODAY)).toMatchObject({ step: 1, dueOn: '2027-01-05' });
    }
  });

  it('starts a scene I already know further along when I pass its check', () => {
    expect(rate(undefined, 'got', TODAY, true)).toMatchObject({ step: 2, dueOn: '2027-01-07' });
    expect(rate(undefined, 'not-yet', TODAY, true).step).toBe(0);
  });

  it('judges a bit by its weakest line, and as new when most lines are unrated', () => {
    const bit = { ...makeBits(1)[0], myLineIds: ['a', 'b', 'c'] };
    const got = run([['2027-01-01', 'got']]), no = run([['2027-01-01', 'not-yet']]);
    expect(bitState(bit, new Map([['a', got], ['b', no]])).level).toBe('not-yet');
    expect(bitState(bit, new Map([['a', got]])).level).toBe('new');
  });
});

describe('daily plan', () => {
  const base = (o: Partial<PlanInput>): PlanInput => ({ states: fresh(makeBits(30)), today: TODAY, ...o });

  it('works with no dates at all', () => {
    const plan = makePlan(base({}));
    expect(plan.length).toBeGreaterThan(0);
    expect(plan.every((i) => i.kind === 'new')).toBe(true);
  });

  it('teaches faster when the date is closer, up to a limit', () => {
    const at = (offBookDate: string) => makePlan(base({ offBookDate, dailyMinutes: 5 })).length;
    expect(at('2027-03-01')).toBe(1);
    expect(at('2027-01-18')).toBe(3);
    expect(at('2027-01-06')).toBe(5);
    expect(at('2026-12-01')).toBe(1);
  });

  it('keeps bringing parts back alongside the new one, weakest first', () => {
    const bits = makeBits(30);
    const states = fresh(bits);
    states[0] = known(bits[0], { due: '2027-01-02' });
    states[1] = known(bits[1], { level: 'shaky', step: 0 });
    states[2] = known(bits[2], { level: 'solid', step: 3, due: '2027-01-09' });
    const plan = makePlan({ states, today: TODAY, offBookDate: '2027-03-01' });
    expect(plan.slice(0, 3).map((i) => [i.bit.id, i.kind])).toEqual([['A1', 'shaky'], ['A0', 'review'], ['A3', 'new']]);
    expect(plan.some((i) => i.bit.id === 'A2')).toBe(false);
  });

  it('stays near the time asked for when a lot is due', () => {
    const bits = makeBits(30);
    const states = bits.map((b) => known(b, {}));
    expect(makePlan({ states, today: TODAY, dailyMinutes: 10 }).length).toBeLessThanOrEqual(5);
  });

  it('checks scenes I have worked on first', () => {
    const states = fresh([...makeBits(3, 'A'), ...makeBits(3, 'B')]);
    const plan = makePlan({ states, today: TODAY, workedSceneIds: ['B'] });
    expect(plan.slice(0, 3).map((i) => [i.bit.id, i.kind])).toEqual([['B0', 'check'], ['B1', 'check'], ['B2', 'check']]);
  });

  it('puts the next rehearsal’s scenes first, and refreshes them the day before', () => {
    const a = makeBits(5, 'A'), b = makeBits(2, 'B');
    const rehearsals = [{ id: 'r', date: '2027-01-05', sceneIds: ['B'], note: '' }];
    expect(makePlan({ states: fresh([...a, ...b]), today: TODAY, rehearsals })[0].bit.id).toBe('B0');
    const states = [...fresh(a), ...b.map((x) => known(x, { level: 'solid', step: 3, due: '2027-01-12' }))];
    expect(makePlan({ states, today: TODAY, rehearsals }).slice(0, 2).map((i) => i.bit.id)).toEqual(['B0', 'B1']);
    // Dates without scenes yet change nothing.
    const noScenes = [{ ...rehearsals[0], sceneIds: [] }];
    expect(makePlan({ states, today: TODAY, rehearsals: noScenes })).toEqual(makePlan({ states, today: TODAY }));
  });

  it('forecasts the finish, and spreads what is left after missed days', () => {
    const input = base({ offBookDate: '2027-02-28' });
    const f = forecast(input, makePlan(input));
    expect(f.learnedBy! < '2027-02-28').toBe(true);
    const later = { ...input, today: '2027-02-10' };
    expect(makePlan(later).filter((i) => i.kind === 'new').length).toBeGreaterThan(makePlan(input).filter((i) => i.kind === 'new').length);
  });

  it('offers the weakest bit as an extra', () => {
    const bits = makeBits(3);
    const states = [known(bits[0], { due: '2027-01-09' }), known(bits[1], { level: 'shaky', due: '2027-01-05' }), fresh(bits)[2]];
    expect(pickExtra({ states, today: TODAY })!.bit.id).toBe('A1');
    expect(kindFor(states[1])).toBe('shaky');
  });
});

describe('plan storage', () => {
  beforeEach(async () => { await closeDB(); globalThis.indexedDB = new IDBFactory(); });

  async function seed() {
    const show = await createShow('Any Show');
    const me = await addCharacter(show.id, 'Me');
    const you = await addCharacter(show.id, 'You');
    const sc = await addScene(show.id, { act: 1, number: 1 });
    const lines = await appendLines(sc.id, Array.from({ length: 60 }, (_, i) =>
      ({ characterIds: [i % 2 ? me.id : you.id], text: `Line number ${i} with quite a few more words to say than that`, type: 'dialogue' as const })));
    await setMyCharacters(show.id, [me.id]);
    await updateShow(show.id, { planSetAt: 1 });
    return { show, me, sc, lines };
  }

  it('has nothing planned until the plan is set up', async () => {
    const { show } = await seed();
    await updateShow(show.id, { planSetAt: undefined });
    const p = (await loadPlan(show.id, TODAY))!;
    expect(p.states.length).toBeGreaterThan(0);
    expect(p.todo).toEqual([]);
  });

  it('keeps today’s list steady as bits are rated, then finishes', async () => {
    const { show } = await seed();
    let p = (await loadPlan(show.id, TODAY))!;
    const ids = p.todo.map((t) => t.bit.id);
    for (let n = 0; n < ids.length; n++) {
      expect(p.todo.map((t) => t.bit.id)).toEqual(ids.slice(n));
      await rateLines(show.id, p.todo[0].bit.myLineIds, n % 2 ? 'got' : 'not-yet', false, TODAY);
      p = (await loadPlan(show.id, TODAY))!;
    }
    expect(p.todo).toEqual([]);
    expect(p.done).toHaveLength(ids.length);
    const tomorrow = (await loadPlan(show.id, addDays(TODAY, 1)))!;
    expect(tomorrow.todo[0]).toMatchObject({ bit: { id: ids[0] }, kind: 'relearn' });
  });

  it('keeps progress when a line is added to the script', async () => {
    const { show, me, sc, lines } = await seed();
    const p = (await loadPlan(show.id, TODAY))!;
    await rateLines(show.id, p.states[0].bit.myLineIds, 'got', false, TODAY);
    await insertLineAfter(lines[1].id, sc.id, { characterIds: [me.id], text: 'New line', type: 'dialogue' });
    expect((await loadPlan(show.id, TODAY))!.states[0].level).toBe('learning');
  });

  it('adds, edits and removes rehearsals in date order', async () => {
    const { show, sc } = await seed();
    await saveRehearsal(show.id, { date: '2027-02-01', sceneIds: [], note: '' });
    const s = await saveRehearsal(show.id, { date: '2027-01-10', sceneIds: [sc.id], note: 'Blocking' });
    expect(s.rehearsals!.map((r) => r.date)).toEqual(['2027-01-10', '2027-02-01']);
    await saveRehearsal(show.id, { ...s.rehearsals![0], note: 'Run' });
    expect((await deleteRehearsal(show.id, s.rehearsals![1].id)).rehearsals).toMatchObject([{ note: 'Run' }]);
  });

  it('logs sessions and carries progress through a backup', async () => {
    const { show, sc, lines } = await seed();
    await saveSession({ showId: show.id, startedAt: 5, endedAt: 9, sceneIds: [sc.id], kind: 'listened', lineIds: [lines[1].id] });
    const p = (await loadPlan(show.id, TODAY))!;
    await rateLines(show.id, p.states[0].bit.myLineIds, 'got', false, TODAY);
    const backup = JSON.parse(JSON.stringify(await exportBackup()));
    await closeDB();
    globalThis.indexedDB = new IDBFactory();
    await importBackup(backup);
    expect((await lastPlayed(show.id)).get(sc.id)).toEqual({ at: 5, kind: 'listened' });
    expect((await loadPlan(show.id, TODAY))!.states[0].level).toBe('learning');
  });
});
