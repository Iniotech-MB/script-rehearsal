import { render } from 'preact';
import { App } from './ui/App';
import { requestPersistentStorage } from './db/db';
import './ui/styles.css';
import { startReminders } from './reminders';

render(<App />, document.getElementById('app')!);
void requestPersistentStorage();

void startReminders().catch((e) => console.warn('Reminders unavailable', e));
