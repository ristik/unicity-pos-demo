/** The measured-service read model against answers recorded from a private test network. No network, keys or transactions. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Chain, type Addresses } from '../src/pos/chain.js';
import { SLOW_MS } from '../src/pos/config.js';
import { applicants, freshness, readQuality, Service, verdict, votesAllowed, type QualityModel } from '../src/pos/quality.js';
import { FN, type FnName } from '../src/pos/contracts.js';
import { Evm, RpcError } from '../src/evm.js';
import { answer, capped, encodeOut, fixture, QUALITY_READS, recorded, selectorFor, withApplicants, type Fixture } from './quality-mock.js';

const VR = '0xff00000000000000000000000000000000000003';

interface Faults { failure?: Error; replies?: Partial<Record<FnName, string | Error>> }

function mock(f: Fixture, faults: Faults | Error = {}) {
  const how: Faults = faults instanceof Error ? { failure: faults } : faults;
  const tags: string[] = [];
  const names: string[] = [];
  const evm = {
    rpc: async <T>(method: string, params: unknown[] = []): Promise<T> => {
      if (method === 'eth_blockNumber') return `0x${f.block.toString(16)}` as T;
      const [call, tag] = params as [{ to: string; data: string }, string];
      const name = QUALITY_READS.find((n) => selectorFor(n) === call.data.slice(2, 10));
      assert.ok(name, `unexpected call ${call.data.slice(0, 10)}`);
      assert.equal(call.to, VR);
      tags.push(tag);
      names.push(name);
      const reply = how.failure ?? how.replies?.[name] ?? answer(f, name);
      if (reply instanceof Error) throw reply;
      return reply as T;
    },
  };
  return { chain: new Chain('', { vr: VR } as Addresses, 0, evm), tags, names, how };
}

const read = async (f: Fixture): Promise<QualityModel> => {
  const q = await readQuality(mock(f).chain);
  assert.ok(typeof q !== 'string', `not read: ${String(q)}`);
  return q;
};
const reverted = (data?: string): RpcError => new RpcError('eth_call: execution reverted', data);
/** Error(string) */
const reason = (text: string): string => `0x08c379a0${encodeOut('string', text).slice(2)}`;

test('the ABI table reproduces the recorded answers byte for byte', () => {
  for (const key of ['hold', 'removal', 'start'] as const) {
    const f = fixture(key);
    for (const name of QUALITY_READS) assert.equal(answer(f, name), recorded()[key].returns[name], `${key} ${name}`);
  }
});

test('all views are read at one block', async () => {
  const m = mock(fixture('hold'));
  const q = (await readQuality(m.chain)) as QualityModel;
  assert.equal(q.block, 1512n);
  assert.deepEqual(m.names, QUALITY_READS);
  assert.deepEqual([...new Set(m.tags)], ['0x5e8']);
  assert.deepEqual(q.assignment.seats.map((x) => [x.id, x.weight]), [[1n, 4n], [2n, 4n], [3n, 4n], [4n, 4n], [6n, 3n]]);
});

test('only a missing function means an older registry', async () => {
  for (const reply of [reverted(), reverted('0x'), '0x']) {
    const m = mock(fixture('hold'), { replies: { vrQualityStatus: reply, vrQualityPolicy: reply } });
    assert.equal(await readQuality(m.chain), 'old');
    assert.deepEqual(m.names, ['vrQualityStatus', 'vrQualityPolicy']);
  }
  for (const failure of [new Error('network down'), reverted(reason('try later')), new RpcError('eth_call: header not found')]) {
    await assert.rejects(readQuality(mock(fixture('hold'), failure).chain), (e) => e === failure);
  }
  // one view missing while the other answers is a failure, not an older registry
  await assert.rejects(readQuality(mock(fixture('hold'), { replies: { vrQualityStatus: reverted() } }).chain), /execution reverted/);
  await assert.rejects(readQuality(mock(fixture('hold'), { replies: { vrQualityQueue: reverted() } }).chain), /execution reverted/);
});

test('a registry of the new kind under proof of authority is reported as not supported', async () => {
  const poa = fixture('hold');
  poa.policy.minBond = 0n;
  assert.equal(await readQuality(mock(poa).chain), 'unsupported');
  const unmeasured = mock(fixture('hold'), reverted(reason('quality facet')));
  assert.equal(await readQuality(unmeasured.chain), 'unsupported');
});

test('a changed or oversized layout is refused', async () => {
  const good = (name: FnName): string => answer(fixture('hold'), name);
  const oldPolicy = encodeOut(FN.vrQualityPolicy.out.replace('uint128 maxVotingStake,', ''), fixture('hold').policy);
  const cases: [FnName, string][] = [
    ['vrQualityPolicy', oldPolicy],
    ...QUALITY_READS.flatMap((n): [FnName, string][] => [[n, `${good(n)}${'0'.repeat(64)}`], [n, good(n).slice(0, -64)]]),
    ['vrQualityStatus', `0x${'f'.repeat(64)}${good('vrQualityStatus').slice(66)}`],
    ['vrQualityQueue', `0x${'0'.repeat(100_000)}`],
  ];
  for (const [name, reply] of cases) {
    await assert.rejects(readQuality(mock(fixture('hold'), { replies: { [name]: reply } }).chain), /ABI|layout|larger/, `${name} ${reply.length}`);
  }
});

test('values that do not fit are refused', async () => {
  const bad: [RegExp, (f: Fixture) => void][] = [
    [/health/, (f) => { f.status.health = 4n; }],
    [/time/, (f) => { f.status.dueTime = 1n << 60n; }],
    [/stake limits/, (f) => { f.policy.bondUnit = 0n; }],
    [/stake limits/, (f) => { f.policy.maxVotingStake = 1n; }],
    [/limits/, (f) => { f.policy.poorRate = { num: 1n, den: 0n }; }],
    [/validators/, (f) => { f.assignment.seats.length = 3; }],
    [/validator order/, (f) => { f.assignment.seats.reverse(); }],
    [/votes/, (f) => { f.assignment.seats[0]!.weight = 0n; }],
    [/disagree/, (f) => { f.assignment.assignmentDigest = `0x${'12'.repeat(32)}`; }],
    [/applicants/, (f) => { f.queue.offers = Array.from({ length: 21 }, (_, i) => ({ ...f.queue.offers[0]!, id: BigInt(i + 1) })); }],
    [/applicants/, (f) => { f.queue.offers.reverse(); }],
    [/queue/, (f) => { f.queue.excluded = 32n; }],
    [/lengths/, (f) => { (f.lastAssessment.evidence.rows as unknown[]).pop(); }],
    [/lengths/, (f) => { (f.lastAssessment.assessment.departures as unknown[]).pop(); }],
    [/unknown value/, (f) => { f.lastAssessment.assessment.mode = 3n; }],
    [/unknown value/, (f) => { f.lastAssessment.assessment.reason = 5n; }],
    [/later than now/, (f) => { f.lastAssessment.assessment.evaluatedAt = { progress: 1n << 40n, ucTime: 1n }; }],
    [/counts/, (f) => { (f.lastAssessment.evidence.rows as { inclusions: bigint }[])[0]!.inclusions = 41n; }],
  ];
  for (const [what, change] of bad) {
    const f = fixture('hold');
    change(f);
    await assert.rejects(read(f), what);
  }
  const digest = `0x${'34'.repeat(32)}`;
  const status = encodeOut(FN.vrQualityStatus.out, { ...fixture('hold').status, policyDigest: digest });
  await assert.rejects(readQuality(mock(fixture('hold'), { replies: { vrQualityStatus: status } }).chain), /policy digest/);
});

test('a good reading stays when a later one fails', async () => {
  const m = mock(fixture('hold'));
  const service = new Service();
  await service.poll(m.chain);
  const first = service.model;
  assert.equal(service.kind, 'measured');
  for (const failure of [reverted(), reverted(reason('quality facet')), new Error('network down')]) {
    m.how.failure = failure;
    await assert.rejects(service.poll(m.chain));
    assert.equal(service.kind, 'measured');
    assert.equal(service.model, first);
  }
  m.how.failure = undefined;
  await service.poll(m.chain);
  assert.notEqual(service.model, first);
});

test('a request that gets no answer ends', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = ((_: unknown, init: { signal: AbortSignal }) => new Promise((_, reject) => {
    const hold = setInterval(() => {}, 1000);
    init.signal.addEventListener('abort', () => { clearInterval(hold); reject(init.signal.reason); });
  })) as typeof fetch;
  try {
    await assert.rejects(new Evm('http://unused', 1n, 30).rpc('eth_blockNumber'), /time|abort/i);
  } finally {
    globalThis.fetch = real;
  }
});

test('stake above the ceiling gives no votes', async () => {
  const q = await read(capped(fixture('hold')));
  assert.deepEqual(q.assignment.seats.map((s) => [votesAllowed(q.policy, s.principal), s.rawWeight]), [[20n, 20n], [20n, 10n], [20n, 20n], [20n, 20n], [20n, 20n]]);
  const none = await read(fixture('hold'));
  assert.equal(votesAllowed(none.policy, none.assignment.seats[0]!.principal), 4n);
});

test('a result is current only for the validators it judged', async () => {
  const q = await read(fixture('hold'));
  assert.equal(freshness(q), 'current');
  assert.equal(freshness(await read(fixture('removal'))), 'older');
  assert.equal(freshness(await read(fixture('start'))), 'none');
  for (const change of [
    (x: QualityModel) => { x.status.acknowledgedDigest = `0x${'12'.repeat(32)}`; },
    (x: QualityModel) => { x.assignment.shardEpoch++; },
    (x: QualityModel) => { x.assignment.rootEpoch++; },
    (x: QualityModel) => { x.assignment.assignmentId = `0x${'13'.repeat(32)}`; },
  ]) {
    const x = structuredClone(q);
    change(x);
    assert.equal(freshness(x), 'older');
  }
});

test('a result whose validator list differs from the current one rates nobody', async () => {
  type Seats = { [k: string]: unknown }[];
  const judged = (f: Fixture): Seats => (f.lastAssessment as unknown as { evaluatedSeats: Seats }).evaluatedSeats;
  for (const change of [
    (x: Seats) => { [x[0], x[1]] = [{ ...x[0]!, payee: x[1]!.payee }, { ...x[1]!, payee: x[0]!.payee }]; },
    (x: Seats) => { x[4]!.id = 7n; },
    (x: Seats) => { x[2]!.evmKeyHash = `0x${'14'.repeat(32)}`; },
    (x: Seats) => { x[3]!.weight = 1n; },
  ]) {
    const f = fixture('hold');
    change(judged(f));
    assert.equal(freshness(await read(f)), 'mismatch');
  }
  // the locked stake is read at the present block
  const f = fixture('hold');
  judged(f)[0]!.principal = 1n;
  assert.equal(freshness(await read(f)), 'current');
});

test('an older registry is asked again after a while', async () => {
  const m = mock(fixture('hold'), reverted());
  const service = new Service();
  await service.poll(m.chain, 1_000_000);
  assert.equal(service.kind, 'old');
  m.how.failure = undefined;
  await service.poll(m.chain, 1_000_000 + SLOW_MS - 1);
  assert.equal(m.names.length, 2);
  await service.poll(m.chain, 1_000_000 + SLOW_MS);
  assert.equal(service.kind, 'measured');
  assert.equal(service.model!.block, 1512n);
});

test('a response is not read beyond the size limit', async () => {
  const real = globalThis.fetch;
  let pulled = 0;
  globalThis.fetch = (async () => new Response(new ReadableStream({
    pull(c) { pulled++; c.enqueue(new Uint8Array(1024).fill(0x20)); },
  }))) as typeof fetch;
  try {
    await assert.rejects(new Evm('http://unused', 1n).rpc('eth_call', [], 8192), /larger/);
    assert.ok(pulled < 20, String(pulled));
    globalThis.fetch = (async () => new Response('{"result":"0x2a"}')) as typeof fetch;
    assert.equal(await new Evm('http://unused', 1n).rpc('eth_call', [], 8192), '0x2a');
  } finally {
    globalThis.fetch = real;
  }
});

test('the contract classes in plain words', async () => {
  const { classes } = (await read(fixture('hold'))).last.assessment;
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => verdict(classes, i).text), ['Good', 'Below the limit', 'Below the limit', 'Not below the limit', 'Good']);
  assert.deepEqual(verdict(classes, 1).why, ['signatures', 'EVM block turns']);
  assert.deepEqual(verdict(classes, 2).why, ['consensus turns']);
  assert.equal(verdict({ ...classes, silent: 2n }, 1).text, 'Not taking part');
  assert.equal(verdict({ ...classes, healthy: 0n, unmeasured: 1n }, 0).text, 'Not enough data');
});

test('preview: larger stake first, then earlier application; those not eligible have no place', async () => {
  const rows = applicants(await read(withApplicants(fixture('hold'))));
  assert.deepEqual(rows.map((r) => [r.offer.id, r.place, r.waits]), [
    [11n, 1, []], [10n, 2, []], [12n, null, ['incomplete']], [13n, null, ['penalty']],
  ]);
});
