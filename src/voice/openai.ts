import { CapacitorHttp } from '@capacitor/core';
import { isNative } from '../platform';
import type { VoiceSettings } from '../db/schema';

/**
 * Voice providers turn text into audio. Only OpenAI exists today; ElevenLabs can be added
 * as another implementation of this interface.
 */
export interface VoiceProvider {
  id: VoiceSettings['provider'];
  voices: string[];
  synthesize(req: { text: string; voice: VoiceSettings; extraInstructions?: string; apiKey: string }): Promise<Blob>;
}

export const OPENAI_TTS_MODEL = 'gpt-4o-mini-tts';
export const OPENAI_VOICES = ['ash', 'ballad', 'cedar', 'coral', 'echo', 'fable', 'marin', 'nova', 'onyx', 'sage', 'shimmer', 'verse', 'alloy'];

const URL = 'https://api.openai.com/v1/audio/speech';

function b64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

function explain(status: number, body: unknown): Error {
  let msg = '';
  try {
    const b = typeof body === 'string' ? JSON.parse(body) : body;
    msg = (b as { error?: { message?: string } })?.error?.message ?? '';
  } catch { /* not JSON */ }
  if (status === 401) return new Error('OpenAI rejected the API key. Check it in Settings.');
  if (status === 429) return new Error(msg || 'OpenAI rate limit or budget reached. Wait a moment, or check your OpenAI billing.');
  return new Error(`OpenAI error ${status}${msg ? `: ${msg}` : ''}`);
}

export const openAIProvider: VoiceProvider = {
  id: 'openai',
  voices: OPENAI_VOICES,
  async synthesize({ text, voice, extraInstructions, apiKey }) {
    const instructions = [voice.instructions.trim(), extraInstructions?.trim()].filter(Boolean).join(' ');
    const body = { model: voice.model || OPENAI_TTS_MODEL, voice: voice.voice, input: text, instructions, response_format: 'mp3' };
    const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };

    if (isNative) {
      // Native HTTP: no browser CORS rules inside the Android app.
      const res = await CapacitorHttp.request({ url: URL, method: 'POST', headers, data: body, responseType: 'arraybuffer' });
      if (res.status !== 200) throw explain(res.status, res.data);
      return b64ToBlob(res.data as string, 'audio/mpeg');
    }
    const res = await fetch(URL, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!res.ok) throw explain(res.status, await res.text());
    return new Blob([await res.arrayBuffer()], { type: 'audio/mpeg' });
  },
};

export function providerFor(id: VoiceSettings['provider']): VoiceProvider {
  if (id === 'openai') return openAIProvider;
  throw new Error(`Voice provider ${id} is not available yet.`);
}

export const VOICE_GENDER: Record<string, 'female' | 'male' | 'neutral'> = {
  alloy: 'neutral', ash: 'male', ballad: 'male', cedar: 'male', coral: 'female', echo: 'male', fable: 'male',
  marin: 'female', nova: 'female', onyx: 'male', sage: 'female', shimmer: 'female', verse: 'male',
};
export const VOICE_NOTES: Record<string, string> = {
  alloy: 'neutral, even', ash: 'male, clear', ballad: 'male, soft, expressive', cedar: 'male, warm, natural',
  coral: 'female, warm', echo: 'male, light', fable: 'male, storyteller', marin: 'female, natural',
  nova: 'female, young, bright', onyx: 'male, deep', sage: 'female, calm, mature', shimmer: 'female, bright',
  verse: 'male, lively',
};
export function voicesFor(gender?: 'female' | 'male' | 'group'): string[] {
  if (!gender || gender === 'group') return OPENAI_VOICES;
  return OPENAI_VOICES.filter((v) => VOICE_GENDER[v] === gender || VOICE_GENDER[v] === 'neutral');
}
