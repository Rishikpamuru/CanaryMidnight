/**
 * Wrong password against an EXISTING private-state DB must surface an error,
 * never silently reinitialise. This uses the REAL
 * `@midnight-ntwrk/midnight-js-level-private-state-provider` package (real
 * encrypted LevelDB on disk), not a mock, and pipes its real failure through
 * `providers.ts`'s `classifyPrivateStateError` to check the classification the
 * operator actually sees.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { levelPrivateStateProvider } from '@midnight-ntwrk/midnight-js-level-private-state-provider';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { classifyPrivateStateError, PrivateStateAccessError } from '../src/providers.js';

const key = 'canaryPrivateState';
const addr = 'aa'.repeat(32);
const CORRECT_PASSWORD = 'Tr0ub4dor&Zebra!Kite#91';
const WRONG_PASSWORD = 'Gr0mble#Falcon&Kite!73q';

let dbPath: string;

const makeProvider = (password: string) => {
  const provider = levelPrivateStateProvider<'canaryPrivateState', { secret: Uint8Array | null }>({
    midnightDbName: dbPath,
    privateStateStoreName: 'canary-employee-private-state',
    signingKeyStoreName: 'canary-employee-signing-keys',
    privateStoragePasswordProvider: () => password,
    accountId: 'acct-1',
  });
  provider.setContractAddress(addr);
  return provider;
};

beforeEach(() => {
  dbPath = join(tmpdir(), `canary-breaker-privstate-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dbPath, { recursive: true });
});

afterEach(() => {
  rmSync(dbPath, { recursive: true, force: true });
});

describe('wrong password against an existing private-state DB (real LevelDB, real crypto)', () => {
  it('the correct password can write then read back the credential', async () => {
    const provider = makeProvider(CORRECT_PASSWORD);
    await provider.set(key, { secret: new Uint8Array(32).fill(3) });
    const readBack = await provider.get(key);
    expect(readBack?.secret).toHaveLength(32);
  });

  it('the wrong password against an existing store throws rather than returning null/undefined (which chain.ts would treat as "no credential yet")', async () => {
    const writer = makeProvider(CORRECT_PASSWORD);
    await writer.set(key, { secret: new Uint8Array(32).fill(3) });

    const reader = makeProvider(WRONG_PASSWORD);
    await expect(reader.get(key)).rejects.toBeTruthy();
  });

  it('classifyPrivateStateError, run against the REAL error the SDK throws for a wrong password, should classify it as "decryption" so the operator sees the helpful remediation - THIS IS WHAT chain.ts RELIES ON to avoid silently reinitialising', async () => {
    const writer = makeProvider(CORRECT_PASSWORD);
    await writer.set(key, { secret: new Uint8Array(32).fill(3) });

    const reader = makeProvider(WRONG_PASSWORD);
    let captured: unknown = null;
    try {
      await reader.get(key);
    } catch (error) {
      captured = error;
    }
    expect(captured).not.toBeNull();

    const classified = classifyPrivateStateError(captured, dbPath);
    expect(classified).toBeInstanceOf(PrivateStateAccessError);

    // What the spec / threat model actually require: never silently reinit.
    // classifyPrivateStateError always throws something (satisfied above) -
    // but chain.ts's operator-facing remediation text is only the helpful
    // "this almost always means the wrong password" message when kind ===
    // 'decryption'. Assert the real SDK failure is actually recognised as such.
    expect(classified.kind).toBe('decryption');
  });
});
