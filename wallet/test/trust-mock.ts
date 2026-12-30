/** A signed trust-base history for the browser test: several epochs with long node ids, each signed by the committee before it, and the
 * answer of GET /api/v1/trustbases for it. Test keys only. */
import { sha256 } from '@noble/hashes/sha2.js';
import { NetworkId } from '@unicitylabs/state-transition-sdk/lib/api/NetworkId.js';
import { TrustBaseStatus } from '@unicitylabs/state-transition-sdk/lib/api/bft/trustbase/TrustBaseRange.js';
import { encodeTrustBaseResponse } from '@unicitylabs/state-transition-sdk/lib/api/bft/trustbase/TrustBaseResponseWire.js';
import { RootTrustBaseV2 } from '@unicitylabs/state-transition-sdk/lib/api/bft/trustbase/RootTrustBaseV2.js';
import { DataHasher } from '@unicitylabs/state-transition-sdk/lib/crypto/hash/DataHasher.js';
import { HashAlgorithm } from '@unicitylabs/state-transition-sdk/lib/crypto/hash/HashAlgorithm.js';
import { SigningService } from '@unicitylabs/state-transition-sdk/lib/crypto/secp256k1/SigningService.js';
import { CborMap } from '@unicitylabs/state-transition-sdk/lib/serialization/cbor/CborMap.js';
import { CborMapEntry } from '@unicitylabs/state-transition-sdk/lib/serialization/cbor/CborMapEntry.js';
import { CborSerializer as C } from '@unicitylabs/state-transition-sdk/lib/serialization/cbor/CborSerializer.js';

import { hex } from '../src/hex.js';

export const NETWORK = 3;
/** members per epoch; the step from four to five also shows the joining validator's box */
const SIZES = [4, 5, 9, 9, 9];

const ascii = (s: string): Uint8Array => new TextEncoder().encode(s);
const member = (i: number) => ({ id: `16Uiu2HAm${hex(sha256(ascii(`node ${i}`))).slice(0, 44)}`, key: new SigningService(sha256(ascii(`key ${i}`))) });

export async function trustHistory() {
  const uint = C.encodeUnsignedInteger;
  const entries: RootTrustBaseV2[] = [];
  let previousId: Uint8Array = new Uint8Array(32);
  for (const [k, n] of SIZES.entries()) {
    const members = Array.from({ length: n }, (_, i) => member(i)).sort((a, b) => (a.id < b.id ? -1 : 1));
    const fields = [
      uint(2n), uint(BigInt(NETWORK)), uint(BigInt(k + 1)), uint(BigInt(1 + k * 123456)),
      C.encodeArray(...members.map((m) => C.encodeArray(C.encodeTextString(m.id), C.encodeByteString(m.key.publicKey), uint(1n)))),
      uint(BigInt(Math.floor((2 * n) / 3) + 1)), C.encodeNull(), C.encodeNull(), C.encodeByteString(previousId),
    ];
    const entry = (signatures: Uint8Array) => C.encodeTag(39000n, C.encodeArray(...fields, signatures));
    let signatures = C.encodeNull();
    if (k > 0) {
      const hash = await new DataHasher(HashAlgorithm.SHA256).update(entry(C.encodeNull())).digest();
      const signers = Array.from({ length: SIZES[k - 1]! }, (_, i) => member(i));
      signatures = C.encodeMap(new CborMap(await Promise.all(signers.map(async (m) =>
        new CborMapEntry(C.encodeTextString(m.id), C.encodeByteString((await m.key.sign(hash)).encode()))))));
    }
    const decoded = RootTrustBaseV2.decode(entry(signatures));
    previousId = await decoded.entryId();
    entries.push(decoded);
  }
  const pin = await entries[0]!.entryId();
  const response = (from: bigint): Uint8Array => {
    const some = entries.filter((e) => e.epoch >= from);
    return encodeTrustBaseResponse({ network: NetworkId.fromId(NETWORK).id, fromEpoch: from,
      status: BigInt(some.length ? TrustBaseStatus.OK : TrustBaseStatus.NOT_YET_AVAILABLE),
      effectiveEnd: entries.at(-1)!.epoch, endEntryId: previousId, entries: some.map((e) => e.encode()), nextEpoch: null });
  };
  return { pin: hex(pin), epochs: entries.length, response };
}
