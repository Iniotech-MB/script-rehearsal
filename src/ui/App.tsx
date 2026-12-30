import { useEffect, useState } from 'preact/hooks';
import { useRegisterSW } from 'virtual:pwa-register/preact';
import { ShowsScreen } from './ShowsScreen';
import { TodayScreen } from './TodayScreen';
import { PlanScreen } from './PlanScreen';
import { ShowScreen } from './ShowScreen';
import { SettingsScreen } from './SettingsScreen';
import { SceneScreen } from './SceneScreen';
import { PlayerScreen } from './PlayerScreen';
import { VoicesScreen } from './VoicesScreen';
import { ImportScreen } from './ImportScreen';
import { isNative } from '../platform';
import { getSetting, SETTING_KEYS } from '../db/repo';

/** Tiny hash router: #/ (today), #/shows, #/show/<id>, #/plan/<showId>, #/play/<sceneId>[/<bitId>], #/settings … */
type Route = { name: 'today' } | { name: 'plan'; id: string } | { name: 'shows' } | { name: 'show'; id: string } | { name: 'scene'; id: string } | { name: 'play'; id: string; bitId?: string } | { name: 'voices'; id: string } | { name: 'settings' } | { name: 'import' };

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/');
  if (parts[0] === 'show' && parts[1]) return { name: 'show', id: decodeURIComponent(parts[1]) };
  if (parts[0] === 'play' && parts[1]) return { name: 'play', id: decodeURIComponent(parts[1]), ...(parts[2] ? { bitId: decodeURIComponent(parts[2]) } : {}) };
  if (parts[0] === 'plan' && parts[1]) return { name: 'plan', id: decodeURIComponent(parts[1]) };
  if (parts[0] === 'shows') return { name: 'shows' };
  if (parts[0] === 'voices' && parts[1]) return { name: 'voices', id: decodeURIComponent(parts[1]) };
  if (parts[0] === 'scene' && parts[1]) return { name: 'scene', id: decodeURIComponent(parts[1]) };
  if (parts[0] === 'import') return { name: 'import' };
  if (parts[0] === 'settings') return { name: 'settings' };
  return { name: 'today' };
}

export function App() {
  const [route, setRoute] = useState<Route>(() => parse(location.hash));
  useEffect(() => {
    const on = () => setRoute(parse(location.hash));
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);

  return (
    <div class="app">
      <header class="topbar">
        <a href="#/" class="brand">Rehearse</a>
        <a href="#/shows" class="settingslink navshows">Shows</a>
        <a href="#/settings" class="settingslink">⚙︎ Settings</a>
      </header>
      {!isNative && <UpdateBanner />}
      {route.name !== 'settings' && <MissingKeyBanner />}
      <main>
        {route.name === 'today' && <TodayScreen />}
        {route.name === 'plan' && <PlanScreen showId={route.id} />}
        {route.name === 'shows' && <ShowsScreen />}
        {route.name === 'show' && <ShowScreen id={route.id} />}
        {route.name === 'scene' && <SceneScreen id={route.id} />}
        {route.name === 'play' && <PlayerScreen sceneId={route.id} bitId={route.bitId} />}
        {route.name === 'voices' && <VoicesScreen showId={route.id} />}
        {route.name === 'import' && <ImportScreen />}
        {route.name === 'settings' && <SettingsScreen />}
      </main>
    </div>
  );
}

/** Web only: the Android app is updated by installing a new APK, so it has no service worker. */
function UpdateBanner() {
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW();
  if (!needRefresh) return null;
  return (
    <div class="banner">
      A new version is ready. <button onClick={() => updateServiceWorker(true)}>Update</button>
    </div>
  );
}

/** Nudges towards Settings until the OpenAI key (needed for voices) is saved. */
function MissingKeyBanner() {
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    void getSetting(SETTING_KEYS.openaiApiKey, '').then((k) => setMissing(!k));
  });
  if (!missing) return null;
  return (
    <div class="banner">
      Add your OpenAI key in <a href="#/settings">Settings</a> so the other characters can speak.
    </div>
  );
}
