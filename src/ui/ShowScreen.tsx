import { useEffect, useState } from 'preact/hooks';
import { addCharacter, deleteShow, getShow, listCharacters, listScenes, setMyCharacters } from '../db/repo';
import { getDB } from '../db/db';
import { importPickedFile } from './importFile';
import { lastPlayed, loadPlan } from '../plan/store';
import { toDay, dayLabel } from '../lib/dates';
import { BitBar, BitLegend } from './BitBar';
import type { BitState } from '../plan/schedule';
import type { Character, Scene, Show } from '../db/schema';

/** Show page: scenes (for review), characters and the "my character" choice. Voices and rehearsal come next. */
export function ShowScreen({ id }: { id: string }) {
  const [show, setShow] = useState<Show | null | undefined>(undefined);
  const [chars, setChars] = useState<Character[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [name, setName] = useState('');
  const [status, setStatus] = useState('');
  const [stats, setStats] = useState<Record<string, { lines: number; flagged: number; mine: number }>>({});

  const [bits, setBits] = useState<BitState[]>([]);
  const [played, setPlayed] = useState<Awaited<ReturnType<typeof lastPlayed>>>(new Map());

  const refresh = async () => {
    setShow((await getShow(id)) ?? null);
    setChars(await listCharacters(id));
    setScenes(await listScenes(id));
    const s = (await getShow(id)) ?? null;
    const mine = new Set(s?.myCharacterIds ?? []);
    const all = await (await getDB()).getAllFromIndex('lines', 'byShow', id);
    const next: typeof stats = {};
    for (const l of all) {
      const st = (next[l.sceneId] ??= { lines: 0, flagged: 0, mine: 0 });
      st.lines++;
      if (l.reviewFlags?.length) st.flagged++;
      if (l.characterIds.some((c) => mine.has(c))) st.mine++;
    }
    setStats(next);
    setBits((await loadPlan(id))?.states ?? []);
    setPlayed(await lastPlayed(id));
  };
  useEffect(() => { void refresh(); }, [id]);

  if (show === undefined) return <p class="muted">Loading…</p>;
  if (show === null) return <p>Show not found. <a href="#/shows">Back</a></p>;

  const toggleMe = async (c: Character) => {
    const mine = new Set(show.myCharacterIds);
    mine.has(c.id) ? mine.delete(c.id) : mine.add(c.id);
    await setMyCharacters(show.id, [...mine]);
    await refresh();
  };

  const add = async (e: Event) => {
    e.preventDefault();
    if (!name.trim()) return;
    await addCharacter(show.id, name);
    setName('');
    await refresh();
  };

  const remove = async () => {
    if (!confirm(`Delete "${show.title}" and all its lines, notes and audio?`)) return;
    await deleteShow(show.id);
    location.hash = '#/shows';
  };

  return (
    <section>
      <h1>{show.title}</h1>
      <p class="muted">{scenes.length} scenes · {chars.length} characters</p>

      {scenes.length > 0 && (
        <div class="row">
          {bits.length > 0 && <a class="button" href={`#/plan/${encodeURIComponent(show.id)}`}>📅 Daily plan</a>}
          <a class="button" href={`#/voices/${encodeURIComponent(show.id)}`}>🎙 Casting (voices)</a>
        </div>
      )}
      {scenes.length > 0 && !show.myCharacterIds.length && (
        <p class="banner">First tick your part under Characters below, then tap a scene to rehearse it.</p>
      )}
      <h2>Scenes</h2>
      {scenes.length > 0 && <p class="muted small">Tap a scene to rehearse it. Edit fixes the script.</p>}
      {scenes.length === 0 ? (
        <div>
          <p>This show has no script yet. Import the script file and its scenes and characters will appear here.</p>
          <label class="button">Import script file<input type="file" hidden onChange={async (e) => {
            try { setStatus('Importing…'); if (await importPickedFile(e, show)) { setStatus(''); await refresh(); } else setStatus(''); }
            catch (err) { setStatus(`Import failed: ${(err as Error).message}`); }
          }} /></label>
          {status && <p role="status">{status}</p>}
        </div>
      ) : (
        <ul class="list">
          {scenes.map((s) => {
            const st = stats[s.id];
            return (
              <li key={s.id} class="scenerow">
                <a href={`#/play/${encodeURIComponent(s.id)}`}>
                  ▶ {s.title}
                  <div class="muted small">
                    {st?.lines ?? 0} lines{st?.mine ? ` · ${st.mine} mine` : ''}{st?.flagged ? ` · ⚠ ${st.flagged} to check` : ''}
                    {played.has(s.id) ? ` · ${played.get(s.id)!.kind} ${dayLabel(toDay(played.get(s.id)!.at))}` : ''}
                  </div>
                  <BitBar states={bits.filter((b) => b.bit.scene.id === s.id)} />
                </a>
                <a class="edit" href={`#/scene/${encodeURIComponent(s.id)}`}>Edit</a>
              </li>
            );
          })}
        </ul>
      )}

      {bits.length > 0 && <BitLegend />}

      <h2>Characters</h2>
      <p class="muted">{chars.length ? 'Tick the parts you play.' : 'Characters appear here once the script is imported.'}</p>
      <ul class="list">
        {chars.map((c) => (
          <li key={c.id}>
            <label class="check">
              <input type="checkbox" checked={c.isMe} onChange={() => toggleMe(c)} /> {c.name}
            </label>
          </li>
        ))}
      </ul>
      <form class="row" onSubmit={add}>
        <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="Character name" />
        <button type="submit">Add</button>
      </form>

      <h2>Danger zone</h2>
      <button class="danger" onClick={remove}>Delete show</button>
    </section>
  );
}
