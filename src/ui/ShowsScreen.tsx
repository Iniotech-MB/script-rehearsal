import { useEffect, useState } from 'preact/hooks';
import { createShow, listShows } from '../db/repo';
import type { Show } from '../db/schema';
import { importScriptAsNewShow, validateImport } from '../import/importScript';

export function ShowsScreen() {
  const [shows, setShows] = useState<Show[] | null>(null);
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState('');

  const importFile = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      setStatus('Importing…');
      let data: unknown;
      try { data = JSON.parse(await file.text()); } catch { throw new Error(`"${file.name}" isn't a script file.`); }
      const show = await importScriptAsNewShow(validateImport(data));
      location.hash = `#/show/${encodeURIComponent(show.id)}`;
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
      <form class="row" onSubmit={add}>
        <input value={title} onInput={(e) => setTitle(e.currentTarget.value)} placeholder="Show title, e.g. Oklahoma!" />
        <button type="submit">Add show</button>
      </form>
      <h2>Import a script</h2>
      <p class="muted">Choose a prepared script file (.script.json). It's stored only on this phone.</p>
      <label class="button">Import script file<input type="file" hidden onChange={importFile} /></label>
      {status && <p role="status">{status}</p>}
    </section>
  );
}
