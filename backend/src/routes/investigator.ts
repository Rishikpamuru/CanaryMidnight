import { Router } from 'express';

import {
  ApiError,
  asyncRoute,
  requirePersona,
  type AppContext,
} from '../chain.js';

/**
 * The investigator's agent. It holds no secret and makes no writes: every
 * answer it gives is derived from public chain state, which is the point - an
 * investigator who had to trust this server would have gained nothing over
 * trusting the employer.
 */
export const investigatorRoutes = (ctx: AppContext): Router => {
  const router = Router();

  router.use((_req, _res, next) => {
    try {
      requirePersona(ctx, 'investigator');
      next();
    } catch (error) {
      next(error);
    }
  });

  router.get(
    '/disclosures',
    asyncRoute(ctx, async (req, res) => {
      const audience = typeof req.query.audience === 'string' ? req.query.audience : undefined;
      const disclosures = await ctx.chain.disclosures(audience);
      res.status(200).json({ audience: audience ?? null, disclosures });
    }),
  );

  router.get(
    '/verify/:disclosureId',
    asyncRoute(ctx, async (req, res) => {
      const id = Number.parseInt(String(req.params.disclosureId), 10);
      if (!Number.isInteger(id) || id < 0) {
        throw new ApiError(
          400,
          'VALIDATION',
          'disclosureId must be a non-negative integer.',
          'Use the id shown in the disclosure list.',
        );
      }

      const result = await ctx.chain.verifyDisclosure(id);
      if (result === null) {
        res.status(404).json({
          error: `No disclosure #${id} on this channel.`,
          code: 'NO_SUCH_REPORT',
          hint: 'Check the id, and that this agent points at the same contract address as the board.',
        });
        return;
      }

      res.status(200).json(result);
    }),
  );

  return router;
};
