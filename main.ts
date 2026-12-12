// Token Launch Radar entry point (Node 22.18+, standard library only).
//
// Reads the sealed snapshot (/input/snapshot.json in the grader, or
// --input <file|dir> locally), scores every pre-token protocol with the
// peer-calibrated model in lib/model.ts, and writes to /output (or
// MAKEFUN_OUTPUT_DIR / --output locally):
//   board.json    ranked rows: rank, slug, implied value, farm steps
//   data.js       the same board plus live-token evidence for the page
//   dashboard/    index.html + app.css + app.js, copied from this repo
//   screenshots/  the three dashboard screenshots, copied from this repo
//   dossier.json  buildDossier output over dashboard/ + screenshots/
// The run is deterministic: same snapshot in, same bytes out, twice over.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}; pass --input <snapshot.json|directory>\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: board would be refused: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(
  join(out, 'board.json'),
  `${JSON.stringify({
    competition: 'token-radar-01',
    model_version: radar.model_version,
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    counts: radar.counts,
    disclaimer:
      'Implied values are model estimates from the snapshot figures, not prices and not a prediction that a token will launch. Nothing here is financial advice.',
    rows: board,
  })}\n`,
);
writeFileSync(join(out, 'data.js'), dataScript(radar));

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dash = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images; hand in 3 (board, detail, filtered)\n`);
  process.exit(1);
}

// Dossier last: it is rebuilt from /output and compared byte for byte.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

const top = board[0]!;
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} watchlist, ` +
    `${board.length} rows ranked (${radar.counts.above_floor} above-floor finds, ${radar.counts.early} early), ` +
    `${radar.counts.set_aside} derivative pre-token set aside, ${radar.counts.live_total} live tokens as evidence\n` +
    `token radar: #1 ${top.name} implied $${top.implied_value_usd.toLocaleString('en-US')} on TVL $${top.tvl_usd.toLocaleString('en-US')}\n` +
    `token radar: wrote board.json, data.js, dashboard (${dash.length} files), screenshots (${shots.length}) and dossier.json to ${out}\n`,
);
