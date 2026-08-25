import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';

import {
  ApiError,
  CanaryChain,
  sendApiError,
  toApiError,
  type AppContext,
  type HealthState,
} from './chain.js';
import {
  ConfigError,
  loadConfig,
  probeProofServer,
  PROOF_SERVER_REMEDIATION,
} from './config.js';
import { buildProviders, PrivateStateAccessError } from './providers.js';
import { employeeRoutes } from './routes/employee.js';
import { employerRoutes } from './routes/employer.js';
import { investigatorRoutes } from './routes/investigator.js';
import { publicRoutes } from './routes/public.js';

const banner = (title: string, body: string): string =>
  ['', `--- ${title} ---`, body, '-'.repeat(title.length + 8), ''].join('\n');

const main = async (): Promise<void> => {
  const { config, warnings } = loadConfig();

  console.log(`Canary agent starting: persona=${config.persona} network=${config.profile.name}`);
  for (const warning of warnings) {
    console.warn(banner('WARNING', warning));
  }

  const health: HealthState = { proofServerUp: false, indexerError: null };
  health.proofServerUp = await probeProofServer(config.proofServerUrl);
  if (!health.proofServerUp) {
    // Not fatal: the agent still serves the public board and reports its own
    // brokenness through /api/health, which is more useful than refusing to
    // start and leaving the UI with nothing to explain.
    console.warn(banner('PROOF SERVER UNAVAILABLE', PROOF_SERVER_REMEDIATION));
  }

  const { providers, wallet } = await buildProviders(config);
  const chain = await CanaryChain.connect(config, providers, wallet);

  const ctx: AppContext = { config, chain, health };

  const app = express();
  app.use(express.json({ limit: '64kb' }));
  app.use(
    cors({
      origin: config.allowedOrigins.length > 0 ? [...config.allowedOrigins] : true,
    }),
  );

  // Public endpoints are served by every persona, so the board works no matter
  // which agent the browser happens to be pointed at.
  app.use('/api', publicRoutes(ctx));

  switch (config.persona) {
    case 'employer':
      app.use('/api/employer', employerRoutes(ctx));
      break;
    case 'employee':
      app.use('/api/employee', employeeRoutes(ctx));
      break;
    case 'investigator':
      app.use('/api/investigator', investigatorRoutes(ctx));
      break;
  }

  app.use((req: Request, res: Response) => {
    res.status(404).json({
      error: `No endpoint ${req.method} ${req.path} on the ${config.persona} agent.`,
      code: 'VALIDATION',
      hint: 'Each persona only mounts its own routes. Check which agent port the UI is calling.',
    });
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    sendApiError(res, toApiError(error, config.profile.faucet));
  });

  app.listen(config.port, () => {
    console.log(`Canary ${config.persona} agent listening on http://localhost:${config.port}`);
    if (chain.readOnly) {
      console.log('Mode: READ-ONLY (no CONTRACT_ADDRESS). Write endpoints will answer 503.');
    } else {
      console.log(`Contract: ${config.contractAddress}`);
      console.log(`Explorer: ${config.profile.explorer(config.contractAddress as string)}`);
    }
  });

  const shutdown = async (): Promise<void> => {
    console.log('\nStopping wallet...');
    try {
      await wallet.stop();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
};

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    console.error(banner('CONFIGURATION ERROR', `${error.message}\n\n${error.remediation}`));
    process.exit(1);
  }
  if (error instanceof PrivateStateAccessError) {
    console.error(banner('PRIVATE STATE ERROR', `${error.message}\n\n${error.remediation}`));
    process.exit(1);
  }
  if (error instanceof ApiError) {
    console.error(banner(error.code, `${error.message}\n\n${error.hint}`));
    process.exit(1);
  }
  console.error(error);
  process.exit(1);
});
