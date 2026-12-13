import { useEffect, useMemo, useState } from 'preact/hooks';
import { deleteLine, insertLineAfter, listCharacters, listLines, listScenes, updateLine } from '../db/repo';
import { getDB } from '../db/db';
import type { Character, Line, LineType, Scene } from '../db/schema';

/** Import review and correction: read through a scene and fix what the parser got wrong. */
export function SceneScreen({ id }: { id: string }) {
  const [scene, setScene] = useState<Scene | null>(null);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [chars, setChars] = useState<Character[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [flaggedOnly, setFlaggedOnly] = useState(false);

  const refresh = async () => {
    const sc = (await (await getDB()).get('scenes', id)) ?? null;
    setScene(sc);
    if (!sc) return;
    setLines(await listLines(id));
    setChars(await listCharacters(sc.showId));
    setScenes(await listScenes(sc.showId));
  };
  useEffect(() => { void refresh(); setEditing(null); }, [id]);

  const nameOf = useMemo(() => new Map(chars.map((c) => [c.id, c.name])), [chars]);
  const mine = useMemo(() => new Set(chars.filter((c) => c.isMe).map((c) => c.id)), [chars]);

  if (!scene) return <p class="muted">Loading…</p>;
  const idx = scenes.findIndex((s) => s.id === id);
  const prev = scenes[idx - 1], next = scenes[idx + 1];
  const flaggedCount = lines.filter((l) => l.reviewFlags?.length).length;
  const shown = flaggedOnly ? lines.filter((l) => l.reviewFlags?.length) : lines;

  return (
    <section>
      <p><a href={`#/show/${encodeURIComponent(scene.showId)}`}>← Show</a></p>
      <h1>{scene.title}</h1>
      <p><a class="button" href={`#/play/${encodeURIComponent(id)}`}>▶ Rehearse this scene</a></p>
      <p class="muted">{lines.length} lines{flaggedCount ? ` · ${flaggedCount} to check` : ''}. Tap a line to correct it.</p>
      {flaggedCount > 0 && (
        <label class="check"><input type="checkbox" checked={flaggedOnly} onChange={(e) => setFlaggedOnly(e.currentTarget.checked)} /> Only lines to check</label>
      )}
      <ol class="script">
        {shown.map((l) =>
          editing === l.id ? (
            <LineEditor key={l.id} line={l} chars={chars} onDone={async () => { setEditing(null); await refresh(); }} />
          ) : (
            <li key={l.id} class={`ln ln-${l.type}${l.reviewFlags?.length ? ' flagged' : ''}${l.characterIds.some((c) => mine.has(c)) ? ' mine' : ''}`} onClick={() => setEditing(l.id)}>
              {l.type !== 'stage_direction' && (
                <div class="who">{l.characterIds.map((c) => nameOf.get(c) ?? '?').join(' & ') || 'Unknown'}{l.type === 'song' ? ' ♪' : ''}</div>
              )}
              {l.direction && <div class="dir">({l.direction})</div>}
              <div class="txt">{l.type === 'stage_direction' ? `(${l.text})` : l.text}</div>
              {l.reviewFlags?.map((f) => <div class="flag">⚠ {f}</div>)}
            </li>
          ),
        )}
      </ol>
      <div class="row spread">
        {prev ? <a href={`#/scene/${encodeURIComponent(prev.id)}`}>← {prev.title.split(':')[0]}</a> : <span />}
        {next ? <a href={`#/scene/${encodeURIComponent(next.id)}`}>{next.title.split(':')[0]} →</a> : <span />}
      </div>
    </section>
  );
}

function LineEditor({ line, chars, onDone }: { line: Line; chars: Character[]; onDone: () => void }) {
  const [text, setText] = useState(line.text);
  const [direction, setDirection] = useState(line.direction ?? '');
  const [type, setType] = useState<LineType>(line.type);
  const [speakers, setSpeakers] = useState<string[]>(line.characterIds);

  const toggle = (id: string) => setSpeakers((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const save = async () => {
    await updateLine(line.id, {
      text, type, direction: direction.trim() || undefined,
      characterIds: type === 'stage_direction' ? [] : speakers, reviewFlags: undefined,
    });
    onDone();
  };
  const split = async () => {
    // Splits at the cursor-free midpoint the user marks with "|".
    const at = text.indexOf('|');
    if (at < 0) { alert('Type | where the line should split, then tap Split.'); return; }
    await updateLine(line.id, { text: text.slice(0, at), type, characterIds: speakers, reviewFlags: undefined });
    await insertLineAfter(line.id, line.sceneId, { characterIds: speakers, text: text.slice(at + 1), type });
    onDone();
  };
  const remove = async () => {
    if (!confirm('Delete this line? Any notes on it move to the line before.')) return;
    await deleteLine(line.id);
    onDone();
  };

  return (
    <li class="ln editing">
      <div class="row">
        <select value={type} onChange={(e) => setType(e.currentTarget.value as LineType)}>
          <option value="dialogue">Spoken</option>
          <option value="song">Sung</option>
          <option value="stage_direction">Stage direction</option>
        </select>
      </div>
      {type !== 'stage_direction' && (
        <div class="chips">
          {chars.map((c) => (
            <button type="button" class={speakers.includes(c.id) ? 'chip on' : 'chip'} onClick={() => toggle(c.id)}>{c.name}</button>
          ))}
        </div>
      )}
      {type !== 'stage_direction' && (
        <input value={direction} onInput={(e) => setDirection(e.currentTarget.value)} placeholder="Delivery direction, e.g. Wisely." />
      )}
      <textarea rows={Math.min(10, Math.ceil(text.length / 40) + 1)} value={text} onInput={(e) => setText(e.currentTarget.value)} />
      <div class="row">
        <button onClick={save}>Save</button>
        <button class="secondary" onClick={split}>Split at |</button>
        <button class="secondary" onClick={onDone}>Cancel</button>
        <button class="danger" onClick={remove}>Delete</button>
      </div>
    </li>
  );
}
