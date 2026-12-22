/** The measured-service read model against the made-up fixture in fixtures/regen13-quality.json. No network, keys or transactions. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Chain, type Addresses } from '../src/pos/chain.js';
import { applicants, freshness, readQuality, verdict, type QualityModel } from '../src/pos/quality.js';
import { RpcError } from '../src/evm.js';
import { afterHandover, answer, fixture, QUALITY_READS, selectorFor, type Fixture } from './quality-mock.js';

const VR = '0xff00000000000000000000000000000000000003';

function mock(f: Fixture, failure?: Error) {
  const tags: string[] = [];
  const names: string[] = [];
  const evm = {
    rpc: async <T>(method: string, params: unknown[] = []): Promise<T> => {
      if (method === 'eth_blockNumber') return `0x${BigInt(f.block).toString(16)}` as T;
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

test('all views are read at one block', async () => {
  const m = mock(fixture());
  const q = (await readQuality(m.chain))!;
  assert.equal(q.block, 146n);
  assert.deepEqual(m.names, QUALITY_READS);
  assert.deepEqual([...new Set(m.tags)], ['0x92']);
  assert.equal(q.assignment.seats.length, 5);
  assert.equal(q.queue.offers.length, 11);
});

test('an older registry gives null, any other failure throws', async () => {
  const old = mock(fixture(), new RpcError('eth_call: execution reverted', undefined));
  assert.equal(await readQuality(old.chain), null);
  assert.deepEqual(old.names, ['vrQualityStatus']);
  await assert.rejects(readQuality(mock(fixture(), new Error('network down')).chain), /network down/);
});

test('a result is current only for the validators it judged', async () => {
  const q = await read(fixture());
  assert.equal(freshness(q), 'current');
  assert.equal(freshness(await read(afterHandover())), 'older');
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
  q.last.exists = false;
  assert.equal(freshness(q), 'none');
});

test('the contract classes in plain words', async () => {
  const { classes } = (await read(fixture())).last.assessment;
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => verdict(classes, i).text), ['Good', 'Good', 'Good', 'Below the limit', 'Not enough data']);
  assert.deepEqual(verdict(classes, 3).why, ['signatures', 'EVM block turns']);
  assert.equal(verdict({ ...classes, silent: 8n }, 3).text, 'Not taking part');
});

test('preview: larger stake first, then earlier application; those not eligible have no place', async () => {
  const rows = applicants(await read(fixture()));
  assert.deepEqual(rows.map((r) => [r.offer.id, r.place, r.waits]), [
    [12n, 1, []], [11n, 2, []], [10n, 3, []],
    [13n, null, ['incomplete']], [14n, null, ['one-election']], [15n, null, ['penalty']],
  ]);
});
