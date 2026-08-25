/**
 * Ground-truth tests: does backend/src/crypto.ts produce byte-identical output
 * to the REAL compiled contract's `pureCircuits` (contract/src/managed/canary)?
 * This is authoritative over testing crypto.ts in isolation, per the task brief.
 */
import { pureCircuits } from '@canary/contract';
import { describe, expect, it } from 'vitest';

import {
  authorCommitOf,
  commitmentOf,
  encodeFixed,
  byteLength,
  fromHex,
  nullifierOf,
  ownerPublicKey,
  toHex,
} from '../src/crypto.js';

const sk = (fill: number): Uint8Array => new Uint8Array(32).fill(fill);
const randomSk = (): Uint8Array => {
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) out[i] = Math.floor(Math.random() * 256);
  return out;
};

describe('crypto.ts mirrors vs the real compiled pureCircuits (ground truth)', () => {
  it('commitmentOf matches pureCircuits.commitmentOf for many secrets', () => {
    for (let i = 0; i < 20; i += 1) {
      const secret = i === 0 ? sk(0) : randomSk();
      expect(toHex(commitmentOf(secret))).toBe(toHex(pureCircuits.commitmentOf(secret)));
    }
  });

  it('nullifierOf matches pureCircuits.nullifierOf across secrets and rounds, including round 0 and large rounds', () => {
    const rounds = [0n, 1n, 42n, 4294967295n]; // max Uint<32>
    for (const round of rounds) {
      const secret = randomSk();
      expect(toHex(nullifierOf(secret, round))).toBe(toHex(pureCircuits.nullifierOf(secret, round)));
    }
  });

  it('authorCommitOf matches pureCircuits.authorCommitOf', () => {
    const secret = randomSk();
    for (const round of [0n, 1n, 999n]) {
      expect(toHex(authorCommitOf(secret, round))).toBe(toHex(pureCircuits.authorCommitOf(secret, round)));
    }
  });

  it('ownerPublicKey matches pureCircuits.ownerPublicKey', () => {
    const secret = randomSk();
    expect(toHex(ownerPublicKey(secret))).toBe(toHex(pureCircuits.ownerPublicKey(secret)));
  });

  it('domain separation holds in the REAL contract: the four derivations differ for the identical secret/round', () => {
    const secret = sk(5);
    const round = 0n;
    const c = pureCircuits.commitmentOf(secret);
    const n = pureCircuits.nullifierOf(secret, round);
    const a = pureCircuits.authorCommitOf(secret, round);
    const o = pureCircuits.ownerPublicKey(secret);
    const all = [c, n, a, o].map(toHex);
    expect(new Set(all).size).toBe(4);
  });

  it('domain separation holds in the TS mirror too, matching the contract exactly', () => {
    const secret = sk(5);
    const round = 0n;
    const all = [
      commitmentOf(secret),
      nullifierOf(secret, round),
      authorCommitOf(secret, round),
      ownerPublicKey(secret),
    ].map(toHex);
    expect(new Set(all).size).toBe(4);
  });

  it('nullifierOf and authorCommitOf differ per round for the same secret (round is bound into the hash)', () => {
    const secret = sk(3);
    expect(toHex(pureCircuits.nullifierOf(secret, 0n))).not.toBe(toHex(pureCircuits.nullifierOf(secret, 1n)));
    expect(toHex(pureCircuits.authorCommitOf(secret, 0n))).not.toBe(
      toHex(pureCircuits.authorCommitOf(secret, 1n)),
    );
  });
});

describe('crypto.ts helper edge cases', () => {
  it('encodeFixed rejects empty string', () => {
    expect(() => encodeFixed('', 512, 'Report body')).toThrow(/must not be empty/);
  });

  it('encodeFixed measures BYTE length, not character length: emoji overflow a small-looking string', () => {
    // "😀" is 1 character (well, 1 code point) but 4 UTF-8 bytes.
    const nearLimit = '\u{1F600}'.repeat(128); // exactly 512 bytes
    expect(byteLength(nearLimit)).toBe(512);
    expect(() => encodeFixed(nearLimit, 512, 'Report body')).not.toThrow();

    const overLimit = '\u{1F600}'.repeat(129); // 516 bytes, only 129 "characters"
    expect(byteLength(overLimit)).toBe(516);
    expect(() => encodeFixed(overLimit, 512, 'Report body')).toThrow(/516 bytes/);
  });

  it('encodeFixed rejects text exactly 1 byte over the limit', () => {
    const exact = 'a'.repeat(512);
    expect(() => encodeFixed(exact, 512, 'Report body')).not.toThrow();
    const overByOne = 'a'.repeat(513);
    expect(() => encodeFixed(overByOne, 512, 'Report body')).toThrow(/513 bytes/);
  });

  it('fromHex/toHex round-trip and fromHex rejects malformed hex', () => {
    const bytes = sk(7);
    expect(toHex(fromHex(toHex(bytes)))).toBe(toHex(bytes));
    expect(() => fromHex('not hex!!')).toThrow(/Not a hex string/);
    expect(() => fromHex('abc')).toThrow(/Not a hex string/); // odd length
  });
});
