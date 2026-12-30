# Unicity PoS demo

Open the [wallet](https://pos.staging.unicity.network/demo/) or [validator registry](https://pos.staging.unicity.network/demo/pos.html) in Firefox or Chromium. Create a fresh account for the current testnet. Use disposable keys and test UCT only. A network reset clears balances and transaction history.

## Run the demos

### Move UCT between the EVM and Unicity

1. Open the wallet at `/demo/` on the announced origin in a fresh browser profile. It creates a local test key for both your EVM account and your Unicity identity. Check the chain and bridge against the [release files](#current-testnet).
2. Select **show captcha**, complete hCaptcha and select **Claim UCT**, or fund the displayed address from `/faucet/`. Wait for the balance to update. Deposit a small amount, mint the corresponding token and split it into two parts.
3. Choose **open tab B** and select **take part in handoff** in both tabs. Transfer one part to B. Wait for B to verify the token. Send B some test UCT for gas from A or fund B directly.
4. In B, select the received part and run **Plan return**. Check the recipient, fee budget and balance. Run **Burn for return** and save the private backup when prompted. Run **Redeem** until the wallet shows the certified payment. If the vault is waiting for its next seal, wait for the block shown before retrying. Keep the same wallet profile and backup if you need to resume.

### Inspect the validator registry

Open `/demo/pos.html` on the announced origin. This page is read-only. See the next election, the last result, the current validators and applicants. Compare locked stake with the part that counts for votes and the votes each validator actually holds. Each election requires 600 root rounds and 1,200 certified seconds. The reward pool pays by certified time, with the rate expressed in UCT per 1,000 certified seconds.

## Current testnet

The current testnet uses chain ID `435413691` and root network ID `3`. It started with four validators. The EVM block interval starts at 8 seconds. Root rounds last 800 ms and can end after 500 ms when a shard request is waiting.

The minimum bond starts at 100 UCT. Each full 10 UCT can give one vote, up to 20 votes at 200 UCT. Check the registry for current values before funding a validator. The Foundation can change timing and stake settings. See the [validator demo](demo/add-validator.md) for the join steps.

Compare the release URL `https://pos.staging.unicity.network/release` and both inventory digests with the operator’s authenticated announcement. Check the SHA-256 of each inventory before using its files.

| File | SHA-256 |
| --- | --- |
| [SHA256SUMS](https://pos.staging.unicity.network/release/SHA256SUMS) | `197bef8eed020aab7f19f739c2a49968b360f903e83299b60a7058c94cac2e00` |
| [validator-container/SHA256SUMS](https://pos.staging.unicity.network/release/validator-container/SHA256SUMS) | `98ab3873aad342531fd5473dee38ea0c0932e750be5cf5db95fdb998fe217f03` |

The verified [manifest](https://pos.staging.unicity.network/release/manifest.json) gives the [RPC endpoint](https://pos.staging.unicity.network/rpc/435413691), block-zero hash and trust pin. The release inventory also covers [nb2-release.json](https://pos.staging.unicity.network/release/nb2-release.json). The wallet checks its digest and uses signed history to verify the bridge.

Before building, check `artifacts.sources.bft` in the manifest and `bridge.sources` in the bridge release. The plug-in revision in the [provenance file](vendor/native-bridge-plugin.provenance.json) must match the release. See [building from the release](wallet/README.md#next-network).

## Vendored packages

The [plug-in tarball](vendor/native-bridge-plugin.provenance.json) is version 0.1.0. The wallet checks the bridge addresses against the certified genesis table. The plug-in verifies EVM certificates using the SDK's rules and the bridge's 16-signature limit.

Proof verification requires the stake-weighted checks in SDK 4.0.0. The demo uses [the npm release candidate 4.0.0-rc.4152485](vendor/state-transition-sdk.provenance.json) from commit `4152485abd609b9fb6937289088a83f1a3ac37a6` and `@unicitylabs/bridge-core` 0.1.0-bridge.2.

## Build

Use Node.js 22.12 or later. Vite builds both pages into `wallet/dist/` for serving under `/demo/`. Use the verified release directory and the independently supplied SHA-256 of its `SHA256SUMS`. See the [wallet README](wallet/README.md) for the development proxy and test setup.

```sh
npm --prefix wallet ci
npm --prefix wallet run build:release -- "$RELEASE_DIR" "$RELEASE_DIGEST"
```
