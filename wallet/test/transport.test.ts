import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { Nb2Error, RpcError, WalletError } from '@unicitylabs/native-bridge-plugin/nb2';
import { hex } from '../src/hex.js';
import { sealWaitMessage, stepError, transportRetry } from '../src/nb2.js';

const noSleep = async (): Promise<void> => undefined;

test('a missing payer policy maps to the pointer, by reason and by the old message', () => {
  for (const e of [new WalletError('PolicyRequired', 'explicit payer limits are required'), new Nb2Error('CapacityPreflight', 'explicit payer limits are required')]) {
    const out = stepError(e) as Error;
    assert.match(out.message, /reset to testnet defaults/);
  }
});

test('a retryable RPC error shows the rate-limit message, others stay as they are', () => {
  for (const status of [0, 429, 502, 503, 504]) {
    assert.equal((stepError(new RpcError(status, 0, 'x')) as Error).message, 'the public RPC is rate-limiting; wait a few seconds and run again');
  }
  const verdict = new RpcError(200, -32000, 'execution reverted');
  assert.equal(stepError(verdict), verdict);
  const other = new Error('boom');
  assert.equal(stepError(other), other);
});

test('a payer balance refusal tells the user to add UCT or wait for lower fees', () => {
  const refusal = new WalletError('InsufficientFunds', 'payer balance is below the gas cost');
  assert.match((stepError(refusal) as Error).message, /Add UCT or wait for fees to fall/);
  const exceededPolicy = new Nb2Error('CapacityPreflight', 'payer fee cap exceeded');
  assert.equal(stepError(exceededPolicy), exceededPolicy);
  const recovery = new Nb2Error('CapacityPreflight', 'insufficient free payer balance');
  assert.match((stepError(recovery) as Error).message, /Add UCT or wait for fees to fall/);
});

test('only an exact vault pacing refusal becomes a waiting message', () => {
  const selector = hex(keccak_256(new TextEncoder().encode('SealTooSoon(uint256)')).subarray(0, 4));
  const word = 'a4'.padStart(64, '0');
  const data = `0x${selector}${word}`;
  assert.match(sealWaitMessage(new RpcError(200, -32000, 'execution reverted', data)) ?? '', /The vault can pay again from block 164\./);
  for (const other of [`0x${selector}`, `0xffffffff${word}`, `${data}00`, data.slice(0, -1) + 'z']) {
    assert.equal(sealWaitMessage(new RpcError(200, -32000, 'execution reverted', other)), undefined);
  }
  assert.equal(sealWaitMessage(new RpcError(503, 0, 'gateway unavailable', data)), undefined);
});

test('transportRetry waits out retryable errors, and only those', async () => {
  let n = 0;
  const r = await transportRetry(async () => { if (++n < 3) throw new RpcError(429, 0, 'slow down'); return 'ok'; }, undefined, { sleep: noSleep });
  assert.equal(r, 'ok');
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(transportRetry(async () => { n++; throw new RpcError(200, -32000, 'revert'); }, undefined, { sleep: noSleep }), /revert/);
  assert.equal(n, 1);
});

test('transportRetry gives up after its budget and surfaces the error', async () => {
  let n = 0;
  await assert.rejects(transportRetry(async () => { n++; throw new RpcError(503, 0, 'busy'); }, undefined, { sleep: noSleep, budgetMs: 10_000, random: () => 0 }),
    (e: unknown) => e instanceof RpcError && e.retryable);
  assert.ok(n > 1 && n < 10);
});
