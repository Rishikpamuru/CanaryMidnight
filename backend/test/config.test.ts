/**
 * Adversarial tests for backend/src/config.ts: password policy, network-profile
 * mixing, missing CONTRACT_ADDRESS (read-only boot), and boundary/malformed env
 * values. `loadConfig` reads `process.env` at call time (not just import time,
 * since `required`/`optional` read live), so each test sets a clean env and
 * resets modules to avoid dotenv-loaded leakage between tests.
 */
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// loadConfig()'s checkSeedIsolation() writes a real `.seed-fingerprints.json`
// next to PRIVATE_STATE_DB_PATH as a side effect of every successful boot.
// Point it at a scratch tmp dir per test run so this suite does not leave
// files behind in the repo (PRIVATE_STATE_DB_PATH otherwise defaults to
// `./data/<persona>`, relative to cwd).
const scratchDbPath = join(tmpdir(), `canary-breaker-config-${Date.now()}-${Math.random().toString(36).slice(2)}`);

const REQUIRED_BASE = {
  PERSONA: 'employee',
  PORT: '3002',
  NETWORK_PROFILE: 'preview',
  PRIVATE_STATE_ACCOUNT_ID: 'acct-1',
  PRIVATE_STATE_PASSWORD: 'Tr0ub4dor&Zebra!Kite#91', // passes the policy
  WALLET_SEED: 'ab'.repeat(32),
  PRIVATE_STATE_DB_PATH: scratchDbPath,
};

const ENV_KEYS = [
  ...Object.keys(REQUIRED_BASE),
  'MN_NODE_URL',
  'MN_INDEXER_URL',
  'MN_INDEXER_WS_URL',
  'PROOF_SERVER_URL',
  'PRIVATE_STATE_DB_PATH',
  'CONTRACT_ADDRESS',
  'ZK_CONFIG_PATH',
  'ALLOWED_ORIGINS',
];

const originalEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) originalEnv[key] = process.env[key];
  for (const key of ENV_KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(REQUIRED_BASE)) process.env[key] = value;
  vi.resetModules();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

afterEach(() => {
  rmSync(scratchDbPath, { recursive: true, force: true });
  // checkSeedIsolation() writes next to dirname(PRIVATE_STATE_DB_PATH), i.e.
  // directly in the OS tmp dir here (scratchDbPath is a single leaf dir under it).
  rmSync(join(tmpdir(), '.seed-fingerprints.json'), { force: true });
});

const importConfig = async () => import('../src/config.js');

describe('config.ts - password policy', () => {
  it('accepts a password meeting the documented policy', async () => {
    const { loadConfig } = await importConfig();
    expect(() => loadConfig()).not.toThrow();
  });

  it('rejects a password shorter than 16 characters', async () => {
    process.env.PRIVATE_STATE_PASSWORD = 'Sh0rt!Pw';
    const { loadConfig, ConfigError } = await importConfig();
    expect(() => loadConfig()).toThrow(ConfigError);
  });

  it('rejects a password with fewer than 3 of the 4 character classes', async () => {
    process.env.PRIVATE_STATE_PASSWORD = 'alllowercaseletters'; // only 1 class
    const { loadConfig } = await importConfig();
    expect(() => loadConfig()).toThrow();
  });

  it('rejects a password with 4+ identical characters in a row', async () => {
    process.env.PRIVATE_STATE_PASSWORD = 'Aaaa1111Bbbb!!!!Zz';
    const { loadConfig } = await importConfig();
    expect(() => loadConfig()).toThrow();
  });

  it('rejects a password with a run of 4+ sequential characters', async () => {
    process.env.PRIVATE_STATE_PASSWORD = 'MyPass1234WordIsGood!';
    const { loadConfig } = await importConfig();
    expect(() => loadConfig()).toThrow();
  });

  it('rejects an empty password (falls through to the "not set" branch)', async () => {
    process.env.PRIVATE_STATE_PASSWORD = '';
    const { loadConfig, ConfigError } = await importConfig();
    expect(() => loadConfig()).toThrow(ConfigError);
  });
});

describe('config.ts - network profile mixing', () => {
  it('boots fine when MN_* overrides exactly match the selected profile', async () => {
    process.env.MN_NODE_URL = 'https://rpc.preview.midnight.network';
    process.env.MN_INDEXER_URL = 'https://indexer.preview.midnight.network/api/v4/graphql';
    process.env.MN_INDEXER_WS_URL = 'wss://indexer.preview.midnight.network/api/v4/graphql/ws';
    const { loadConfig } = await importConfig();
    expect(() => loadConfig()).not.toThrow();
  });

  it('refuses to boot when MN_NODE_URL disagrees with NETWORK_PROFILE=preview', async () => {
    process.env.MN_NODE_URL = 'https://rpc.preprod.midnight.network';
    const { loadConfig, ConfigError } = await importConfig();
    expect(() => loadConfig()).toThrow(ConfigError);
  });

  it('refuses to boot when MN_INDEXER_URL disagrees with the profile', async () => {
    process.env.MN_INDEXER_URL = 'https://indexer.mainnet.midnight.network/api/v4/graphql';
    const { loadConfig, ConfigError } = await importConfig();
    expect(() => loadConfig()).toThrow(ConfigError);
  });

  it('rejects an unknown NETWORK_PROFILE', async () => {
    process.env.NETWORK_PROFILE = 'mainnet';
    const { loadConfig, ConfigError } = await importConfig();
    expect(() => loadConfig()).toThrow(ConfigError);
  });
});

describe('config.ts - CONTRACT_ADDRESS / read-only boot', () => {
  it('boots read-only with a warning when CONTRACT_ADDRESS is unset', async () => {
    const { loadConfig } = await importConfig();
    const { config, warnings } = loadConfig();
    expect(config.contractAddress).toBeNull();
    expect(warnings.some((warning) => warning.includes('READ-ONLY'))).toBe(true);
  });

  it('rejects a CONTRACT_ADDRESS that is not 64 hex characters', async () => {
    process.env.CONTRACT_ADDRESS = '0xdeadbeef';
    const { loadConfig, ConfigError } = await importConfig();
    expect(() => loadConfig()).toThrow(ConfigError);
  });

  it('accepts a well-formed 64-hex-character CONTRACT_ADDRESS (with 0x prefix stripped)', async () => {
    process.env.CONTRACT_ADDRESS = `0x${'ab'.repeat(32)}`;
    const { loadConfig } = await importConfig();
    const { config } = loadConfig();
    expect(config.contractAddress).toBe('ab'.repeat(32));
  });
});

describe('config.ts - other boundary values', () => {
  it('rejects PORT=0', async () => {
    process.env.PORT = '0';
    const { loadConfig, ConfigError } = await importConfig();
    expect(() => loadConfig()).toThrow(ConfigError);
  });

  it('rejects PORT=65536 (out of TCP range)', async () => {
    process.env.PORT = '65536';
    const { loadConfig, ConfigError } = await importConfig();
    expect(() => loadConfig()).toThrow(ConfigError);
  });

  it('rejects a negative PORT', async () => {
    process.env.PORT = '-1';
    const { loadConfig, ConfigError } = await importConfig();
    expect(() => loadConfig()).toThrow(ConfigError);
  });

  it('rejects an unknown PERSONA', async () => {
    process.env.PERSONA = 'admin';
    const { loadConfig, ConfigError } = await importConfig();
    expect(() => loadConfig()).toThrow(ConfigError);
  });

  it('is case-insensitive on PERSONA', async () => {
    process.env.PERSONA = 'EMPLOYEE';
    const { loadConfig } = await importConfig();
    const { config } = loadConfig();
    expect(config.persona).toBe('employee');
  });

  it('rejects a WALLET_SEED that is not 64 hex characters', async () => {
    process.env.WALLET_SEED = 'not-hex';
    const { loadConfig, ConfigError } = await importConfig();
    expect(() => loadConfig()).toThrow(ConfigError);
  });

  it('rejects a WALLET_SEED that is 63 hex characters (one short)', async () => {
    process.env.WALLET_SEED = 'a'.repeat(63);
    const { loadConfig, ConfigError } = await importConfig();
    expect(() => loadConfig()).toThrow(ConfigError);
  });

  it('rejects a missing required field (PRIVATE_STATE_ACCOUNT_ID)', async () => {
    delete process.env.PRIVATE_STATE_ACCOUNT_ID;
    const { loadConfig, ConfigError } = await importConfig();
    expect(() => loadConfig()).toThrow(ConfigError);
  });
});
