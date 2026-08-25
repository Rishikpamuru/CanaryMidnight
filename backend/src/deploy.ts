/**
 * One-shot deployment of the Canary contract to Midnight Preview.
 *
 *   pnpm deploy                # refuses if deployment.preview.json exists
 *   pnpm deploy -- --force     # deliberately replaces it
 *
 * Run this from the EMPLOYER agent's environment: the owner secret it uses is
 * written into the employer's private state, and only that agent will ever be
 * able to enrol employees or advance the round on the resulting channel.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CanaryCompiledContract, canaryPrivateStateKey, createCanaryPrivateState } from '@canary/contract';
import { deployContract } from '@midnight-ntwrk/midnight-js-contracts';

import { ConfigError, loadConfig } from './config.js';
import { generateSecret, ownerPublicKey, toHex } from './crypto.js';
import { buildProviders, type CanaryContract } from './providers.js';
import { InsufficientFundsError } from './wallet.js';

const DEPLOYMENT_FILE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'deployment.preview.json',
);

const args = process.argv.slice(2);
const force = args.includes('--force');

const fail = (title: string, body: string): never => {
  console.error(`\n--- ${title} ---\n${body}\n`);
  process.exit(1);
};

const main = async (): Promise<void> => {
  const { config, warnings } = loadConfig();
  for (const warning of warnings) {
    // CONTRACT_ADDRESS being unset is expected here; it is what we are about to
    // produce.
    if (!warning.startsWith('CONTRACT_ADDRESS is not set')) {
      console.warn(`\nWARNING: ${warning}\n`);
    }
  }

  if (config.persona !== 'employer') {
    fail(
      'WRONG PERSONA',
      [
        `This .env has PERSONA=${config.persona}.`,
        '',
        'Deploy from the employer environment. The owner secret is stored in the',
        'deploying agent\'s private state and cannot be moved afterwards - deploying',
        'from the wrong persona would leave nobody able to enrol employees.',
      ].join('\n'),
    );
  }

  if (existsSync(DEPLOYMENT_FILE) && !force) {
    fail(
      'ALREADY DEPLOYED',
      [
        `${DEPLOYMENT_FILE} already exists.`,
        '',
        'Redeploying creates a brand new channel: a new address, an empty enrolled',
        'set, and no reports. Every existing credential stops working against it.',
        '',
        'If that is genuinely what you want:  pnpm deploy -- --force',
      ].join('\n'),
    );
  }

  const channelName = (process.env.CHANNEL_NAME ?? 'Canary - Internal Reporting Channel').trim();
  if (channelName === '') {
    fail('CONFIGURATION ERROR', 'CHANNEL_NAME must not be empty.');
  }

  console.log(`Deploying Canary to ${config.profile.name} (${config.profile.node})`);

  const { providers, wallet } = await buildProviders(config);

  try {
    console.log('Syncing wallet...');
    await wallet.waitForSync();

    console.log('Checking DUST...');
    const dust = await wallet.ensureDust();
    console.log(`DUST balance: ${dust}`);

    // Reuse the employer's existing owner secret if there is one, so that a
    // --force redeploy keeps the same authority rather than silently minting a
    // new one. The previous channel's address is the only place that secret can
    // be filed under, so it comes from the deployment record we are replacing.
    let ownerSecret: Uint8Array | null = null;
    if (existsSync(DEPLOYMENT_FILE)) {
      try {
        const previous = JSON.parse(readFileSync(DEPLOYMENT_FILE, 'utf8')) as {
          contractAddress?: string;
        };
        if (typeof previous.contractAddress === 'string') {
          providers.privateStateProvider.setContractAddress(previous.contractAddress);
          const carried = await providers.privateStateProvider.get(canaryPrivateStateKey);
          ownerSecret = carried?.secret ?? null;
          if (ownerSecret !== null) {
            console.log('Reusing the owner secret from the previous deployment.');
          }
        }
      } catch {
        // A missing or unreadable previous record just means a fresh owner key.
      }
    }
    ownerSecret ??= generateSecret();
    const ownerKey = ownerPublicKey(ownerSecret);

    console.log(`Owner public key: ${toHex(ownerKey)}`);
    console.log('Submitting deployment transaction (this generates a proof and can take a while)...');

    const deployed = await deployContract<CanaryContract>(providers, {
      compiledContract: CanaryCompiledContract,
      args: [ownerKey, channelName],
      privateStateId: canaryPrivateStateKey,
      initialPrivateState: {
        ...createCanaryPrivateState(''),
        secret: ownerSecret,
      },
    });

    const contractAddress = deployed.deployTxData.public.contractAddress;

    // Re-key the private state to the address we just created, so the employer
    // agent finds its owner secret when it next starts against this channel.
    providers.privateStateProvider.setContractAddress(contractAddress);
    await providers.privateStateProvider.set(canaryPrivateStateKey, {
      ...createCanaryPrivateState(contractAddress),
      secret: ownerSecret,
    });

    const record = {
      contractAddress,
      networkId: config.profile.networkId,
      channelName,
      deployedAt: new Date().toISOString(),
      ownerKey: toHex(ownerKey),
      txId: deployed.deployTxData.public.txId,
    };

    writeFileSync(DEPLOYMENT_FILE, `${JSON.stringify(record, null, 2)}\n`, 'utf8');

    console.log('\n--- DEPLOYED ---');
    console.log(JSON.stringify(record, null, 2));
    console.log(`\nExplorer: ${config.profile.explorer(contractAddress)}`);
    console.log('\nNext: put this into every agent\'s .env and restart them:');
    console.log(`  CONTRACT_ADDRESS=${contractAddress}`);
    console.log(`\nRecorded in ${DEPLOYMENT_FILE} - commit it: it is the proof of deployment.`);
  } finally {
    await wallet.stop();
  }
};

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    if (error instanceof ConfigError) {
      fail('CONFIGURATION ERROR', `${error.message}\n\n${error.remediation}`);
    }
    if (error instanceof InsufficientFundsError) {
      fail(
        'INSUFFICIENT FUNDS',
        [
          'The deploying wallet cannot pay for the transaction.',
          '',
          `1. Request tNIGHT from the Preview faucet: ${error.faucetUrl}`,
          '2. Wait. NIGHT does not pay fees; it has to be registered for DUST',
          '   generation, and DUST accrues over several minutes.',
          '3. Re-run `pnpm deploy`. This script registers your NIGHT UTXOs for you',
          '   and waits for a non-zero DUST balance before submitting.',
        ].join('\n'),
      );
    }
    console.error(error);
    process.exit(1);
  });
