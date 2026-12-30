/**
 * Data model. Rules that every later feature relies on:
 *
 * 1. Every record has a permanent string ID created once (see lib/ids.ts) and never reused.
 *    Notes, pronunciation-driven audio, scores, props and sessions reference line/scene IDs,
 *    never page numbers or text positions.
 * 2. Editing a line's text keeps its ID. `textHash` changes, and the audio cache entry
 *    becomes stale because its `cacheKey` no longer matches (see lib/audioKey.ts).
 * 3. Every record carries createdAt/updatedAt (epoch ms) so a future sync backend can merge.
 * 4. Ordering uses fractional `order` numbers, so a line can be inserted between two others
 *    without renumbering the rest of the scene.
 */

export type ID = string;
export type Millis = number;

interface Stamped {
  createdAt: Millis;
  updatedAt: Millis;
}

export interface Show extends Stamped {
  id: ID;
  title: string;
  myCharacterIds: ID[];
  /** Words per minute used to size silent gaps for my lines in pocket mode. */
  speakingRateWpm?: number;
  /** Style instructions added to every character's voice (accent, period). */
  voiceStyle?: string;
  /** Set when the user has reviewed the casting on the Voices page. */
  castingReviewedAt?: number;
  /** What happens at my lines: a silent gap, my line played, or a gap then my line (default). */
  myLines?: MyLinesMode;
  /** Day I want to have the book down by, 'YYYY-MM-DD'. */
  offBookDate?: string;
  /** Set once the daily plan is set up; empty means no plan for this show. */
  planSetAt?: number;
  /** Roughly how long a day's practice should take. Default 15. */
  dailyMinutes?: number;
  /** Leave songs out of the daily plan. */
  planSkipsSongs?: boolean;
  /** Scenes I've already worked on: the plan checks how well I know them before teaching them. */
  workedSceneIds?: ID[];
  /** Rehearsal dates with the scenes being worked on. Optional; they steer the daily plan. */
  rehearsals?: Rehearsal[];
}

export interface Rehearsal {
  id: ID;
  /** Local calendar day, 'YYYY-MM-DD'. */
  date: string;
  /** Empty while I don't know yet what's being rehearsed. */
  sceneIds: ID[];
  note: string;
}

/** How a run went, in my own judgement. */
export type Rating = 'got' | 'shaky' | 'not-yet';

export type MyLinesMode = 'pause' | 'play' | 'pause-play';

export type VoiceProviderId = 'openai' | 'elevenlabs';

export interface VoiceSettings {
  provider: VoiceProviderId;
  /** Provider model, e.g. 'gpt-4o-mini-tts'. */
  model: string;
  /** Provider voice name or ID, e.g. 'ash', 'coral', 'ballad'. */
  voice: string;
  /** Plain-English style instructions (accent, age, mood). */
  instructions: string;
}

export interface Character extends Stamped {
  id: ID;
  showId: ID;
  name: string;
  /** Other names the PDF uses for this character (e.g. "CURLY", "CURLEY"). Helps re-imports. */
  aliases: string[];
  voice: VoiceSettings | null;
  /** For casting: narrows the voice choices. 'group' is several people at once. */
  gender?: 'female' | 'male' | 'group';
  isMe: boolean;
}

export interface Scene extends Stamped {
  id: ID;
  showId: ID;
  act: number;
  number: number;
  title: string;
  order: number;
}

export type LineType = 'dialogue' | 'song' | 'stage_direction';

export interface Line extends Stamped {
  id: ID;
  showId: ID;
  sceneId: ID;
  /**
   * Who speaks or sings it. Usually one; several for shared lines ("CURLY & AUNT ELLER.").
   * Empty for stage directions that belong to no one.
   */
  characterIds: ID[];
  order: number;
  /** What is said or sung. Parenthetical delivery directions are kept out of here. */
  text: string;
  type: LineType;
  /**
   * Inline delivery direction from the script, e.g. "Parlando." or "In a loud whisper."
   * Shown in the script and passed to TTS as extra style instructions, never spoken.
   */
  direction?: string;
  /** Page in the printed script, for display only (to match the paper copy). Never used as a reference. */
  sourcePage?: number;
  /** Problems the importer wants a human to check. Cleared when the line is reviewed. */
  reviewFlags?: string[];
  /** SHA-256 of the display text. */
  textHash: string;
}

export interface AudioCache {
  /** One current clip per line. */
  lineId: ID;
  showId: ID;
  /**
   * Hash of everything that affects the sound: the text after pronunciation fixes,
   * plus provider, model, voice and instructions. A mismatch means "regenerate".
   */
  cacheKey: string;
  blob: Blob;
  mimeType: string;
  durationMs: number;
  createdAt: Millis;
}

export interface Pronunciation extends Stamped {
  id: ID;
  showId: ID;
  word: string;
  respelling: string;
}

export type NoteKind = 'blocking' | 'prop' | 'entrance' | 'exit' | 'delivery' | 'general';

export interface Note extends Stamped {
  id: ID;
  showId: ID;
  lineId: ID;
  kind: NoteKind;
  text: string;
  source: 'typed' | 'spoken';
}

export interface Prop extends Stamped {
  id: ID;
  showId: ID;
  characterId: ID | null;
  name: string;
  kind: 'prop' | 'costume';
  sceneIds: ID[];
  notes: string;
}

/** How well I know each of my lines. Set by rating a run; speak-back can feed it later. */
export interface LineScore {
  lineId: ID;
  showId: ID;
  attempts: number;
  lastAccuracy: number | null;
  /** 0..1 */
  confidence: number;
  nextReviewAt: Millis | null;
  /** Spaced repetition: separate days it has gone well, and the value before today's ratings. */
  step?: number;
  baseStep?: number;
  rating?: Rating;
  /** First and latest days it was rated, 'YYYY-MM-DD'. */
  firstOn?: string;
  lastOn?: string;
  updatedAt: Millis;
}

/** v2: a speak-back result within a session. */
export interface SessionResult {
  lineId: ID;
  accuracy: number;
  at: Millis;
}

/** One run of the player. */
export interface Session {
  id: ID;
  showId: ID;
  startedAt: Millis;
  endedAt: Millis | null;
  sceneIds: ID[];
  results: SessionResult[];
  /** 'listened' when my lines were played for me with no pause. */
  kind?: 'rehearsed' | 'listened';
  /** My lines that came up. */
  lineIds?: ID[];
}

export interface SettingRecord {
  key: string;
  value: unknown;
}

export const NOTE_KINDS: NoteKind[] = ['blocking', 'prop', 'entrance', 'exit', 'delivery', 'general'];
