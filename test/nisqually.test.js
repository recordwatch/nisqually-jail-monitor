// Header logging and the drop guard. Result pages are built in the same
// software's shape (Wahkiakum's copy of the EIS viewer, minus DOB) with
// made-up people, so these never touch ./data or the network. Nisqually's
// own live headers have not been seen yet (see RESULT_HEADERS).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseResults, resultHeaders, RESULT_HEADERS } from '../scrapers/nisqually.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE_SIZE = 40;

const th = hs => hs.map(h => `<th scope="col">${h ? `<a href="#">${h}</a>` : ''}</th>`).join('');
const td = cs => cs.map(c => `<td>${c}</td>`).join('');

const person = n => ({ n, num: String(26000000 + n) });
const people = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => person(from + i));

function resultsPage(rows, headers = RESULT_HEADERS, extraCell = false) {
  const body = rows.map(p => `<tr>${td([...(extraCell ? ['x'] : []), '<a href="/Home/BookingSearchDetail?index=0">View</a>',
    p.num, 'FIRST', `LAST${p.n}`, '', 'W', 'M', '12/03/2026', '', ''])}</tr>`).join('');
  return `<html><body><table class="table"><thead><tr>${th(headers)}</tr></thead><tbody>${body}</tbody></table></body></html>`;
}

// Writes page1.html, page2.html ... (40 rows each) into dir.
function writePages(dir, rows, opts) {
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0, page = 1; i < rows.length || page === 1; i += PAGE_SIZE, page++) {
    fs.writeFileSync(path.join(dir, `page${page}.html`), resultsPage(rows.slice(i, i + PAGE_SIZE), opts?.headers, opts?.extraCell));
  }
}

// ── Parser ───────────────────────────────────────────────────────────────────

test('results page: rows and headers read', () => {
  const html = resultsPage([person(1)]);
  assert.deepEqual(resultHeaders(html), RESULT_HEADERS);
  const [r] = parseResults(html);
  assert.equal(r.id, '26000001');
  assert.equal(r.name, 'LAST1, FIRST');
  assert.equal(r.bookedAt, '2026-12-03');
});

test('a column added before Booking # leaves no readable booking numbers', () => {
  assert.equal(parseResults(resultsPage([person(1)], RESULT_HEADERS, true)).length, 0);
});

// ── End to end: the real scrape.js against built pages in a temp DATA_DIR ────

function scrapeWith(n, rows, { env = {}, headers, extraCell } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nisqually-test-'));
  const log = Array.from({ length: n }, (_, i) => ({
    id: String(26000001 + i), bookingNumber: String(26000001 + i), name: `LAST${i + 1}, FIRST`,
    race: 'W', sex: 'M', bookedAt: '2026-12-03', schedRelease: null, charges: [], detailsCheckedAt: '2026-12-09T09:00:00',
    status: 'in_custody', firstSeen: '2026-12-03T20:47:00', releasedAt: null, officialReleaseDate: null,
    releaseSource: null, baseline: false,
  }));
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data/change_log.json'), JSON.stringify(log));
  fs.writeFileSync(path.join(dir, 'data/status.json'), JSON.stringify({ inCustody: n, lastUpdated: '2026-12-09T10:00:00' }));
  writePages(path.join(dir, 'custody'), rows, { headers, extraCell });
  writePages(path.join(dir, 'releases'), []);
  fs.mkdirSync(path.join(dir, 'details'));
  // stdout and stderr both kept: a run that succeeds can still log an error.
  const run = spawnSync('node', ['scrape.js'], { cwd: ROOT, encoding: 'utf8',
    env: { ...process.env, DATA_DIR: path.join(dir, 'data'), CUSTODY_DIR: path.join(dir, 'custody'),
      RELEASES_DIR: path.join(dir, 'releases'), DETAIL_DIR: path.join(dir, 'details'), REFRESH_PER_RUN: '0',
      ALLOW_LARGE_DROP: '', ...env } });
  const after = JSON.parse(fs.readFileSync(path.join(dir, 'data/change_log.json'), 'utf8'));
  fs.rmSync(dir, { recursive: true, force: true });
  return { code: run.status, out: `${run.stdout}${run.stderr}`, rows: after.length,
    released: after.filter(e => e.status === 'released').length };
}

test('guard: 10 of 100 leave -> goes through; 11 -> stops', () => {
  const ok = scrapeWith(100, people(1, 90));
  assert.equal(ok.code, 0, ok.out);
  assert.equal(ok.released, 10);
  const r = scrapeWith(100, people(1, 89));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /11 of the 100 in custody last run are missing/);
  assert.equal(r.released, 0);
});

test('guard: a page lost mid-paging (only page 1 of 3, 40 of 100) -> stops', () => {
  const r = scrapeWith(100, people(1, 40));
  assert.equal(r.code, 1, r.out);
  assert.equal(r.released, 0);
});

test('guard: 20 missing stops; allow_large_drop accepts it', () => {
  assert.equal(scrapeWith(100, people(1, 80)).code, 1);
  const ok = scrapeWith(100, people(1, 80), { env: { ALLOW_LARGE_DROP: '1' } });
  assert.equal(ok.code, 0, ok.out);
  assert.equal(ok.released, 20);
  assert.match(ok.out, /ALLOW_LARGE_DROP: accepting 20 of 100 missing/);
});

test('guard: 20 missing hidden by 20 junk new rows (head count flat) -> stops', () => {
  const r = scrapeWith(100, [...people(1, 80), ...people(501, 520)]);
  assert.equal(r.code, 1, r.out);
  assert.equal(r.rows, 100);
});

test('a column added before Booking # on every row -> stops, nothing released', () => {
  const r = scrapeWith(100, people(1, 100), { extraCell: true });
  assert.equal(r.code, 1, r.out);
  assert.equal(r.released, 0);
});

test('headers: logged every run; a difference is a warning only, run goes through', () => {
  const same = scrapeWith(5, people(1, 5));
  assert.equal(same.code, 0, same.out);
  assert.match(same.out, /Roster headers: \[""?,"Booking #"/);
  assert.doesNotMatch(same.out, /WARNING: Roster headers differ/);
  const diff = scrapeWith(5, people(1, 5), { headers: RESULT_HEADERS.map(h => (h === 'Booking #' ? 'Booking Number' : h)) });
  assert.equal(diff.code, 0, diff.out);
  assert.match(diff.out, /WARNING: Roster headers differ from expected/);
});

test('guard: small roster, 5 of 8 leave -> goes through; 6 of 8 -> stops', () => {
  assert.equal(scrapeWith(8, people(1, 3)).released, 5);
  assert.equal(scrapeWith(8, people(1, 2)).code, 1);
});

test('empty roster -> stops', () => {
  assert.equal(scrapeWith(8, []).code, 1);
});
