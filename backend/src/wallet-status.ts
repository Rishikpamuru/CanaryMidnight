/**
 * Read-only wallet status check: prints this persona's unshielded address and
 * current NIGHT/DUST balances, then exits. Does not deploy, does not register
 * for DUST, does not spend anything - safe to run before the wallet is funded,
 * to find out where to send the faucet request.
 *
 *   pnpm --filter @canary/backend run wallet:status   (employer, via dotenv)
 */
import { loadConfig } from './config.js';
import { buildProviders } from './providers.js';

const main = async (): Promise<void> => {
  const { config } = loadConfig();
  console.log(`Persona: ${config.persona}  Network: ${config.profile.name}`);

  const { wallet } = await buildProviders(config);
  try {
    console.log('Syncing wallet (this can take a moment on a fresh seed)...');
    await wallet.waitForSync();
    const balances = await wallet.balances();
    console.log('\n--- WALLET STATUS ---');
    console.log(`Unshielded address: ${balances.unshieldedAddress}`);
    console.log(`NIGHT: ${balances.night}`);
    console.log(`DUST:  ${balances.dust}`);
  } finally {
    await wallet.stop();
  }
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
