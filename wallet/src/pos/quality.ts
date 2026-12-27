/**
 * What a registry that measures validator service says about the validators: five views of the ValidatorRegistry (contracts:
 * src/vr/Quality.sol), all read at one block and checked before anything is shown. An older registry does not have these views; the
 * caller then keeps the old page. The page shows what the contracts return. The only things worked out here are the preview order of
 * waiting applicants and how many votes a stake allows.
 */
import { RpcError } from '../evm.js';
import { encodeOutputs, keccakHex } from './abi.js';
import { hex } from '../hex.js';
import { EmptyReply, type CallRecord, type Chain } from './chain.js';
import { SLOW_MS } from './config.js';
import { FN, type FnName } from './contracts.js';

// The field names are those of the ABI strings in contracts.ts, so a decoded value is one of these as it is (only the used fields).
interface Clock { progress: bigint; ucTime: bigint }
export interface Status {
  health: bigint; caughtUp: boolean; acknowledged: boolean; acknowledgedDigest: string; openOutput: string; pendingPair: string;
  nowClock: Clock; dueProgress: bigint; dueTime: bigint; policyDigest: string;
}
type Rate = { num: bigint; den: bigint };
export interface Policy { turnMin: bigint; minBond: bigint; bondUnit: bigint; maxVotingStake: bigint; poorRate: Rate; healthyRate: Rate }
/** `weight` is the votes the validator has; `rawWeight` the votes its stake backs at present, before the total is scaled */
export interface Seat {
  id: bigint; generation: bigint; weight: bigint; rawWeight: bigint; rootNodeWord: string; rootKeyHash: string; evmNodeWord: string; evmKeyHash: string;
  payee: string; exposureDigest: string; principal: bigint;
}
export interface Assignment { assignmentId: string; assignmentDigest: string; rootEpoch: bigint; shardEpoch: bigint; seats: Seat[] }
export interface Offer {
  id: bigint; principal: bigint; completeAt: { blockNumber: bigint; counter: bigint };
  eligible: boolean; exitPending: boolean; deferNext: boolean; eligibleProgress: bigint; eligibleTime: bigint;
}
/** excluded and underbonded are bit masks over the current validators, in assignment order */
export interface Queue { offers: Offer[]; removals: unknown[]; excluded: bigint; underbonded: bigint }
export interface Row { inclusions: bigint; rootTurns: bigint; rootSuccesses: bigint; evmTurns: bigint; evmSuccesses: bigint }
/** bit masks over the judged validators, in assignment order */
export interface Classes { healthy: bigint; poor: bigint; unmeasured: bigint; silent: bigint; poorVotes: bigint; poorRoot: bigint; poorEvm: bigint }
export interface LastElection {
  exists: boolean;
  assessment: { predecessor: string; evaluatedAt: Clock; mode: bigint; outcome: bigint; reason: bigint; classes: Classes; departures: bigint[] };
  evidence: { rootEpoch: bigint; shardEpoch: bigint; assignmentDigest: string; n: bigint; samples: bigint; counted: bigint; rows: Row[] };
  evaluatedSeats: Seat[];
}

export interface QualityModel {
  block: bigint;
  at: number;
  status: Status;
  policy: Policy;
  assignment: Assignment;
  queue: Queue;
  last: LastElection;
}

const hexText = (s: string): string => hex(new TextEncoder().encode(s));

// ---- checks ------------------------------------------------------------------------------------------------------------------------------------
const need = (ok: boolean, what: string): void => {
  if (!ok) throw new Error(`Unexpected data from the registry: ${what}`);
};
/** certified UC seconds that can be shown as a date */
const isTime = (t: bigint): boolean => t <= 253_402_300_799n;
const increasing = (ids: bigint[]): boolean => ids.every((id, i) => id > (i ? ids[i - 1]! : 0n));
const within = (mask: bigint, n: number): boolean => mask >> BigInt(n) === 0n;

function checkSeats(seats: Seat[], what: string): void {
  need(seats.length >= 4 && seats.length <= 16, `${what}: ${seats.length} validators`);
  need(increasing(seats.map((s) => s.id)), `${what}: validator order`);
  need(seats.every((s) => s.weight > 0n && s.weight <= 65536n), `${what}: votes`);
}

function check(q: QualityModel): void {
  const { status: s, policy: p, assignment: a, queue, last } = q;
  need(s.health <= 3n, 'health');
  need([s.nowClock.ucTime, s.dueTime].every(isTime), 'time');
  need(p.bondUnit > 0n && p.maxVotingStake >= p.bondUnit && p.maxVotingStake >= p.minBond, 'stake limits');
  need([p.poorRate, p.healthyRate].every((r) => r.den > 0n && r.num <= r.den), 'limits');
  need(p.poorRate.num * p.healthyRate.den < p.healthyRate.num * p.poorRate.den && p.turnMin > 0n, 'limits');
  checkSeats(a.seats, 'current set');
  need(a.assignmentDigest === s.acknowledgedDigest, 'status and current set disagree');
  need(queue.offers.length <= 20 && increasing(queue.offers.map((o) => o.id)), 'applicants');
  need(queue.offers.every((o) => isTime(o.eligibleTime)), 'applicant time');
  need(queue.removals.length <= 4 && within(queue.excluded, a.seats.length) && within(queue.underbonded, a.seats.length), 'queue');
  if (!last.exists) return;
  const { assessment: x, evidence: e, evaluatedSeats: judged } = last;
  checkSeats(judged, 'last election');
  const n = judged.length;
  need(e.n === BigInt(n) && e.rows.length === n && x.departures.length === n, 'last election: lengths differ');
  need(x.mode <= 2n && x.outcome <= 3n && x.reason <= 4n && x.departures.every((d) => d <= 7n), 'last election: unknown value');
  need(x.evaluatedAt.progress <= s.nowClock.progress && x.evaluatedAt.ucTime <= s.nowClock.ucTime, 'last election is later than now');
  need(within(e.counted, n), 'last election: counted validators');
  need(Object.values(x.classes).every((m) => within(m as bigint, n)), 'last election: ratings');
  need(e.rows.every((r) => r.inclusions <= e.samples && r.rootSuccesses <= r.rootTurns && r.evmSuccesses <= r.evmTurns), 'last election: counts');
}

// ---- reading -----------------------------------------------------------------------------------------------------------------------------------
/** The call says there is no such function: nothing came back, or a revert without any reason. */
const missing = (e: unknown): boolean => e instanceof EmptyReply
  || (e instanceof RpcError && /execution reverted/i.test(e.message) && (e.data === undefined || e.data === '0x'));
/** A registry of the new kind that was set up without service measurement refuses these views with Error("quality facet"). */
const unmeasured = (e: unknown): boolean => e instanceof RpcError && (e.data ?? '').startsWith('0x08c379a0') && e.data!.includes(hexText('quality facet'));

/** `old`: the registry has neither of the first two views (or there is no registry). `unsupported`: a registry of the new kind that
 * does not choose validators by stake (proof of authority) or does not measure service. Everything else that goes wrong throws. */
export async function readQuality(c: Chain, log: CallRecord[] = []): Promise<QualityModel | 'old' | 'unsupported'> {
  const block = BigInt(await c.raw<string>('eth_blockNumber'));
  const read = async <T>(name: FnName): Promise<T> => (await c.call(name, [], log, block)) as unknown as T;
  let status: Status;
  try {
    status = await read<Status>('vrQualityStatus');
  } catch (e) {
    if (unmeasured(e)) return 'unsupported';
    if (!missing(e)) throw e;
    try {
      await read('vrQualityPolicy');
    } catch (second) {
      if (missing(second)) return 'old';
      throw second;
    }
    throw e;
  }
  const policy = await read<Policy>('vrQualityPolicy');
  // the status carries the policy's digest: the two views and the layout read here agree
  const encoded = encodeOutputs(FN.vrQualityPolicy.out, policy as never).slice(2);
  need(keccakHex(`${keccakHex(hexText('unicity.vr.policy.v1'))}${encoded}`) === status.policyDigest, 'policy digest');
  if (policy.minBond === 0n) return 'unsupported';
  const assignment = await read<Assignment>('vrQualityAssignment');
  const queue = await read<Queue>('vrQualityQueue');
  const last = await read<LastElection>('vrLastAssessment');
  const q = { block, at: Date.now(), status, policy, assignment, queue, last };
  check(q);
  return q;
}

/** What is known about the registry. A verified reading is never given up: a later failure keeps it, and the caller shows it as old. */
export class Service {
  kind: 'unknown' | 'old' | 'measured' | 'unsupported' = 'unknown';
  model: QualityModel | null = null;
  log: CallRecord[] = [];
  private asked = 0;

  async poll(c: Chain, now = Date.now()): Promise<void> {
    // neither answer is for good: a network can be reset or upgraded
    if ((this.kind === 'old' || this.kind === 'unsupported') && now - this.asked < SLOW_MS) return;
    const log: CallRecord[] = [];
    const r = await readQuality(c, log);
    if (typeof r === 'string' && this.model) throw new Error('The registry no longer answers as it did before');
    this.asked = now;
    if (typeof r === 'string') this.kind = r;
    else {
      this.kind = 'measured';
      this.model = r;
      this.log = log;
    }
  }
}

/** The votes a stake allows: stake above the policy's ceiling does not count. */
export const votesAllowed = (p: Policy, principal: bigint): bigint => (principal < p.maxVotingStake ? principal : p.maxVotingStake) / p.bondUnit;

// all of a seat that is fixed for the life of a set (the locked stake is read at the present block, so it may differ)
const SAME_SEAT = ['id', 'generation', 'weight', 'rawWeight', 'rootNodeWord', 'rootKeyHash', 'evmNodeWord', 'evmKeyHash', 'payee', 'exposureDigest'] as const;

/** Whether the last election judged the validators that are active now. `mismatch`: it says so, but its list of validators differs from
 * the current one, so its ratings cannot be matched to them. */
export function freshness(q: QualityModel): 'none' | 'current' | 'older' | 'mismatch' {
  if (!q.last.exists) return 'none';
  const { assessment: a, evidence: e } = q.last;
  const same = e.assignmentDigest === q.status.acknowledgedDigest && a.predecessor === q.assignment.assignmentId
    && e.rootEpoch === q.assignment.rootEpoch && e.shardEpoch === q.assignment.shardEpoch;
  if (!same) return 'older';
  const now = q.assignment.seats;
  const judged = q.last.evaluatedSeats;
  return judged.length === now.length && now.every((s, i) => SAME_SEAT.every((f) => judged[i]![f] === s[f])) ? 'current' : 'mismatch';
}

export interface Verdict { text: string; kind: 'good' | 'bad' | 'warn' | 'muted'; why: string[] }

/** The contract's classes of the validator at position i, in plain words. */
export function verdict(c: Classes, i: number): Verdict {
  const has = (mask: bigint): boolean => (mask & (1n << BigInt(i))) !== 0n;
  const why = [has(c.poorVotes) ? 'signatures' : '', has(c.poorRoot) ? 'consensus turns' : '', has(c.poorEvm) ? 'EVM block turns' : ''].filter(Boolean);
  if (has(c.silent)) return { text: 'Not taking part', kind: 'bad', why: [] };
  if (has(c.poor)) return { text: 'Below the limit', kind: 'bad', why };
  if (has(c.healthy)) return { text: 'Good', kind: 'good', why: [] };
  if (has(c.unmeasured)) return { text: 'Not enough data', kind: 'muted', why: [] };
  return { text: 'Not below the limit', kind: 'muted', why: [] };
}

export interface Applicant {
  offer: Offer;
  /** place in the preview, or null if it cannot be picked now */
  place: number | null;
  waits: ('incomplete' | 'leaving' | 'stake' | 'penalty' | 'one-election')[];
}

/** Offers of those who are not validators now. Those who could be picked come first, in the contract's ranking: larger stake, then
 * earlier complete application, then smaller number. This is a preview, the election applies further limits. */
export function applicants(q: QualityModel): Applicant[] {
  const seated = new Set(q.assignment.seats.map((s) => s.id));
  const { minBond, bondUnit } = q.policy;
  const now = q.status.nowClock;
  const rows: Applicant[] = q.queue.offers.filter((o) => !seated.has(o.id)).map((o) => {
    const waits: Applicant['waits'] = [];
    if (o.principal < minBond || o.principal < bondUnit) waits.push('stake');
    if (now.progress < o.eligibleProgress || now.ucTime < o.eligibleTime) waits.push('penalty');
    if (o.exitPending) waits.push('leaving');
    if (o.deferNext) waits.push('one-election');
    if (!o.eligible && waits.length === 0) waits.push('incomplete');
    return { offer: o, place: null, waits };
  });
  const cmp = (a: bigint, b: bigint): number => (a < b ? -1 : a > b ? 1 : 0);
  rows.sort((a, b) => Number(a.waits.length > 0) - Number(b.waits.length > 0)
    || cmp(b.offer.principal, a.offer.principal)
    || cmp(a.offer.completeAt.blockNumber, b.offer.completeAt.blockNumber)
    || cmp(a.offer.completeAt.counter, b.offer.completeAt.counter)
    || cmp(a.offer.id, b.offer.id));
  rows.forEach((r, i) => { if (!r.waits.length) r.place = i + 1; });
  return rows;
}
