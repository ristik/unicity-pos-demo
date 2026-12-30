/** Browser port of native-bridge-plugins wallet/recovery.ts (see vendor provenance).
 * The demo has one payer and one writer per profile. IndexedDB replaces the CLI's durable files.
 */
import { keccak_256 as HE } from '@noble/hashes/sha3.js';
import { eqBytes as eq, hex, unhex } from './hex.js';
import type { SaveReturnBackup } from './return-backup.js';
import type { IdbKv } from './idb.js';
import { abs } from './config.js';
import type { Session } from './nb2.js';
const hx = (v: Uint8Array): string => `0x${hex(v)}`;
interface Wallet extends Pick<Session, 'bridge' | 'trust' | 'pins' | 'signer'> {
  release: Session['published']['release'];
  store: IdbKv;
  persistAuthority(trust: TrustInput): Promise<void>;
}
import {
  AmbiguousBroadcast, CERTIFICATION_DEPTH, FAILURE_PROOF_READS, VANISHED_CLAIM_HORIZON, ProofUnavailable, EvmReader, HttpJsonRpc, Nb2Error, RecoveryAuthority, RecoverySession, RpcError, TOPIC, WalletError,
  buildParams, checkRemainingRecoveryRuns, decodeSignedTx, evidenceOf, gapProofLen, preflightRecovery, quoteRecovery, quoteRecoveryGapBatch, redeemCalldataLength, recoveryCatchUpCalls, recoveryGeneration,
  recoveryRpcSource, replacementBid, signTx, type GapPrior, type JsonRpc, type RecoveryBacklog, type RecoveryCalibration,
  type RecoveryDeployment, type RecoveryEvent, type RecoveryLimits, type RecoveryQuote, type RecoveryReceipt,
  type RedeemShape, type ReturnAdmission, type ReturnRecord, type ReconcileResult, type TrustInput, type SendRecord, type RedeemOptions, type ReturnEvidence,
} from '@unicitylabs/native-bridge-plugin/nb2';
const uint = (s: unknown): bigint => {
  if (typeof s !== 'string' || !/^(0|[1-9][0-9]*)$/.test(s)) throw new Error('expected an unsigned decimal string');
  return BigInt(s);
};
function bytes(s: unknown, n?: number): Uint8Array {
  if (typeof s !== 'string' || !/^0x(?:[a-f0-9]{2})*$/.test(s)) throw new Error('expected lowercase hex');
  const value = unhex(s);
  if (n !== undefined && value.length !== n) throw new Error(`expected ${n} bytes`);
  return value;
}

export interface PayerPolicy {
  gas: bigint;
  signedBytes: number;
  calldataBytes: number;
  maxNonce: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  maxTransactionFee?: bigint;
  feeBudget: bigint;
  archives: string[];
}

export function readPayerPolicy(content: string): PayerPolicy {
  let p;
  try {
    p = JSON.parse(content);
  } catch {
    throw new Error('Invalid return payer policy JSON.');
  }
  if (p === null || typeof p !== 'object' || Array.isArray(p)) throw new Error('Invalid return payer policy JSON.');
  if (!Number.isSafeInteger(p.signedBytes) || p.signedBytes <= 0 || !Number.isSafeInteger(p.calldataBytes)
    || p.calldataBytes <= 0 || (p.archives !== undefined && (!Array.isArray(p.archives) || p.archives.some((url: unknown) => typeof url !== 'string')))) {
    throw new Error('invalid return payer policy');
  }
  return { gas: uint(p.gas), signedBytes: p.signedBytes, calldataBytes: p.calldataBytes, maxNonce: uint(p.maxNonce),
    maxFeePerGas: uint(p.maxFeePerGas), maxPriorityFeePerGas: uint(p.maxPriorityFeePerGas),
    maxTransactionFee: p.maxTransactionFee === undefined ? undefined : uint(p.maxTransactionFee),
    feeBudget: uint(p.feeBudget), archives: (p.archives ?? []).map(publicArchive) };
}

/** The reference wallet's policy, used where the deployment does not publish a value (native-bridge-plugins docs/nb2-wallet-guide.md). */
export const REFERENCE_POLICY = { gas: 24_000_000n, signedBytes: 524_288, calldataBytes: 393_216, maxNonce: 100n,
  gasPrice: 1_000_000n, feeBudget: 500_000_000_000_000_000n } as const;

/**
 * Testnet-default payer policy JSON for the connected deployment: gas, byte ceilings from the release, fee caps scaled from the gateway's
 * current eth_gasPrice with the reference ratio (maxFee = 10x, tip = 1x), floored at the reference's 10^6 wei price.
 */
export function defaultPayerPolicy(release: { gas?: bigint; signedBytes?: number | bigint; calldataBytes?: number | bigint; gasPrice?: bigint }): string {
  const r = REFERENCE_POLICY;
  const gas = release.gas && release.gas > 0n ? release.gas : r.gas;
  const num = (v: number | bigint | undefined, d: number): number => (v !== undefined && Number(v) > 0 && Number.isSafeInteger(Number(v)) ? Number(v) : d);
  const price = release.gasPrice !== undefined && release.gasPrice > r.gasPrice ? release.gasPrice : r.gasPrice;
  const maxFeePerGas = price * 10n;
  const maxTransactionFee = gas * maxFeePerGas;
  // room for several transactions at any price: at least the reference budget, and 20 maximal transactions
  const feeBudget = maxTransactionFee * 20n > r.feeBudget ? maxTransactionFee * 20n : r.feeBudget;
  return JSON.stringify({
    gas: gas.toString(), signedBytes: num(release.signedBytes, r.signedBytes), calldataBytes: num(release.calldataBytes, r.calldataBytes),
    maxNonce: r.maxNonce.toString(), maxFeePerGas: maxFeePerGas.toString(), maxPriorityFeePerGas: price.toString(),
    maxTransactionFee: maxTransactionFee.toString(), feeBudget: feeBudget.toString(), archives: [],
  }, null, 2);
}

/**
 * The text the policy box should hold after a prefill attempt, or undefined to leave it alone. An empty box is filled; so is a box still
 * holding the wallet's own earlier unpriced (reference-constant) fill, so a later successful gas price read replaces it. Anything the
 * user typed or pasted is never touched.
 */
export function prefillPolicy(current: string, unpriced: string | null, next: string): string | undefined {
  if (current.trim() === '' || (unpriced !== null && current === unpriced)) return next;
  return undefined;
}

/** Allow one gas-price read at a time and discard results from a stopped or superseded prefill. */
export class PolicyPrefill {
  private generation = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private pending = Promise.resolve();

  public stop(): void {
    this.generation++;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Apply the result of a read. Returning true schedules another read after 20 seconds. */
  public run<T>(read: () => Promise<T>, apply: (result: T) => boolean): Promise<void> {
    this.stop();
    const generation = this.generation;
    const attempt = async () => {
      if (generation !== this.generation) return;
      const result = await read();
      if (generation === this.generation && apply(result)) {
        this.timer = setTimeout(() => {
          this.timer = undefined;
          void enqueue().catch(() => undefined);
        }, 20_000);
      }
    };
    const enqueue = (): Promise<void> => {
      const next = this.pending.then(attempt);
      this.pending = next.catch(() => undefined);
      return next;
    };
    return enqueue();
  }
}

/** Authenticated archives belong behind a fixed same-origin route. A direct reader must be public. */
function publicArchive(input: string): string {
  if (input === '/archive-rpc') return input;
  let url: URL | undefined;
  try { url = new URL(input); } catch { /* invalid URL */ }
  if (!url || !/^https:\/\/[^/?#@]+\/?$/i.test(input) || url.protocol !== 'https:' || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Archive readers need a public HTTPS origin or the same-origin /archive-rpc proxy.');
  }
  return url.origin;
}

interface ReleaseRecovery {
  deployment: RecoveryDeployment;
  generation: Uint8Array;
  calibration: RecoveryCalibration;
  backlog: Omit<RecoveryBacklog, 'signedStart' | 'observed'>;
}

function recoveryRelease(w: Wallet): ReleaseRecovery {
  const r = w.release.recovery as {
    salt: string; address: string; runtimeHash: string; pins: string;
    ranges: (Omit<RecoveryCalibration['ranges'][number], 'execution'> & { execution: string })[];
    backlog: Record<keyof Omit<RecoveryBacklog, 'signedStart' | 'observed'>, string>;
  } | undefined;
  if (r === undefined || !Array.isArray(r.ranges)) throw new Nb2Error('CapacityPreflight', 'qualified recovery release is required');
  const deployment = { salt: bytes(r.salt, 32), recovery: bytes(r.address, 20), runtimeHash: bytes(r.runtimeHash, 32),
    pins: bytes(r.pins, 32), vaultRuntimeHash: w.pins.vaultRuntimeCodeHash };
  const { pins, runtimeHash, vaultRuntimeHash } = deployment;
  const calibration = { pins, runtimeHash, vaultRuntimeHash,
    ranges: r.ranges.map(({ minReceiptBytes, max, execution }) => ({ minReceiptBytes, max, execution: uint(execution) })) };
  const b = r.backlog;
  return { deployment, calibration, generation: recoveryGeneration(deployment.salt, w.bridge.domain),
    backlog: { duringProgress: uint(b.duringProgress), peakSeals: uint(b.peakSeals), elapsedMs: uint(b.elapsedMs), receiptP99Ms: uint(b.receiptP99Ms),
      advancePeakSeals: uint(b.advancePeakSeals), finalInclusionMs: uint(b.finalInclusionMs), finalPeakSeals: uint(b.finalPeakSeals),
      qualifiedForMs: uint(b.qualifiedForMs) } };
}

async function checkGraph(w: Wallet, release: ReleaseRecovery): Promise<void> {
  const { evm, cfg } = w.bridge;
  const { recovery, runtimeHash, pins, vaultRuntimeHash } = release.deployment;
  const getter = (name: string) => HE(new TextEncoder().encode(name + '()')).subarray(0, 4);
  const [chainId, gamma, vault, ordinary] = await Promise.all([
    evm.chainId(), evm.vaultConfig(cfg.vault), evm.code(cfg.vault), evm.code(cfg.verifier),
  ]);
  const [code, address, runtime, generation] = await Promise.all([
    evm.code(recovery),
    evm.call(cfg.vault, getter('RECOVERY')), evm.call(cfg.vault, getter('RECOVERY_RUNTIME')),
    evm.call(cfg.vault, getter('RECOVERY_GENERATION')),
  ]);
  const installedPins = await evm.call(cfg.vault, getter('RECOVERY_PINS'));
  const contractAddress = (value: Uint8Array) => value.length === 32 && value.subarray(0, 12).every((byte) => byte === 0)
    ? value.subarray(12) : new Uint8Array();
  if (chainId !== cfg.chainId || !eq(gamma, w.pins.gamma) || !eq(HE(vault), vaultRuntimeHash!) ||
    !eq(HE(ordinary), cfg.verifierCodeHash) || !eq(HE(code), runtimeHash) ||
    !eq(contractAddress(address), recovery) ||
    !eq(runtime, runtimeHash) || !eq(generation, release.generation) || !eq(installedPins, pins)) {
    throw new WalletError('BadDeployment', 'installed recovery graph differs from the authenticated release');
  }
  const registry = bytes('0xff00000000000000000000000000000000000002', 20);
  const [receipts, lineage, receiptHash, lineageHash] = await Promise.all([
    evm.call(recovery, getter('RECEIPTS')), evm.call(recovery, getter('LINEAGE')),
    evm.call(recovery, getter('RECEIPTS_HASH')), evm.call(recovery, getter('LINEAGE_HASH')),
  ]);
  const registryHash = await evm.call(recovery, getter('REGISTRY_HASH'));
  const helpers = [contractAddress(receipts), contractAddress(lineage), registry];
  const expected = [receiptHash, lineageHash, registryHash];
  if (helpers.some((helper) => helper.length !== 20)) throw new WalletError('BadDeployment', 'invalid recovery helper address');
  const codes = await Promise.all(helpers.map((helper) => evm.code(helper)));
  if (codes.some((code, i) => code.length === 0 || !eq(HE(code), expected[i]))) {
    throw new WalletError('BadDeployment', 'recovery helper runtime differs from the installed binding');
  }
}

interface FeeReservations { total: bigint; attempts: { nonce: bigint; fee: bigint }[] }

async function limitsOf(w: Wallet, p: PayerPolicy, payer: Uint8Array, reserved?: FeeReservations, replacementNonce?: bigint): Promise<RecoveryLimits & { currentBid: bigint }> {
  const evm = w.bridge.evm;
  const block = reserved?.attempts.length ? await evm.saneHead() : undefined;
  const [balance, minedNonce, nonce, fees] = await Promise.all([
    evm.balance(payer, block), block === undefined ? 0n : evm.nonce(payer, block), evm.nonce(payer), evm.fees(),
  ]);
  const outstanding = reserved?.attempts.reduce((sum, tx) => tx.nonce >= minedNonce ? sum + tx.fee : sum, 0n) ?? 0n;
  const spent = reserved?.total ?? 0n;
  const currentBid = 2n * fees.baseFee + fees.priority;
  if ((replacementNonce ?? nonce) > p.maxNonce || currentBid > p.maxFeePerGas || fees.priority > p.maxPriorityFeePerGas || spent > p.feeBudget) {
    throw new Nb2Error('CapacityPreflight', 'current payer nonce, bids or remaining budget exceed the declared limits');
  }
  return { ...p, gas: p.gas < w.pins.userGasLimit ? p.gas : w.pins.userGasLimit,
    signedBytes: Math.min(p.signedBytes, Number(w.pins.maxEncodedTxBytes)), chainId: w.bridge.cfg.chainId, worstCaseEnvelope: true,
    balance: balance > outstanding ? balance - outstanding : 0n, currentBid, feeBudget: p.feeBudget - spent };
}

/** Reserve the greatest fee at each payer nonce. At most one replacement can be mined. */
async function reservedFees(w: Wallet, rec: ReturnRecord, payer: Uint8Array, ordinary: readonly SendRecord[] = rec.sends, replacing?: bigint): Promise<FeeReservations> {
  const recovery = await loadRecovery(w, rec);
  const raw = [...ordinary.map((send) => send.raw), ...(recovery?.attempts ?? []), ...(recovery?.superseded ?? []), ...(recovery?.replacedSettlements ?? [])];
  if (recovery?.pending) raw.push(recovery.pending.raw);
  if (recovery?.settled?.submitted) raw.push(recovery.settled.submitted.raw);
  const byNonce = new Map<bigint, bigint>();
  const legacy = uint(recovery?.fees ?? '0');
  for (const signed of raw) {
    const { request, from } = decodeSignedTx(bytes(signed));
    if (!eq(from, payer) || request.nonce === replacing) continue;
    const fee = request.gas * request.maxFeePerGas;
    if (fee > (byNonce.get(request.nonce) ?? 0n)) byNonce.set(request.nonce, fee);
  }
  const attempts = Array.from(byNonce, ([nonce, fee]) => ({ nonce, fee }));
  return { total: attempts.reduce((sum, tx) => sum + tx.fee, legacy), attempts };
}

function recoveryEmitter(w: Wallet): Uint8Array | undefined {
  return w.release.recovery === undefined ? undefined : recoveryRelease(w).deployment.recovery;
}

export function ordinaryPayout(w: Wallet, rec: ReturnRecord, policy?: PayerPolicy): RedeemOptions {
  const recovery = recoveryEmitter(w);
  if (!policy) return { recovery };
  return {
    envelope: ordinaryEnvelope(w, policy),
    archives: readers(w, policy),
    recovery,
    admit: async (req, prior) => {
      if (w.release.recovery !== undefined) await checkGraph(w, recoveryRelease(w));
      const limits = await limitsOf(w, policy, w.signer.address, await reservedFees(w, rec, w.signer.address, prior, req.nonce), req.nonce);
      const fee = req.gas * req.maxFeePerGas;
      if (fee > limits.balance) throw new WalletError('InsufficientFunds', 'ordinary payment exceeds the available payer balance');
      if (req.gas > limits.gas || req.nonce > limits.maxNonce || req.maxFeePerGas > limits.maxFeePerGas ||
        req.maxPriorityFeePerGas > limits.maxPriorityFeePerGas || req.data.length > limits.calldataBytes ||
        req.data.length + 256 > limits.signedBytes || fee > limits.feeBudget ||
        (limits.maxTransactionFee !== undefined && fee > limits.maxTransactionFee)) {
        throw new Nb2Error('CapacityPreflight', 'ordinary payment exceeds the remaining payer limits');
      }
    },
  };
}

function ordinaryGas(w: Wallet): ((shape: RedeemShape) => bigint | null) | undefined {
  const release = w.release.recovery as { ordinaryRanges?: {
    maxEvidenceBytes: number; maxOperations: number; maxGaps: string; execution: string;
  }[] } | undefined;
  if (release?.ordinaryRanges === undefined) return undefined;
  const ranges = release.ordinaryRanges.map(({ maxEvidenceBytes, maxOperations, maxGaps, execution }) => {
    if (!Number.isSafeInteger(maxEvidenceBytes) || maxEvidenceBytes < 1 || !Number.isSafeInteger(maxOperations) || maxOperations < 1) {
      throw new Nb2Error('CapacityPreflight', 'invalid ordinary gas range');
    }
    return { maxEvidenceBytes, maxOperations, maxGaps: uint(maxGaps), execution: uint(execution) };
  });
  return (s) => {
    const ops = s.lineage.reduce((n, level) => n + 1 + level.transfers.length, s.pendingTransactions);
    const costs = ranges.filter((r) => r.execution > 0n && s.evidenceBytes <= r.maxEvidenceBytes && ops <= r.maxOperations && s.proofs <= r.maxGaps);
    if (costs.length === 0) return null;
    const execution = costs.reduce((lowest, r) => r.execution < lowest ? r.execution : lowest, costs[0].execution);
    const historyBytes = s.proofs === 0n ? 0 : 32 + Number(s.proofs) * gapProofLen(s.K);
    const bytes = redeemCalldataLength(s.evidenceBytes, historyBytes);
    const reserve = w.pins.gasReserve < 500_000n ? 500_000n : w.pins.gasReserve;
    return 21_000n + 16n * BigInt(bytes) + (6n * execution + 4n) / 5n + reserve;
  };
}

function ordinaryEnvelope(w: Wallet, policy: PayerPolicy): ReturnAdmission['ordinaryEnvelope'] {
  return { encodedBytes: BigInt(Math.min(policy.signedBytes, policy.calldataBytes)), gas: policy.gas, gasFor: ordinaryGas(w) };
}

export class ReturnGasShortfall extends WalletError {
  constructor(public readonly required: bigint, public readonly available: bigint) {
    super('InsufficientFunds');
  }
}

export function walletAdmission(w: Wallet, policy?: PayerPolicy, saveBackup?: SaveReturnBackup, replacing?: bigint): ReturnAdmission {
  const testnet = w.pins.disposableTestnet === true;
  let ordinaryFee: bigint | undefined;
  return {
    ordinaryEnvelope: policy && ordinaryEnvelope(w, policy),
    checkOrdinary: w.release.recovery === undefined && policy === undefined ? undefined : async (rec, gas) => {
      if (!policy) throw new WalletError('PolicyRequired', 'explicit payer limits are required');
      if (w.release.recovery !== undefined) await checkGraph(w, recoveryRelease(w));
      const limits = await limitsOf(w, policy, bytes(rec.payer ?? rec.recipient, 20));
      const fee = gas * limits.currentBid;
      const cap = limits.maxTransactionFee ?? limits.feeBudget;
      const withinPolicy = w.pins.returnReserveSegments >= 64n && gas <= limits.gas && fee <= cap && fee <= limits.feeBudget;
      if (fee > limits.balance) {
        if (testnet && withinPolicy) {
          ordinaryFee = fee;
          throw new ReturnGasShortfall(fee, limits.balance);
        }
        throw new WalletError('InsufficientFunds', 'ordinary return exceeds the available payer balance');
      }
      if (!withinPolicy) {
        throw new Nb2Error('CapacityPreflight', 'ordinary return exceeds the payer or reserve limits');
      }
    },
    recover: w.release.recovery === undefined ? undefined : async (rec) => {
      const ordinaryRequirement = ordinaryFee;
      ordinaryFee = undefined;
      if (!policy) throw new WalletError('PolicyRequired', 'explicit payer limits are required');
      const release = recoveryRelease(w);
      await checkGraph(w, release);
      const payer = bytes(rec.payer ?? rec.recipient, 20);
      const limits = await limitsOf(w, policy, payer, await reservedFees(w, rec, payer, undefined, replacing), replacing);
      const a = uint(rec.a);
      const { segment } = await w.bridge.evm.vaultState(w.bridge.cfg.vault);
      // Quote even if the balance or overall budget is too low. Both real ceilings are checked before returning any admission.
      const max = (1n << 256n) - 1n;
      const pricingLimits = testnet ? { ...limits, balance: max, feeBudget: max } : limits;
      const plan = await preflightRecovery(w.pins.gamma, bytes(rec.source), w.trust, buildParams(w.pins.build),
        release.deployment, release.calibration, pricingLimits, { ...release.backlog, signedStart: a, observed: segment < a ? a : segment },
        rec.sealReceipt ? bytes(rec.sealReceipt) : undefined);
      if (testnet && plan.totalFee > limits.balance) {
        const required = ordinaryRequirement !== undefined && ordinaryRequirement > limits.balance && ordinaryRequirement < plan.totalFee
          ? ordinaryRequirement : plan.totalFee;
        throw new ReturnGasShortfall(required, limits.balance);
      }
      if (plan.totalFee > limits.feeBudget) throw new Nb2Error('CapacityPreflight', 'insufficient recovery fee budget');
      const calls = BigInt(plan.run.length) + plan.advance.calls + 1n;
      if ((replacing ?? await w.bridge.evm.nonce(payer)) + calls - 1n > limits.maxNonce) {
        throw new Nb2Error('CapacityPreflight', 'recovery schedule exceeds the declared nonce horizon');
      }
      return { generation: hx(release.generation), calls: String(calls), totalFee: String(plan.totalFee),
        runCuts: plan.run.map((quote) => quote.shape.operations), advanceGaps: plan.advance.quote.shape.gaps,
        observed: String(segment < a ? a : segment), receiptP99Ms: String(release.backlog.receiptP99Ms),
        finalInclusionMs: String(release.backlog.finalInclusionMs), qualifiedForMs: String(release.backlog.qualifiedForMs) };
    },
    beforeCertification: saveBackup && (async (rec) => saveBackup(await encodeReturnBackup(w, rec))),
  };
}

/** Qualify a late ordinary burn for cold continuation under this payer's limits. */
export async function qualifyExistingRecovery(w: Wallet, rec: ReturnRecord, policy: PayerPolicy): Promise<ReturnRecord> {
  const { result, handoff } = await reconcileForPayout(w, rec, 'recovery', policy, false);
  if (result.state === 'needs-archive') archiveRequired(result.txHash, result.missing);
  if (result.state === 'vanished') paymentVanished(result.txHash);
  if (result.state === 'route-blocked') routeRequired(result);
  const current = await w.bridge.journal.retForUpdate(rec.returnId);
  if (current?.status === 'paid') return current;
  if (!current?.burned) throw new WalletError('NotPending', 'certify the exact burn before choosing recovery');
  if ((await loadRecovery(w, current))?.complete || current.recovery) return current;
  current.recovery = await qualifyLineage(w, current, policy, handoff?.nonce);
  await w.bridge.journal.putReturn(current);
  return current;
}

async function qualifyLineage(w: Wallet, rec: ReturnRecord, policy: PayerPolicy, replacing?: bigint) {
  const qualify = walletAdmission(w, policy, undefined, replacing).recover;
  if (!qualify) throw new Nb2Error('CapacityPreflight', 'qualified recovery release is required');
  return qualify({ ...rec, payer: hx(w.signer.address) });
}

/** After Complete, price only this payer's gap advances and settlement. */
async function qualifySettlement(w: Wallet, rec: ReturnRecord, policy: PayerPolicy, start: bigint, replacing?: bigint) {
  const release = recoveryRelease(w);
  await checkGraph(w, release);
  const { segment } = await w.bridge.evm.vaultState(w.bridge.cfg.vault);
  const observed = segment < start ? start : segment;
  const limits = await limitsOf(w, policy, w.signer.address, await reservedFees(w, rec, w.signer.address, undefined, replacing), replacing);
  const nonce = replacing ?? await w.bridge.evm.nonce(w.signer.address);
  const backlog = { ...release.backlog, signedStart: start, observed, duringProgress: 0n };
  const needed = observed - start + 64n;
  for (let batch = Number(needed < 1024n ? needed : 1024n); batch > 0; batch--) {
    const quote = quoteRecoveryGapBatch(w.bridge.cfg.K, batch, release.calibration, limits);
    if (!quote) continue;
    // The largest quoted batch consumes the fewest gap-advance nonces.
    const calls = recoveryCatchUpCalls(batch, backlog);
    const gapCalls = observed - start < BigInt(batch) ? 0n : calls;
    const fee = quote.advance.fee * calls + quote.settle.fee;
    if (nonce + gapCalls > limits.maxNonce || (gapCalls > 0n && (fee > limits.feeBudget || fee > limits.balance))) continue;
    return { generation: hx(release.generation), calls: String(calls + 1n), totalFee: String(fee),
      runCuts: [], advanceGaps: batch, observed: String(observed), receiptP99Ms: String(backlog.receiptP99Ms),
      finalInclusionMs: String(backlog.finalInclusionMs), qualifiedForMs: String(backlog.qualifiedForMs) };
  }
  throw new Nb2Error('CapacityPreflight', 'certified Complete needs locally qualified gap and settlement limits');
}

interface Backup {
  version: 1; gamma: string; vaultRuntimeHash: string; pending: ReturnRecord;
  recover?: true; handoff?: 'active'; activePayer?: string; terminal?: string; complete?: PortableComplete;
  checkpoint?: RecoveryJournal; paid?: ReturnRecord['paid'];
}

export async function encodeReturnBackup(w: Wallet, rec: ReturnRecord): Promise<string> {
  if (!rec.burnRequest || !rec.certificationLocator) throw new Error('sign the return before exporting a relayer backup');
  const saved = await loadRecovery(w, rec);
  const { source, amount, returnId, recipient, a, startHead, fromBlock, sealReceipt, burnTx, burnRequest, certificationLocator } = rec;
  const pending: ReturnRecord = { ...w.bridge.journal.base(), kind: 'return', status: 'burn-requested', sends: [], source, amount, returnId,
    recipient, a, startHead, fromBlock, sealReceipt, burnTx, burnRequest, certificationLocator };
  const endpoint = saved?.complete ?? saved?.cuts.find((item) => item.cut.kind === 'run' && item.state === undefined);
  const complete = endpoint && { seq: endpoint.seq, location: endpoint.location };
  const payer = boundPayer(rec, saved);
  const ordinary = blockedOrdinary(rec);
  const active = !rec.paid && (saved?.pending || saved?.superseded?.length || (!complete && payer) ||
    (ordinary && (!complete || !saved || !await completedOrdinaryHandoff(w, rec, saved, ordinary.txHash))));
  const copy: Backup = { version: 1, gamma: hx(w.pins.gamma), vaultRuntimeHash: hx(w.pins.vaultRuntimeCodeHash), pending,
    recover: rec.recovery ? true : undefined, handoff: active ? 'active' : undefined,
    activePayer: active && payer ? hx(payer.address) : undefined, terminal: complete ? saved!.evidence : rec.burned, complete,
    paid: rec.paid?.receipt ? rec.paid : undefined };
  return JSON.stringify(copy);
}
/** All wallet return commands pass through this Paid-first gate before qualifying or signing. */
export async function reconcileReturn(w: Wallet, rec: ReturnRecord, policy?: PayerPolicy,
  resubmit = true): Promise<{ record: ReturnRecord; result: ReconcileResult }> {
  const archive = policy ? readers(w, policy) : [w.bridge.evm];
  const journal = await loadRecovery(w, rec);
  // this wallet's own settlement packets: their hashes are lookup hints, their bytes mark them as ours (never another party's payment)
  const own = [...(journal?.superseded ?? []), ...(journal?.replacedSettlements ?? [])].map((raw) => bytes(raw))
    .filter((raw) => eq(decodeSignedTx(raw).request.to, w.bridge.cfg.vault));
  if (journal?.pending?.cut.kind === 'settle') own.push(bytes(journal.pending.raw));
  const settlements = own.map((raw) => decodeSignedTx(raw).hash);
  const evidence: ReturnEvidence = { settlements, own, pending: { recovery: recoveryEmitter(w) }, readOnly: !resubmit };
  const result = await w.bridge.reconcile(bytes(rec.returnId, 32), archive, evidence);
  const record = (await w.bridge.journal.ret(rec.returnId))!;
  if (result.state === 'paid') await retainPayment(w, record, hx(result.txHash));
  return { record, result };
}
/** Another party's payment was seen and is gone from the chain (not pruned): nothing is signed while it is held. */
export function paymentVanished(hash: Uint8Array): never {
  throw new WalletError('EvidenceMissing', `payment ${hx(hash)} by another party was seen and is no longer on the chain (no reader serves it on its canonical chain, ${CERTIFICATION_DEPTH} blocks on); nothing is signed while it is held: it is paid if that transaction lands again, and ${VANISHED_CLAIM_HORIZON} blocks after it was first seen the own payout proceeds`);
}

export function archiveRequired(hash: Uint8Array, missing?: string): never {
  throw new WalletError('EvidenceMissing', `needs archive for exact transaction ${hx(hash)}: the node no longer serves ${missing ?? 'its certified block, receipts or raw transactions'}. Add an archive reader that does, then resume`);
}

async function qualifyRestoredSchedule(w: Wallet, release: ReleaseRecovery, rec: ReturnRecord,
  journal?: RecoveryJournal, cursor?: Cursor): Promise<void> {
  const held = bytes(rec.source);
  const { runCuts, advanceGaps } = rec.recovery!;
  if (!cursor?.gap) checkSchedule(rec, w.bridge.returnHeadroom(held).operations);
  const { cfg, evm } = w.bridge;
  // The wallet uses the same maximal envelope widths at admission, regardless of the current bids.
  const limits: RecoveryLimits = {
    gas: w.pins.userGasLimit, signedBytes: Number(w.pins.maxEncodedTxBytes), calldataBytes: 393_216,
    chainId: cfg.chainId, maxNonce: 0n, maxFeePerGas: 1n, maxPriorityFeePerGas: 0n,
    balance: 0n, feeBudget: 0n, worstCaseEnvelope: true,
  };
  if (!quoteRecoveryGapBatch(cfg.K, advanceGaps, release.calibration, limits)) {
    throw new Nb2Error('CapacityPreflight', 'portable gap batch or settlement suffix is outside the release limits');
  }
  const confirmedCuts = journal?.cuts.filter((item) => item.cut.kind === 'run').length ?? 0;
  if (!cursor?.gap) checkRemainingRecoveryRuns(held, runCuts, confirmedCuts, release.calibration, limits);
  const covered = cursor?.gap?.cursor?.next ?? uint(rec.a);
  const { segment } = await evm.vaultState(cfg.vault);
  recoveryCatchUpCalls(advanceGaps, {
    ...release.backlog, signedStart: covered, observed: segment > covered ? segment : covered,
    duringProgress: !cursor?.gap && confirmedCuts < runCuts.length ? release.backlog.duringProgress : 0n,
  });
}

type Cut = { kind: 'run'; count: number } | { kind: 'advance'; gaps: string[] } | { kind: 'settle'; gaps: string[] };
interface Location { txHash: string; blockNumber: string; blockHash: string; txIndex: string; logIndex: string; proof: string }
interface PortableComplete { seq: string; location: Location }
interface RecoveryJournal {
  version: 1;
  session: string; pageRoot: string; evidence: string; evidenceBytes: number; generation: string;
  complete?: PortableComplete;
  fees?: string;
  attempts?: string[];
  signerEpochs?: Record<string, string>;
  oldestSignerEpochs?: Record<string, string>;
  /** Earlier settlement bytes replaced at the same payer nonce. Reconcile them without resubmitting. */
  replacedSettlements?: string[];
  /** The ordinary send whose free nonce was used for the first continuation packet. */
  ordinaryHandoff?: string;
  /** Signed local attempts whose work has been superseded by a certified peer cursor. */
  superseded?: string[];
  cuts: { cut: Exclude<Cut, { kind: 'settle' }>; location: Location; seq: string; nonce: string; priorSeq: string; state?: string; endpoint?: string; head?: string }[];
  pending?: { cut: Cut; raw: string; txHash: string; nonce: string; priorSeq: string; failureProofReads?: number; failureBlock?: string };
  settled?: { paidTx: string; submitted?: RecoveryJournal['pending'] };
}

const pathOf = (w: Wallet, rec: ReturnRecord): string => `return/recovery/${hx(w.bridge.domain)}/${rec.returnId}`;
async function loadRecovery(w: Wallet, rec: ReturnRecord): Promise<RecoveryJournal | undefined> {
  const saved = await w.store.get(pathOf(w, rec));
  return saved ? JSON.parse(saved) as RecoveryJournal : undefined;
}
async function saveRecovery(w: Wallet, rec: ReturnRecord, journal: RecoveryJournal): Promise<void> {
  await w.store.put(pathOf(w, rec), JSON.stringify(journal));
}
function initialJournal(s: RecoverySession, rec: ReturnRecord, release: ReleaseRecovery): RecoveryJournal {
  const evidence = evidenceOf(bytes(rec.burned!));
  return { version: 1, session: hx(s.id), pageRoot: hx(s.pageRoot), generation: hx(release.generation),
    evidence: hx(evidence), evidenceBytes: evidence.length, cuts: [] };
}

/** Commit the terminal continuation identity as soon as burn certification succeeds. */
export async function retainTerminal(w: Wallet, rec: ReturnRecord): Promise<void> {
  if (!rec.recovery || await loadRecovery(w, rec)) return;
  const release = recoveryRelease(w);
  const session = await openSession(w, release, rec);
  await saveRecovery(w, rec, initialJournal(session, rec, release));
}

const sessions = new WeakMap<Wallet, { burned: string; generation: string; trust: TrustInput; session: RecoverySession }>();

async function openSession(w: Wallet, release: ReleaseRecovery, rec: ReturnRecord): Promise<RecoverySession> {
  const generation = hx(release.generation);
  if ((rec.recovery && rec.recovery.generation !== generation) || !rec.burned) throw new WalletError('BadDeployment', 'return belongs to another generation or is uncertified');
  const cached = sessions.get(w);
  const trust = await w.bridge.verifyRecoveryWithTrust(async (trust) => trust);
  let session = cached?.burned === rec.burned && cached.generation === generation && cached.trust === trust ? cached.session : undefined;
  if (session === undefined) {
    const authority = new RecoveryAuthority(trust, async (next) => w.persistAuthority(next));
    session = await RecoverySession.create(w.pins.gamma, evidenceOf(bytes(rec.burned)), authority, buildParams(w.pins.build), release.deployment);
  }
  if (rec.eta !== hx(session.redemptionId)) throw new WalletError('BadInput', 'continuation session has the wrong redemption ID');
  sessions.set(w, { burned: rec.burned, generation, trust, session });
  return session;
}

function checkSchedule(rec: ReturnRecord, operations: number): void {
  const { runCuts, advanceGaps } = rec.recovery!;
  if (!Array.isArray(runCuts) || runCuts.length > operations ||
    runCuts.some((count) => !Number.isSafeInteger(count) || count < 1 || count > 16) ||
    runCuts.reduce((sum, count) => sum + count, 0) !== operations ||
    !Number.isSafeInteger(advanceGaps) || advanceGaps < 1 || advanceGaps > 1024) {
    throw new Error('admitted schedule does not cover the certified lineage');
  }
}

interface Cursor { from: number; prior?: { seq: bigint; receipt: Uint8Array }; gap?: GapPrior }

function matches(r: RecoveryReceipt, saved: Location): boolean {
  return String(r.blockNumber) === saved.blockNumber && hx(r.blockHash) === saved.blockHash &&
    String(r.txIndex) === saved.txIndex && String(r.logIndex) === saved.logIndex;
}
function location(tx: string, r: RecoveryReceipt): Location {
  return { txHash: tx, blockNumber: String(r.blockNumber), blockHash: hx(r.blockHash), txIndex: String(r.txIndex),
    logIndex: String(r.logIndex), proof: hx(r.encoded) };
}
async function packetOf(s: RecoverySession, trust: TrustInput, rec: ReturnRecord, c: Cursor, cut: Cut) {
  if (cut.kind === 'run') {
    if (c.gap) throw new Error('lineage is already complete');
    return s.run(c.from, cut.count, trust, c.prior);
  }
  if (!c.gap || !c.prior) throw new Error('gap cut requires a certified Complete or Gap');
  const head = !c.gap.cursor && cut.gaps.length ? bytes(rec.startHead, 32) : undefined;
  return s.gaps(cut.kind === 'advance' ? 'advanceGaps' : 'redeemRecovered', trust, c.prior.receipt,
    c.gap, cut.gaps.map((g) => bytes(g)), head);
}

function activeRecovery(rec: ReturnRecord, journal: RecoveryJournal): ReturnRecord {
  return journal.complete ? { ...rec, burned: journal.evidence, recovery: undefined } : rec;
}

async function verifyComplete(w: Wallet, s: RecoverySession, endpoint: PortableComplete): Promise<Cursor> {
  bytes(endpoint.location.txHash, 32);
  const seq = uint(endpoint.seq);
  const receipt = await w.bridge.verifyRecoveryWithTrust((trust) => s.verifyComplete(trust, bytes(endpoint.location.proof), seq));
  if (!matches(receipt, endpoint.location)) throw new Error('Complete locator disagrees with its authenticated receipt');
  return { from: s.operationCount, prior: { seq, receipt: receipt.encoded }, gap: { seq } };
}

async function replay(w: Wallet, s: RecoverySession, rec: ReturnRecord, journal: RecoveryJournal): Promise<Cursor> {
  const evidence = evidenceOf(bytes(rec.burned!));
  if (journal.version !== 1 || journal.evidenceBytes !== evidence.length || journal.session !== hx(s.id) || journal.pageRoot !== hx(s.pageRoot) || journal.generation !== hx(recoveryRelease(w).generation) ||
    journal.evidence !== hx(evidence)) throw new Error('recovery journal does not bind the certified evidence');
  if (!journal.complete) checkSchedule(rec, s.operationCount);
  const cursor = journal.complete ? await verifyComplete(w, s, journal.complete) : { from: 0 };
  for (const [i, item] of journal.cuts.entries()) {
    if (item.cut.kind === 'run' && item.cut.count !== rec.recovery!.runCuts[i]) throw new Error('portable cut disagrees with the admitted schedule');
    // The saved transaction hash is a lookup hint. The certificate binds the receipt index.
    bytes(item.location.txHash, 32);
    if (uint(item.priorSeq) !== (cursor.prior?.seq ?? 0n)) throw new Error('checkpoint has the wrong preceding sequence');
    uint(item.nonce);
    const packet = await w.bridge.verifyRecoveryWithTrust((trust) => packetOf(s, trust, rec, cursor, item.cut));
    if (!packet.event) throw new Error('settlement is reconciled through the vault Paid receipt');
    const event = packet.event;
    const receipt = await w.bridge.verifyRecoveryWithTrust((trust) => s.verifyEvent(trust, bytes(item.location.proof), event));
    if (!matches(receipt, item.location)) throw new Error('checkpoint locator disagrees with its authenticated receipt');
    advanceCursor(cursor, packet, receipt.encoded);
    const state = 'state' in packet && packet.state ? hx(packet.state) : undefined;
    if (item.seq !== String(cursor.prior!.seq) || item.state !== state ||
      item.endpoint !== (cursor.gap?.cursor && String(cursor.gap.cursor.next)) ||
      item.head !== (cursor.gap?.cursor && hx(cursor.gap.cursor.head))) throw new Error('saved checkpoint disagrees with the authenticated cut');
  }
  return cursor;
}

/** A receipt authenticates the cursor; its transaction must separately prove who used the nonce. */
async function completedOrdinaryHandoff(w: Wallet, rec: ReturnRecord, saved: RecoveryJournal, hash: Uint8Array): Promise<boolean> {
  if (saved.ordinaryHandoff !== hx(hash)) return false;
  try {
    const old = decodeSignedTx(bytes(rec.sends.at(-1)!.raw));
    const cut = saved.cuts.find((item) => item.nonce === String(old.request.nonce));
    if (!cut) return false;
    const release = recoveryRelease(w);
    const active = activeRecovery(rec, saved);
    const session = await openSession(w, release, active);
    if (!(await replay(w, session, active, saved)).gap) return false;
    const { blockHash, txHash, txIndex } = cut.location;
    const raw = await w.bridge.evm.transactionAt(bytes(blockHash, 32), uint(txIndex), bytes(txHash, 32));
    const mined = decodeSignedTx(raw);
    return eq(mined.from, old.from) && mined.request.nonce === old.request.nonce &&
      eq(mined.request.to, release.deployment.recovery);
  } catch {
    // Keep the export payer-bound if the proof or exact transaction is unavailable.
    return false;
  }
}

function advanceCursor(cursor: Cursor, packet: Awaited<ReturnType<typeof packetOf>>, receipt: Uint8Array): void {
  const seq = (cursor.prior?.seq ?? 0n) + 1n;
  cursor.prior = { seq, receipt };
  if ('end' in packet) {
    cursor.from = packet.end;
    if (packet.event.kind === 'complete') cursor.gap = { seq };
  } else {
    cursor.gap = { seq, cursor: { next: packet.next, head: packet.head! } };
  }
}

export function archiveRpc(url: string): JsonRpc {
  const rpc = new HttpJsonRpc(abs(url));
  return {
    async call<T>(method: string, params: unknown[]): Promise<T> {
      try {
        return await rpc.call<T>(method, params);
      } catch (error) {
        if (!(error instanceof RpcError)) throw new Error('Archive RPC request failed.');
        // The plug-in uses these message categories to split log ranges and classify pruned evidence.
        const range = /max results|too many|exceed/i.test(error.message);
        const pruned = /unknown block|not found|pruned/i.test(error.message);
        const detail = [range && 'too many log results', pruned && 'pruned evidence'].filter(Boolean).join(' and ');
        throw new RpcError(error.status, Number.isSafeInteger(error.code) ? error.code : 0, detail || 'archive request refused');
      }
    },
  };
}

function readers(w: Wallet, policy: PayerPolicy): EvmReader[] {
  return [w.bridge.evm, ...policy.archives.map((url) => new EvmReader(archiveRpc(url)))];
}


async function segmentProofs(reader: EvmReader, w: Wallet, rec: ReturnRecord, start: bigint, end: bigint): Promise<Uint8Array[]> {
  const rows = await reader.segmentLogs(w.bridge.cfg.vault, uint(rec.fromBlock), start, end);
  const proofs: Uint8Array[] = [];
  for (const log of rows) {
    const proof = await reader.receiptProof(log.transactionHash, w.bridge.cfg.vault, TOPIC.SegmentSealed, true, log);
    proofs.push(proof.encoded);
  }
  return proofs;
}

export type PacketResult =
  | { state: 'checkpoint'; txHash: Uint8Array; stage: 'Progress' | 'Complete' | 'Gap advance'; sequence: bigint }
  | { state: 'retry'; txHash: Uint8Array };
export type RecoveryResult = Exclude<ReconcileResult, { state: 'not-paid' }> | PacketResult;

async function retainPayment(w: Wallet, rec: ReturnRecord, txHash: string): Promise<void> {
  const saved = await loadRecovery(w, rec);
  if (!saved || saved.settled) return;
  saved.settled = { paidTx: txHash, submitted: saved.pending };
  delete saved.pending;
  await saveRecovery(w, rec, saved);
}

type RouteBlocked = Extract<ReconcileResult, { state: 'route-blocked' }>;

function boundPayer(rec: ReturnRecord, journal?: RecoveryJournal) {
  const cold = journal?.attempts?.[0] ?? journal?.superseded?.[0] ?? journal?.pending?.raw ?? journal?.settled?.submitted?.raw;
  const raw = rec.sends[0]?.raw ?? cold;
  const first = raw && decodeSignedTx(bytes(raw));
  const address = rec.executionPayer ? bytes(rec.executionPayer, 20) : first ? first.from : undefined;
  if (address && first && !eq(address, first.from)) throw new WalletError('BadInput', 'execution payer disagrees with the first signed payout');
  if (address) return { address, txHash: first ? first.hash : bytes(rec.returnId, 32), route: cold ? 'recovery' as const : 'ordinary' as const };
}

function blockedOrdinary(rec: ReturnRecord): RouteBlocked | undefined {
  const send = rec.sends.at(-1);
  if (send && !rec.sends.some((prior) => prior.nonce === send.nonce && prior.failed)) return { state: 'route-blocked', route: 'ordinary', txHash: decodeSignedTx(bytes(send.raw)).hash };
}

export function routeRequired(result: RouteBlocked): never {
  if (result.payer) throw new WalletError('NotPending', `return is bound to payer ${hx(result.payer)}. Reopen the original journal with that payer`);
  throw new WalletError('NotPending', `route blocked by ${result.route} transaction ${hx(result.txHash)}. Resume that route with its payer and reconcile the exact send before switching routes`);
}

/** A certified event authenticates the cursor. Check nonce consumption independently. */
async function lowerRecoverySend(w: Wallet, rec: ReturnRecord, journal?: RecoveryJournal) {
  const raw = [...(journal?.superseded ?? []), ...(journal?.attempts ?? [])];
  if (!raw.length) return;
  const evm = w.bridge.evm;
  const block = await evm.saneHead();
  const sends = raw.map((signed) => ({ ...decodeSignedTx(bytes(signed)), raw: bytes(signed) }))
    .sort((a, b) => a.request.nonce < b.request.nonce ? -1 : a.request.nonce > b.request.nonce ? 1 : 0);
  const mined = new Map<string, bigint>();
  for (const send of sends) {
    const payer = hx(send.from);
    const nonce = mined.get(payer) ?? await evm.nonce(send.from, block);
    mined.set(payer, nonce);
    if (send.request.nonce >= nonce) return send;
  }
  if (journal?.superseded?.length) {
    journal.attempts = [...new Set([...(journal.attempts ?? []), ...journal.superseded])];
    delete journal.superseded;
    await saveRecovery(w, rec, journal);
  }
}

async function reconcileForPayout(w: Wallet, rec: ReturnRecord, route: 'ordinary' | 'recovery', policy?: PayerPolicy, resubmit = true): Promise<{ record: ReturnRecord; result: ReconcileResult;
  handoff?: { hash: Uint8Array; nonce: bigint } }> {
  const first = await reconcileReturn(w, rec, policy, false);
  if (first.result.state === 'paid' || first.result.state === 'needs-archive' || first.result.state === 'vanished') return first;
  rec = first.record;
  const journal = await loadRecovery(w, rec);
  const payer = boundPayer(rec, journal);
  if (payer && !eq(payer.address, w.signer.address)) {
    const result: RouteBlocked = { state: 'route-blocked', route: payer.route, txHash: payer.txHash, payer: payer.address };
    return { record: rec, result };
  }
  const ordinary = blockedOrdinary(rec);
  let handoff: { hash: Uint8Array; nonce: bigint } | undefined;
  const localOrdinary = ordinary && first.result.state === 'pending' && !rec.paidProof &&
    eq(first.result.txHash, ordinary.txHash);
  const resumed = localOrdinary && journal?.ordinaryHandoff === hx(ordinary.txHash);
  if (ordinary && route === 'recovery' && !resumed) {
    if (localOrdinary && policy && !journal?.pending) {
      const nonce = await w.bridge.expiredOrdinaryNonce(bytes(rec.returnId, 32), w.signer.address, readers(w, policy));
      if (nonce !== undefined) handoff = { hash: ordinary.txHash, nonce };
    }
    if (!handoff) return { record: rec, result: ordinary };
  }
  if (journal?.pending && route === 'ordinary') {
    const held = activeRecovery(rec, journal);
    const release = recoveryRelease(w);
    const session = await openSession(w, release, held);
    const cursor = await replay(w, session, held, journal);
    const outcome = await reconcilePendingPacket(w, held, release, session, journal, cursor, policy ? readers(w, policy) : [w.bridge.evm]);
    if (outcome.state === 'needs-archive') return { record: rec, result: outcome };
    if (journal.pending) {
      const result: RouteBlocked = { state: 'route-blocked', route: 'recovery', txHash: decodeSignedTx(bytes(journal.pending.raw)).hash };
      return { record: rec, result };
    }
  }
  const lower = await lowerRecoverySend(w, rec, journal);
  if (lower) {
    if (route !== 'recovery' || !eq(lower.from, w.signer.address)) {
      const result: RouteBlocked = { state: 'route-blocked', route: 'recovery', txHash: lower.hash };
      return { record: rec, result };
    }
    // A lower nonce remains unresolved while the receipt and nonce views disagree.
    if (resubmit && await w.bridge.evm.receipt(lower.hash) === null) {
      const epoch = journal?.signerEpochs?.[hx(lower.hash)];
      if (epoch === undefined) throw new WalletError('NotPending', 'retry needs the authenticated cut for the prior signed packet');
      const oldest = journal?.oldestSignerEpochs?.[hx(lower.hash)];
      await w.bridge.evm.checkReturnImport(w.bridge.cfg,
        { epoch: uint(epoch), oldest: oldest === undefined ? undefined : uint(oldest) },
        { ...lower.request, from: lower.from });
      try { await w.bridge.evm.sendRaw(lower.raw); }
      catch (e) { if (!(e instanceof AmbiguousBroadcast || e instanceof RpcError && e.rateLimited)) throw e; }
    }
    return { record: rec, result: { state: 'pending', txHash: lower.hash } as const };
  }
  return route === 'recovery' && (resumed || handoff)
    ? { record: rec, result: { state: 'not-paid' } as const, handoff }
    : first;
}

/** Ordinary redeem shares payment closure and nonce reconciliation with recovery. */
export async function redeemOrdinary(w: Wallet, rec: ReturnRecord, policy?: PayerPolicy): Promise<ReconcileResult> {
  const { record, result } = await reconcileForPayout(w, rec, 'ordinary', policy);
  const last = record.sends.at(-1);
  const local = result.state === 'pending' && last && !record.paidProof &&
    last.failureProofReads === undefined && hx(result.txHash) === last.hash;
  if (result.state !== 'not-paid' && !local) return result;
  const payout = await w.bridge.submitRedeem(bytes(record.returnId, 32), w.signer, ordinaryPayout(w, record, policy));
  if (payout.state === 'paid') await reconcileReturn(w, record, policy);
  return payout;
}

/** Poll the exact observed settlement even if the reader has removed it from its pending block. */
export async function pollOrdinaryPayout(w: Wallet, rec: ReturnRecord, txHash: Uint8Array, policy?: PayerPolicy): Promise<ReconcileResult> {
  const current = await w.bridge.journal.ret(rec.returnId);
  if (current?.sends.some((send) => send.hash === hx(txHash))) return (await reconcileReturn(w, rec, policy)).result;
  const archive = policy ? readers(w, policy) : [w.bridge.evm];
  const result = await w.bridge.checkSettlement(bytes(rec.returnId, 32), archive, recoveryEmitter(w), txHash);
  if (result.state === 'paid') await retainPayment(w, rec, hx(result.txHash));
  return result;
}

/** Execute at most one new packet. Reconcile the same saved bytes after an ambiguous send. */
export async function recoverStep(w: Wallet, rec: ReturnRecord, policy: PayerPolicy): Promise<RecoveryResult> {
  const archive = readers(w, policy);
  const first = await reconcileForPayout(w, rec, 'recovery', policy);
  if (first.result.state !== 'not-paid') return first.result;
  const handoff = first.handoff;
  rec = first.record;
  if (!rec.recovery) rec = await qualifyExistingRecovery(w, rec, policy);
  const release = recoveryRelease(w);
  await checkGraph(w, release);
  const local = await loadRecovery(w, rec);
  if (local) rec = activeRecovery(rec, local);
  const s = await openSession(w, release, rec);
  const journal = local ?? initialJournal(s, rec, release);
  const cursor = await replay(w, s, rec, journal);

  const reconcile = () => reconcileReturn(w, rec, policy).then(({ result }) => result);
  let expired: ReturnType<typeof decodeSignedTx> | undefined;
  if (journal.pending) {
    try {
      return await reconcilePendingPacket(w, rec, release, s, journal, cursor, archive, reconcile);
    } catch (error) {
      if (!(error instanceof Nb2Error) || error.rule !== 'StaleEndpoint' || journal.pending.cut.kind !== 'settle') throw error;
      const previous = decodeSignedTx(bytes(journal.pending.raw));
      if (!eq(previous.from, w.signer.address) || await w.bridge.evm.nonce(previous.from, 'latest') !== previous.request.nonce) {
        return { state: 'pending', txHash: previous.hash };
      }
      expired = previous;
    }
  }

  {
    const replacing = expired?.request.nonce ?? handoff?.nonce;
    if (journal.complete) {
      rec = { ...rec, recovery: await qualifySettlement(w, rec, policy, cursor.gap?.cursor?.next ?? uint(rec.a), replacing) };
    } else {
      await qualifyRestoredSchedule(w, release, rec, journal, cursor);
    }
    const current = (await w.bridge.journal.ret(rec.returnId))!;
    const limits = await limitsOf(w, policy, w.signer.address, await reservedFees(w, current, w.signer.address, undefined, replacing), replacing);
    let cut: Cut;
    let quote: RecoveryQuote | null;
    let calldata: Uint8Array;
    let requiredSignerEpoch: bigint;
    let oldestSignerEpoch: bigint | undefined;
    let to = release.deployment.recovery;
    if (!cursor.gap) {
      const count = rec.recovery!.runCuts[journal.cuts.length];
      const packet = await s.run(cursor.from, count, w.trust, cursor.prior);
      cut = { kind: 'run', count };
      quote = quoteRecovery(packet.shape, release.calibration, limits);
      ({ calldata, requiredSignerEpoch, oldestSignerEpoch } = packet);
    } else {
      const start = cursor.gap.cursor?.next ?? uint(rec.a);
      const { segment } = await w.bridge.evm.vaultState(w.bridge.cfg.vault);
      if (segment < start) throw new WalletError('NotPending', 'vault endpoint is behind the certified cursor');
      const batch = BigInt(rec.recovery!.advanceGaps);
      if (batch < 1n || batch > 1024n) throw new Error('invalid admitted gap batch');
      const end = segment - start >= batch ? start + batch : segment;
      const head = cursor.gap.cursor?.head ?? bytes(rec.startHead, 32);
      let gaps: Uint8Array[] | undefined;
      for (const reader of archive) {
        try {
          const proofs = await segmentProofs(reader, w, rec, start, end);
          gaps = await w.bridge.verifyWithTrust((trust) => s.certifiedGaps(trust, start, head, proofs));
          break;
        } catch (error) {
          if (error instanceof WalletError && error.reason === 'TrustInput') {
            throw new WalletError('TrustInput', 'Could not refresh authenticated return authority.');
          }
          // Try another reader. Provider errors and malformed evidence can carry arbitrary text.
        }
      }
      if (!gaps) throw new WalletError('EvidenceMissing', 'No configured reader supplied certified segment history. Check the archive and retry Redeem.');
      const startHead = !cursor.gap.cursor && gaps.length > 0 ? head : undefined;
      const settlement = segment - start < batch ? await s.gaps('redeemRecovered', w.trust, cursor.prior!.receipt, cursor.gap, gaps, startHead) : undefined;
      const price = settlement && quoteRecovery(settlement.shape, release.calibration, limits);
      if (settlement && price) {
        cut = { kind: 'settle', gaps: gaps.map(hx) };
        ({ calldata, requiredSignerEpoch, oldestSignerEpoch } = settlement);
        quote = price;
        to = w.bridge.cfg.vault;
      } else {
        if (BigInt(gaps.length) !== batch) throw new Nb2Error('CapacityPreflight', 'qualified settlement suffix exceeds payer limits');
        const packet = await s.gaps('advanceGaps', w.trust, cursor.prior!.receipt, cursor.gap, gaps, startHead);
        cut = { kind: 'advance', gaps: gaps.map(hx) };
        ({ calldata, requiredSignerEpoch, oldestSignerEpoch } = packet);
        quote = quoteRecovery(packet.shape, release.calibration, limits);
      }
    }
    const pendingNonce = await w.bridge.evm.nonce(w.signer.address);
    const nonce = replacing ?? pendingNonce;
    if (quote === null || nonce > limits.maxNonce || quote.fee > limits.feeBudget) {
      throw new Nb2Error('CapacityPreflight', 'packet exceeds the remaining payer limits');
    }
    if (quote.fee > limits.balance) throw new WalletError('InsufficientFunds', 'packet exceeds the available payer balance');
    if (expired && pendingNonce > nonce &&
        (limits.maxFeePerGas < replacementBid(expired.request.maxFeePerGas) ||
         limits.maxPriorityFeePerGas < replacementBid(expired.request.maxPriorityFeePerGas))) {
      throw new Nb2Error('CapacityPreflight', 'a pooled settlement replacement exceeds the payer bid limit');
    }
    if (cut.kind === 'settle' || expired || handoff) {
      const replaced = expired ? [...(journal.replacedSettlements ?? []).filter((raw) =>
        decodeSignedTx(bytes(raw)).request.nonce === nonce).map((raw) => decodeSignedTx(bytes(raw)).hash), expired.hash] : [];
      const competing = await w.bridge.checkSettlement(bytes(rec.returnId, 32), archive, release.deployment.recovery, handoff?.hash, replaced);
      if (competing.state === 'paid') await retainPayment(w, rec, hx(competing.txHash));
      if (competing.state !== 'not-paid') return competing;
    }
    const tx = await signTx(w.signer, { chainId: limits.chainId, nonce, maxFeePerGas: limits.maxFeePerGas,
      maxPriorityFeePerGas: limits.maxPriorityFeePerGas, gas: quote.gas, to, value: 0n, data: calldata });
    if (tx.raw.length > quote.signedBytes) throw new Nb2Error('CapacityPreflight', 'signed recovery packet exceeds its bound');
    await w.bridge.evm.checkReturnImport(w.bridge.cfg, { epoch: requiredSignerEpoch, oldest: oldestSignerEpoch }, { ...tx.request, from: w.signer.address });
    if (handoff) {
      const evm = w.bridge.evm;
      if (await evm.nonce(w.signer.address, 'latest') !== nonce || await evm.nonce(w.signer.address) !== nonce) {
        return { state: 'pending', txHash: handoff.hash };
      }
      journal.ordinaryHandoff = hx(handoff.hash);
    } else if (expired && await w.bridge.evm.nonce(w.signer.address, 'latest') !== nonce) {
      return { state: 'pending', txHash: expired.hash };
    }
    if (!current.executionPayer) {
      const durable = (await w.bridge.journal.retForUpdate(rec.returnId))!;
      durable.executionPayer = hx(w.signer.address);
      await w.bridge.journal.putReturn(durable);
    }
    if (expired) (journal.replacedSettlements ??= []).push(journal.pending!.raw);
    (journal.signerEpochs ??= {})[hx(tx.hash)] = String(requiredSignerEpoch);
    if (oldestSignerEpoch !== undefined) (journal.oldestSignerEpochs ??= {})[hx(tx.hash)] = String(oldestSignerEpoch);
    journal.pending = { cut, raw: hx(tx.raw), txHash: hx(tx.hash), nonce: String(nonce), priorSeq: String(cursor.prior?.seq ?? 0n) };
    await saveRecovery(w, rec, journal);
  }
  return reconcilePendingPacket(w, rec, release, s, journal, cursor, archive, reconcile, true);
}

async function openPendingPacket(w: Wallet, rec: ReturnRecord, release: ReleaseRecovery, s: RecoverySession,
  cursor: Cursor, pending: NonNullable<RecoveryJournal['pending']>) {
  const raw = bytes(pending.raw);
  const { request, from, hash } = decodeSignedTx(raw);
  const packet = await w.bridge.verifyWithTrust((trust) => packetOf(s, trust, rec, cursor, pending.cut));
  if (hx(hash) !== pending.txHash || String(request.nonce) !== pending.nonce || String(cursor.prior?.seq ?? 0n) !== pending.priorSeq ||
    request.value !== 0n || request.chainId !== w.bridge.cfg.chainId || !eq(request.data, packet.calldata) ||
    !eq(request.to, pending.cut.kind === 'settle' ? w.bridge.cfg.vault : release.deployment.recovery)) {
    throw new Error('pending transaction does not match the authenticated cut');
  }
  return { raw, hash, packet, request, from };
}

/** Reconcile a durable send without signing. Restore only reads receipts. */
async function reconcilePendingPacket(w: Wallet, rec: ReturnRecord, release: ReleaseRecovery, s: RecoverySession,
  journal: RecoveryJournal, cursor: Cursor, archive: readonly EvmReader[],
  reconcile?: () => Promise<ReconcileResult>, preflighted = false): Promise<RecoveryResult> {
  const pending = journal.pending!;
  const { raw, hash, packet, request, from } = await openPendingPacket(w, rec, release, s, cursor, pending);
  const confirm = async (receipt: RecoveryReceipt, txHint = hx(hash)): Promise<RecoveryResult> => {
    if (pending.cut.kind === 'settle') throw new Error('settlement requires a certified Paid receipt');
    advanceCursor(cursor, packet, receipt.encoded);
    journal.cuts.push({ cut: pending.cut, location: location(txHint, receipt), seq: String(cursor.prior!.seq),
      nonce: pending.nonce, priorSeq: pending.priorSeq,
      ...(cursor.gap?.cursor ? { endpoint: String(cursor.gap.cursor.next), head: hx(cursor.gap.cursor.head) } : {}),
      ...('state' in packet && packet.state ? { state: hx(packet.state) } : {}) });
    (journal.attempts ??= []).push(pending.raw);
    delete journal.pending;
    await saveRecovery(w, rec, journal);
    const stage = pending.cut.kind === 'advance' ? 'Gap advance' : cursor.gap ? 'Complete' : 'Progress';
    return { state: 'checkpoint', txHash: hash, stage, sequence: cursor.prior!.seq };
  };
  const ordinary = journal.ordinaryHandoff ? rec.sends.map((send) => send.raw) : [];
  const earlier = [...(journal.replacedSettlements ?? []), ...ordinary].map((signed) => decodeSignedTx(bytes(signed)))
    .filter((tx) => eq(tx.from, from) && tx.request.nonce === request.nonce);
  let pruned = false;
  let missing: string | undefined;
  let failed = false;
  let failedAt: bigint | undefined;
  const outcome = async (): Promise<'missing' | 'pending' | 'success' | 'earlier-paid' | 'failed'> => {
    let seen = false;
    let success = false;
    for (const tx of [hash, ...earlier.map((prior) => prior.hash)]) for (const reader of archive) {
      try {
        const receipt = await reader.receipt(tx);
        if (!receipt) continue;
        seen = true;
        if (BigInt(receipt.status) === 1n) {
          if (!eq(tx, hash)) return 'earlier-paid';
          success = true;
          continue;
        }
        failed = true;
        failedAt = BigInt(receipt.blockNumber);
        await w.bridge.verifyWithTrust((trust) => reader.verifyFailedReceipt(tx, w.bridge.cfg, trust, receipt, archive));
        return 'failed';
      } catch (e) {
        if (e instanceof WalletError && e.reason === 'TrustInput') throw e;
        if (e instanceof RpcError && e.retryable) throw e; // a transport failure is not an absence of evidence
        if (e instanceof ProofUnavailable && e.pruned || e instanceof Nb2Error && e.rule === 'EvidencePruned') {
          pruned = true; // the node's own answer, in this read, that it no longer holds part of the proof
          missing ??= e instanceof ProofUnavailable ? e.missing : (e as Nb2Error).detail ?? 'certified evidence';
        }
        // Metadata is only a hint. Try the next reader's complete proof.
      }
    }
    return success ? 'success' : seen ? 'pending' : 'missing';
  };
  let mined = await outcome();
  // A failed receipt seen before and gone from the chain CERTIFICATION_DEPTH blocks on, its nonce unused: the packet is alive again
  if (mined === 'missing' && pending.failureProofReads !== undefined && pending.failureBlock !== undefined &&
      await w.bridge.evm.saneHead() >= BigInt(pending.failureBlock) + CERTIFICATION_DEPTH && await w.bridge.evm.nonce(from, 'latest') <= request.nonce) {
    delete pending.failureProofReads;
    delete pending.failureBlock;
    await saveRecovery(w, rec, journal);
  }
  if (mined === 'missing' && reconcile && pending.failureProofReads === undefined) {
    if (!preflighted) {
      await w.bridge.evm.checkReturnImport(w.bridge.cfg, { epoch: packet.requiredSignerEpoch, oldest: packet.oldestSignerEpoch }, { ...request, from });
      (journal.signerEpochs ??= {})[hx(hash)] = String(packet.requiredSignerEpoch);
      if (packet.oldestSignerEpoch !== undefined) (journal.oldestSignerEpochs ??= {})[hx(hash)] = String(packet.oldestSignerEpoch);
      await saveRecovery(w, rec, journal);
    }
    try { await w.bridge.evm.sendRaw(raw); }
    catch (e) {
      // Leave the signed packet in IndexedDB for the next receipt-first poll.
      if (e instanceof RpcError && e.rateLimited) return { state: 'pending', txHash: hash };
      if (!(e instanceof AmbiguousBroadcast)) throw e;
    }
    mined = await outcome();
  }
  const unresolved = async (): Promise<RecoveryResult> => {
    // a marker that a failed receipt was seen (no blind resend), not a budget: a failure not certified yet stays pending
    if (failed || pending.failureProofReads !== undefined) {
      const reads = Math.min((pending.failureProofReads ?? 0) + 1, FAILURE_PROOF_READS);
      const block = failed && failedAt !== undefined ? String(failedAt) : pending.failureBlock;
      if (reads !== pending.failureProofReads || block !== pending.failureBlock) {
        pending.failureProofReads = reads;
        if (block !== undefined) pending.failureBlock = block;
        await saveRecovery(w, rec, journal);
      }
    }
    if (pruned) return { state: 'needs-archive', txHash: hash, missing };
    return { state: 'pending', txHash: hash };
  };
  if (mined === 'missing' || mined === 'pending') return unresolved();
  if (mined === 'failed') {
    (journal.attempts ??= []).push(pending.raw);
    delete journal.pending;
    await saveRecovery(w, rec, journal);
    return { state: 'retry', txHash: hash };
  }
  if (mined === 'earlier-paid' || pending.cut.kind === 'settle') {
    const result = await reconcile?.();
    return !result || result.state === 'not-paid' || result.state === 'pending' ? unresolved() : result;
  }
  let acquired;
  try {
    acquired = await w.bridge.verifyWithTrust((trust) => s.acquire(trust, packet.event!, archive.map((r) => recoveryRpcSource(r, hash))));
  } catch (e) {
    if (e instanceof WalletError && (e.reason === 'CompanionUnknown' || e.reason === 'EvidenceMissing')) {
      return unresolved();
    }
    throw e;
  }
  return confirm(acquired.receipt);
}
