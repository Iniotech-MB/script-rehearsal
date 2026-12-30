/**
 * Permanent IDs: a time-sortable, collision-resistant string (ULID-style, Crockford base32).
 * A prefix makes IDs readable in backups, e.g. "ln_01JF...".
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export type IdPrefix = 'sh' | 'ch' | 'sc' | 'ln' | 'pr' | 'nt' | 'pp' | 'ss' | 'rh';

export function newId(prefix: IdPrefix, now: number = Date.now()): string {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let rand = '';
  for (const b of bytes) rand += ALPHABET[b % 32];
  return `${prefix}_${time}${rand}`;
}
