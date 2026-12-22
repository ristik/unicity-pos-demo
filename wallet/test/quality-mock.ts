/** Test support: an ABI encoder (the page only decodes) and the registry's measured-service answers from the fixture. */
import { readFileSync } from 'node:fs';

import { parseSignature, parseTuple, selectorOf, type AbiType } from '../src/pos/abi.js';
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

export interface Fixture {
  block: string;
  policy: { [k: string]: V };
  status: { [k: string]: V };
  assignment: { [k: string]: V } & { seats: ({ [k: string]: V })[] };
  queue: { [k: string]: V } & { offers: ({ [k: string]: V })[] };
  lastAssessment: { [k: string]: V } & { assessment: { [k: string]: V }; evidence: { [k: string]: V } };
}
export const fixture = (): Fixture => JSON.parse(readFileSync(new URL('./fixtures/regen13-quality.json', import.meta.url), 'utf8')) as Fixture;

export const QUALITY_READS: FnName[] = ['vrQualityStatus', 'vrQualityPolicy', 'vrQualityAssignment', 'vrQualityQueue', 'vrLastAssessment'];
export const selectorFor = (name: FnName): string => selectorOf(parseSignature(FN[name].sig).canonical);

export function answer(f: Fixture, name: FnName): string {
  const values: Partial<Record<FnName, V>> = {
    vrQualityStatus: f.status, vrQualityPolicy: f.policy, vrQualityAssignment: f.assignment, vrQualityQueue: f.queue, vrLastAssessment: f.lastAssessment,
  };
  return encodeOut(FN[name].out, values[name]!);
}

/** The fixture after the chosen change took effect: #4 is gone, #12 sits in its place, the last election now judged an older set. */
export function afterHandover(): Fixture {
  const f = fixture();
  const digest = `0x${'ab'.repeat(32)}`;
  f.status.acknowledgedDigest = digest;
  f.status.openOutput = `0x${'0'.repeat(64)}`;
  f.assignment.assignmentDigest = digest;
  f.assignment.assignmentId = `0x${'cd'.repeat(32)}`;
  f.assignment.shardEpoch = '35';
  const joined = f.queue.offers.find((o) => o.id === '12')!;
  f.assignment.seats = f.assignment.seats.map((s) => (s.id === '4' ? { ...s, id: '12', principal: joined.principal, payee: `0x${'0'.repeat(36)}100c` } : s))
    .sort((a, b) => Number(a.id) - Number(b.id));
  Object.assign(f.queue.offers.find((o) => o.id === '4')!, { eligible: false, removals: '1', eligibleProgress: '5400', eligibleTime: '1800002400' });
  return f;
}
