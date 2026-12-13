import { getDB, SHOW_STORES, DB_VERSION } from './db';
import type { AudioCache } from './schema';

/**
 * JSON backup of everything. Audio is optional (it's large, and can be regenerated for ~$1–2).
 * The API key is never written to a backup file.
 */
export const BACKUP_FORMAT = 'script-rehearsal-backup';
export const BACKUP_FORMAT_VERSION = 1;

type SerialisedAudio = Omit<AudioCache, 'blob'> & { blobBase64: string };

export interface Backup {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  dbVersion: number;
  exportedAt: number;
  data: Record<string, unknown[]>;
  settings: { key: string; value: unknown }[];
}

const SECRET_SETTINGS = new Set(['openaiApiKey', 'anthropicApiKey']);

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function base64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

export async function exportBackup(opts: { includeAudio?: boolean } = {}): Promise<Backup> {
  const db = await getDB();
  const data: Record<string, unknown[]> = {};
  for (const name of SHOW_STORES) {
    if (name === 'audio') {
      if (!opts.includeAudio) continue;
      const clips = await db.getAll('audio');
      data.audio = await Promise.all(
        clips.map(async ({ blob, ...rest }): Promise<SerialisedAudio> => ({ ...rest, blobBase64: await blobToBase64(blob) })),
      );
      continue;
    }
    data[name] = await db.getAll(name);
  }
  const settings = (await db.getAll('settings')).filter((s) => !SECRET_SETTINGS.has(s.key));
  return { format: BACKUP_FORMAT, formatVersion: BACKUP_FORMAT_VERSION, dbVersion: DB_VERSION, exportedAt: Date.now(), data, settings };
}

/**
 * Restores a backup. 'merge' keeps existing records and overwrites any with the same ID
 * when the backup copy is newer; 'replace' wipes show data first.
 */
export async function importBackup(backup: Backup, mode: 'merge' | 'replace' = 'merge'): Promise<{ records: number }> {
  if (backup?.format !== BACKUP_FORMAT) throw new Error('This file is not a Script Rehearsal backup.');
  if (backup.formatVersion > BACKUP_FORMAT_VERSION) throw new Error('This backup was made by a newer version of the app.');

  const db = await getDB();
  const tx = db.transaction([...SHOW_STORES, 'settings' as const], 'readwrite');
  if (mode === 'replace') for (const name of SHOW_STORES) await tx.objectStore(name).clear();

  let records = 0;
  for (const name of SHOW_STORES) {
    const rows = backup.data[name];
    if (!Array.isArray(rows)) continue;
    const store = tx.objectStore(name);
    for (const raw of rows) {
      let row = raw as Record<string, unknown>;
      if (name === 'audio') {
        const { blobBase64, ...rest } = row as unknown as SerialisedAudio;
        row = { ...rest, blob: base64ToBlob(blobBase64, rest.mimeType) };
      }
      if (mode === 'merge' && typeof row.updatedAt === 'number') {
        const key = (name === 'audio' || name === 'lineScores' ? row.lineId : row.id) as string;
        const existing = (await store.get(key)) as { updatedAt?: number } | undefined;
        if (existing?.updatedAt && existing.updatedAt > row.updatedAt) continue;
      }
      await store.put(row as never);
      records++;
    }
  }
  for (const s of backup.settings ?? []) {
    if (!SECRET_SETTINGS.has(s.key)) await tx.objectStore('settings').put(s);
  }
  await tx.done;
  return { records };
}

export function backupFileName(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `rehearsal-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.backup.json`;
}
