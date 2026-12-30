import { useEffect, useState } from 'preact/hooks';
import { countdownText, planSummary } from '../plan/words';
import { daysBetween, dayLabel, todayDay } from '../lib/dates';
import { bitName } from '../plan/bits';
import { itemMinutes, pickExtra, type PlanItem } from '../plan/schedule';
import { loadAllPlans, type ShowPlan } from '../plan/store';
import { BitBar } from './BitBar';
import { playLink } from './RateCard';
import { ShowsScreen } from './ShowsScreen';

const WHY: Record<PlanItem['kind'], string> = {
  new: 'New', check: 'Quick check', relearn: 'Not stuck yet', shaky: 'Shaky last time', review: 'Refresher',
};

/** The first screen: what to do today, one tap from starting. */
export function TodayScreen() {
  const [plans, setPlans] = useState<ShowPlan[] | null>(null);
  useEffect(() => {
    const load = () => { if (!document.hidden) void loadAllPlans().then(setPlans); };
    load();
    // The app is often left open overnight, so look again whenever it comes back.
    document.addEventListener('visibilitychange', load);
    return () => document.removeEventListener('visibilitychange', load);
  }, []);

  if (!plans) return <p class="muted">Loading…</p>;
  if (!plans.length) return <ShowsScreen />;
  const active = plans.filter((p) => p.show.planSetAt);
  return (
    <section>
      {active.map((p) => <Today key={p.show.id} p={p} />)}
      {plans.filter((p) => !p.show.planSetAt).map((p) => (
        <div class="hero" key={p.show.id}>
          <div class="muted small">{p.show.title}</div>
          <h1>Get a daily plan</h1>
          <p>Tell the app when you want the book down. Each day it picks what to practise, and brings parts back until they stick.</p>
          <a class="button big" href={`#/plan/${encodeURIComponent(p.show.id)}`}>Set it up</a>
          <p class="small"><a href={`#/show/${encodeURIComponent(p.show.id)}`}>Go to the scenes</a></p>
        </div>
      ))}
    </section>
  );
}

function Today({ p }: { p: ShowPlan }) {
  const { show, todo, done, states, input } = p;
  const today = todayDay();
  const first = todo[0];
  const extra = first ? null : pickExtra(input);
  const nextRehearsal = show.rehearsals?.find((r) => r.date >= today);
  const id = encodeURIComponent(show.id);

  return (
    <>
      <div class="hero">
        <div class="muted small">{show.title}{show.offBookDate && daysBetween(today, show.offBookDate) >= 0 ? ` · ${countdownText(show.offBookDate, today)}` : ''}</div>
        {first ? (
          <>
            <h1>{done.length ? 'Next' : 'Today'}: {bitName(first.bit)}</h1>
            <p class="quote">“{first.bit.opening}”</p>
            <a class="button big" href={playLink(first)}>▶ Play</a>
            <p class="muted small">{WHY[first.kind]}. {todo.length > 1 ? `About ${itemMinutes(...todo)} min for all ${todo.length} parts left today.` : `About ${itemMinutes(first)} min, and that’s today done.`}</p>
          </>
        ) : (
          <>
            <h1>{done.length ? 'That’s today done' : 'Nothing you need to do today'}</h1>
            <p>{done.length ? 'You’ve done what you needed to.' : 'Nothing is due back yet.'}</p>
            {extra && <a class="button secondary" href={playLink(extra)}>Do a bit extra: {bitName(extra.bit)}</a>}
          </>
        )}
      </div>

      {(todo.length > 1 || done.length > 0) && (
        <ul class="list todaylist">
          {done.map((s) => <li key={s.bit.id} class="isdone"><a href={playLink(s)}><span>✓</span> <span>{bitName(s.bit)}</span></a></li>)}
          {todo.map((i) => (
            <li key={i.bit.id}>
              <a href={playLink(i)}>
                <span>○</span>
                <span>{bitName(i.bit)}<span class="muted small block">{WHY[i.kind]} · {itemMinutes(i)} min{i.rehearsal ? ` · rehearsal ${dayLabel(i.rehearsal.date)}` : ''}</span></span>
              </a>
            </li>
          ))}
        </ul>
      )}

      {nextRehearsal && <p>Next rehearsal: <strong>{dayLabel(nextRehearsal.date)}</strong>{nextRehearsal.note ? `, ${nextRehearsal.note}` : ''}</p>}
      <BitBar states={states} />
      <p class="muted small">{planSummary(p)}</p>
      <div class="row">
        <a href={`#/plan/${id}`}>Plan and dates</a>
        <a href={`#/show/${id}`}>All scenes</a>
      </div>
    </>
  );
}
