import { describe, expect, it } from 'vitest';
import { parseScriptText } from '../src/import/parseText';

// Synthetic sample in acting-edition layout (not real script text).
const SAMPLE = `CONTENTS
ACT I
ACT I
[MUSIC NO. 00 "OVERTURE"]
Scene One
A Porch
(A porch at dawn. BOB sits
whittling.)
BOB. (Cheerfully.) Mornin', Sal!
SAL. Mornin' yerself.
(She crosses to the rail.)
HOW THE SUN DOES SHINE,
SHINE ALL DAY.
1

2
SHOWNAME!
BOB & SAL.
SHINE ALL DAY!
NED. Who's there?
Scene Two.
A Barn
BOB. (Whispering.) Hush now.
(He exits.'?
SAL. Gone.
`;

const config = {
  title: 'Sample',
  startAfterLine: /^ACT\s*I$/,
  startAfterOccurrence: 1,
  runningHeads: ['SHOWNAME!\\s*$'],
  characters: { Bob: ['BOB'], Sal: ['SAL'] },
};

describe('parseScriptText', () => {
  const { script, report } = parseScriptText(SAMPLE, config);
  const [s1, s2] = script.scenes;

  it('finds acts and scenes with titles, carrying the overture into scene 1', () => {
    expect(script.scenes.map((s) => s.title)).toEqual(['Act 1, Scene 1: A Porch', 'Act 1, Scene 2: A Barn']);
    expect(s1.lines[0].text).toContain('OVERTURE');
  });

  it('separates stage directions, delivery directions, dialogue and song', () => {
    const kinds = s1.lines.map((l) => [l.type, l.speakers.join('+'), l.direction ?? '', l.text]);
    expect(kinds).toContainEqual(['stage_direction', '', '', 'A porch at dawn. BOB sits whittling.']);
    expect(kinds).toContainEqual(['dialogue', 'Bob', 'Cheerfully.', "Mornin', Sal!"]);
    expect(kinds).toContainEqual(['stage_direction', '', '', 'She crosses to the rail.']);
    expect(kinds).toContainEqual(['song', 'Sal', '', 'HOW THE SUN DOES SHINE, SHINE ALL DAY.']);
  });

  it('handles shared lines and drops page furniture', () => {
    const shared = s1.lines.find((l) => l.speakers.length === 2)!;
    expect(shared.speakers).toEqual(['Bob', 'Sal']);
    expect(shared.text).toBe('SHINE ALL DAY!');
    expect(JSON.stringify(script)).not.toContain('SHOWNAME');
  });

  it('reports unknown speaker tags and repairs OCR-mangled closing brackets', () => {
    expect(report.unknownTags).toEqual({ NED: 1 });
    expect(s2.lines.map((l) => l.text)).toEqual(['Hush now.', 'He exits."', 'Gone.']);
  });
});
