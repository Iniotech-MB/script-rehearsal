import { getDB } from '../db/db';
import { getSetting, listCharacters, listPronunciations, SETTING_KEYS, updateCharacter } from '../db/repo';
import { applyPronunciations, audioCacheKey } from '../lib/hash';
import type { AudioCache, Character, Line, Pronunciation, Show, VoiceSettings, MyLinesMode } from '../db/schema';
import { OPENAI_TTS_MODEL, OPENAI_VOICES, providerFor, VOICE_GENDER } from './openai';

export const DEFAULT_SHOW_STYLE =
  'Natural, warm stage delivery in an early-1900s Oklahoma Territory rural American accent. Relaxed and conversational, never robotic.';

const GROUP_NAMES = /^(all|men|girls|boys|crowd|friends|chorus|ensemble|company|right group|left group)$/i;

const FEMALE_VOICES = ['coral', 'marin', 'sage', 'shimmer', 'nova'];
const MALE_VOICES = ['cedar', 'ash', 'ballad', 'onyx', 'echo', 'verse', 'fable'];

/**
 * Guesses whether a character is a man or a woman from the stage directions that name them
 * ("AUNT ELLER ... her face"). Only used to pick a starting voice; the user can change it.
 */
export function guessGender(c: Character, lines: Line[]): 'f' | 'm' | null {
  const tags = [c.name, ...c.aliases].map((n) => n.toUpperCase());
  let f = 0, m = 0;
  const count = (t: string) => {
    f += (t.match(/\b(she|her|hers|herself)\b/gi) ?? []).length;
    m += (t.match(/\b(he|him|his|himself)\b/gi) ?? []).length;
  };
  for (const l of lines) {
    if (l.type !== 'stage_direction') continue;
    // Only sentences where the character is the subject ("LAUREY perches on it. She...").
    const sentences = l.text.split(/(?<=[.!?])\s+/);
    sentences.forEach((sentence, i) => {
      const start = sentence.replace(/^[^A-Z]*/, '');
      if (!tags.some((t) => start.startsWith(t) && !/^[A-Z]/.test(start.slice(t.length, t.length + 1)))) return;
      const others = start.slice(0, 60).match(/\b[A-Z]{3,}\b/g) ?? [];
      // Skip sentences naming another character before the pronoun appears.
      count(sentence.split(/\b(?:and|while|as)\b/)[0]);
      if (others.length <= tags[0].split(' ').length + 1 && sentences[i + 1] && !/[A-Z]{3,}/.test(sentences[i + 1])) count(sentences[i + 1]);
    });
  }
  if (f + m < 1) return null;
  return f > m ? 'f' : m > f ? 'm' : null;
}

/** Gives every character without a voice a sensible default, spreading the voices out. */
export async function ensureVoices(showId: string, lineCounts: Map<string, number>, lines: Line[] = []): Promise<Character[]> {
  const chars = await listCharacters(showId);
  const byLines = [...chars].sort((a, b) => (lineCounts.get(b.id) ?? 0) - (lineCounts.get(a.id) ?? 0));
  const used = new Map<string, number>(OPENAI_VOICES.map((v) => [v, 0]));
  for (const c of chars) if (c.voice) used.set(c.voice.voice, (used.get(c.voice.voice) ?? 0) + 1);
  const leastUsed = (pool: string[]) => [...pool].sort((a, b) => (used.get(a) ?? 0) - (used.get(b) ?? 0))[0];
  for (const c of byLines) {
    if (c.voice) continue;
    const group = GROUP_NAMES.test(c.name);
    const g = group ? null : guessGender(c, lines);
    const voice = group ? 'alloy' : leastUsed(g === 'f' ? FEMALE_VOICES : g === 'm' ? MALE_VOICES : OPENAI_VOICES);
    used.set(voice, (used.get(voice) ?? 0) + 1);
    await updateCharacter(c.id, {
      gender: group ? 'group' : g === 'f' ? 'female' : g === 'm' ? 'male' : undefined,
      voice: {
        provider: 'openai', model: OPENAI_TTS_MODEL, voice,
        instructions: group ? 'Several people speaking together, energetic.' : '',
      },
    });
  }
  // Characters cast before genders existed: infer from their voice.
  const out = await listCharacters(showId);
  for (const c of out) {
    if (c.gender || !c.voice) continue;
    const vg = VOICE_GENDER[c.voice.voice];
    const gender = GROUP_NAMES.test(c.name) ? 'group' : vg === 'neutral' ? undefined : vg;
    if (gender) Object.assign(c, await updateCharacter(c.id, { gender }));
  }
  return out;
}

/** Everything still to generate across the whole show. */
export async function showJobs(show: Show): Promise<{ jobs: SpeechJob[]; ready: number }> {
  const { listLinesForShow } = await import('../db/repo');
  return jobsFor(show, await listLinesForShow(show.id));
}

/** Song lyrics are printed in capitals; TTS reads capitals as shouting, so soften them. */
function softenCaps(text: string): string {
  const letters = text.replace(/[^A-Za-z]/g, '');
  if (!letters || letters.replace(/[^A-Z]/g, '').length / letters.length < 0.85) return text;
  return text
    .toLowerCase()
    .replace(/(^|[.!?]\s+)([a-z])/g, (_m, p, c) => p + c.toUpperCase())
    .replace(/\bi\b/g, 'I');
}

export interface SpeechJob {
  line: Line;
  voice: VoiceSettings;
  text: string;
  extra: string;
  cacheKey: string;
}

export const MY_LINES_OPTIONS: { id: MyLinesMode; label: string }[] = [
  { id: 'pause-play', label: 'Pause, then play my line' },
  { id: 'pause', label: 'Pause only' },
  { id: 'play', label: 'Play my line, no pause' },
];
export const myLinesMode = (show: Show): MyLinesMode => show.myLines ?? 'pause-play';
/** Whether my own lines get a voice in this show. */
export const voicesMine = (show: Show) => myLinesMode(show) !== 'pause';

/**
 * The character whose voice reads this line, or null for a direction, an unassigned line, or
 * one of my lines when my lines aren't voiced.
 */
export function voiceCharacter(line: Line, chars: Map<string, Character>, includeMe = false): Character | null {
  if (line.type === 'stage_direction' || !line.characterIds.length) return null;
  const speakers = line.characterIds.map((id) => chars.get(id)).filter(Boolean) as Character[];
  if (speakers.some((c) => c.isMe)) return includeMe ? (speakers.find((c) => c.isMe) ?? null) : null;
  return speakers[0] ?? null;
}

export async function buildJob(line: Line, ch: Character, show: Show, prons: Pronunciation[]): Promise<SpeechJob | null> {
  if (!ch.voice) return null;
  const text = applyPronunciations(softenCaps(line.text.replace(/\s*\/\s*/g, ', ')), prons);
  const extra = [
    show.voiceStyle ?? DEFAULT_SHOW_STYLE,
    line.type === 'song' ? 'These are song lyrics: speak them lightly and rhythmically, almost half-sung.' : '',
    line.direction ? `Stage direction for this line: ${line.direction}` : '',
  ].filter(Boolean).join(' ');
  return { line, voice: ch.voice, text, extra, cacheKey: await audioCacheKey(text, ch.voice, extra) };
}

/** Jobs for lines whose audio is missing or out of date (text, voice or pronunciation changed). */
export async function jobsFor(show: Show, lines: Line[]): Promise<{ jobs: SpeechJob[]; ready: number }> {
  const db = await getDB();
  const chars = new Map((await listCharacters(show.id)).map((c) => [c.id, c]));
  const prons = await listPronunciations(show.id);
  const jobs: SpeechJob[] = [];
  let ready = 0;
  for (const line of lines) {
    const ch = voiceCharacter(line, chars, voicesMine(show));
    if (!ch) continue;
    const job = await buildJob(line, ch, show, prons);
    if (!job) continue;
    const cached = await db.get('audio', line.id);
    if (cached?.cacheKey === job.cacheKey) ready++;
    else jobs.push(job);
  }
  return { jobs, ready };
}

/** Rough OpenAI cost: about 900 characters per minute of speech at $0.015 a minute. */
export function estimateCostUsd(jobs: SpeechJob[]): number {
  const chars = jobs.reduce((n, j) => n + j.text.length, 0);
  return (chars / 900) * 0.015;
}

export async function synthesizeJob(job: SpeechJob, apiKey?: string): Promise<Blob> {
  const key = apiKey ?? (await getSetting(SETTING_KEYS.openaiApiKey, ''));
  if (!key) throw new Error('Add your OpenAI key in Settings first.');
  return providerFor(job.voice.provider).synthesize({ text: job.text, voice: job.voice, extraInstructions: job.extra, apiKey: key });
}

export async function saveAudio(job: SpeechJob, blob: Blob): Promise<void> {
  const rec: AudioCache = {
    lineId: job.line.id, showId: job.line.showId, cacheKey: job.cacheKey, blob, mimeType: blob.type || 'audio/mpeg',
    durationMs: 0, createdAt: Date.now(),
  };
  await (await getDB()).put('audio', rec);
}

/** Generates audio for the jobs, a few at a time. Stops early if `signal` is aborted. */
export async function generateAll(
  jobs: SpeechJob[],
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const apiKey = await getSetting(SETTING_KEYS.openaiApiKey, '');
  if (!apiKey) throw new Error('Add your OpenAI key in Settings first.');
  let next = 0, done = 0;
  let failure: Error | null = null;
  const worker = async () => {
    while (next < jobs.length && !signal?.aborted && !failure) {
      const job = jobs[next++];
      try {
        await saveAudio(job, await synthesizeJob(job, apiKey));
      } catch (e) {
        failure = e as Error;
        return;
      }
      onProgress(++done, jobs.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (failure) throw failure;
}

export async function audioUrl(lineId: string): Promise<string | null> {
  const rec = await (await getDB()).get('audio', lineId);
  return rec ? URL.createObjectURL(rec.blob) : null;
}
