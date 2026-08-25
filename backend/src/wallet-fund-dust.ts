/**
 * Registers this persona's NIGHT for DUST generation and waits for a non-zero
 * DUST balance, then exits. This is the same step `deploy.ts` does for the
 * employer automatically - but only the employer deploys, so every other
 * persona needs to run this once, after funding from the faucet and before
 * their first real transaction (submitReport, proveAuthorship, ...).
 *
 *   dotenv -e ../.env.employee -- tsx src/wallet-fund-dust.ts
 */
import { loadConfig } from './config.js';
import { buildProviders } from './providers.js';

const main = async (): Promise<void> => {
  const { config } = loadConfig();
  console.log(`Persona: ${config.persona}  Network: ${config.profile.name}`);

  const { wallet } = await buildProviders(config);
  try {
    console.log('Syncing wallet...');
    await wallet.waitForSync();

    const before = await wallet.balances();
    console.log(`NIGHT: ${before.night}  DUST: ${before.dust} (before)`);

    console.log('Registering NIGHT for DUST generation and waiting for accrual...');
    const dust = await wallet.ensureDust();
    console.log(`DUST balance: ${dust}`);

    const after = await wallet.balances();
    console.log('\n--- DONE ---');
    console.log(`Unshielded address: ${after.unshieldedAddress}`);
    console.log(`NIGHT: ${after.night}`);
    console.log(`DUST:  ${after.dust}`);
  } finally {
    await wallet.stop();
  }
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
