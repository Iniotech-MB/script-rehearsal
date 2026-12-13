import { describe, expect, it } from 'vitest';
import { assemble } from '../src/import/claudeImport';
import { validateImport } from '../src/import/importScript';

type Cast = Parameters<typeof assemble>[0];
type Items = Parameters<typeof assemble>[1];

const cast: Cast = {
  title: 'Test Show', show_style: 'Rural 1900s', play_starts_on_page: 3,
  characters: [
    { name: 'Curly', tags: ['CURLY'], gender: 'male', voice: 'ash', style: 'Easy cowboy drawl' },
    { name: 'Laurey', tags: ['LAUREY'], gender: 'female', voice: 'coral', style: 'Spirited, teasing' },
  ],
};

describe('assemble', () => {
  it('builds scenes, maps tags to names and carries casting', () => {
    const items: Items = [
      { kind: 'scene', page: 3, act: 1, scene: 1, title: 'A farmhouse' },
      { kind: 'line', page: 3, type: 'stage_direction', text: 'Curly enters.' },
      { kind: 'line', page: 3, speakers: ['CURLY'], type: 'dialogue', text: 'Mornin.', direction: '(grinning)' },
      { kind: 'line', page: 4, speakers: [], type: 'dialogue', text: 'Still me.', continues_previous: true },
      // Heading repeated at a chunk boundary.
      { kind: 'scene', page: 9, act: 1, scene: 1, title: 'A farmhouse' },
      { kind: 'line', page: 9, speakers: ['laurey'], type: 'song', text: 'LA LA /  LA' },
      { kind: 'scene', page: 12, act: 1 },
      { kind: 'line', page: 12, speakers: [], type: 'dialogue', text: 'Who said this?' },
    ];
    const out = assemble(cast, items);
    expect(validateImport(out)).toBeTruthy();
    expect(out.voiceStyle).toBe('Rural 1900s');
    expect(out.scenes.map((s) => s.title)).toEqual(['Act 1, Scene 1: A farmhouse', 'Act 1, Scene 2']);
    const [s1, s2] = out.scenes;
    expect(s1.lines[1]).toMatchObject({ speakers: ['Curly'], direction: 'grinning' });
    expect(s1.lines[2].speakers).toEqual(['Curly']);
    expect(s1.lines[3]).toMatchObject({ speakers: ['Laurey'], text: 'LA LA / LA' });
    expect(s2.lines[0].flags?.[0]).toMatch(/No speaker/);
    expect(out.characters[1]).toMatchObject({ name: 'Laurey', gender: 'female', voice: { voice: 'coral', instructions: 'Spirited, teasing' } });
  });
});
