import type {
  CanaryPrivateState,
  CanaryPrivateStateId,
  Contract,
  Witnesses,
} from '@canary/contract';
import { canaryPrivateStateKey } from '@canary/contract';
import { httpClientProofProvider } from '@midnight-ntwrk/midnight-js-http-client-proof-provider';
import { indexerPublicDataProvider } from '@midnight-ntwrk/midnight-js-indexer-public-data-provider';
import { levelPrivateStateProvider } from '@midnight-ntwrk/midnight-js-level-private-state-provider';
import { setNetworkId } from '@midnight-ntwrk/midnight-js-network-id';
import { NodeZkConfigProvider } from '@midnight-ntwrk/midnight-js-node-zk-config-provider';
import type { MidnightProviders } from '@midnight-ntwrk/midnight-js-types';
import { WebSocket } from 'ws';

import type { CanaryConfig } from './config.js';
import { CanaryWallet } from './wallet.js';

// Apollo's subscription transport expects a global WebSocket; Node has none.
// Assigned once, before any provider is constructed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).WebSocket ??= WebSocket;

export type CanaryContract = Contract<CanaryPrivateState, Witnesses<CanaryPrivateState>>;

/** The circuits that require a proof, i.e. the ones with keys under `keys/`. */
export type CanaryCircuitId = 'enroll' | 'submitReport' | 'proveAuthorship' | 'advanceRound';

export type CanaryProviders = MidnightProviders<
  CanaryCircuitId,
  CanaryPrivateStateId,
  CanaryPrivateState
>;

export { canaryPrivateStateKey };

/**
 * Thrown when the private-state store exists but cannot be opened. Both causes
 * are operator errors that must be surfaced verbatim rather than papered over:
 * a wrong password (the secret is still there, behind the right password) and a
 * LevelDB lock (a second agent instance already owns this directory).
 *
 * Silently initialising an empty private state in either case would look like
 * "your credential vanished", which for a whistleblowing tool is the worst
 * possible failure mode.
 */
export class PrivateStateAccessError extends Error {
  constructor(
    message: string,
    readonly remediation: string,
    readonly kind: 'locked' | 'decryption' | 'unknown',
  ) {
    super(message);
    this.name = 'PrivateStateAccessError';
  }
}

/**
 * Flattens an error and its `cause` chain into one string to match against.
 *
 * This matters because Node's WebCrypto layer wraps the real failure: a wrong
 * password against AES-GCM ciphertext surfaces as a `DOMException` named
 * `OperationError` whose own message is the deliberately generic "The
 * operation failed for an operation-specific reason" - useless on its own.
 * The actual signal ("Cipher job failed") lives one level down, in
 * `error.cause`. Node's WebCrypto internals raise it there, and the
 * private-state provider's own errors may nest the same way, so the chain is
 * walked rather than reading only the top-level error.
 */
const flattenErrorChain = (error: unknown): string => {
  const parts: string[] = [];
  let current: unknown = error;
  let depth = 0;
  while (current !== undefined && current !== null && depth < 5) {
    if (current instanceof Error) {
      parts.push(`${current.name}: ${current.message}`);
      current = (current as { cause?: unknown }).cause;
    } else {
      parts.push(String(current));
      break;
    }
    depth += 1;
  }
  return parts.join(' | ');
};

export const classifyPrivateStateError = (
  error: unknown,
  dbPath: string,
): PrivateStateAccessError => {
  const text = error instanceof Error ? flattenErrorChain(error) : String(error);

  if (/LOCK|lock file|already held|resource temporarily unavailable|EBUSY/i.test(text)) {
    return new PrivateStateAccessError(
      `The private-state database at ${dbPath} is locked by another process.`,
      [
        'Two agent instances cannot share one PRIVATE_STATE_DB_PATH.',
        'Give each persona its own directory (./data/employer, ./data/employee,',
        './data/investigator) and make sure no earlier instance is still running.',
      ].join('\n'),
      'locked',
    );
  }

  if (/decrypt|cipher|auth(entication)? tag|MAC|unable to authenticate|bad password/i.test(text)) {
    return new PrivateStateAccessError(
      `The private-state database at ${dbPath} could not be decrypted.`,
      [
        'This almost always means PRIVATE_STATE_PASSWORD does not match the password',
        'this store was created with. The data is still there.',
        '',
        'Canary will NOT start a fresh empty private state for you: doing so would',
        'silently destroy an employee credential. Restore the correct password, or',
        'delete the directory yourself if you are certain the credential is gone.',
      ].join('\n'),
      'decryption',
    );
  }

  return new PrivateStateAccessError(
    `Could not open the private-state database at ${dbPath}: ${text}`,
    'Check PRIVATE_STATE_DB_PATH and file permissions.',
    'unknown',
  );
};

export type ProviderBundle = {
  readonly providers: CanaryProviders;
  readonly wallet: CanaryWallet;
};

/**
 * Builds the six provider slots.
 *
 * `setNetworkId` is called here and only here, before any provider exists, so
 * that address tagging (`mn_addr_preview`) and every endpoint agree on one
 * network for the lifetime of the process.
 */
export const buildProviders = async (config: CanaryConfig): Promise<ProviderBundle> => {
  setNetworkId(config.profile.networkId);

  const wallet = await CanaryWallet.build(config);
  await wallet.start();

  const zkConfigProvider = new NodeZkConfigProvider<CanaryCircuitId>(config.zkConfigPath);

  const privateStateProvider = levelPrivateStateProvider<
    CanaryPrivateStateId,
    CanaryPrivateState
  >({
    midnightDbName: config.privateStateDbPath,
    privateStateStoreName: `canary-${config.persona}-private-state`,
    signingKeyStoreName: `canary-${config.persona}-signing-keys`,
    privateStoragePasswordProvider: () => config.privateStatePassword,
    accountId: config.privateStateAccountId,
  });

  const providers: CanaryProviders = {
    privateStateProvider,
    publicDataProvider: indexerPublicDataProvider(config.profile.indexer, config.profile.indexerWS),
    zkConfigProvider,
    proofProvider: httpClientProofProvider(config.proofServerUrl, zkConfigProvider),
    walletProvider: wallet,
    midnightProvider: wallet,
  };

  return { providers, wallet };
};
