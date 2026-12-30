import { useState } from 'preact/hooks';
import type { Rating } from '../db/schema';
import { todayDay, dayLabel } from '../lib/dates';
import { bitName, type Bit } from '../plan/bits';
import type { BitState, Kind, PlanItem } from '../plan/schedule';
import { loadPlan, rateLines } from '../plan/store';

export const playLink = (i: { bit: Bit }) => `#/play/${encodeURIComponent(i.bit.scene.id)}/${encodeURIComponent(i.bit.id)}`;

/** "How did that go?" after a run, then what to do next. */
export function RateCard({ showId, bit, lineIds, isCheck, onRated, onAgain, onClose }: {
  showId: string; bit: Bit | null; lineIds: string[]; isCheck: boolean;
  onRated: () => void; onAgain: (kind: Kind) => void; onClose: () => void;
}) {
  const [given, setGiven] = useState<Rating | null>(null);
  const [state, setState] = useState<BitState | null>(null);
  const [next, setNext] = useState<PlanItem | null>(null);

  const give = async (r: Rating) => {
    await rateLines(showId, lineIds, r, isCheck);
    const p = await loadPlan(showId);
    setState(p?.states.find((s) => s.bit.id === bit?.id) ?? null);
    setNext(p?.todo[0] ?? null);
    setGiven(r);
    onRated();
  };

  if (!given) {
    return (
      <div class="ratecard" role="group" aria-label="How did that go?">
        <h2>How did that go?</h2>
        {!bit && <p class="muted small">Counts for the {lineIds.length} of your lines you just ran.</p>}
        <div class="rates">
          <button class="rate-got" onClick={() => give('got')}>Got it</button>
          <button class="rate-shaky" onClick={() => give('shaky')}>Shaky</button>
          <button class="rate-no" onClick={() => give('not-yet')}>Not yet</button>
        </div>
        <button class="linkbutton small" onClick={onClose}>Don’t rate this one</button>
      </div>
    );
  }

  const back = state?.due ? dayLabel(state.due, todayDay()) : null;
  return (
    <div class="ratecard" role="status">
      <h2>{given === 'got' ? (state?.level === 'solid' ? 'Learned' : 'Good') : given === 'shaky' ? 'Nearly there' : 'That’s fine, it takes a few goes'}</h2>
      {back && <p class="muted">You’ll see this part again {back === 'tomorrow' ? back : `on ${back}`}.</p>}
      <div class="row">
        {bit && given !== 'got' && <button onClick={() => onAgain(given === 'shaky' ? 'shaky' : 'relearn')}>↺ Go again now</button>}
        {next ? (
          <a class={bit && given !== 'got' ? 'button secondary' : 'button'} href={playLink(next)}>▶ Next: {bitName(next.bit)}</a>
        ) : bit ? <a class={given !== 'got' ? 'button secondary' : 'button'} href="#/">Done for today</a> : null}
        {!bit && <button class="secondary" onClick={onClose}>Close</button>}
      </div>
    </div>
  );
}
