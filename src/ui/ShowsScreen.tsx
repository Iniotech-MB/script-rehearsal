import { useEffect, useState } from 'preact/hooks';
import { createShow, listShows } from '../db/repo';
import type { Show } from '../db/schema';

export function ShowsScreen() {
  const [shows, setShows] = useState<Show[] | null>(null);
  const [title, setTitle] = useState('');

  const refresh = () => listShows().then(setShows);
  useEffect(() => { void refresh(); }, []);

  const add = async (e: Event) => {
    e.preventDefault();
    if (!title.trim()) return;
    const show = await createShow(title);
    setTitle('');
    location.hash = `#/show/${encodeURIComponent(show.id)}`;
  };

  return (
    <section>
      <h1>Your shows</h1>
      {shows === null ? <p class="muted">Loading…</p> : shows.length === 0 ? (
        <p class="muted">No shows yet. Add one below, then import its script.</p>
      ) : (
        <ul class="list">
          {shows.map((s) => (
            <li key={s.id}><a href={`#/show/${encodeURIComponent(s.id)}`}>{s.title}</a></li>
          ))}
        </ul>
      )}
      <form class="row" onSubmit={add}>
        <input value={title} onInput={(e) => setTitle(e.currentTarget.value)} placeholder="Show title, e.g. Oklahoma!" />
        <button type="submit">Add show</button>
      </form>
    </section>
  );
}
