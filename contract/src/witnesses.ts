import type { WitnessContext } from '@midnight-ntwrk/compact-runtime';
import type { Ledger } from './managed/canary/contract/index.js';
import type { CanaryPrivateState } from './types.js';

/**
 * Implementation of the single witness declared in `canary.compact`.
 *
 * A witness receives the current ledger + private state and returns
 * `[possiblyUpdatedPrivateState, value]`. This one does not mutate private
 * state: Canary's private state only ever changes through explicit agent
 * actions (credential creation / import), never as a side effect of proving.
 *
 * The leaf index is deliberately NOT a witness. Membership is proved from the
 * Merkle path argument, which the agent rebuilds from chain state on every
 * call, so a stale cached index can never reach a proof.
 */
export const witnesses = {
  /**
   * The caller's 32-byte secret.
   *
   * Throws rather than returning zeros when absent: a zero secret would produce
   * a perfectly valid-looking commitment that is simply not enrolled, and the
   * resulting "not enrolled" failure would be far harder to diagnose than this.
   */
  localSecret: ({
    privateState,
  }: WitnessContext<Ledger, CanaryPrivateState>): [CanaryPrivateState, Uint8Array] => {
    if (privateState.secret === null) {
      throw new Error(
        'No credential in this agent instance. Generate or import one before proving anything.',
      );
    }
    return [privateState, privateState.secret];
  },
};

export type CanaryWitnesses = typeof witnesses;
