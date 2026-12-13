import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  AudioCache, Character, Line, LineScore, Note, Pronunciation, Prop, Scene, Session, SettingRecord, Show,
} from './schema';

export const DB_NAME = 'script-rehearsal';
export const DB_VERSION = 1;

export interface RehearsalDB extends DBSchema {
  shows: { key: string; value: Show };
  characters: { key: string; value: Character; indexes: { byShow: string } };
  scenes: { key: string; value: Scene; indexes: { byShow: string } };
  lines: { key: string; value: Line; indexes: { byShow: string; byScene: string; byCharacter: string } };
  audio: { key: string; value: AudioCache; indexes: { byShow: string } };
  pronunciations: { key: string; value: Pronunciation; indexes: { byShow: string } };
  notes: { key: string; value: Note; indexes: { byShow: string; byLine: string } };
  props: { key: string; value: Prop; indexes: { byShow: string } };
  lineScores: { key: string; value: LineScore; indexes: { byShow: string; byNextReview: number } };
  sessions: { key: string; value: Session; indexes: { byShow: string } };
  settings: { key: string; value: SettingRecord };
}

export type StoreName =
  | 'shows' | 'characters' | 'scenes' | 'lines' | 'audio' | 'pronunciations'
  | 'notes' | 'props' | 'lineScores' | 'sessions' | 'settings';

/** Stores holding per-show data, in the order a backup restores them. */
export const SHOW_STORES = [
  'shows', 'characters', 'scenes', 'lines', 'pronunciations', 'notes', 'props', 'lineScores', 'sessions', 'audio',
] as const;

let dbPromise: Promise<IDBPDatabase<RehearsalDB>> | null = null;

export function getDB(): Promise<IDBPDatabase<RehearsalDB>> {
  if (!dbPromise) {
    dbPromise = openDB<RehearsalDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion) {
        // Each block runs once, in order, so future versions just add a new `if`.
        if (oldVersion < 1) {
          db.createObjectStore('shows', { keyPath: 'id' });

          const characters = db.createObjectStore('characters', { keyPath: 'id' });
          characters.createIndex('byShow', 'showId');

          const scenes = db.createObjectStore('scenes', { keyPath: 'id' });
          scenes.createIndex('byShow', 'showId');

          const lines = db.createObjectStore('lines', { keyPath: 'id' });
          lines.createIndex('byShow', 'showId');
          lines.createIndex('byScene', 'sceneId');
          lines.createIndex('byCharacter', 'characterIds', { multiEntry: true });

          const audio = db.createObjectStore('audio', { keyPath: 'lineId' });
          audio.createIndex('byShow', 'showId');

          const pron = db.createObjectStore('pronunciations', { keyPath: 'id' });
          pron.createIndex('byShow', 'showId');

          const notes = db.createObjectStore('notes', { keyPath: 'id' });
          notes.createIndex('byShow', 'showId');
          notes.createIndex('byLine', 'lineId');

          const props = db.createObjectStore('props', { keyPath: 'id' });
          props.createIndex('byShow', 'showId');

          const scores = db.createObjectStore('lineScores', { keyPath: 'lineId' });
          scores.createIndex('byShow', 'showId');
          scores.createIndex('byNextReview', 'nextReviewAt');

          const sessions = db.createObjectStore('sessions', { keyPath: 'id' });
          sessions.createIndex('byShow', 'showId');

          db.createObjectStore('settings', { keyPath: 'key' });
        }
      },
      blocked() {
        console.warn('Database upgrade blocked by another open tab.');
      },
    });
  }
  return dbPromise;
}

/** Test helper: close and forget the connection. */
export async function closeDB(): Promise<void> {
  if (dbPromise) (await dbPromise).close();
  dbPromise = null;
}

/** Ask the browser not to evict our data (audio cache is large and costs money to rebuild). */
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}
