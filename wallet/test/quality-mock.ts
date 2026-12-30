/** Test support: an ABI encoder and the registry's measured-service answers: recorded ones (names replaced) from
 * fixtures/measured-service.json, which the tests also change to reach cases that network did not show. */
import { readFileSync } from 'node:fs';

import { decode, encodeOutputs, keccakHex, parseSignature, parseTuple, selectorOf, type AbiType } from '../src/pos/abi.js';
import { FN, type FnName } from '../src/pos/contracts.js';
import { hex, unhex } from '../src/hex.js';

export type V = bigint | number | boolean | string | V[] | { [k: string]: V };

const isDyn = (t: AbiType): boolean => t.kind === 'bytes' || t.kind === 'string'
  || (t.kind === 'array' && (t.length === null || isDyn(t.of))) || (t.kind === 'tuple' && t.fields.some((f) => isDyn(f.type)));
const w = (n: bigint): Uint8Array => unhex(n.toString(16).padStart(64, '0'));
const cat = (...p: Uint8Array[]): Uint8Array => Uint8Array.from(p.flatMap((x) => [...x]));
const pad32 = (b: Uint8Array): Uint8Array => cat(b, new Uint8Array((32 - (b.length % 32)) % 32));
const size = (t: AbiType): number => (isDyn(t) ? 32 : t.kind === 'tuple' ? t.fields.reduce((a, f) => a + size(f.type), 0)
  : t.kind === 'array' ? (t.length ?? 0) * size(t.of) : 32);

function enc(t: AbiType, v: V): Uint8Array {
  switch (t.kind) {
    case 'uint': case 'int': return w(BigInt(v as bigint | number | string));
    case 'bool': return w(v ? 1n : 0n);
    case 'address': return cat(new Uint8Array(12), unhex(v as string));
    case 'fixed': return pad32(unhex(v as string)).slice(0, 32);
    case 'bytes': case 'string': {
      const b = t.kind === 'bytes' ? unhex(v as string) : new TextEncoder().encode(v as string);
      return cat(w(BigInt(b.length)), pad32(b));
    }
    case 'array': {
      const xs = v as V[];
      const body = encSeq(xs.map(() => t.of), xs);
      return t.length === null ? cat(w(BigInt(xs.length)), body) : body;
    }
    case 'tuple': return encSeq(t.fields.map((f) => f.type), t.fields.map((f) => (v as { [k: string]: V })[f.name]));
  }
}

function encSeq(ts: AbiType[], vs: V[]): Uint8Array {
  const heads: Uint8Array[] = [];
  const tails: Uint8Array[] = [];
  let at = ts.reduce((a, t) => a + size(t), 0);
  ts.forEach((t, i) => {
    const e = enc(t, vs[i]);
    if (!isDyn(t)) { heads.push(e); return; }
    heads.push(w(BigInt(at)));
    tails.push(e);
    at += e.length;
  });
  return cat(...heads, ...tails);
}

export function encodeOut(outputs: string, value: V): string {
  const t = parseTuple(outputs) as Extract<AbiType, { kind: 'tuple' }>;
  const single = t.fields.length === 1 && t.fields[0].name === '0';
  return `0x${hex(encSeq(t.fields.map((f) => f.type), single ? [value] : t.fields.map((f) => (value as { [k: string]: V })[f.name])))}`;
}

type Fields = { [k: string]: V };
export interface Fixture {
  block: number;
  policy: Fields;
  status: Fields;
  assignment: Fields & { seats: Fields[] };
  queue: Fields & { offers: Fields[] };
  lastAssessment: Fields & { assessment: Fields; evidence: Fields };
}

export const QUALITY_READS: FnName[] = ['vrQualityStatus', 'vrQualityPolicy', 'vrQualityAssignment', 'vrQualityQueue', 'vrLastAssessment'];
const KEYS = ['status', 'policy', 'assignment', 'queue', 'lastAssessment'] as const;
export const selectorFor = (name: FnName): string => selectorOf(parseSignature(FN[name].sig).canonical);

/** `hold`: an election that left the set, with validators below the limit; `removal`: the first result after a validator was removed;
 * `start`: no election yet. */
export type Snapshot = 'hold' | 'removal' | 'start';
export const recorded = (): Record<Snapshot, { block: number; returns: Record<string, string> }> =>
  JSON.parse(readFileSync(new URL('./fixtures/measured-service.json', import.meta.url), 'utf8'));

export function fixture(snapshot: Snapshot): Fixture {
  const { block, returns } = recorded()[snapshot];
  return { block, ...Object.fromEntries(QUALITY_READS.map((n, i) => [KEYS[i], decode(FN[n].out, returns[n]!)])) } as unknown as Fixture;
}

/** what the registry's status says about its policy */
export const policyDigest = (policy: Fields): string =>
  keccakHex(`${keccakHex(`0x${hex(new TextEncoder().encode('unicity.vr.policy.v1'))}`)}${encodeOutputs(FN.vrQualityPolicy.out, policy as never).slice(2)}`);

export const answer = (f: Fixture, name: FnName): string => encodeOut(FN[name].out,
  name === 'vrQualityStatus' ? { ...f.status, policyDigest: policyDigest(f.policy) } : f[KEYS[QUALITY_READS.indexOf(name)]!]);

/** Changes a recorded answer (that network had no ceiling) to a policy where at most 200 UCT counts: twenty votes each, and the second
 * validator has ten votes for now although its stake allows twenty. */
export function capped(f: Fixture): Fixture {
  f.policy.bondUnit = 10n * 10n ** 18n;
  f.policy.minBond = 100n * 10n ** 18n;
  f.policy.maxVotingStake = 200n * 10n ** 18n;
  for (const seats of [f.assignment.seats, (f.lastAssessment as unknown as { evaluatedSeats: Fields[] }).evaluatedSeats]) {
    seats.forEach((s, i) => { s.weight = s.rawWeight = i === 1 ? 10n : 20n; });
  }
  return f;
}

/** Four applicants added to a recorded answer (that network had none): two who can be picked, one incomplete, one paused. */
export function withApplicants(f: Fixture): Fixture {
  const offer = (id: bigint, stake: bigint, more: Fields = {}): Fields =>
    ({ ...f.queue.offers[0]!, id, principal: stake * 10n ** 18n, completeAt: { blockNumber: 100n + id, counter: 0n }, ...more });
  f.queue.offers.push(offer(10n, 300n), offer(11n, 500n), offer(12n, 900n, { eligible: false }),
    offer(13n, 600n, { eligible: false, eligibleProgress: 99999n, eligibleTime: 1900000000n }));
  return f;
}
