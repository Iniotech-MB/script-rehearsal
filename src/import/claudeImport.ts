import Anthropic from '@anthropic-ai/sdk';
import { IMPORT_FORMAT, type ImportCharacter, type ImportLine, type ImportScene, type ScriptImport } from './parseText';
import { OPENAI_VOICES, VOICE_NOTES } from '../voice/openai';

/**
 * Turns the text of any acting-edition script into the app's import format using Claude,
 * with the user's own Anthropic key. Two stages:
 *  1. Cast: one call reads the opening pages plus every speaker tag in the script and returns
 *     the title, where the play starts, and the characters with suggested voices.
 *  2. Lines: the play is sent in page chunks, a few at a time, each returning scenes and
 *     lines in order. Chunks are stitched back together here.
 */

export const IMPORT_MODEL = 'claude-opus-5-5';
const PRICE_IN = 4 / 1e6;   // $ per input token
const PRICE_OUT = 20 / 1e6; // $ per output token
const PAGES_PER_CHUNK = 8;
const CONCURRENCY = 3;

export interface ImportProgress {
  stage: 'cast' | 'lines' | 'done';
  done: number;
  total: number;
  costUsd: number;
}

const tokensFor = (chars: number) => Math.ceil(chars / 3.6);

/** Rough cost before running: reading every page once, writing the play back out once. */
export function estimateImportCost(pages: string[]): { usd: number; chunks: number } {
  const chars = pages.reduce((n, p) => n + p.length, 0);
  const chunks = Math.ceil(pages.length / PAGES_PER_CHUNK);
  const input = tokensFor(chars) + chunks * 2500 + 12000; // pages + instructions/cast per chunk + cast call
  const output = tokensFor(chars) * 1.3 + 4000;           // the script rewritten as data, plus thinking
  return { usd: input * PRICE_IN + output * PRICE_OUT, chunks };
}

/** Every "NAME." at the start of a line, with counts: a cheap inventory of who speaks. */
function speakerTags(pages: string[]): string {
  const counts = new Map<string, number>();
  for (const p of pages) {
    for (const m of p.matchAll(/^([A-Z][A-Z .'&,/-]{1,40}?[A-Z])\s*\.(?=\s|$)/gm)) {
      const tag = m[1].replace(/\s+/g, ' ');
      if (tag.split(' ').length <= 5) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()].filter(([, n]) => n >= 1).sort((a, b) => b[1] - a[1]).slice(0, 200)
    .map(([t, n]) => `${t} (${n})`).join('\n');
}

const withPageMarks = (pages: string[], first: number) =>
  pages.map((p, i) => `=== PAGE ${first + i} ===\n${p}`).join('\n\n');

const CAST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'play_starts_on_page', 'show_style', 'characters'],
  properties: {
    title: { type: 'string' },
    show_style: { type: 'string', description: 'One or two sentences of voice direction for the whole cast: accent, region, period, overall tone.' },
    play_starts_on_page: { type: 'integer', description: 'First page of the actual play text (after cast lists, notes, contents).' },
    characters: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'tags', 'gender', 'voice', 'style'],
        properties: {
          name: { type: 'string', description: 'Display name in normal case, e.g. "Aunt Eller".' },
          tags: { type: 'array', items: { type: 'string' }, description: 'Every upper-case speaker tag used for them, e.g. ["AUNT ELLER","ELLER"].' },
          gender: { type: 'string', enum: ['female', 'male', 'group'] },
          voice: { type: 'string', enum: OPENAI_VOICES },
          style: { type: 'string', description: 'One sentence: age, manner, temperament, for a voice actor.' },
        },
      },
    },
  },
} as const;

const LINES_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'page'],
        properties: {
          kind: { type: 'string', enum: ['scene', 'line'] },
          page: { type: 'integer' },
          act: { type: 'integer' },
          scene: { type: 'integer' },
          title: { type: 'string' },
          speakers: { type: 'array', items: { type: 'string' } },
          type: { type: 'string', enum: ['dialogue', 'song', 'stage_direction'] },
          text: { type: 'string' },
          direction: { type: 'string' },
          continues_previous: { type: 'boolean' },
          check: { type: 'string' },
        },
      },
    },
  },
} as const;

type CastResult = {
  title: string;
  show_style: string;
  play_starts_on_page: number;
  characters: { name: string; tags: string[]; gender: 'female' | 'male' | 'group'; voice: string; style: string }[];
};
type LineItem = {
  kind: 'scene' | 'line'; page: number; act?: number; scene?: number; title?: string; speakers?: string[];
  type?: ImportLine['type']; text?: string; direction?: string; continues_previous?: boolean; check?: string;
};

function client(apiKey: string): Anthropic {
  // The key is the user's own and stays on their phone; requests go straight to Anthropic.
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 3 });
}

async function callJson<T>(
  api: Anthropic, system: string, user: string, schema: object, effort: 'low' | 'medium', signal?: AbortSignal,
): Promise<{ data: T; usd: number }> {
  const stream = api.beta.messages.stream({
    model: IMPORT_MODEL,
    max_tokens: 64000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort, format: { type: 'json_schema', schema: schema as Record<string, unknown> } },
    system,
    messages: [{ role: 'user', content: user }],
  }, { signal });
  const msg = await stream.finalMessage();
  const usd = msg.usage.input_tokens * PRICE_IN + msg.usage.output_tokens * PRICE_OUT;
  if (msg.stop_reason === 'refusal') throw new Error('Claude declined to read part of this script.');
  if (msg.stop_reason === 'max_tokens') throw new Error('A section of the script was too long to read in one go.');
  const text = msg.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('');
  return { data: JSON.parse(text) as T, usd };
}

const CAST_SYSTEM = `You prepare theatre scripts for a line-learning app. You are given the opening pages of a script and an inventory of the upper-case speaker tags found throughout it, with counts.
Return the show title, the page where the play text itself begins, and every character or group who has lines.
- Merge tags that are the same person (e.g. "WILL" and "WILL PARKER"), and include every tag variant, including obvious OCR misspellings.
- Ignore tags that are really lyrics or stage text, not speakers.
- Group speakers like "ALL", "MEN", "GIRLS", "CROWD" are characters with gender "group".
- Pick a voice per character from this list, matching gender and age, and spreading voices so main characters sound distinct: ${OPENAI_VOICES.map((v) => `${v} (${VOICE_NOTES[v]})`).join(', ')}.
- style: one short sentence describing how the character sounds, for a voice actor: age, temperament, manner of speech. Base it on the script: character descriptions, stage directions and how they talk.
- show_style: voice direction shared by the whole cast, from the setting, period and dialect (e.g. "Early-1900s Oklahoma Territory rural accent, warm and natural").`;

const linesSystem = (cast: CastResult) => `You convert pages of a theatre script into structured data for a line-learning app. Transcribe faithfully: never paraphrase, correct or skip words of dialogue or lyrics. Keep the script's dialect spellings exactly.

Characters (use exactly these display names in "speakers"):
${cast.characters.map((c) => `- ${c.name}: tags ${c.tags.join(', ')}`).join('\n')}

Output the page contents in order as items:
- kind "scene" when a new act or scene heading appears: act and scene numbers, and title (the location or scene name if given).
- kind "line" for everything else, with page = the PAGE marker it appears on.
  - type "dialogue" for spoken words, "song" for sung lyrics (usually upper case), "stage_direction" for stage directions and music cues (speakers empty).
  - One item per speech. Split a speech into separate items where it switches between spoken and sung, or where a long stage direction interrupts it (the same speaker continues after).
  - A short parenthetical at the start of a speech that tells the actor how to deliver it, like "(Wisely.)", goes in "direction" (without brackets), not in text.
  - Shared lines ("CURLY & LAUREY.") list every speaker.
  - Drop page furniture: running heads, page numbers, copyright lines.
  - Join lines broken by the page layout into normal sentences. Keep lyric line breaks as " / ".
  - If the first words on these pages continue a speech from an earlier page with no speaker tag, set continues_previous true and leave speakers empty.
  - Put a short note in "check" only when you are unsure (unclear speaker, garbled text).
Return only the items for the pages given.`;

export async function runClaudeImport(
  pages: string[],
  apiKey: string,
  onProgress: (p: ImportProgress) => void,
  signal?: AbortSignal,
): Promise<ScriptImport> {
  const api = client(apiKey);
  let cost = 0;
  const totalChunks = Math.ceil(pages.length / PAGES_PER_CHUNK);
  onProgress({ stage: 'cast', done: 0, total: totalChunks, costUsd: 0 });

  // ---- Stage 1: cast ----
  const opening = withPageMarks(pages.slice(0, 14), 1);
  const castRes = await callJson<CastResult>(
    api, CAST_SYSTEM,
    `Opening pages:\n\n${opening}\n\nSpeaker tag inventory (tag (count)) from the whole script:\n${speakerTags(pages)}`,
    CAST_SCHEMA, 'medium', signal,
  );
  cost += castRes.usd;
  const cast = castRes.data;
  const start = Math.min(Math.max(1, cast.play_starts_on_page || 1), pages.length);

  // ---- Stage 2: lines, in page chunks ----
  const chunks: { first: number; pages: string[] }[] = [];
  for (let i = start - 1; i < pages.length; i += PAGES_PER_CHUNK) {
    chunks.push({ first: i + 1, pages: pages.slice(i, i + PAGES_PER_CHUNK) });
  }
  const results: LineItem[][] = new Array(chunks.length);
  let next = 0, done = 0;
  onProgress({ stage: 'lines', done: 0, total: chunks.length, costUsd: cost });
  const system = linesSystem(cast);
  const worker = async () => {
    while (next < chunks.length) {
      if (signal?.aborted) throw new Error('Import cancelled.');
      const i = next++;
      const c = chunks[i];
      const r = await callJson<{ items: LineItem[] }>(
        api, system, withPageMarks(c.pages, c.first), LINES_SCHEMA, 'low', signal,
      );
      results[i] = r.data.items;
      cost += r.usd;
      onProgress({ stage: 'lines', done: ++done, total: chunks.length, costUsd: cost });
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, worker));

  const script = assemble(cast, results.flat());
  onProgress({ stage: 'done', done: chunks.length, total: chunks.length, costUsd: cost });
  return script;
}

/** Stitches chunk items into scenes. Exported for tests. */
export function assemble(cast: CastResult, items: LineItem[]): ScriptImport {
  const known = new Map(cast.characters.map((c) => [c.name.toLowerCase(), c.name]));
  for (const c of cast.characters) for (const t of c.tags) known.set(t.toLowerCase(), c.name);
  const scenes: ImportScene[] = [];
  let scene: ImportScene | null = null;
  let act = 1;
  let lastSpeakers: string[] = [];

  for (const it of items) {
    if (it.kind === 'scene') {
      act = it.act ?? act;
      const cur = scene as ImportScene | null;
      const number: number = it.scene ?? ((cur && cur.act === act ? cur.number : 0) + 1);
      const title = `Act ${act}, Scene ${number}${it.title ? `: ${it.title}` : ''}`;
      // A heading repeated across a chunk boundary: keep the same scene.
      if (cur && cur.act === act && cur.number === number) continue;
      scene = { act, number, title, lines: [] };
      scenes.push(scene);
      continue;
    }
    const text = (it.text ?? '').replace(/\s*\/\s*/g, it.type === 'song' ? ' / ' : ' ').trim();
    if (!text) continue;
    if (!scene) { scene = { act, number: 1, title: `Act ${act}, Scene 1`, lines: [] }; scenes.push(scene); }
    const type = it.type ?? 'dialogue';
    let speakers = (it.speakers ?? []).map((s) => known.get(s.toLowerCase()) ?? s);
    const flags: string[] = [];
    if (type !== 'stage_direction' && !speakers.length) {
      if (it.continues_previous && lastSpeakers.length) speakers = lastSpeakers;
      else flags.push('No speaker found: is this a stage direction or a missed name?');
    }
    if (it.check) flags.push(it.check);
    const line: ImportLine = { speakers: type === 'stage_direction' ? [] : speakers, type, text, sourcePage: it.page };
    if (it.direction) line.direction = it.direction.replace(/^\(|\)$/g, '').trim();
    if (flags.length) line.flags = flags;
    scene.lines.push(line);
    if (type !== 'stage_direction' && speakers.length) lastSpeakers = speakers;
  }

  const characters: ImportCharacter[] = cast.characters.map((c) => ({
    name: c.name, aliases: c.tags, gender: c.gender, voice: { voice: c.voice, instructions: c.style },
  }));
  return {
    format: IMPORT_FORMAT, version: 1, title: cast.title, voiceStyle: cast.show_style || undefined,
    characters, scenes: scenes.filter((s) => s.lines.length),
  };
}

const RECAST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['show_style', 'characters'],
  properties: {
    show_style: CAST_SCHEMA.properties.show_style,
    characters: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'gender', 'voice', 'style'],
        properties: {
          name: { type: 'string' },
          gender: CAST_SCHEMA.properties.characters.items.properties.gender,
          voice: CAST_SCHEMA.properties.characters.items.properties.voice,
          style: CAST_SCHEMA.properties.characters.items.properties.style,
        },
      },
    },
  },
} as const;

export interface RecastInput {
  title: string;
  characters: { name: string; tags: string[]; lineCount: number; samples: string[]; mentions: string[] }[];
  opening: string;
}
export type RecastResult = { show_style: string; characters: { name: string; gender: 'female' | 'male' | 'group'; voice: string; style: string }[] };

/** Rough cost of a recast call. */
export function estimateRecastCost(input: RecastInput): number {
  return tokensFor(JSON.stringify(input).length + 3000) * PRICE_IN + 6000 * PRICE_OUT;
}

/** Works out gender, voice and style for every character of an already-imported show. */
export async function recastFromScript(input: RecastInput, apiKey: string, signal?: AbortSignal): Promise<{ data: RecastResult; usd: number }> {
  const brief = input.characters.map((c) =>
    `## ${c.name} (${c.lineCount} lines; tags ${c.tags.join(', ') || c.name.toUpperCase()})\n` +
    (c.mentions.length ? `Stage directions:\n${c.mentions.map((m) => `- ${m}`).join('\n')}\n` : '') +
    (c.samples.length ? `Sample lines:\n${c.samples.map((m) => `- ${m}`).join('\n')}` : ''),
  ).join('\n\n');
  return callJson<RecastResult>(
    client(apiKey),
    CAST_SYSTEM + '\nYou are given the characters already found, with stage directions that mention them and sample lines. Return one entry per character, using exactly the names given.',
    `Show: ${input.title}\n\nOpening stage directions:\n${input.opening}\n\nCharacters:\n\n${brief}`,
    RECAST_SCHEMA, 'medium', signal,
  );
}
