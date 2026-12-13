import { render } from 'preact';
import { App } from './ui/App';
import { requestPersistentStorage } from './db/db';
import './ui/styles.css';

render(<App />, document.getElementById('app')!);
void requestPersistentStorage();
