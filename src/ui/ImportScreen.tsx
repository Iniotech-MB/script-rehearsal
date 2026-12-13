import { useRef, useState } from 'preact/hooks';
import { getSetting, SETTING_KEYS } from '../db/repo';
import { pdfPages, textPages } from '../import/pdfText';
import { estimateImportCost, runClaudeImport, type ImportProgress } from '../import/claudeImport';
import { importScriptAsNewShow, validateImport } from '../import/importScript';

/**
 * Import any script: a PDF or text file is read on the phone, then Claude (with the user's
 * own Anthropic key) works out the scenes, lines and characters. A prepared .json script
 * file is imported directly with no AI.
 */
export function ImportScreen() {
  const [fileName, setFileName] = useState('');
  const [pages, setPages] = useState<string[] | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const abort = useRef<AbortController | null>(null);

  const pick = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setError(''); setPages(null); setFileName(file.name);
    try {
      const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
      const isPdf = String.fromCharCode(...head) === '%PDF-';
      if (isPdf) {
        setStatus('Reading the PDF on your phone…');
        const p = await pdfPages(await file.arrayBuffer());
        const chars = p.reduce((n, x) => n + x.length, 0);
        if (chars / Math.max(1, p.length) < 150) {
          throw new Error('This PDF looks like scanned page images with no text in it, so it can\'t be read yet. A PDF with selectable text works.');
        }
        setPages(p);
      } else {
        const text = await file.text();
        const trimmed = text.trimStart();
        if (trimmed.startsWith('{')) {
          // A prepared script file: no AI needed.
          setStatus('Importing script file…');
          const show = await importScriptAsNewShow(validateImport(JSON.parse(text)));
          location.hash = `#/show/${encodeURIComponent(show.id)}`;
          return;
        }
        setPages(textPages(text));
      }
      setStatus('');
    } catch (err) {
      setStatus('');
      setError((err as Error).message);
    }
  };

  const start = async () => {
    if (!pages) return;
    setError('');
    const key = await getSetting(SETTING_KEYS.anthropicApiKey, '');
    if (!key) { setError('Add your Claude (Anthropic) API key in Settings first.'); return; }
    abort.current = new AbortController();
    try {
      const script = await runClaudeImport(pages, key, setProgress, abort.current.signal);
      setStatus('Saving…');
      const show = await importScriptAsNewShow(script);
      location.hash = `#/show/${encodeURIComponent(show.id)}`;
    } catch (err) {
      const e = err as Error & { status?: number };
      setError(e.status === 401 ? 'Anthropic rejected the API key. Check it in Settings.'
        : e.name === 'AbortError' || abort.current?.signal.aborted ? 'Import cancelled.'
        : `Import failed: ${e.message}`);
      setProgress(null);
    }
  };

  const est = pages ? estimateImportCost(pages) : null;

  return (
    <section>
      <p><a href="#/">← Shows</a></p>
      <h1>Import a script</h1>
      <p class="muted">Pick the script PDF (or a text file). The text is read on your phone, then sent to Claude with your Anthropic key to work out the scenes, who says each line, songs and stage directions, and a voice for each character. You can check and fix everything afterwards.</p>
      {!progress && (
        <label class="button">Choose script PDF<input type="file" hidden onChange={pick} /></label>
      )}
      {status && <p role="status">{status}</p>}
      {error && <p class="error">{error}</p>}

      {pages && est && !progress && (
        <div class="banner">
          <strong>{fileName}</strong>: {pages.length} pages.
          <p>Reading it with Claude takes a few minutes and costs about <strong>${est.usd.toFixed(2)}</strong> on your Anthropic account. You only do this once per script.</p>
          <div class="row">
            <button onClick={start}>Read the script</button>
            <button class="secondary" onClick={() => { setPages(null); setFileName(''); }}>Cancel</button>
          </div>
        </div>
      )}

      {progress && (
        <div class="banner">
          {progress.stage === 'cast' && <p>Finding the title and characters…</p>}
          {progress.stage === 'lines' && <p>Reading the script: section {progress.done} of {progress.total}…</p>}
          {progress.stage === 'done' && <p>Saving the show…</p>}
          <progress max={progress.total + 1} value={progress.stage === 'cast' ? 0 : progress.done + 1} />
          <p class="muted small">Spent so far: ${progress.costUsd.toFixed(2)}. Keep the app open until it finishes.</p>
          <button class="secondary" onClick={() => abort.current?.abort()}>Stop</button>
        </div>
      )}
    </section>
  );
}
