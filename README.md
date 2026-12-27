# Unicity PoS demo

Open either demo in Firefox or Chromium. The next network starts with fresh accounts and balances. Use the links in the operator’s authenticated announcement. Use disposable keys and test UCT only. A network reset clears balances and transaction history.

## Run the demos

### Move UCT between the EVM and Unicity

1. Open the [demo wallet](https://pos.staging.unicity.network/demo/) in a fresh browser profile. It creates a local test key for both your EVM account and your Unicity identity. Check the chain and bridge against the [release files](#next-network).
2. Complete hCaptcha and select **Claim UCT**, or fund the displayed address from the [faucet](https://pos.staging.unicity.network/faucet/). Wait for the balance to update. Deposit a small amount, mint the corresponding token and split it into two parts.
3. Choose **open tab B** and select **take part in handoff** in both tabs. Transfer one part to B. Wait for B to verify the token. Send B some test UCT for gas from A or fund B directly.
4. In B, select the received part and run **Plan return**. The wallet fills in the return limits when it connects. Check the recipient, fee budget and balance before burning. Save the private return backup when prompted. Run **Redeem** and follow any prompts to continue until the wallet shows the certified payment. Keep the same wallet profile and backup if you need to resume.

### Inspect the validator registry

Open the [PoS registry](https://pos.staging.unicity.network/demo/pos.html). This page is read-only. See the next election, the last result, the current validators and applicants. Compare locked stake with the part that counts for votes and the votes each validator actually holds. The countdown uses both root rounds and certified time.

## Next network

The operator’s announcement gives the release URL and two inventory digests. For the demo, check the SHA-256 of the release directory’s `SHA256SUMS`. The validator container has its own inventory. Use the checked `manifest.json` for the chain ID, block-zero hash, RPC URL and trust pin. The release inventory also covers `nb2-release.json`. The wallet verifies its digest and uses the pinned history to check the bridge. See [building from the release](wallet/README.md#next-network).

The next network uses node revision `33b34319a72d395b79759b716194a379f8828751` and wallet plug-in revision `98a6100ec7425c5010fe9d5088310b892be11d55`. The registry shows how much stake counts for votes and how many votes each validator holds. A validator waiting to leave stays on duty and earns rewards until the handoff takes effect.

## Public testnet

The following pins identify the regen12 validator release and deployment of NB2 v1.1 with bridge receipt rule v2. Compare them with the [validator announcement](https://pos.staging.unicity.network/release/validator-container/announcement.json), [network API](https://pos.staging.unicity.network/api/network), [release manifest](https://pos.staging.unicity.network/release/manifest.json) and [wallet index](https://pos.staging.unicity.network/release/wallet/index.json). If the identity or hashes differ, stop and check the operator’s announcement before signing.

| Field | Regen12 |
| --- | --- |
| Generation | `tn-public-regen12` |
| EVM chain ID | `1451541132` (`0x5684c28c`) |
| Scoped RPC | `https://pos.staging.unicity.network/rpc/1451541132` |
| Execution genesis | `0x750fe4c6e92e067101d428d1a753b9bf027e76dd78c556d7b3052f85e49bba4b` |
| Root network ID | `3` |
| UTB genesis EntryID | `0xeccee8b870b02a78a8fb24f4e71e51a74b95cb6e55e51a39e086577485fd6d69` |
| Release directory | `https://pos.staging.unicity.network/release/` |
| [Release inventory](https://pos.staging.unicity.network/release/SHA256SUMS) SHA-256 | `6483afa08c25a4086cb1252a51712e9636b94a4679cd23834c78abac189e8a15` |
| [Validator container inventory](https://pos.staging.unicity.network/release/validator-container/SHA256SUMS) SHA-256 | `6904a4206799f0817584e4e8a761c517b9ea40dd01fb8566387336b6255d2678` |
| Validator image ID | `sha256:dbd0212f280327e3750ad4ab627ea04322147be3f28b6d515634e4b2dfdd0f27` |
| Checkpoint runtime revision | `f5d99402854afc436ef753f18a4acfa6b226c449` |
| [`nb2-release.json`](https://pos.staging.unicity.network/release/nb2-release.json) SHA-256 | `5a54561deae6b96f0f84cf347984e9f02faff9341632a9dfd6de8a73c653e13d` |
| [`issuer-network.json`](https://pos.staging.unicity.network/release/issuer-network.json) SHA-256 | `782a20fe52399e848724960b4c19ebe9a255035f8c679c6f72d622b83128591c` |
| [`issuer-network-batches.json`](https://pos.staging.unicity.network/release/issuer-network-batches.json) SHA-256 | `4f6c127eaa0ca5ba5f218d95ae683b28916b7b9efe47a0914fc2e179becc2dd5` |
| Served wallet and plug-in commit | [`72fda6d09f9b0ce74f44a1711f7091393e68c675`](https://github.com/ristik/native-bridge-plugins/tree/72fda6d09f9b0ce74f44a1711f7091393e68c675) |

The aggregator uses `/aggregator` on the same origin. The [signed trust-base history](https://pos.staging.unicity.network/api/v1/trustbases) and [checkpoint catalog](https://pos.staging.unicity.network/release/checkpoints/index.json) are public.

[Wallet CLI guide](https://github.com/ristik/native-bridge-plugins/blob/main/docs/nb2-wallet-guide.md) · [ERC20 issuer guide](https://github.com/ristik/native-bridge-plugins/blob/main/docs/nb2-issuer-guide.md) · [Presentation](slides/deck.md)

## Vendored packages

The hosted build uses this demo at [`db03173`](https://github.com/ristik/unicity-pos-demo/tree/db0317333583c40d2c254a31a2dea4eccb4c8dc5) with the native bridge plug-in repacked at the served revision above. The checked-in [plug-in tarball](vendor/native-bridge-plugin.provenance.json) is version 0.1.0 from `98a6100ec7425c5010fe9d5088310b892be11d55`. For a local build against regen12, use the [wallet build pins](wallet/README.md#configuration), including the exact release digest and the compatible plug-in revision. The local wallet verifies the bridge addresses against the certified genesis table. The plug-in verifies EVM certificates with the SDK’s rules and the bridge’s 16-signature limit.

Proof verification on the next network requires SDK 4.0.0. The demo uses [the npm release candidate 4.0.0-rc.4152485](vendor/state-transition-sdk.provenance.json) from commit `4152485abd609b9fb6937289088a83f1a3ac37a6` and `@unicitylabs/bridge-core` 0.1.0-bridge.2.

## Build

Use Node.js 22 or later. Vite builds both pages into `wallet/dist/` for serving under `/demo/`. See the [wallet README](wallet/README.md) for the development proxy, release pins and test setup.

```sh
npm --prefix wallet ci
npm --prefix wallet run build
npx @marp-team/marp-cli slides/deck.md -o slides/deck.html
```
