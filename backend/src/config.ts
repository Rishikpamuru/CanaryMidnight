import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { PasswordValidationError, validatePassword } from '@midnight-ntwrk/midnight-js-utils';
import dotenv from 'dotenv';

dotenv.config();

export type Persona = 'employer' | 'employee' | 'investigator';

export const PERSONAS: readonly Persona[] = ['employer', 'employee', 'investigator'];

/**
 * A network profile bundles the network id with the endpoints that belong to it.
 * They are declared together, and read together, so that a preprod indexer can
 * never be paired with a preview network id - a mistake the Midnight docs call
 * out explicitly and which produces confusing "contract not found" failures
 * rather than an honest error.
 */
export type NetworkProfile = {
  readonly name: string;
  readonly networkId: 'preview';
  readonly node: string;
  readonly nodeWS: string;
  readonly indexer: string;
  readonly indexerWS: string;
  readonly faucet: string;
  readonly explorer: (address: string) => string;
};

const PROFILES: Readonly<Record<string, NetworkProfile>> = {
  preview: {
    name: 'preview',
    networkId: 'preview',
    node: 'https://rpc.preview.midnight.network',
    nodeWS: 'wss://rpc.preview.midnight.network',
    indexer: 'https://indexer.preview.midnight.network/api/v4/graphql',
    indexerWS: 'wss://indexer.preview.midnight.network/api/v4/graphql/ws',
    faucet: 'https://midnight-tmnight-preview.nethermind.dev/',
    // Verified against a real deployment - Night Scan's contract page lives at
    // /contracts/stream/<address> (a live SSE action feed), not /contract/<address>.
    explorer: (address: string) =>
      `https://explorer.preview.midnight.network/contracts/stream/${address}`,
  },
};

export type CanaryConfig = {
  readonly persona: Persona;
  readonly port: number;
  readonly profile: NetworkProfile;
  readonly proofServerUrl: string;
  readonly privateStateDbPath: string;
  readonly privateStateAccountId: string;
  readonly privateStatePassword: string;
  readonly walletSeed: string;
  /** `null` means read-only mode: the agent serves public reads and refuses writes. */
  readonly contractAddress: string | null;
  readonly zkConfigPath: string;
  readonly allowedOrigins: readonly string[];
};

/** Thrown for every boot-time configuration problem, so index.ts can print one clean block. */
export class ConfigError extends Error {
  constructor(
    message: string,
    readonly remediation: string,
  ) {
    super(message);
    this.name = 'ConfigError';
  }
}

const PASSWORD_RULE = [
  'PRIVATE_STATE_PASSWORD must satisfy the Midnight private-storage policy:',
  '  - at least 16 characters',
  '  - at least 3 of the 4 character classes (lowercase, uppercase, digits, symbols)',
  '  - no more than 3 identical characters in a row',
  '  - no run of 4 or more sequential characters (e.g. "abcd", "1234")',
].join('\n');

const required = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') {
    throw new ConfigError(
      `${name} is not set.`,
      `Copy .env.example to .env.<persona> and fill in ${name}.`,
    );
  }
  return value.trim();
};

const optional = (name: string): string | null => {
  const value = process.env[name];
  return value === undefined || value.trim() === '' ? null : value.trim();
};

const isHex = (value: string, byteLength: number): boolean =>
  new RegExp(`^[0-9a-fA-F]{${byteLength * 2}}$`).test(value);

/**
 * Refuse to boot when an MN_* override disagrees with the selected profile.
 * The variables exist in .env.example so the operator can see what they are
 * pointed at; they are not an invitation to mix networks.
 */
const assertProfileConsistency = (profile: NetworkProfile): void => {
  const checks: readonly [string, string][] = [
    ['MN_NODE_URL', profile.node],
    ['MN_INDEXER_URL', profile.indexer],
    ['MN_INDEXER_WS_URL', profile.indexerWS],
  ];
  for (const [name, expected] of checks) {
    const actual = optional(name);
    if (actual !== null && actual !== expected) {
      throw new ConfigError(
        `${name} is "${actual}" but NETWORK_PROFILE=${profile.name} expects "${expected}".`,
        [
          'Network id and endpoints must always travel together. Either remove the',
          `override so the ${profile.name} profile is used as published, or switch`,
          'NETWORK_PROFILE to the network these endpoints actually belong to.',
        ].join('\n'),
      );
    }
  }
};

/**
 * Record a hash of this persona's wallet seed and shout if another persona on
 * this machine is using the same one. Sharing one wallet across all three
 * agents still works on chain, but it quietly collapses the entire trust story
 * the demo is meant to show. Only SHA-256 prefixes are written, and only to a
 * local file - the seeds themselves never leave the process.
 */
const checkSeedIsolation = (
  persona: Persona,
  walletSeed: string,
  dbPath: string,
): string[] => {
  const warnings: string[] = [];
  const fingerprint = createHash('sha256').update(walletSeed).digest('hex').slice(0, 16);
  const registryPath = resolve(dirname(resolve(dbPath)), '.seed-fingerprints.json');

  let registry: Record<string, string> = {};
  try {
    mkdirSync(dirname(registryPath), { recursive: true });
    if (existsSync(registryPath)) {
      registry = JSON.parse(readFileSync(registryPath, 'utf8')) as Record<string, string>;
    }
  } catch {
    // A missing or corrupt registry is not worth failing a boot over; we simply
    // lose the ability to warn.
    return warnings;
  }

  for (const [other, otherFingerprint] of Object.entries(registry)) {
    if (other !== persona && otherFingerprint === fingerprint) {
      warnings.push(
        [
          `WALLET_SEED for "${persona}" is identical to the seed used by "${other}".`,
          'The demo will still run, but all three agents would then be paying fees',
          'from one wallet, which is exactly the linkage Canary is meant to avoid',
          'showing. Fund three separate Preview wallets - see README, "Funding".',
        ].join('\n'),
      );
    }
  }

  registry[persona] = fingerprint;
  try {
    writeFileSync(registryPath, JSON.stringify(registry, null, 2), 'utf8');
  } catch {
    // Non-fatal.
  }
  return warnings;
};

export type LoadedConfig = {
  readonly config: CanaryConfig;
  readonly warnings: readonly string[];
};

export const loadConfig = (): LoadedConfig => {
  const warnings: string[] = [];

  const persona = required('PERSONA').toLowerCase() as Persona;
  if (!PERSONAS.includes(persona)) {
    throw new ConfigError(
      `PERSONA must be one of ${PERSONAS.join(' | ')}, got "${persona}".`,
      'Each agent instance runs as exactly one persona. See .env.example.',
    );
  }

  const portRaw = required('PORT');
  const port = Number.parseInt(portRaw, 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new ConfigError(`PORT must be a TCP port number, got "${portRaw}".`, 'Use 3001/3002/3003.');
  }

  const profileName = required('NETWORK_PROFILE').toLowerCase();
  const profile = PROFILES[profileName];
  if (profile === undefined) {
    throw new ConfigError(
      `Unknown NETWORK_PROFILE "${profileName}".`,
      `Known profiles: ${Object.keys(PROFILES).join(', ')}. Canary targets Preview.`,
    );
  }
  assertProfileConsistency(profile);

  const proofServerUrl = optional('PROOF_SERVER_URL') ?? 'http://localhost:6300';

  const privateStateDbPath = optional('PRIVATE_STATE_DB_PATH') ?? `./data/${persona}`;
  const privateStateAccountId = required('PRIVATE_STATE_ACCOUNT_ID');

  const privateStatePassword = required('PRIVATE_STATE_PASSWORD');
  try {
    validatePassword(privateStatePassword);
  } catch (error) {
    const reason = error instanceof PasswordValidationError ? ` (${error.reason})` : '';
    throw new ConfigError(`PRIVATE_STATE_PASSWORD was rejected${reason}.`, PASSWORD_RULE);
  }

  const walletSeed = required('WALLET_SEED');
  if (!isHex(walletSeed, 32)) {
    throw new ConfigError(
      'WALLET_SEED must be exactly 64 hex characters (32 bytes).',
      'Generate one with:  node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
    );
  }

  const contractAddressRaw = optional('CONTRACT_ADDRESS');
  let contractAddress: string | null = null;
  if (contractAddressRaw !== null) {
    const normalised = contractAddressRaw.replace(/^0x/i, '');
    if (!isHex(normalised, 32)) {
      throw new ConfigError(
        `CONTRACT_ADDRESS "${contractAddressRaw}" is not a 64-character hex contract address.`,
        'Copy the "contractAddress" field out of deployment.preview.json, or unset it to boot read-only.',
      );
    }
    contractAddress = normalised;
  } else {
    warnings.push(
      [
        'CONTRACT_ADDRESS is not set - starting in READ-ONLY mode.',
        'Public reads work; every write endpoint will answer 503 NO_CONTRACT.',
        'Deploy with `pnpm deploy` and copy the address from deployment.preview.json.',
      ].join('\n'),
    );
  }

  warnings.push(...checkSeedIsolation(persona, walletSeed, privateStateDbPath));

  const zkConfigPath =
    optional('ZK_CONFIG_PATH') ?? resolve(process.cwd(), '..', 'contract', 'src', 'managed', 'canary');

  const allowedOrigins = (optional('ALLOWED_ORIGINS') ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  return {
    config: {
      persona,
      port,
      profile,
      proofServerUrl,
      privateStateDbPath,
      privateStateAccountId,
      privateStatePassword,
      walletSeed,
      contractAddress,
      zkConfigPath,
      allowedOrigins,
    },
    warnings,
  };
};

/** Cheap liveness probe used at boot and by GET /api/health. */
export const probeProofServer = async (url: string, timeoutMs = 2500): Promise<boolean> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(new URL('/health', url), { signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

export const PROOF_SERVER_REMEDIATION = [
  'The local proof server is not answering.',
  'It must run locally because it handles your private witness data.',
  '',
  '  docker compose up -d proof-server',
  '',
  'Then check http://localhost:6300/health. Until it is up, every endpoint that',
  'needs a proof will answer 503 PROOF_SERVER_DOWN.',
].join('\n');
