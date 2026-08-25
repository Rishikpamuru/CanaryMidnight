import {
  type CoinPublicKey,
  DustSecretKey,
  type EncPublicKey,
  type FinalizedTransaction,
  LedgerParameters,
  ZswapSecretKeys,
  unshieldedToken,
} from '@midnight-ntwrk/midnight-js-protocol/ledger';
import { getNetworkId } from '@midnight-ntwrk/midnight-js-network-id';
import {
  type MidnightProvider,
  type UnboundTransaction,
  type WalletProvider,
} from '@midnight-ntwrk/midnight-js-types';
import { ttlOneHour } from '@midnight-ntwrk/midnight-js-utils';
import {
  type DustWalletOptions,
  type EnvironmentConfiguration,
  FluentWalletBuilder,
} from '@midnight-ntwrk/testkit-js';
import { UnshieldedAddress } from '@midnight-ntwrk/wallet-sdk-address-format';
import { type FacadeState, type WalletFacade } from '@midnight-ntwrk/wallet-sdk-facade';
import { HDWallet, Roles } from '@midnight-ntwrk/wallet-sdk-hd';
import { createKeystore } from '@midnight-ntwrk/wallet-sdk-unshielded-wallet';
import * as Rx from 'rxjs';

import type { CanaryConfig } from './config.js';

type UnshieldedKeystore = {
  getPublicKey(): unknown;
  signData(payload: Uint8Array): string;
};

export type WalletBalances = {
  readonly night: string;
  readonly dust: string;
  readonly unshieldedAddress: string;
};

/**
 * Raised when a chain interaction fails for lack of DUST. It gets its own type
 * because the remedy (faucet, then wait for DUST to accrue) is nothing like the
 * remedy for any other failure, and the raw SDK message does not say so.
 */
export class InsufficientFundsError extends Error {
  constructor(readonly faucetUrl: string) {
    super('This agent has no DUST to pay for the transaction.');
    this.name = 'InsufficientFundsError';
  }
}

export const isInsufficientFunds = (error: unknown): boolean => {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return /InsufficientFunds|insufficient\s+(funds|dust|balance)|NotEnoughDust/i.test(text);
};

const derivedUnshieldedSeed = (seedHex: string): Uint8Array => {
  const result = HDWallet.fromSeed(Buffer.from(seedHex, 'hex'));
  if (result.type !== 'seedOk') {
    throw new Error(`WALLET_SEED was rejected by the HD wallet: ${result.type}`);
  }
  const derivation = result.hdWallet.selectAccount(0).selectRole(Roles.NightExternal).deriveKeyAt(0);
  if (derivation.type === 'keyOutOfBounds') {
    throw new Error('HD key derivation out of bounds for WALLET_SEED');
  }
  return derivation.key;
};

const isComplete = (progress: unknown): boolean => {
  if (progress === null || typeof progress !== 'object') {
    return false;
  }
  const candidate = progress as { isStrictlyComplete?: unknown };
  return (
    typeof candidate.isStrictlyComplete === 'function' &&
    (candidate.isStrictlyComplete as () => boolean)()
  );
};

const isSynced = (state: FacadeState): boolean =>
  isComplete(state.shielded.state.progress) &&
  isComplete(state.dust.state.progress) &&
  isComplete(state.unshielded.progress);

/**
 * The `walletProvider` and `midnightProvider` slots of MidnightProviders, backed
 * by one WalletFacade. One instance per persona: the three agents never share a
 * wallet, so nothing on chain links an employer's fee payments to an employee's.
 */
export class CanaryWallet implements WalletProvider, MidnightProvider {
  private constructor(
    readonly wallet: WalletFacade,
    private readonly zswapSecretKeys: ZswapSecretKeys,
    private readonly dustSecretKey: DustSecretKey,
    private readonly unshieldedKeystore: UnshieldedKeystore,
    private readonly faucetUrl: string,
  ) {}

  getCoinPublicKey(): CoinPublicKey {
    return this.zswapSecretKeys.coinPublicKey;
  }

  getEncryptionPublicKey(): EncPublicKey {
    return this.zswapSecretKeys.encryptionPublicKey;
  }

  async balanceTx(tx: UnboundTransaction, ttl: Date = ttlOneHour()): Promise<FinalizedTransaction> {
    try {
      const recipe = await this.wallet.balanceUnboundTransaction(
        tx,
        { shieldedSecretKeys: this.zswapSecretKeys, dustSecretKey: this.dustSecretKey },
        { ttl },
      );
      const signed = await this.wallet.signRecipe(recipe, (payload) =>
        this.unshieldedKeystore.signData(payload),
      );
      return await this.wallet.finalizeRecipe(signed);
    } catch (error) {
      if (isInsufficientFunds(error)) {
        throw new InsufficientFundsError(this.faucetUrl);
      }
      throw error;
    }
  }

  async submitTx(tx: FinalizedTransaction): Promise<string> {
    try {
      return await this.wallet.submitTransaction(tx);
    } catch (error) {
      if (isInsufficientFunds(error)) {
        throw new InsufficientFundsError(this.faucetUrl);
      }
      throw error;
    }
  }

  async start(): Promise<void> {
    await this.wallet.start(this.zswapSecretKeys, this.dustSecretKey);
  }

  async stop(): Promise<void> {
    await this.wallet.stop();
  }

  /** Wait until shielded, unshielded and DUST wallets have all caught up. */
  async waitForSync(): Promise<FacadeState> {
    return Rx.firstValueFrom(this.wallet.state().pipe(Rx.filter(isSynced)));
  }

  async balances(): Promise<WalletBalances> {
    const state = await Rx.firstValueFrom(this.wallet.state());
    const night = state.unshielded.balances[unshieldedToken().raw] ?? 0n;
    const dust = state.dust.balance(new Date());
    const address = UnshieldedAddress.codec.encode(getNetworkId(), state.unshielded.address);
    return {
      night: night.toString(),
      dust: dust.toString(),
      unshieldedAddress: address.toString(),
    };
  }

  /**
   * Register any unregistered NIGHT UTXOs for DUST generation, and wait for a
   * non-zero DUST balance.
   *
   * Skipping this is the single most common reason a first deployment fails with
   * `Wallet.InsufficientFunds`: NIGHT arrives from the faucet immediately, but it
   * generates no DUST - and DUST, not NIGHT, is what pays for transactions.
   */
  async ensureDust(timeoutMs = 10 * 60_000): Promise<bigint> {
    const dustState = await this.wallet.dust.waitForSyncedState();
    const unshielded = await Rx.firstValueFrom(this.wallet.unshielded.state);

    const existing = unshielded.balances[unshieldedToken().raw] ?? 0n;
    if (existing === 0n) {
      throw new InsufficientFundsError(this.faucetUrl);
    }

    const unregistered = unshielded.availableCoins.filter(
      (coin) => !coin.meta.registeredForDustGeneration,
    );

    if (unregistered.length > 0) {
      const recipe = await this.wallet.registerNightUtxosForDustGeneration(
        unregistered,
        this.unshieldedKeystore.getPublicKey() as never,
        (payload) => this.unshieldedKeystore.signData(payload),
        dustState.address,
      );
      const transaction = await this.wallet.finalizeRecipe(recipe);
      await this.wallet.submitTransaction(transaction);
    }

    return Rx.firstValueFrom(
      this.wallet.state().pipe(
        Rx.map((state) => state.dust.balance(new Date())),
        Rx.filter((balance) => balance > 0n),
        Rx.timeout({
          each: timeoutMs,
          with: () => {
            throw new InsufficientFundsError(this.faucetUrl);
          },
        }),
      ),
    );
  }

  static async build(config: CanaryConfig): Promise<CanaryWallet> {
    const environment: EnvironmentConfiguration = {
      walletNetworkId: config.profile.networkId,
      networkId: config.profile.networkId,
      indexer: config.profile.indexer,
      indexerWS: config.profile.indexerWS,
      node: config.profile.node,
      nodeWS: config.profile.nodeWS,
      proofServer: config.proofServerUrl,
      faucet: config.profile.faucet,
    };

    const dustOptions: DustWalletOptions = {
      ledgerParams: LedgerParameters.initialParameters(),
      additionalFeeOverhead: 1_000n,
      feeBlocksMargin: 5,
    };

    const built = (await FluentWalletBuilder.forEnvironment(environment)
      .withDustOptions(dustOptions)
      .withSeed(config.walletSeed)
      .buildWithoutStarting()) as unknown as {
      wallet: WalletFacade;
      seeds: { masterSeed: string; shielded: Uint8Array; dust: Uint8Array };
      keystore: UnshieldedKeystore;
    };

    // Derive the unshielded keystore from the configured seed rather than
    // trusting the builder's, so signing and DUST registration are provably tied
    // to the seed the operator put in .env.
    const keystore = createKeystore(
      derivedUnshieldedSeed(config.walletSeed),
      config.profile.networkId,
    ) as unknown as UnshieldedKeystore;

    return new CanaryWallet(
      built.wallet,
      ZswapSecretKeys.fromSeed(built.seeds.shielded),
      DustSecretKey.fromSeed(built.seeds.dust),
      keystore,
      config.profile.faucet,
    );
  }
}
