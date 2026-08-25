/**
 * Adversarial tests against the REAL compiled `submitReport` circuit.
 */
import { describe, expect, it } from 'vitest';

import { ContractSimulator, fixedBytes, pureCircuits, sk } from './helpers/simulator.js';

const OWNER_SK = sk(9);
const OWNER_PK = pureCircuits.ownerPublicKey(OWNER_SK);

const deployWithOneEmployee = (empSecret: Uint8Array) => {
  const sim = ContractSimulator.deploy(OWNER_PK, 'Test Channel', OWNER_SK);
  const leaf = pureCircuits.commitmentOf(empSecret);
  sim.enroll(OWNER_SK, leaf, 0n);
  return sim;
};

describe('submitReport - the real compiled circuit', () => {
  it('an enrolled employee can file a report', () => {
    const empSk = sk(1);
    const sim = deployWithOneEmployee(empSk);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));
    const body = fixedBytes(512, 'There is a problem in accounting.');
    expect(() => sim.submitReport(empSk, path, 1n, body)).not.toThrow();
    expect(sim.ledger().nextReportId).toBe(1n);
    const record = sim.ledger().reports.lookup(0n);
    expect(record.roundId).toBe(0n);
    expect(record.authorCommit).toEqual(pureCircuits.authorCommitOf(empSk, 0n));
  });

  it('rejects submission from a secret that was never enrolled', () => {
    const empSk = sk(1);
    const strangerSk = sk(2);
    const sim = deployWithOneEmployee(empSk);
    // Stranger builds a path using an enrolled index but their own commitment as leaf.
    const forgedPath = { ...sim.pathFor(0n, pureCircuits.commitmentOf(empSk)) };
    const body = fixedBytes(512, 'I was never enrolled.');
    expect(() => sim.submitReport(strangerSk, forgedPath, 1n, body)).toThrow(
      /Merkle path does not match/,
    );
  });

  it('rejects the correct secret combined with the WRONG leaf index/path (path.leaf mismatch)', () => {
    const empASk = sk(1);
    const empBSk = sk(2);
    const sim = ContractSimulator.deploy(OWNER_PK, 'Test Channel', OWNER_SK);
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(empASk), 0n);
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(empBSk), 1n);

    // Employee A's real path is for leaf 0. We hand A's secret a path built
    // for B's leaf/index instead (e.g. a client-side indexing bug).
    const pathForB = sim.pathFor(1n, pureCircuits.commitmentOf(empBSk));
    const body = fixedBytes(512, 'wrong index');
    expect(() => sim.submitReport(empASk, pathForB, 1n, body)).toThrow(
      /Merkle path does not match/,
    );
  });

  it('rejects the exact spec case: correct secret, but the Merkle path requested for the WRONG leafIndex (own commitment not actually at that index)', () => {
    const empASk = sk(1);
    const empBSk = sk(2);
    const sim = ContractSimulator.deploy(OWNER_PK, 'Test Channel', OWNER_SK);
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(empASk), 0n); // A is really at index 0
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(empBSk), 1n); // B is really at index 1

    // A's own commitment, but requested at index 1 (B's slot) - a stale/buggy
    // leafIndex cached client-side, e.g. from before A knew their real index.
    let threwOrRejected = false;
    try {
      const wrongIndexPath = sim.pathFor(1n, pureCircuits.commitmentOf(empASk));
      sim.submitReport(empASk, wrongIndexPath, 1n, fixedBytes(512, 'wrong index for my own commitment'));
    } catch {
      threwOrRejected = true;
    }
    expect(threwOrRejected).toBe(true);
  });

  it('rejects a double-report in the same round (nullifier reuse)', () => {
    const empSk = sk(1);
    const sim = deployWithOneEmployee(empSk);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));
    sim.submitReport(empSk, path, 1n, fixedBytes(512, 'first report'));
    expect(() => sim.submitReport(empSk, path, 1n, fixedBytes(512, 'second report same round'))).toThrow(
      /already filed a report in this round/,
    );
  });

  it('allows reporting again after advanceRound (fresh nullifier for the new round)', () => {
    const empSk = sk(1);
    const sim = deployWithOneEmployee(empSk);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));
    sim.submitReport(empSk, path, 1n, fixedBytes(512, 'round 0 report'));
    sim.advanceRound(OWNER_SK);
    expect(() => sim.submitReport(empSk, path, 1n, fixedBytes(512, 'round 1 report'))).not.toThrow();
    expect(sim.ledger().nextReportId).toBe(2n);
    expect(sim.ledger().reports.lookup(1n).roundId).toBe(1n);
  });

  it('a nullifier spent in round 0 stays spent forever - cannot be "replayed" into a later round by resubmitting the same round argument', () => {
    // The round used inside the circuit is always the CURRENT ledger roundId
    // (read from ledger state, not caller supplied), so there is no way for a
    // caller to pass an old round number and reuse a nullifier. Verify this by
    // checking spentNullifiers directly.
    const empSk = sk(1);
    const sim = deployWithOneEmployee(empSk);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));
    sim.submitReport(empSk, path, 1n, fixedBytes(512, 'round 0 report'));
    const round0Nullifier = pureCircuits.nullifierOf(empSk, 0n);
    expect(sim.ledger().spentNullifiers.member(round0Nullifier)).toBe(true);
    sim.advanceRound(OWNER_SK);
    // round 1 nullifier is distinct and unspent
    const round1Nullifier = pureCircuits.nullifierOf(empSk, 1n);
    expect(sim.ledger().spentNullifiers.member(round1Nullifier)).toBe(false);
  });

  it('rejects an all-zero (default) body at the contract level', () => {
    const empSk = sk(1);
    const sim = deployWithOneEmployee(empSk);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));
    const zeroBody = new Uint8Array(512);
    expect(() => sim.submitReport(empSk, path, 1n, zeroBody)).toThrow(/Report body must not be empty/);
  });

  it('accepts a whitespace-only body at the CONTRACT level (only agent-layer code rejects it)', () => {
    // This documents the design intent stated in canary.compact's comment:
    // the contract only backstops "all zero bytes"; whitespace-only text is a
    // non-zero byte string and the circuit itself has no opinion on it. The
    // route layer (employee.ts) is solely responsible for rejecting it before
    // it ever reaches here - verify that boundary precisely.
    const empSk = sk(1);
    const sim = deployWithOneEmployee(empSk);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));
    const whitespaceBody = fixedBytes(512, '   ');
    expect(() => sim.submitReport(empSk, path, 1n, whitespaceBody)).not.toThrow();
  });

  it('accepts a report body that is a UTF-8 multi-byte / emoji string within the 512-byte budget', () => {
    const empSk = sk(1);
    const sim = deployWithOneEmployee(empSk);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));
    // 128 emoji * 4 bytes = 512 bytes exactly.
    const text = '\u{1F600}'.repeat(128);
    const encoded = new TextEncoder().encode(text);
    expect(encoded.length).toBe(512);
    const body = new Uint8Array(512);
    body.set(encoded);
    expect(() => sim.submitReport(empSk, path, 1n, body)).not.toThrow();
  });

  it('stale-root handling: a path built before a second enrollment lands is still accepted (HistoricMerkleTree remembers past roots)', () => {
    const empASk = sk(1);
    const sim = deployWithOneEmployee(empASk);
    // Employee A fetches their path against the current (1-leaf) root...
    const staleRootPath = sim.pathFor(0n, pureCircuits.commitmentOf(empASk));
    // ...then, before A's tx lands, the employer enrolls someone else, changing the root.
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(sk(2)), 1n);
    // A's proof, built against the now-stale root, must still be accepted.
    expect(() => sim.submitReport(empASk, staleRootPath, 1n, fixedBytes(512, 'late but valid'))).not.toThrow();
  });

  it('replaying the exact same submitReport call twice fails the second time (nullifier reuse), simulating a verbatim transaction replay', () => {
    const empSk = sk(1);
    const sim = deployWithOneEmployee(empSk);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));
    const body = fixedBytes(512, 'identical payload');
    sim.submitReport(empSk, path, 1n, body);
    expect(() => sim.submitReport(empSk, path, 1n, body)).toThrow(/already filed a report in this round/);
  });
});
