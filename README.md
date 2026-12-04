# unicity-pos-demo

Browser demos for the Unicity public testnet. Test value only. The demos run in the browser with nothing to install.

- `wallet/`: a minimal in-browser wallet (Vite + TypeScript, no framework). One burner key serves both as the EVM account and as the Unicity identity.
  - Asset flow on NB2 v1.1: faucet UCT → deposit → mint → split → transfer to another tab → burn → redeem. The wallet can resume an oversized return from certified continuation checkpoints.
  - Registry view (`pos.html`): the validator registry (VR) with its active election module (PoA, the intermediate mode before PoS, or PoS), identities, governance queue and live config; under PoS also the committee, stakes and weighted quorum, meta-parameters, ordered seats and historical bond lots, and the trust-base (UTB) history. See [the fifth-validator demo](demo/add-validator.md).
- `slides/`: the accompanying talk, written in Marp markdown.

## Public testnet

The browser demo uses NB2 v1.1 and bridge receipt rule v2. These pins are published here independently of the files served by the testnet.

| Field | Value |
| --- | --- |
| Generation | `tn-public-regen10` |
| EVM chain ID | `1634792822` |
| Scoped RPC | `https://pos.staging.unicity.network/rpc/1634792822` |
| Release directory | `https://pos.staging.unicity.network/release/` |
| `nb2-release.json` SHA-256 | `2334542364ef95dca04ccfd45afe24a582b7f0820b7fb3fe55b0626e1d89809e` |
| `issuer-network.json` SHA-256 | `e2ca29b7d7e55422d493ec8e6c5a5a8a5a33cacb5237fedf89ea078f0fa14d00` |
| UTB genesis EntryID | `0x8a6d5f37808d8a0156524131e896004f4da93e6c1eef16b2bc31d8693119e2d8` |
| Wallet commit | `8dd9b913db342420233f5dbe2f48df8cbc90ba53` |

[Public demo](https://pos.staging.unicity.network/demo/) · [Network API](https://pos.staging.unicity.network/api/network) · [Wallet guide](https://github.com/ristik/native-bridge-plugins/blob/main/docs/nb2-wallet-guide.md) · [ERC20 issuer guide](https://github.com/ristik/native-bridge-plugins/blob/main/docs/nb2-issuer-guide.md)

## Vendored packages

`vendor/` pins the SDK and the native bridge plug-in that the wallet bundles:

- `@unicitylabs/state-transition-sdk` 4.0.0-utb.c5840ef: the same tarball as `ristik/native-bridge-plugins/vendor/`. The provenance files are next to it.
- `@unicitylabs/bridge-core` 0.1.0-bridge.2: built from `unicitynetwork/unicity-bridge` `deb2b86c`, the same tarball as in native-bridge-plugins.
- `@unicitylabs/native-bridge-plugin` 0.1.0 and the browser wallet keep rate-limited deposit, approval, redeem, recovery and gas-funding transactions pending. The next invocation checks the receipt before offering the same signed bytes. The bundled plug-in matches the wallet commit above. [Build provenance](vendor/native-bridge-plugin.provenance.json)

## Build

```sh
npm --prefix wallet ci
npm --prefix wallet run build            # wallet/dist, served under /demo/
npx @marp-team/marp-cli slides/deck.md -o slides/deck.html
```
