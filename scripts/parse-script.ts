// Dev-time: parse a script's extracted text into the app's import format.
// Usage: node scripts/parse-script.ts <script.txt> <config.json> <out.script.json>
// Inputs and outputs belong in private/ (gitignored). Never commit them.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseScriptText, type ParseConfig } from '../src/import/parseText.ts';

const [, , txt, cfgPath, out] = process.argv;
if (!txt || !cfgPath || !out) {
  console.error('Usage: node scripts/parse-script.ts <script.txt> <config.json> <out.script.json>');
  process.exit(1);
}
const cfgRaw = JSON.parse(readFileSync(cfgPath, 'utf8'));
const config: ParseConfig = {
  ...cfgRaw,
  startAfterLine: cfgRaw.startAfterLine ? new RegExp(cfgRaw.startAfterLine) : undefined,
};
const { script, report } = parseScriptText(readFileSync(txt, 'utf8'), config);
writeFileSync(out, JSON.stringify(script, null, 1));
console.log(JSON.stringify({ scenes: script.scenes.map((s) => `${s.title} (${s.lines.length})`), ...report }, null, 1));
