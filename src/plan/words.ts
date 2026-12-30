import { daysBetween, dayLabel, type Day } from '../lib/dates';
import { DEFAULT_MINUTES, forecast } from './schedule';
import type { ShowPlan } from './store';

export function countdownText(date: Day, today: Day): string {
  const n = daysBetween(today, date);
  return n === 0 ? 'book down today' : `${n} day${n === 1 ? '' : 's'} until book down`;
}

/** Where things stand, and whether the date looks reachable, in a sentence or two. */
export function planSummary({ states, input, todo, show }: ShowPlan): string {
  const learned = states.filter((s) => s.level === 'solid').length;
  const base = `${learned} of ${states.length} parts learned.`;
  if (learned === states.length) return `${base} The plan now just keeps them fresh.`;
  const { learnedBy } = forecast(input, todo);
  const mins = show.dailyMinutes ?? DEFAULT_MINUTES;
  if (!learnedBy) return `${base} At ${mins} minutes a day this will take more than six months.`;
  const when = dayLabel(learnedBy, input.today);
  const off = show.offBookDate;
  if (!off || off < input.today) return `${base} If the days go well, you’d know it all by ${when}.`;
  const spare = daysBetween(learnedBy, off);
  if (spare < 0) return `${base} Even if every day goes well, ${mins} minutes a day gets you there around ${when}, after your date. More minutes a day would help.`;
  if (spare < 7) return `${base} It fits, but it’s tight: ${when} if every day goes well.`;
  return `${base} If the days go well you’d know it all by ${when}, which leaves ${spare} days for the ones that don’t.`;
}
