/** Emit one browser fixture companion for the pinned Ureth decoder in imported-tip-vector.rs. */
import assert from 'node:assert/strict';
import { IMPORTED_TIP_PROFILE_HASH } from '@unicitylabs/native-bridge-plugin/nb2';
import { unhex } from '../src/hex.js';
import { recoveryFixture } from './recovery-world.js';

const { rpc } = await recoveryFixture(true, unhex(IMPORTED_TIP_PROFILE_HASH));
const child = await rpc.call('eth_getBlockByNumber', ['0x1', false]) as { hash: string };
const reply = await rpc.call('unicity_getSealCompanionV1', [child.hash]) as { status: string; companion: { rootInput: string } };
assert.equal(reply.status, 'found');
process.stdout.write(unhex(reply.companion.rootInput));
