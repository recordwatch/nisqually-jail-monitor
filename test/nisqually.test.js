// Header checks and the drop guard. Result pages are built in the live page's
// shape (headers confirmed from a run log 2026-12-09) with made-up people, so
// these never touch ./data or the network.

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
    p.num, 'FIRST', `LAST${p.n}`, '', 'W', 'M', '12/03/2026', p.rel ?? '', ''])}</tr>`).join('');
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

function scrapeWith(n, rows, { env = {}, headers, extraCell, releaseRows = [], releaseHeaders, custodyPage2, edit = l => l } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nisqually-test-'));
  const log = Array.from({ length: n }, (_, i) => ({
    id: String(26000001 + i), bookingNumber: String(26000001 + i), name: `LAST${i + 1}, FIRST`,
    race: 'W', sex: 'M', bookedAt: '2026-12-03', schedRelease: null, charges: [], detailsCheckedAt: '2026-12-09T09:00:00',
    status: 'in_custody', firstSeen: '2026-12-03T20:47:00', releasedAt: null, officialReleaseDate: null,
    releaseSource: null, baseline: false,
  }));
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data/change_log.json'), JSON.stringify(edit(log)));
  fs.writeFileSync(path.join(dir, 'data/status.json'), JSON.stringify({ inCustody: n, lastUpdated: '2026-12-09T10:00:00' }));
  writePages(path.join(dir, 'custody'), rows, { headers, extraCell });
  if (custodyPage2 != null) fs.writeFileSync(path.join(dir, 'custody/page2.html'), custodyPage2);
  writePages(path.join(dir, 'releases'), releaseRows, { headers: releaseHeaders });
  fs.mkdirSync(path.join(dir, 'details'));
  // stdout and stderr both kept: a run that succeeds can still log an error.
  const run = spawnSync('node', ['scrape.js'], { cwd: ROOT, encoding: 'utf8',
    env: { ...process.env, DATA_DIR: path.join(dir, 'data'), CUSTODY_DIR: path.join(dir, 'custody'),
      RELEASES_DIR: path.join(dir, 'releases'), DETAIL_DIR: path.join(dir, 'details'), REFRESH_PER_RUN: '0',
      ALLOW_LARGE_DROP: '', ...env } });
  const after = JSON.parse(fs.readFileSync(path.join(dir, 'data/change_log.json'), 'utf8'));
  fs.rmSync(dir, { recursive: true, force: true });
  return { code: run.status, out: `${run.stdout}${run.stderr}`, rows: after.length, after,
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

const renamed = RESULT_HEADERS.map(h => (h === 'Booking #' ? 'Booking Number' : h));

test('roster headers renamed, reordered, added, missing or absent -> stops, nothing written', () => {
  for (const headers of [renamed, [RESULT_HEADERS[1], RESULT_HEADERS[0], ...RESULT_HEADERS.slice(2)],
    [...RESULT_HEADERS, 'Extra'], RESULT_HEADERS.slice(0, -1), []]) {
    const r = scrapeWith(5, people(1, 5), { headers });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /Roster: column headers changed/);
    assert.equal(r.released, 0);
  }
});

test('the old expected first header (blank) no longer matches: "View" is required', () => {
  const r = scrapeWith(5, people(1, 5), { headers: ['', ...RESULT_HEADERS.slice(1)] });
  assert.equal(r.code, 1, r.out);
});

test('an error page in place of roster page 2 -> stops, nothing released', () => {
  const r = scrapeWith(100, people(1, 100), { custodyPage2: '<html><body>Server Error in Application</body></html>' });
  assert.equal(r.code, 1, r.out);
  assert.equal(r.released, 0);
});

test('release list: good headers give the official date; changed headers fall back, run goes through', () => {
  const leavers = people(9, 10).map(p => ({ ...p, rel: '12/08/2026' }));
  const listOnly = [{ ...person(900), rel: '12/08/2026' }];
  const ok = scrapeWith(10, people(1, 8), { releaseRows: [...leavers, ...listOnly] });
  assert.equal(ok.code, 0, ok.out);
  const e = ok.after.find(x => x.id === '26000009');
  assert.equal(e.officialReleaseDate, '2026-12-08');
  assert.equal(e.releaseSource, 'official-date');
  assert.ok(ok.after.some(x => x.id === '26000900' && x.fromReleaseList));

  const bad = scrapeWith(10, people(1, 8), { releaseRows: [...leavers, ...listOnly], releaseHeaders: renamed });
  assert.equal(bad.code, 0, bad.out);
  assert.match(bad.out, /Releases: column headers changed/);
  const b = bad.after.find(x => x.id === '26000009');
  assert.equal(b.status, 'released');
  assert.equal(b.releaseSource, 'observed');
  assert.equal(b.officialReleaseDate, null);
  assert.ok(!bad.after.some(x => x.id === '26000900'));
});

test('guard: small roster, 5 of 8 leave -> goes through; 6 of 8 -> stops', () => {
  assert.equal(scrapeWith(8, people(1, 3)).released, 5);
  assert.equal(scrapeWith(8, people(1, 2)).code, 1);
});

test('empty roster -> stops', () => {
  assert.equal(scrapeWith(8, []).code, 1);
});

// ── Reappearance: a released booking listed again keeps its release ─────────

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
const releasedFirst = (extra = {}) => log => log.map((e, i) => i === 0 ? {
  ...e, status: 'released', releasedAt: '2026-12-08', officialReleaseDate: '2026-12-08', releaseSource: 'official-date', ...extra,
} : e);

test('reappearance: release undone, kept in releaseReversals, REAPPEARED logged, no duplicate', () => {
  const r = scrapeWith(3, people(1, 3), { edit: releasedFirst() });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.rows, 3);
  const e = r.after.find(x => x.id === person(1).num);
  assert.equal(e.status, 'in_custody');
  assert.equal(e.releasedAt, null);
  assert.equal(e.officialReleaseDate, null);
  assert.equal(e.releaseSource, null);
  assert.match(r.out, /REAPPEARED/);
  assert.equal(e.releaseReversals?.length, 1, 'no releaseReversals kept');
  assert.equal(e.releaseReversals[0].releasedAt, '2026-12-08');
  assert.equal(e.releaseReversals[0].officialReleaseDate, '2026-12-08');
  assert.equal(e.releaseReversals[0].releaseSource, 'official-date');
  assert.match(e.releaseReversals[0].reversedAt, ISO);
});

test('reappearance of an observed release (no official date yet): kept too', () => {
  const r = scrapeWith(3, people(1, 3), { edit: releasedFirst({ releasedAt: '2026-12-08T14:07:00', officialReleaseDate: null, releaseSource: 'observed' }) });
  const e = r.after.find(x => x.id === person(1).num);
  assert.equal(e.releaseReversals?.length, 1);
  assert.equal(e.releaseReversals[0].releasedAt, '2026-12-08T14:07:00');
  assert.equal(e.releaseReversals[0].releaseSource, 'observed');
});

test('reappearance a second time: earlier reversal kept, new one added after it', () => {
  const earlier = { releasedAt: '2026-12-05T10:00:00', officialReleaseDate: null, releaseSource: 'observed', reversedAt: '2026-12-05T11:00:00' };
  const r = scrapeWith(3, people(1, 3), { edit: releasedFirst({ releaseReversals: [earlier] }) });
  const e = r.after.find(x => x.id === person(1).num);
  assert.equal(e.releaseReversals?.length, 2);
  assert.deepEqual(e.releaseReversals[0], earlier);
  assert.equal(e.releaseReversals[1].releasedAt, '2026-12-08');
});

test('someone simply still in custody: no REAPPEARED line, no releaseReversals', () => {
  const r = scrapeWith(3, people(1, 3));
  assert.doesNotMatch(r.out, /REAPPEARED/);
  assert.ok(r.after.every(e => !e.releaseReversals));
});
