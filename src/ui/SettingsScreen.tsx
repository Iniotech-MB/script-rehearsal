import { useEffect, useState } from 'preact/hooks';
import { getSetting, setSetting, SETTING_KEYS } from '../db/repo';
import { backupFileName, exportBackup, importBackup, type Backup } from '../db/backup';

export function SettingsScreen() {
  const [apiKey, setApiKey] = useState('');
  const [claudeKey, setClaudeKey] = useState('');
  const [wpm, setWpm] = useState(150);
  const [status, setStatus] = useState('');
  const [withAudio, setWithAudio] = useState(false);
  const [usage, setUsage] = useState('');

  useEffect(() => {
    void (async () => {
      setApiKey(await getSetting(SETTING_KEYS.openaiApiKey, ''));
      setClaudeKey(await getSetting(SETTING_KEYS.anthropicApiKey, ''));
      setWpm(await getSetting(SETTING_KEYS.speakingRateWpm, 150));
      const est = await navigator.storage?.estimate?.();
      if (est?.usage !== undefined) setUsage(`${(est.usage / 1e6).toFixed(1)} MB used on this device`);
    })();
  }, []);

  const save = async (e: Event) => {
    e.preventDefault();
    await setSetting(SETTING_KEYS.openaiApiKey, apiKey.trim());
    await setSetting(SETTING_KEYS.anthropicApiKey, claudeKey.trim());
    await setSetting(SETTING_KEYS.speakingRateWpm, wpm);
    setStatus('Saved on this phone.');
  };

  const doExport = async () => {
    const backup = await exportBackup({ includeAudio: withAudio });
    const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = backupFileName();
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    setStatus('Backup downloaded. It contains your script, so keep it private.');
  };

  const doImport = async (e: Event) => {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text()) as Backup;
      const { records } = await importBackup(backup, 'merge');
      setStatus(`Restored ${records} records.`);
    } catch (err) {
      setStatus(`Import failed: ${(err as Error).message}`);
    }
  };

  return (
    <section>
      <h1>Settings</h1>
      <form onSubmit={save} class="stack">
        <h2>API keys</h2>
        <p class="muted">Keys are stored only on this phone and are never included in backups.</p>
        <label>
          OpenAI API key (voices only)
          <input type="password" autocomplete="off" value={apiKey} onInput={(e) => setApiKey(e.currentTarget.value)} placeholder="sk-proj-…" />
          <small class="muted">Used only to generate the other characters' voices. Use a restricted project key with a monthly budget.</small>
        </label>
        <label>
          Claude (Anthropic) API key, optional
          <input type="password" autocomplete="off" value={claudeKey} onInput={(e) => setClaudeKey(e.currentTarget.value)} placeholder="sk-ant-…" />
          <small class="muted">Not used yet. Kept for later features such as reading new scripts in the app.</small>
        </label>
        <h2>Rehearsal</h2>
        <label>
          My speaking rate (words per minute)
          <input type="number" min={80} max={250} value={wpm} onInput={(e) => setWpm(Number(e.currentTarget.value))} />
          <small class="muted">Sizes the silent gaps for your lines in pocket mode.</small>
        </label>
        <button type="submit">Save</button>
      </form>

      <h2>Backup</h2>
      <label class="check"><input type="checkbox" checked={withAudio} onChange={(e) => setWithAudio(e.currentTarget.checked)} /> Include generated audio (large file)</label>
      <div class="row">
        <button onClick={doExport}>Export backup</button>
        <label class="button">Import backup<input type="file" accept="application/json,.json" hidden onChange={doImport} /></label>
      </div>
      {usage && <p class="muted">{usage}</p>}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
