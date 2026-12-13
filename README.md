# Script Rehearsal

A personal line-learning PWA for Android Chrome. The other characters' lines are read by
OpenAI `gpt-4o-mini-tts` voices, generated once and cached on the device.

## Privacy rule (licensed scripts)

Script text is supplied under the show's licence. **No script content ever goes in this repo**:
no PDFs, no extracted text, no parsed JSON, no backups. `.gitignore` blocks `private/`, `*.pdf`,
`*.script.json` and `*.backup.json`; keep working files in `private/`. Scripts reach the app only
by importing a file on the phone, and live only in the phone's IndexedDB.

The deployed app is just the empty app shell, so hosting it does not publish any script.

## Develop

    npm install
    npm run dev       # local dev server
    npm test          # data-layer tests (fake IndexedDB)
    npm run build     # type-check and build to dist/, with service worker and manifest

## Layout

- `src/db/schema.ts`: the data model and its rules (permanent IDs, timestamps, fractional order)
- `src/db/db.ts`: IndexedDB stores and indexes, versioned upgrades
- `src/db/repo.ts`: create, read and update functions used by the UI
- `src/db/backup.ts`: JSON export and import (the API key is never exported)
- `src/lib/hash.ts`: text hashing, pronunciation fixes, audio cache keys
- `src/ui/`: Preact screens
