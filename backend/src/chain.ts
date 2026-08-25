import {
  CATEGORIES,
  CanaryCompiledContract,
  MAX_EMPLOYEES,
  canaryPrivateStateKey,
  categoryLabel,
  createCanaryPrivateState,
  FIELD_SIZES,
  ledger,
  type CanaryPrivateState,
  type DisclosureRecord,
  type Ledger,
  type ReportRecord,
} from '@canary/contract';
import type { MerkleTreePath } from '@midnight-ntwrk/compact-runtime';
import { findDeployedContract, type FoundContract } from '@midnight-ntwrk/midnight-js-contracts';
import type { Request, Response } from 'express';

import type { CanaryConfig } from './config.js';
import {
  authorCommitOf,
  commitmentOf,
  decodeFixed,
  encodeFixed,
  fromHex,
  nullifierOf,
  toHex,
} from './crypto.js';
import {
  classifyPrivateStateError,
  PrivateStateAccessError,
  type CanaryContract,
  type CanaryProviders,
} from './providers.js';
import { InsufficientFundsError, type CanaryWallet } from './wallet.js';

/** Public reads are cached this long. Writes always refetch. */
const READ_CACHE_MS = 5_000;

// ---------------------------------------------------------------------------
// Error model
// ---------------------------------------------------------------------------

export type ApiErrorCode =
  | 'NO_CONTRACT'
  | 'READ_ONLY'
  | 'WRONG_PERSONA'
  | 'VALIDATION'
  | 'NO_CREDENTIAL'
  | 'NOT_ENROLLED'
  | 'NOT_OWNER'
  | 'NULLIFIER_SPENT'
  | 'ROOT_MISMATCH'
  | 'STALE_INDEX'
  | 'TREE_FULL'
  | 'NO_SUCH_REPORT'
  | 'NOT_AUTHOR'
  | 'INSUFFICIENT_FUNDS'
  | 'PROOF_SERVER_DOWN'
  | 'INDEXER_DOWN'
  | 'PRIVATE_STATE'
  | 'CONFLICT'
  | 'INTERNAL';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly hint: string,
    cause?: unknown,
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'ApiError';
  }
}

const textOf = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

/**
 * Prints an error and, recursively, its `.cause` chain, each with its own
 * stack trace where available.
 *
 * Used only for the `INTERNAL` fallback in `toApiError`, whose hint promises
 * "See the agent log for the full error" - a promise the log must actually
 * keep. Everything else already returns a specific, actionable message to the
 * caller, so logging it too would just be noise on every expected 4xx.
 */
const logFullError = (label: string, error: unknown, depth = 0): void => {
  if (depth > 5) {
    return;
  }
  if (error instanceof Error) {
    console.error(depth === 0 ? label : `Caused by:`, error.stack ?? `${error.name}: ${error.message}`);
    const cause = (error as { cause?: unknown }).cause;
    if (cause !== undefined) {
      logFullError(label, cause, depth + 1);
    }
  } else {
    console.error(depth === 0 ? label : 'Caused by:', error);
  }
};

/**
 * Turn an SDK/circuit failure into something an operator can act on.
 *
 * The circuit's own assertion strings come back inside the error message, so
 * they are the most reliable thing to match against - they are defined in
 * canary.compact and nowhere else.
 */
export const toApiError = (error: unknown, faucetUrl: string): ApiError => {
  if (error instanceof ApiError) {
    return error;
  }
  if (error instanceof InsufficientFundsError) {
    return new ApiError(
      503,
      'INSUFFICIENT_FUNDS',
      'This agent cannot pay for the transaction: it has no DUST.',
      [
        `Request tNIGHT from the Preview faucet: ${faucetUrl}`,
        'Then wait - NIGHT does not pay fees. It has to be registered for DUST',
        'generation and DUST accrues over several minutes. Deploying or calling too',
        'soon after funding is the usual cause of this error.',
      ].join('\n'),
    );
  }
  if (error instanceof PrivateStateAccessError) {
    return new ApiError(500, 'PRIVATE_STATE', error.message, error.remediation);
  }

  const text = textOf(error);

  if (/already filed a report in this round/i.test(text)) {
    return new ApiError(
      409,
      'NULLIFIER_SPENT',
      'You have already filed a report in this reporting round.',
      'Your employer must advance the round before you can file again. Nothing about this attempt was published.',
    );
  }
  if (/Not enrolled/i.test(text)) {
    return new ApiError(
      403,
      'NOT_ENROLLED',
      'Your commitment is not in the enrolled set.',
      'Ask your employer to enrol your commitment, then try again.',
    );
  }
  if (/Merkle path does not match/i.test(text)) {
    return new ApiError(
      409,
      'ROOT_MISMATCH',
      'The enrolled set changed while your proof was being built.',
      'This is expected when an enrolment lands mid-submission. Simply try again; the agent rebuilds the path from current chain state each time.',
    );
  }
  if (/Stale enrolment index/i.test(text)) {
    return new ApiError(
      409,
      'STALE_INDEX',
      'Another enrolment landed first, so this one targeted the wrong index.',
      'Try again - the next attempt reads the current index from chain.',
    );
  }
  if (/Enrolled set is full/i.test(text)) {
    return new ApiError(
      409,
      'TREE_FULL',
      `This channel is full at ${MAX_EMPLOYEES} enrolled employees.`,
      'The Merkle tree depth is fixed at deployment. A larger channel needs a new deployment.',
    );
  }
  if (/Only the channel owner/i.test(text)) {
    return new ApiError(
      403,
      'NOT_OWNER',
      'This agent does not hold the owner key for this channel.',
      'Only the employer agent that deployed the contract can enrol or advance the round.',
    );
  }
  if (/No such report/i.test(text)) {
    return new ApiError(404, 'NO_SUCH_REPORT', 'No report with that id exists.', 'Check the report id on the public board.');
  }
  if (/not the author of this report/i.test(text)) {
    return new ApiError(
      403,
      'NOT_AUTHOR',
      'The credential in this agent did not write that report.',
      'Only the author can disclose authorship, and only from the agent instance holding their secret.',
    );
  }
  if (/must not be empty/i.test(text)) {
    return new ApiError(400, 'VALIDATION', text, 'Fill in the field and try again.');
  }
  if (/ECONNREFUSED.*6300|proof server|proofProvider|prove/i.test(text)) {
    return new ApiError(
      503,
      'PROOF_SERVER_DOWN',
      'The local proof server did not answer.',
      'Start it with `docker compose up -d proof-server` and retry.',
    );
  }
  if (/ECONNREFUSED|ENOTFOUND|fetch failed|indexer|graphql|timeout/i.test(text)) {
    return new ApiError(
      503,
      'INDEXER_DOWN',
      'Could not reach the Midnight Preview indexer.',
      'Check your network connection and https://indexer.preview.midnight.network. Data shown may be stale.',
    );
  }
  if (/conflict|state.*changed|invalid.*transcript|verifier/i.test(text)) {
    return new ApiError(
      409,
      'CONFLICT',
      'Somebody else changed the channel in the same block.',
      'Nothing was published. Try again - this is normal when two people act at once.',
    );
  }

  // Keep the original error as `cause` even though its text is already folded
  // into `message`: the raw error's own stack trace is where it was actually
  // thrown (e.g. deep inside an SDK call), which is far more useful for
  // debugging than this function's own stack.
  return new ApiError(500, 'INTERNAL', text, 'See the agent log for the full error.', error);
};

/** Failures that a fresh read of chain state can plausibly fix. */
const isRetryable = (error: ApiError): boolean =>
  error.code === 'ROOT_MISMATCH' || error.code === 'STALE_INDEX' || error.code === 'CONFLICT';

// ---------------------------------------------------------------------------
// View models
// ---------------------------------------------------------------------------

export type DisclosureView = {
  readonly id: number;
  readonly reportId: number;
  readonly audience: string;
  readonly identityPayload: string;
  readonly seq: number;
};

export type ReportView = {
  readonly id: number;
  readonly roundId: number;
  readonly category: number;
  readonly categoryLabel: string;
  readonly body: string;
  readonly authorCommit: string;
  readonly seq: number;
  readonly disclosures: readonly DisclosureView[];
};

export type EnrollmentView = {
  readonly leafIndex: number;
  readonly commitment: string;
  readonly duplicateOf: number | null;
};

export type ChannelView = {
  readonly contractAddress: string;
  readonly channelName: string;
  readonly owner: string;
  readonly roundId: number;
  readonly enrolledCount: number;
  readonly capacity: number;
  /** Current root of the enrolled-set Merkle tree, as a hex field element. */
  readonly merkleRoot: string;
  readonly reportCount: number;
  readonly disclosureCount: number;
  readonly networkId: string;
  readonly explorerUrl: string;
  readonly categories: typeof CATEGORIES;
};

const decodeReport = (record: ReportRecord): Omit<ReportView, 'disclosures'> => ({
  id: Number(record.id),
  roundId: Number(record.roundId),
  category: Number(record.category),
  categoryLabel: categoryLabel(Number(record.category)),
  body: decodeFixed(record.body),
  authorCommit: toHex(record.authorCommit),
  seq: Number(record.seq),
});

const decodeDisclosure = (record: DisclosureRecord): DisclosureView => ({
  id: Number(record.id),
  reportId: Number(record.reportId),
  audience: decodeFixed(record.audience),
  identityPayload: decodeFixed(record.identityPayload),
  seq: Number(record.seq),
});

// ---------------------------------------------------------------------------
// CanaryChain
// ---------------------------------------------------------------------------

/**
 * Everything this agent knows about the channel, and every write it can make.
 *
 * Reads are cached for at most 5 seconds so a browser polling the board does not
 * hammer the indexer. Writes never use the cache: a Merkle path or a leaf index
 * built from stale state produces a proof that fails on chain, which is both
 * slow and confusing, so it is always rebuilt from a fresh read.
 */
export class CanaryChain {
  private cache: { at: number; ledger: Ledger } | null = null;

  private constructor(
    private readonly config: CanaryConfig,
    private readonly providers: CanaryProviders,
    readonly wallet: CanaryWallet,
    private readonly contract: FoundContract<CanaryContract> | null,
  ) {}

  static async connect(
    config: CanaryConfig,
    providers: CanaryProviders,
    wallet: CanaryWallet,
  ): Promise<CanaryChain> {
    if (config.contractAddress === null) {
      return new CanaryChain(config, providers, wallet, null);
    }

    const initialPrivateState = await CanaryChain.loadOrCreatePrivateState(
      config,
      providers,
      config.contractAddress,
    );

    const contract = await findDeployedContract<CanaryContract>(providers, {
      contractAddress: config.contractAddress,
      compiledContract: CanaryCompiledContract,
      privateStateId: canaryPrivateStateKey,
      initialPrivateState,
    });

    return new CanaryChain(config, providers, wallet, contract);
  }

  get readOnly(): boolean {
    return this.contract === null;
  }

  get contractAddress(): string | null {
    return this.config.contractAddress;
  }

  private requireContract(): FoundContract<CanaryContract> {
    if (this.contract === null) {
      throw new ApiError(
        503,
        'NO_CONTRACT',
        'This agent is running in read-only mode: CONTRACT_ADDRESS is not set.',
        'Deploy with `pnpm deploy`, put the address from deployment.preview.json into CONTRACT_ADDRESS, and restart the agent.',
      );
    }
    return this.contract;
  }

  // -------------------------------------------------------------------------
  // Private state
  // -------------------------------------------------------------------------

  private static async loadOrCreatePrivateState(
    config: CanaryConfig,
    providers: CanaryProviders,
    contractAddress: string | null,
  ): Promise<CanaryPrivateState> {
    try {
      if (contractAddress !== null) {
        providers.privateStateProvider.setContractAddress(contractAddress);
      }
      const existing = await providers.privateStateProvider.get(canaryPrivateStateKey);
      return existing ?? createCanaryPrivateState(contractAddress ?? '');
    } catch (error) {
      // Deliberately does NOT fall back to a fresh empty state: see
      // PrivateStateAccessError.
      throw classifyPrivateStateError(error, config.privateStateDbPath);
    }
  }

  async privateState(): Promise<CanaryPrivateState> {
    return CanaryChain.loadOrCreatePrivateState(
      this.config,
      this.providers,
      this.config.contractAddress,
    );
  }

  async writePrivateState(next: CanaryPrivateState): Promise<void> {
    try {
      await this.providers.privateStateProvider.set(canaryPrivateStateKey, next);
    } catch (error) {
      throw classifyPrivateStateError(error, this.config.privateStateDbPath);
    }
  }

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  async ledgerState(options: { fresh?: boolean } = {}): Promise<Ledger> {
    const address = this.config.contractAddress;
    if (address === null) {
      throw new ApiError(
        503,
        'NO_CONTRACT',
        'This agent is running in read-only mode: CONTRACT_ADDRESS is not set.',
        'Deploy with `pnpm deploy` and set CONTRACT_ADDRESS.',
      );
    }

    const now = Date.now();
    if (!options.fresh && this.cache !== null && now - this.cache.at < READ_CACHE_MS) {
      return this.cache.ledger;
    }

    let state;
    try {
      state = await this.providers.publicDataProvider.queryContractState(address);
    } catch (error) {
      throw toApiError(error, this.config.profile.faucet);
    }

    if (state === null) {
      throw new ApiError(
        404,
        'NO_CONTRACT',
        `No contract found at ${address} on ${this.config.profile.name}.`,
        'Check CONTRACT_ADDRESS and NETWORK_PROFILE: an address from another network will never resolve here.',
      );
    }

    const decoded = ledger(state.data);
    this.cache = { at: now, ledger: decoded };
    return decoded;
  }

  async channel(): Promise<ChannelView> {
    const state = await this.ledgerState();
    const address = this.config.contractAddress as string;
    return {
      contractAddress: address,
      channelName: state.channelName,
      owner: toHex(state.owner),
      roundId: Number(state.roundId),
      enrolledCount: Number(state.nextLeafIndex),
      capacity: MAX_EMPLOYEES,
      merkleRoot: state.enrolled.root().field.toString(16),
      reportCount: Number(state.nextReportId),
      disclosureCount: Number(state.nextDisclosureId),
      networkId: this.config.profile.networkId,
      explorerUrl: this.config.profile.explorer(address),
      categories: CATEGORIES,
    };
  }

  async reports(): Promise<readonly ReportView[]> {
    const state = await this.ledgerState();

    const byReport = new Map<number, DisclosureView[]>();
    for (const [, record] of state.disclosures) {
      const view = decodeDisclosure(record);
      const list = byReport.get(view.reportId);
      if (list === undefined) {
        byReport.set(view.reportId, [view]);
      } else {
        list.push(view);
      }
    }

    const out: ReportView[] = [];
    for (const [, record] of state.reports) {
      const base = decodeReport(record);
      out.push({
        ...base,
        disclosures: (byReport.get(base.id) ?? []).sort((a, b) => a.id - b.id),
      });
    }
    return out.sort((a, b) => b.id - a.id);
  }

  async report(id: number): Promise<ReportView | null> {
    const all = await this.reports();
    return all.find((report) => report.id === id) ?? null;
  }

  async disclosures(audienceFilter?: string): Promise<readonly DisclosureView[]> {
    const state = await this.ledgerState();
    const out: DisclosureView[] = [];
    for (const [, record] of state.disclosures) {
      out.push(decodeDisclosure(record));
    }
    const needle = audienceFilter?.trim().toLowerCase();
    const filtered =
      needle === undefined || needle === ''
        ? out
        : out.filter((disclosure) => disclosure.audience.toLowerCase().includes(needle));
    return filtered.sort((a, b) => b.id - a.id);
  }

  /**
   * The enrolled commitments, rebuilt from `enrolledLeaves` on chain.
   *
   * This is the public copy that makes the channel auditable by anyone: it is
   * not read from any local cache of who was enrolled, because the whole claim
   * "you can verify this from public data alone" rests on it being derivable
   * from the ledger.
   */
  async enrollments(options: { fresh?: boolean } = {}): Promise<readonly EnrollmentView[]> {
    const state = await this.ledgerState(options);
    const rows: { leafIndex: number; commitment: string }[] = [];
    for (const [index, leaf] of state.enrolledLeaves) {
      rows.push({ leafIndex: Number(index), commitment: toHex(leaf) });
    }
    rows.sort((a, b) => a.leafIndex - b.leafIndex);

    const firstSeen = new Map<string, number>();
    return rows.map((row) => {
      const previous = firstSeen.get(row.commitment);
      if (previous === undefined) {
        firstSeen.set(row.commitment, row.leafIndex);
      }
      return { ...row, duplicateOf: previous ?? null };
    });
  }

  /**
   * Locate a commitment in the enrolled set by scanning chain state.
   *
   * Never cached and never read from private state: a stale leaf index produces
   * a Merkle path for someone else's leaf, and the resulting proof failure is
   * far harder to read than a fresh scan of at most 256 entries is expensive.
   */
  async leafIndexFor(commitmentHex: string, options: { fresh?: boolean } = {}): Promise<number | null> {
    const enrollments = await this.enrollments(options);
    const match = enrollments.find((entry) => entry.commitment === commitmentHex.toLowerCase());
    return match?.leafIndex ?? null;
  }

  /** Build a Merkle path against current chain state. */
  private async merklePathFor(
    commitment: Uint8Array,
  ): Promise<MerkleTreePath<Uint8Array>> {
    const commitmentHex = toHex(commitment);
    const state = await this.ledgerState({ fresh: true });
    const index = await this.leafIndexFor(commitmentHex, { fresh: false });
    if (index === null) {
      throw new ApiError(
        403,
        'NOT_ENROLLED',
        'Your commitment is not in the enrolled set.',
        `Ask your employer to enrol commitment ${commitmentHex}, then try again.`,
      );
    }
    return state.enrolled.pathForLeaf(BigInt(index), commitment);
  }

  async hasReportedThisRound(secret: Uint8Array): Promise<boolean> {
    const state = await this.ledgerState();
    return state.spentNullifiers.member(nullifierOf(secret, state.roundId));
  }

  // -------------------------------------------------------------------------
  // Writes
  // -------------------------------------------------------------------------

  /**
   * Run a write, and give it exactly one more chance against freshly read state.
   *
   * One retry, not a loop: the failures worth retrying are races with another
   * transaction in the same block, which clear immediately. Anything that fails
   * twice is a real problem and the operator should see it.
   */
  private async withRetry<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      const apiError = toApiError(error, this.config.profile.faucet);
      if (!isRetryable(apiError)) {
        throw apiError;
      }
      this.cache = null;
      try {
        return await action();
      } catch (retryError) {
        const retried = toApiError(retryError, this.config.profile.faucet);
        throw new ApiError(
          retried.status,
          retried.code,
          retried.message,
          `${retried.hint}\n\nCanary already retried once against fresh chain state. Nothing was published.`,
        );
      }
    }
  }

  async enroll(commitmentHex: string): Promise<{ txId: string; leafIndex: number }> {
    const contract = this.requireContract();
    const commitment = fromHex(commitmentHex);

    return this.withRetry(async () => {
      const state = await this.ledgerState({ fresh: true });
      const index = Number(state.nextLeafIndex);
      if (index >= MAX_EMPLOYEES) {
        throw new ApiError(
          409,
          'TREE_FULL',
          `This channel is full at ${MAX_EMPLOYEES} enrolled employees.`,
          'The Merkle tree depth is fixed at deployment; a larger channel needs a new deployment.',
        );
      }
      const result = await contract.callTx.enroll(commitment, BigInt(index));
      this.cache = null;
      return { txId: result.public.txId, leafIndex: index };
    });
  }

  async advanceRound(): Promise<{ txId: string; roundId: number }> {
    const contract = this.requireContract();
    return this.withRetry(async () => {
      const result = await contract.callTx.advanceRound();
      this.cache = null;
      const state = await this.ledgerState({ fresh: true });
      return { txId: result.public.txId, roundId: Number(state.roundId) };
    });
  }

  async submitReport(
    secret: Uint8Array,
    category: number,
    body: string,
  ): Promise<{ txId: string; roundId: number }> {
    const contract = this.requireContract();
    const encodedBody = encodeFixed(body, FIELD_SIZES.body, 'Report body');
    const commitment = commitmentOf(secret);

    return this.withRetry(async () => {
      const path = await this.merklePathFor(commitment);
      const state = await this.ledgerState({ fresh: false });
      const result = await contract.callTx.submitReport(path, BigInt(category), encodedBody);
      this.cache = null;
      return { txId: result.public.txId, roundId: Number(state.roundId) };
    });
  }

  async proveAuthorship(
    secret: Uint8Array,
    reportId: number,
    audience: string,
    identityPayload: string,
  ): Promise<{ txId: string }> {
    const contract = this.requireContract();
    const encodedAudience = encodeFixed(audience, FIELD_SIZES.audience, 'Audience');
    const encodedPayload = encodeFixed(
      identityPayload,
      FIELD_SIZES.identityPayload,
      'Identity payload',
    );
    const commitment = commitmentOf(secret);

    return this.withRetry(async () => {
      const path = await this.merklePathFor(commitment);
      const result = await contract.callTx.proveAuthorship(
        BigInt(reportId),
        path,
        encodedAudience,
        encodedPayload,
      );
      this.cache = null;
      return { txId: result.public.txId };
    });
  }

  // -------------------------------------------------------------------------
  // Verification (investigator)
  // -------------------------------------------------------------------------

  /**
   * Re-derive, from public data only, whether a disclosure really binds its
   * author to the report it names.
   *
   * The investigator does not have to take the agent's word for anything here:
   * every value quoted back is on chain, and the chain already refused to record
   * the disclosure at all unless the circuit's checks passed.
   */
  async verifyDisclosure(disclosureId: number): Promise<{
    readonly disclosure: DisclosureView;
    readonly report: ReportView;
    readonly verified: boolean;
    readonly verdict: string;
    readonly evidence: Record<string, string>;
  } | null> {
    const state = await this.ledgerState();
    if (!state.disclosures.member(BigInt(disclosureId))) {
      return null;
    }
    const disclosure = decodeDisclosure(state.disclosures.lookup(BigInt(disclosureId)));

    if (!state.reports.member(BigInt(disclosure.reportId))) {
      return null;
    }
    const record = state.reports.lookup(BigInt(disclosure.reportId));
    const report: ReportView = { ...decodeReport(record), disclosures: [disclosure] };

    const verdict = [
      `Disclosure #${disclosure.id} is recorded on chain against report #${report.id}.`,
      '',
      'The contract would not have recorded it unless the caller, inside a zero-knowledge proof:',
      `  1. knew the secret whose author commitment equals ${report.authorCommit} for round ${report.roundId}`,
      '     - the value stored on the report itself, not the current round; and',
      '  2. held an enrolment commitment that is a member of this channel\'s enrolled set.',
      '',
      `So the person who wrote report #${report.id} is the same person who published this`,
      `disclosure, and they are a genuinely enrolled employee of this channel. What they`,
      `chose to say about themselves is: "${disclosure.identityPayload}".`,
      '',
      'Canary cannot vouch for the truth of that text - the chain proves authorship,',
      'not identity. It proves the author is enrolled and that nobody else could have',
      'produced this disclosure.',
    ].join('\n');

    return {
      disclosure,
      report,
      verified: true,
      verdict,
      evidence: {
        contractAddress: this.config.contractAddress ?? '(read-only)',
        reportAuthorCommit: report.authorCommit,
        reportRoundId: String(report.roundId),
        disclosureAudience: disclosure.audience,
        enrolledCount: String(Number(state.nextLeafIndex)),
        currentRoundId: String(Number(state.roundId)),
      },
    };
  }

  /** Local, unproved check used by the employee UI to show authorship. */
  async authorCommitMatches(secret: Uint8Array, report: ReportView): Promise<boolean> {
    return toHex(authorCommitOf(secret, report.roundId)) === report.authorCommit;
  }
}

// ---------------------------------------------------------------------------
// HTTP plumbing
// ---------------------------------------------------------------------------

/** Mutable liveness flags, refreshed by the health probe in index.ts. */
export type HealthState = {
  proofServerUp: boolean;
  indexerError: string | null;
};

export type AppContext = {
  readonly config: CanaryConfig;
  readonly chain: CanaryChain;
  readonly health: HealthState;
};

/** The 4xx/5xx body shape every endpoint uses: `{ error, code, hint }`. */
export const sendApiError = (res: Response, error: ApiError): void => {
  res.status(error.status).json({ error: error.message, code: error.code, hint: error.hint });
};

/**
 * Wraps an async handler so that a rejected promise becomes a well-formed error
 * response instead of an unhandled rejection.
 */
export const asyncRoute =
  (ctx: AppContext, handler: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response): void => {
    handler(req, res).catch((error: unknown) => {
      const apiError = toApiError(error, ctx.config.profile.faucet);
      if (apiError.code === 'INDEXER_DOWN') {
        ctx.health.indexerError = apiError.message;
      }
      if (apiError.code === 'INTERNAL') {
        // The response body only ever says "See the agent log for the full
        // error" - so the log has to actually hold it.
        logFullError(`[${req.method} ${req.originalUrl}] Unhandled error:`, error);
      }
      sendApiError(res, apiError);
    });
  };

/** Refuse a write when this agent is not the persona that owns the endpoint. */
export const requirePersona = (ctx: AppContext, expected: string): void => {
  if (ctx.config.persona !== expected) {
    throw new ApiError(
      403,
      'WRONG_PERSONA',
      `This agent runs as "${ctx.config.persona}", not "${expected}".`,
      `Point the UI at the ${expected} agent instead. Each persona is a separate process with its own private state.`,
    );
  }
};

/** Refuse a write when the local proof server is not answering. */
export const requireProofServer = (ctx: AppContext): void => {
  if (!ctx.health.proofServerUp) {
    throw new ApiError(
      503,
      'PROOF_SERVER_DOWN',
      'The local proof server is not answering, so no transaction can be proved.',
      'Start it with `docker compose up -d proof-server`, then retry. It must run locally: it sees your private witness data.',
    );
  }
};
