import { expect, it } from 'vitest';
import { voiceCharacter, voicesMine } from '../src/voice/generate';
import type { Character, Line, Show } from '../src/db/schema';

const me = { id: 'c1', name: 'Curly', isMe: true } as Character;
const her = { id: 'c2', name: 'Laurey', isMe: false } as Character;
const chars = new Map([[me.id, me], [her.id, her]]);
const line = (ids: string[]) => ({ type: 'dialogue', characterIds: ids } as unknown as Line);

it('voices my lines only when asked', () => {
  expect(voiceCharacter(line(['c1']), chars)).toBeNull();
  expect(voiceCharacter(line(['c1']), chars, true)).toBe(me);
  expect(voiceCharacter(line(['c2', 'c1']), chars, true)).toBe(me);
  expect(voiceCharacter(line(['c2']), chars)).toBe(her);
  expect(voicesMine({} as Show)).toBe(true);
  expect(voicesMine({ myLines: 'pause' } as Show)).toBe(false);
  expect(voicesMine({ myLines: 'play' } as Show)).toBe(true);
});
