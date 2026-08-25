/**
 * Adversarial tests against the REAL compiled `enroll` circuit
 * (contract/src/managed/canary/contract/index.js), run in-process via
 * ContractSimulator (see test/helpers/simulator.ts). No proof server needed:
 * this executes the actual generated circuit body and its `assert`s.
 */
import { describe, expect, it } from 'vitest';

import { ContractSimulator, fixedBytes, pureCircuits, sk } from './helpers/simulator.js';

const OWNER_SK = sk(9);
const OWNER_PK = pureCircuits.ownerPublicKey(OWNER_SK);
const NOT_OWNER_SK = sk(200);

const deploy = () => ContractSimulator.deploy(OWNER_PK, 'Test Channel', OWNER_SK);

describe('enroll - the real compiled circuit', () => {
  it('owner can enroll at index 0', () => {
    const sim = deploy();
    const leaf = pureCircuits.commitmentOf(sk(1));
    sim.enroll(OWNER_SK, leaf, 0n);
    expect(sim.ledger().nextLeafIndex).toBe(1n);
    expect(sim.ledger().enrolledLeaves.lookup(0n)).toEqual(leaf);
  });

  it('rejects a non-owner caller', () => {
    const sim = deploy();
    const leaf = pureCircuits.commitmentOf(sk(1));
    expect(() => sim.enroll(NOT_OWNER_SK, leaf, 0n)).toThrow(/Only the channel owner/);
    // and the attempted write must not have landed
    expect(sim.ledger().nextLeafIndex).toBe(0n);
  });

  it('rejects newLeaf == EMPTY_LEAF (all-zero commitment)', () => {
    const sim = deploy();
    const emptyLeaf = new Uint8Array(32); // all zero
    expect(() => sim.enroll(OWNER_SK, emptyLeaf, 0n)).toThrow(/must not be empty/);
  });

  it('rejects index != nextLeafIndex (stale index)', () => {
    const sim = deploy();
    const leaf = pureCircuits.commitmentOf(sk(1));
    expect(() => sim.enroll(OWNER_SK, leaf, 1n)).toThrow(/Stale enrolment index/);
    expect(() => sim.enroll(OWNER_SK, leaf, 999n)).toThrow(/Stale enrolment index|out of range/);
  });

  it('rejects index >= 256 even before the stale-index check would fire on a fresh tree', () => {
    const sim = deploy();
    const leaf = pureCircuits.commitmentOf(sk(1));
    // nextLeafIndex is 0 here, so this exercises the explicit bounds check,
    // not just "doesn't match nextLeafIndex".
    expect(() => sim.enroll(OWNER_SK, leaf, 256n)).toThrow();
  });

  it('accepts a duplicate commitment at a new index (harmless by design)', () => {
    const sim = deploy();
    const leaf = pureCircuits.commitmentOf(sk(1));
    sim.enroll(OWNER_SK, leaf, 0n);
    expect(() => sim.enroll(OWNER_SK, leaf, 1n)).not.toThrow();
    expect(sim.ledger().nextLeafIndex).toBe(2n);
    expect(sim.ledger().enrolledLeaves.lookup(0n)).toEqual(sim.ledger().enrolledLeaves.lookup(1n));
  });

  it('a racing enrollment against a stale index fails loudly instead of silently landing at the wrong slot', () => {
    const sim = deploy();
    const leafA = pureCircuits.commitmentOf(sk(1));
    const leafB = pureCircuits.commitmentOf(sk(2));
    // Two "agents" both read nextLeafIndex=0 and both try to enroll at 0.
    sim.enroll(OWNER_SK, leafA, 0n); // first lands
    expect(() => sim.enroll(OWNER_SK, leafB, 0n)).toThrow(/Stale enrolment index/); // second is now stale
    // Retrying against fresh state (index 1) succeeds, exactly as chain.ts's withRetry expects.
    expect(() => sim.enroll(OWNER_SK, leafB, 1n)).not.toThrow();
  });

  it('fills the tree to capacity (256) and then rejects further enrollment as TREE_FULL', () => {
    const sim = deploy();
    for (let i = 0; i < 256; i += 1) {
      const leaf = pureCircuits.commitmentOf(fixedBytes(32, `emp-${i}`));
      sim.enroll(OWNER_SK, leaf, BigInt(i));
    }
    expect(sim.ledger().nextLeafIndex).toBe(256n);
    const oneMore = pureCircuits.commitmentOf(fixedBytes(32, 'one-too-many'));
    expect(() => sim.enroll(OWNER_SK, oneMore, 256n)).toThrow(/Enrolled set is full/);
  }, 60_000);
});
