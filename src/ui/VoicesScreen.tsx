import { useEffect, useState } from 'preact/hooks';
import {
  addPronunciation, deletePronunciation, getShow, listLinesForShow, listPronunciations, updateCharacter, updateShow,
} from '../db/repo';
import type { Character, Line, Pronunciation, Show } from '../db/schema';
import {
  buildJob, DEFAULT_SHOW_STYLE, ensureVoices, estimateCostUsd, generateAll, saveAudio, showJobs, synthesizeJob, type SpeechJob, MY_LINES_OPTIONS, myLinesMode } from '../voice/generate';
import { VOICE_NOTES, voicesFor } from '../voice/openai';
import { applyVoicesFromImport, validateImport } from '../import/importScript';
import { estimateRecastCost, recastFromScript, type RecastInput } from '../import/claudeImport';
import { getSetting, SETTING_KEYS } from '../db/repo';
import { OPENAI_TTS_MODEL } from '../voice/openai';
import type { MyLinesMode } from '../db/schema';

type Gender = NonNullable<Character['gender']>;
const GENDERS: { id: Gender; label: string }[] = [
  { id: 'female', label: 'Female' }, { id: 'male', label: 'Male' }, { id: 'group', label: 'Group' },
];

/**
 * Casting review: every character with their gender, voice, style and line count. Nothing is
 * generated here until the user taps Generate at the bottom; Preview costs about a cent.
 */
export function VoicesScreen({ showId }: { showId: string }) {
  const [show, setShow] = useState<Show | null>(null);
  const [chars, setChars] = useState<Character[]>([]);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [lines, setLines] = useState<Line[]>([]);
  const [prons, setProns] = useState<Pronunciation[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [word, setWord] = useState('');
  const [respell, setRespell] = useState('');
  const [pending, setPending] = useState<{ jobs: SpeechJob[]; ready: number } | null>(null);
  const [gen, setGen] = useState<{ done: number; total: number } | null>(null);

  const refresh = async () => {
    const s = (await getShow(showId)) ?? null;
    setShow(s);
    const all = await listLinesForShow(showId);
    setLines(all);
    const c = new Map<string, number>();
    for (const l of all) for (const id of l.characterIds) c.set(id, (c.get(id) ?? 0) + 1);
    setCounts(c);
    const cs = await ensureVoices(showId, c, all);
    setChars(cs.filter((x) => c.get(x.id)).sort((a, b) => Number(b.isMe) - Number(a.isMe) || (c.get(b.id) ?? 0) - (c.get(a.id) ?? 0)));
    setProns(await listPronunciations(showId));
    if (s) setPending(await showJobs(s));
  };
  useEffect(() => { void refresh(); }, [showId]);

  if (!show) return <p class="muted">Loading…</p>;

  const replace = (next: Character) => setChars((cs) => cs.map((x) => (x.id === next.id ? next : x)));

  const setVoice = async (c: Character, patch: Partial<NonNullable<Character['voice']>>) => {
    replace(await updateCharacter(c.id, { voice: { ...c.voice!, ...patch } }));
    setPending(await showJobs(show));
  };

  const setGender = async (c: Character, gender: Gender) => {
    const allowed = voicesFor(gender);
    const voice = c.voice && allowed.includes(c.voice.voice) ? c.voice : { ...c.voice!, voice: allowed[0] };
    replace(await updateCharacter(c.id, { gender, voice }));
    setPending(await showJobs(show));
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
      await new Audio(URL.createObjectURL(blob)).play();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const generateShow = async () => {
    if (!pending?.jobs.length) return;
    setError('');
    await updateShow(show.id, { castingReviewedAt: Date.now() });
    setGen({ done: 0, total: pending.jobs.length });
    try {
      await generateAll(pending.jobs, (done, total) => setGen({ done, total }));
      setNotice('All voices generated. Rehearsal now works offline.');
    } catch (e) {
      setError((e as Error).message);
    }
    setGen(null);
    await refresh();
  };

  const recastInput = (): RecastInput => {
    const sorted = [...lines].sort((a, b) => a.order - b.order);
    const directions = sorted.filter((l) => l.type === 'stage_direction');
    return {
      title: show.title,
      opening: directions.slice(0, 8).map((l) => l.text).join('\n').slice(0, 2500),
      characters: chars.map((c) => {
        const tags = [c.name.toUpperCase(), ...c.aliases.map((a) => a.toUpperCase())];
        return {
          name: c.name,
          tags: c.aliases,
          lineCount: counts.get(c.id) ?? 0,
          mentions: directions.filter((l) => tags.some((t) => l.text.includes(t))).slice(0, 4).map((l) => l.text.slice(0, 300)),
          samples: sorted.filter((l) => l.type === 'dialogue' && l.characterIds.includes(c.id))
            .sort((a, b) => b.text.length - a.text.length).slice(0, 4).map((l) => l.text.slice(0, 220)),
        };
      }),
    };
  };

  const recast = async () => {
    setError(''); setNotice('');
    const key = await getSetting(SETTING_KEYS.anthropicApiKey, '');
    if (!key) { setError('Add your Claude (Anthropic) API key in Settings first.'); return; }
    setBusy('recast');
    try {
      const { data, usd } = await recastFromScript(recastInput(), key);
      const byName = new Map(data.characters.map((c) => [c.name.toLowerCase(), c]));
      for (const c of chars) {
        const r = byName.get(c.name.toLowerCase());
        if (!r) continue;
        await updateCharacter(c.id, {
          gender: r.gender,
          voice: { provider: 'openai', model: c.voice?.model ?? OPENAI_TTS_MODEL, voice: r.voice, instructions: r.style },
        });
      }
      if (data.show_style) await updateShow(show.id, { voiceStyle: data.show_style });
      setNotice(`Casting filled in from the script (cost $${usd.toFixed(2)}). Check it, then preview.`);
      await refresh();
    } catch (e) {
      setError(`Couldn't fill in casting: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const approve = async () => {
    setShow(await updateShow(show.id, { castingReviewedAt: Date.now() }));
    setNotice('Casting saved. Each scene will ask before generating its voices.');
  };

  return (
    <section class="player">
      <p><a href={`#/show/${encodeURIComponent(showId)}`}>← {show.title}</a></p>
      <h1>Casting</h1>
      <p class="muted">Check each character's voice before anything is generated. Preview plays one of their lines (about a cent). Nothing else costs money until you tap Generate.</p>
      {error && <p class="error">{error}</p>}
      {notice && <p role="status" class="banner">{notice}</p>}

      <button class="secondaryb" disabled={busy === 'recast'} onClick={recast}>
        {busy === 'recast' ? 'Reading the script…' : `✨ Fill in casting from the script (about $${Math.max(0.01, chars.length ? estimateRecastCost(recastInput()) : 0).toFixed(2)})`}
      </button>
      <details><summary class="muted small">More options</summary>
      <label class="button secondaryb">Reset voices from a script file<input type="file" hidden onChange={async (e) => {
        const input = e.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        try {
          const n = await applyVoicesFromImport(showId, validateImport(JSON.parse(await file.text())));
          setError(''); setNotice(`Updated ${n} voices from ${file.name}.`);
          await refresh();
        } catch (err) { setError(`Couldn't use that file: ${(err as Error).message}`); }
      }} /></label>
      </details>

      <ul class="list">
        {chars.map((c) => {
          const allowed = voicesFor(c.gender);
          const options = c.voice && !allowed.includes(c.voice.voice) ? [c.voice.voice, ...allowed] : allowed;
          return (
            <li key={c.id} class="voicecard">
              <div class="row spread0">
                <strong>{c.name}{c.isMe && <span class="tag">Your part</span>}</strong>
                <span class="muted small">{counts.get(c.id) ?? 0} lines</span>
              </div>
              {c.isMe && (
                <label class="small muted">At my lines
                  <select value={myLinesMode(show)} onChange={async (e) => {
                    const s = await updateShow(show.id, { myLines: e.currentTarget.value as MyLinesMode });
                    setShow(s); setPending(await showJobs(s));
                  }}>
                    {MY_LINES_OPTIONS.map((o) => <option value={o.id}>{o.label}</option>)}
                  </select>
                </label>
              )}
              <div class="chips">
                {GENDERS.map((g) => (
                  <button type="button" class={c.gender === g.id ? 'chip on' : 'chip'} onClick={() => setGender(c, g.id)}>{g.label}</button>
                ))}
              </div>
              <label class="small muted">Voice
                <select value={c.voice?.voice} onChange={(e) => setVoice(c, { voice: e.currentTarget.value })}>
                  {options.map((v) => <option value={v}>{v} ({VOICE_NOTES[v] ?? ''})</option>)}
                </select>
              </label>
              <label class="small muted">Style
                <textarea rows={2} value={c.voice?.instructions ?? ''} placeholder="e.g. hearty woman about fifty, dry humour"
                  onChange={(e) => setVoice(c, { instructions: e.currentTarget.value })} />
              </label>
              <button class="secondary" disabled={busy === c.id} onClick={() => preview(c)}>{busy === c.id ? 'Playing…' : '▶ Preview a line'}</button>
            </li>
          );
        })}
      </ul>

      <h2>Style for the whole show</h2>
      <textarea rows={3} value={show.voiceStyle ?? DEFAULT_SHOW_STYLE}
        onChange={async (e) => { setShow(await updateShow(show.id, { voiceStyle: e.currentTarget.value })); setPending(await showJobs(show)); }} />
      <p class="muted small">Added to every character's voice, for accent and period.</p>

      <h2>Pronunciation fixes</h2>
      <p class="muted small">If a voice says a word wrong, spell it how it should sound. Lines with that word are made again next time you generate.</p>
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

      <div class="controls">
        {gen ? (
          <div>Generating… {gen.done} of {gen.total}<progress max={gen.total} value={gen.done} /></div>
        ) : pending && pending.jobs.length ? (
          <>
            <div class="small center">{pending.jobs.length} lines to generate for the whole show, about ${Math.max(0.01, estimateCostUsd(pending.jobs)).toFixed(2)}{pending.ready ? `. ${pending.ready} already done.` : '.'}</div>
            <div class="row">
              <button onClick={generateShow}>Happy with these: generate all</button>
              <button class="secondary" onClick={approve}>Save, generate per scene</button>
            </div>
          </>
        ) : pending ? (
          <div class="small center">All voices are generated.</div>
        ) : null}
      </div>
    </section>
  );
}
