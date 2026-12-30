# Unicity PoS demo

Open the wallet or registry in Firefox or Chromium. The next network starts with fresh accounts and balances. Use the links in the operator’s authenticated announcement. Use disposable keys and test UCT only. A network reset clears balances and transaction history.

## Run the demos

### Move UCT between the EVM and Unicity

1. Open the wallet at `/demo/` on the announced origin in a fresh browser profile. It creates a local test key for both your EVM account and your Unicity identity. Check the chain and bridge against the [release files](#next-network).
2. Select **show captcha**, complete hCaptcha and select **Claim UCT**, or fund the displayed address from `/faucet/`. Wait for the balance to update. Deposit a small amount, mint the corresponding token and split it into two parts.
3. Choose **open tab B** and select **take part in handoff** in both tabs. Transfer one part to B. Wait for B to verify the token. Send B some test UCT for gas from A or fund B directly.
4. In B, select the received part and run **Plan return**. Check the recipient, fee budget and balance. Run **Burn for return** and save the private backup when prompted. Run **Redeem** until the wallet shows the certified payment. If the vault is waiting for its next seal, wait for the block shown before retrying. Keep the same wallet profile and backup if you need to resume.

### Inspect the validator registry

Open `/demo/pos.html` on the announced origin. This page is read-only. See the next election, the last result, the current validators and applicants. Compare locked stake with the part that counts for votes and the votes each validator actually holds. The countdown uses both root rounds and certified time. The reward pool pays by certified time, with the rate expressed in UCT per 1,000 certified seconds.

## Next network

The operator’s announcement gives the release URL and two inventory digests. For the demo, check the SHA-256 of the release directory’s `SHA256SUMS`. The validator container has its own inventory. Use the checked `manifest.json` for the chain ID, block-zero hash, RPC URL and trust pin. The release inventory also covers `nb2-release.json`. The wallet verifies its digest and uses the pinned history to check the bridge. See [building from the release](wallet/README.md#next-network).

Check the final release's `artifacts.sources.bft` and the bridge release's `bridge.sources` before building. The wallet requires the plug-in revision in its [provenance file](vendor/native-bridge-plugin.provenance.json) to match the release. A validator waiting to leave stays on duty and earns rewards until the handoff takes effect.

## Vendored packages

The [plug-in tarball](vendor/native-bridge-plugin.provenance.json) is version 0.1.0. The wallet checks the bridge addresses against the certified genesis table. The plug-in verifies EVM certificates using the SDK's rules and the bridge's 16-signature limit.

Proof verification requires the stake-weighted checks in SDK 4.0.0. The demo uses [the npm release candidate 4.0.0-rc.4152485](vendor/state-transition-sdk.provenance.json) from commit `4152485abd609b9fb6937289088a83f1a3ac37a6` and `@unicitylabs/bridge-core` 0.1.0-bridge.2.

## Build

Use Node.js 22.12 or later. Vite builds both pages into `wallet/dist/` for serving under `/demo/`. Use the verified release directory and the independently supplied SHA-256 of its `SHA256SUMS`. See the [wallet README](wallet/README.md) for the development proxy and test setup.

```sh
npm --prefix wallet ci
npm --prefix wallet run build:release -- "$RELEASE_DIR" "$RELEASE_DIGEST"
```
