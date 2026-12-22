/**
 * The regen13 measured-service read model against the recorded fixture in fixtures/regen13-quality.json (no live RPC, no keys, no
 * transactions). The fixture is ABI-encoded by a small encoder written here (the page only decodes), and every quality call records the
 * block tag it was sent with so the tests can assert that a page read pins the whole view to one block.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseParam, parseTuple, parseSignature, selectorOf, type AbiType } from '../src/pos/abi.js';
import { Chain, type Addresses } from '../src/pos/chain.js';
import { FN, type FnName } from '../src/pos/contracts.js';
import {
  applicantView, assessmentAge, assessmentFreshness, classAt, dueState, observationAge, readQuality, type QualityModel,
} from '../src/pos/quality.js';
import { hex, unhex } from '../src/hex.js';

// ---- a small ABI encoder (the page has only a decoder) -------------------------------------------------------------------------------------------
type V = bigint | number | boolean | string | V[] | { [k: string]: V };
const isDyn = (t: AbiType): boolean => t.kind === 'bytes' || t.kind === 'string' || (t.kind === 'array' && (t.length === null || isDyn(t.of))) || (t.kind === 'tuple' && t.fields.some((f) => isDyn(f.type)));
const w = (n: bigint): Uint8Array => unhex(n.toString(16).padStart(64, '0'));
const cat = (...p: Uint8Array[]): Uint8Array => Uint8Array.from(p.flatMap((x) => [...x]));
const pad32 = (b: Uint8Array): Uint8Array => cat(b, new Uint8Array((32 - (b.length % 32)) % 32));

function enc(t: AbiType, v: V): Uint8Array {
  switch (t.kind) {
    case 'uint': case 'int': return w(BigInt(v as bigint | number));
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
  const size = (t: AbiType): number => (isDyn(t) ? 32 : t.kind === 'tuple' ? t.fields.reduce((a, f) => a + size(f.type), 0) : t.kind === 'array' ? (t.length ?? 0) * size(t.of) : 32);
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

// ---- recorded fixture -----------------------------------------------------------------------------------------------------------------------------
const raw = JSON.parse(readFileSync(new URL('./fixtures/regen13-quality.json', import.meta.url), 'utf8')) as Record<string, unknown>;
const BLOCK = BigInt(raw.block as string);
const BLOCK_TAG = `0x${BLOCK.toString(16)}`;
const VR = '0xff00000000000000000000000000000000000003';
const ZERO = `0x${'0'.repeat(64)}`;
const QUALITY: FnName[] = ['vrQualityStatus', 'vrQualityPolicy', 'vrQualityAssignment', 'vrQualityQueue', 'vrLastAssessment'];

interface FixtureOptions {
  block?: string;
  handlers?: Partial<Record<FnName, () => V>>;
}

function fixture(opts: FixtureOptions = {}) {
  const tags: string[] = [];
  const calls: string[] = [];
  const bySelector = new Map<string, FnName>();
  for (const name of QUALITY) bySelector.set(selectorOf(parseSignature(FN[name].sig).canonical), name);
  const handlers: Record<string, () => V> = {
    vrQualityStatus: () => raw.status as V,
    vrQualityPolicy: () => raw.policy as V,
    vrQualityAssignment: () => raw.assignment as V,
    vrQualityQueue: () => raw.queue as V,
    vrLastAssessment: () => raw.lastAssessment as V,
    ...opts.handlers,
  };
  const evm = {
    rpc: async <T>(method: string, params: unknown[] = []): Promise<T> => {
      if (method === 'eth_blockNumber') return (opts.block ?? BLOCK_TAG) as T;
      assert.equal(method, 'eth_call');
      const [call, tag] = params as [{ to: string; data: string }, string];
      tags.push(tag);
      const name = bySelector.get(call.data.slice(2, 10));
      assert.ok(name, `no quality function for selector ${call.data.slice(2, 10)}`);
      assert.equal(call.to.toLowerCase(), VR);
      calls.push(name);
      const handler = handlers[name];
      if (!handler) throw new Error(`fixture: nothing for ${name}`);
      const out = handler();
      return encodeOut(FN[name].out, out) as T;
    },
  };
  const addresses: Addresses = { registry: '', custody: '', election: '', rewardPool: '', reader: '', evidence: '', governance: '', vr: VR, poa: '', multisig: '' };
  const chain = new Chain('http://fixture', addresses, 0, evm as never);
  return { chain, calls, tags };
}

const policy = raw.policy as { [k: string]: V };
const status = raw.status as { [k: string]: V };
const assignment = raw.assignment as { [k: string]: V };
const queue = raw.queue as { [k: string]: V };

test('readQuality parses the recorded fixture and pins every quality read to one block', async () => {
  const { chain, calls, tags } = fixture();
  const log: Parameters<typeof readQuality>[1] = [];
  const q = await readQuality(chain, log);
  assert.ok(q);
  assert.equal(q.block, BLOCK);
  assert.deepEqual(calls, ['vrQualityStatus', 'vrQualityPolicy', 'vrQualityAssignment', 'vrQualityQueue', 'vrLastAssessment']);
  assert.deepEqual(tags, [BLOCK_TAG, BLOCK_TAG, BLOCK_TAG, BLOCK_TAG, BLOCK_TAG]);
  assert.ok(log.length === 5 && log.every((r) => r.block === BLOCK_TAG));
  assert.equal(q.status?.nowClock.progress, 4200n);
  assert.equal(q.status?.operational, true);
  assert.equal(q.status?.acknowledged, true);
  assert.equal(q.policy?.policyId, 7n);
  assert.equal(q.policy?.healthyRate.num, 7n);
  assert.equal(q.assignment?.seats.length, 4);
  assert.equal(q.assignment?.seats[0].principal, 50_000n * 10n ** 18n);
  assert.equal(q.queue?.offers.length, 7);
  assert.equal(q.queue?.removals.length, 1);
  const last = q.lastAssessment!;
  assert.equal(last.exists, true);
  assert.equal(last.assessment?.mode, 1n);
  assert.equal(last.assessment?.reason, 2n);
  assert.deepEqual(last.assessment?.departures, [0n, 4n, 0n, 0n]);
  assert.equal(last.evidence?.rows.length, 4);
  assert.equal(last.evaluatedSeats.length, 4);
  assert.equal(last.evaluatedQueue?.removals.length, 1);
});

test('freshness, age, classes, service rows and due point come from the same pinned block', async () => {
  const { chain } = fixture();
  const q = (await readQuality(chain))!;
  assert.equal(assessmentFreshness(q).state, 'fresh');
  assert.deepEqual(assessmentAge(q), { rounds: 50n, seconds: 150n });
  assert.equal(observationAge(q), 60n);
  assert.deepEqual(dueState(q.status!), { roundsLeft: 400n, timeLeft: 150n, roundsDue: false, timeDue: false, due: false });

  const a = q.lastAssessment!.assessment!;
  assert.equal(classAt(a.classes, 0).verdict, 'healthy');
  const second = classAt(a.classes, 1);
  assert.equal(second.verdict, 'poor');
  assert.equal(second.poorVotes, true);
  assert.equal(classAt(a.classes, 2).verdict, 'unmeasured');
  const fourth = classAt(a.classes, 3);
  assert.equal(fourth.verdict, 'poor');
  assert.equal(fourth.silent, true);
  assert.equal(fourth.poorRoot, true);
});

test('applicants are outside the assignment; preview orders by stake then certification then id', async () => {
  const { chain } = fixture();
  const q = (await readQuality(chain))!;
  const view = applicantView(q);
  assert.equal(view.available, true);
  assert.deepEqual(view.rows.map((r) => r.offer.id), [10n, 11n, 12n, 13n, 14n, 15n]);
  assert.deepEqual(view.preview.map((a) => [a.offer.id, a.rank]), [[12n, 1], [11n, 2], [10n, 3]]);
  assert.match(view.rows.find((r) => r.offer.id === 13n)!.reasons.join(' '), /not eligible/);
  assert.match(view.rows.find((r) => r.offer.id === 14n)!.reasons.join(' '), /deferred/);
  assert.match(view.rows.find((r) => r.offer.id === 15n)!.reasons.join(' '), /eligible after progress 5000/);
});

test('an older assessment is marked historical, not applied to the current roster', async () => {
  const old = structuredClone(raw.assignment as Record<string, unknown>);
  old.assignmentDigest = `0x${'ab'.repeat(32)}`;
  const { chain } = fixture({ handlers: { vrQualityAssignment: () => old as V } });
  const q = (await readQuality(chain))!;
  const fresh = assessmentFreshness(q);
  assert.equal(fresh.state, 'historical');
  assert.match(fresh.reasons.join(' '), /older assignment digest/);
});

test('a missing read is unavailable when the kind is known, and old regen12 is left unchanged (null)', async () => {
  const missing = fixture({
    handlers: {
      vrQualityStatus: () => { throw new Error('execution reverted'); },
      vrQualityPolicy: () => { throw new Error('execution reverted'); },
      vrQualityAssignment: () => { throw new Error('execution reverted'); },
      vrQualityQueue: () => { throw new Error('execution reverted'); },
      vrLastAssessment: () => { throw new Error('execution reverted'); },
    },
  });
  assert.equal(await readQuality(missing.chain), null);

  const partial = fixture({
    handlers: {
      vrQualityStatus: () => { throw new Error('execution reverted'); },
      vrLastAssessment: () => { throw new Error('execution reverted'); },
    },
  });
  const q = (await readQuality(partial.chain, [], true))!;
  assert.equal(q.status, null);
  assert.match(q.statusError ?? '', /execution reverted/);
  assert.equal(q.policy?.policyId, 7n);
  assert.equal(assessmentFreshness(q).state, 'unavailable');
  assert.equal(applicantView(q).available, false);
});

test('before the first assessment exists=false and the assessment is reported as none', async () => {
  const none: Record<string, V> = {
    exists: false,
    assessment: {
      attempt: 0, resultId: ZERO, predecessor: ZERO, evaluatedAt: { progress: 0, ucTime: 0 }, policyId: 0, policyDigest: ZERO,
      evidenceDigest: ZERO, queueDigest: ZERO, mode: 0, outcome: 0, reason: 0,
      classes: { healthy: 0, poor: 0, unmeasured: 0, silent: 0, poorVotes: 0, poorRoot: 0, poorEvm: 0 }, departures: [],
    },
    evidence: {
      origin: ZERO, trHash: ZERO, statHash: ZERO, authorizedRound: 0, profile: 0, rootEpoch: 0, shardEpoch: 0, observationRound: 0,
      assignmentDigest: ZERO, n: 0, samples: 0, collectorWeight: 0, rows: [],
    },
    evaluatedSeats: [],
    evaluatedQueue: { offers: [], removals: [], excluded: 0, underbonded: 0 },
  };
  const { chain } = fixture({ handlers: { vrLastAssessment: () => none } });
  const q = (await readQuality(chain))!;
  assert.equal(q.lastAssessment?.exists, false);
  assert.equal(assessmentFreshness(q).state, 'none');
  assert.equal(assessmentAge(q), null);
});

test('next election is due only when both rounds and time reach the due point', async () => {
  const { chain } = fixture();
  const q = (await readQuality(chain))!;
  const roundsDue = { ...q.status!, nowClock: { progress: 4600n, ucTime: 1_000_050n } };
  assert.deepEqual(dueState(roundsDue), { roundsLeft: 0n, timeLeft: 150n, roundsDue: true, timeDue: false, due: false });
  const timeDue = { ...q.status!, nowClock: { progress: 4200n, ucTime: 1_000_200n } };
  assert.deepEqual(dueState(timeDue), { roundsLeft: 400n, timeLeft: 0n, roundsDue: false, timeDue: true, due: false });
  const both = { ...q.status!, nowClock: { progress: 4600n, ucTime: 1_000_200n } };
  assert.equal(dueState(both).due, true);
});

test('quality status and policy fields match the recorded ABI ordering', async () => {
  const { chain } = fixture();
  const q = (await readQuality(chain))! as QualityModel;
  assert.equal(q.status?.health, 0n);
  assert.equal(q.status?.caughtUp, true);
  assert.equal(q.status?.dueProgress, 4600n);
  assert.equal(q.status?.dueTime, 1_000_200n);
  assert.equal(q.status?.regular.rounds, 600n);
  assert.equal(q.status?.regular.ucSeconds, 1200n);
  assert.equal(q.status?.policyDigest, `0x${'33'.repeat(32)}`);
  assert.equal(q.policy?.poorRate.den, 2n);
  assert.equal(q.policy?.turnMin, 4n);
  assert.equal(q.policy?.minBond, 10_000n * 10n ** 18n);
});

// keep the imports used even if a future edit drops an assertion
void parseParam;
void status;
void assignment;
void queue;
void policy;
