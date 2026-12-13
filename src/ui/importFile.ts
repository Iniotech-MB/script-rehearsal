import { importScriptAsNewShow, validateImport } from '../import/importScript';
import type { Show } from '../db/schema';

/** Reads a picked file and imports it, as a new show or into an existing empty one. */
export async function importPickedFile(e: Event, into?: Show): Promise<Show | null> {
  const input = e.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return null;
  let data: unknown;
  try { data = JSON.parse(await file.text()); } catch { throw new Error(`"${file.name}" isn't a script file. Pick oklahoma.script.json.`); }
  return importScriptAsNewShow(validateImport(data), into);
}
