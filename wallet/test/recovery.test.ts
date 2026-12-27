import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import {
  EvmReader, RecoveryAuthority, RecoverySession, RpcError, SELECTOR, TEST_PARAMS, TOPIC, buildHistory, decodeSignedTx,
  evidenceOf, redeemCalldata, recoveryRpcSource, revertData, signTx, verifyReturn, verdictAbi,
  type JsonRpc, type GasModel, type RecoveryEvent,
} from '@unicitylabs/native-bridge-plugin/nb2';
import { DEFAULTS } from '../src/config.js';
import { eqBytes as eq, hex, unhex } from '../src/hex.js';
import { IdbKv } from '../src/idb.js';
import { burnerFrom } from '../src/keys.js';
import { begin, end, installFetchTrace, reportStepFailure } from '../src/trace.js';
import * as nb2 from '../src/nb2.js';
import { encodeReturnBackup, ReturnGasShortfall } from '../src/recovery.js';
import { caps, recoveryFixture, selector } from './recovery-world.js';
import { key } from './world.js';

const hx = (b: Uint8Array) => `0x${hex(b)}`;

const isSegmentLookup = (method: string, params: unknown[]): boolean =>
  method === 'eth_getLogs' && (params[0] as { topics?: string[] }).topics?.[0] === hx(TOPIC.SegmentSealed);

const gas: GasModel = { name: 'fixture without ordinary admission', depositGasLimit: () => 1_000_000n, redeemGasLimit: () => null };

test('native test preflight reports the SDK reserve and actual balance before any burn signature', async (t) => {
  const { root, chain, aggregator, rpc, release, pins } = await recoveryFixture();
  const me = burnerFrom(key('native test payer without gas'));
  const journal = new IdbKv('a', new IDBFactory());
  chain.fund(unhex(me.evmAddress), 10n ** 18n);
  const session = await nb2.openSession({
    settings: DEFAULTS, me, trust: root.trust, journal, rpc, aggregator, gas,
    published: { release, pins: { ...pins, disposableTestnet: true }, bundle: root.bundle, publishedPin: hx(root.pin), pluginCommit: '', url: '' },
    backup: async () => undefined, refreshTrust: async () => root.trust,
  });
  const deposit = await nb2.planDeposit(session, 19n);
  await nb2.sendDeposit(session, deposit.intent);
  const { token } = await nb2.mint(session, deposit.intent);
  const recipient = unhex(me.evmAddress);
  const plan = () => nb2.planReturn(session, token, recipient, undefined, journal, caps);
  const funded = await plan();
  const reserve = BigInt(funded.record.recovery!.totalFee);
  assert.ok(reserve > 0n);

  const shortfall = (available: bigint) => (error: unknown) => {
    assert.ok(error instanceof ReturnGasShortfall);
    assert.equal(error.required, reserve);
    assert.equal(error.available, available);
    return true;
  };
  const ownerSign = t.mock.method(session.owner, 'signUnlock');
  const before = aggregator.calls;
  chain.balances.set(hex(recipient), 0n);
  await assert.rejects(plan(), shortfall(0n));
  await assert.rejects(() => nb2.planReturn(session, token, recipient, undefined, journal, { ...caps, feeBudget: 1n }), shortfall(0n));
  chain.balances.set(hex(recipient), reserve - 1n);
  await assert.rejects(() => nb2.burn(session, funded.returnId, journal, async () => assert.fail('backup after refusal'), undefined, caps), shortfall(reserve - 1n));
  assert.equal(ownerSign.mock.callCount(), 0);
  assert.equal(aggregator.calls, before);
  assert.equal((await nb2.returnRecord(session, hx(funded.returnId)))!.status, 'planned');

  chain.balances.set(hex(recipient), reserve);
  await assert.rejects(() => nb2.planReturn(session, token, recipient, undefined, journal, { ...caps, feeBudget: reserve - 1n }), { rule: 'CapacityPreflight' });
});

test('continuation waits for finalized import, resumes throttled signed bytes and reaches certified Paid', async (t) => {
  const { root, cfg, chain, deployment, recovery, aggregator, rpc, release, pins } = await recoveryFixture();
  const factory = new IDBFactory();
  const me = burnerFrom(key('browser holder'));
  chain.fund(unhex(me.evmAddress), 10n ** 18n);
  let kv = new IdbKv('a', factory);
  const open = (rpc: JsonRpc) => nb2.openSession({
    settings: DEFAULTS, me, trust: root.trust, journal: kv, rpc, aggregator, gas,
    published: { release, pins, bundle: root.bundle, publishedPin: hx(root.pin), pluginCommit: '', url: '' },
    backup: async () => undefined, refreshTrust: async () => root.trust,
  });
  let browser = await open(rpc);
  const deposit = await nb2.planDeposit(browser, 19n);
  await nb2.sendDeposit(browser, deposit.intent);
  const { token } = await nb2.mint(browser, deposit.intent);
  const eligible = await nb2.planReturn(browser, token, unhex(me.evmAddress), undefined, kv, caps);
  assert.ok(eligible.record.recovery);
  await nb2.burn(browser, eligible.returnId, kv, async (backup) => assert.ok(JSON.parse(backup).pending.burnRequest), undefined, caps);
  const rec = (await nb2.returnRecord(browser, hx(eligible.returnId)))!;
  const nonce = await browser.bridge.evm.nonce(browser.signer.address);
  const priorCall = redeemCalldata(unhex(rec.burned!), unhex(rec.eta!), BigInt(rec.a), new Uint8Array());
  const ordinary = await signTx(browser.signer, { chainId: cfg.chainId, nonce, maxFeePerGas: 15n,
    maxPriorityFeePerGas: 1n, gas: 1_000_000n, to: cfg.vault, value: 0n, data: priorCall });
  const durable = (await browser.bridge.journal.retForUpdate(rec.returnId))!;
  durable.sends.push({ hash: hx(ordinary.hash), raw: hx(ordinary.raw), nonce: String(nonce), gas: '1000000', at: '0' });
  durable.status = 'submitted';
  await browser.bridge.journal.putReturn(durable);
  const backup = async () => JSON.parse(await encodeReturnBackup(nb2.recoveryWallet(browser, kv),
    (await nb2.returnRecord(browser, rec.returnId))!));
  assert.equal((await backup()).handoff, 'active');
  const stored = `return/recovery/${hx(chain.domain)}/${rec.returnId}`;
  const read = async () => JSON.parse((await kv.get(stored))!);

  const evidence = evidenceOf(unhex(rec.burned!));
  const session = await RecoverySession.create(chain.gamma, evidence, new RecoveryAuthority(root.trust, async () => undefined), TEST_PARAMS, deployment);
  const verdict = await verifyReturn(chain.gamma, evidence, root.trust, TEST_PARAMS);
  const reader = new EvmReader(rpc);
  let last: { hash: Uint8Array; event: RecoveryEvent; end: number } | undefined;
  chain.coldCall = async (vault, to, data) => {
    if (eq(to, recovery)) {
      assert.ok(!last);
      const packet = await session.run(0, rec.recovery!.runCuts[0], root.trust);
      assert.deepEqual(data, packet.calldata);
      last = { hash: decodeSignedTx(unhex((await read()).pending.raw)).hash, event: packet.event, end: packet.end };
      return [{ address: recovery, topics: packet.event.topics, data: packet.event.data }];
    }
    if (eq(to, cfg.vault) && hx(data.subarray(0, 4)) === selector('redeemRecovered(bytes)')) {
      assert.ok(last);
      const proof = await recoveryRpcSource(reader, last.hash)(deployment.recovery, last.event);
      const packet = await session.gaps('redeemRecovered', root.trust, proof!, { seq: 1n }, []);
      assert.deepEqual(data, packet.calldata);
      const history = buildHistory([], verdict.eta, verdict.minSegment, verdict.minSegment, unhex(rec.startHead));
      vault.redeem(verdict.eta, verdict.minSegment, history.history, { ret: verdictAbi(verdict) });
      return [];
    }
    return undefined;
  };
  let sent = 0;
  const offered: string[] = [];
  let preflightData: string | undefined;
  let rejectSegmentLogs = false;
  let hideRawTransaction = false;
  const interrupted: JsonRpc = {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      if (rejectSegmentLogs && isSegmentLookup(method, params)) {
        throw new RpcError(200, -32000, 'primary-private-marker', { secret: 'primary-data' });
      }
      if (hideRawTransaction && method === 'eth_getRawTransactionByBlockHashAndIndex') return null as T;
      // coldCall models mined changes; a finalized eth_call must not advance its cursor.
      if (method === 'eth_call' && typeof params[1] === 'object') {
        assert.equal((await read()).pending?.raw, sent === 0 ? offered[0] : undefined);
        preflightData = (params[0] as { data: string }).data;
        if (preflightData === hx(priorCall)) {
          throw new RpcError(200, 3, 'execution reverted', hx(revertData('StaleEndpoint', 0n, 2n)));
        }
        assert.equal((params[0] as { from: string }).from, me.evmAddress);
        assert.equal((params[1] as { requireCanonical: boolean }).requireCanonical, true);
        return '0x' as T;
      }
      if (method === 'eth_sendRawTransaction') {
        const raw = String(params[0]);
        assert.equal(hx(decodeSignedTx(unhex(raw)).request.data), preflightData);
        offered.push(raw);
        if (offered.length === 1) throw new RpcError(429, 0, 'rate limit');
        const result = await rpc.call<T>(method, params);
        if (++sent === 1) throw new Error('browser interrupted after send');
        return result;
      }
      return rpc.call<T>(method, params);
    },
  };
  browser = await open(interrupted);
  const redeem = () => nb2.redeem(browser, eligible.returnId, undefined, 0, 0, kv, caps);
  chain.importedTipEpoch = 0n;
  await assert.rejects(redeem, { reason: 'ImportLag', retryable: true });
  assert.equal(sent, 0);
  assert.equal((await read()).pending, undefined);
  chain.importedTipEpoch = 1n;
  const pending = await redeem();
  assert.equal(offered.length, 1);
  assert.equal(sent, 0);
  const raw = offered[0];
  const { hash } = decodeSignedTx(unhex(raw));
  assert.deepEqual(pending, { state: 'pending', txHash: hash });
  assert.equal((await read()).pending.raw, raw);
  kv = new IdbKv('a', factory);
  browser = await open(interrupted);
  await assert.rejects(redeem, /browser interrupted after send/);
  assert.deepEqual(offered, [raw, raw]);
  assert.equal((await read()).pending.raw, raw);
  kv = new IdbKv('a', factory);
  browser = await open(interrupted);
  const checkpoint = await redeem();
  assert.equal(checkpoint.state, 'checkpoint');
  assert.equal(checkpoint.state === 'checkpoint' && checkpoint.stage, 'Complete');
  assert.equal(sent, 1);
  assert.equal((await read()).pending, undefined);
  assert.equal((await read()).cuts[0].nonce, String(nonce));
  assert.equal((await read()).ordinaryHandoff, hx(ordinary.hash));
  hideRawTransaction = true;
  assert.equal((await backup()).handoff, 'active');
  hideRawTransaction = false;
  const exported = await backup();
  assert.equal(exported.handoff, undefined);
  assert.equal(exported.activePayer, undefined);
  await session.verifyComplete(root.trust, unhex(exported.complete.location.proof), BigInt(exported.complete.seq));
  assert.equal((await nb2.returnRecord(browser, rec.returnId))?.sends[0].hash, hx(ordinary.hash));

  // The checkpoint is recorded, but a lagging nonce read asks recovery to resolve its saved lower nonce.
  const evm = browser.bridge.evm;
  const tx = decodeSignedTx(unhex(raw));
  const nonceOf = evm.nonce.bind(evm);
  const receiptOf = evm.receipt.bind(evm);
  const staleNonce = t.mock.method(evm, 'nonce', (from: Uint8Array, at: Parameters<typeof nonceOf>[1]) => typeof at === 'bigint' && eq(from, tx.from)
    ? Promise.resolve(tx.request.nonce) : nonceOf(from, at));
  let receiptVisible = false;
  const receipt = t.mock.method(evm, 'receipt', (hash: Uint8Array) => !receiptVisible && eq(hash, tx.hash) ? Promise.resolve(null) : receiptOf(hash));
  const replay = t.mock.method(evm, 'sendRaw', async (bytes: Uint8Array) => {
    assert.deepEqual(bytes, unhex(raw));
    assert.ok(receipt.mock.calls.some(({ arguments: [hash] }) => eq(hash, tx.hash)));
    throw new RpcError(429, 0, 'rate limit');
  });
  const saved = await read();
  assert.deepEqual(await redeem(), { state: 'pending', txHash: tx.hash });
  assert.equal(replay.mock.callCount(), 1);
  assert.deepEqual(await read(), saved);
  receiptVisible = true;
  assert.deepEqual(await redeem(), { state: 'pending', txHash: tx.hash });
  assert.equal(replay.mock.callCount(), 1, 'a visible receipt prevents a re-offer despite the stale nonce');
  replay.mock.restore();
  receipt.mock.restore();
  staleNonce.mock.restore();

  // Force the real recovery step to ask all readers for the next certified segment.
  const state = evm.vaultState.bind(evm);
  const fetchBefore = globalThis.fetch;
  const errorBefore = console.error;
  const logged: unknown[][] = [];
  let failedArchiveCalls = 0;
  rejectSegmentLogs = true;
  evm.vaultState = async (vault) => ({ ...await state(vault), segment: 1n });
  globalThis.fetch = async (_input, init) => {
    const { id, method, params } = JSON.parse(String(init?.body));
    if (isSegmentLookup(method, params)) {
      failedArchiveCalls++;
      return Response.json({ jsonrpc: '2.0', id, error: { code: -32000, message: 'archive-private-marker', data: { secret: 'archive-data' } } });
    }
    return Response.json({ jsonrpc: '2.0', id, result: await rpc.call(method, params) });
  };
  installFetchTrace();
  console.error = (...args: unknown[]) => { logged.push(args); };
  const trace = begin();
  let status: ReturnType<typeof reportStepFailure> | undefined;
  try {
    await nb2.redeem(browser, eligible.returnId, undefined, 0, 0, kv, { ...caps, archives: ['/archive-rpc'] });
  } catch (error) {
    status = reportStepFailure(error);
  } finally {
    end(trace);
    evm.vaultState = state;
    globalThis.fetch = fetchBefore;
    console.error = errorBefore;
    rejectSegmentLogs = false;
  }
  assert.equal(failedArchiveCalls, 1);
  assert.equal(status?.ok, false);
  assert.match(status!.text, /No configured reader supplied certified segment history/);
  assert.deepEqual(trace.facts.at(-1), ['error', status!.text]);
  assert.deepEqual(logged, [[status!.text]]);
  assert.doesNotMatch(JSON.stringify({ status, trace, logged }), /private-marker|archive-data|primary-data/);
  assert.equal(sent, 1, 'failed archive lookups must leave the continuation unsigned');
  chain.importedTipEpoch = 0n;
  await assert.rejects(redeem, { reason: 'ImportLag', retryable: true });
  assert.equal((await read()).pending, undefined);
  assert.equal(sent, 1);
  chain.importedTipEpoch = 1n;
  assert.equal((await redeem()).state, 'paid');
  assert.equal(sent, 2);
  assert.equal(chain.vault.events.filter((event) => event.name === 'Paid').length, 1);
  assert.ok((await nb2.returnRecord(browser, rec.returnId))?.paid?.receipt);
});
