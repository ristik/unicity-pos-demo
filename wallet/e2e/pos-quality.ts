/**
 * Browser test for the regen13 validator page with recorded data only: a local static server serves the built dist at /demo/ and a mock
 * JSON-RPC endpoint serves the recorded fixture in test/fixtures/regen13-quality.json. No keys, no transactions, no live network.
 *
 * Covers Firefox and Chromium on three scenarios:
 *  - fresh: the measured-service page with the recorded fresh assessment, current validators, applicants + preview, due points
 *  - historical: the same fixture with the current assignment digest changed so the last assessment must be marked historical
 *  - old: a regen12-like VR where both quality probes revert, so the old page stays as it was and no quality panel is rendered
 *
 * Run: npm run test:browser   (requires the built dist and playwright-core or PLAYWRIGHT_MODULE, Playwright 1.65.1)
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseTuple, selectorOf, parseSignature, type AbiType } from '../src/pos/abi.js';
import { FN, POS_TAG, type FnName } from '../src/pos/contracts.js';

type V = bigint | number | boolean | string | V[] | { [k: string]: V };

// ---- a small ABI encoder (the page only decodes) -----------------------------------------------------------------------------------------------
const unhex = (s: string): Uint8Array => Uint8Array.from(s.replace(/^0x/, '').replace(/(..)/g, (_, h: string) => h), (h) => parseInt(h, 16));
const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const isDyn = (t: AbiType): boolean => t.kind === 'bytes' || t.kind === 'string'
  || (t.kind === 'array' && (t.length === null || isDyn(t.of))) || (t.kind === 'tuple' && t.fields.some((f) => isDyn(f.type)));
const w = (n: bigint): Uint8Array => unhex(n.toString(16).padStart(64, '0'));
const cat = (...p: Uint8Array[]): Uint8Array => Uint8Array.from(p.flatMap((x) => [...x]));
const pad32 = (b: Uint8Array): Uint8Array => cat(b, new Uint8Array((32 - (b.length % 32)) % 32));

function enc(t: AbiType, v: V): Uint8Array {
  switch (t.kind) {
    case 'uint': case 'int': return w(BigInt(v as bigint | number | string));
    case 'bool': return w(v ? 1n : 0n);
    case 'address': return cat(new Uint8Array(12), unhex(v as string));
    case 'fixed': return pad32(unhex(v as string)).slice(0, 32);
    case 'bytes': { const b = unhex(v as string); return cat(w(BigInt(b.length)), pad32(b)); }
    case 'string': { const b = new TextEncoder().encode(v as string); return cat(w(BigInt(b.length)), pad32(b)); }
    case 'array': {
      const xs = v as V[];
      const body = encSeq(xs.map(() => t.of), xs);
      return t.length === null ? cat(w(BigInt(xs.length)), body) : body;
    }
    case 'tuple': return encSeq(t.fields.map((f) => f.type), t.fields.map((f) => (v as { [k: string]: V })[f.name]));
  }
}
function encSeq(ts: AbiType[], vs: V[]): Uint8Array {
  const heads: Uint8Array[] = [];
  const tails: Uint8Array[] = [];
  const size = (t: AbiType): number => (isDyn(t) ? 32 : t.kind === 'tuple' ? t.fields.reduce((a, f) => a + size(f.type), 0)
    : t.kind === 'array' ? (t.length ?? 0) * size(t.of) : 32);
  const headLen = ts.reduce((a, t) => a + size(t), 0);
  let tailLen = 0;
  ts.forEach((t, i) => {
    if (isDyn(t)) {
      heads.push(w(BigInt(headLen + tailLen)));
      const e = enc(t, vs[i]);
      tails.push(e);
      tailLen += e.length;
    } else heads.push(enc(t, vs[i]));
  });
  return cat(...heads, ...tails);
}
function encodeOut(outputs: string, value: V): string {
  const t = parseTuple(outputs) as Extract<AbiType, { kind: 'tuple' }>;
  const single = t.fields.length === 1 && t.fields[0].name === '0';
  return `0x${hex(encSeq(t.fields.map((f) => f.type), single ? [value] : t.fields.map((f) => (value as { [k: string]: V })[f.name])))}`;
}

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

// ---- recorded fixture + mock VR state ---------------------------------------------------------------------------------------------------------
const root = fileURLToPath(new URL('..', import.meta.url));
const dist = resolve(root, 'dist');
const raw = JSON.parse(readFileSync(new URL('../test/fixtures/regen13-quality.json', import.meta.url), 'utf8')) as Record<string, unknown>;
const fixture = raw as unknown as {
  policy: V; status: V; assignment: V & { seats: { [k: string]: V }[] }; queue: V; lastAssessment: V;
};
const BLOCK = BigInt(raw.block as string);
const BLOCK_TAG = `0x${BLOCK.toString(hexBase)}`;
const VR = '0xff00000000000000000000000000000000000003';
const CUSTODY = '0x000000000000000000000000000000000000c057';
const ELECTION = '0x000000000000000000000000000000000000e1ec';
const MODULE = '0x000000000000000000000000000000000000a0d0';
const ZERO_HASH = ZERO;

function hexBase(n: bigint): string { return n.toString(16); }

const bySelector = new Map<string, FnName>();
for (const name of Object.keys(FN) as FnName[]) bySelector.set(selectorOf(parseSignature(FN[name].sig).canonical), name);
const QUALITY_NAMES = new Set<FnName>(['vrQualityStatus', 'vrQualityPolicy', 'vrQualityAssignment', 'vrQualityQueue', 'vrLastAssessment']);

const seats = fixture.assignment.seats;
const memberOf = (s: { [k: string]: V }) => ({
  id: s.id, generation: s.generation, weight: s.weight, rawWeight: s.rawWeight,
  rootNodeWord: s.rootNodeWord, rootKeyHash: s.rootKeyHash, evmNodeWord: s.evmNodeWord, evmKeyHash: s.evmKeyHash,
  payee: s.payee, exposureDigest: s.exposureDigest,
});
const bindingOf = (s: { [k: string]: V } | null) => s ? {
  rootNodeWord: s.rootNodeWord, rootKeyHash: s.rootKeyHash, evmNodeWord: s.evmNodeWord, evmKeyHash: s.evmKeyHash, payee: s.payee,
  rootNodeID: '', rootKey: '0x', evmNodeID: '', evmKey: '0x',
} : { rootNodeWord: ZERO, rootKeyHash: ZERO, evmNodeWord: ZERO, evmKeyHash: ZERO, payee: ZERO_ADDR, rootNodeID: '', rootKey: '0x', evmNodeID: '', evmKey: '0x' };
const zeroIdentity = {
  owner: ZERO_ADDR, generation: 0n, currentRef: ZERO, stagedRef: ZERO, bindingNonce: 0n, registrationNonce: 0n,
  current: bindingOf(null), staged: bindingOf(null), endpoints: '0x',
};

const vrValues: Partial<Record<FnName, V>> = {
  progress: 4200n,
  ucTime: 1000050n,
  recordCount: 0n,
  vrRecordCursor: 0n,
  vrHealth: 0n,
  vrOpenOutput: ZERO,
  vrLastAcked: ZERO,
  vrPendingChanges: [],
  vrActivationCount: 0n,
  vrActiveModule: {
    module: MODULE, codeHash: `0x${'12'.repeat(32)}`,
    meta: { moduleTag: POS_TAG, capabilities: 1n, maxElectionInterval: 600n, gasBounds: Array.from({ length: 8 }, () => 0n), liabilityHolder: CUSTODY, liabilityHolderCodeHash: ZERO },
    health: 0n, workPending: false, workSince: 0n, stallDeadline: 0n,
  },
  vrConfig: {
    network: ZERO, governor: ZERO_ADDR, nMin: 4n, nTarget: 4n, nMax: 16n, vMax: 65536n, lMax: 1n, rMax: 8n, maxBatch: 1n,
    feesPrevious: { baseFeeFloor: 0n, changeDenominator: 0n, feeCollector: ZERO_ADDR },
    feesCurrent: { baseFeeFloor: 0n, changeDenominator: 0n, feeCollector: ZERO_ADDR },
    feesEffectiveBlock: 0n, delayRounds: 0n, delaySeconds: 0n, knownRootEpoch: 12n, epochStartProgress: 4000n,
    maxGas: 0n, systemGas: 0n, continuityMaxM: 0n, continuityDistNum: 0n, continuityDistDen: 1n,
  },
  vrCommittee: seats.map(memberOf),
  vrHolderAt: { holder: CUSTODY, holderCodeHash: ZERO, module: MODULE, registeredEpoch: 12n },
  custodyElection: ELECTION,
};
const seatById = new Map(seats.map((s) => [String(s.id), s]));

function vrIdentity(id: bigint): V {
  const s = seatById.get(String(id));
  if (!s) return zeroIdentity;
  return {
    owner: s.payee, generation: s.generation, currentRef: s.rootKeyHash, stagedRef: ZERO, bindingNonce: 0n, registrationNonce: 0n,
    current: bindingOf(s), staged: bindingOf(null), endpoints: '0x',
  };
}
function positionFor(id: bigint): V {
  const s = seatById.get(String(id));
  return {
    owner: s ? s.payee : ZERO_ADDR, withdrawal: ZERO_ADDR, rootKeyHash: s ? s.rootKeyHash : ZERO, stagedRootKeyHash: ZERO,
    generation: s ? s.generation : 0n, roleNonce: 0n, openLots: 1n, lotCount: 1n, retirementRequested: false,
  };
}
function zeroChange(): V {
  return { kind: 0n, state: 0n, rejectReason: 0n, notBeforeProgress: 0n, notBeforeTime: 0n, activeRootEpoch: 0n, scheduledAt: 0n, payloadHash: ZERO, boundTo: ZERO, payload: '0x' };
}

function qualityValue(name: FnName, scenario: Scenario): V {
  if (name === 'vrQualityAssignment' && scenario === 'historical') {
    const a = fixture.assignment;
    return { ...a, assignmentDigest: `0x${'ab'.repeat(32)}` };
  }
  if (name === 'vrQualityStatus') return fixture.status;
  if (name === 'vrQualityPolicy') return fixture.policy;
  if (name === 'vrQualityAssignment') return fixture.assignment;
  if (name === 'vrQualityQueue') return fixture.queue;
  if (name === 'vrLastAssessment') return fixture.lastAssessment;
  throw new Error(`unexpected quality read ${name}`);
}

function argUint(data: string): bigint {
  return BigInt(`0x${data.slice(10, 74)}`);
}

type Scenario = 'fresh' | 'historical' | 'old';
interface RpcLog { name: FnName; to: string; tag: string; }

async function rpcCall(scenario: Scenario, body: { id?: unknown; method?: string; params?: unknown[] }, qualityCalls: RpcLog[]): Promise<unknown> {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: body.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: body.id, error: { code, message } });
  if (body.method === 'eth_blockNumber') return reply(BLOCK_TAG);
  if (body.method !== 'eth_call') return fail(-32601, `mock method not found: ${body.method}`);
  const [call, tag] = body.params as [{ to: string; data: string }, string];
  const name = bySelector.get(call.data.slice(2, 10));
  if (!name) return fail(-32602, `mock: no ABI for selector ${call.data.slice(2, 10)}`);
  if (QUALITY_NAMES.has(name)) {
    qualityCalls.push({ name, to: call.to, tag });
    if (scenario === 'old') return fail(3, 'execution reverted');
    return reply(encodeOut(FN[name].out, qualityValue(name, scenario)));
  }
  if (name === 'vrIdentity') return reply(encodeOut(FN[name].out, vrIdentity(argUint(call.data))));
  if (name === 'vrChange') return reply(encodeOut(FN[name].out, zeroChange()));
  if (name === 'positions') return reply(encodeOut(FN[name].out, positionFor(argUint(call.data))));
  if (name in vrValues) return reply(encodeOut(FN[name].out, vrValues[name]!));
  // Old regen12 page panels (not shown on the fresh regen13 page) get valid zero values from the ABI table so they render without errors.
  return reply(encodeOut(FN[name].out, zeroOut(FN[name].out)));
}

const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.map': 'application/json', '.svg': 'image/svg+xml' };
function staticFile(rel: string): string | null {
  const file = resolve(dist, decodeURIComponent(rel.split('?')[0]));
  const path = relative(dist, file);
  if (path === '..' || path.startsWith('../') || isAbsolute(path)) return null;
  let f = file;
  if (existsSync(f) && statSync(f).isDirectory()) f = resolve(f, 'index.html');
  if (!existsSync(f) || !statSync(f).isFile()) return null;
  return f;
}

const state = { scenario: 'fresh' as Scenario, qualityCalls: [] as RpcLog[] };
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (url.pathname === '/rpc' && req.method === 'POST') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    let body: { id?: unknown; method?: string; params?: unknown[] } | { id?: unknown; method?: string; params?: unknown[] }[];
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { res.writeHead(400).end('bad json'); return; }
    const out = Array.isArray(body)
      ? await Promise.all(body.map((b) => rpcCall(state.scenario, b, state.qualityCalls)))
      : await rpcCall(state.scenario, body, state.qualityCalls);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out));
    return;
  }
  if (url.pathname.startsWith('/demo/')) {
    const f = staticFile(url.pathname.slice('/demo/'.length) || 'index.html');
    if (f) {
      res.writeHead(200, { 'content-type': mime[extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(readFileSync(f));
      return;
    }
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const port = (server.address() as { port: number }).port;

// ---- browser runner -----------------------------------------------------------------------------------------------------------------------------
const moduleId = process.env.PLAYWRIGHT_MODULE || 'playwright-core';
const pw = await import(moduleId) as {
  chromium: { launch(options: { headless: boolean }): Promise<BrowserLike> };
  firefox: { launch(options: { headless: boolean }): Promise<BrowserLike> };
};
interface PageLike {
  on(event: string, fn: (arg: unknown) => void): void;
  goto(url: string, opts?: { waitUntil?: string }): Promise<unknown>;
  waitForSelector(sel: string, opts?: { timeout?: number }): Promise<unknown>;
  locator(sel: string): LocatorLike;
}
interface LocatorLike {
  count(): Promise<number>;
  first(): LocatorLike;
  nth(i: number): LocatorLike;
  innerText(): Promise<string>;
  getAttribute(name: string): Promise<string | null>;
  textContent(): Promise<string | null>;
}
interface ContextLike { newPage(): Promise<PageLike>; close(): Promise<void>; }
interface BrowserLike { newContext(): Promise<ContextLike>; close(): Promise<void>; }

async function textOf(page: PageLike, sel: string): Promise<string> {
  return (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
}

async function waitFor(page: PageLike, sel: string, timeout = 15_000): Promise<void> {
  await page.waitForSelector(sel, { timeout });
}

async function checkFresh(page: PageLike, engine: string): Promise<void> {
  await waitFor(page, '.quality-view');
  await waitFor(page, '[data-quality="fresh"]');
  const header = await textOf(page, 'header');
  assert.match(header, /module: PoS · measured service/, `${engine} fresh: header module badge`);
  assert.match(header, /block 146 · progress 4200/, `${engine} fresh: header pinned block clock`);
  const footer = await textOf(page, 'footer');
  assert.match(footer, /pinned to block 146/, `${engine} fresh: footer pinned block`);
  assert.doesNotMatch(footer, /against latest/, `${engine} fresh: old latest wording must be gone`);
  const body = await textOf(page, 'body');
  assert.doesNotMatch(body, /renew/i, `${engine} fresh: no renewal wording on the new kind`);
  assert.doesNotMatch(body, /Committee now/, `${engine} fresh: legacy P85 committee panel hidden`);
  assert.equal(await page.locator('[data-quality="historical"]').count(), 0, `${engine} fresh: no historical banner`);
  assert.equal(await page.locator('.quality-status').count(), 1);
  assert.equal(await page.locator('.quality-due').count(), 1);
  assert.equal(await page.locator('.quality-assessment').count(), 1);
  assert.equal(await page.locator('.quality-validators').count(), 1);
  assert.equal(await page.locator('.quality-applicants').count(), 1);
  assert.equal(await page.locator('.quality-rules').count(), 1);

  const status = await textOf(page, '.quality-status');
  assert.match(status, /pinned block 146/);
  assert.match(status, /registry health Healthy/);
  assert.match(status, /operational yes/);
  assert.match(status, /caught up yes/);
  assert.match(status, /acknowledged yes/);
  assert.match(status, /policy #7/);

  const due = await textOf(page, '.quality-due');
  assert.match(due, /in 400 rounds/);
  assert.match(due, /in 2 min 30 s/);
  assert.match(due, /due at progress 4600; now 4200/);
  assert.match(due, /due at UC time 1000200/);
  assert.match(due, /now 1000050/);
  assert.match(due, /Regular interval: 600 rounds \/ 1200 UC seconds/);

  const last = await textOf(page, '.quality-assessment');
  assert.match(last, /Fresh assessment/);
  assert.match(last, /Routine · NoChange · fresh/);
  assert.match(last, /50 rounds/);
  assert.match(last, /150 UC seconds \(2 min 30 s\)/);
  assert.match(last, /progress 4150/);
  assert.match(last, /4 seats · 1000 samples · collector weight 1000/);
  assert.match(last, /round 4140 · 60 rounds ago/);
  assert.match(last, /healthy ≥ 7\/8 \(87\.5%\)/);
  assert.match(last, /poor ≤ 1\/2 \(50%\)/);
  assert.match(last, /#2: PoorService/);

  const validators = await textOf(page, '.quality-validators');
  assert.match(validators, /4 seats · assignment/);
  assert.match(validators, /stake \(full principal\)/);
  assert.match(validators, /vote weight \(effective\)/);
  assert.match(validators, /service in signatures/);
  assert.match(validators, /root turns/);
  assert.match(validators, /EVM turns/);
  assert.match(validators, /below limit\?/);
  const vrows = page.locator('.quality-validators tbody tr');
  assert.equal(await vrows.count(), 4, `${engine} fresh: four current validator rows`);
  const row1 = (await vrows.nth(0).innerText()).replace(/\s+/g, ' ');
  const row2 = (await vrows.nth(1).innerText()).replace(/\s+/g, ' ');
  const row3 = (await vrows.nth(2).innerText()).replace(/\s+/g, ' ');
  const row4 = (await vrows.nth(3).innerText()).replace(/\s+/g, ' ');
  assert.match(row1, /#1/);
  assert.match(row1, /50000 UCT/);
  assert.match(row1, /raw weight 52000/);
  assert.match(row1, /50000/);
  assert.match(row1, /1000 signatures/);
  assert.match(row1, /service rate 7\/8\.\.7\/8/);
  assert.match(row1, /8 turns/);
  assert.match(row1, /8 successes/);
  assert.match(row1, /not below limit/);
  assert.match(row2, /#2/);
  assert.match(row2, /400 signatures/);
  assert.match(row2, /below limit/);
  assert.match(row2, /signatures/);
  assert.match(row3, /#3/);
  assert.match(row3, /not enough data/);
  assert.match(row4, /#4/);
  assert.match(row4, /below limit/);
  assert.match(row4, /root/);
  assert.match(row4, /EVM/);
  assert.match(row4, /silent/);

  const applicants = await textOf(page, '.quality-applicants');
  assert.match(applicants, /Preview · not committed/);
  assert.match(applicants, /not a commitment and not a transaction/);
  assert.match(applicants, /min bond 10000 UCT/);
  assert.match(applicants, /bond unit 1 UCT/);
  assert.match(applicants, /change 9 \(validator #4/);
  const previewItems = page.locator('ol[data-quality="preview-order"] li');
  assert.equal(await previewItems.count(), 3, `${engine} fresh: three eligible applicants in preview`);
  const order: string[] = [];
  for (let i = 0; i < 3; i++) order.push((await previewItems.nth(i).getAttribute('data-offer')) ?? '');
  assert.deepEqual(order, ['12', '11', '10'], `${engine} fresh: preview order is larger stake first then earlier certification`);
  assert.match((await previewItems.nth(0).innerText()).replace(/\s+/g, ' '), /#12 · 100000 UCT principal · certified at block 101 #1/);
  assert.match((await previewItems.nth(1).innerText()).replace(/\s+/g, ' '), /#11 · 70000 UCT principal · certified at block 99 #5/);
  const arows = page.locator('.quality-applicants table').first().locator('tbody tr');
  assert.equal(await arows.count(), 6, `${engine} fresh: six applicant offers outside the assignment`);
  const rowIds: string[] = [];
  for (let i = 0; i < 6; i++) rowIds.push((await arows.nth(i).innerText()).replace(/\s+/g, ' '));
  assert.match(rowIds.join(' | '), /#13 .*120000 UCT.*not eligible now.*not eligible/);
  assert.match(rowIds.join(' | '), /#14 .*90000 UCT.*not eligible now.*deferred to next election/);
  assert.match(rowIds.join(' | '), /#15 .*80000 UCT.*not eligible now.*eligible after progress 5000/);
  assert.match(rowIds.join(' | '), /#12 .*eligible now.*#1/);

  const rules = await textOf(page, '.quality-rules');
  assert.match(rules, /healthy threshold θh 7\/8 \(87\.5%\)/);
  assert.match(rules, /poor threshold θp 1\/2 \(50%\)/);
  assert.match(rules, /turn minimum h 4/);
}

async function checkHistorical(page: PageLike, engine: string): Promise<void> {
  await waitFor(page, '[data-quality="historical"]');
  assert.equal(await page.locator('[data-quality="fresh"]').count(), 0, `${engine} historical: no fresh banner`);
  const last = await textOf(page, '.quality-assessment');
  assert.match(last, /Historical assessment/);
  assert.match(last, /Routine · NoChange · historical/);
  assert.match(last, /evidence is for an older assignment digest/);
  assert.match(last, /assignment digest differs from the acknowledged digest/);
  assert.match(last, /Stored historical seats at that assessment/);
  assert.match(last, /#2: PoorService/);
  const validators = await textOf(page, '.quality-validators');
  assert.match(validators, /Service columns unavailable for the current roster/);
  assert.match(validators, /historical assessment/);
  assert.doesNotMatch(validators, /1000 signatures/, `${engine} historical: historical assessment not applied to current roster`);
  const applicants = await textOf(page, '.quality-applicants');
  assert.match(applicants, /Preview · not committed/);
  assert.match(applicants, /not a commitment and not a transaction/);
  assert.equal(await page.locator('ol[data-quality="preview-order"] li').count(), 3);
}

async function checkOld(page: PageLike, engine: string): Promise<void> {
  await waitFor(page, '.vr-module [data-mode="pos"]');
  assert.equal(await page.locator('.quality-view').count(), 0, `${engine} old: no quality view class`);
  for (const cls of ['quality-status', 'quality-due', 'quality-assessment', 'quality-validators', 'quality-applicants', 'quality-rules']) {
    assert.equal(await page.locator(`.${cls}`).count(), 0, `${engine} old: no ${cls} panel`);
  }
  const moduleText = await textOf(page, '.vr-module');
  assert.match(moduleText, /Active election module: PoS \(PosElectionAdapter over the P85 stack\)/);
  assert.equal(await page.locator('.committee').count(), 0); // committee is a slot, asserted by title below
  const body = await textOf(page, 'body');
  assert.match(body, /Committee now/, `${engine} old: old P85 committee panel remains`);
  const footer = await textOf(page, 'footer');
  assert.match(footer, /eth_call against latest/, `${engine} old: old footer wording unchanged`);
  assert.doesNotMatch(footer, /pinned to block/, `${engine} old: no pinned-block footer on regen12`);
}

function assertQualityReads(fresh: RpcLog[], scenario: string, engine: string): void {
  const names = new Set(fresh.map((c) => c.name));
  for (const name of QUALITY_NAMES) assert.ok(names.has(name), `${engine} ${scenario}: expected quality read ${name}`);
  assert.ok(fresh.length >= QUALITY_NAMES.size, `${engine} ${scenario}: quality reads issued`);
  for (const call of fresh) {
    assert.equal(call.to.toLowerCase(), VR, `${engine} ${scenario}: quality read ${call.name} goes to VR`);
    assert.equal(call.tag, BLOCK_TAG, `${engine} ${scenario}: quality read ${call.name} pinned to block 146`);
  }
}

if (!existsSync(resolve(dist, 'pos.html'))) {
  server.close();
  throw new Error('wallet/dist/pos.html is missing: run `npm run build` first (or `npm run test:browser`)');
}

let failures = 0;
try {
  for (const engine of ['chromium', 'firefox'] as const) {
    const browser = await pw[engine].launch({ headless: true });
    try {
      for (const scenario of ['fresh', 'historical', 'old'] as const) {
        state.scenario = scenario;
        state.qualityCalls = [];
        const context = await browser.newContext();
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (e) => pageErrors.push(String(e)));
        try {
          await page.goto(`http://127.0.0.1:${port}/demo/pos.html`, { waitUntil: 'domcontentloaded' });
          if (scenario === 'fresh') await checkFresh(page, engine);
          else if (scenario === 'historical') await checkHistorical(page, engine);
          else await checkOld(page, engine);
          if (scenario === 'old') {
            const names = state.qualityCalls.map((c) => c.name);
            assert.ok(names.includes('vrQualityStatus') && names.includes('vrQualityPolicy'), `${engine} old: both quality probes were tried`);
            assert.ok(!names.includes('vrQualityAssignment'), `${engine} old: no further quality reads after the probe failed`);
            for (const c of state.qualityCalls) assert.equal(c.tag, BLOCK_TAG, `${engine} old: quality probe pinned to one block`);
          } else {
            assertQualityReads(state.qualityCalls, scenario, engine);
          }
          assert.deepEqual(pageErrors, [], `${engine} ${scenario}: page errors`);
          console.log(`ok ${engine} ${scenario} (${state.qualityCalls.length} quality reads)`);
        } catch (e) {
          failures++;
          console.error(`FAIL ${engine} ${scenario}:`, e instanceof Error ? e.message : e);
          if (pageErrors.length) console.error('page errors:', pageErrors);
          try {
            const bodyText = await page.locator('body').innerText();
            console.error('page text:', bodyText.replace(/\s+/g, ' ').slice(0, 1200));
          } catch { /* ignore */ }
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise<void>((done) => server.close(() => done()));
}
if (failures) process.exit(1);
console.log('pos quality browser tests passed in Chromium and Firefox');
