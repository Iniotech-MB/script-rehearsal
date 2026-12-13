import { useEffect, useState } from 'preact/hooks';
import { createShow, listShows } from '../db/repo';
import type { Show } from '../db/schema';
import { importPickedFile } from './importFile';

export function ShowsScreen() {
  const [shows, setShows] = useState<Show[] | null>(null);
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState('');

  const importFile = async (e: Event) => {
    try {
      setStatus('Importing…');
      const show = await importPickedFile(e);
      if (show) location.hash = `#/show/${encodeURIComponent(show.id)}`;
      else setStatus('');
    } catch (err) {
      setStatus(`Import failed: ${(err as Error).message}`);
    }
  };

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
      <h2>Add a show</h2>
      <p class="muted">Import the script PDF. Claude reads it with your Anthropic key and sets up the scenes, lines and characters. Everything stays on this phone.</p>
      <a class="button" href="#/import">📄 Import a script PDF</a>
      <p class="muted small">Have a prepared .script.json file? <label class="linklike">Import it here<input type="file" hidden onChange={importFile} /></label></p>
      {status && <p role="status">{status}</p>}
      <details>
        <summary class="muted">Or add an empty show by hand</summary>
        <form class="row" onSubmit={add}>
          <input value={title} onInput={(e) => setTitle(e.currentTarget.value)} placeholder="Show title" />
          <button type="submit" class="secondary">Add</button>
        </form>
      </details>
    </section>
  );
}
