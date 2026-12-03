import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { fetchRelease, pinsOf, type Release } from '../src/release.js';

const profile = { semanticProfileHash: '0x' + '33'.repeat(32), b1ProfileSha256: '44'.repeat(32) };
const binding = { token: null, tokenRuntime: null };
const manifest = {
  status: 'testnet-provisional', realValueAuthorized: false, profile,
  deployment: { fundingQualified: false },
  feeEnvelope: { schema: 'unicity-nb2-fee-v1', qualification: 'unqualified', bounds: null, binding },
  peakWindowEnvelope: { schema: 'unicity-nb2-peak-v1', qualification: 'unqualified', bounds: null, binding },
  pins: {
    gamma: '11'.repeat(32), build: 'production', vaultRuntimeCodeHash: '22'.repeat(32),
    maxEncodedTxBytes: 524_288, userGasLimit: '24000000', gasReserve: '100000',
    returnReserveSegments: 64, deploymentBlock: 1, sealSpacingBlocks: 11,
  },
} satisfies Release;
const sha = (raw: string) => createHash('sha256').update(raw).digest('hex');
const admissionEnvelope = { schema: 'unicity-nb2-admission-v2', qualification: 'unqualified', bounds: null, binding };

test('only the exact build-pinned release bytes enable native test admission', async (t) => {
  const raw = JSON.stringify(manifest, null, 2) + '\n';
  t.mock.method(globalThis, 'fetch', async (url: string | URL) => new Response(new URL(url).pathname.endsWith('nb2-release.json') ? raw : ''));
  const url = 'https://fixture.invalid/release/nb2-release.json';
  const published = await fetchRelease(url, sha(raw));
  assert.equal(published.pins.disposableTestnet, true);
  assert.equal(published.pins.sealSpacingBlocks, 11);
  assert.deepEqual(published.release.profile, profile);
  assert.equal((await fetchRelease(url, sha(raw.trim()))).pins.disposableTestnet, undefined);
  assert.equal((await fetchRelease(url)).pins.disposableTestnet, undefined);
});

test('a pinned native unqualified v2 envelope enables test admission', () => {
  const { feeEnvelope, peakWindowEnvelope, ...legacyRelease } = manifest;
  const release = { ...legacyRelease, admissionEnvelope };
  const digest = sha(JSON.stringify(release));
  assert.equal(pinsOf(release, digest, digest).disposableTestnet, true);
  assert.equal(pinsOf(release, digest).disposableTestnet, undefined);
});

for (const [condition, envelope] of Object.entries({
  'qualified v2': { ...admissionEnvelope, qualification: 'qualified', bounds: { assetClass: 'native-eoa' } },
  'unknown schema': { ...admissionEnvelope, schema: 'unicity-nb2-admission-v3' },
  'unknown field': { ...admissionEnvelope, status: 'testnet-provisional' },
  'unqualified v2 with bounds': { ...admissionEnvelope, bounds: {} },
  'ERC20 binding': { ...admissionEnvelope, binding: { ...binding, token: '0x' + '55'.repeat(20) } },
  'incomplete binding': { ...admissionEnvelope, binding: { token: null } },
  'empty object': {},
  'null envelope': null,
})) {
  test(`the parser refuses a pinned release with ${condition}`, () => {
    const release = { ...manifest, admissionEnvelope: envelope };
    const digest = sha(JSON.stringify(release));
    assert.throws(() => pinsOf(release, digest, digest), /unsupported admission envelope/);
  });
}

const refusals: [string, Partial<Release>][] = [
  ['nonprovisional status', { status: 'production' }],
  ['missing status', { status: undefined }],
  ['real-value authorization', { realValueAuthorized: true }],
  ['missing real-value authorization', { realValueAuthorized: undefined }],
  ['nonboolean real-value authorization', { realValueAuthorized: 'false' }],
  ['funding qualification', { fundingQualified: true }],
  ['nested funding qualification', { deployment: { entries: [{ fundingQualified: true }] } }],
  ['nonboolean funding qualification', { deployment: { fundingQualified: 'false' } }],
  ['ERC20 release', { erc20: { fundingQualified: false } }],
  ['ERC20 pins', { pins: { ...manifest.pins, erc20: { fundingQualified: false } } }],
  ['ERC20 deployment', { deployment: { erc20: { fundingQualified: false } } }],
  ['ERC20 fee binding', { feeEnvelope: { ...manifest.feeEnvelope, binding: { token: '0x' + '55'.repeat(20) } } }],
  ['ERC20 peak binding', { peakWindowEnvelope: { ...manifest.peakWindowEnvelope, binding: { tokenRuntime: '0x' + '55'.repeat(32) } } }],
  ['qualified fee envelope', { feeEnvelope: { ...manifest.feeEnvelope, qualification: 'qualified' } }],
  ['qualified peak envelope', { peakWindowEnvelope: { ...manifest.peakWindowEnvelope, qualification: 'qualified' } }],
  ['explicit admission mode', { admissionMode: 'future-mode' }],
];

for (const [condition, fields] of refusals) {
  test(`test admission refuses ${condition} even when the build pins the release`, () => {
    const release = JSON.parse(JSON.stringify({ ...manifest, ...fields })) as Release;
    const digest = sha(JSON.stringify(release));
    assert.equal(pinsOf(release, digest, digest).disposableTestnet, undefined);
  });
}

test('a seal spacing pin distinguishes an older release from explicit zero and refuses invalid values', () => {
  assert.equal(pinsOf({ pins: { ...manifest.pins, sealSpacingBlocks: undefined } }).sealSpacingBlocks, undefined);
  assert.equal(pinsOf({ pins: { ...manifest.pins, sealSpacingBlocks: 0 } }).sealSpacingBlocks, 0);
  for (const sealSpacingBlocks of [-1, 1.5, 2 ** 53, '11', null]) {
    assert.throws(() => pinsOf({ pins: { ...manifest.pins, sealSpacingBlocks } }), /pins\.sealSpacingBlocks/);
  }
});
