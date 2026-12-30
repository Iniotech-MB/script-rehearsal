import type { BitState } from '../plan/schedule';

const LABEL = { new: 'not started', 'not-yet': 'not yet', shaky: 'shaky', learning: 'getting there', solid: 'learned' } as const;

/** One block per part of a scene, coloured by how well it's known. */
export function BitBar({ states }: { states: BitState[] }) {
  if (!states.length) return null;
  const learned = states.filter((s) => s.level === 'solid').length;
  return (
    <div class="bitbar" role="img" aria-label={`${learned} of ${states.length} parts learned`}>
      {states.map((s) => <span class={`lv-${s.level}`} title={LABEL[s.level]} />)}
    </div>
  );
}

export function BitLegend() {
  return (
    <p class="legend muted small">
      {(['new', 'not-yet', 'shaky', 'learning', 'solid'] as const).map((l) => <span><i class={`lv-${l}`} /> {LABEL[l]}</span>)}
    </p>
  );
}
