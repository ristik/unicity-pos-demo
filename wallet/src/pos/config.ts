/**
 * Where the PoS contracts are. The same-origin release manifest supplies the genesis addresses. The VR module also discovers the active custody and election. The reader,
 * the evidence module and the policy source are read from the election itself. Overrides: build-time VITE_POS_* or the page's query string
 * (`?custody=0x…&election=0x…&rewardPool=0x…`). The trust pin is the wallet's (src/config.ts): there is no `?pin=`.
 */
import { isAddress } from '../evm.js';
import type { Addresses, Chain } from './chain.js';

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
const query = (): URLSearchParams => {
  try {
    return new URLSearchParams(globalThis.location?.search ?? '');
  } catch {
    return new URLSearchParams();
  }
};

const pick = (name: string, envName: string, fallback: string): string => {
  const v = query().get(name) ?? env[envName] ?? fallback;
  if (v !== '' && !isAddress(v)) throw new Error(`${name}: not an address: ${v}`);
  return v;
};

export function posAddresses(): Addresses {
  return {
    registry: pick('registry', 'VITE_POS_REGISTRY', '0xff00000000000000000000000000000000000002'),
    custody: pick('custody', 'VITE_POS_CUSTODY', ''),
    election: pick('election', 'VITE_POS_ELECTION', ''),
    rewardPool: pick('rewardPool', 'VITE_POS_REWARD_POOL', ''),
    // the validator registry, a fixed system address; the module and the governor are read from it
    vr: pick('vr', 'VITE_POS_VR', '0xff00000000000000000000000000000000000003'),
    poa: '',
    multisig: '',
    // discovered from the election
    reader: '',
    evidence: '',
    governance: '',
  };
}

type PublishedAddresses = Pick<Addresses, 'custody' | 'election' | 'rewardPool'>;

async function publicJson<T>(path: string, request: typeof fetch): Promise<T | undefined> {
  const r = await request(path, { cache: 'no-cache', signal: AbortSignal.timeout(10_000) });
  if (r.status === 404) return;
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return await r.json() as T;
}

function publishedAddress(address: unknown, role: string): string {
  if (address === undefined || address === null || address === '') return '';
  if (typeof address !== 'string' || !isAddress(address)) throw new Error(`Invalid ${role} address in the published deployment`);
  return /^0x0{40}$/i.test(address) ? '' : address;
}

/** The optional demo record supplies RewardPool on releases whose immutable manifest predates the field. */
export async function readPublishedPos(chain: Pick<Chain, 'raw'>, request = fetch): Promise<PublishedAddresses | undefined> {
  const manifest = await publicJson<{ genesis_hash?: string; pos?: Partial<PublishedAddresses> }>('/release/manifest.json', request);
  if (!manifest?.pos) return;
  const genesis = await chain.raw<{ hash: string } | null>('eth_getBlockByNumber', ['0x0', false]);
  if (!genesis || genesis.hash.toLowerCase() !== manifest.genesis_hash?.toLowerCase()) {
    throw new Error('The published PoS deployment belongs to a different execution genesis');
  }
  const { pos } = manifest;
  let rewardPool = publishedAddress(pos.rewardPool, 'reward pool');
  if (!rewardPool) {
    const record = await publicJson<{ genesis_hash?: string; rewardPool?: string }>('/demo/pos-deployment.json', request);
    if (record?.rewardPool) {
      if (record.genesis_hash?.toLowerCase() !== genesis.hash.toLowerCase()) {
        throw new Error('The published reward pool belongs to a different execution genesis');
      }
      rewardPool = publishedAddress(record.rewardPool, 'reward pool');
    }
  }
  return { custody: publishedAddress(pos.custody, 'custody'), election: publishedAddress(pos.election, 'election'), rewardPool };
}

/** Poll cadence: the cheap clock every POLL_MS, everything else when it changed or every SLOW_MS (public gateway: ~5 req/s per IP). */
export const POLL_MS = Number(query().get('poll') ?? env.VITE_POS_POLL_MS ?? 8000);
export const SLOW_MS = 30_000;
export const TRUST_MS = 20_000;
export const PARAMS_MS = 300_000;
export const SPACING_MS = 250;
