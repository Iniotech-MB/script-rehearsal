import { useEffect, useState } from 'preact/hooks';
import {
  addPronunciation, deletePronunciation, getShow, listLinesForShow, listPronunciations, updateCharacter, updateShow,
} from '../db/repo';
import type { Character, Line, Pronunciation, Show } from '../db/schema';
import { buildJob, DEFAULT_SHOW_STYLE, ensureVoices, saveAudio, synthesizeJob } from '../voice/generate';
import { OPENAI_VOICES } from '../voice/openai';
import { applyVoicesFromImport, validateImport } from '../import/importScript';

/** Rough guide shown next to each voice in the picker. */
const VOICE_LABELS: Record<string, string> = {
  alloy: 'neutral', ash: 'male', ballad: 'male', cedar: 'male', coral: 'female', echo: 'male', fable: 'male',
  marin: 'female', nova: 'female, young', onyx: 'male, deep', sage: 'female', shimmer: 'female, bright', verse: 'male',
};

/** Voice setup: a voice and style per character, a style for the whole show, and pronunciation fixes. */
export function VoicesScreen({ showId }: { showId: string }) {
  const [show, setShow] = useState<Show | null>(null);
  const [chars, setChars] = useState<Character[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [prons, setProns] = useState<Pronunciation[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [word, setWord] = useState('');
  const [respell, setRespell] = useState('');

  const refresh = async () => {
    const s = (await getShow(showId)) ?? null;
    setShow(s);
    const all = await listLinesForShow(showId);
    all.sort((a, b) => a.order - b.order);
    setLines(all);
    const counts = new Map<string, number>();
    for (const l of all) for (const c of l.characterIds) counts.set(c, (counts.get(c) ?? 0) + 1);
    const cs = await ensureVoices(showId, counts, all);
    setChars(cs.filter((c) => !c.isMe && counts.get(c.id)).sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0)));
    setProns(await listPronunciations(showId));
  };
  useEffect(() => { void refresh(); }, [showId]);

  if (!show) return <p class="muted">Loading…</p>;

  const countFor = (c: Character) => lines.filter((l) => l.characterIds.includes(c.id)).length;

  const setVoice = async (c: Character, patch: Partial<NonNullable<Character['voice']>>) => {
    const next = await updateCharacter(c.id, { voice: { ...c.voice!, ...patch } });
    setChars((cs) => cs.map((x) => (x.id === c.id ? next : x)));
  };

  const preview = async (c: Character) => {
    setError('');
    const sample = lines.find((l) => l.type === 'dialogue' && l.characterIds[0] === c.id && l.text.length > 25)
      ?? lines.find((l) => l.characterIds[0] === c.id);
    if (!sample) return;
    setBusy(c.id);
    try {
      const job = (await buildJob(sample, c, show, prons))!;
      const blob = await synthesizeJob(job);
      await saveAudio(job, blob);
      const audio = new Audio(URL.createObjectURL(blob));
      await audio.play();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section>
      <p><a href={`#/show/${encodeURIComponent(showId)}`}>← {show.title}</a></p>
      <h1>Voices</h1>
      {error && <p class="error">{error}</p>}

      <h2>Style for the whole show</h2>
      <textarea rows={3} value={show.voiceStyle ?? DEFAULT_SHOW_STYLE}
        onChange={async (e) => setShow(await updateShow(show.id, { voiceStyle: e.currentTarget.value }))} />
      <p class="muted small">Added to every character's voice. Changing it means lines are generated again.</p>

      <h2>Characters</h2>
      <label class="button secondaryb">Use the voices from a script file<input type="file" hidden onChange={async (e) => {
        const input = e.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        try {
          const n = await applyVoicesFromImport(showId, validateImport(JSON.parse(await file.text())));
          setError(''); setNotice(`Updated ${n} voices.`);
          await refresh();
        } catch (err) { setError(`Couldn't use that file: ${(err as Error).message}`); }
      }} /></label>
      {notice && <p role="status">{notice}</p>}
      <p class="muted small">Preview plays one of their lines (about a cent). Style is plain English, such as "gruff older man, slow".</p>
      <ul class="list">
        {chars.map((c) => (
          <li key={c.id} class="voicecard">
            <div class="row spread0">
              <strong>{c.name}</strong>
              <span class="muted small">{countFor(c)} lines</span>
            </div>
            <div class="row">
              <select value={c.voice?.voice} onChange={(e) => setVoice(c, { voice: e.currentTarget.value })}>
                {OPENAI_VOICES.map((v) => <option value={v}>{v} ({VOICE_LABELS[v] ?? ''})</option>)}
              </select>
              <button class="secondary" disabled={busy === c.id} onClick={() => preview(c)}>{busy === c.id ? '…' : '▶ Preview'}</button>
            </div>
            <input value={c.voice?.instructions ?? ''} placeholder="Style, e.g. hearty woman about fifty, dry humour"
              onChange={(e) => setVoice(c, { instructions: e.currentTarget.value })} />
          </li>
        ))}
      </ul>

      <h2>Pronunciation fixes</h2>
      <p class="muted small">If a voice says a word wrong, spell it how it should sound. Every line with that word is regenerated.</p>
      <ul class="list">
        {prons.map((p) => (
          <li key={p.id} class="row spread0 pad">
            <span>{p.word} → {p.respelling}</span>
            <button class="secondary" onClick={async () => { await deletePronunciation(p.id); await refresh(); }}>Remove</button>
          </li>
        ))}
      </ul>
      <form class="row" onSubmit={async (e) => {
        e.preventDefault();
        if (!word.trim() || !respell.trim()) return;
        await addPronunciation(showId, word, respell);
        setWord(''); setRespell('');
        await refresh();
      }}>
        <input value={word} onInput={(e) => setWord(e.currentTarget.value)} placeholder="Word, e.g. purty" />
        <input value={respell} onInput={(e) => setRespell(e.currentTarget.value)} placeholder="Say it as, e.g. pur-tee" />
        <button type="submit">Add</button>
      </form>
    </section>
  );
}
