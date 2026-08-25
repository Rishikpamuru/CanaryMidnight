/**
 * Adversarial tests against the REAL compiled `proveAuthorship` circuit.
 *
 * The single most likely bug flagged for this circuit (docs/compact-findings.md
 * / the planner spec): disclosure must check the report's STORED roundId, not
 * the CURRENT roundId. This file tests that precisely, against the actual
 * compiled circuit - not just the TS mirror in chain.ts.
 */
import { describe, expect, it } from 'vitest';

import { ContractSimulator, fixedBytes, pureCircuits, sk } from './helpers/simulator.js';

const OWNER_SK = sk(9);
const OWNER_PK = pureCircuits.ownerPublicKey(OWNER_SK);

const AUDIENCE = fixedBytes(64, 'External Counsel');
const AUDIENCE_2 = fixedBytes(64, 'Regulator');
const IDENTITY = fixedBytes(256, 'My name is Alex, employee id 42.');

describe('proveAuthorship - the real compiled circuit', () => {
  it('the report author can disclose their own report to an audience', () => {
    const empSk = sk(1);
    const sim = ContractSimulator.deploy(OWNER_PK, 'Test Channel', OWNER_SK);
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(empSk), 0n);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));
    sim.submitReport(empSk, path, 1n, fixedBytes(512, 'the allegation'));

    expect(() => sim.proveAuthorship(empSk, 0n, path, AUDIENCE, IDENTITY)).not.toThrow();
    expect(sim.ledger().nextDisclosureId).toBe(1n);
    const record = sim.ledger().disclosures.lookup(0n);
    expect(record.reportId).toBe(0n);
  });

  it('CRITICAL: disclosing a report from an earlier round succeeds using the report\'s STORED roundId, after the round has advanced multiple times', () => {
    const empSk = sk(1);
    const sim = ContractSimulator.deploy(OWNER_PK, 'Test Channel', OWNER_SK);
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(empSk), 0n);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));

    // Report filed in round 0.
    sim.submitReport(empSk, path, 1n, fixedBytes(512, 'round 0 allegation'));
    expect(sim.ledger().reports.lookup(0n).roundId).toBe(0n);

    // Advance the round several times so current roundId is far from 0.
    sim.advanceRound(OWNER_SK);
    sim.advanceRound(OWNER_SK);
    sim.advanceRound(OWNER_SK);
    expect(sim.ledger().roundId).toBe(3n);

    // Disclosure of the round-0 report must still succeed: the circuit must
    // compare authorCommitOf(sk, report.roundId) == report.authorCommit,
    // i.e. use roundId=0 (stored on the report), NOT roundId=3 (current).
    expect(() => sim.proveAuthorship(empSk, 0n, path, AUDIENCE, IDENTITY)).not.toThrow();
  });

  it('rejects reportId >= nextReportId ("no such report")', () => {
    const empSk = sk(1);
    const sim = ContractSimulator.deploy(OWNER_PK, 'Test Channel', OWNER_SK);
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(empSk), 0n);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));
    // nextReportId is still 0 - no report exists at all.
    expect(() => sim.proveAuthorship(empSk, 0n, path, AUDIENCE, IDENTITY)).toThrow(/No such report/);
    // Also test the boundary directly one past a real report.
    sim.submitReport(empSk, path, 1n, fixedBytes(512, 'x'));
    expect(() => sim.proveAuthorship(empSk, 1n, path, AUDIENCE, IDENTITY)).toThrow(/No such report/);
  });

  it('rejects a wrong secret (authorCommit mismatch) even from a genuinely enrolled employee', () => {
    const authorSk = sk(1);
    const otherEnrolledSk = sk(2);
    const sim = ContractSimulator.deploy(OWNER_PK, 'Test Channel', OWNER_SK);
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(authorSk), 0n);
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(otherEnrolledSk), 1n);

    const authorPath = sim.pathFor(0n, pureCircuits.commitmentOf(authorSk));
    sim.submitReport(authorSk, authorPath, 1n, fixedBytes(512, 'true authorship'));

    // "Cross-employee disclosure forgery": employee 2 is genuinely enrolled
    // (their own membership path is valid) but tries to claim employee 1's report.
    const otherPath = sim.pathFor(1n, pureCircuits.commitmentOf(otherEnrolledSk));
    expect(() => sim.proveAuthorship(otherEnrolledSk, 0n, otherPath, AUDIENCE, IDENTITY)).toThrow(
      /not the author of this report/,
    );
  });

  it('rejects a non-enrolled caller even if they somehow knew the right secret/authorCommit relationship', () => {
    // Someone who knows a secret but was never enrolled cannot disclose,
    // because membership must also be proved.
    const neverEnrolledSk = sk(77);
    const sim = ContractSimulator.deploy(OWNER_PK, 'Test Channel', OWNER_SK);
    const enrolledSk = sk(1);
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(enrolledSk), 0n);
    const enrolledPath = sim.pathFor(0n, pureCircuits.commitmentOf(enrolledSk));
    sim.submitReport(enrolledSk, enrolledPath, 1n, fixedBytes(512, 'body'));

    // Forge a path claiming to be neverEnrolledSk's commitment at index 0 (wrong on its face).
    const forgedPath = { ...enrolledPath, leaf: pureCircuits.commitmentOf(neverEnrolledSk) };
    expect(() => sim.proveAuthorship(neverEnrolledSk, 0n, forgedPath, AUDIENCE, IDENTITY)).toThrow();
  });

  it('the same report can be disclosed to two different audiences, both succeeding as separate records', () => {
    const empSk = sk(1);
    const sim = ContractSimulator.deploy(OWNER_PK, 'Test Channel', OWNER_SK);
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(empSk), 0n);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));
    sim.submitReport(empSk, path, 1n, fixedBytes(512, 'body'));

    sim.proveAuthorship(empSk, 0n, path, AUDIENCE, IDENTITY);
    sim.proveAuthorship(empSk, 0n, path, AUDIENCE_2, IDENTITY);

    expect(sim.ledger().nextDisclosureId).toBe(2n);
    expect(sim.ledger().disclosures.lookup(0n).reportId).toBe(0n);
    expect(sim.ledger().disclosures.lookup(1n).reportId).toBe(0n);
  });

  it('rejects an empty (all-zero) audience', () => {
    const empSk = sk(1);
    const sim = ContractSimulator.deploy(OWNER_PK, 'Test Channel', OWNER_SK);
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(empSk), 0n);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));
    sim.submitReport(empSk, path, 1n, fixedBytes(512, 'body'));
    const emptyAudience = new Uint8Array(64);
    expect(() => sim.proveAuthorship(empSk, 0n, path, emptyAudience, IDENTITY)).toThrow(
      /Audience must not be empty/,
    );
  });

  it('rejects an empty (all-zero) identityPayload', () => {
    const empSk = sk(1);
    const sim = ContractSimulator.deploy(OWNER_PK, 'Test Channel', OWNER_SK);
    sim.enroll(OWNER_SK, pureCircuits.commitmentOf(empSk), 0n);
    const path = sim.pathFor(0n, pureCircuits.commitmentOf(empSk));
    sim.submitReport(empSk, path, 1n, fixedBytes(512, 'body'));
    const emptyIdentity = new Uint8Array(256);
    expect(() => sim.proveAuthorship(empSk, 0n, path, AUDIENCE, emptyIdentity)).toThrow(
      /Identity payload must not be empty/,
    );
  });
});
