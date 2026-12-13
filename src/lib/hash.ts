import type { Pronunciation, VoiceSettings } from '../db/schema';

export async function sha256(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Normalise so whitespace-only edits don't force audio regeneration. */
export function normaliseText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function textHash(text: string): Promise<string> {
  return sha256(normaliseText(text));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Apply the show's pronunciation list to a line before it goes to TTS.
 * Whole-word, case-insensitive; keeps a leading capital if the original had one.
 */
export function applyPronunciations(text: string, list: Pronunciation[]): string {
  let out = normaliseText(text);
  // Longest first so "mornin' glory" wins over "mornin'".
  const sorted = [...list].sort((a, b) => b.word.length - a.word.length);
  for (const p of sorted) {
    if (!p.word.trim()) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}'])${escapeRegExp(p.word)}(?![\\p{L}\\p{N}])`, 'giu');
    out = out.replace(re, (match) =>
      match[0] === match[0].toUpperCase() && match[0] !== match[0].toLowerCase()
        ? p.respelling.charAt(0).toUpperCase() + p.respelling.slice(1)
        : p.respelling,
    );
  }
  return out;
}

/** The audio cache key: anything that changes the sound changes this. */
export function audioCacheKey(spokenText: string, voice: VoiceSettings, direction = ''): Promise<string> {
  return sha256(
    JSON.stringify([spokenText, voice.provider, voice.model, voice.voice, voice.instructions.trim(), direction.trim()]),
  );
}
