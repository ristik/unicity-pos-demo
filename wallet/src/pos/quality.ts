/**
 * The regen13 measured-service read model. The quality facets live on VR; their read surface is the five views below, all pinned to
 * one block so that the page never mixes a status, an assignment and an assessment from different heights. A network whose VR has the
 * old regen12 kind answers neither qualityStatus() nor qualityPolicy(): the caller then keeps the old page unchanged.
 */
import { arr, big, num, obj, str, type CallRecord, type Chain } from './chain.js';
import type { Value } from './abi.js';

export interface QualityClock { progress: bigint; ucTime: bigint }
export interface QualityInterval { rounds: bigint; ucSeconds: bigint }
export interface QualityRate { num: bigint; den: bigint }
export interface QualityPosition { blockNumber: bigint; counter: bigint }

export interface QualityPolicy {
  policyId: bigint;
  moduleTag: string;
  economicDigest: string;
  profile: bigint;
  turns: bigint;
  collectorMin: bigint;
  turnMin: bigint;
  horizonFactor: bigint;
  gapFactor: bigint;
  gapOffset: bigint;
  regular: QualityInterval;
  emergencyMin: QualityInterval;
  minSeats: bigint; maxSeats: bigint; maxOffers: bigint; maxLots: bigint;
  bondUnit: bigint; minBond: bigint; maxVotes: bigint;
  shareCap: QualityRate;
  poorRate: QualityRate;
  healthyRate: QualityRate;
  turnover: QualityRate;
  otherPoorMax: bigint;
  routineDistance: QualityRate;
  repairDistance: QualityRate;
  firstExclusion: bigint; maxExclusion: bigint; newcomerDeferral: bigint;
}

export interface QualityRow {
  inclusions: bigint;
  lowerNum: bigint; lowerDen: bigint; upperNum: bigint; upperDen: bigint;
  rootTurns: bigint; rootSuccesses: bigint;
  nextCollectorWeight: bigint;
  evmTurns: bigint; evmSuccesses: bigint;
}

export interface QualityEvidence {
  origin: string; trHash: string; statHash: string;
  authorizedRound: bigint;
  profile: bigint;
  rootEpoch: bigint; shardEpoch: bigint; observationRound: bigint;
  assignmentDigest: string;
  n: bigint; samples: bigint; collectorWeight: bigint;
  rows: QualityRow[];
}

export interface QualityClasses {
  healthy: bigint; poor: bigint; unmeasured: bigint; silent: bigint;
  poorVotes: bigint; poorRoot: bigint; poorEvm: bigint;
}

export interface QualityAssessment {
  attempt: bigint;
  resultId: string; predecessor: string;
  evaluatedAt: QualityClock;
  policyId: bigint;
  policyDigest: string; evidenceDigest: string; queueDigest: string;
  mode: bigint; outcome: bigint; reason: bigint;
  classes: QualityClasses;
  departures: bigint[];
}

export interface QualitySeat {
  id: bigint; generation: bigint; weight: bigint; rawWeight: bigint;
  rootNodeWord: string; rootKeyHash: string; evmNodeWord: string; evmKeyHash: string;
  payee: string; exposureDigest: string; principal: bigint;
}

export interface QualityOffer {
  id: bigint; generation: bigint; principal: bigint;
  bindingRef: string; consentDigest: string; lotsDigest: string;
  completeAt: QualityPosition;
  eligible: boolean; exitPending: boolean;
  exitAt: QualityPosition;
  removals: bigint;
  eligibleProgress: bigint; eligibleTime: bigint;
  deferNext: boolean;
}

export interface QualityChangeRef {
  changeId: bigint; id: bigint; scheduledAt: bigint; scheduledTime: bigint; payloadHash: string;
}

export interface QualityQueue {
  offers: QualityOffer[];
  removals: QualityChangeRef[];
  excluded: bigint;
  underbonded: bigint;
}

export interface QualityAssignment {
  assignmentId: string;
  rootEpoch: bigint;
  shardEpoch: bigint;
  assignmentDigest: string;
  seats: QualitySeat[];
}

export interface QualityStatus {
  health: bigint;
  operational: boolean;
  caughtUp: boolean;
  acknowledged: boolean;
  acknowledgedDigest: string;
  openOutput: string;
  pendingPair: string;
  nowClock: QualityClock;
  lastAck: QualityClock;
  lastAttempt: QualityClock;
  dueProgress: bigint;
  dueTime: bigint;
  regular: QualityInterval;
  emergencyMin: QualityInterval;
  policyId: bigint;
  policyDigest: string;
}

export interface QualityAssessmentRecord {
  exists: boolean;
  assessment: QualityAssessment | null;
  evidence: QualityEvidence | null;
  evaluatedSeats: QualitySeat[];
  evaluatedQueue: QualityQueue | null;
}

export interface QualityModel {
  block: bigint;
  at: number;
  status: QualityStatus | null;
  statusError?: string;
  policy: QualityPolicy | null;
  policyError?: string;
  assignment: QualityAssignment | null;
  assignmentError?: string;
  queue: QualityQueue | null;
  queueError?: string;
  lastAssessment: QualityAssessmentRecord | null;
  lastAssessmentError?: string;
}

export const QUALITY_MODE = ['Hold', 'Routine', 'EmergencyRepair'];
export const QUALITY_REASON = ['Reserved', 'Hold', 'NoChange', 'Infeasible', 'ReservationFailed'];
export const QUALITY_OUTCOME = ['Disabled', 'NotDue', 'Reserved', 'NoCandidate'];
export const QUALITY_DEPARTURE = ['Retained', 'EvidenceExclusion', 'BondIneligible', 'GovernanceRemoval', 'PoorService', 'VoluntaryExit', 'HigherBid', 'AuthorizedRebinding'];
export const QUALITY_HEALTH = ['Healthy', 'Faulted', 'Stalled', 'Inconsistent'];

const o = (v: Value | undefined): Record<string, Value> => obj(v);
const clockOf = (v: Value | undefined): QualityClock => {
  const c = o(v);
  return { progress: big(c.progress), ucTime: big(c.ucTime) };
};
const intervalOf = (v: Value | undefined): QualityInterval => {
  const c = o(v);
  return { rounds: big(c.rounds), ucSeconds: big(c.ucSeconds) };
};
const rateOf = (v: Value | undefined): QualityRate => {
  const r = o(v);
  return { num: big(r.num), den: big(r.den) };
};
const positionOf = (v: Value | undefined): QualityPosition => {
  const p = o(v);
  return { blockNumber: big(p.blockNumber), counter: big(p.counter) };
};
const seatOf = (v: Value): QualitySeat => {
  const s = o(v);
  return {
    id: big(s.id), generation: big(s.generation), weight: big(s.weight), rawWeight: big(s.rawWeight),
    rootNodeWord: str(s.rootNodeWord), rootKeyHash: str(s.rootKeyHash), evmNodeWord: str(s.evmNodeWord), evmKeyHash: str(s.evmKeyHash),
    payee: str(s.payee), exposureDigest: str(s.exposureDigest), principal: big(s.principal),
  };
};
const rowOf = (v: Value): QualityRow => {
  const r = o(v);
  return {
    inclusions: big(r.inclusions),
    lowerNum: big(r.lowerNum), lowerDen: big(r.lowerDen), upperNum: big(r.upperNum), upperDen: big(r.upperDen),
    rootTurns: big(r.rootTurns), rootSuccesses: big(r.rootSuccesses), nextCollectorWeight: big(r.nextCollectorWeight),
    evmTurns: big(r.evmTurns), evmSuccesses: big(r.evmSuccesses),
  };
};
const classesOf = (v: Value | undefined): QualityClasses => {
  const c = o(v);
  return {
    healthy: big(c.healthy), poor: big(c.poor), unmeasured: big(c.unmeasured), silent: big(c.silent),
    poorVotes: big(c.poorVotes), poorRoot: big(c.poorRoot), poorEvm: big(c.poorEvm),
  };
};
const offerOf = (v: Value): QualityOffer => {
  const x = o(v);
  return {
    id: big(x.id), generation: big(x.generation), principal: big(x.principal), bindingRef: str(x.bindingRef), consentDigest: str(x.consentDigest),
    lotsDigest: str(x.lotsDigest), completeAt: positionOf(x.completeAt), eligible: x.eligible === true, exitPending: x.exitPending === true,
    exitAt: positionOf(x.exitAt), removals: big(x.removals), eligibleProgress: big(x.eligibleProgress), eligibleTime: big(x.eligibleTime),
    deferNext: x.deferNext === true,
  };
};
const changeRefOf = (v: Value): QualityChangeRef => {
  const x = o(v);
  return { changeId: big(x.changeId), id: big(x.id), scheduledAt: big(x.scheduledAt), scheduledTime: big(x.scheduledTime), payloadHash: str(x.payloadHash) };
};
const queueOf = (v: Value | undefined): QualityQueue => {
  const q = o(v);
  return {
    offers: arr(q.offers).map(offerOf),
    removals: arr(q.removals).map(changeRefOf),
    excluded: big(q.excluded), underbonded: big(q.underbonded),
  };
};

export function statusOf(v: Value): QualityStatus {
  const s = o(v);
  return {
    health: big(s.health), operational: s.operational === true, caughtUp: s.caughtUp === true, acknowledged: s.acknowledged === true,
    acknowledgedDigest: str(s.acknowledgedDigest), openOutput: str(s.openOutput), pendingPair: str(s.pendingPair),
    nowClock: clockOf(s.nowClock), lastAck: clockOf(s.lastAck), lastAttempt: clockOf(s.lastAttempt),
    dueProgress: big(s.dueProgress), dueTime: big(s.dueTime), regular: intervalOf(s.regular), emergencyMin: intervalOf(s.emergencyMin),
    policyId: big(s.policyId), policyDigest: str(s.policyDigest),
  };
}

export function policyOf(v: Value): QualityPolicy {
  const p = o(v);
  return {
    policyId: big(p.policyId), moduleTag: str(p.moduleTag), economicDigest: str(p.economicDigest), profile: big(p.profile), turns: big(p.turns),
    collectorMin: big(p.collectorMin), turnMin: big(p.turnMin), horizonFactor: big(p.horizonFactor), gapFactor: big(p.gapFactor), gapOffset: big(p.gapOffset),
    regular: intervalOf(p.regular), emergencyMin: intervalOf(p.emergencyMin),
    minSeats: big(p.minSeats), maxSeats: big(p.maxSeats), maxOffers: big(p.maxOffers), maxLots: big(p.maxLots),
    bondUnit: big(p.bondUnit), minBond: big(p.minBond), maxVotes: big(p.maxVotes),
    shareCap: rateOf(p.shareCap), poorRate: rateOf(p.poorRate), healthyRate: rateOf(p.healthyRate), turnover: rateOf(p.turnover),
    otherPoorMax: big(p.otherPoorMax), routineDistance: rateOf(p.routineDistance), repairDistance: rateOf(p.repairDistance),
    firstExclusion: big(p.firstExclusion), maxExclusion: big(p.maxExclusion), newcomerDeferral: big(p.newcomerDeferral),
  };
}

export function assignmentOf(v: Value): QualityAssignment {
  const a = o(v);
  return {
    assignmentId: str(a.assignmentId), rootEpoch: big(a.rootEpoch), shardEpoch: big(a.shardEpoch),
    assignmentDigest: str(a.assignmentDigest), seats: arr(a.seats).map(seatOf),
  };
}

export function assessmentOf(v: Value): QualityAssessment {
  const a = o(v);
  return {
    attempt: big(a.attempt), resultId: str(a.resultId), predecessor: str(a.predecessor), evaluatedAt: clockOf(a.evaluatedAt),
    policyId: big(a.policyId), policyDigest: str(a.policyDigest), evidenceDigest: str(a.evidenceDigest), queueDigest: str(a.queueDigest),
    mode: big(a.mode), outcome: big(a.outcome), reason: big(a.reason), classes: classesOf(a.classes), departures: arr(a.departures).map((x) => big(x)),
  };
}

export function evidenceOf(v: Value): QualityEvidence {
  const e = o(v);
  return {
    origin: str(e.origin), trHash: str(e.trHash), statHash: str(e.statHash), authorizedRound: big(e.authorizedRound), profile: big(e.profile),
    rootEpoch: big(e.rootEpoch), shardEpoch: big(e.shardEpoch), observationRound: big(e.observationRound), assignmentDigest: str(e.assignmentDigest),
    n: big(e.n), samples: big(e.samples), collectorWeight: big(e.collectorWeight), rows: arr(e.rows).map(rowOf),
  };
}

export function lastAssessmentOf(v: Value): QualityAssessmentRecord {
  const x = o(v);
  const exists = x.exists === true;
  if (!exists) return { exists: false, assessment: null, evidence: null, evaluatedSeats: [], evaluatedQueue: null };
  return {
    exists: true,
    assessment: assessmentOf(x.assessment),
    evidence: evidenceOf(x.evidence),
    evaluatedSeats: arr(x.evaluatedSeats).map(seatOf),
    evaluatedQueue: x.evaluatedQueue === undefined ? null : queueOf(x.evaluatedQueue),
  };
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

async function readOne<T>(c: Chain, name: Parameters<Chain['call']>[0], tag: string, log: CallRecord[], parse: (v: Value) => T):
  Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    const v = await c.call(name, [], log, tag);
    return { ok: true, value: parse(v) };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/**
 * Read the regen13 quality surface at one pinned block. Returns null when VR has neither qualityStatus() nor qualityPolicy() and this
 * is not a known new-kind registry (a regen12 VR: the page stays exactly as it was). With `knownNew`, a transient failure returns a
 * model whose failed reads are marked unavailable rather than making the page fall back to the old kind.
 */
export async function readQuality(c: Chain, log: CallRecord[] = [], knownNew = false): Promise<QualityModel | null> {
  const block = BigInt(await c.raw<string>('eth_blockNumber'));
  const tag = `0x${block.toString(16)}`;
  const statusR = await readOne(c, 'vrQualityStatus', tag, log, statusOf);
  const policyR = await readOne(c, 'vrQualityPolicy', tag, log, policyOf);
  if (!statusR.ok && !policyR.ok && !knownNew) return null;

  const assignmentR = await readOne(c, 'vrQualityAssignment', tag, log, assignmentOf);
  const queueR = await readOne(c, 'vrQualityQueue', tag, log, queueOf);
  const lastR = await readOne(c, 'vrLastAssessment', tag, log, lastAssessmentOf);

  const m: QualityModel = {
    block, at: Date.now(),
    status: statusR.ok ? statusR.value : null,
    ...(statusR.ok ? {} : { statusError: statusR.error }),
    policy: policyR.ok ? policyR.value : null,
    ...(policyR.ok ? {} : { policyError: policyR.error }),
    assignment: assignmentR.ok ? assignmentR.value : null,
    ...(assignmentR.ok ? {} : { assignmentError: assignmentR.error }),
    queue: queueR.ok ? queueR.value : null,
    ...(queueR.ok ? {} : { queueError: queueR.error }),
    lastAssessment: lastR.ok ? lastR.value : null,
    ...(lastR.ok ? {} : { lastAssessmentError: lastR.error }),
  };
  return m;
}

// ---- interpretation -----------------------------------------------------------------------------------------------------------------------------
export type AssessmentFreshness =
  | { state: 'unavailable'; reasons: string[] }
  | { state: 'none'; reasons: string[] }
  | { state: 'fresh'; reasons: string[] }
  | { state: 'historical'; reasons: string[] };

const eqHash = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Whether lastAssessment() is fresh for the current assignment and policy, no assessment yet, unavailable, or historical. */
export function assessmentFreshness(q: QualityModel): AssessmentFreshness {
  if (q.lastAssessmentError || !q.lastAssessment) return { state: 'unavailable', reasons: [q.lastAssessmentError ?? 'lastAssessment() is missing'] };
  if (!q.lastAssessment.exists || !q.lastAssessment.assessment || !q.lastAssessment.evidence) return { state: 'none', reasons: [] };
  if (q.assignmentError || !q.assignment) {
    return { state: 'unavailable', reasons: [q.assignmentError ?? 'qualityAssignment() is missing'] };
  }
  if (q.statusError || !q.status) return { state: 'unavailable', reasons: [q.statusError ?? 'qualityStatus() is missing'] };

  const a = q.lastAssessment.assessment;
  const e = q.lastAssessment.evidence;
  const assignment = q.assignment;
  const status = q.status;
  const reasons: string[] = [];
  if (!eqHash(e.assignmentDigest, assignment.assignmentDigest)) reasons.push('evidence is for an older assignment digest');
  if (!eqHash(assignment.assignmentDigest, status.acknowledgedDigest)) reasons.push('the assignment digest differs from the acknowledged digest');
  if (e.rootEpoch !== assignment.rootEpoch || e.shardEpoch !== assignment.shardEpoch) reasons.push('evidence epochs differ from the current assignment');
  if (a.policyId !== status.policyId || !eqHash(a.policyDigest, status.policyDigest)) reasons.push('assessment is for an older policy');
  if (q.policy && (a.policyId !== q.policy.policyId || e.profile !== q.policy.profile)) reasons.push('assessment policy/profile differs from qualityPolicy()');
  if (!status.acknowledged) reasons.push('the registry has not acknowledged the installed assignment');
  if (q.lastAssessment.evaluatedSeats.length !== assignment.seats.length) reasons.push('evaluated seats differ from the current assignment');
  else if (q.lastAssessment.evaluatedSeats.some((s, i) => {
    const then = assignment.seats[i];
    return s.id !== then.id || s.generation !== then.generation || s.weight !== then.weight || s.principal !== then.principal;
  })) reasons.push('evaluated seats or their order differ from the current assignment');
  return reasons.length
    ? { state: 'historical', reasons }
    : { state: 'fresh', reasons: [] };
}

export interface DueState {
  roundsLeft: bigint;
  timeLeft: bigint;
  roundsDue: boolean;
  timeDue: boolean;
  due: boolean;
}

/** Next-election due point from qualityStatus: due only when both progress and UC time have reached the thresholds. */
export function dueState(status: QualityStatus): DueState {
  const roundsDue = status.nowClock.progress >= status.dueProgress;
  const timeDue = status.nowClock.ucTime >= status.dueTime;
  return {
    roundsLeft: roundsDue ? 0n : status.dueProgress - status.nowClock.progress,
    timeLeft: timeDue ? 0n : status.dueTime - status.nowClock.ucTime,
    roundsDue, timeDue, due: roundsDue && timeDue,
  };
}

/** Age of the assessment against the pinned current clock. */
export function assessmentAge(q: QualityModel): { rounds: bigint; seconds: bigint } | null {
  const a = q.lastAssessment?.assessment;
  if (!a || !q.status) return null;
  return {
    rounds: q.status.nowClock.progress > a.evaluatedAt.progress ? q.status.nowClock.progress - a.evaluatedAt.progress : 0n,
    seconds: q.status.nowClock.ucTime > a.evaluatedAt.ucTime ? q.status.nowClock.ucTime - a.evaluatedAt.ucTime : 0n,
  };
}

export function observationAge(q: QualityModel): bigint | null {
  const e = q.lastAssessment?.evidence;
  if (!e || !q.status) return null;
  return q.status.nowClock.progress > e.observationRound ? q.status.nowClock.progress - e.observationRound : 0n;
}

export interface MemberClass {
  healthy: boolean;
  poor: boolean;
  unmeasured: boolean;
  silent: boolean;
  poorVotes: boolean;
  poorRoot: boolean;
  poorEvm: boolean;
  verdict: 'healthy' | 'poor' | 'unmeasured' | 'inconclusive';
}

/** Interpret one bit of Classes (mask bits refer to the assignment order O, bit i = 1 << i). */
export function classAt(c: QualityClasses, i: number): MemberClass {
  const bit = 1n << BigInt(i);
  const has = (m: bigint): boolean => (m & bit) !== 0n;
  const healthy = has(c.healthy);
  const poor = has(c.poor);
  const unmeasured = has(c.unmeasured);
  const verdict: MemberClass['verdict'] = healthy ? 'healthy' : poor ? 'poor' : unmeasured ? 'unmeasured' : 'inconclusive';
  return {
    healthy, poor, unmeasured, silent: has(c.silent), poorVotes: has(c.poorVotes), poorRoot: has(c.poorRoot), poorEvm: has(c.poorEvm), verdict,
  };
}

export interface Applicant {
  offer: QualityOffer;
  eligibleNow: boolean;
  reasons: string[];
  rank: number | null;
}

export interface ApplicantView {
  available: boolean;
  unavailableReason?: string;
  /** all applicants outside the current assignment, ordered by id */
  rows: Applicant[];
  /** eligible applicants in the preview order: stake desc, earliest certified, id asc */
  preview: Applicant[];
}

const zeroHash = /^0x0*$/;
const fmtStep = (n: bigint): string => (n > 0n ? n.toString() : '0');

/** Applicants outside the current assignment, and the preview order of who would come next. */
export function applicantView(q: QualityModel): ApplicantView {
  const empty: ApplicantView = { available: false, rows: [], preview: [] };
  if (q.queueError || !q.queue) return { ...empty, unavailableReason: q.queueError ?? 'qualityQueue() is unavailable' };
  if (q.assignmentError || !q.assignment) return { ...empty, unavailableReason: q.assignmentError ?? 'qualityAssignment() is unavailable' };
  if (q.statusError || !q.status) return { ...empty, unavailableReason: q.statusError ?? 'qualityStatus() is unavailable' };

  const now = q.status.nowClock;
  const incumbent = new Set(q.assignment.seats.map((s) => s.id.toString()));
  const p = q.policy;
  const rows: Applicant[] = [];
  for (const offer of q.queue.offers) {
    if (incumbent.has(offer.id.toString())) continue;
    const reasons: string[] = [];
    if (!offer.eligible) reasons.push('not eligible');
    if (offer.exitPending) reasons.push('exit pending');
    if (offer.deferNext) reasons.push('deferred to next election');
    if (p && offer.principal < p.minBond) reasons.push('below minimum bond');
    if (p && offer.principal < p.bondUnit) reasons.push('below bond unit');
    if (offer.eligibleProgress > now.progress) reasons.push(`eligible after progress ${fmtStep(offer.eligibleProgress)}`);
    if (offer.eligibleTime > now.ucTime) reasons.push(`eligible after UC time ${fmtStep(offer.eligibleTime)}`);
    rows.push({ offer, eligibleNow: reasons.length === 0, reasons, rank: null });
  }
  rows.sort((a, b) => (a.offer.id < b.offer.id ? -1 : a.offer.id > b.offer.id ? 1 : 0));

  const preview = rows.filter((r) => r.eligibleNow).sort((a, b) => {
    const ap = a.offer.principal, bp = b.offer.principal;
    if (ap !== bp) return ap > bp ? -1 : 1;
    if (a.offer.completeAt.blockNumber !== b.offer.completeAt.blockNumber) return a.offer.completeAt.blockNumber < b.offer.completeAt.blockNumber ? -1 : 1;
    if (a.offer.completeAt.counter !== b.offer.completeAt.counter) return a.offer.completeAt.counter < b.offer.completeAt.counter ? -1 : 1;
    return a.offer.id < b.offer.id ? -1 : a.offer.id > b.offer.id ? 1 : 0;
  });
  preview.forEach((r, i) => { r.rank = i + 1; });
  return { available: true, rows, preview };
}

/** "2/3" style rate; never divides by zero. */
export const rateText = (r: QualityRate): string => (r.den === 0n ? '—' : `${r.num}/${r.den}`);
export const ratePercent = (r: QualityRate): string => (r.den === 0n ? '—' : `${(Number(r.num) * 100 / Number(r.den)).toFixed(1).replace(/\.0$/, '')}%`);
export const intervalText = (v: QualityInterval): string => `${v.rounds} rounds · ${v.ucSeconds} s`;
export const isZeroHash = (h: string): boolean => zeroHash.test(h);
