// Build only from a release whose inventory digest was confirmed independently.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const [dir, expected] = process.argv.slice(2);
if (!dir || !/^[0-9a-f]{64}$/.test(expected ?? '')) {
  throw new Error('Supply the staged release directory and the authenticated SHA-256 of SHA256SUMS.');
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const inventory = readFileSync(resolve(dir, 'SHA256SUMS'));
if (hash(inventory) !== expected) throw new Error('Release inventory digest mismatch');
const entries = inventory.toString('utf8').split('\n');
function checked(name) {
  const bytes = readFileSync(resolve(dir, name));
  if (!entries.includes(`${hash(bytes)}  ${name}`)) throw new Error(`Invalid release file ${name}`);
  return bytes;
}
const network = JSON.parse(checked('manifest.json'));
const bytes = checked('nb2-release.json');
const bridge = JSON.parse(bytes);
const plugin = JSON.parse(readFileSync(new URL('../vendor/native-bridge-plugin.provenance.json', import.meta.url)));
const pin = network.utb.genesis_id;
const chain = network.chain_id;
if (!Number.isSafeInteger(chain) || chain < 1 || !Number.isSafeInteger(network.network_id) || network.network_id < 1 ||
    !/^0x[0-9a-f]{64}$/.test(pin) || !/^0x[0-9a-f]{64}$/.test(network.genesis_hash) ||
    !network.rpc_url?.endsWith(`/rpc/${chain}`) || bridge.package.rpcUrl !== network.rpc_url ||
    bridge.package.chainId !== chain || bridge.package.genesisHash !== network.genesis_hash ||
    bridge.trust.genesisEntryId !== pin || checked('utb-genesis.id').toString().trim() !== pin ||
    bridge.bridge.sources['native-bridge-plugins'] !== plugin.commit ||
    bridge.status !== 'testnet-provisional' || bridge.realValueAuthorized !== false) {
  throw new Error('The network, bridge and wallet pins must agree on one test release.');
}
// A developer override from the shell must not change a public build.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('VITE_')));
execFileSync('npm', ['run', 'build'], {
  stdio: 'inherit',
  env: { ...env, VITE_EVM_CHAIN_ID: String(chain), VITE_NETWORK_ID: String(network.network_id),
    VITE_TRUST_PIN: pin, VITE_NB2_RELEASE_SHA256: hash(bytes) },
});
