/**
 * A local, in-memory simulator for the REAL compiled Canary contract
 * (contract/src/managed/canary/contract/index.js).
 *
 * This runs the actual generated circuit bodies (the same ones a proof would
 * be generated for) directly against `@midnight-ntwrk/compact-runtime`'s
 * `ConstructorContext`/`CircuitContext` machinery, with NO proof server, no
 * indexer and no wallet involved. It is exactly the "run the circuit locally
 * to compute the transcript" step that `midnight-js-contracts`' `callTx`
 * performs internally before handing the transcript to a prover - so
 * assertion failures, ledger writes and return values observed here are
 * byte-for-byte what the real network would enforce, just without the
 * (expensive, environment-dependent) ZK proof step on top.
 *
 * Where this is NOT a substitute for a real deploy+call round-trip:
 *   - it does not exercise proof generation/verification itself, so a bug
 *     specific to the proving key / verifier key pairing would not surface;
 *   - it does not exercise wallet funding, fee payment, or the indexer.
 * Those require a funded Preview wallet, which is out of scope here.
 */
import {
  Contract,
  ledger,
  pureCircuits,
  type Ledger,
  type Witnesses,
} from '@canary/contract';
import {
  createCircuitContext,
  createConstructorContext,
  sampleContractAddress,
  type CircuitContext,
  type MerkleTreePath,
} from '@midnight-ntwrk/compact-runtime';

export type SimPrivateState = { secret: Uint8Array };

const witnesses: Witnesses<SimPrivateState> = {
  localSecret: (context) => [context.privateState, context.privateState.secret],
};

export type SimState = unknown; // opaque ChargedState carried between calls

export class ContractSimulator {
  private readonly contract = new Contract<SimPrivateState>(witnesses);
  private readonly coinPk = { bytes: new Uint8Array(32).fill(7) };
  private readonly addr = sampleContractAddress();
  state: SimState;

  private constructor(state: SimState) {
    this.state = state;
  }

  static deploy(ownerKey: Uint8Array, name: string, deployerSecret: Uint8Array): ContractSimulator {
    const sim = new ContractSimulator(null);
    const ctorCtx = createConstructorContext({ secret: deployerSecret }, sim.coinPk);
    const result = sim.contract.initialState(ctorCtx, ownerKey, name);
    // `initialState` returns a `ContractState` (`.data` is the `ChargedState`);
    // every subsequent circuit call instead returns `currentQueryContext.state`,
    // which IS already a `ChargedState`. Normalise to the latter shape so
    // `ledger()` and `createCircuitContext` always see the same thing.
    sim.state = (result.currentContractState as unknown as { data: unknown }).data;
    return sim;
  }

  /** Current decoded ledger view, mirroring what `publicDataProvider.queryContractState` + `ledger()` gives the backend. */
  ledger(): Ledger {
    return ledger(this.state as never);
  }

  private ctx(secret: Uint8Array): CircuitContext<SimPrivateState> {
    return createCircuitContext(this.addr, this.coinPk, this.state as never, { secret });
  }

  /** Runs a circuit as the given secret's caller. Commits the resulting state iff the circuit does not throw. */
  private run<R>(secret: Uint8Array, fn: (ctx: CircuitContext<SimPrivateState>) => { result: R; context: CircuitContext<SimPrivateState> }): R {
    const result = fn(this.ctx(secret));
    this.state = result.context.currentQueryContext.state;
    return result.result;
  }

  enroll(callerSecret: Uint8Array, newLeaf: Uint8Array, index: bigint): void {
    this.run(callerSecret, (ctx) => this.contract.circuits.enroll(ctx, newLeaf, index));
  }

  submitReport(callerSecret: Uint8Array, path: MerkleTreePath<Uint8Array>, category: bigint, body: Uint8Array): void {
    this.run(callerSecret, (ctx) => this.contract.circuits.submitReport(ctx, path, category, body));
  }

  proveAuthorship(
    callerSecret: Uint8Array,
    reportId: bigint,
    path: MerkleTreePath<Uint8Array>,
    audience: Uint8Array,
    identityPayload: Uint8Array,
  ): void {
    this.run(callerSecret, (ctx) =>
      this.contract.circuits.proveAuthorship(ctx, reportId, path, audience, identityPayload),
    );
  }

  advanceRound(callerSecret: Uint8Array): void {
    this.run(callerSecret, (ctx) => this.contract.circuits.advanceRound(ctx));
  }

  /** Merkle path for `leaf` at `index`, built from CURRENT chain state - mirrors `chain.ts`'s `merklePathFor`. */
  pathFor(index: bigint, leaf: Uint8Array): MerkleTreePath<Uint8Array> {
    return this.ledger().enrolled.pathForLeaf(index, leaf);
  }
}

export { pureCircuits };

export const sk = (fill: number): Uint8Array => new Uint8Array(32).fill(fill);

export const fixedBytes = (length: number, text: string): Uint8Array => {
  const out = new Uint8Array(length);
  out.set(new TextEncoder().encode(text));
  return out;
};
