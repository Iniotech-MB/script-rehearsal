import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getDB } from '../db/db';
import { getSetting, getShow, listCharacters, listLines, listScenes, setSetting, SETTING_KEYS, updateShow } from '../db/repo';
import type { Character, Line, MyLinesMode, Scene, Show } from '../db/schema';
import { audioUrl, ensureVoices, estimateCostUsd, generateAll, jobsFor, MY_LINES_OPTIONS, myLinesMode, type SpeechJob } from '../voice/generate';
import { listLinesForShow } from '../db/repo';

type Mode = 'read' | 'hide' | 'letters' | 'cue';
const MODES: { id: Mode; label: string; help: string }[] = [
  { id: 'read', label: 'Read-through', help: 'Everything shown. Others speak, then a pause for your line.' },
  { id: 'hide', label: 'Hide my lines', help: 'Your lines are hidden until the pause ends or you tap them.' },
  { id: 'letters', label: 'First letters', help: 'Your lines show only first letters, e.g. "O w a b m".' },
  { id: 'cue', label: 'Cues only', help: 'Plays just the line before each of yours, then pauses.' },
];

function firstLetters(text: string): string {
  return text.split(/\s+/).map((w) => {
    const m = /[A-Za-z0-9]/.exec(w);
    if (!m) return w;
    const trail = /[,.!?;:]+$/.exec(w)?.[0] ?? '';
    return w.slice(0, m.index + 1) + trail;
  }).join(' ');
}

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

export function PlayerScreen({ sceneId }: { sceneId: string }) {
  const [scene, setScene] = useState<Scene | null>(null);
  const [show, setShow] = useState<Show | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [chars, setChars] = useState<Map<string, Character>>(new Map());
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [jobs, setJobs] = useState<SpeechJob[]>([]);
  const [ready, setReady] = useState(0);
  const [gen, setGen] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');

  const [mode, setMode] = useState<Mode>('hide');
  const [rate, setRate] = useState(1);
  const [pauseFactor, setPauseFactor] = useState(1.2);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [wpm, setWpm] = useState(150);

  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [waitingMe, setWaitingMe] = useState<{ ms: number; started: number } | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const runId = useRef(0);
  const tapResolve = useRef<(() => void) | null>(null);
  const lineEls = useRef(new Map<string, HTMLElement>());

  const load = async () => {
    const db = await getDB();
    const sc = (await db.get('scenes', sceneId)) ?? null;
    setScene(sc);
    if (!sc) return;
    const sh = (await getShow(sc.showId)) ?? null;
    setShow(sh);
    const ls = await listLines(sceneId);
    setLines(ls);
    const all = await listLinesForShow(sc.showId);
    const counts = new Map<string, number>();
    for (const l of all) for (const c of l.characterIds) counts.set(c, (counts.get(c) ?? 0) + 1);
    await ensureVoices(sc.showId, counts, all);
    setChars(new Map((await listCharacters(sc.showId)).map((c) => [c.id, c])));
    setScenes(await listScenes(sc.showId));
    if (sh) {
      const r = await jobsFor(sh, ls);
      setJobs(r.jobs);
      setReady(r.ready);
    }
  };

  useEffect(() => {
    void load();
    setIndex(0);
    setRevealed(new Set());
    void (async () => {
      setMode(await getSetting('playerMode', 'hide'));
      setRate(await getSetting(SETTING_KEYS.playbackRate, 1));
      setPauseFactor(await getSetting('pauseFactor', 1.2));
      setAutoAdvance(await getSetting('autoAdvance', true));
      setWpm(await getSetting(SETTING_KEYS.speakingRateWpm, 150));
    })();
    return () => stop();
  }, [sceneId]);

  useEffect(() => { if (audioRef.current) audioRef.current.playbackRate = rate; }, [rate]);

  const isMine = (l: Line) => l.characterIds.some((id) => chars.get(id)?.isMe);
  const mineCount = useMemo(() => lines.filter(isMine).length, [lines, chars]);
  const noMe = chars.size > 0 && ![...chars.values()].some((c) => c.isMe);

  // Keep the current line in view.
  useEffect(() => {
    const l = lines[index];
    if (l) lineEls.current.get(l.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [index, lines]);

  function stop() {
    runId.current++;
    audioRef.current?.pause();
    tapResolve.current?.();
    setPlaying(false);
    setWaitingMe(null);
  }

  const sleep = (ms: number, id: number) => new Promise<void>((res) => {
    const t = setTimeout(res, ms);
    tapResolve.current = () => { clearTimeout(t); res(); };
    if (id !== runId.current) { clearTimeout(t); res(); }
  });

  const waitForTap = () => new Promise<void>((res) => { tapResolve.current = res; });

  const playClip = async (url: string, id: number) => {
    const a = audioRef.current ?? (audioRef.current = new Audio());
    a.src = url;
    a.playbackRate = rate;
    await new Promise<void>((res) => {
      const done = () => { a.removeEventListener('ended', done); a.removeEventListener('error', done); res(); };
      a.addEventListener('ended', done);
      a.addEventListener('error', done);
      tapResolve.current = () => { a.pause(); done(); };
      a.play().catch(done);
      if (id !== runId.current) done();
    });
    URL.revokeObjectURL(url);
  };

  const play = async (from = index) => {
    stop();
    const id = ++runId.current;
    setPlaying(true);
    setError('');
    for (let i = from; i < lines.length; i++) {
      if (id !== runId.current) return;
      setIndex(i);
      const l = lines[i];
      if (l.type === 'stage_direction' || !l.characterIds.length) continue;

      const mine = show ? myLinesMode(show) : 'pause';
      if (isMine(l) && mine === 'play') {
        // My line in my voice, no pause.
        if (mode !== 'read') setRevealed((r) => new Set(r).add(l.id));
        const url = await audioUrl(l.id);
        if (url) await playClip(url, id);
        else await sleep(400, id);
        await sleep(250 / rate, id);
        continue;
      }

      if (isMine(l)) {
        const ms = Math.round((words(l.text) / wpm) * 60_000 * pauseFactor / rate) + 700;
        setWaitingMe({ ms, started: Date.now() });
        if (autoAdvance) await sleep(ms, id);
        else await waitForTap();
        setWaitingMe(null);
        if (id !== runId.current) return;
        if (mode !== 'read') setRevealed((r) => new Set(r).add(l.id));
        // Then hear it said, to check yourself.
        const url = mine === 'pause-play' ? await audioUrl(l.id) : null;
        if (url) await playClip(url, id);
        else if (mode !== 'read') await sleep(1200 / rate, id);
        await sleep(250 / rate, id);
        continue;
      }

      if (mode === 'cue' && !(lines.slice(i + 1).find((n) => n.type !== 'stage_direction' && n.characterIds.length) && isMine(lines.slice(i + 1).find((n) => n.type !== 'stage_direction' && n.characterIds.length)!))) {
        continue; // not a cue for me
      }
      const url = await audioUrl(l.id);
      if (url) await playClip(url, id);
      else await sleep(400, id);
      await sleep(250 / rate, id);
    }
    if (id === runId.current) setPlaying(false);
  };

  const generate = async () => {
    setError('');
    const ctrl = new AbortController();
    setGen({ done: 0, total: jobs.length });
    try {
      await generateAll(jobs, (done, total) => setGen({ done, total }), ctrl.signal);
    } catch (e) {
      setError((e as Error).message);
    }
    setGen(null);
    await load();
  };

  const saveSetting = (key: string, value: unknown) => void setSetting(key, value);

  if (!scene || !show) return <p class="muted">Loading…</p>;
  const idx = scenes.findIndex((s) => s.id === sceneId);
  const next = scenes[idx + 1];
  const hidden = (l: Line) => isMine(l) && (mode === 'hide' || mode === 'letters') && !revealed.has(l.id);

  return (
    <section class="player">
      <p><a href={`#/show/${encodeURIComponent(scene.showId)}`}>← {show.title}</a></p>
      <h1>{scene.title}</h1>

      {noMe && <p class="banner">Tick the part you play on the show page first, so the app knows which lines are yours.</p>}

      {jobs.length > 0 && (
        <div class="banner">
          {gen ? (
            <>Generating voices… {gen.done} of {gen.total}<progress max={gen.total} value={gen.done} /></>
          ) : (
            !show.castingReviewedAt ? (
              <>
                Before the first voices are made, check who sounds like what.
                <div class="row" style={{ marginTop: '8px' }}>
                  <a class="button" href={`#/voices/${encodeURIComponent(show.id)}`}>🎙 Review casting</a>
                </div>
              </>
            ) : (
            <>
              {jobs.length} lines in this scene need voices
              {ready ? ` (${ready} ready)` : ''}, about ${Math.max(0.01, estimateCostUsd(jobs)).toFixed(2)}.
              <div class="row" style={{ marginTop: '8px' }}>
                <button onClick={generate}>Generate this scene</button>
                <a href={`#/voices/${encodeURIComponent(show.id)}`}>Casting</a>
              </div>
            </>
            )
          )}
        </div>
      )}
      {error && <p class="error">{error}</p>}

      <div class="modes">
        {MODES.map((m) => (
          <button class={mode === m.id ? 'chip on' : 'chip'} onClick={() => { setMode(m.id); saveSetting('playerMode', m.id); setRevealed(new Set()); }}>{m.label}</button>
        ))}
      </div>
      <p class="muted small">{MODES.find((m) => m.id === mode)!.help} {mineCount} of your lines in this scene. Tap any line to start from there.</p>

      <ol class="script">
        {lines.map((l, i) => {
          const mine = isMine(l);
          const cls = `ln ln-${l.type}${mine ? ' mine' : ''}${i === index ? ' current' : ''}`;
          return (
            <li key={l.id} class={cls} ref={(el) => { if (el) lineEls.current.set(l.id, el); }}
              onClick={() => {
                if (hidden(l)) { setRevealed((r) => new Set(r).add(l.id)); if (playing) tapResolve.current?.(); return; }
                if (playing && i === index) { tapResolve.current?.(); return; }
                setIndex(i);
                if (playing) void play(i);
              }}>
              {l.type !== 'stage_direction' && (
                <div class="who">{l.characterIds.map((c) => chars.get(c)?.name ?? '?').join(' & ')}{l.type === 'song' ? ' ♪' : ''}</div>
              )}
              {l.direction && <div class="dir">({l.direction})</div>}
              <div class="txt">
                {l.type === 'stage_direction' ? `(${l.text})`
                  : hidden(l) ? (mode === 'letters' ? firstLetters(l.text) : <span class="hiddenline">Your line: tap to reveal</span>)
                  : l.text}
              </div>
              {i === index && waitingMe && mine && (
                <div class="waitbar" key={waitingMe.started}>
                  <div style={{ animationDuration: `${autoAdvance ? waitingMe.ms : 0}ms` }} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {next && <p><a href={`#/play/${encodeURIComponent(next.id)}`}>Next: {next.title} →</a></p>}

      <div class="controls">
        <div class="row">
          <button onClick={() => { stop(); setIndex(Math.max(0, index - 1)); }}>⏮</button>
          {playing ? <button onClick={stop}>⏸ Pause</button> : <button onClick={() => play()}>▶ Play</button>}
          <button onClick={() => { if (playing) tapResolve.current?.(); else setIndex(Math.min(lines.length - 1, index + 1)); }}>⏭</button>
          <button class="secondary" onClick={() => { stop(); setIndex(0); setRevealed(new Set()); }}>↺</button>
        </div>
        <div class="row small">
          <label>Speed <select value={String(rate)} onChange={(e) => { const v = Number(e.currentTarget.value); setRate(v); saveSetting(SETTING_KEYS.playbackRate, v); }}>
            {[0.75, 0.9, 1, 1.15, 1.3, 1.5].map((r) => <option value={String(r)}>{r}×</option>)}
          </select></label>
          <label>My pause <select value={String(pauseFactor)} onChange={(e) => { const v = Number(e.currentTarget.value); setPauseFactor(v); saveSetting('pauseFactor', v); }}>
            {[0.8, 1, 1.2, 1.5, 2, 3].map((r) => <option value={String(r)}>{r}×</option>)}
          </select></label>
          {show && <label>My lines <select value={myLinesMode(show)} onChange={async (e) => {
            const s = await updateShow(show.id, { myLines: e.currentTarget.value as MyLinesMode });
            setShow(s); const r = await jobsFor(s, lines); setJobs(r.jobs); setReady(r.ready);
          }}>
            {MY_LINES_OPTIONS.map((o) => <option value={o.id}>{o.label}</option>)}
          </select></label>}
          <label class="check"><input type="checkbox" checked={autoAdvance} onChange={(e) => { setAutoAdvance(e.currentTarget.checked); saveSetting('autoAdvance', e.currentTarget.checked); }} /> Auto-continue</label>
        </div>
      </div>
    </section>
  );
}
