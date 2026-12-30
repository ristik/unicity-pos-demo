# Add a fifth validator on the current testnet

Open the [validator page](https://pos.staging.unicity.network/demo/pos.html) beside a terminal. Check the current committee, minimum bond and voting limit. The network started with four validators. With four seats, each validator holds one quarter of the votes and three can form a root quorum.

Before the talk, complete steps 1–3. During the demo, follow the same identity from application to its first vote. Allow time for an election. If the audience has to leave sooner, describe the [pre-launch trial](#pre-launch-trial) and keep the validator running.

## 1. Verify and load the public image

Use a Linux amd64 host with Docker, Python 3.11 or later, Bash, curl, jq and GNU coreutils. Synchronize the clock, use a persistent SSD and check the [host requirements](https://github.com/ristik/bft-core/blob/10b726842db81ae47f8fc02d8f4caac65d86fd3d/docs/operations/validator-handbook.md#quick-start-with-the-validator-container) and [BBR setup](https://github.com/ristik/bft-core/blob/10b726842db81ae47f8fc02d8f4caac65d86fd3d/docs/operations/validator-handbook.md#tcp-congestion-control). Allow outbound HTTPS and peer traffic. Make TCP ports 27652 and 29252 reachable on your public IPv4 address. Keep the operator, execution and Engine listeners private.

If you ran a validator on the previous testnet, follow the [stop instructions](https://github.com/ristik/bft-core/blob/10b726842db81ae47f8fc02d8f4caac65d86fd3d/docs/operations/testnet/UPGRADE.md#2-stop-your-old-validator-if-you-have-one) first. Use fresh keys and test UCT only.

Compare the release URL and both inventory digests with the authenticated announcement. Start Bash in an empty directory and keep the same shell throughout. The checks verify both manifests, the trust pin and the public RPC before loading the image. Stop on any error.

```bash
set -euo pipefail
umask 077
RELEASE=https://pos.staging.unicity.network/release
RELEASE_DIGEST=197bef8eed020aab7f19f739c2a49968b360f903e83299b60a7058c94cac2e00
BUNDLE_DIGEST=1bed48dba8e53925dbd2e8f4fc5efdd7c73878ce2c462852ee5969c8fe794400
BUNDLE="$RELEASE/validator-container"
curl -fsS --connect-timeout 8 --max-time 30 "$RELEASE/SHA256SUMS" -o release.sums
curl -fsS --connect-timeout 8 --max-time 30 "$BUNDLE/SHA256SUMS" -o bundle.sums
printf '%s  release.sums\n%s  bundle.sums\n' "$RELEASE_DIGEST" "$BUNDLE_DIGEST" | sha256sum -c -
fetch_checked() {
  local url=$1 file=$2 sums=$3
  curl -fsS --connect-timeout 8 --max-time 30 "$url/$file" -o "$file"
  awk -v file="$file" '$2 == file { print; count++ } END { if (count != 1) exit 1 }' "$sums" | sha256sum -c -
}
fetch_checked "$RELEASE" utb-genesis.id release.sums
fetch_checked "$BUNDLE" manifest.json bundle.sums
mv manifest.json validator.json
fetch_checked "$RELEASE" manifest.json release.sums
CHAIN_ID=$(jq -er .chain_id manifest.json)
GENESIS_HASH=$(jq -er .genesis_hash manifest.json)
PIN=$(jq -er .utb.genesis_id manifest.json)
RPC=$(jq -er .rpc_url manifest.json)
jq -e '{network_id, evm_block, registry: .pos.registry, election: .pos.election,
        custody: .pos.custody, rewardPool: .pos.rewardPool,
        rounds: .pos.cadence_rounds, seconds: .pos.cadence_seconds}' manifest.json
IMAGE_ID=$(jq -er .imageId validator.json)
HANDOFF_REVISION=$(jq -er .handoffUbftRevision validator.json)
test "$PIN" = "$(cat utb-genesis.id)"
jq -e --argjson chain "$CHAIN_ID" --arg hash "$GENESIS_HASH" --arg pin "$PIN" --arg digest "$RELEASE_DIGEST" \
  '.format == "unicity.validator-container.v1" and .platform == "linux/amd64" and .chainId == $chain and .genesisHash == $hash and .utbGenesisId == $pin and .sourceReleaseSha256 == $digest' validator.json
test "$RPC" = "${RELEASE%/release}/rpc/$CHAIN_ID"
if jq -e 'has("nodeRevision")' validator.json >/dev/null; then
  # Both node binaries must have the same revision and SHA-256 digest.
  jq -e '.nodeRevision == .handoffUbftRevision and .nodeSha256 == .handoffUbftSha256
         and (.nodeRevision | test("^[0-9a-f]{40}$")) and (.nodeSha256 | test("^[0-9a-f]{64}$"))' validator.json
else
  test "$HANDOFF_REVISION" = "$(jq -er .artifacts.sources.bft manifest.json)"
fi
test "$CHAIN_ID" = "435413691"
test "$GENESIS_HASH" = "0x58d7005b6d9bd95513a372a4d54d9af23fb307ecd36ec3b0251bed2ccdc2e1f0"
test "$RPC" = "https://pos.staging.unicity.network/rpc/435413691"
test "$PIN" = "0xd6b4de659e58707018fb638993ebdfd5e136c41af60e19be617060cfd264cb7e"
test "$IMAGE_ID" = "sha256:8263ec9e7f145583fe738d59e12977e28c1229ac51cae9d10afae42a4e8432c4"
test "$HANDOFF_REVISION" = "cafca777b7e836683b9c4f5b991dd12c64cae6c1"
rpc_result() {
  curl -fsS --max-time 10 -H 'Content-Type: application/json' --data \
    "$(jq -nc --arg method "$1" --argjson params "$2" '{jsonrpc:"2.0",id:1,method:$method,params:$params}')" "$RPC" |
    jq -er 'select(.id == 1 and .error == null) | .result'
}
test "$(rpc_result eth_chainId '[]')" = "$(printf '0x%x' "$CHAIN_ID")"
test "$(rpc_result net_version '[]')" = "$CHAIN_ID"
test "$(rpc_result eth_getBlockByNumber '["0x0",false]' | jq -er .hash)" = "$GENESIS_HASH"
```

```bash
mkdir validator
cp validator.json validator/manifest.json
cp bundle.sums validator/SHA256SUMS
(
  cd validator
  for name in load.py validator-image.tar.gz handoff-ubft root-peers.txt shard-peers.txt; do
    curl -fsS --connect-timeout 8 --max-time 900 "$BUNDLE/$name" -o "$name"
  done
  sha256sum -c SHA256SUMS
)
IMAGE=$(python3 validator/load.py "$PWD/validator" "$BUNDLE_DIGEST")
test "$IMAGE" = "$IMAGE_ID"
```

## 2. Restore a snapshot and start the validator

Use a new volume named for the verified chain ID. Check that the container names and host ports are free. The image reads the checkpoint catalog and verifies the snapshot against the genesis trust pin.

```bash
VOLUME="unicity-validator-$CHAIN_ID"
if docker volume inspect "$VOLUME" >/dev/null 2>&1; then
  echo "Volume already exists: $VOLUME" >&2
  exit 1
fi

read -rp 'Public IPv4 address for the P2P listeners: ' PUBLIC_P2P_IP
docker volume create "$VOLUME"
timeout 10m docker run --rm --network host -v "$VOLUME:/data" "$IMAGE" \
  init --announce-addresses "/ip4/$PUBLIC_P2P_IP" \
  --seed-url "$RELEASE/checkpoints" --utb-genesis-id "$PIN"
```

Record the payee printed by `init`. If initialization stops, confirm the container has exited before retrying with the same volume. Start the signing authority once, then start the node.

```bash
docker run -d --name unicity-authority --restart=no --network host \
  -v "$VOLUME:/data" "$IMAGE" authority
docker run -d --name unicity-node --restart=no --network host \
  -v "$VOLUME:/data" "$IMAGE" run
docker logs --tail 50 unicity-node
```

Keep the authority running across node restarts. Keep the volume and signing records together. Never copy the volume or start a second signer for the same identity. If the authority exits, stop signing and follow [authority loss](https://github.com/ristik/bft-core/blob/10b726842db81ae47f8fc02d8f4caac65d86fd3d/docs/operations/validator-handbook.md#authority-loss).

## 3. Check readiness before funding

Wait for the node to catch up. Check the genesis hash, trust pin, vote recording and the doctor output. If the status RPC is still starting or the doctor reports a follower, wait and check again. Check the clock and listeners on the host. Resolve disk failures before funding.

```bash
timeout 45m bash -c 'until curl -fsS --max-time 4 http://localhost:29452/ 2>/dev/null | jq -e ".ready == true and (.followOnly // false) == false" >/dev/null; do sleep 10; done'
timeout 30s docker exec unicity-node ubft-validator status > startup.json
jq -e --arg hash "$GENESIS_HASH" --arg pin "$PIN" '
  .generation.genesisHash == $hash and .generation.utbGenesisId == $pin and
  .rootProgress.voteCoverage.disabled == false
' startup.json
docker exec unicity-node handoff-ubft validator doctor --root-rpc http://127.0.0.1:26852
```

Compare a finalized block with the public RPC. Repeat after a minute. Both comparisons must print `true` and the height must advance.

```bash
read_block() {
  curl -fsS --max-time 10 -H 'Content-Type: application/json' --data \
    "$(jq -nc --arg tag "$2" '{jsonrpc:"2.0",id:1,method:"eth_getBlockByNumber",params:[$tag,false]}')" "$1" |
    jq -e '.result | select((.number | test("^0x[0-9a-fA-F]+$")) and .hash)'
}
LOCAL=$(read_block http://localhost:18552 finalized)
REMOTE=$(read_block "$RPC" "$(jq -r .number <<<"$LOCAL")")
jq -en --argjson a "$LOCAL" --argjson b "$REMOTE" '$a.number == $b.number and $a.hash == $b.hash'

FIRST=$(jq -er .number <<<"$LOCAL")
sleep 60
LOCAL=$(read_block http://localhost:18552 finalized)
REMOTE=$(read_block "$RPC" "$(jq -er .number <<<"$LOCAL")")
jq -en --argjson a "$LOCAL" --argjson b "$REMOTE" '$a.number == $b.number and $a.hash == $b.hash'
SECOND=$(jq -er .number <<<"$LOCAL")
test "$(( SECOND ))" -gt "$(( FIRST ))"
```

## 4. Fund the payee and join

Check the current minimum on the [validator page](https://pos.staging.unicity.network/demo/pos.html). The container defaults to that amount. At launch, send **101 test UCT** to the payee from `init`. The bond takes 100 UCT and the container requires another 1 UCT for gas. Use the [faucet](https://pos.staging.unicity.network/faucet/) or a funded account on this chain.

To bond more, add `--bond 150` for example. Choose a multiple of 10 UCT and fund the full amount plus 1 UCT. If the minimum rises while you wait for funds, cover the difference and retry with a sufficient bond.

```bash
docker exec unicity-node ubft-validator join --yes
```

Leave the command running. It submits the application, consent, delegation and bond, then waits for election and activation. If interrupted, check status and confirm the first command ended before repeating it on the same volume.

1. In **Applicants**, find the applicant and its bond. Registration alone gives it no seat.
2. In **Next election**, watch both countdowns. The election requires **600 root rounds and 1,200 certified seconds**. A regular election can add or remove at most one seat in each direction for a committee of four to seven. An eligible applicant may need to wait through another election.
3. In **Current validators**, compare the installed votes with the stake. Each full 10 UCT can give one vote, up to 20 votes at 200 UCT. A newcomer can start with fewer votes. The root quorum needs more than two thirds of the installed votes.
4. In **Trust base (UTB) history**, compare the epochs. The outgoing committee signs the successor entry after the handoff becomes final.

## 5. Check membership and signing

Run status twice as new blocks arrive.

```bash
timeout 30s docker exec unicity-node ubft-validator status |
  jq '{id, member, seat, rootEpoch, acknowledgedEpoch: .quality.rootEpoch,
       certifiedTip, lastSignedUC, offer: .quality.identityOffer}'
```

Check that `member` is true, the seat is set and the two epochs match. The certified tip should advance. Show the certificate signed by the node in `lastSignedUC`. To check who proposed the block, follow the [leader checks](https://github.com/ristik/bft-core/blob/10b726842db81ae47f8fc02d8f4caac65d86fd3d/docs/operations/testnet/UPGRADE.md#6-check-membership-and-signing). Keep watching the node through the next few elections.

## 6. Retire and reclaim the bond

Keep the node and authority running. Save the identity and payee before requesting retirement. The validator serves until exclusion. A replacement may be needed. Check `stake.reason` if the exit is pending.

```bash
docker exec unicity-node ubft-validator status > before-exit.json
ID=$(jq -er .id before-exit.json)
PAYEE=$(jq -er .payee before-exit.json)
RPC_URL=$RPC
CUSTODY=$(jq -er .pos.custody manifest.json)
ELECTION=$(jq -er .pos.election manifest.json)
docker exec unicity-node ubft-validator exit --yes
docker exec unicity-node ubft-validator status
```

Follow the [retirement and maturity checks](https://github.com/ristik/bft-core/blob/10b726842db81ae47f8fc02d8f4caac65d86fd3d/docs/operations/validator-handbook.md#check-pos-retirement-and-maturity) with the saved ID. Wait for zero live exposures and the holder retirement record. Preview the claim.

```bash
docker exec unicity-node ubft validator claim --dry-run
```

If the preview lists a term anchor, run `docker exec unicity-node ubft-validator exit --claim --yes` to submit it. Check the receipt and read the maturity floors again. The anchor starts a new hold.

Check every lot. Progress must exceed its floor and certified time must reach its floor. Preview again before claiming.

```bash
docker exec unicity-node cast call "$CUSTODY" 'generationLots(uint64,uint64)(uint256[])' \
  "$ID" "$(jq -er .quality.identityOffer.generation before-exit.json)" --block finalized --rpc-url http://127.0.0.1:18552
docker exec unicity-node ubft-validator status | jq '.quality.now | {progress,ucTime}'
```

```bash
docker exec unicity-node ubft validator claim --dry-run
docker exec unicity-node ubft-validator exit --claim --yes
```

Confirm payment to the withdrawal account. If the payment succeeded and the final check is pending, repeat only the safe-stop check. Stop the node first and the authority last once all duties have ended.

```bash
docker exec unicity-node ubft-validator exit --check-stop &&
  docker stop unicity-node &&
  docker stop unicity-authority
```

## Pre-launch trial

Before launch, a fifth validator started from a snapshot, bonded 100 test UCT and won a seat in epoch 2. The wait in a live demo depends on the election countdown and the other applicants.
