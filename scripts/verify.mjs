#!/usr/bin/env node
/**
 * One command to check a change: `npm run verify`.
 *
 *   1. unit suite          (npm test)
 *   2. i18n check          (npm run i18n:check)
 *   3. build + e2e files   (only the e2e files related to what changed
 *                           against the base ref; see E2E_MAP)
 *
 * Flags: --all-e2e  run every e2e file
 *        --no-e2e   skip the build and e2e step
 *        --base=<ref>  compare against <ref> (default origin/main)
 *
 * PLAYWRIGHT_BROWSERS_PATH is passed through if set. Prints a summary table
 * with wall times and exits non-zero if any step failed.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const base = (args.find((a) => a.startsWith('--base=')) || '--base=origin/main').slice(7);

// Source area (regex on a repo-relative path) -> e2e files it can break.
// `pages` and `flows` visit every route, so any other change under src/ gets
// them as the catch-all. Keep this list short and explicit.
const ALL = 'all';
const E2E_MAP = [
  [/^src\/(components\/exercises\/|routes\/Exercise|lib\/(exercise|workout-notation|note))/, ['exercise-picker', 'exercise-note', 'exercise-paste', 'pages', 'flows']],
  [/^docs\/notation\.md$/, ['exercise-note', 'exercise-paste']],
  [/^src\/(components\/diary\/|routes\/(Diary|WorkoutEditor))/, ['diary-logging', 'diary-supersets-nav', 'pages', 'flows']],
  [/^src\/(components\/programs\/|routes\/Program)/, ['programs-editor', 'pages', 'flows']],
  [/^src\/components\/progress-photos\//, ['photo-compare', 'pages', 'flows']],
  [/^src\/routes\/(Login|Wizard|NativeSetup|ForgotPassword|ResetPassword|AcceptInvite)/, ['public', 'wizard-steps', 'accept-invite', 'pages']],
  // Everything shared: the server, the app shell, the harness, build config.
  [/^(server\/|e2e\/(harness|seed)\.mjs$|src\/(App\.svelte|main\.js|styles\/|i18n\/)|vite\.config|package(-lock)?\.json$)/, [ALL]],
  [/^e2e\/([^/]+)\.e2e\.mjs$/, (m) => [m[1]]],
  [/^src\//, ['pages', 'flows']],
];

const sh = (cmd, a, opts = {}) => spawnSync(cmd, a, { encoding: 'utf8', ...opts });
const git = (...a) => sh('git', a).stdout.trim().split('\n').filter(Boolean);

function changedFiles() {
  const mb = git('merge-base', base, 'HEAD')[0] || base;
  // Committed since the base, uncommitted, and untracked.
  return [...new Set([...git('diff', '--name-only', mb), ...git('ls-files', '-o', '--exclude-standard')])];
}

const allE2e = () => readdirSync('e2e').filter((f) => f.endsWith('.e2e.mjs')).map((f) => f.replace('.e2e.mjs', '')).sort();

function pickE2e(files) {
  const known = new Set(allE2e());
  const out = new Set();
  for (const f of files) {
    for (const [re, target] of E2E_MAP) {
      const m = re.exec(f);
      if (!m) continue;
      const names = typeof target === 'function' ? target(m) : target;
      for (const n of names) {
        if (n === ALL) allE2e().forEach((x) => out.add(x));
        else if (known.has(n)) out.add(n);
      }
      break; // first matching area wins
    }
  }
  return [...out].sort();
}

const results = [];
function step(name, cmd, cmdArgs) {
  const t0 = Date.now();
  console.log(`\n== ${name}: ${cmd} ${cmdArgs.join(' ')}`);
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', env: process.env });
  const secs = (Date.now() - t0) / 1000;
  results.push({ name, secs, ok: r.status === 0 });
  return r.status === 0;
}

const load = () => loadavg().map((n) => n.toFixed(2)).join(' ');
const startLoad = load();
const files = changedFiles();
const e2e = flag('--all-e2e') ? allE2e() : flag('--no-e2e') ? [] : pickE2e(files);
console.log(`base ${base}: ${files.length} changed file(s); e2e: ${e2e.length ? e2e.join(', ') : 'none'}`);

step('unit', 'npm', ['test']);
step('i18n', 'npm', ['run', 'i18n:check']);
if (e2e.length) {
  // e2e serves dist/, so it needs a fresh build.
  if (step('build', 'npm', ['run', 'build'])) {
    step(`e2e (${e2e.length})`, process.execPath, ['--test', '--test-concurrency=1', ...e2e.map((n) => `e2e/${n}.e2e.mjs`)]);
  }
}

console.log('\n step            time     result');
for (const r of results) console.log(` ${r.name.padEnd(15)} ${(r.secs.toFixed(1) + 's').padStart(7)}  ${r.ok ? 'ok' : 'FAIL'}`);
console.log(` total ${results.reduce((s, r) => s + r.secs, 0).toFixed(1)}s, load average ${startLoad} at start, ${load()} at end (${cpus().length} cores)`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
