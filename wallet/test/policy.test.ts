import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PolicyPrefill, REFERENCE_POLICY, defaultPayerPolicy, prefillPolicy, readPayerPolicy } from '../src/recovery.js';

test('default payer policy follows the release limits and the gateway gas price', () => {
  const p = readPayerPolicy(defaultPayerPolicy({ gas: 30_000_000n, signedBytes: 131_072n, calldataBytes: 65_536n, gasPrice: 5_000_000n }));
  assert.equal(p.gas, 30_000_000n);
  assert.equal(p.signedBytes, 131_072);
  assert.equal(p.calldataBytes, 65_536);
  assert.equal(p.maxFeePerGas, 50_000_000n);
  assert.equal(p.maxPriorityFeePerGas, 5_000_000n);
  assert.equal(p.maxTransactionFee, 30_000_000n * 50_000_000n);
  assert.equal(p.feeBudget, REFERENCE_POLICY.feeBudget);
  assert.ok(p.feeBudget >= p.maxTransactionFee!);
  assert.equal(p.maxNonce, 100n);
  assert.deepEqual(p.archives, []);
});

test('default payer policy reproduces the reference policy at the reference price and floors a lower one', () => {
  const ref = { gas: 24_000_000n, signedBytes: 524_288, calldataBytes: 393_216, gasPrice: 1_000_000n };
  const p = readPayerPolicy(defaultPayerPolicy(ref));
  assert.equal(p.maxFeePerGas, 10_000_000n);
  assert.equal(p.maxPriorityFeePerGas, 1_000_000n);
  assert.equal(p.maxTransactionFee, 240_000_000_000_000n);
  assert.deepEqual(readPayerPolicy(defaultPayerPolicy({ ...ref, gasPrice: 7n })), p);
});

test('default payer policy falls back to the reference constants', () => {
  const p = readPayerPolicy(defaultPayerPolicy({}));
  assert.equal(p.gas, 24_000_000n);
  assert.equal(p.signedBytes, 524_288);
  assert.equal(p.calldataBytes, 393_216);
  assert.equal(p.maxFeePerGas, 10_000_000n);
});

test('default payer policy keeps the fee budget above several maximal transactions at a high gas price', () => {
  const p = readPayerPolicy(defaultPayerPolicy({ gas: 24_000_000n, gasPrice: 5_000_000_000n }));
  assert.equal(p.maxTransactionFee, 24_000_000n * 50_000_000_000n);
  assert.ok(p.feeBudget >= p.maxTransactionFee!);
  assert.equal(p.feeBudget, p.maxTransactionFee! * 20n);
});

test('prefill fills an empty box and never touches what the user typed', () => {
  const next = defaultPayerPolicy({ gasPrice: 2_000_000n });
  assert.equal(prefillPolicy('', null, next), next);
  assert.equal(prefillPolicy('  \n', null, next), next);
  assert.equal(prefillPolicy('{"gas":"1"}', null, next), undefined);
  assert.equal(prefillPolicy('{"gas":"1"}', '{"gas":"2"}', next), undefined);
});

test('an unpriced prefill is replaced once a price is read, unless the user edited it', () => {
  const unpriced = defaultPayerPolicy({});
  const priced = defaultPayerPolicy({ gasPrice: 3_000_000n });
  assert.equal(prefillPolicy(unpriced, unpriced, priced), priced);
  assert.equal(prefillPolicy(`${unpriced} `, unpriced, priced), undefined);
  assert.equal(prefillPolicy(priced, null, unpriced), undefined);
});

test('a slow policy read blocks later reads and a stopped prefill cannot update the form', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const prefill = new PolicyPrefill();
  let resolveFirst!: (value: string) => void;
  const first = new Promise<string>((resolve) => { resolveFirst = resolve; });
  const events: string[] = [];
  const pending = prefill.run(() => { events.push('first read'); return first; }, () => {
    assert.fail('superseded prefill applied');
  });
  await Promise.resolve();
  t.mock.timers.tick(60_000);
  prefill.stop();
  const next = prefill.run(async () => { events.push('second read'); return 'second'; }, (value) => {
    events.push(value);
    return false;
  });
  await Promise.resolve();
  assert.deepEqual(events, ['first read']);
  resolveFirst('old');
  await Promise.all([pending, next]);
  assert.deepEqual(events, ['first read', 'second read', 'second']);
});

test('disconnect clears a scheduled automatic policy retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const prefill = new PolicyPrefill();
  let reads = 0;
  await prefill.run(async () => ++reads, () => true);
  t.mock.timers.tick(20_000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(reads, 2);
  prefill.stop();
  t.mock.timers.tick(60_000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(reads, 2);
});
