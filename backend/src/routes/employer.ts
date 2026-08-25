import { Router } from 'express';

import {
  ApiError,
  asyncRoute,
  requirePersona,
  requireProofServer,
  type AppContext,
} from '../chain.js';
import { isHexOfLength } from '../crypto.js';

/**
 * The employer's agent. Note what is absent: there is no endpoint here that
 * generates, accepts, stores or reveals an employee secret. The employer's only
 * power over the channel is to publish commitments and to open new rounds.
 */
export const employerRoutes = (ctx: AppContext): Router => {
  const router = Router();

  router.use((_req, _res, next) => {
    try {
      requirePersona(ctx, 'employer');
      next();
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/enroll',
    asyncRoute(ctx, async (req, res) => {
      const body = (req.body ?? {}) as { commitment?: unknown; label?: unknown };

      if (typeof body.commitment !== 'string' || !isHexOfLength(body.commitment, 32)) {
        // Rejected before any chain call: a malformed commitment costs a
        // transaction fee to discover on chain, and tells you less.
        throw new ApiError(
          400,
          'VALIDATION',
          'commitment must be exactly 64 hexadecimal characters (32 bytes).',
          'Ask the employee to paste the commitment their agent showed them. It is a hash, not their secret - if what you were given is 64 hex characters but was labelled "secret", stop and ask again.',
        );
      }
      const commitment = body.commitment.trim().replace(/^0x/i, '').toLowerCase();

      const label =
        typeof body.label === 'string' && body.label.trim() !== '' ? body.label.trim() : null;
      if (label !== null && label.length > 120) {
        throw new ApiError(400, 'VALIDATION', 'label must be 120 characters or fewer.', 'Shorten the label.');
      }

      requireProofServer(ctx);

      const existing = await ctx.chain.enrollments({ fresh: true });
      const duplicate = existing.find((entry) => entry.commitment === commitment) ?? null;

      const { txId, leafIndex } = await ctx.chain.enroll(commitment);

      // The label is local bookkeeping for the employer, held in their own
      // encrypted private state. It is never an argument to any circuit, so it
      // cannot end up on chain.
      if (label !== null) {
        const state = await ctx.chain.privateState();
        await ctx.chain.writePrivateState({
          ...state,
          labels: { ...state.labels, [commitment]: label },
        });
      }

      const channel = await ctx.chain.channel();

      res.status(201).json({
        txId,
        leafIndex,
        newRoot: channel.merkleRoot,
        enrolledCount: channel.enrolledCount,
        capacity: channel.capacity,
        warning:
          duplicate === null
            ? null
            : `This commitment is already enrolled at index ${duplicate.leafIndex}. The contract accepts it, but both entries belong to whoever holds that one secret - they still only get one report per round.`,
      });
    }),
  );

  router.post(
    '/round/advance',
    asyncRoute(ctx, async (_req, res) => {
      requireProofServer(ctx);
      const { txId, roundId } = await ctx.chain.advanceRound();
      res.status(200).json({
        txId,
        roundId,
        note: 'Every enrolled employee may file one report again. Nullifiers from earlier rounds stay spent forever.',
      });
    }),
  );

  router.get(
    '/enrollments',
    asyncRoute(ctx, async (_req, res) => {
      const [enrollments, privateState, channel] = await Promise.all([
        ctx.chain.enrollments({ fresh: true }),
        ctx.chain.privateState(),
        ctx.chain.channel(),
      ]);

      res.status(200).json({
        roundId: channel.roundId,
        enrolledCount: channel.enrolledCount,
        capacity: channel.capacity,
        full: channel.enrolledCount >= channel.capacity,
        enrollments: enrollments.map((entry) => ({
          ...entry,
          label: privateState.labels[entry.commitment] ?? null,
        })),
      });
    }),
  );

  return router;
};
