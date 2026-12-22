/** The measured-service read model against answers recorded from a private test network. No network, keys or transactions. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Chain, type Addresses } from '../src/pos/chain.js';
import { applicants, freshness, readQuality, verdict, type QualityModel } from '../src/pos/quality.js';
import { RpcError } from '../src/evm.js';
import { answer, fixture, QUALITY_READS, recorded, selectorFor, withApplicants, type Fixture } from './quality-mock.js';

const VR = '0xff00000000000000000000000000000000000003';

function mock(f: Fixture, failure?: Error) {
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
      if (failure) throw failure;
      return answer(f, name) as T;
    },
  };
  return { chain: new Chain('', { vr: VR } as Addresses, 0, evm), tags, names };
}

const read = async (f: Fixture): Promise<QualityModel> => (await readQuality(mock(f).chain))!;

test('the ABI table reproduces the recorded answers byte for byte', () => {
  for (const key of ['hold', 'removal', 'start'] as const) {
    const f = fixture(key);
    for (const name of QUALITY_READS) assert.equal(answer(f, name), recorded()[key].returns[name], `${key} ${name}`);
  }
});

test('all views are read at one block', async () => {
  const m = mock(fixture('hold'));
  const q = (await readQuality(m.chain))!;
  assert.equal(q.block, 1512n);
  assert.deepEqual(m.names, QUALITY_READS);
  assert.deepEqual([...new Set(m.tags)], ['0x5e8']);
  assert.deepEqual(q.assignment.seats.map((x) => [x.id, x.weight]), [[1n, 4n], [2n, 4n], [3n, 4n], [4n, 4n], [6n, 3n]]);
});

test('an older registry or one without stake election gives null, any other failure throws', async () => {
  const old = mock(fixture('hold'), new RpcError('eth_call: execution reverted', undefined));
  assert.equal(await readQuality(old.chain), null);
  assert.deepEqual(old.names, ['vrQualityStatus']);
  assert.equal(await readQuality(mock(fixture('hold'), new Error('ABI: read past the end (32 > 0)')).chain), null);
  const poa = fixture('hold');
  poa.policy.minBond = 0n;
  assert.equal(await readQuality(mock(poa).chain), null);
  await assert.rejects(readQuality(mock(fixture('hold'), new Error('network down')).chain), /network down/);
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
