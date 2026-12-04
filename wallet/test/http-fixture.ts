/** Run the wallet's simulated chain as an HTTP gateway for the Chromium demo. */
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { InclusionProof } from '@unicitylabs/state-transition-sdk/lib/api/InclusionProof.js';
import { InclusionProofResponse } from '@unicitylabs/state-transition-sdk/lib/api/InclusionProofResponse.js';
import { TrustBaseStatus } from '@unicitylabs/state-transition-sdk/lib/api/bft/trustbase/TrustBaseRange.js';
import { encodeTrustBaseResponse } from '@unicitylabs/state-transition-sdk/lib/api/bft/trustbase/TrustBaseResponseWire.js';
import { CborDeserializer as C } from '@unicitylabs/state-transition-sdk/lib/serialization/cbor/CborDeserializer.js';
import { IMPORTED_TIP_PROFILE_HASH } from '@unicitylabs/native-bridge-plugin/nb2';
import { hex, unhex } from '../src/hex.js';
import { caps, recoveryFixture } from './recovery-world.js';

const directory = process.argv[2];
if (!directory) throw new Error('pass a directory for the simulated release');
mkdirSync(directory, { recursive: true });
const { rpc, chain, cfg, root, aggregator, pins, release } = await recoveryFixture(true, unhex(IMPORTED_TIP_PROFILE_HASH));
const genesisEntryId = hex(root.pin);
const provenance = JSON.parse(readFileSync(new URL('../../vendor/native-bridge-plugin.provenance.json', import.meta.url), 'utf8'));
const encode = (_key: string, value: unknown) => typeof value === 'bigint' ? String(value) : value instanceof Uint8Array ? hex(value) : value;
const manifest = JSON.stringify({
  ...release, pins, status: 'testnet-provisional', realValueAuthorized: false,
  package: { generation: 'browser fixture', validators: root.signers.length, chainId: Number(cfg.chainId),
    genesisHash: `0x${hex(cfg.executionGenesis)}`, rpcUrl: `http://127.0.0.1/rpc/${cfg.chainId}` },
  bridge: { sources: { 'native-bridge-plugins': provenance.commit } },
  trust: { origin: { usableEpoch: '1', rootRound: '1000000' }, genesisEntryId },
}, encode);
writeFileSync(join(directory, 'nb2-release.json'), manifest);
writeFileSync(join(directory, 'payer.json'), JSON.stringify(caps, encode));
writeFileSync(join(directory, 'trust-base.bundle.cbor'), root.bundle);
writeFileSync(join(directory, 'trust-base.genesis.entryid'), genesisEntryId);
const digest = createHash('sha256').update(manifest).digest('hex');
writeFileSync(join(directory, 'pins.env'), `export VITE_TRUST_PIN=${genesisEntryId}\nexport VITE_NB2_RELEASE_SHA256=${digest}\nexport VITE_NB2_ORIGIN_CHANNEL=\n`);

const funded = new Set<string>();
createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/api/v1/trustbases') {
    const from = url.searchParams.get('from') ?? '1';
    if (!/^[1-9]\d{0,18}$/.test(from)) {
      res.writeHead(400).end();
      return;
    }
    const fromEpoch = BigInt(from);
    const genesis = root.trust.history.entries[0];
    const entries = fromEpoch === genesis.epoch ? [genesis.encode()] : [];
    // The full fixture history is one epoch. An empty newer range is a successful freshness observation.
    const range = encodeTrustBaseResponse({ network: genesis.networkId.id, fromEpoch,
      status: BigInt(entries.length ? TrustBaseStatus.OK : TrustBaseStatus.NOT_YET_AVAILABLE),
      effectiveEnd: genesis.epoch, endEntryId: root.pin, entries, nextEpoch: null });
    res.writeHead(200, { 'content-type': 'application/cbor' }).end(range);
    return;
  }
  let id: unknown;
  try {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part);
    const request = JSON.parse(Buffer.concat(parts).toString());
    id = request.id;
    const { method, params } = request;
    let result: unknown;
    if (method === 'certification_request') {
      const encoded = Array.isArray(params) ? params[0] : params;
      const [, , certification] = C.decodeArray(C.decodeTag(unhex(encoded)).data, 4);
      await aggregator.certify(certification);
      result = { status: 'SUCCESS' };
    } else if (method === 'get_inclusion_proof.v2') {
      const key = (Array.isArray(params) ? params[0] : params).stateId.replace(/^0x/, '');
      const proof = aggregator.certified.get(key);
      result = proof ? hex(InclusionProofResponse.certified(1n, InclusionProof.fromCBOR(proof)).toCBOR()) : '';
    } else {
      if (method === 'eth_getBalance' && !funded.has(params[0])) {
        funded.add(params[0]);
        chain.fund(unhex(params[0]), 10n ** 18n);
      }
      result = await rpc.call(method, params);
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  } catch (err) {
    const e = err as { code?: number; message: string; data?: unknown };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      jsonrpc: '2.0', id, error: { code: e.code ?? -32603, message: e.message, data: e.data },
    }));
  }
}).listen(Number(process.env.FIXTURE_PORT ?? 18551), '127.0.0.1');
