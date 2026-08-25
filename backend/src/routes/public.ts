import { Router } from 'express';

import {
  ApiError,
  asyncRoute,
  type AppContext,
} from '../chain.js';
import { probeProofServer } from '../config.js';

/**
 * Endpoints every persona serves. The public case board reads only these, so a
 * visitor never has to talk to an agent that holds anybody's secret.
 */
export const publicRoutes = (ctx: AppContext): Router => {
  const router = Router();

  router.get(
    '/channel',
    asyncRoute(ctx, async (_req, res) => {
      if (ctx.chain.readOnly) {
        throw new ApiError(
          503,
          'NO_CONTRACT',
          'No channel is configured on this agent.',
          'Set CONTRACT_ADDRESS from deployment.preview.json and restart.',
        );
      }
      res.status(200).json(await ctx.chain.channel());
    }),
  );

  router.get(
    '/reports',
    asyncRoute(ctx, async (_req, res) => {
      if (ctx.chain.readOnly) {
        throw new ApiError(
          503,
          'NO_CONTRACT',
          'No channel is configured on this agent.',
          'Set CONTRACT_ADDRESS from deployment.preview.json and restart.',
        );
      }
      res.status(200).json({ reports: await ctx.chain.reports() });
    }),
  );

  router.get(
    '/reports/:id',
    asyncRoute(ctx, async (req, res) => {
      const id = Number.parseInt(String(req.params.id), 10);
      if (!Number.isInteger(id) || id < 0) {
        throw new ApiError(400, 'VALIDATION', 'Report id must be a non-negative integer.', 'Use the id shown on the board.');
      }
      const report = await ctx.chain.report(id);
      if (report === null) {
        throw new ApiError(404, 'NO_SUCH_REPORT', `No report #${id} on this channel.`, 'Check the id on the public board.');
      }
      res.status(200).json(report);
    }),
  );

  /**
   * Never fails: the UI banner depends on being able to ask "what is broken?"
   * even while everything is broken.
   */
  router.get('/health', (_req, res) => {
    void (async () => {
      ctx.health.proofServerUp = await probeProofServer(ctx.config.proofServerUrl);

      let indexer: 'up' | 'down' = 'up';
      let roundId: number | null = null;
      if (!ctx.chain.readOnly) {
        try {
          const channel = await ctx.chain.channel();
          roundId = channel.roundId;
          ctx.health.indexerError = null;
        } catch (error) {
          indexer = 'down';
          ctx.health.indexerError = error instanceof Error ? error.message : String(error);
        }
      }

      res.status(200).json({
        persona: ctx.config.persona,
        networkProfile: ctx.config.profile.name,
        networkId: ctx.config.profile.networkId,
        contractAddress: ctx.chain.contractAddress,
        readOnly: ctx.chain.readOnly,
        proofServer: {
          url: ctx.config.proofServerUrl,
          status: ctx.health.proofServerUp ? 'up' : 'down',
        },
        indexer: {
          url: ctx.config.profile.indexer,
          status: indexer,
          error: ctx.health.indexerError,
        },
        roundId,
      });
    })();
  });

  return router;
};
