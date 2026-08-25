import { CompiledContract } from '@midnight-ntwrk/midnight-js-protocol/compact-js';

import * as CompiledCanary from './managed/canary/contract/index.js';
import { witnesses } from './witnesses.js';
import type { CanaryPrivateState } from './types.js';

export * from './managed/canary/contract/index.js';
export * from './constants.js';
export * from './types.js';
export * from './witnesses.js';

/**
 * The Canary contract, bound to its witness implementations and to the ZK
 * assets emitted next to the generated TypeScript by `pnpm compile`.
 */
export const CanaryCompiledContract = CompiledContract.make<
  CompiledCanary.Contract<CanaryPrivateState>
>('Canary', CompiledCanary.Contract<CanaryPrivateState>).pipe(
  CompiledContract.withWitnesses(witnesses),
  CompiledContract.withCompiledFileAssets('./managed/canary'),
);
