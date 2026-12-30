import { getSetting, setSetting, SETTING_KEYS } from './db/repo';
import { addDays, dayStart, todayDay } from './lib/dates';
import { isNative } from './platform';
import { bitName } from './plan/bits';
import { itemMinutes } from './plan/schedule';
import { loadAllPlans } from './plan/store';

/**
 * One optional phone reminder a day. They are booked a couple of weeks ahead and rebooked
 * whenever the app is used, so a day that's already done stays quiet, and if the app isn't
 * opened for a fortnight the reminders stop by themselves.
 */
const DAYS = 14;
const FIRST_ID = 1000;

const plugin = async () => (await import('@capacitor/local-notifications')).LocalNotifications;

/** Turns the reminder on (HH:MM) or off (''). Returns false if Android said no. */
export async function setReminder(time: string): Promise<boolean> {
  if (time && isNative) {
    const { display } = await (await plugin()).requestPermissions();
    if (display !== 'granted') return false;
  }
  await setSetting(SETTING_KEYS.reminderTime, time);
  await syncReminders();
  return true;
}

let queue: Promise<void> = Promise.resolve();
/** Rebooks the reminders from the current plan. Calls run one after another. */
export function syncReminders(): Promise<void> {
  queue = queue.then(sync).catch((e) => console.warn('Reminders not updated', e));
  return queue;
}

async function sync(): Promise<void> {
  if (!isNative) return;
  const LocalNotifications = await plugin();
  await LocalNotifications.cancel({ notifications: Array.from({ length: DAYS }, (_, i) => ({ id: FIRST_ID + i })) });
  const time = await getSetting(SETTING_KEYS.reminderTime, '');
  if (!time) return;
  const plans = (await loadAllPlans()).filter((p) => p.show.planSetAt);
  if (!plans.length) return;
  const [h, m] = time.split(':').map(Number);
  const today = todayDay();
  const todo = plans.flatMap((p) => p.todo);
  const notifications = [];
  for (let i = 0; i < DAYS; i++) {
    if (i === 0 && !todo.length) continue; // today is done
    const at = new Date(dayStart(addDays(today, i)));
    at.setHours(h, m);
    if (at.getTime() <= Date.now()) continue;
    const first = todo[0];
    notifications.push({
      id: FIRST_ID + i,
      title: 'Your lines for today',
      body: i === 0 && first
        ? `Starts with ${bitName(first.bit)}. About ${itemMinutes(...todo)} min.`
        : 'Today’s part is ready. Just press play.',
      schedule: { at, allowWhileIdle: true },
      // Exact alarms need a special Android permission; a few minutes either way is fine.
      isExactNotification: false,
    });
  }
  if (notifications.length) await LocalNotifications.schedule({ notifications });
}

/** Keeps reminders fresh, and opens Today when one is tapped. */
export async function startReminders(): Promise<void> {
  if (!isNative) return;
  await (await plugin()).addListener('localNotificationActionPerformed', () => { location.hash = '#/'; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void syncReminders(); });
  await syncReminders();
}
