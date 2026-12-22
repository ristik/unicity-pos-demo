/**
 * The regen13 measured-service panels: one pinned-block view of the current validators and their service, who would come next, the last
 * election and why it happened, when the next one is due, and the thresholds the service is judged by. Old regen12 registries never render
 * these cards because the quality reads are absent there; the page keeps its old panels.
 */
import { fmtUnits } from '../hex.js';
import { copyable, h, mono } from '../ui.js';
import type { CallRecord } from './chain.js';
import {
  applicantView, assessmentAge, assessmentFreshness, classAt, dueState, observationAge, QUALITY_DEPARTURE, QUALITY_HEALTH, QUALITY_MODE, QUALITY_OUTCOME,
  QUALITY_REASON, ratePercent, rateText, type MemberClass, type QualityEvidence, type QualityModel, type QualityRow, type QualitySeat,
} from './quality.js';

export interface QualityDeps {
  card: (title: string, sub: string, cls: string, ...body: (Node | string)[]) => HTMLElement;
  drawer: (key: string, derive: (Node | string)[], log: CallRecord[], extra?: Node, extraCalls?: number) => HTMLElement;
  badge: (text: string, kind?: string, title?: string) => HTMLElement;
  stat: (label: string, value: Node | string, sub?: Node | string) => HTMLElement;
  hm: (seconds: number) => string;
  utc: (t: bigint) => string;
}

const table = (head: string[], rows: (Node | string)[][], cls = 'calls'): HTMLElement =>
  h('div', { class: 'scroll' }, h('table', { class: cls }, h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))),
    h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((c) => h('td', {}, c)))))));

const stake = (v: bigint): string => `${fmtUnits(v)} UCT`;
const shortHash = (s: string): string => (s.length > 20 ? `${s.slice(0, 10)}…${s.slice(-8)}` : s);
const bits = (v: bigint): number => {
  let n = 0;
  for (let x = v; x > 0n; x >>= 1n) if (x & 1n) n++;
  return n;
};
const judgement = (name: string, v: bigint, names: string[]): string => names[Number(v)] ?? `${name} ${v}`;

const modeText = (v: bigint): string => QUALITY_MODE[Number(v)] ?? `mode ${v}`;
const reasonText = (v: bigint): string => QUALITY_REASON[Number(v)] ?? `reason ${v}`;
const outcomeText = (v: bigint): string => QUALITY_OUTCOME[Number(v)] ?? `outcome ${v}`;

const meaning: Record<string, string> = {
  Hold: 'not enough healthy weight to justify an election (2·w(H) ≤ W)',
  Routine: 'a normal service election',
  EmergencyRepair: 'healthy weight is too low; repair seats (F − w(D) < μ)',
};

function classBadge(c: MemberClass, d: QualityDeps, pHealthy: string, pPoor: string): HTMLElement {
  if (c.healthy) return d.badge('not below limit', 'good', `healthy: service lower bound ≥ ${pHealthy}`);
  if (c.poor) {
    const failing = [c.poorVotes ? 'signatures' : '', c.poorRoot ? 'root turns' : '', c.poorEvm ? 'EVM turns' : ''].filter(Boolean).join(', ');
    return d.badge('below limit', 'bad', `poor: ${failing || 'service'} upper bound ≤ ${pPoor}${c.silent ? ' (silent)' : ''}`);
  }
  if (c.unmeasured) return d.badge('not enough data', 'warn', 'outside the poor class, but the window or turns are incomplete');
  return d.badge('inconclusive', 'muted');
}

function classNotes(c: MemberClass): string {
  const out: string[] = [];
  if (c.silent) out.push('silent');
  if (c.poorVotes) out.push('signatures');
  if (c.poorRoot) out.push('root');
  if (c.poorEvm) out.push('EVM');
  if (!out.length && c.unmeasured) out.push('incomplete window');
  return out.join(' · ');
}

function rowService(r: QualityRow): string {
  return `service rate ${rateText({ num: r.lowerNum, den: r.lowerDen })}..${rateText({ num: r.upperNum, den: r.upperDen })}`;
}

export function statusCard(q: QualityModel, log: CallRecord[], d: QualityDeps): HTMLElement {
  const s = q.status;
  if (!s) return d.card('Service status', 'unavailable', 'quality-status', h('p', { class: 'err' }, q.statusError ?? 'qualityStatus() is unavailable'));
  const health = QUALITY_HEALTH[Number(s.health)] ?? String(s.health);
  return d.card('Service status', `pinned block ${q.block}`, 'quality-status',
    h('div', { class: 'stats' },
      d.stat('registry health', d.badge(health, s.health === 0n ? 'good' : 'bad'), `qualityStatus().health = ${s.health}`),
      d.stat('operational', d.badge(s.operational ? 'yes' : 'no', s.operational ? 'good' : 'bad'), 'active Healthy PoS module'),
      d.stat('caught up', d.badge(s.caughtUp ? 'yes' : 'no', s.caughtUp ? 'good' : 'warn'), 'all required cursors reached'),
      d.stat('acknowledged', d.badge(s.acknowledged ? 'yes' : 'no', s.acknowledged ? 'good' : 'warn'), 'installed assignment matches the registry'),
      d.stat('policy', `#${s.policyId}`, mono(shortHash(s.policyDigest)))),
    s.pendingPair !== '0x0000000000000000000000000000000000000000000000000000000000000000'
      ? h('p', { class: 'what' }, 'Pending pair: ', mono(shortHash(s.pendingPair)), ' · open output ', mono(shortHash(s.openOutput)))
      : h('p', { class: 'what' }, 'Every value on this page was read from validator registry at the same pinned block.'),
    d.drawer('quality-status', [
      'qualityStatus() is the measured-service status on the validator registry. operational = the active module is a healthy PoS module; caughtUp = the registry cursors reached their targets; acknowledged = the assignment installed on the roots matches what the registry recorded. All calls in this card and the next use one eth_blockNumber block tag.',
    ], log));
}

export function dueCard(q: QualityModel, log: CallRecord[], d: QualityDeps): HTMLElement {
  const s = q.status;
  if (!s) return d.card('Next election due', 'unavailable', 'quality-due', h('p', { class: 'err' }, q.statusError ?? 'qualityStatus() is unavailable'));
  const due = dueState(s);
  const roundsText = due.roundsDue ? d.badge('rounds due', 'warn') : `in ${due.roundsLeft} rounds`;
  const timeText = due.timeDue ? d.badge('time due', 'warn') : `in ${d.hm(Number(due.timeLeft))}`;
  return d.card('Next election due', due.due ? 'due now' : 'not due yet', 'quality-due',
    h('div', { class: 'stats' },
      d.stat('by rounds', roundsText, `due at progress ${s.dueProgress}; now ${s.nowClock.progress}`),
      d.stat('by time', timeText, `due at UC time ${s.dueTime} (${d.utc(s.dueTime)}); now ${s.nowClock.ucTime} (${d.utc(s.nowClock.ucTime)})`),
      d.stat('last acknowledged', `progress ${s.lastAck.progress}`, `UC ${d.utc(s.lastAck.ucTime)}`),
      d.stat('last attempt', `progress ${s.lastAttempt.progress}`, `UC ${d.utc(s.lastAttempt.ucTime)}`)),
    h('p', { class: 'what' }, due.due
      ? 'Both conditions are met (progress ≥ due progress and UC time ≥ due time), so the next election is due now.'
      : 'The next election is due when both the progress round count and the UC time reach their due points. ',
    due.due ? '' : `Rounds remaining: ${due.roundsLeft}. Time remaining: ${due.timeLeft} UC seconds (${d.hm(Number(due.timeLeft))}).`),
    h('p', { class: 'muted' }, `Regular interval: ${s.regular.rounds} rounds / ${s.regular.ucSeconds} UC seconds. Emergency minimum: ${s.emergencyMin.rounds} rounds / ${s.emergencyMin.ucSeconds} UC seconds.`),
    d.drawer('quality-due', [
      'qualityStatus().dueProgress and dueTime are computed from the last acknowledgment/attempt plus the regular interval. _path requires both now.progress ≥ dueProgress and now.ucTime ≥ dueTime.',
    ], log));
}

export function lastElectionCard(q: QualityModel, log: CallRecord[], d: QualityDeps): HTMLElement {
  const fresh = assessmentFreshness(q);
  if (fresh.state === 'none') {
    return d.card('Last election', 'no assessment yet', 'wide quality-assessment',
      h('p', { class: 'what' }, 'The registry has not recorded an assessment yet (lastAssessment().exists is false). Until the first service election there is no past mode, reason or age to show.'),
      d.drawer('quality-assessment', ['lastAssessment() returns exists = false and empty values before the first evaluation.'], log));
  }
  if (fresh.state === 'unavailable') {
    return d.card('Last election', 'unavailable', 'wide quality-assessment',
      h('p', { class: 'err' }, fresh.reasons.join(' · ')),
      d.drawer('quality-assessment', ['lastAssessment() or the current assignment/status read failed; the assessment is unavailable rather than assumed fresh.'], log));
  }
  const a = q.lastAssessment!.assessment!;
  const e = q.lastAssessment!.evidence!;
  const age = assessmentAge(q);
  const obs = observationAge(q);
  const p = q.policy;
  const historical = fresh.state === 'historical';
  const assignments = q.lastAssessment!.evaluatedSeats;
  const classes = a.classes;
  const mode = modeText(a.mode);
  const reason = reasonText(a.reason);

  const evalRows = assignments.map((seat: QualitySeat, i: number) => {
    const row = e.rows[i];
    const cls = classAt(classes, i);
    const departure = a.departures[i] !== undefined ? judgement('departure', a.departures[i]!, QUALITY_DEPARTURE) : '—';
    return [
      h('strong', {}, `#${seat.id}`), stake(seat.principal), String(seat.weight),
      row ? `${row.inclusions} signatures` : '—', row ? rowService(row) : '—',
      row ? `${row.rootTurns} turns · ${row.rootSuccesses} good` : '—',
      row ? `${row.evmTurns} turns · ${row.evmSuccesses} good` : '—',
      classBadge(cls, d, p ? rateText(p.healthyRate) : 'θh', p ? rateText(p.poorRate) : 'θp'),
      departure,
    ];
  });

  const evidenceRows = e.rows.map((row: QualityRow, i: number) => {
    const seat = assignments[i];
    return [
      seat ? `#${seat.id}` : `#${i}`,
      String(row.inclusions), rowService(row),
      `${row.rootTurns} turns · ${row.rootSuccesses} good · next collector weight ${row.nextCollectorWeight}`,
      `${row.evmTurns} turns · ${row.evmSuccesses} good`,
    ];
  });

  const rem = q.lastAssessment!.evaluatedQueue?.removals ?? [];

  return d.card('Last election', `${mode} · ${reason} · ${historical ? 'historical' : 'fresh'}`, 'wide quality-assessment',
    historical
      ? h('div', { class: 'banner warn', 'data-quality': 'historical' }, h('strong', {}, 'Historical assessment. '),
        'This assessment is for an older assignment, policy or seat set, not the current one: ', fresh.reasons.join('; '), '. It is shown with its stored historical seats and does not describe the current validators or the next election.')
      : h('div', { class: 'banner', 'data-quality': 'fresh' }, h('strong', {}, 'Fresh assessment. '), 'It matches the current assignment, policy and seat order read at this block.'),
    h('div', { class: 'stats' },
      d.stat('mode', d.badge(mode, a.mode === 0n ? 'muted' : 'good', meaning[mode] ?? ''), meaning[mode] ?? `qualityStatus mode ${a.mode}`),
      d.stat('reason', reason, `outcome: ${outcomeText(a.outcome)} · attempt ${a.attempt}`),
      d.stat('age', age ? `${age.rounds} rounds` : 'unavailable', age ? `${age.seconds} UC seconds (${d.hm(Number(age.seconds))})` : ''),
      d.stat('evaluated at', `progress ${a.evaluatedAt.progress}`, `UC ${d.utc(a.evaluatedAt.ucTime)}`),
      d.stat('policy', `#${a.policyId}`, mono(shortHash(a.policyDigest)))),
    h('dl', { class: 'facts' },
      h('dt', {}, 'evidence origin'), h('dd', {}, mono(e.origin)),
      h('dt', {}, 'coverage'), h('dd', {}, `${e.n} seats · ${e.samples} samples · collector weight ${e.collectorWeight}`),
      h('dt', {}, 'observation'), h('dd', {}, `round ${e.observationRound}${obs !== null ? ` · ${obs} rounds ago` : ''} · authorized round ${e.authorizedRound}`),
      h('dt', {}, 'thresholds'), h('dd', {}, p
        ? `healthy ≥ ${rateText(p.healthyRate)} (${ratePercent(p.healthyRate)}) · poor ≤ ${rateText(p.poorRate)} (${ratePercent(p.poorRate)}) · turn minimum ${p.turnMin}`
        : 'qualityPolicy() is unavailable'),
      h('dt', {}, 'classes (masks)'), h('dd', {}, `healthy ${bits(classes.healthy)} · poor ${bits(classes.poor)} · unmeasured ${bits(classes.unmeasured)} · silent ${bits(classes.silent)} · poor votes ${bits(classes.poorVotes)} · poor root ${bits(classes.poorRoot)} · poor EVM ${bits(classes.poorEvm)}`),
      h('dt', {}, 'digests'), h('dd', {}, `evidence ${mono(shortHash(a.evidenceDigest))} · queue ${mono(shortHash(a.queueDigest))} · result ${mono(shortHash(a.resultId))}`)),
    h('h3', {}, historical ? 'Stored historical seats at that assessment' : 'Evaluated seats at that assessment'),
    assignments.length
      ? table(['validator', 'full stake', 'effective votes', 'service in signatures', 'service rate bounds', 'root turns', 'EVM turns', 'below limit?', 'departure / queued reason'], evalRows)
      : h('p', { class: 'muted' }, 'No evaluated seats stored.'),
    h('h3', {}, 'Departures / queued reasons'),
    assignments.length
      ? h('p', {}, a.departures.length
        ? assignments.map((s, i) => `#${s.id}: ${judgement('departure', a.departures[i] ?? 0n, QUALITY_DEPARTURE)}`).join(' · ')
        : 'No departures queued; every evaluated seat is retained.')
      : h('p', { class: 'muted' }, 'No departures recorded.'),
    rem.length ? h('p', { class: 'muted' }, `Queued removals stored with the assessment: ${rem.map((r) => `change ${r.changeId} (validator #${r.id}, scheduled at progress ${r.scheduledAt} / UC ${d.utc(r.scheduledTime)})`).join(' · ')}`) : '',
    e.rows.length ? h('h3', {}, 'Evidence rows') : '',
    e.rows.length ? table(['validator', 'inclusions', 'service rate bounds', 'root turns', 'EVM turns'], evidenceRows) : '',
    d.drawer('quality-assessment', [
      'lastAssessment() returns (exists, Assessment, QualityEvidence, Seat[] evaluatedSeats, Queue evaluatedQueue). The evidence rows and class masks refer to the stored evaluated seats in assignment order O (ABI bit i = 1 << i); masks are interpreted using those historical seats, never the current roster. Mode: Hold if 2·w(H) ≤ W; else EmergencyRepair if F − w(D) < μ; else Routine. Reasons: ' + QUALITY_REASON.join(', ') + '. Departures: ' + QUALITY_DEPARTURE.join(', ') + '.',
    ], log));
}

export function validatorsCard(q: QualityModel, log: CallRecord[], d: QualityDeps): HTMLElement {
  if (q.assignmentError || !q.assignment) {
    return d.card('Current validators', 'unavailable', 'wide quality-validators',
      h('p', { class: 'err' }, q.assignmentError ?? 'qualityAssignment() is unavailable'),
      d.drawer('quality-validators', ['qualityAssignment() returns the acknowledged assignment seats; a missing read is labelled unavailable.'], log));
  }
  const assignment = q.assignment;
  const fresh = assessmentFreshness(q);
  const a = q.lastAssessment?.assessment ?? null;
  const e = q.lastAssessment?.evidence ?? null;
  const measurable = fresh.state === 'fresh' && a !== null && e !== null;
  const p = q.policy;
  const healthyLimit = p ? rateText(p.healthyRate) : 'θh';
  const poorLimit = p ? rateText(p.poorRate) : 'θp';
  const serviceNote = fresh.state === 'historical'
    ? 'historical assessment does not measure this roster'
    : fresh.state === 'none' ? 'no assessment yet' : fresh.state === 'unavailable' ? 'service read unavailable' : '';

  const rows = assignment.seats.map((seat, i) => {
    const row = measurable && e && e.rows[i] ? e.rows[i] : null;
    const cls = measurable && a ? classAt(a.classes, i) : null;
    const verdict = cls
      ? h('div', {}, classBadge(cls, d, healthyLimit, poorLimit), classNotes(cls) ? h('div', { class: 'muted' }, classNotes(cls)) : '')
      : d.badge(fresh.state === 'historical' ? 'historical assessment' : fresh.state === 'none' ? 'not measured yet' : 'unavailable', fresh.state === 'historical' ? 'warn' : 'muted', serviceNote);
    const serviceCell = row && e
      ? h('div', {}, `${row.inclusions} signatures`, h('div', { class: 'muted' }, rowService(row), ` · of ${e.samples} samples`))
      : h('span', { class: 'muted' }, fresh.state === 'historical' ? 'see historical assessment' : fresh.state === 'none' ? 'not measured yet' : 'unavailable');
    const rootCell = row
      ? h('div', {}, `${row.rootTurns} turns`, h('div', { class: 'muted' }, `${row.rootSuccesses} successes · next collector weight ${row.nextCollectorWeight}`))
      : '—';
    const evmCell = row
      ? h('div', {}, `${row.evmTurns} turns`, h('div', { class: 'muted' }, `${row.evmSuccesses} successes`))
      : '—';
    return [
      h('div', {}, h('strong', {}, `#${seat.id}`), h('div', { class: 'muted' }, `generation ${seat.generation}`)),
      h('div', {}, stake(seat.principal), h('div', { class: 'muted' }, `raw weight ${seat.rawWeight}`)),
      String(seat.weight),
      serviceCell,
      rootCell,
      evmCell,
      verdict,
    ];
  });

  return d.card('Current validators', `${assignment.seats.length} seats · assignment ${shortHash(assignment.assignmentId)} · root epoch ${assignment.rootEpoch} · shard epoch ${assignment.shardEpoch}`, 'wide quality-validators',
    fresh.state === 'historical' ? h('div', { class: 'banner warn' }, h('strong', {}, 'Service columns unavailable for the current roster. '), 'The last assessment is historical (for an older assignment or policy); see the Last election card for those stored seats.') : '',
    fresh.state === 'fresh' && e && e.rows.length !== assignment.seats.length
      ? h('p', { class: 'muted' }, `The fresh assessment has ${e.rows.length} evidence rows for ${assignment.seats.length} seats; missing rows are shown as unavailable.`) : '',
    rows.length
      ? table(['validator', 'stake (full principal)', 'vote weight (effective)', 'service in signatures', 'root turns', 'EVM turns', 'below limit?'], rows)
      : h('p', { class: 'muted' }, 'The current assignment has no seats.'),
    d.drawer('quality-validators', [
      'qualityAssignment() gives assignmentId, rootEpoch, shardEpoch, assignmentDigest and Seat[] seats (full principal and effective weight). qualityStatus().nowClock is the clock at the same pinned block. Service, root and EVM columns come from the fresh lastAssessment() evidence rows and Classes masks, aligned to the assignment order O; when the assessment is missing, unavailable or historical they are not applied to the current roster. Healthy: lower bound ≥ θh; poor: upper bound ≤ θp; turn minimum turns; root poor also needs nextCollectorWeight > F.',
    ], log));
}

export function applicantsCard(q: QualityModel, log: CallRecord[], d: QualityDeps): HTMLElement {
  const view = applicantView(q);
  if (!view.available) {
    return d.card('Applicants and next election preview', 'unavailable', 'wide quality-applicants',
      h('p', { class: 'err' }, view.unavailableReason ?? 'quality reads are unavailable'),
      d.drawer('quality-applicants', ['qualityQueue() and qualityAssignment() are read at the same pinned block; without both, applicant eligibility and preview order are unavailable.'], log));
  }
  const p = q.policy;
  const preview = view.preview.length
    ? h('ol', { 'data-quality': 'preview-order' }, ...view.preview.map((a) => h('li', { 'data-offer': String(a.offer.id) },
      h('strong', {}, `#${a.offer.id}`), ` · ${stake(a.offer.principal)} principal · certified at block ${a.offer.completeAt.blockNumber} #${a.offer.completeAt.counter}`)))
    : h('p', { class: 'muted' }, 'No eligible applicant is waiting to come next.');
  const rows = view.rows.map((a) => {
    const o = a.offer;
    const extras = [o.exitPending ? 'exit pending' : '', o.deferNext ? 'deferred to next election' : '', o.removals > 0n ? `${o.removals} removal(s)` : ''].filter(Boolean).join(' · ');
    return [
      h('strong', {}, `#${o.id}`),
      stake(o.principal),
      h('div', {}, d.badge(a.eligibleNow ? 'eligible now' : 'not eligible now', a.eligibleNow ? 'good' : 'warn'),
        a.reasons.length ? h('div', { class: 'muted' }, a.reasons.join(' · ')) : '', extras ? h('div', { class: 'muted' }, extras) : ''),
      `block ${o.completeAt.blockNumber} · #${o.completeAt.counter}`,
      a.rank !== null ? `#${a.rank}` : '—',
    ];
  });
  const removals = q.queue?.removals ?? [];
  return d.card('Applicants and next election preview', `applicant offers outside the current assignment · ${view.rows.length}`, 'wide quality-applicants',
    h('div', { class: 'hypobox', 'data-quality': 'preview' },
      h('span', { class: 'tag' }, 'Preview · not committed · local ordering of recorded queue data'),
      h('h3', {}, 'Who would come next if an election filled seats now'),
      h('p', { class: 'what' }, 'This preview is not a commitment and not a transaction: it orders eligible applicants by descending full stake, then earliest certified (block number, counter), then increasing id.'),
      preview),
    h('h3', {}, 'Applicants with stake'),
    rows.length
      ? table(['applicant', 'stake (full principal)', 'status', 'certified completed at', 'preview rank'], rows)
      : h('p', { class: 'muted' }, 'No applicant offer outside the current assignment is in the queue.'),
    p ? h('p', { class: 'muted' }, `Eligibility uses the pinned clock and the policy minimums: min bond ${stake(p.minBond)}, bond unit ${stake(p.bondUnit)}; offers must be eligible, not exit pending, not deferred, and past their eligibility progress/time.`) : h('p', { class: 'muted' }, 'qualityPolicy() is unavailable: bond minimums were not applied.'),
    removals.length
      ? h('div', {}, h('h3', {}, 'Scheduled removals in the queue'), table(['change', 'validator', 'scheduled at progress', 'scheduled UC time', 'payload'], removals.map((r) => [
        String(r.changeId), `#${r.id}`, String(r.scheduledAt), d.utc(r.scheduledTime), mono(shortHash(r.payloadHash)),
      ])))
      : '',
    d.drawer('quality-applicants', [
      'qualityQueue() returns offers sorted by increasing id (all live identities including incumbents), removals sorted by scheduledAt/changeId, and excluded/underbonded bitmasks over the current seats. Applicants here are offers outside the current assignment. Eligibility applies the contract rule: offer.eligible && !deferNext && !exitPending && principal >= minBond && principal >= bondUnit && now.progress >= eligibleProgress && now.ucTime >= eligibleTime. Preview order follows the interface ranking rule: descending full remaining principal, earliest certified (blockNumber, counter), then increasing id. No transaction is sent.',
    ], log));
}

export function rulesCard(q: QualityModel, log: CallRecord[], d: QualityDeps): HTMLElement {
  const p = q.policy;
  if (!p) {
    return d.card('Service thresholds', 'unavailable', 'quality-rules',
      h('p', { class: 'err' }, q.policyError ?? 'qualityPolicy() is unavailable (older regen13 VR without the policy read, or a failed read).'),
      d.drawer('quality-rules', ['qualityPolicy() is missing; thresholds are labelled unavailable rather than guessed.'], log));
  }
  return d.card('Service thresholds', `policy #${p.policyId} · profile ${p.profile}`, 'quality-rules',
    h('div', { class: 'stats' },
      d.stat('healthy threshold θh', `${rateText(p.healthyRate)} (${ratePercent(p.healthyRate)})`, 'service lower bound must reach this'),
      d.stat('poor threshold θp', `${rateText(p.poorRate)} (${ratePercent(p.poorRate)})`, 'service upper bound at or below this is poor'),
      d.stat('turn minimum h', String(p.turnMin), 'opportunities needed for a duty judgement'),
      d.stat('regular interval', `${p.regular.rounds} rounds`, `${p.regular.ucSeconds} UC seconds`)),
    h('p', { class: 'what' }, 'Signatures are healthy when the service lower bound is at least θh; poor when the upper bound is at most θp. Root and EVM duties are healthy with at least h turns and successes at ≥ θh, and poor with at least h failures and successes at ≤ θp; a root duty is also poor when nextCollectorWeight > F.'),
    h('dl', { class: 'facts' },
      h('dt', {}, 'seats / offers'), h('dd', {}, `${p.minSeats}..${p.maxSeats} seats · max ${p.maxOffers} offers · max ${p.maxLots} lots · max votes ${p.maxVotes}`),
      h('dt', {}, 'bonds'), h('dd', {}, `minimum bond ${stake(p.minBond)} · bond unit ${stake(p.bondUnit)}`),
      h('dt', {}, 'dilution and churn'), h('dd', {}, `share cap ${rateText(p.shareCap)} · turnover ${rateText(p.turnover)} · routine distance ${rateText(p.routineDistance)} · repair distance ${rateText(p.repairDistance)}`),
      h('dt', {}, 'exclusions'), h('dd', {}, `first ${p.firstExclusion} · max ${p.maxExclusion} · other-poor max ${p.otherPoorMax} · newcomer deferral ${p.newcomerDeferral}`),
      h('dt', {}, 'emergency minimum'), h('dd', {}, `${p.emergencyMin.rounds} rounds / ${p.emergencyMin.ucSeconds} UC seconds`),
      h('dt', {}, 'digests'), h('dd', {}, `module ${mono(shortHash(p.moduleTag))} · economic ${mono(shortHash(p.economicDigest))}`)),
    d.drawer('quality-rules', ['qualityPolicy() returns the PolicySpec at the same pinned block as qualityStatus(): thresholds, turn minimum, intervals, stake minimums and election parameters.'], log));
}
