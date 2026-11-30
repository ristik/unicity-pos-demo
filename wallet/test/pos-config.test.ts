import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPublishedPos } from '../src/pos/config.js';
import type { Chain } from '../src/pos/chain.js';

const hash = `0x${'ab'.repeat(32)}`;
const custody = `0x${'11'.repeat(20)}`;
const election = `0x${'22'.repeat(20)}`;
const rewardPool = `0x${'33'.repeat(20)}`;
const chain: Pick<Chain, 'raw'> = {
  async raw<T>(method: string, params?: unknown[]): Promise<T> {
    assert.equal(method, 'eth_getBlockByNumber');
    assert.deepEqual(params, ['0x0', false]);
    return { hash } as T;
  },
};

function fixtures(pos: Record<string, string>, record = new Response(null, { status: 404 })) {
  const paths: string[] = [];
  const request: typeof fetch = async (path) => {
    paths.push(String(path));
    if (path === '/release/manifest.json') return Response.json({ genesis_hash: hash, pos });
    if (path === '/demo/pos-deployment.json') return record;
    throw new Error(`Unexpected path ${path}`);
  };
  return { request, paths };
}

test('PoS reads its addresses from the same-origin manifest', async () => {
  const { request, paths } = fixtures({ custody, election, rewardPool });
  assert.deepEqual(await readPublishedPos(chain, { request }), { custody, election, rewardPool });
  assert.deepEqual(paths, ['/release/manifest.json']);
});

test('an older manifest can use a genesis-bound demo reward pool, and a missing pool stays optional', async () => {
  const pos = { custody, election };
  const present = await readPublishedPos(chain, fixtures(pos, Response.json({ genesis_hash: hash, rewardPool })));
  assert.equal(await present?.readLegacyRewardPool?.(), rewardPool);
  const missing = await readPublishedPos(chain, fixtures(pos));
  assert.equal(await missing?.readLegacyRewardPool?.(), '');
});

test('a compatibility lookup returning HTTP 503 leaves the validated manifest addresses available', async () => {
  const { request, paths } = fixtures({ custody, election }, new Response(null, { status: 503 }));
  const published = await readPublishedPos(chain, { request });
  assert.ok(published?.readLegacyRewardPool);
  assert.equal(published.custody, custody);
  assert.equal(published.election, election);
  assert.equal(published.rewardPool, '');
  assert.deepEqual(paths, ['/release/manifest.json']);
  await assert.rejects(published.readLegacyRewardPool(), /HTTP 503/);
});

test('a malformed or wrong-genesis demo record cannot supply the reward pool address', async () => {
  const pos = { custody, election };
  const wrong = await readPublishedPos(chain, fixtures(pos, Response.json({ genesis_hash: '0xdead', rewardPool })));
  const malformed = await readPublishedPos(chain, fixtures(pos, Response.json([])));
  assert.ok(wrong?.readLegacyRewardPool);
  assert.ok(malformed?.readLegacyRewardPool);
  await assert.rejects(wrong.readLegacyRewardPool(), /different execution genesis/);
  await assert.rejects(malformed.readLegacyRewardPool(), /Invalid published RewardPool record/);
});

test('an explicit reward pool override skips the compatibility lookup', async () => {
  const { request, paths } = fixtures({ custody, election }, new Response(null, { status: 503 }));
  assert.deepEqual(await readPublishedPos(chain, { request, rewardPoolOverride: rewardPool }), { custody, election, rewardPool });
  assert.deepEqual(paths, ['/release/manifest.json']);
});
