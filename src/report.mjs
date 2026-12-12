// Output formats: text table, JSON, GitHub Actions annotations + step summary.
import { appendFileSync } from 'node:fs';
import { VERSION } from './fetch.mjs';

const num = (n) => (n == null ? '-' : String(n));

export function formatText(rows, summary) {
  const w = Math.max(8, ...rows.map((r) => r.verdict.length));
  const lines = rows.map((r) => {
    const stats = r.mainWords === null && r.hiddenWords === null ? '' : '  main=' + num(r.mainWords) + ' hidden=' + num(r.hiddenWords);
    const extra = r.finalUrl ? '  -> ' + r.finalUrl : '';
    let line = r.verdict.padEnd(w) + ' ' + r.page + stats + extra + (r.reason ? '  ' + r.reason : '');
    const more = (r.findings || []).filter((f) => f.code !== r.verdict && f.severity !== 'info');
    for (const f of more) line += '\n' + ' '.repeat(w + 1) + '+ ' + f.code + ': ' + f.message;
    return line;
  });
  lines.push('', summary.pages + ' page' + (summary.pages === 1 ? '' : 's') + ': ' + summary.ok + ' ok, ' + summary.warnings + ' warning' + (summary.warnings === 1 ? '' : 's') + ', ' + summary.errors + ' failing' + (summary.capped ? ' (stopped at --max-pages; more pages exist)' : ''));
  return lines.join('\n');
}

export function formatJson(rows, summary, failed) {
  return JSON.stringify({ tool: 'next-suspense-audit', version: VERSION, failed, summary, pages: rows }, null, 2);
}

const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/** ::error / ::warning workflow commands, one per failing or warning finding. */
export function annotations(rows) {
  const out = [];
  for (const r of rows) for (const f of r.findings || []) {
    if (f.severity === 'info') continue;
    out.push('::' + (f.severity === 'error' ? 'error' : 'warning') + ' title=' + esc('next-suspense-audit ' + f.code).replace(/,/g, '%2C').replace(/:/g, '%3A') + '::' + esc(r.page + ': ' + f.message));
  }
  return out;
}

export function stepSummary(rows, summary) {
  const e = (s) => String(s).replace(/\|/g, '\\|');
  const lines = ['### next-suspense-audit', '', summary.pages + ' pages: ' + summary.ok + ' ok, ' + summary.warnings + ' warnings, ' + summary.errors + ' failing', '', '| Verdict | Page | main words | hidden words | Details |', '|---|---|---:|---:|---|'];
  for (const r of rows) lines.push('| ' + r.verdict + ' | ' + e(r.page) + ' | ' + num(r.mainWords) + ' | ' + num(r.hiddenWords) + ' | ' + e(r.reason || '') + ' |');
  return lines.join('\n') + '\n';
}

export function writeStepSummary(rows, summary, file = process.env.GITHUB_STEP_SUMMARY) {
  if (!file) return false;
  try { appendFileSync(file, stepSummary(rows, summary)); return true; } catch { return false; }
}
