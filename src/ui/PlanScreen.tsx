import { useEffect, useState } from 'preact/hooks';
import { getSetting, listScenes, SETTING_KEYS, updateShow } from '../db/repo';
import type { Rehearsal, Scene, Show } from '../db/schema';
import { addDays, dayLabel, todayDay } from '../lib/dates';
import { isNative } from '../platform';
import { bitName, shortScene } from '../plan/bits';
import { DEFAULT_MINUTES, forecast, itemMinutes } from '../plan/schedule';
import { deleteRehearsal, loadPlan, saveRehearsal, type ShowPlan } from '../plan/store';
import { planSummary } from '../plan/words';
import { setReminder, syncReminders } from '../reminders';

/** Dates and choices that steer the daily plan. Each change is saved, and the plan redrawn, at once. */
export function PlanScreen({ showId }: { showId: string }) {
  const [p, setP] = useState<ShowPlan | null>(null);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const refresh = async () => { setP(await loadPlan(showId)); };
  useEffect(() => { void refresh(); void listScenes(showId).then(setScenes); }, [showId]);

  if (!p) return <p class="muted">Loading…</p>;
  const { show, states } = p;
  const on = !!show.planSetAt;
  const today = todayDay();
  const mine = scenes.filter((s) => states.some((b) => b.bit.scene.id === s.id));

  const save = async (patch: Partial<Show>) => {
    await updateShow(showId, patch);
    await refresh();
    void syncReminders();
  };
  const toggleWorked = (id: string) => {
    const now = show.workedSceneIds ?? [];
    return save({ workedSceneIds: now.includes(id) ? now.filter((x) => x !== id) : [...now, id] });
  };

  return (
    <section>
      <p><a href="#/">← Today</a></p>
      <h1>Daily plan</h1>
      <p class="muted small">{show.title}</p>
      <p class="muted">The app works out each day’s practice from this and from how each part goes.</p>

      <div class="stack">
        <label>
          I want the book down by
          <input type="date" min={today} value={show.offBookDate ?? ''} onChange={(e) => save({ offBookDate: e.currentTarget.value || undefined })} />
        </label>
        <label>
          Time for this each day
          <select value={String(show.dailyMinutes ?? DEFAULT_MINUTES)} onChange={(e) => save({ dailyMinutes: Number(e.currentTarget.value) })}>
            {[5, 10, 15, 20, 30, 45].map((m) => <option value={String(m)}>About {m} minutes</option>)}
          </select>
        </label>
        <label class="check">
          <input type="checkbox" checked={!!show.planSkipsSongs} onChange={(e) => save({ planSkipsSongs: e.currentTarget.checked })} />
          I know the songs, leave them out
        </label>
      </div>

      {mine.length > 0 && (
        <>
          <h2>Scenes I’ve already worked on</h2>
          <p class="muted small">You’ll get a quick check of these first. Parts you know skip ahead; the rest get taught properly.</p>
          <SceneChips scenes={mine} on={show.workedSceneIds ?? []} toggle={toggleWorked} />
        </>
      )}

      {!on ? (
        <p><button class="big" onClick={async () => { await save({ planSetAt: Date.now() }); location.hash = '#/'; }}>Start my plan</button></p>
      ) : (
        <>
          <p class="banner spaced">{planSummary(p)}</p>
          <Reminder />
          <Rehearsals show={show} scenes={scenes} onChange={async () => { await refresh(); void syncReminders(); }} />
          <ComingUp p={p} />
          <h2>Turn it off</h2>
          <button class="secondary" onClick={() => save({ planSetAt: undefined })}>Stop the daily plan</button>
          <p class="muted small">Your progress is kept.</p>
        </>
      )}
    </section>
  );
}

function SceneChips({ scenes, on, toggle }: { scenes: Scene[]; on: string[]; toggle: (id: string) => void }) {
  return (
    <div class="chips">
      {scenes.map((s) => (
        <button type="button" aria-pressed={on.includes(s.id)} class={on.includes(s.id) ? 'chip on' : 'chip'} onClick={() => toggle(s.id)}>{shortScene(s)}</button>
      ))}
    </div>
  );
}

function Reminder() {
  const [time, setTime] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { void getSetting(SETTING_KEYS.reminderTime, '').then(setTime); }, []);
  const change = async (t: string) => {
    if (await setReminder(t)) { setTime(t); setMsg(''); }
    else setMsg('Android is blocking notifications for Rehearse. Allow them in your phone’s settings under Apps, Rehearse, Notifications.');
  };
  return (
    <>
      <h2>Reminder</h2>
      <label class="check"><input type="checkbox" checked={!!time} onChange={(e) => {
        const el = e.currentTarget;
        void change(el.checked ? '19:00' : '').then(async () => { el.checked = !!(await getSetting(SETTING_KEYS.reminderTime, '')); });
      }} /> Remind me each day</label>
      {time && <p><input type="time" aria-label="Reminder time" value={time} onChange={(e) => { if (e.currentTarget.value) void change(e.currentTarget.value); }} /></p>}
      <p class="muted small">Tapping it opens today’s part. It stays quiet once you’ve done the day.{isNative ? '' : ' Only works in the Android app.'}</p>
      {msg && <p class="error">{msg}</p>}
    </>
  );
}

function Rehearsals({ show, scenes, onChange }: { show: Show; scenes: Scene[]; onChange: () => Promise<void> }) {
  const today = todayDay();
  const [date, setDate] = useState('');
  const list = (show.rehearsals ?? []).filter((r) => r.date >= today);
  const put = async (r: Omit<Rehearsal, 'id'> & { id?: string }) => { await saveRehearsal(show.id, r); await onChange(); };

  return (
    <>
      <h2>Rehearsals</h2>
      <p class="muted small">Optional. Add dates when you have them, and pick the scenes so those come first.</p>
      <ul class="list">
        {list.map((r) => (
          <li key={r.id} class="pad">
            <div class="row spread0">
              <strong class="day">{dayLabel(r.date)}</strong>
              <button class="linkbutton small" onClick={async () => { await deleteRehearsal(show.id, r.id); await onChange(); }}>Remove</button>
            </div>
            <SceneChips scenes={scenes} on={r.sceneIds} toggle={(id) => put({
              ...r, sceneIds: r.sceneIds.includes(id) ? r.sceneIds.filter((x) => x !== id) : [...r.sceneIds, id],
            })} />
            <input class="note" type="text" value={r.note} placeholder="What’s happening, e.g. blocking" onChange={(e) => put({ ...r, note: e.currentTarget.value.trim() })} />
          </li>
        ))}
      </ul>
      <div class="row">
        <input type="date" aria-label="Rehearsal date" min={today} value={date} onChange={(e) => setDate(e.currentTarget.value)} />
        <button disabled={!date} onClick={async () => {
          await put({ date, sceneIds: [], note: '' });
          setDate(addDays(date, 7)); // most rehearsals are weekly
        }}>Add date</button>
      </div>
    </>
  );
}

function ComingUp({ p }: { p: ShowPlan }) {
  const { days } = forecast(p.input, p.todo, 7);
  return (
    <>
      <h2>Coming up</h2>
      <p class="muted small">If things go well. It changes with how each part goes and any days you miss.</p>
      <ul class="list">
        {days.map(({ day, items }) => {
          const fresh = items.filter((i) => i.kind === 'new' || i.kind === 'check');
          const again = items.length - fresh.length;
          return (
            <li key={day} class="pad">
              <strong class="day">{dayLabel(day)}</strong>{items.length ? <span class="muted small"> · {itemMinutes(...items)} min</span> : ''}
              <div class="small">
                {fresh.map((i) => <div>{i.kind === 'check' ? 'Check' : 'New'}: {bitName(i.bit)}</div>)}
                {again > 0 && <div class="muted">{again} part{again === 1 ? '' : 's'} again</div>}
                {!items.length && <span class="muted">Nothing due</span>}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
