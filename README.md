# unicity-pos-demo

Browser demos for the Unicity public testnet generation `tn-public-regen9` (EVM chain ID `1480579750`). Test value only. The demos run in the browser with nothing to install.

- `wallet/`: a minimal in-browser wallet (Vite + TypeScript, no framework). One burner key serves both as the EVM account and as the Unicity identity.
  - Asset flow on NB2 v1.1: faucet UCT → deposit → mint → split → transfer to another tab → burn → redeem. The wallet can resume an oversized return from certified continuation checkpoints.
  - Registry view (`pos.html`): the validator registry (VR) with its active election module (PoA, the intermediate mode before PoS, or PoS), identities, governance queue and live config; under PoS also the committee, stakes and weighted quorum, meta-parameters, ordered seats and historical bond lots, and the trust-base (UTB) history. See [the fifth-validator demo](demo/add-validator.md).
- `slides/`: the accompanying talk, written in Marp markdown.

The [public demo](https://pos.staging.unicity.network/demo/) uses the Regen9 VR/P85 and NB2 v1.1 release and pins the signed genesis of the trust-base history.

Regen9 NB2 release SHA-256: `be8f3c83137ed1826b6c764ff3278efc769723b5e94a42ce1bcef76bfa4db4cd`

## Vendored packages

`vendor/` pins the SDK and the native bridge plug-in that the wallet bundles:

- `@unicitylabs/state-transition-sdk` 4.0.0-utb.c5840ef: the same tarball as `ristik/native-bridge-plugins/vendor/`. The provenance files are next to it.
- `@unicitylabs/bridge-core` 0.1.0-bridge.2: built from `unicitynetwork/unicity-bridge` `deb2b86c`, the same tarball as in native-bridge-plugins.
- `@unicitylabs/native-bridge-plugin` 0.1.0 and the browser wallet keep rate-limited deposit, approval, redeem, recovery and gas-funding transactions pending. The next invocation checks the receipt before offering the same signed bytes. The bundled plug-in matches the Regen9 release's `f153a9914` source revision. [Build provenance](vendor/native-bridge-plugin.provenance.json)

## Build

```sh
npm --prefix wallet ci
npm --prefix wallet run build            # wallet/dist, served under /demo/
npx @marp-team/marp-cli slides/deck.md -o slides/deck.html
```
