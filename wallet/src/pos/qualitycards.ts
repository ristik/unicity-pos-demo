/**
 * The panels for a registry that measures validator service: next election, last election, current validators and applicants.
 * Written for readers who know Ethereum but not the internals of this chain.
 */
import { fmtUnits, short } from '../hex.js';
import { h } from '../ui.js';
import { ZERO32 } from './chain.js';
import { applicants, freshness, verdict, type Applicant, type QualityModel, type Row } from './quality.js';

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
  'Too few validators were measured as serving well, so the set was left as it is.',
  'A normal election: validators with poor service can be replaced, and applicants with more stake can join.',
  'Too many validators were failing for a normal election. A repair election only deals with those that stopped taking part.',
];
const REASON = [
  'A new validator set was chosen.',
  'No change was made.',
  'No change was needed.',
  'A change was wanted, but no allowed new set could be formed.',
  'A new set was chosen, but its stake could not be locked.',
];
const DEPARTURE = ['', 'proven misbehaviour', 'stake too small', 'removed by governance', 'poor service', 'left on request',
  'replaced by a larger stake', 'changed its keys'];

const stake = (v: bigint): string => `${fmtUnits(v)} UCT`;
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
      d.stat('time to go', seconds === 0n ? 'none' : d.hm(Number(seconds)), `not before ${d.utc(s.dueTime)}`)),
    holdUp ? h('div', { class: 'banner warn' }, holdUp)
      : h('p', { class: 'what' }, due ? 'It runs with one of the next blocks.' : 'It is due once both the rounds and the time have passed.'));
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
  return d.card('Last election', fresh === 'older' ? 'older result' : 'about the current validators', 'quality-last',
    fresh === 'older' ? h('div', { class: 'banner warn', 'data-quality': 'older' },
      'This result judged an earlier set of validators. It says nothing about the service of the current ones.') : '',
    h('div', { class: 'stats' },
      d.stat('type', MODE[mode] ?? `type ${mode}`),
      d.stat('age', `${d.hm(Number(seconds))} ago`, `${rounds} rounds · ${d.utc(a.evaluatedAt.ucTime)}`)),
    h('p', {}, h('strong', {}, 'Result: '), REASON[Number(a.reason)] ?? `reason ${a.reason}`),
    h('p', { class: 'what' }, MODE_TEXT[mode] ?? ''),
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
    return [
      h('span', {}, h('strong', {}, `#${seat.id}`), h('div', { class: 'muted', title: `reward address ${seat.payee}` }, short(seat.payee, 6))),
      stake(seat.principal),
      `${share(seat.weight, total)}`,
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
    table(['Validator', 'Stake', 'Vote share', 'Blocks signed', 'Consensus turns done', 'EVM block turns done', 'Service'], rows),
    note(`Service is measured up to the last election, on a sample of blocks. “Good” needs ${percent(q.policy.healthyRate)} or more in all three, `
      + `with at least ${q.policy.turnMin} turns of each kind. “Below the limit” means ${percent(q.policy.poorRate)} or less in one of them; for turns, `
      + `at least ${q.policy.turnMin} must also be missed.`),
    note('A missed consensus turn counts only if different validators saw it happen: those who took over after the misses must together '
      + 'hold more than a third of the votes. Signatures are judged by what most validators saw, so the total shown can differ a little.'));
}

export function applicantsCard(q: QualityModel, d: QualityDeps): HTMLElement {
  const why: Record<Applicant['waits'][number], (a: Applicant) => string> = {
    incomplete: () => 'application not complete',
    leaving: () => 'is leaving',
    stake: () => `stake below the minimum of ${stake(q.policy.minBond)}`,
    penalty: (a) => `paused after poor service until ${d.utc(a.offer.eligibleTime)} and round ${a.offer.eligibleProgress}`,
    'one-election': () => 'has to wait one more election',
  };
  const rows = applicants(q).map((a) => [
    h('strong', { 'data-offer': String(a.offer.id) }, `#${a.offer.id}`),
    stake(a.offer.principal),
    a.place === null ? '—' : String(a.place),
    a.place === null ? h('span', {}, d.badge('Not eligible now', 'warn'), h('div', { class: 'muted' }, a.waits.map((w) => why[w](a)).join('; ')))
      : d.badge('Eligible', 'good'),
  ]);
  return d.card('Applicants', `${rows.length} waiting`, 'wide quality-applicants',
    rows.length ? h('div', {},
      h('p', { class: 'what' }, h('span', { class: 'badge hypo' }, 'Preview'),
        ' Who would be considered next: larger stake first, then whoever applied earlier. Nothing is decided until an election, which also limits how much may change at once.'),
      table(['Applicant', 'Stake', 'Place in line', 'Status'], rows))
      : note('Nobody is waiting to become a validator.'));
}
