/**
 * What a registry that measures validator service says about the validators: five views of the ValidatorRegistry (contracts:
 * src/vr/Quality.sol), all read at one block. An older registry does not have these views; the caller then keeps the old page.
 * The page shows what the contracts return. The only thing worked out here is the preview order of waiting applicants.
 */
import type { CallRecord, Chain } from './chain.js';
import type { FnName } from './contracts.js';

// The field names are those of the ABI strings in contracts.ts, so a decoded value is one of these as it is (only the used fields).
interface Clock { progress: bigint; ucTime: bigint }
export interface Status {
  health: bigint; caughtUp: boolean; acknowledged: boolean; acknowledgedDigest: string; openOutput: string; pendingPair: string;
  nowClock: Clock; dueProgress: bigint; dueTime: bigint;
}
export interface Policy { turnMin: bigint; minBond: bigint; bondUnit: bigint; poorRate: { num: bigint; den: bigint }; healthyRate: { num: bigint; den: bigint } }
export interface Seat { id: bigint; weight: bigint; payee: string; principal: bigint }
export interface Assignment { assignmentId: string; rootEpoch: bigint; shardEpoch: bigint; seats: Seat[] }
export interface Offer {
  id: bigint; principal: bigint; completeAt: { blockNumber: bigint; counter: bigint };
  eligible: boolean; exitPending: boolean; deferNext: boolean; eligibleProgress: bigint; eligibleTime: bigint;
}
/** excluded and underbonded are bit masks over the current validators, in assignment order */
export interface Queue { offers: Offer[]; excluded: bigint; underbonded: bigint }
export interface Row { inclusions: bigint; rootTurns: bigint; rootSuccesses: bigint; evmTurns: bigint; evmSuccesses: bigint }
/** bit masks over the judged validators, in assignment order */
export interface Classes { healthy: bigint; poor: bigint; unmeasured: bigint; silent: bigint; poorVotes: bigint; poorRoot: bigint; poorEvm: bigint }
export interface LastElection {
  exists: boolean;
  assessment: { predecessor: string; evaluatedAt: Clock; mode: bigint; reason: bigint; classes: Classes; departures: bigint[] };
  evidence: { rootEpoch: bigint; shardEpoch: bigint; assignmentDigest: string; samples: bigint; rows: Row[] };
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

/** Returns null for a registry without the measured-service views (they revert, or there is no registry and the answer is empty) and
 * for one whose election is not by stake (no minimum bond). Any other failed read throws. */
export async function readQuality(c: Chain, log: CallRecord[] = []): Promise<QualityModel | null> {
  const block = BigInt(await c.raw<string>('eth_blockNumber'));
  const read = async <T>(name: FnName): Promise<T> => (await c.call(name, [], log, block)) as unknown as T;
  let status: Status;
  try {
    status = await read<Status>('vrQualityStatus');
  } catch (e) {
    if (e instanceof Error && /revert|ABI: read past the end \(32 > 0\)/i.test(e.message)) return null;
    throw e;
  }
  const policy = await read<Policy>('vrQualityPolicy');
  if (policy.minBond === 0n) return null;
  const assignment = await read<Assignment>('vrQualityAssignment');
  const queue = await read<Queue>('vrQualityQueue');
  const last = await read<LastElection>('vrLastAssessment');
  return { block, at: Date.now(), status, policy, assignment, queue, last };
}

/** Whether the last election judged the validators that are active now. */
export function freshness(q: QualityModel): 'none' | 'current' | 'older' {
  if (!q.last.exists) return 'none';
  const { assessment: a, evidence: e } = q.last;
  const same = e.assignmentDigest === q.status.acknowledgedDigest && a.predecessor === q.assignment.assignmentId
    && e.rootEpoch === q.assignment.rootEpoch && e.shardEpoch === q.assignment.shardEpoch;
  return same ? 'current' : 'older';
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
