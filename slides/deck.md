---
marp: true
theme: default
paginate: true
title: Unicity PoS: enshrined EVM, validator registry, NB2 v1.1 and a live demo
style: |
  section { font-size: 24px; }
  section.small { font-size: 19px; }
  section.tiny { font-size: 16px; }
  table { font-size: 0.8em; }
  code { font-size: 0.9em; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 1.2em; }
  .plan { color: #8a5a00; }
---

<!-- _paginate: false -->

# Unicity proof of stake

### Enshrined EVM · stake-elected validators · NB2 v1.1 · trust-base history

Public testnet `tn-public-regen12` · Chain ID `1451541132` · Live since 17 December 2026

Test value only.

<!-- Speaker: 45 min. About 15 min of slides, about 20 min demo, 10 min Q&A.
Check the live network and release manifest before presenting. -->

---

## What we'll show

1. **The setup** covers the public testnet, its endpoints and repositories.
2. **Assets demo** (NB2 v1.1) · Get UCT from the faucet → **deposit** → mint a Unicity token → split → send to a second wallet in another tab → **burn** → **redeem** on the EVM.
3. **PoS demo** · Inspect the live committee, stakes and quorum. Follow a validator from registration in Docker through stake election and activation. Check a token from an earlier epoch and reject a forged copy.
4. **How it works underneath** covers elections, slashing, governance, the bridge, the PoA alternative and the remaining work.

The assets demo runs in the browser with a temporary key and public endpoints.

---

<!-- _class: lead -->

# Background

the stack · proof of stake · governance · bridge · tested limits · maturity

---

## The stack in one picture

```
           ┌──────────── Roles of one logical validator ──────────────────┐
           │ Consensus validator ───────────── root votes and handoffs    │
  ×N       │ EVM Engine API protocol adapter ─ block proposals and checks │
           │ EVM Execution node (ureth) ────── block execution and state  │
           │ Signing authority ─────────────── EVM signatures             │
           └──────────────────────────────────────────────────────────────┘
                  Consensus Layer → Unicity Certificates (UCs)
   EVM partition 8 ── ValidatorRegistry, PoS contracts, native UCT and bridge vaults
   Aggregator partition 7 ── commitments to token state transitions
   Clients ── JavaScript, Rust and Java SDKs verify tokens and signed trust history
```

- **Stake elects the committee on chain.** Consensus validators verify the result against certified EVM state. The paired EVM assignment uses the same identities and weights.
- Consensus and EVM duties use distinct signing keys. The adapter requests certification after checking execution. The EVM Execution node has no separate vote.

---

## Key terms

- A **Unicity Certificate (UC)** proves that the Consensus Layer certified a shard state. Clients verify the proof and seal under the signing epoch’s committee. With total weight W, the seal needs `⌊2W/3⌋ + 1`.
- An **epoch** fixes membership, keys, weights and rules. A **handoff** transfers authority after the outgoing committee finalizes the change and signs the successor entry. Certification of the first successor EVM block acknowledges the assignment.
- **ValidatorRegistry (VR)** at `0xff…03` records identities, the active election module and configuration. Consensus validators check its certified output before a handoff.
- The **election module** selects the proposed committee. PoS uses bonded stake. PoA uses Foundation admission.
- The **Unicity Trust Base (UTB)** has one entry per epoch. Clients pin the genesis entry ID and verify each successor against the preceding committee. Revision 4 commits to the certified EVM checkpoint at the handoff.

---

## Testnet

<div class="cols">
<div>

| | Regen12 · revision 4 |
|---|---|
| Identity | [Network API](https://pos.staging.unicity.network/api/network) · [Release manifest](https://pos.staging.unicity.network/release/manifest.json) |
| Validators | **4 at genesis** · target 5 · max 16 |
| Raw weight | `⌊stake / 100 UCT⌋` |
| Election | **1,334 rounds and 1,200 s** |
| Governance | 3 of 5 · 2,000 rounds and 3,600 s |
| EVM cadence | 1 s target and minimum |
| Follower | Seatless, signing disabled |

</div>
<div>

| Endpoint | Service |
|---|---|
| [`/rpc/1451541132`](https://pos.staging.unicity.network/rpc/1451541132) | EVM JSON-RPC (POST) |
| `/aggregator` | JSON-RPC (POST) |
| `/api/v1/trustbases` | UTB history (CBOR) |
| [`/faucet/`](https://pos.staging.unicity.network/faucet/) | Test UCT with hCaptcha |
| [`/demo/`](https://pos.staging.unicity.network/demo/) · [`pos.html`](https://pos.staging.unicity.network/demo/pos.html) | Wallet · PoS visualizer |
| `/release/` | [NB2 release](https://pos.staging.unicity.network/release/nb2-release.json) · [Checkpoints](https://pos.staging.unicity.network/release/checkpoints/index.json) |

</div>
</div>

**pos.staging.unicity.network** · Epochs last about 20 minutes. Testnet root keys are disposable. Each reset starts a new network with fresh keys and a new trust pin.

---

<!-- _class: small -->

## Repos

| Repo | Role | Branch |
|---|---|---|
| `ristik/bft-core` | Consensus Layer, EVM Engine API protocol adapters, handoff and testnet package | `integration/enshrined-evm` |
| `ristik/ureth` | EVM Execution nodes based on reth, system calls and precompiles | `unicity/main` |
| `ristik/unicity-pos-contracts` | SealRegistry, ValidatorRegistry, PoS contracts, PoaElection, FoundationMultisig and NB2 | `main` |
| `ristik/native-bridge-plugins` | NB2 v1.1, Rust and TypeScript clients, CLI and issuer tools | `main` |
| `ristik/aggregator-go` | Token state commitments and signed UTB history | `integration/enshrined-evm` |
| `ristik/state-transition-sdk-{js,rust,java}` | SDK 4.0 clients verify certificates by epoch and weight | `integration/enshrined-evm` |
| `ristik/bft-go-base` | Shared Go types and trust-base codecs | `integration/enshrined-evm` |
| `ristik/unicity-pos-demo` | Browser wallet, PoS visualizer and slides | `main` |
| `unicitynetwork/unicity-bridge` | External EVM bridge, vault and return prover | `main` |

Regen12 uses [package d8c5ea343](https://github.com/ristik/bft-core/tree/d8c5ea343/deploy/testnet) and [base runtime 9384285ba](https://github.com/ristik/bft-core/tree/9384285ba). Roots and checkpoint validators use [f5d994028](https://github.com/ristik/bft-core/tree/f5d99402854afc436ef753f18a4acfa6b226c449). [Base manifest](https://pos.staging.unicity.network/release/manifest.json) · [Validator announcement](https://pos.staging.unicity.network/release/validator-container/announcement.json).

---

## ureth block: protocol-specific prefix

1. `SealRegistry.open` → 2. `importRootRecords` → 3. `finalize` → 4. EIP-4788 call → 5. registry and policy hooks, including elections → 6. user transactions

- A mandatory call failure invalidates the block. System calls have a separate gas reserve.
- **SealRegistry** `0xff…02` imports certified progress, time and control records. It retains historical committee entries for verification.
- **ValidatorRegistry** `0xff…03` caps module calls and can mark a module as faulty. Repair still requires a viable committee and quorum.
- The EVM provides three Unicity precompiles.
  - `0x0100` verifies batches of 1–16 UC claims.
  - `0x0102` checks membership in the aggregator’s sparse Merkle tree.
  - `0x0104` checks token history. NB2 combines these checks in contract code.
- The execution profile and activation schedule determine the rules a node must support.

---

## One registry, pluggable election modules

```
    FoundationMultisig (3 of 5) ── queue → delay → execute ┐
                                                           ▼
  Operator ── register and bind keys ──▶ ValidatorRegistry ──▶ PosElectionAdapter → PoS
      │                                  │                ╲──▶ PoaElection
      └── bond or retire ─▶ StakeCustody │
                                         ▼ certified output
                      Consensus validators → handoff → signed UTB entry
```

- **PoS runs on regen12.** Stake determines eligibility and rank. The registry publishes the proposed assignment from the members’ standing consent.
- **PoA** uses the same registry and handoff with Foundation admission.
- **Changing modules** requires governance and a compatible module that can accept the existing assignment. A live PoA-to-PoS switch remains open ([#1165](https://github.com/ristik/bft-core/issues/1165)).
- A registry result proposes a change. The outgoing committee retains authority until the verified switch.

---

## PoS contracts

| Contract | Role |
|---|---|
| **StakeCustody** | Tracks bond lots, assignments and withdrawal rights. Credits matured principal. |
| **ElectionPolicy** | Selects members with valid consent and delegation, reserves stake and publishes the result. |
| **Evidence** | Checks conflicting votes and post-term seals, places holds and settles penalties. |
| **GovernanceParams** | Schedules bounded changes to penalty terms, holds and reward rates after a delay. |
| **RewardPool** | Pays operator rewards from funds deposited in the pool. |
| **PosElectionAdapter** | Presents the PoS result to ValidatorRegistry and reports whether it remains valid. |

- A validator’s registry ID is its custody `StakingID`. The owner, withdrawal authority and operator payee have distinct rights.
- Custody and the reward pool pay claims from credited balances. The governor has no withdrawal right over them.

---

## PoS: how the committee is elected

- **Weight** starts at `⌊remaining bonded principal / 100 UCT⌋`. If the total exceeds 65,536, the contract rescales voting weights to fit that limit.
- **Timing** requires both ordinary round progress and certified time. The election records eligible identities, key bindings, stake and payees in a snapshot.
- **Selection** ranks eligible validators by raw weight, then lower ID. It retains eligible incumbents, fills vacancies and tests higher-ranked replacements.
- **Continuity** limits turnover and changes in relative weight. Unchanged bindings must carry more than ⅔ of each committee’s weight. If no proposal qualifies, incumbents continue.
- **Quorums** use the full assigned weight W. Consensus needs `⌊2W/3⌋ + 1`. Matching EVM certification requests need `⌊W/2⌋ + 1`.
- **Recovery** requires a new handoff by the installed committee J. If the EVM acknowledgement is overdue, J can restore the last acknowledged assignment K.
- **Rewards** follow assigned weight and come from the funded pool.

---

<!-- _class: small -->

## PoS: validator lifecycle (Ethereum-familiar)

| Step | Ethereum analogue | Call | What happens on regen12 |
|---|---|---|---|
| 1. Keys | — | `ubft validator init` | Create separate consensus, EVM, network and operator keys. |
| 2. Register | — | `allocateStandingId` → `offerStandingBinding` | Record the identity, key proofs and standing consent to serve. |
| 3. Bind | — | `registerStanding` → `admitDelegation` | Open custody with a withdrawal address and authorize the EVM key and operator payee. |
| 4. Bond | Deposit | `StakeCustody.bond(id)` | Bond at least 100 UCT. A later election can select the identity. |
| 5. Activate | Activation | Handoff and local checks | Verify the new assignment, synchronize state and confirm signing authority before voting. |
| 6. Rotate | — | `ubft validator rotate` | Stage an EVM key or payee change. The root key stays fixed. |
| 7. Exit | Voluntary exit | `requestRetirement(id)` | Keep serving until a successor assignment excludes the validator. |
| 8. Withdraw | Withdrawal | `mature` → `claim` | Maturity creates credit that the withdrawal authority can claim. |

For a fresh identity, one `ubft validator apply` run completes steps 2–4. The election reuses standing consent ([#1511](https://github.com/ristik/bft-core/issues/1511)).

---

## Validator join and leave: sequence

![w:1136 A registered validator becomes eligible, then selected and active after handoff. Retirement leads through leaving and inactive to credit and payment.](validator-join-leave.svg)

<!-- Speaker: The operator starts as a follower. A fresh application records proof of key possession and standing consent, opens custody and admits the delegation before bonding.
The election reserves the selected validator’s collateral. If the proposal fails, custody releases that reservation only after verifying the rejection or cancellation. The validator can qualify again. Other assignments can still hold the lot.
Readiness declarations from proposed members must meet both the Consensus and EVM weight thresholds. H is the final handoff record. Only a verified handoff and local state and signing checks permit voting. Retained members continue under the new assignment.
When a validator verifies the switch, it stops signing for the retired assignment in both roles. Keep the node available through acknowledgement and closure and retain the evidence needed by successors. Check that it is safe to stop with the validator exit command.
Even an applicant that never served needs a verified retirement record before maturity. A claim pays the withdrawal authority’s credit.
https://github.com/ristik/bft-core/blob/f5d99402854afc436ef753f18a4acfa6b226c449/cli/ubft/cmd/validator_pos.go
https://github.com/ristik/bft-core/blob/f5d99402854afc436ef753f18a4acfa6b226c449/deploy/testnet/validator-container/validator.py
https://github.com/ristik/unicity-pos-contracts/blob/40897069/src/p85/StakeCustody.sol -->

---

## Epoch change: state graph

![w:1136 A prepared handoff can lapse or abort. After Freeze it can abort or reach finality. The outgoing committee then endorses the successor entry. Certification of the first successor EVM block acknowledges the assignment.](epoch-change-states.svg)

Order the handoff record H within **24 rounds of Freeze** or abort on the next proposal.

<!-- Speaker: The outgoing committee verifies the registry output and readiness declarations against both proposed weight thresholds. Prepare fixes the last certified EVM parent and pauses EVM certification. Other shards may continue. Freeze records the outgoing quorum’s endorsement of the proposal and parent.
A Prepare lapses if Freeze misses its window. Before H, either prepared or endorsed attempts may be cancelled by a committed Abort. Expiry after Freeze requires the next extension to carry Abort. A lapse or committed Abort resumes certification in the same epoch and creates no trust-base entry.
The deadline applies to ordering H. Finality can come later. Only after finality does the outgoing quorum sign the successor UTB entry, which commits to the terminal root and EVM checkpoint. The switch requires both proofs. A verified switch ends the old signing duties even if acknowledgement is delayed.
The new EVM Engine API protocol adapters use their EVM Execution nodes to extend the frozen parent. Consensus certification of that block acknowledges the assignment. If it is still missing after 240 progress units on regen12, the current committee can initiate a separate recovery handoff to the previously acknowledged assignment.
https://github.com/ristik/bft-core/blob/f5d99402854afc436ef753f18a4acfa6b226c449/core/rootchain/consensus/storage/control_records.go
https://github.com/ristik/bft-core/blob/f5d99402854afc436ef753f18a4acfa6b226c449/core/rootchain/consensus/storage/handoff_expiry.go
https://github.com/ristik/bft-core/blob/f5d99402854afc436ef753f18a4acfa6b226c449/core/rootchain/consensus/storage/utb_binding.go
https://github.com/ristik/bft-core/blob/f5d99402854afc436ef753f18a4acfa6b226c449/core/rootchain/consensus/storage/block_executor.go
https://github.com/ristik/bft-core/blob/f5d99402854afc436ef753f18a4acfa6b226c449/docs/operations/validator-handbook.md#automatic-recovery-to-the-previous-committee -->

---

<!-- _class: small -->

## PoS: slashing and parking

- **Equivocation.** A Consensus validator signs two distinct votes for the same epoch and round.
- **Post-term seal** ([#1297](https://github.com/ristik/bft-core/issues/1297)). An outgoing signer is liable for a quorum seal of the old epoch that commits a different root at or after the successor’s start round. Repeating the authenticated terminal root is exempt.
- **Reporting.** Anyone can submit evidence. For a post-term seal, the signatures must include the accused key and exceed ⅔ of the old committee’s weight. `Evidence` verifies the assignment and closure and prevents duplicate charges.
- **Penalty.** Both offences exclude the identity from future ordinary selection. On regen12 the penalty is 1% of the exposed lots’ initial principal per offence, capped at 5% per lot over its lifetime. The reporter receives 10% of the debit up to 1 UCT per case. The treasury receives the rest.
- **Retirement.** Custody checks verified retirement, closed exposures, reporting deadlines, holds and settlement before maturity. The production stake-locking period remains open pending final tokenomics.

**Parking** for missing election proofs belongs to the earlier PoS mechanism. Regen12 reuses standing consent and skips that check. It does not slash for downtime or EVM signing offences.

<!-- Speaker: A report must execute on chain. Post-term reporting remains open while either the progress or the certified-time window is open. Accepted cases hold the affected lots until settlement.
https://github.com/ristik/unicity-pos-contracts/blob/40897069/src/p85/Evidence.sol
https://github.com/ristik/unicity-pos-contracts/blob/40897069/src/p85/StakeCustody.sol
https://github.com/ristik/unicity-pos-contracts/blob/40897069/script/VRPosGenesis.s.sol
https://github.com/ristik/unicity-pos-contracts/blob/40897069/src/vr/pos/PosElectionAdapter.sol -->

---

## Meta-parameters (regen12)

| Parameter | Testnet setting | Scope |
|---|---|---|
| Committee | 4 / 5 / 16 | Minimum / target / maximum |
| Bond unit and minimum | 100 UCT | One lot per identity generation |
| Election cadence | 1,334 rounds **and** 1,200 s | Ordinary progress and certified time |
| Activation | 8 rounds after the later of H and the deadline for Freeze | First successor round |
| Evidence windows / holds | 1,000 / 2,000 progress units | Separate deadlines apply to each exposure |
| Recovery proposal | 240 progress units after H | If EVM acknowledgement is outstanding |
| Governance delay | 2,000 rounds **and** 3,600 s | Registry and PoS policy changes |
| Rewards | 1 UCT per 1,000 progress units | 10,000 UCT initial pool |

**Production stake-locking terms remain open** pending final tokenomics.

---

## What the Foundation manages

Three of five signers authorize registry proposals. Anyone can execute them after both delays. The governor can cancel a change until it is bound to a registry output.

| Area | Change | Under PoS | Under PoA |
|---|---|---|---|
| **Membership** | Admission and exit | Stake election, owner retirement | Foundation approval |
| **Economics** | Bounded penalty, hold and reward policies | Yes | — |
| **Committee** | Size limits and requests for forced removal | Yes | Yes |
| **Fees** | Base-fee floor, adjustment denominator and collector | Yes | Yes |
| **Partitions** | Add a partition or update its parameters | Yes | Yes |
| **Aggregators** | Replace a shard’s aggregator set | Yes | Yes |
| **Upgrades** | Schedule a supported rule by epoch and time | Yes | Yes |
| **Governance** | Replace the governor or select a compatible module | Yes | Yes |

The multisig cannot spend stake or bridge funds, slash validators or rewrite signed UTB history.

<!-- Speaker: The governor can queue a forced removal under either module. Continuity and feasibility checks still apply. The registry records a forced removal only when the proposed committee omits that identity. Module actions can execute after the delays. Membership changes require a handoff. Anyone can fund RewardPool. -->

---

<!-- _class: small -->

## PoA: the intermediate mode

**`PoaElection`** uses the registry and handoff protocol with Foundation admission. The public testnet runs PoS.

| | PoS | PoA |
|---|---|---|
| Membership | Stake election subject to continuity | Foundation multisig |
| Join | Register, admit delegation and bond in one `apply` run | `ubft validator apply` → delayed `Admit` → election |
| Exit | `requestRetirement` → maturity → claim | `ubft validator exit` → `ConfirmExit` → handoff |
| Weights | Based on remaining stake | One per member in a PoA deployment |

- **Typical path** · Applied → Admitted → Joining → Active → ExitRequested → Removing → Leaving → Exited. A parked applicant can wait for `PARK_PERIOD` or use `rejoin`.
- **Election** requires current records, no open output, enough progress since the last boundary and pending work.
- **Composition** tests up to six changes in at most 64 trials. Continuity limits apply. The oldest feasible overdue forced removal must be included.
- **Tooling** includes `ubft validator` for operators and `ubft governance` for multisig signers.
- **Recovery** restored the original committee at epoch 3 in a private PoA run ([#1226](https://github.com/ristik/bft-core/issues/1226)).
- **Transition to PoS** remains open under [VT-17](https://github.com/ristik/bft-core/issues/1165). The current PoS adapter declines attachment to an existing registry.

---

<!-- _class: small -->

## Running a validator with Docker

Use a Linux amd64 Docker host with a reachable IPv4 address. Forward **TCP 27652** for consensus and **TCP 29252** for the EVM shard. Keep execution and operator RPCs on loopback.

Verify and load the release image. Run `ubft-validator init` with your public address. Start `authority` and `run` in separate containers sharing one volume. Fund the payee with **100 test UCT plus gas**.

```sh
docker exec unicity-node ubft-validator join --yes
docker exec unicity-node ubft-validator status
```

- **Snapshot startup.** Use `init` with `--seed-url` and an independently verified `--utb-genesis-id`. A validator can vote after verified restore, catch-up, activation and signing checks. A seatless follower runs without signing. [Checkpoint catalog](https://pos.staging.unicity.network/release/checkpoints/index.json)
- **Authority loss.** With a surviving root key and signing history, follow the [recovery procedure](https://github.com/ristik/bft-core/blob/f5d99402854afc436ef753f18a4acfa6b226c449/docs/operations/validator-handbook.md#authority-loss). Authority recovery requires a fresh replay slot. The container refuses `recover` on a checkpoint volume.
- **Retirement.** Keep both containers available until the [safe-stop checks](https://github.com/ristik/bft-core/blob/f5d99402854afc436ef753f18a4acfa6b226c449/docs/operations/validator-handbook.md#6-exit-and-retire) pass. Never reuse a testnet root key after a reset. [Demo commands](https://github.com/ristik/unicity-pos-demo/blob/main/demo/add-validator.md)

---

## NB2 v1.1 · UCT ⇄ Unicity token

1. **Deposit** UCT in the vault. The deposit binds the first owner and a wallet secret.
2. **Mint** a Unicity token. Its backing proof includes the EVM UC, block header and receipt-trie path. The wallet checks the child block’s commitment to that certificate.
3. **Transfer or split** through certified token state transitions without an EVM transaction.
4. **Burn** one whole part, specifying the EVM recipient and starting segment.
5. **Redeem** directly when the proof fits. For larger claims, the payer supplies history and proofs of non-payment in bounded calls, then calls `redeemRecovered`. The vault pays the named recipient.

- **Verification across epochs** uses the signed UTB entries for the certificates’ own epochs. The wallet uses the paired RPC to identify the canonical child block.
- **Payment history** comes from public logs. The vault checks that the claim is unpaid.
- **Before burning**, the wallet checks proof size, fees and payer funding. Keep the private backup and journal to resume an interrupted return.

---

## ERC20 over the native bridge

**Regen12 publishes issuer profiles for `FixedSupplyToken` and `CappedMintToken`.** The release authorizes test value only.

1. **Activate.** The factory deploys a vault and recovery contract for the token. The wallet checks the deployment and activation receipts against the network profile.
2. **Lock and mint.** Approve the vault and deposit ERC20. The wallet mints a Unicity token for the vault’s measured credit, proved by a certified receipt.
3. **Transfer and split.** Owners authorize spends. Each split preserves the asset and divides the parent’s full amount among its outputs.
4. **Burn and pay.** The certified burn fixes the amount and recipient. A payer submits the proof. The vault releases the original ERC20 to the recipient.

The Consensus Layer certifies EVM state and aggregator commitments. The vault checks that the return is backed and unpaid. Both redemption routes share the same payment history.

<!-- Speaker: An issuer can deploy a supported template and activate it through the factory. The wallet checks the code and deployment domain. Token metadata is for display.
https://pos.staging.unicity.network/release/issuer-network.json
https://pos.staging.unicity.network/release/issuer-network-batches.json
https://github.com/ristik/unicity-pos-contracts/tree/e54a0225/src/nb2/erc20
https://github.com/ristik/native-bridge-plugins/blob/72fda6d0/docs/nb2-issuer-guide.md -->

---

<!-- _class: small -->

## ERC20 · issuer and wallet integration

- **Token contract.** For either issuer template the wallet requires `minCredit` to equal the requested amount. The vault measures the credit and checks the sender’s debit. Payout requires the exact vault debit and recipient credit.
- **Receipt rule v2.** A transaction emitting a protected bridge event must fit its entire canonical receipt in **4,083 bytes**, including other logs. The factory registers each new vault and recovery contract for this rule. Before burning, the wallet checks the allowed payout logs.
- **Recovery profiles.** The [single-operation profile](https://pos.staging.unicity.network/release/issuer-network.json) covers one history operation per `Run`. The [batch profile](https://pos.staging.unicity.network/release/issuer-network-batches.json) measures up to 16. Both use recovery settlement with zero ordinary attempts. Proof size and payer funding can lower capacity.

```ts
const bridge = await NativeBridgeV2.open(erc20Options); // includes the verified activation and profile
const { intent } = await bridge.planDeposit(requested, ownerKey, requested); // exact credit
await bridge.submitDeposit(intent, evmSigner);          // sets the allowance and deposits the tokens
await bridge.collectDepositProof(intent);
const token = await bridge.mint(intent);
const r = await bridge.planReturn(token, recipient, payer, { admission });
await bridge.burn(r.returnId, owner, admission, recipient);
```

<!-- Speaker: The issuer CLI checks the measured recovery path before a new burn. The payer still needs test UCT for EVM gas. The unrestricted host-chain receipt design remains open under bft-core #1412.
https://github.com/ristik/unicity-pos-contracts/blob/e54a0225/src/nb2/erc20/ERC20BridgeVault.sol
https://github.com/ristik/native-bridge-plugins/blob/72fda6d0/packages/native-bridge-plugin/src/nb2/bridge.ts
https://github.com/ristik/ureth/blob/28fdd458/crates/unicity/execution/src/bridge_receipts.rs -->

---

<!-- _class: small -->

## Wallet developer manual (summary)

```ts
import { NativeBridgeV2, deriveBridgeKey, HttpJsonRpc, SdkAggregator } from '@unicitylabs/native-bridge-plugin/nb2';

const aggregatorUrl = new URL('/aggregator', network.rpc_url).href;
const bridge = await NativeBridgeV2.open({
  pins, trust,                                   // verified deployment and signed UTB history
  rpc: new HttpJsonRpc(network.rpc_url), aggregator: new SdkAggregator(aggregatorUrl),
  journal: store, bridgeKey: deriveBridgeKey(seed), backup, refreshTrust, trustFreshnessMs: 900_000,
});

const plan = await bridge.planDeposit(100n, ownerKey);   await bridge.submitDeposit(plan.intent, evmSigner);
await bridge.collectDepositProof(plan.intent);           const token = await bridge.mint(plan.intent);
const parts = await bridge.split(token, owner, [{ ownerKey, amount: 60n }, { ownerKey, amount: 40n }]);
const r = await bridge.planReturn(parts[1], evmRecipient, payer, { admission });
await bridge.burn(r.returnId, owner, admission, evmRecipient);
```

- **Deployment.** Verify the [release](https://pos.staging.unicity.network/release/nb2-release.json) and genesis entry ID. Use the [network API](https://pos.staging.unicity.network/api/network) for the scoped RPC and `/aggregator` on the same host. The example uses base units.
- **Recovery.** Persist the seed, intent counter, journal, tokens and private return backup. Reconcile pending receipts before resubmitting. The payer policy must cover the measured route.
- **Trust.** Refresh signed history on startup, after 15 minutes or for a missing epoch. Check the epoch interval and weighted quorum. The paired RPC supplies the canonical child for mint and receipt checks.
- **References.** [Wallet guide](https://github.com/ristik/native-bridge-plugins/blob/72fda6d0/docs/nb2-wallet-guide.md) · [CLI wallet](https://github.com/ristik/native-bridge-plugins/blob/72fda6d0/wallet/nb2-wallet.ts). Use the [regen12 wallet inventory](https://pos.staging.unicity.network/release/wallet/index.json) in place of the older example pins.

---

<!-- _class: small -->

## Native vs bridging to an external EVM chain

| | Native (enshrined EVM) | External EVM chain (unicity-bridge) |
|---|---|---|
| Execution authority | Same stake-elected logical validators | Source chain’s own consensus |
| Into Unicity | Certified EVM receipt and child-block check | Verify the lock event after the configured confirmations |
| Out of Unicity | Contracts and precompiles verify the return | Vault verifies an SP1 Groth16 batch proof |
| Validator rotation | Signed UTB history and SealRegistry | Vault administrator updates allowed trust-base hashes |
| Double payment | Check sealed segments and current payments | Advance the spent-nullifier tree root |
| Submission | Wallet or another payer submits the evidence | Return service batches burns and relays the proof |

The external bridge targets **EVM chains only**. It uses a BN254 Groth16 proof. The BLS12-381 wrap is deferred pending SP1 support ([unicity-bridge #50](https://github.com/unicitynetwork/unicity-bridge/issues/50)).

---

<!-- _class: small -->

## Tested limits (one server, one operator)

| Test or configured limit | Result |
|---|---|
| **16, 32, 64, 96 and 112 Consensus validators** | All controls passed in the [loopback experiment](https://github.com/ristik/bft-core/issues/982) with a simulated shard. |
| **128 Consensus validators** | Four of seven baseline runs passed all controls. Certification stopped with 85 online in all seven. Progress with 86 and resumption after restart were unreliable. |
| 16-seat PoS test | A private deployment acknowledged 16 members and completed recovery ([#1215](https://github.com/ristik/bft-core/issues/1215)). The profile allows 20 live identities and one lot per identity generation. |
| Unequal weights | In a [private revision 4 run](https://github.com/ristik/bft-core/issues/1511), six members of weight 1 and one of weight 2 formed a committee. Consensus quorum was 6 of 8 by weight. |
| Registry gas | The [election test](https://github.com/ristik/bft-core/blob/d8c5ea343/deploy/testnet/measurements/vr-hook-pos16-standing-independent.json) required 15,747,848 gas. The [live profile](https://pos.staging.unicity.network/release/b1-profile.json) reserves 19,760,140 for election within 172,948,484 system gas. |
| NB2 v1.1 return | The [release](https://pos.staging.unicity.network/release/nb2-release.json) limits each call to 24 million gas and 393,216 bytes of calldata. Larger claims may use multiple calls. |
| Regen12 private test | At two transfers per second, adjacent EVM headers were 8 s apart at both handoffs. All 4,669 acknowledged transfers from the second sender finalized. |
| Public cutover | A fresh container restored checkpoint 213 and reached finalized block 1,334. A separate seatless follower joined at epoch 3 and followed through epoch 6. |

These measurements cover specific runs. Multi-host timing remains open ([#974](https://github.com/ristik/bft-core/issues/974)).

---

<!-- _class: small -->

## Fixes and improvements on top of upstream

**Correctness and liveness**
- **Upstream BFT Core** retained the block of a timed-out round ([#27](https://github.com/unicitynetwork/bft-core/pull/27)), checked recovery against committed state, configuration and responses, and tightened certificate checks ([#48](https://github.com/unicitynetwork/bft-core/pull/48), [#50](https://github.com/unicitynetwork/bft-core/pull/50), [#51](https://github.com/unicitynetwork/bft-core/pull/51)).
- The **PoS integration branch** fixed a leader that failed to propose after receiving a timeout certificate in a vote ([#1210](https://github.com/ristik/bft-core/pull/1210)). Leaders persist proposal decisions across restarts ([#1250](https://github.com/ristik/bft-core/pull/1250)).
- **Regen12** retries handoff witness reads when the local EVM node has yet to expose the certified block ([#1700](https://github.com/ristik/bft-core/pull/1700)). Checkpoint restore and archive publication fixes cover [#1688](https://github.com/ristik/bft-core/issues/1688) and [#1687](https://github.com/ristik/bft-core/issues/1687).

**Performance and robustness**
- The integration branch caches verified timeout messages and certificates ([#984](https://github.com/ristik/bft-core/pull/984), [#992](https://github.com/ristik/bft-core/pull/992)). At 128 validators, the certificate cache served 78–99% of checks. The experiment showed no reliable gain in the pass rate.
- Upstream aggregator-go checks peer admission and authentication before updating liveness, bounds catch-up work and signals capacity overload with HTTP 503 and `Retry-After` ([#246](https://github.com/unicitynetwork/aggregator-go/pull/246), [#262](https://github.com/unicitynetwork/aggregator-go/pull/262)).

**Protocol and format** · Upstream BFT Core merged UC consolidation ([#35](https://github.com/unicitynetwork/bft-core/pull/35)). UTB v2 supports weighted verification by signing epoch.

| Merged UTB v2 changes | [Go types #20](https://github.com/unicitynetwork/bft-go-base/pull/20) · [Aggregator #273](https://github.com/unicitynetwork/aggregator-go/pull/273) · [JS #206](https://github.com/unicitynetwork/state-transition-sdk-js/pull/206) · [Rust #73](https://github.com/unicitynetwork/state-transition-sdk-rust/pull/73) · [Java #101](https://github.com/unicitynetwork/state-transition-sdk-java/pull/101) |
|---|---|

---

<!-- _class: small -->

## Maturity: where we are, and what's left

| Area | Merged or demonstrated | Next | Later |
|---|---|---|---|
| **PoS** | Regen12 uses standing consent. A private trial demonstrated unequal weights and retirement ([#1511](https://github.com/ristik/bft-core/issues/1511)). | Decide stake-locking terms with final tokenomics | Independent audit |
| **Registry and handoff** | Weighted readiness, UTB endorsements after finality and recovery to the prior assignment | Handoff retry timing [#1660](https://github.com/ristik/bft-core/issues/1660) | Committee repair [#1559](https://github.com/ristik/bft-core/issues/1559) |
| **PoA** | Foundation admission, exit and recovery ([#1226](https://github.com/ristik/bft-core/issues/1226)) | — | Same-network switch to PoS [#1165](https://github.com/ristik/bft-core/issues/1165) |
| **Live configuration** | Scheduled rules govern execution, transaction admission and RPC (ureth [#114](https://github.com/ristik/ureth/pull/114), [#115](https://github.com/ristik/ureth/pull/115)) | — | Partition retirement [#1166](https://github.com/ristik/bft-core/issues/1166) |
| **Operators** | Verified snapshot startup, voting for eligible validators and a seatless follower | Multi-host timing [#974](https://github.com/ristik/bft-core/issues/974) | Separate root signing authority postponed [#1696](https://github.com/ristik/bft-core/issues/1696) |
| **NB2 v1.1** | Public test UCT and two ERC20 templates | Recovery qualification [#1269](https://github.com/ristik/bft-core/issues/1269) | Bind the release to the UTB [#1282](https://github.com/ristik/bft-core/issues/1282) |
| **Consensus and clients** | Signed checkpoint commitments and epoch-specific seal verification | — | Link historical bridge claims to trusted checkpoints [#1702](https://github.com/ristik/bft-core/issues/1702) |

**Test value only.** A reset creates a new network. The public release does not authorize real funds.

---

<!-- _class: lead -->

# Demo 1: assets

Faucet → deposit → mint → split → transfer to tab B → verify → burn → redeem

Check the recipient and payer budget before burning. Save the private return backup. The wallet verifies the token with signed history and checks the deposit against the paired RPC.

If the proof exceeds the ordinary limits, follow the continuation transactions, any required proofs of non-payment and the final payout.

---

<!-- _class: lead -->

# Demo 2 · A fifth PoS validator on regen12

Open the [PoS visualizer](https://pos.staging.unicity.network/demo/pos.html). A validator restored from a checkpoint registers its standing consent and delegation, then bonds **100 test UCT**.

**19 December 2026 rehearsal · UTC**

11:21:35 — We started `join --yes`. By 11:22:07 the bond was in place. Four validators still held the seats.

11:30:23 — **We first saw seat 5 active after 8m48s.** The Consensus quorum rose from **3 of 4 to 4 of 5**. Both the root quorum certificate and the EVM block certificate included the new validator’s signature.

After the exit request, the next handoff restored four seats. The validator reclaimed **100 test UCT** after maturity and verified it was safe to stop.

[Presenter’s script](https://github.com/ristik/unicity-pos-demo/blob/main/demo/add-validator.md)

<!-- Speaker: Start checkpoint catch-up and fund the payee with 200 test UCT before the talk. Show Identities and Election, then Committee now and the signed trust-base history. Check membership and match the node’s root ID to a committed quorum certificate and lastSignedUC. The 8m48s interval ended at the first seat observation at epoch 140. The command returned at 11:30:39 after 9m04s. Election timing depends on the 20-minute cadence and certified progress.
The candidate stayed through epoch 141. Exit confirmed at 11:51:24, exclusion followed at 12:11:18 and withdrawal completed at 13:20:02. Show these recorded times during the talk and complete retirement offstage. The rehearsal used the original image with a cached checkpoint and node restarts after exclusion. The refreshed image was verified separately. -->

---

<!-- _paginate: false -->

# Questions

[Demo repository](https://github.com/ristik/unicity-pos-demo) · [Wallet guide](https://github.com/ristik/native-bridge-plugins/blob/main/docs/nb2-wallet-guide.md) · [Live release manifest](https://pos.staging.unicity.network/release/manifest.json)
