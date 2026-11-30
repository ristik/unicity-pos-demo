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
type PublishedPos = PublishedAddresses & { readLegacyRewardPool?: () => Promise<string> };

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

async function readLegacyRewardPool(genesisHash: string, request: typeof fetch): Promise<string> {
  const record = await publicJson<unknown>('/demo/pos-deployment.json', request);
  if (record === undefined) return '';
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('Invalid published RewardPool record');
  const { genesis_hash, rewardPool } = record as { genesis_hash?: unknown; rewardPool?: unknown };
  if (genesis_hash === undefined && rewardPool === undefined) return '';
  if (typeof genesis_hash !== 'string' || genesis_hash.toLowerCase() !== genesisHash) {
    throw new Error('The published reward pool belongs to a different execution genesis');
  }
  return publishedAddress(rewardPool, 'reward pool');
}

/** Return the validated manifest addresses before reading the optional demo record on older releases. */
export async function readPublishedPos(chain: Pick<Chain, 'raw'>, {
  request = fetch, rewardPoolOverride = '',
}: { request?: typeof fetch; rewardPoolOverride?: string } = {}): Promise<PublishedPos | undefined> {
  const manifest = await publicJson<{ genesis_hash?: string; pos?: Partial<PublishedAddresses> }>('/release/manifest.json', request);
  if (!manifest?.pos) return;
  const genesis = await chain.raw<{ hash: string } | null>('eth_getBlockByNumber', ['0x0', false]);
  if (!genesis || genesis.hash.toLowerCase() !== manifest.genesis_hash?.toLowerCase()) {
    throw new Error('The published PoS deployment belongs to a different execution genesis');
  }
  const { pos } = manifest;
  const rewardPool = rewardPoolOverride || publishedAddress(pos.rewardPool, 'reward pool');
  return {
    custody: publishedAddress(pos.custody, 'custody'),
    election: publishedAddress(pos.election, 'election'),
    rewardPool,
    ...(!rewardPool && { readLegacyRewardPool: () => readLegacyRewardPool(genesis.hash.toLowerCase(), request) }),
  };
}

/** Poll cadence: the cheap clock every POLL_MS, everything else when it changed or every SLOW_MS (public gateway: ~5 req/s per IP). */
export const POLL_MS = Number(query().get('poll') ?? env.VITE_POS_POLL_MS ?? 8000);
export const SLOW_MS = 30_000;
export const TRUST_MS = 20_000;
export const PARAMS_MS = 300_000;
export const SPACING_MS = 250;
