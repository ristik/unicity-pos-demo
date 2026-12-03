/**
 * The deployment's published files (a bft-core testnet package, GENERATION/bridge/nb2/public/, served beside the wallet): the release manifest
 * `nb2-release.json`, the trust-base bundle and its genesis-EntryID pin. They replace protocol 7's tester-config.json. The manifest holds the
 * pins the plug-in checks the deployment against (Γ, the vault's runtime code hash, the limits, the deployment block) and the plug-in commit it
 * was released with (`bridge.sources`).
 */
import { sha256 } from '@noble/hashes/sha2.js';
import type { DeploymentPins } from '@unicitylabs/native-bridge-plugin/nb2';

import { hex, unhex } from './hex.js';

export interface Release {
  pins: Record<string, unknown>;
  package?: { generation?: string; chainId?: number; genesisHash?: string; validators?: number };
  bridge?: { sources?: Record<string, string> };
  deployment?: Record<string, unknown>;
  trust?: { bundle?: string; genesisEntryId?: string };
  limits?: Record<string, { value?: unknown }>;
  envelope?: unknown;
  [k: string]: unknown;
}

const u = (v: unknown, what: string): string => {
  if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') throw new Error(`nb2-release.json: pins.${what} is missing`);
  return String(v);
};

function digestMatches(actual: string | undefined, expected: string): boolean {
  return /^[0-9a-f]{64}$/.test(expected) && actual === expected;
}

/** Funding flags can appear at any depth in the release. */
function testValueFlags(value: unknown): boolean {
  return value === null || typeof value !== 'object' || Object.entries(value).every(([key, item]) =>
    key === 'fundingQualified' || key === 'realValueAuthorized' ? item === false : testValueFlags(item));
}

function nativeTestEnvelope(value: unknown): boolean {
  if (value === undefined) return true;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const { qualification, status, binding, bounds } = value as Record<string, unknown>;
  return (qualification === undefined || qualification === 'unqualified') &&
    (status === undefined || status === 'testnet-provisional') && bounds == null &&
    (binding == null || typeof binding === 'object' && !Array.isArray(binding) &&
      (binding as Record<string, unknown>).token == null && (binding as Record<string, unknown>).tokenRuntime == null);
}

function nativeTestAdmissionV2(value: unknown): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const { schema, qualification, binding, bounds, ...extra } = value as Record<string, unknown>;
  if (schema !== 'unicity-nb2-admission-v2' || qualification !== 'unqualified' || bounds !== null ||
      Object.keys(extra).length !== 0 || !binding || typeof binding !== 'object' || Array.isArray(binding)) return false;
  const { token, tokenRuntime } = binding as Record<string, unknown>;
  return token === null && tokenRuntime === null;
}

/** Deployment pins, with test admission available only for the exact build-pinned native test release. */
export function pinsOf(release: Release, manifestSha256?: string, buildSha256 = ''): DeploymentPins {
  if (release.admissionEnvelope !== undefined && !nativeTestAdmissionV2(release.admissionEnvelope)) {
    throw new Error('nb2-release.json: unsupported admission envelope for this test-only wallet');
  }
  if (typeof release.pins !== 'object' || release.pins === null) throw new Error('nb2-release.json has no pins');
  const p = release.pins;
  const build = u(p.build, 'build');
  if (build !== 'test' && build !== 'production') throw new Error(`nb2-release.json: pins.build is ${build}`);
  const spacing = p.sealSpacingBlocks;
  if (spacing !== undefined && (typeof spacing !== 'number' || !Number.isSafeInteger(spacing) || spacing < 0)) {
    throw new Error('nb2-release.json: pins.sealSpacingBlocks must be a nonnegative safe integer');
  }
  const disposableTestnet = digestMatches(manifestSha256, buildSha256) &&
    release.status === 'testnet-provisional' && release.realValueAuthorized === false && testValueFlags(release) &&
    release.admissionMode === undefined && release.erc20 === undefined && p.erc20 === undefined && release.deployment?.erc20 === undefined &&
    nativeTestEnvelope(release.feeEnvelope) && nativeTestEnvelope(release.peakWindowEnvelope);
  return {
    gamma: unhex(u(p.gamma, 'gamma')), build, vaultRuntimeCodeHash: unhex(u(p.vaultRuntimeCodeHash, 'vaultRuntimeCodeHash')),
    maxEncodedTxBytes: BigInt(u(p.maxEncodedTxBytes, 'maxEncodedTxBytes')), userGasLimit: BigInt(u(p.userGasLimit, 'userGasLimit')),
    gasReserve: BigInt(u(p.gasReserve, 'gasReserve')), returnReserveSegments: BigInt(u(p.returnReserveSegments, 'returnReserveSegments')),
    deploymentBlock: BigInt(u(p.deploymentBlock, 'deploymentBlock')), stateReadOnly: p.stateReadOnly === true,
    ...(typeof p.nativeGasSchedule === 'string' ? { nativeGasSchedule: p.nativeGasSchedule } : {}),
    ...(spacing === undefined ? {} : { sealSpacingBlocks: spacing }),
    ...(disposableTestnet ? { disposableTestnet: true } : {}),
  };
}

export interface Published {
  release: Release;
  pins: DeploymentPins;
  /** the trust-base bundle, and the genesis EntryID the operator publishes beside it (informational: the pin the wallet uses is its own) */
  bundle: Uint8Array;
  publishedPin: string;
  /** the plug-in commit the manifest was released with */
  pluginCommit: string | null;
  url: string;
  sha256?: string;
}

const get = async (url: string): Promise<Response> => {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status} (is a native bridge v2 deployment published on this network?)`);
  return res;
};

/** Fetch the manifest, its trust bundle and its published pin. Files named by the manifest are relative to its URL. */
export async function fetchRelease(url: string, buildSha256?: string): Promise<Published> {
  const base = new URL(url, globalThis.location?.href ?? 'http://localhost/');
  const raw = new Uint8Array(await (await get(base.href)).arrayBuffer());
  const release = JSON.parse(new TextDecoder().decode(raw)) as Release;
  const digest = hex(sha256(raw));
  const pins = pinsOf(release, digest, buildSha256);
  const bundleUrl = new URL(release.trust?.bundle ?? 'trust-base.bundle.cbor', base).href;
  const bundle = new Uint8Array(await (await get(bundleUrl)).arrayBuffer());
  const pinFile = await fetch(new URL('trust-base.genesis.entryid', base).href, { cache: 'no-cache' }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
  const publishedPin = (pinFile.trim() || release.trust?.genesisEntryId || '').replace(/^0x/, '').toLowerCase();
  return { release, pins, bundle, publishedPin, sha256: digest, pluginCommit: release.bridge?.sources?.['native-bridge-plugins'] ?? null, url: base.href };
}

export const pinHex = (b: Uint8Array): string => hex(b);

/** The deployment's plug-in revision against the one this build bundles: both must be known. An explicitly pinned compatible release may keep stable deployment bytes. */
export function checkRevision(manifest: string | null, build: string | null, compatible: string | null = null): void {
  if (!manifest || !build) throw new Error(`the plug-in revision cannot be compared (manifest: ${manifest ?? 'none'}, this build: ${build ?? 'none'}): the bridge stays closed`);
  if (manifest !== build && manifest !== compatible) throw new Error(`the manifest was released with native-bridge-plugins ${manifest}, this build bundles ${build}: the bridge stays closed (rebuild the wallet against the manifest's revision)`);
}

/** Pin the manifest before using its deployment and calibration. */
export function checkReleaseDigest(published: Published, digest: string): void {
  if (!digestMatches(published.sha256, digest)) {
    throw new Error('The NB2 release manifest does not match VITE_NB2_RELEASE_SHA256');
  }
}
