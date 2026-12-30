/**
 * The PoS read surface: every view the visualizer calls, with its Solidity signature and named outputs, as deployed at contracts
 * 7be725373 (src/p85/IP85.sol, CustodyStorage.sol, StakeCustody.sol, ElectionPolicy.sol, EligibilityReader.sol, GovernanceParams.sol,
 * RewardPool.sol, Evidence.sol; src/SealRegistry.sol). Public struct getters return their static members flat; a function returning a
 * struct with a dynamic member returns one tuple.
 */
export interface Fn {
  /** the contract role, for the explain drawer */
  contract: Role;
  sig: string;
  out: string;
  /** immutable once read (cached for the page's lifetime); per-argument for keyed views */
  immutable?: boolean;
  /** the source line, for the explain drawer */
  src?: string;
  /** an upper bound on the reply; such a reply must also have exactly the declared layout */
  maxBytes?: number;
}

export type Role = 'registry' | 'custody' | 'election' | 'reader' | 'evidence' | 'governance' | 'rewardPool' | 'vr' | 'poa' | 'multisig';

const POLICY = 'uint16 penaltyBps,uint16 lifetimeCapBps,uint16 bountyBps,uint128 bountyCap,uint64 evidenceWindow,uint64 suffixEvidenceWindow,uint64 holdNormal,uint64 holdSuffix,uint64 holdRetirement,uint64 timeFloor';

const MEMBER = 'uint64 id,uint64 generation,uint64 weight,uint64 rawWeight,bytes32 rootNodeWord,bytes32 rootKeyHash,bytes32 evmNodeWord,bytes32 evmKeyHash,address payee,bytes32 exposureDigest';
const BINDING = 'bytes32 rootNodeWord,bytes32 rootKeyHash,bytes32 evmNodeWord,bytes32 evmKeyHash,address payee,string rootNodeID,bytes rootKey,string evmNodeID,bytes evmKey';
const FEES = 'uint64 baseFeeFloor,uint64 changeDenominator,address feeCollector';

const f = (contract: Role, sig: string, out: string, extra: Partial<Fn> = {}): Fn => ({ contract, sig, out, ...extra });

// Measured validator service: the structs of the registry's read views (contracts edc51f19: src/p85/quality/QualityTypes.sol, src/vr/Quality.sol)
const Q_CLOCK = 'uint64 progress,uint64 ucTime';
const Q_INTERVAL = 'uint64 rounds,uint64 ucSeconds';
const Q_RATE = 'uint16 num,uint16 den';
const Q_POSITION = 'uint64 blockNumber,uint64 counter';
const Q_SEAT = 'uint64 id,uint64 generation,uint64 weight,uint64 rawWeight,bytes32 rootNodeWord,bytes32 rootKeyHash,bytes32 evmNodeWord,bytes32 evmKeyHash,address payee,bytes32 exposureDigest,uint256 principal';
const Q_ROW = 'uint16 inclusions,uint16 lowerNum,uint16 lowerDen,uint16 upperNum,uint16 upperDen,uint8 rootTurns,uint8 rootSuccesses,uint32 nextCollectorWeight,uint8 evmTurns,uint8 evmSuccesses';
const Q_CLASSES = 'uint16 healthy,uint16 poor,uint16 unmeasured,uint16 silent,uint16 poorVotes,uint16 poorRoot,uint16 poorEvm';
const Q_ASSESSMENT = `uint64 attempt,bytes32 resultId,bytes32 predecessor,(${Q_CLOCK}) evaluatedAt,uint32 policyId,bytes32 policyDigest,bytes32 evidenceDigest,bytes32 queueDigest,uint8 mode,uint8 outcome,uint8 reason,(${Q_CLASSES}) classes,uint8[] departures`;
const Q_EVIDENCE = `bytes32 origin,bytes32 trHash,bytes32 statHash,uint64 authorizedRound,uint8 profile,uint64 rootEpoch,uint64 shardEpoch,uint64 observationRound,bytes32 assignmentDigest,uint8 n,uint16 samples,uint64 collectorWeight,uint16 counted,(${Q_ROW})[] rows`;
const Q_OFFER = `uint64 id,uint64 generation,uint256 principal,bytes32 bindingRef,bytes32 consentDigest,bytes32 lotsDigest,(${Q_POSITION}) completeAt,bool eligible,bool exitPending,(${Q_POSITION}) exitAt,uint64 removals,uint256 eligibleProgress,uint256 eligibleTime,bool deferNext`;
const Q_CHANGE_REF = 'uint64 changeId,uint64 id,uint64 scheduledAt,uint64 scheduledTime,bytes32 payloadHash';
const Q_QUEUE = `(${Q_OFFER})[] offers,(${Q_CHANGE_REF})[] removals,uint16 excluded,uint16 underbonded`;
const Q_POLICY_OUT = `uint32 policyId,bytes32 moduleTag,bytes32 economicDigest,uint8 profile,uint8 turns,uint8 collectorMin,uint8 turnMin,uint8 horizonFactor,uint8 gapFactor,uint8 gapOffset,(${Q_INTERVAL}) regular,(${Q_INTERVAL}) emergencyMin,uint8 minSeats,uint8 maxSeats,uint8 maxOffers,uint8 maxLots,uint128 bondUnit,uint128 minBond,uint128 maxVotingStake,uint64 maxVotes,(${Q_RATE}) shareCap,(${Q_RATE}) poorRate,(${Q_RATE}) healthyRate,(${Q_RATE}) turnover,uint8 otherPoorMax,(${Q_RATE}) routineDistance,(${Q_RATE}) repairDistance,uint8 firstExclusion,uint8 maxExclusion,uint8 newcomerDeferral`;

export const FN = {
  // SealRegistry (fixed address): the authenticated root clock and record log
  progress: f('registry', 'progress()', 'uint64', { src: 'SealRegistry.sol:531' }),
  ucTime: f('registry', 'ucTime()', 'uint64', { src: 'SealRegistry.sol:537' }),
  recordCount: f('registry', 'recordCount()', 'uint64', { src: 'SealRegistry.sol:497' }),
  recordAt: f('registry', 'recordAt(uint64)', '(uint64 index,bytes32 recordID,bytes32 predecessor,uint8 kind,uint64 progress,uint64 ucTime,bytes data) r', { immutable: true, src: 'SealRegistry.sol:509' }),

  // StakeCustody
  nextStakingID: f('custody', 'nextStakingID()', 'uint64', { src: 'CustodyStorage.sol:228 (the last id issued)' }),
  lastAckedAssignment: f('custody', 'lastAckedAssignment()', 'bytes32', { src: 'CustodyStorage.sol:230' }),
  recordCursor: f('custody', 'recordCursor()', 'uint64', { src: 'CustodyStorage.sol:232' }),
  bondUnit: f('custody', 'bondUnit()', 'uint128', { immutable: true }),
  minBond: f('custody', 'minBond()', 'uint128', { immutable: true }),
  limits: f('custody', 'limits()', 'uint32 vMax,uint32 lMax,uint32 rMax,uint32 maxBatch', { immutable: true, src: 'P85Types.sol:21' }),
  totalFree: f('custody', 'totalFree()', 'uint256'),
  totalEncumbered: f('custody', 'totalEncumbered()', 'uint256'),
  totalDraining: f('custody', 'totalDraining()', 'uint256'),
  positions: f('custody', 'positions(uint64)', 'address owner,address withdrawal,bytes32 rootKeyHash,bytes32 stagedRootKeyHash,uint64 generation,uint64 roleNonce,uint32 openLots,uint32 lotCount,bool retirementRequested', { src: 'IP85.sol:41' }),
  generationLots: f('custody', 'generationLots(uint64,uint64)', 'uint256[]', { src: 'StakeCustody.sol:765' }),
  lots: f('custody', 'lots(uint256)', 'uint64 id,uint64 generation,uint128 initial,uint128 remaining,uint128 penalized,uint8 category,uint16 capBps,uint32 refCount,uint64 holdRetirement,uint64 timeFloor,uint64 holdUntil,uint64 evidenceUntil,uint64 timeUntil', { src: 'CustodyStorage.sol:177' }),
  retirements: f('custody', 'retirements(uint64,uint64)', 'bool imported,uint64 pRet,uint64 tRet', { src: 'CustodyStorage.sol:207' }),
  assignments: f('custody', 'assignments(bytes32)', 'uint8 state,bytes32 lineage,uint64 rootEpoch,uint64 evmEpoch,uint64 offset,uint64 firstRound,bool offsetSet,bool hKnown,uint64 hRound,bool closed,uint64 pClose,uint64 tClose,bytes32 closureKey,bytes32 exposureDigest,bytes32 keyDigest,uint32 policyID', { src: 'IP85.sol:70' }),
  assignmentSeatCount: f('custody', 'assignmentSeatCount(bytes32)', 'uint256', { immutable: true, src: 'StakeCustody.assignmentSeatCount' }),
  assignmentSeat: f('custody', 'assignmentSeat(bytes32,uint256)', '((uint64 id,uint64 generation,bytes32 rootNode,bytes32 rootKeyHash,bytes32 evmNode,bytes32 evmKeyHash,address payee) binding,uint64 weight,uint64 rawWeight,bytes32 bindingHash,bytes32 exposureID,bytes32 memberDigest,uint256 lotID) seat', { immutable: true, src: 'StakeCustody.assignmentSeat' }),
  assignmentExposures: f('custody', 'assignmentExposures(bytes32)', 'bytes32[]', { immutable: true, src: 'StakeCustody.sol:778' }),
  exposures: f('custody', 'exposures(bytes32)', 'bytes32 assignmentID,uint64 id,uint64 generation,uint64 weight,uint64 rawWeight,bytes32 rootKeyHash,bytes32 evmKeyHash,address operatorPayee,bool referencesReleased,uint32 sessionLocks', { src: 'IP85.sol:55' }),
  keyOwner: f('custody', 'keyOwner(bytes32)', 'uint64 id,uint8 role', { src: 'StakeCustody.sol:769' }),

  // ElectionPolicy
  params: f('election', 'params()', 'uint32 nMin,uint32 nTarget,uint32 nMax,uint64 maxM,uint64 distNum,uint64 distDen,uint64 cadenceRounds,uint64 cadenceSeconds', { immutable: true, src: 'P85Types.sol:30' }),
  thresholds: f('election', 'thresholds()', 'uint256 progress,uint256 ucTime', { src: 'ElectionPolicy.sol:450' }),
  anchorProgress: f('election', 'anchorProgress()', 'uint64'),
  anchorTime: f('election', 'anchorTime()', 'uint64'),
  attemptCursor: f('election', 'attemptCursor()', 'uint64'),
  openResult: f('election', 'openResult()', 'bytes32', { src: 'ElectionPolicy.sol:224' }),
  lastAttemptResult: f('election', 'lastAttemptResult()', 'bytes32', { src: 'ElectionPolicy.sol:238' }),
  liveCount: f('election', 'liveCount()', 'uint32'),
  isIndexed: f('election', 'isIndexed(uint64)', 'bool'),
  delegation: f('election', 'delegation(uint64,uint64)', '(bytes32 rootNodeID,bytes rootKey,bytes32 evmNodeID,bytes evmKey,address operatorPayee) binding,bytes32 bindingHash,uint64 nextNonce', { src: 'ElectionPolicy.sol:965' }),
  result: f('election', 'result(bytes32)', 'uint8 state,uint8 reason,uint64 attempt,uint64 progress,uint64 ucTime,uint32 policyID,bytes32 origin,bytes32 predecessor,bytes32 assignmentID,bytes32 snapshotDigest', { src: 'ElectionPolicy.sol:957' }),
  frozenMembers: f('election', 'frozenMembers(bytes32)', '(uint64 id,uint64 generation,uint64 weight,uint64 raw,bytes32 bindingHash)[]', { immutable: true, src: 'ElectionPolicy.sol:961' }),
  publication: f('election', 'publication(bytes32)', 'bytes32 primaryHash,bytes32 kCommit,bytes32 incumbent,bytes32 incumbentExposureDigest,bytes32 incumbentKeyDigest,bytes32 policyDigest,bytes32 contractsDigest,bytes32 snapshotDigest,bytes32 assignmentID,bytes32 popSetDigest,bool published,uint32 popCount,uint64 attempt,bool lost', { src: 'ElectionPolicy.sol:930' }),
  policySource: f('election', 'policySource()', 'address', { immutable: true }),
  reader: f('election', 'reader()', 'address', { immutable: true }),
  evidence: f('election', 'evidence()', 'address', { immutable: true }),
  vMax: f('election', 'vMax()', 'uint32', { immutable: true }),

  // EligibilityReader (stateless)
  committed: f('reader', 'committed(bytes32)', '(uint64 id,bytes32 binding,uint64 weight)[]', { src: 'EligibilityReader.sol:126' }),

  // Evidence
  excluded: f('evidence', 'excluded(uint64)', 'bool', { src: 'Evidence.sol:485' }),

  // GovernanceParams (the policy source)
  policy: f('governance', 'policy()', `(${POLICY}) p`, { src: 'GovernanceParams.sol:114' }),
  currentPolicyID: f('governance', 'currentPolicyID()', 'uint32'),
  currentRewardRate: f('governance', 'currentRewardRate()', 'uint128', { src: 'GovernanceParams.sol:132' }),
  pending: f('governance', 'pending()', `uint8 state,uint64 nonce,bytes32 predecessor,(${POLICY}) policy,uint128 rewardRate,uint64 notBeforeProgress,uint64 notBeforeTime`, { src: 'GovernanceParams.sol:140' }),
  DELAY_ROUNDS: f('governance', 'DELAY_ROUNDS()', 'uint64', { immutable: true }),
  DELAY_SECONDS: f('governance', 'DELAY_SECONDS()', 'uint64', { immutable: true }),

  // RewardPool
  rpAvailable: f('rewardPool', 'available()', 'uint256'),
  rpTotalCredits: f('rewardPool', 'totalCredits()', 'uint256'),
  rpNextStart: f('rewardPool', 'nextStart()', 'uint64'),

  // ValidatorRegistry (VR, 0xff..03; contracts src/vr/VRTypes.sol, ValidatorRegistry.sol, VRGovernanceFacet.sol)
  vrCommittee: f('vr', 'committee()', `(${MEMBER})[]`, { src: 'ValidatorRegistry.sol:527' }),
  vrOpenOutput: f('vr', 'openOutput()', 'bytes32', { src: 'VRGovernanceFacet.sol:316' }),
  vrLastAcked: f('vr', 'lastAcked()', 'bytes32', { src: 'VRGovernanceFacet.sol:320' }),
  vrHealth: f('vr', 'health()', 'uint8', { src: 'VRGovernanceFacet.sol:328' }),
  vrRecordCursor: f('vr', 'recordCursor()', 'uint64', { src: 'ValidatorRegistry.sol:306' }),
  vrActiveModule: f('vr', 'activeModule()', '(address module,bytes32 codeHash,(bytes32 moduleTag,uint32 capabilities,uint64 maxElectionInterval,uint64[8] gasBounds,address liabilityHolder,bytes32 liabilityHolderCodeHash) meta,uint8 health,bool workPending,uint64 workSince,uint64 stallDeadline)', { src: 'VRGovernanceFacet.sol:332' }),
  vrConfig: f('vr', 'config()', `(bytes32 network,address governor,uint32 nMin,uint32 nTarget,uint32 nMax,uint32 vMax,uint32 lMax,uint32 rMax,uint32 maxBatch,(${FEES}) feesPrevious,(${FEES}) feesCurrent,uint64 feesEffectiveBlock,uint64 delayRounds,uint64 delaySeconds,uint64 knownRootEpoch,uint64 epochStartProgress,uint64 maxGas,uint64 systemGas,uint64 continuityMaxM,uint64 continuityDistNum,uint64 continuityDistDen)`, { src: 'VRGovernanceFacet.sol:351' }),
  vrIdentity: f('vr', 'identity(uint64)', `(address owner,uint64 generation,bytes32 currentRef,bytes32 stagedRef,uint64 bindingNonce,uint64 registrationNonce,(${BINDING}) current,(${BINDING}) staged,bytes endpoints)`, { src: 'VRGovernanceFacet.sol:260' }),
  vrPendingChanges: f('vr', 'pendingChanges()', 'uint64[]', { src: 'VRGovernanceFacet.sol:312' }),
  vrChange: f('vr', 'change(uint64)', '(uint8 kind,uint8 state,uint8 rejectReason,uint64 notBeforeProgress,uint64 notBeforeTime,uint64 activeRootEpoch,uint64 scheduledAt,bytes32 payloadHash,bytes32 boundTo,bytes payload)', { src: 'VRGovernanceFacet.sol:296' }),
  vrOutput: f('vr', 'output(bytes32)', `(uint8 state,uint64 attempt,uint64 reservedProgress,uint64 expiresAtProgress,bytes32 predecessor,address sourceModule,bool native,bytes32 moduleTag,bytes32 membersDigest,bytes32 kDigest,bytes32 changesDigest,bytes32 snapshotDigest,bytes32 policyDigest,bytes32 outputCommit,uint8 invalidReason,uint64 invalidAtProgress,(${MEMBER})[] members,uint64[] changes)`, { src: 'ValidatorRegistry.sol:500' }),
  vrHolderCount: f('vr', 'holderCount()', 'uint8', { src: 'VRGovernanceFacet.sol:401' }),
  vrHolderAt: f('vr', 'holderAt(uint8)', '(address holder,bytes32 holderCodeHash,address module,uint64 registeredEpoch)', { src: 'VRGovernanceFacet.sol:405' }),
  vrActivationCount: f('vr', 'activationCount()', 'uint32', { src: 'VRGovernanceFacet.sol:389' }),
  vrActivationAt: f('vr', 'activationAt(uint32)', '(bytes32 ruleId,bytes32 releaseDigest,uint64 rootEpoch,uint64 notBeforeUcTime,uint8 state,uint64 changeId)', { src: 'VRGovernanceFacet.sol:393' }),

  // PoaElection (the active module under PoA; src/vr/poa/PoaElection.sol)
  poaStatus: f('poa', 'status(uint64)', 'uint8 state,uint64 sinceProgress', { src: 'PoaElection.sol:216' }),
  poaMembers: f('poa', 'members()', 'uint64[]', { src: 'PoaElection.sol:222' }),
  poaQueue: f('poa', 'queue()', 'uint64[]', { src: 'PoaElection.sol:226' }),
  poaParkPeriod: f('poa', 'PARK_PERIOD()', 'uint64', { immutable: true, src: 'PoaElection.sol:63' }),

  // FoundationMultisig (VR's governor under PoA; src/vr/FoundationMultisig.sol)
  msSigners: f('multisig', 'signers()', 'address[5]', { src: 'FoundationMultisig.sol:54' }),
  msNextSigners: f('multisig', 'nextSigners()', 'address[5]', { src: 'FoundationMultisig.sol:58' }),
  msNonce: f('multisig', 'nonce()', 'uint64', { src: 'FoundationMultisig.sol:41' }),
  msSignersPending: f('multisig', 'signersPending()', 'bool', { src: 'FoundationMultisig.sol:43' }),
  msNotBeforeProgress: f('multisig', 'nextNotBeforeProgress()', 'uint64', { src: 'FoundationMultisig.sol:44' }),
  msNotBeforeTime: f('multisig', 'nextNotBeforeTime()', 'uint64', { src: 'FoundationMultisig.sol:45' }),

  // ValidatorRegistry: measured validator service
  vrQualityStatus: f('vr', 'qualityStatus()', `uint8 health,bool operational,bool caughtUp,bool acknowledged,bytes32 acknowledgedDigest,bytes32 openOutput,bytes32 pendingPair,(${Q_CLOCK}) nowClock,(${Q_CLOCK}) lastAck,(${Q_CLOCK}) lastAttempt,uint256 dueProgress,uint256 dueTime,(${Q_INTERVAL}) regular,(${Q_INTERVAL}) emergencyMin,uint32 policyId,bytes32 policyDigest`, { src: 'QualityGateFacet.sol', maxBytes: 21 * 32 }),
  vrQualityPolicy: f('vr', 'qualityPolicy()', Q_POLICY_OUT, { src: 'QualityActionFacet.sol', maxBytes: 38 * 32 }),
  vrQualityAssignment: f('vr', 'qualityAssignment()', `bytes32 assignmentId,uint64 rootEpoch,uint64 shardEpoch,bytes32 assignmentDigest,(${Q_SEAT})[] seats`, { src: 'QualityActionFacet.sol', maxBytes: (6 + 16 * 11) * 32 }),
  vrQualityQueue: f('vr', 'qualityQueue()', `(${Q_QUEUE})`, { src: 'QualityQueueFacet.sol', maxBytes: 32 * 1024 }),
  vrLastAssessment: f('vr', 'lastAssessment()', `bool exists,(${Q_ASSESSMENT}) assessment,(${Q_EVIDENCE}) evidence,(${Q_SEAT})[] evaluatedSeats,(${Q_QUEUE}) evaluatedQueue`, { src: 'QualityHistoryFacet.sol', maxBytes: 48 * 1024 }),

  // custody, reached through VR (the liability holder of the PoS generation)
  custodyElection: f('custody', 'election()', 'address', { src: 'CustodyStorage.sol:219' }),
} satisfies Record<string, Fn>;

export type FnName = keyof typeof FN;

/** ElectionPolicy.ResultState / Reason, RootRecord kinds, lot categories (P85Types.sol, ElectionPolicy.sol:106-124). */
export const RESULT_STATE = ['None', 'Reserved', 'NoCandidate', 'Acknowledged', 'Recovered', 'Closed'];
export const REASON = ['None', 'InvalidProfile', 'Cardinality', 'MembershipChurn', 'WeightChurn', 'ReferenceCapacity', 'ReservationRefused', 'InternalFailure'];
export const RECORD_KIND = ['None', 'SessionClosed', 'Ack', 'RecoveryAck', 'Closure', 'Retirement'];
export const LOT_CATEGORY = ['None', 'Free', 'Encumbered', 'Draining', 'Released'];
export const ASSIGNMENT_STATE = ['none', 'Reserved', 'Active', 'Aborted'];

/**
 * The roots order a RejectResult for a reserved result that is not prepared within this many ordinary progress rounds (bft-core
 * rootchain storage.ResultReservationLifetimeProgress; deploy/testnet/pos_reject.py LIFETIME). A root-side constant, not readable on chain.
 */
export const REJECT_AFTER_ROUNDS = 16384n;

// ---- the validator registry's codes (contracts src/vr/VRConstants.sol, schema v1 section 3) ---------------------------------------------------------
export const VR_OUTPUT_STATE = ['None', 'Reserved', 'Published', 'Invalidated', 'Rejected', 'Acknowledged', 'Recovered', 'Closed'];
export const VR_HEALTH = ['Healthy', 'Faulted', 'Stalled', 'Inconsistent'];
export const CHANGE_KIND = ['', 'SetModule', 'ModuleAction', 'SetGovernor', 'CommitteeLimits', 'FeeParams', 'ReplaceAggregatorValidators', 'AddPartition', 'UpdatePartition', 'ScheduleActivation', 'ForceRemove'];
export const CHANGE_STATE = ['None', 'Queued', 'Scheduled', 'Bound', 'Active', 'Rejected', 'Cancelled'];
export const ACTIVATION_STATE = ['', 'Active', 'Superseded', 'Latched'];
/** The payload field lists of each change kind (bft-core vrschema/changes.go ChangePayloadTypes/Fields). */
export const CHANGE_PAYLOAD: Record<number, string> = {
  1: 'address module,bytes32 codeHash,bytes initData', 2: 'address module,bytes action', 3: 'address governor,bytes32 codeHash',
  4: 'uint32 nMin,uint32 nTarget,uint32 nMax', 5: 'uint64 baseFeeFloor,uint64 changeDenominator,address feeCollector',
  6: 'uint32 partition,bytes shard,bytes32 expectedOldPdrHash,bytes successorPdr,bytes pops', 7: 'bytes pdr,bytes pops',
  8: 'uint32 partition,bytes shard,bytes32 expectedOldPdrHash,bytes successorPdr', 9: 'bytes32 ruleId,bytes32 releaseDigest,uint64 rootEpoch,uint64 notBeforeUcTime,string label',
  10: 'uint64 id',
};
/** PoaElection states (design 3.7.1) and ModuleAction actions. */
export const POA_STATE = ['None', 'Applied', 'Admitted', 'Joining', 'Active', 'ExitRequested', 'Removing', 'Leaving', 'Exited', 'Parked'];
export const POA_ACTION = ['', 'Admit', 'Remove', 'ConfirmExit'];
/** PoaElection.TAG = keccak256("unicity.vr.poa.v1"): what the active module's moduleTag is under PoA. */
export const POA_TAG = '0xbcaea3db6891e775ad29d518c8f60e5bd039e96222333877246cf89d5c77e3bd';
/** PosElectionAdapter.TAG = keccak256("unicity.vr.pos-p85.v1") (contracts src/vr/pos/PosElectionAdapter.sol): the PoS module's moduleTag. */
export const POS_TAG = '0xe6038c43e0e748df49e115a4d4eca9c44fc4da319ac4a33459ca9f2e67c18dd0';
/** VR's MIN_EPOCH_GAP: the progress that must pass since an epoch's first ordinary round before the next election is due (VRConstants.sol). */
export const MIN_EPOCH_GAP = 100n;
export const VR_ADDRESS = '0xff00000000000000000000000000000000000003';
