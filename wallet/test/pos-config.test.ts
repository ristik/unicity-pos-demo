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

function fixtures(pos: Record<string, string>, record?: Record<string, string>) {
  const paths: string[] = [];
  const request: typeof fetch = async (path) => {
    paths.push(String(path));
    if (path === '/release/manifest.json') return Response.json({ genesis_hash: hash, pos });
    if (path === '/demo/pos-deployment.json') return record ? Response.json(record) : new Response(null, { status: 404 });
    throw new Error(`Unexpected path ${path}`);
  };
  return { request, paths };
}

test('PoS reads its addresses from the same-origin manifest', async () => {
  const { request, paths } = fixtures({ custody, election, rewardPool });
  assert.deepEqual(await readPublishedPos(chain, request), { custody, election, rewardPool });
  assert.deepEqual(paths, ['/release/manifest.json']);
});

test('an older manifest can use a genesis-bound demo reward pool, and a missing pool stays optional', async () => {
  const pos = { custody, election };
  assert.deepEqual(await readPublishedPos(chain, fixtures(pos, { genesis_hash: hash, rewardPool }).request), { ...pos, rewardPool });
  assert.deepEqual(await readPublishedPos(chain, fixtures(pos).request), { ...pos, rewardPool: '' });
  await assert.rejects(readPublishedPos(chain, fixtures(pos, { genesis_hash: '0xdead', rewardPool }).request), /different execution genesis/);
});
