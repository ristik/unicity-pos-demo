/**
 * The panels for a registry that measures validator service: next election, last election, current validators and applicants.
 * Written for readers who know Ethereum but not the internals of this chain.
 */
import { fmtUnits, short } from '../hex.js';
import { h } from '../ui.js';
import { ZERO32 } from './chain.js';
import { applicants, freshness, verdict, votesAllowed, type Applicant, type Policy, type QualityModel, type Row } from './quality.js';

export interface QualityDeps {
  card: (title: string, sub: string, cls: string, ...body: (Node | string)[]) => HTMLElement;
  badge: (text: string, kind?: string, title?: string) => HTMLElement;
  stat: (label: string, value: Node | string, sub?: Node | string) => HTMLElement;
  hm: (seconds: number) => string;
  utc: (t: bigint) => string;
}

// by the contract's enum values
const HEALTH = ['', 'faulted', 'stalled', 'inconsistent'];
const MODE = ['On hold', 'Regular', 'Repair'];
const MODE_TEXT = [
  'Too few votes counted towards reliable service. The committee stayed the same.',
  'A normal election: validators with poor service can be replaced, and applicants with more stake can join.',
  'So many votes belonged to validators that had stopped taking part that little room was left for further failures. A repair election '
    + 'only removes validators that stopped.',
];
const REASON = [
  'A change to the validators or their votes was chosen.',
  'No change was made.',
  'No change was needed.',
  'A change was wanted, but this election found none that is allowed. It tries a limited number of options, and the next election continues.',
  'A new set was chosen, but its stake could not be locked.',
];
const DEPARTURE = ['', 'proven misbehaviour', 'stake too small', 'removed by governance', 'poor service', 'left, or withdrew its application',
  'replaced by a larger stake', 'changed its keys'];

const stake = (v: bigint): string => `${fmtUnits(v)} UCT`;
const ceiling = (p: Policy, v: bigint): bigint => (v < p.maxVotingStake ? v : p.maxVotingStake);
const NO_CEILING = (1n << 128n) - 1n;
const percent = (r: { num: bigint; den: bigint }): string => `${Math.round(Number(r.num * 1000n) / Number(r.den)) / 10}%`;
const share = (part: bigint, whole: bigint): string => (whole > 0n ? `${Math.round(Number(part * 1000n) / Number(whole)) / 10}%` : '—');

const table = (head: string[], rows: (Node | string)[][]): HTMLElement =>
  h('div', { class: 'scroll' }, h('table', { class: 'calls stacked' }, h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))),
    h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((c, i) => h('td', { 'data-label': head[i] }, h('div', {}, c))))))));

const note = (text: string): HTMLElement => h('p', { class: 'muted' }, text);

export function nextElectionCard(q: QualityModel, d: QualityDeps): HTMLElement {
  const s = q.status;
  const rounds = s.dueProgress > s.nowClock.progress ? s.dueProgress - s.nowClock.progress : 0n;
  const seconds = s.dueTime > s.nowClock.ucTime ? s.dueTime - s.nowClock.ucTime : 0n;
  const due = rounds === 0n && seconds === 0n;
  const holdUp = s.health !== 0n ? `The validator registry reports a problem (${HEALTH[Number(s.health)] ?? s.health}). Regular elections do not run until it is resolved.`
    : s.openOutput !== ZERO32 || s.pendingPair !== ZERO32 || !s.acknowledged ? 'A change of validators is still being handed over. The next election waits for it.'
      : !s.caughtUp ? 'The registry is still processing recent events. The next election waits for that.' : '';
  return d.card('Next election', due ? 'due now' : 'not due yet', 'quality-due',
    h('div', { class: 'stats' },
      d.stat('rounds to go', String(rounds), 'consensus rounds'),
      d.stat('certified time to go', seconds === 0n ? 'none' : d.hm(Number(seconds)), `not before ${d.utc(s.dueTime)}`)),
    holdUp ? h('div', { class: 'banner warn' }, holdUp)
      : h('p', { class: 'what' }, due ? 'An election can run now. That does not guarantee one in the next block.'
        : 'It is due once both the rounds and the time have passed.'),
    note('Certified time is the time the chain agrees on. It can differ from your clock.'));
}

export function lastElectionCard(q: QualityModel, d: QualityDeps): HTMLElement {
  const fresh = freshness(q);
  if (fresh === 'none') {
    return d.card('Last election', 'none yet', 'quality-last',
      h('p', { class: 'what' }, 'No election has been held yet. Service results appear after the first one.'));
  }
  const a = q.last.assessment;
  const mode = Number(a.mode);
  const rounds = q.status.nowClock.progress - a.evaluatedAt.progress;
  const seconds = q.status.nowClock.ucTime - a.evaluatedAt.ucTime;
  const left = a.departures.flatMap((why, i) => (why === 0n ? [] : [`validator #${q.last.evaluatedSeats[i]?.id}: ${DEPARTURE[Number(why)] ?? `reason ${why}`}`]));
  return d.card('Last election', fresh === 'older' ? 'older result' : fresh === 'mismatch' ? 'validator lists differ' : 'about the current validators', 'quality-last',
    fresh === 'older' ? h('div', { class: 'banner warn', 'data-quality': 'older' },
      'This result judged an earlier set of validators. It says nothing about the service of the current ones.') : '',
    fresh === 'mismatch' ? h('div', { class: 'banner warn', 'data-quality': 'mismatch' },
      'The validators listed by this election do not match the current ones, so its ratings are not shown for them.') : '',
    h('div', { class: 'stats' },
      d.stat('type', MODE[mode] ?? `type ${mode}`),
      d.stat('age', `${d.hm(Number(seconds))} ago`, `${rounds} rounds · certified time ${d.utc(a.evaluatedAt.ucTime)}`)),
    h('p', {}, h('strong', {}, 'Result: '), REASON[Number(a.reason)] ?? `reason ${a.reason}`),
    h('p', { class: 'what' }, MODE_TEXT[mode] ?? ''),
    q.last.evidence.counted !== 0n ? note('The election counted validators whose missed turns could be explained by the same small group of observers.') : '',
    left.length ? h('p', {}, h('strong', {}, 'Changes decided: '), left.join('; '), '.') : '');
}

export function validatorsCard(q: QualityModel, d: QualityDeps): HTMLElement {
  const fresh = freshness(q);
  const e = fresh === 'current' ? q.last.evidence : null;
  const seats = q.assignment.seats;
  const total = seats.reduce((sum, s) => sum + s.weight, 0n);
  const turns = (row: Row | undefined, ok: 'rootSuccesses' | 'evmSuccesses', all: 'rootTurns' | 'evmTurns'): string =>
    !row ? '—' : row[all] === 0n ? 'no turns' : `${row[ok]} of ${row[all]}`;
  const rows = seats.map((seat, i) => {
    const row = e?.rows[i];
    const v = e ? verdict(q.last.assessment.classes, i) : null;
    const bit = 1n << BigInt(i);
    const allowed = votesAllowed(q.policy, seat.principal);
    return [
      h('span', {}, h('strong', {}, `#${seat.id}`), h('div', { class: 'muted', title: `reward address ${seat.payee}` }, short(seat.payee, 6))),
      stake(seat.principal),
      stake(ceiling(q.policy, seat.principal)),
      h('span', {}, `${seat.weight} (${share(seat.weight, total)})`,
        seat.rawWeight < allowed ? h('div', { 'data-quality': 'reduced' }, d.badge(`fewer for now: stake allows ${allowed}`, 'warn')) : ''),
      row && e && e.samples > 0n ? `${row.inclusions} of ${e.samples}` : '—',
      turns(row, 'rootSuccesses', 'rootTurns'),
      turns(row, 'evmSuccesses', 'evmTurns'),
      h('span', {},
        v ? d.badge(v.text, v.kind) : d.badge('Not measured yet', 'muted'),
        v?.why.length ? h('div', { class: 'muted' }, v.why.join(', ')) : '',
        q.queue.excluded & bit ? h('div', {}, d.badge('Proven misbehaviour', 'bad')) : '',
        q.queue.underbonded & bit ? h('div', {}, d.badge('Stake too small', 'bad')) : ''),
    ];
  });
  return d.card('Current validators', `${seats.length} validators`, 'wide quality-validators',
    fresh === 'older' ? note('The validators have changed since the last election, so there are no service results for this set yet.') : '',
    fresh === 'mismatch' ? note('The last election’s list of validators does not match this one, so no service results are shown.') : '',
    table(['Validator', 'Stake locked', 'Counts for votes', 'Votes (share)', 'Blocks signed', 'Consensus turns done', 'EVM block turns done', 'Service'], rows),
    ...votesNotes(q.policy).map(note),
    ...ratingNotes(q.policy).map(note));
}

function votesNotes(p: Policy): string[] {
  const limit = p.maxVotingStake === NO_CEILING ? '' : ` Stake above ${stake(p.maxVotingStake)} adds no votes.`;
  return [`The minimum bond is ${stake(p.minBond)}. Each full ${stake(p.bondUnit)} of stake can give one vote.${limit}`,
    'An election can bind a change to the minimum or voting limit. The next election applies it. '
    + 'Until then, the current seats and votes reflect the earlier values.',
    'A validator may for a while have fewer votes than its stake allows: '
    + 'a newcomer or a changed key can start with fewer and gain the rest after good service. No validator may hold more than a quarter of all '
    + 'votes.'];
}

/** How the contract rates service (src/p85/quality/Service.sol, classify). */
function ratingNotes(p: Policy): string[] {
  const good = percent(p.healthyRate);
  const poor = percent(p.poorRate);
  return [
    'Ratings are from the last election. Signatures are rated on a full sample of recent blocks, using a certified lower and upper estimate '
      + 'from what different validators recorded, not the plain count shown here. Nobody is rated good unless the sample is full and '
      + 'the validators who recorded it hold more than half of the votes.',
    `“Good”: signatures at least ${good} by the lower estimate, and at least ${p.turnMin} turns of each kind with ${good} or more done. `
      + `“Below the limit”: signatures at most ${poor} by the upper estimate, or at least ${p.turnMin} turns of one kind missed with ${poor} `
      + 'or less done. Missed consensus turns count only when the validators who saw them hold more votes than the network can tolerate failing.',
  ];
}

export function applicantsCard(q: QualityModel, d: QualityDeps): HTMLElement {
  const why: Record<Applicant['waits'][number], (a: Applicant) => string> = {
    incomplete: () => 'application not complete',
    leaving: () => 'is leaving',
    stake: () => `stake below the minimum of ${stake(q.policy.minBond)}`,
    penalty: (a) => `paused after poor service until certified time ${d.utc(a.offer.eligibleTime)} and round ${a.offer.eligibleProgress}`,
    'one-election': () => 'has to wait one more election',
  };
  const rows = applicants(q).map((a) => [
    h('strong', { 'data-offer': String(a.offer.id) }, `#${a.offer.id}`),
    stake(a.offer.principal),
    stake(ceiling(q.policy, a.offer.principal)),
    a.place === null ? '—' : String(a.place),
    a.place === null ? h('span', {}, d.badge('Not eligible now', 'warn'), h('div', { class: 'muted' }, a.waits.map((w) => why[w](a)).join('; ')))
      : d.badge('Eligible', 'good'),
  ]);
  return d.card('Applicants', `${rows.length} waiting`, 'wide quality-applicants',
    rows.length ? h('div', {},
      h('p', { class: 'what' }, h('span', { class: 'badge hypo' }, 'Preview'),
        ' Who would be considered next: larger full stake first, then whoever applied earlier. Nothing is decided until an election, which also limits how much may change at once. A newcomer may start with fewer votes than its stake allows.'),
      table(['Applicant', 'Stake locked', 'Counts for votes', 'Place in line', 'Status'], rows))
      : note('Nobody is waiting to become a validator.'));
}
