import { useEffect, useState } from 'preact/hooks';
import { addCharacter, deleteShow, getShow, listCharacters, listScenes, setMyCharacters } from '../db/repo';
import type { Character, Scene, Show } from '../db/schema';

/** Placeholder show page: characters and "my character" choice. Import, voices and rehearsal come next. */
export function ShowScreen({ id }: { id: string }) {
  const [show, setShow] = useState<Show | null | undefined>(undefined);
  const [chars, setChars] = useState<Character[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [name, setName] = useState('');

  const refresh = async () => {
    setShow((await getShow(id)) ?? null);
    setChars(await listCharacters(id));
    setScenes(await listScenes(id));
  };
  useEffect(() => { void refresh(); }, [id]);

  if (show === undefined) return <p class="muted">Loading…</p>;
  if (show === null) return <p>Show not found. <a href="#/">Back</a></p>;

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
    location.hash = '#/';
  };

  return (
    <section>
      <h1>{show.title}</h1>
      <p class="muted">{scenes.length} scenes · {chars.length} characters. Script import is coming in the next step.</p>

      <h2>Characters</h2>
      <p class="muted">Tick the parts you play.</p>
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
