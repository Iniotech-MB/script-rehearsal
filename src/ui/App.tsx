import { useEffect, useState } from 'preact/hooks';
import { useRegisterSW } from 'virtual:pwa-register/preact';
import { ShowsScreen } from './ShowsScreen';
import { ShowScreen } from './ShowScreen';
import { SettingsScreen } from './SettingsScreen';
import { SceneScreen } from './SceneScreen';
import { isNative } from '../platform';

/** Tiny hash router: #/ , #/show/<id> , #/scene/<id> , #/settings */
type Route = { name: 'shows' } | { name: 'show'; id: string } | { name: 'scene'; id: string } | { name: 'settings' };

function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/');
  if (parts[0] === 'show' && parts[1]) return { name: 'show', id: decodeURIComponent(parts[1]) };
  if (parts[0] === 'scene' && parts[1]) return { name: 'scene', id: decodeURIComponent(parts[1]) };
  if (parts[0] === 'settings') return { name: 'settings' };
  return { name: 'shows' };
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
        <a href="#/settings" class="iconlink" aria-label="Settings">⚙︎</a>
      </header>
      {!isNative && <UpdateBanner />}
      <main>
        {route.name === 'shows' && <ShowsScreen />}
        {route.name === 'show' && <ShowScreen id={route.id} />}
        {route.name === 'scene' && <SceneScreen id={route.id} />}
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
