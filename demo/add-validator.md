# Add a fifth validator on regen12

**On screen** — Put the [PoS visualizer](https://pos.staging.unicity.network/demo/pos.html) beside a terminal. Start in **Committee now**. With four equal-weight seats, three signatures make a Consensus quorum. Ask the audience to watch for two changes. When does the new validator get a seat? When can we see its first signature?

**Before the talk** — Complete steps 1–3. Start the join timer only after catch-up. Allow an election cycle for the live segment. Use the [rehearsal timeline](#rehearsal-timeline) for the withdrawal during the talk, then finish the actual exit and claim with both containers running.

## 1. Verify and load the public image

Use a Linux amd64 Docker host with a routed IPv4 address, Bash, Python 3.11 or later, curl, jq, GNU coreutils and `ss`. Use a fresh directory and keep the same shell for this run. Use disposable test identities and test UCT only.

Compare the following pins with the authenticated release notice. The [validator announcement](https://pos.staging.unicity.network/release/validator-container/announcement.json) and the [network manifest](https://pos.staging.unicity.network/release/manifest.json) identify the same chain. The validator bundle has its own inventory. Stop if any check fails.

```bash
set -euo pipefail
RELEASE=https://pos.staging.unicity.network/release
BUNDLE=$RELEASE/validator-container
RPC=https://pos.staging.unicity.network/rpc/1451541132
CHAIN_ID=1451541132
GENESIS=0x750fe4c6e92e067101d428d1a753b9bf027e76dd78c556d7b3052f85e49bba4b
PIN=0xeccee8b870b02a78a8fb24f4e71e51a74b95cb6e55e51a39e086577485fd6d69
RELEASE_DIGEST=6483afa08c25a4086cb1252a51712e9636b94a4679cd23834c78abac189e8a15
BUNDLE_DIGEST=6904a4206799f0817584e4e8a761c517b9ea40dd01fb8566387336b6255d2678
TOOLING_REVISION=f5d99402854afc436ef753f18a4acfa6b226c449
EXPECTED_IMAGE=sha256:dbd0212f280327e3750ad4ab627ea04322147be3f28b6d515634e4b2dfdd0f27

curl -fsS --connect-timeout 8 --max-time 30 "$RELEASE/manifest.json" -o network.json
jq -e --argjson chain "$CHAIN_ID" --arg genesis "$GENESIS" --arg pin "$PIN" --arg rpc "$RPC" '
  .generation == "tn-public-regen12" and .chain_id == $chain and .genesis_hash == $genesis and
  .utb.genesis_id == $pin and .rpc_url == $rpc' network.json

curl -fsS --connect-timeout 8 --max-time 30 "$BUNDLE/announcement.json" -o announcement.json
jq -e --arg sha "$BUNDLE_DIGEST" --arg image "$EXPECTED_IMAGE" --arg rev "$TOOLING_REVISION" '
  .bundleSha256 == $sha and .imageId == $image and .handoffUbftRevision == $rev' announcement.json
curl -fsS --connect-timeout 8 --max-time 30 "$BUNDLE/SHA256SUMS" -o SHA256SUMS
printf '%s  SHA256SUMS\n' "$BUNDLE_DIGEST" | sha256sum -c -
for name in manifest.json load.py validator-image.tar.gz handoff-ubft root-peers.txt shard-peers.txt; do
  curl -fsS --connect-timeout 8 --max-time 900 "$BUNDLE/$name" -o "$name"
done
sha256sum -c SHA256SUMS
jq -e --argjson chain "$CHAIN_ID" --arg genesis "$GENESIS" --arg pin "$PIN" \
  --arg release "$RELEASE_DIGEST" --arg image "$EXPECTED_IMAGE" --arg rev "$TOOLING_REVISION" '
  .chainId == $chain and .genesisHash == $genesis and .utbGenesisId == $pin and
  .sourceReleaseSha256 == $release and .imageId == $image and .handoffUbftRevision == $rev' manifest.json
IMAGE=$(python3 load.py "$PWD" "$BUNDLE_DIGEST")
test "$IMAGE" = "$EXPECTED_IMAGE"
```

## 2. Restore the checkpoint and start the validator

Check that the validator’s ports are free on the host. The public peer ports are TCP 27652 and 29252. Open or forward those two ports. Keep the other listeners on loopback and check ports 18485, 18552, 18553, 26852, 29352, 29452, 29453 and 31452 for conflicts. Use a fresh volume and unique container names.

```bash
ss -H -lntu
```

Use the **catalog directory** for `--seed-url`. The client appends `index.json`. Record the payee printed by `init` and the names of the volume and both containers.

```bash
VOL=unicity-validator-demo-$(date -u +%Y%m%dT%H%M%SZ)
AUTH=$VOL-authority
NODE=$VOL-node
printf 'Volume %s, authority %s, node %s\n' "$VOL" "$AUTH" "$NODE"
read -rp 'Your routed IPv4 address: ' PUBLIC_IP
docker volume create "$VOL"
timeout 10m docker run --rm --network host -v "$VOL:/data" "$IMAGE" \
  init --seed-url "$RELEASE/checkpoints" --utb-genesis-id "$PIN" \
  --announce-addresses "/ip4/$PUBLIC_IP"
docker run -d --name "$AUTH" --restart=no --network host -v "$VOL:/data" "$IMAGE" authority
docker run -d --name "$NODE" --restart=no --network host -v "$VOL:/data" "$IMAGE" run
```

Start the signing authority once. Keep it running if the node needs a restart. Never start a second signer for this identity. If the authority is lost, preserve its volume and follow the [validator handbook](https://github.com/ristik/bft-core/blob/integration/enshrined-evm/docs/operations/validator-handbook.md#authority-loss).

## 3. Fund the payee and wait for readiness

Send **200 test UCT** to the payee from `init`. Use the [faucet](https://pos.staging.unicity.network/faucet/) and complete hCaptcha, or transfer from a funded account on the same chain. This covers the **100 test UCT bond** and fees.

```bash
timeout 45m bash -c '
  until curl -fsS --max-time 4 http://localhost:29452/ 2>/dev/null |
    jq -e ".ready == true and (.followOnly // false) == false" >/dev/null
  do
    sleep 10
  done'
timeout 30s docker exec "$NODE" ubft-validator status
```

Check that the node is healthy and in sync. A fresh candidate has no registered identity yet. The checkpoint restores certified state. The node must still catch up, verify the trust history and pair with its signing authority. Catch-up took **14m35s** in the join rehearsal and **17m20s** in a separate startup test with a longer backlog. If the wait times out, inspect `docker logs --tail 50 "$NODE"` and check readiness again before joining.

## 4. Start the live join

**Say** — “The four validators are still serving. I’ll submit a fifth candidate and start the clock. Watch the difference between registering a validator and earning a seat.”

```bash
date -u +%FT%TZ
timeout 45m docker exec "$NODE" ubft-validator join --yes
```

Leave the command running. Switch to the [visualizer](https://pos.staging.unicity.network/demo/pos.html) and follow the same StakingID through the panels. The rehearsal used identity 5. A new application can receive a different ID.

1. **Identities** — Point to the new row, delegation and 100 test UCT bond. Explain that the operator registered the binding with standing consent from the service keys. The election reuses that consent. The validator still has to be ready for the handoff.
2. **Election** — Show the remaining rounds and seconds. Regen12 requires both 1,334 units of certified progress and 20 minutes of certified time. When the result opens, point out the proposed members and reserved stake. If the handoff has already completed, show **Last attempt** and the registry records.
3. **Committee now** — Find the new seat in the ordered committee. With five unit-weight seats the Consensus quorum rises from **3 of 4 to 4 of 5**. Both committees tolerate one Byzantine fault.
4. **Trust base (UTB) history** — Compare the two epochs. The outgoing committee signed the successor entry after handoff finality. The node verifies that history before serving in the new committee.

If the command is interrupted, check the node’s state first. Keep the same volume and authority. If the join is incomplete and the original command has stopped, repeat `join --yes` on that node.

## 5. Show that the new validator signed

Run these checks when the join returns. The join journal should show `activated`. In the status output, match `id`, `seat` and `rootEpoch` to the visualizer and check `member: true`.

```bash
docker exec "$NODE" cat join.json | jq '{phase, id, rootEpoch}'
STATUS=$(timeout 30s docker exec "$NODE" ubft-validator status)
jq '{id, member, seat, committee, rootEpoch, lastSignedUC,
    signedEvmBlock: (.rootNodeId != null and .lastSignedUC.signer == .rootNodeId)}' <<<"$STATUS"
ROOT_ID=$(jq -er '.rootNodeId' <<<"$STATUS")
curl -fsS --max-time 8 -H 'Content-Type: application/json' --data '{}' \
  http://localhost:26852/api/v1/q3/signers |
  jq --arg id "$ROOT_ID" '{epoch, round, signedTotal, threshold, quorum,
    signedByCandidate: any(.signers[]; .nodeId == $id)}'
```

**Say** — “The committee list shows who can sign. Here is a committed root quorum certificate that includes our validator. Here is the EVM block it helped certify.”

Look for `quorum: true` and `signedByCandidate: true` in the active epoch. The `signedEvmBlock` check compares the signer of the verified Unicity Certificate (`lastSignedUC`) with this node’s root ID. A quorum can form without this particular validator. If either signature is missing, sample again as new blocks arrive. In the rehearsal, the first seat observation already contained both signatures.

## 6. Request retirement and watch the next handoff

For a short talk, show the recorded timings below and leave the terminal running. When ready to retire, request exit once.

```bash
timeout 35m docker exec "$NODE" ubft-validator exit --yes
timeout 30s docker exec "$NODE" ubft-validator status
```

**Show** — In **Identities**, the retirement request appears while the validator still serves. At the removal handoff, **Committee now** returns to four seats and quorum three. Confirm the new assignment and the retirement record. Keep the node and authority running.

```bash
timeout 3m docker exec "$NODE" ubft-validator exit --check-stop
```

This checks that the successor has taken over the validator’s duties. A successful check alone says nothing about withdrawal. If the successor is still pending, wait and check again.

## 7. Claim the bond and stop safely

After exclusion and import of the retirement record, start the claim. The first call can anchor the closed terms in custody and then report a pending maturity gate.

```bash
if ! timeout 35m docker exec "$NODE" ubft-validator exit --claim --yes; then
  printf '%s\n' 'Check the claim output before retrying. Keep both containers running.'
fi
```

- If the command reports a maturity gate such as `RoundGateNotMet`, leave both containers running. Check the [custody and maturity conditions](https://github.com/ristik/bft-core/blob/integration/enshrined-evm/docs/operations/validator-handbook.md#check-pos-retirement-and-maturity) and repeat the claim once they are met. The rehearsal’s certified time floor was one hour after the last term anchor.
- If the command prints `The bond is claimed.` but the successor check is pending, repeat **only** `exit --check-stop`. Confirm the payment to the withdrawal account. In the rehearsal the full 100 test UCT was returned with zero penalty.

For any other error or timeout, reconcile the claim with the withdrawal account and custody records before retrying. After payment, verify safe stop again. Stop the containers only when the check succeeds.

```bash
timeout 3m docker exec "$NODE" ubft-validator exit --check-stop &&
  docker stop "$NODE" "$AUTH"
```

**Optional cleanup** — Confirm the names belong to this demo. Removing the volume permanently deletes the test identity, access to any remaining balance through that wallet and the local records. Retain the volume if you still need them. For a disposable run only, after verified withdrawal and safe stop, remove the stopped containers and their volume.

```bash
docker rm "$NODE" "$AUTH"
docker volume rm "$VOL"
```

## Rehearsal timeline

Public regen12, 19 December 2026. All times are UTC. The wait depends on where the join falls in the election cycle.

| Time | What the audience can see |
| --- | --- |
| 11:21:35 | Started `join --yes`. |
| 11:22:07 | Identity 5 registered, delegation admitted and 100 test UCT bonded. Four seats remained active. |
| 11:30:23 | First observed seat 5 and both signatures at root epoch 140, **8m48s** after starting the join. Quorum rose to 4 of 5. |
| 11:30:39 | The join command returned after **9m04s**. |
| 11:51:00 | Identity 5 remained seated through the next handoff at epoch 141. |
| 11:51:24 | Retirement request confirmed. |
| 12:11:18 | Epoch 142 excluded the validator. Quorum returned to 3 of 4. |
| 13:20:02 | Claim and safe-stop verification succeeded, **1h28m38s** after exit confirmation. The final claim took 12 seconds. |

The live join and withdrawal used the original public image, a verified checkpoint cache and node restarts after exclusion. The refreshed bundle above passed a separate direct HTTPS restore and pre-join status check. Its automatic handling of retirement was tested separately.
