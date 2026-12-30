/**
 * Browser test of the validator page for a registry with measured service: a local server serves the built dist at /demo/ and a mock
 * JSON-RPC endpoint answers with what a private test network answered (test/fixtures/measured-service.json). No keys, no transactions, no live network.
 *
 * Firefox and Chromium, desktop and narrow: a current result, an older one, no election yet, a failing read after a good one, a network
 * without stake election, and an older kind of registry (the views revert; the page stays as it was). On the new kind every other
 * contract call reverts, so the page cannot lean on the older reads.
 *
 * Run, after `npm run build`: PLAYWRIGHT_MODULE=<playwright-core> npx tsx e2e/pos-quality.ts
 * For a release build, set VITE_EVM_CHAIN_ID to the chain ID used at build time.
 * With SCREENSHOTS=<directory> it also saves a screenshot of each case.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseTuple, type AbiType } from '../src/pos/abi.js';
import { FN, POS_TAG, type FnName } from '../src/pos/contracts.js';
import { NETWORK, trustHistory } from '../test/trust-mock.js';
import { answer, capped, encodeOut, fixture, QUALITY_READS, selectorFor, withApplicants, type Fixture, type V } from '../test/quality-mock.js';

const ZERO = `0x${'0'.repeat(64)}`;
const ZERO_ADDR = `0x${'0'.repeat(40)}`;
function zeroValue(t: AbiType): V {
  switch (t.kind) {
    case 'uint': case 'int': return 0n;
    case 'bool': return false;
    case 'address': return ZERO_ADDR;
    case 'fixed': return `0x${'0'.repeat(t.size * 2)}`;
    case 'bytes': return '0x';
    case 'string': return '';
    case 'array': return t.length === null ? [] : Array.from({ length: t.length }, () => zeroValue(t.of));
    case 'tuple': return Object.fromEntries(t.fields.map((f) => [f.name, zeroValue(f.type)]));
  }
}
function zeroOut(outputs: string): V {
  const t = parseTuple(outputs) as Extract<AbiType, { kind: 'tuple' }>;
  const single = t.fields.length === 1 && t.fields[0].name === '0';
  return single ? zeroValue(t.fields[0].type) : Object.fromEntries(t.fields.map((f) => [f.name, zeroValue(f.type)]));
}

// ---- the mock chain -------------------------------------------------------------------------------------------------------------------------
const dist = resolve(fileURLToPath(new URL('..', import.meta.url)), 'dist');
const VR = '0xff00000000000000000000000000000000000003';
const CUSTODY = '0x000000000000000000000000000000000000c057';
const MODULE = '0x000000000000000000000000000000000000a0d0';

/** no election yet; the open output is added, to show the waiting message */
function start(): Fixture {
  const f = fixture('start');
  f.status.openOutput = `0x${'11'.repeat(32)}`;
  return f;
}
function poa(): Fixture {
  const f = fixture('start');
  f.policy.minBond = 0n;
  return f;
}
const current = (): Fixture => capped(withApplicants(fixture('hold')));
function changedStakeValues(): Fixture {
  const f = current();
  f.policy.minBond = 120n * 10n ** 18n;
  f.policy.maxVotingStake = 150n * 10n ** 18n;
  const applicant = f.queue.offers.find((offer) => offer.id === 10n)!;
  applicant.principal = 110n * 10n ** 18n;
  applicant.eligible = false;
  return f;
}
const SCENARIOS: Record<string, Fixture | null> = {
  current: current(), changed: changedStakeValues(), older: fixture('removal'), none: start(), stale: current(), poa: poa(), old: null,
};
const blockTag = (): string => `0x${(SCENARIOS[state.scenario]?.block ?? 146).toString(16)}`;

const bySelector = new Map<string, FnName>();
for (const name of Object.keys(FN) as FnName[]) bySelector.set(selectorFor(name), name);

/** what the page needs to recognise a PoS registry; every other view answers zeroes */
const vrValues: Partial<Record<FnName, V>> = {
  progress: 4200n,
  ucTime: 1800000000n,
  vrActiveModule: {
    module: MODULE, codeHash: `0x${'12'.repeat(32)}`,
    meta: { moduleTag: POS_TAG, capabilities: 1n, maxElectionInterval: 600n, gasBounds: Array.from({ length: 8 }, () => 0n), liabilityHolder: CUSTODY, liabilityHolderCodeHash: ZERO },
    health: 0n, workPending: false, workSince: 0n, stallDeadline: 0n,
  },
};

interface Call { name: FnName; to: string; tag: string }
const state = { scenario: 'current', reads: [] as Call[], down: false };

function rpc(body: { id?: unknown; method?: string; params?: unknown[] }): unknown {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: body.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: body.id, error: { code, message } });
  if (body.method === 'eth_blockNumber') return reply(blockTag());
  if (body.method !== 'eth_call') return fail(-32601, `mock method not found: ${body.method}`);
  const [call, tag] = body.params as [{ to: string; data: string }, string];
  const name = bySelector.get(call.data.slice(2, 10));
  if (!name) return fail(-32602, `mock: no ABI for selector ${call.data.slice(2, 10)}`);
  if (QUALITY_READS.includes(name)) {
    state.reads.push({ name, to: call.to, tag });
    if (state.down) return fail(-32000, 'mock: node unavailable');
    const f = SCENARIOS[state.scenario];
    return f ? reply(answer(f, name)) : fail(3, 'execution reverted'); // what the regen12 registry answers
  }
  if (SCENARIOS[state.scenario]) return fail(3, 'execution reverted');
  return reply(encodeOut(FN[name].out, vrValues[name] ?? zeroOut(FN[name].out)));
}

const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
function staticFile(rel: string): string | null {
  const file = resolve(dist, decodeURIComponent(rel));
  const path = relative(dist, file);
  if (path.startsWith('..') || isAbsolute(path) || !existsSync(file) || !statSync(file).isFile()) return null;
  return file;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (url.pathname.endsWith('/api/v1/trustbases')) {
    res.writeHead(200, { 'content-type': 'application/cbor' }).end(trust.response(BigInt(url.searchParams.get('from') ?? '1')));
    return;
  }
  if (url.pathname === rpcPath && req.method === 'POST') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(Array.isArray(body) ? body.map(rpc) : rpc(body)));
    return;
  }
  const f = url.pathname.startsWith('/demo/') ? staticFile(url.pathname.slice('/demo/'.length)) : null;
  if (!f) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': mime[extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  res.end(readFileSync(f));
});

// ---- checks ---------------------------------------------------------------------------------------------------------------------------------
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Page = any;
const text = async (page: Page, sel: string): Promise<string> => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
const texts = async (page: Page, sel: string): Promise<string[]> => (await page.locator(sel).allInnerTexts()).map((t: string) => t.replace(/\s+/g, ' ').trim());

const checks: Record<string, (page: Page) => Promise<void>> = {
  async current(page) {
    await page.waitForSelector('.quality-validators');
    assert.match(await text(page, 'header'), /block 1512 · .*proof of stake/);
    assert.match(await text(page, '.footer'), /at block 1512/);
    assert.match(await text(page, '.quality-due'), /rounds to go 19 .*time to go 49 s/i);
    const last = await text(page, '.quality-last');
    assert.match(last, /type On hold age 11 s ago 11 rounds/i);
    assert.match(last, /No change was made/);
    const rows = await texts(page, '.quality-validators tbody tr');
    assert.equal(rows.length, 5);
    assert.match(rows[0]!, /#1 .*400 UCT.*200 UCT.*20 \(22\.2%\).*40 of 40.*7 of 8.*8 of 8.*Good/s);
    assert.doesNotMatch(rows[0]!, /fewer for now/);
    assert.match(rows[1]!, /10 \(11\.1%\).*fewer for now: stake allows 20/s);
    assert.match(await text(page, '.quality-validators'), /minimum bond is 100 UCT.*Stake above 200 UCT adds no votes/s);
    assert.match(rows[1]!, /#2 .*0 of 40.*no turns.*4 of 8.*Below the limit.*signatures, EVM block turns/s);
    assert.match(rows[2]!, /#3 .*4 of 8.*Below the limit.*consensus turns/s);
    assert.match(rows[3]!, /#4 .*6 of 8.*Not below the limit/s);
    const waiting = await texts(page, '.quality-applicants tbody tr');
    assert.deepEqual(waiting.map((r) => r.split(' ')[0]), ['#11', '#10', '#12', '#13']);
    assert.match(waiting[0]!, /500 UCT 200 UCT 1 .*Eligible/);
    assert.match(waiting[3]!, /paused after poor service until .* and round 99999/);
    assert.match(await text(page, '.quality-applicants'), /Preview/i);
    // nothing of the old page, and no internal words
    assert.doesNotMatch(await text(page, 'main'), /Committee now|renew|digest|profile|Hold\b|assessment|acknowledged|P85/);
  },
  async changed(page) {
    await page.waitForSelector('.quality-validators');
    const validators = await text(page, '.quality-validators');
    assert.match(validators, /minimum bond is 120 UCT.*Stake above 150 UCT adds no votes/s);
    const rows = await texts(page, '.quality-validators tbody tr');
    assert.match(rows[0]!, /400 UCT.*150 UCT.*20 \(22\.2%\)/);
    assert.match(rows[1]!, /fewer for now: stake allows 15/);
    const waiting = await texts(page, '.quality-applicants tbody tr');
    assert.match(waiting[0]!, /500 UCT 150 UCT 1 .*Eligible/);
    assert.match(waiting.find((row) => row.startsWith('#10 '))!, /110 UCT.*Not eligible now.*minimum of 120 UCT/);
  },
  async older(page) {
    await page.waitForSelector('[data-quality="older"]');
    assert.match(await text(page, '.quality-last'), /older result.*judged an earlier set.*Regular.*validator #5: poor service/i);
    const rows = await texts(page, '.quality-validators tbody tr');
    assert.equal(rows.length, 5);
    for (const row of rows) assert.match(row, /Not measured yet/);
    assert.doesNotMatch(rows.join(' '), / of 40/);
    assert.match(await text(page, '.quality-due'), /due once both/);
  },
  async none(page) {
    await page.waitForSelector('.quality-last');
    assert.match(await text(page, '.quality-last'), /No election has been held yet/);
    assert.match(await text(page, '.quality-validators'), /Not measured yet/);
    assert.match(await text(page, '.quality-due'), /still being handed over/);
    assert.match(await text(page, '.quality-applicants'), /Nobody is waiting/);
  },
  async stale(page) {
    await page.waitForSelector('.quality-validators');
    state.down = true;
    await page.waitForSelector('[data-quality="stale"]');
    assert.match(await text(page, '[data-quality="stale"]'), /Out of date: this is the state at block 1512.*node unavailable/);
    assert.match(await text(page, 'header'), /out of date/i);
    assert.equal((await texts(page, '.quality-validators tbody tr')).length, 5);
    assert.doesNotMatch(await text(page, 'main'), /Committee now/);
  },
  async poa(page) {
    await page.waitForSelector('text=not supported');
    assert.match(await text(page, 'main'), /does not choose validators by stake/);
    assert.doesNotMatch(await text(page, 'main'), /Committee now|Current validators/);
  },
  async old(page) {
    await page.waitForSelector('.vr-module [data-mode="pos"]');
    assert.equal(await page.locator('.quality-view, .quality-due, .quality-last, .quality-validators, .quality-applicants').count(), 0);
    assert.match(await text(page, 'body'), /Committee now/);
    assert.match(await text(page, '.footer'), /eth_call against latest/);
    assert.match(await text(page, 'header'), /progress 4200.*module: PoS/);
  },
};

const trust = await trustHistory();
if (!existsSync(resolve(dist, 'pos.html'))) throw new Error('wallet/dist/pos.html is missing: run `npm run build` first');
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const port = (server.address() as { port: number }).port;
const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const chain = process.env.VITE_EVM_CHAIN_ID;
const rpcPath = chain ? `/rpc/${chain}` : '/rpc';
const profile = chain ? `${chain}.a` : 'a';
const shots = process.env.SCREENSHOTS;
let failures = 0;
try {
  for (const engine of ['chromium', 'firefox'] as const) {
    const browser = await (playwright.default ?? playwright)[engine].launch();
    try {
      for (const [width, height, scheme] of [[1440, 900, 'light'], [1440, 900, 'dark'], [390, 844, 'light'], [390, 844, 'dark'], [360, 800, 'light']] as const) {
        for (const scenario of Object.keys(SCENARIOS)) {
          Object.assign(state, { scenario, reads: [], down: false });
          const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme });
          // the trust history is shown only under a pinned first entry; the page takes it from its Network settings here
          await context.addInitScript(({ profile, settings }: { profile: string; settings: string }) => {
            localStorage.setItem(`unicity-demo.${profile}.settings`, settings);
          }, { profile, settings: JSON.stringify({ trustPin: trust.pin, network: NETWORK }) });
          const page = await context.newPage();
          const errors: string[] = [];
          page.on('pageerror', (e: unknown) => errors.push(String(e)));
          const label = `${engine} ${width}px ${scheme} ${scenario}`;
          try {
            // The stale case needs a second poll after the stub goes offline.
            const poll = scenario === 'stale' ? '?poll=500' : '';
            await page.goto(`http://127.0.0.1:${port}/demo/pos.html${poll}`);
            await checks[scenario]!(page);
            assert.ok(state.reads.length > 0 && state.reads.every((c) => c.to === VR && c.tag === blockTag()), 'measured-service reads go to VR at one block');
            if (scenario === 'old') assert.deepEqual([...new Set(state.reads.map((c) => c.name))], ['vrQualityStatus', 'vrQualityPolicy']);
            // the page itself never scrolls sideways, also with the whole trust history and the call lists open
            await page.waitForFunction(`document.querySelectorAll('.epoch').length === ${trust.epochs}`);
            await page.evaluate(`document.querySelectorAll('details').forEach((d) => { d.open = true; })`);
            const wide = await page.evaluate('document.documentElement.scrollWidth');
            const past = wide <= width ? '' : await page.evaluate(`[...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > ${width} + 0.5
              && !e.parentElement.closest('.scroll, .timeline-utb, .explain')).slice(0, 12).map((e) => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right) + ' ' + e.textContent.slice(0, 50)).join(' | ')`);
            assert.ok(wide <= width, `the page is ${wide} px wide on a ${width} px screen: ${past}`);
            // the timeline scrolls inside its own box
            if (width < 700) assert.ok(await page.evaluate(`(() => { const t = document.querySelector('.timeline-utb'); return t.scrollWidth > t.clientWidth; })()`));
            await page.evaluate(`document.querySelectorAll('details').forEach((d) => { d.open = false; })`);
            assert.deepEqual(errors, []);
            console.log(`ok ${label}`);
          } catch (e) {
            failures++;
            console.error(`FAIL ${label}:`, e instanceof Error ? e.message : e, errors);
          } finally {
            if (shots) await page.screenshot({ path: resolve(shots, `pos-${engine}-${width}-${scheme}-${scenario}.png`), fullPage: true });
            await context.close();
          }
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
if (failures) process.exit(1);
