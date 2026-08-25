import { CATEGORIES, FIELD_SIZES } from '@canary/contract';
import { Router } from 'express';

import {
  ApiError,
  asyncRoute,
  requirePersona,
  requireProofServer,
  type AppContext,
} from '../chain.js';
import {
  byteLength,
  commitmentOf,
  fromHex,
  generateSecret,
  isHexOfLength,
  toHex,
} from '../crypto.js';

const CATEGORY_IDS = new Set<number>(CATEGORIES.map((category) => category.id));

/**
 * The employee's agent. The secret is created here, stored here, and used here.
 * It is never sent to the employer, to the investigator, or to the chain.
 */
export const employeeRoutes = (ctx: AppContext): Router => {
  const router = Router();

  router.use((_req, _res, next) => {
    try {
      requirePersona(ctx, 'employee');
      next();
    } catch (error) {
      next(error);
    }
  });

  const requireSecret = async (): Promise<Uint8Array> => {
    const state = await ctx.chain.privateState();
    if (state.secret === null) {
      throw new ApiError(
        403,
        'NO_CREDENTIAL',
        'This agent holds no credential yet.',
        'Generate one on the Employee page, or import an existing secret, before filing anything.',
      );
    }
    return state.secret;
  };

  /**
   * Create the credential. The secret is returned exactly once, at creation:
   * after this response there is no endpoint anywhere that will hand it back,
   * because a secret that an API can be persuaded to re-emit is a secret an
   * attacker can ask for.
   */
  router.post(
    '/credential',
    asyncRoute(ctx, async (_req, res) => {
      const state = await ctx.chain.privateState();

      if (state.secret !== null) {
        res.status(200).json({
          commitment: toHex(commitmentOf(state.secret)),
          secretHex: null,
          alreadyExisted: true,
          note: 'A credential already exists in this agent. The secret is shown once, at creation, and never again.',
        });
        return;
      }

      const secret = generateSecret();
      await ctx.chain.writePrivateState({ ...state, secret });

      res.status(201).json({
        commitment: toHex(commitmentOf(secret)),
        secretHex: toHex(secret),
        alreadyExisted: false,
        warning:
          'Save this secret now. It is stored only in this agent instance and Canary cannot recover it. Lose it and you permanently lose the ability to file a report or to prove you wrote one.',
      });
    }),
  );

  router.post(
    '/credential/import',
    asyncRoute(ctx, async (req, res) => {
      const body = (req.body ?? {}) as { secretHex?: unknown };
      if (typeof body.secretHex !== 'string' || !isHexOfLength(body.secretHex, FIELD_SIZES.secret)) {
        throw new ApiError(
          400,
          'VALIDATION',
          'secretHex must be exactly 64 hexadecimal characters (32 bytes).',
          'Paste the contents of the recovery file you downloaded when the credential was created.',
        );
      }

      const secret = fromHex(body.secretHex);
      const state = await ctx.chain.privateState();
      await ctx.chain.writePrivateState({ ...state, secret });

      const commitment = toHex(commitmentOf(secret));
      const leafIndex = ctx.chain.readOnly ? null : await ctx.chain.leafIndexFor(commitment, { fresh: true });

      res.status(200).json({
        commitment,
        replacedExisting: state.secret !== null,
        isEnrolled: leafIndex !== null,
        leafIndex,
        note:
          leafIndex === null
            ? 'This secret is valid but its commitment is not enrolled on this channel. Ask your employer to enrol it.'
            : null,
      });
    }),
  );

  router.get(
    '/status',
    asyncRoute(ctx, async (_req, res) => {
      const state = await ctx.chain.privateState();

      if (state.secret === null) {
        res.status(200).json({
          hasSecret: false,
          commitment: null,
          isEnrolled: false,
          leafIndex: null,
          roundId: null,
          hasReportedThisRound: false,
          readOnly: ctx.chain.readOnly,
        });
        return;
      }

      const commitment = toHex(commitmentOf(state.secret));

      if (ctx.chain.readOnly) {
        res.status(200).json({
          hasSecret: true,
          commitment,
          isEnrolled: false,
          leafIndex: null,
          roundId: null,
          hasReportedThisRound: false,
          readOnly: true,
        });
        return;
      }

      const [channel, leafIndex, hasReported] = await Promise.all([
        ctx.chain.channel(),
        ctx.chain.leafIndexFor(commitment, { fresh: true }),
        ctx.chain.hasReportedThisRound(state.secret),
      ]);

      // Keep the cached index honest, purely for display.
      if (leafIndex !== state.leafIndex) {
        await ctx.chain.writePrivateState({ ...state, leafIndex });
      }

      res.status(200).json({
        hasSecret: true,
        commitment,
        isEnrolled: leafIndex !== null,
        leafIndex,
        roundId: channel.roundId,
        hasReportedThisRound: hasReported,
        readOnly: false,
      });
    }),
  );

  router.post(
    '/report',
    asyncRoute(ctx, async (req, res) => {
      const body = (req.body ?? {}) as { category?: unknown; body?: unknown };

      const category = Number(body.category);
      if (!Number.isInteger(category) || !CATEGORY_IDS.has(category)) {
        throw new ApiError(
          400,
          'VALIDATION',
          'category must be one of the published category ids.',
          `Valid ids: ${CATEGORIES.map((entry) => `${entry.id} (${entry.label})`).join(', ')}.`,
        );
      }

      if (typeof body.body !== 'string') {
        throw new ApiError(400, 'VALIDATION', 'body must be a string.', 'Write the allegation in the report box.');
      }
      const text = body.body.trim();
      if (text === '') {
        throw new ApiError(
          400,
          'VALIDATION',
          'A report body of only whitespace is empty.',
          'Describe what happened. The text is published verbatim.',
        );
      }
      if (byteLength(text) > FIELD_SIZES.body) {
        throw new ApiError(
          400,
          'VALIDATION',
          `The report body is ${byteLength(text)} bytes; the limit is ${FIELD_SIZES.body} bytes.`,
          'The limit is measured in UTF-8 bytes, not characters: accented letters cost 2 bytes each and emoji cost 4.',
        );
      }

      const secret = await requireSecret();
      requireProofServer(ctx);

      const result = await ctx.chain.submitReport(secret, category, text);
      res.status(201).json({
        ...result,
        note: 'Your report is public. Nothing in the transaction says which enrolled employee filed it.',
      });
    }),
  );

  router.post(
    '/disclose',
    asyncRoute(ctx, async (req, res) => {
      const body = (req.body ?? {}) as {
        reportId?: unknown;
        audience?: unknown;
        identityPayload?: unknown;
      };

      const reportId = Number(body.reportId);
      if (!Number.isInteger(reportId) || reportId < 0) {
        throw new ApiError(400, 'VALIDATION', 'reportId must be a non-negative integer.', 'Use the id shown on the board.');
      }

      const audience = typeof body.audience === 'string' ? body.audience.trim() : '';
      if (audience === '') {
        throw new ApiError(
          400,
          'VALIDATION',
          'audience must not be empty.',
          'Name who this disclosure is for, e.g. "External Counsel".',
        );
      }
      if (byteLength(audience) > FIELD_SIZES.audience) {
        throw new ApiError(
          400,
          'VALIDATION',
          `audience is ${byteLength(audience)} bytes; the limit is ${FIELD_SIZES.audience} bytes.`,
          'Use a shorter label.',
        );
      }

      const identityPayload =
        typeof body.identityPayload === 'string' ? body.identityPayload.trim() : '';
      if (identityPayload === '') {
        throw new ApiError(
          400,
          'VALIDATION',
          'identityPayload must not be empty.',
          'Say who you are, or how to reach you. Remember this text becomes permanently public.',
        );
      }
      if (byteLength(identityPayload) > FIELD_SIZES.identityPayload) {
        throw new ApiError(
          400,
          'VALIDATION',
          `identityPayload is ${byteLength(identityPayload)} bytes; the limit is ${FIELD_SIZES.identityPayload} bytes.`,
          'Shorten the text. The limit is in UTF-8 bytes, not characters.',
        );
      }

      const secret = await requireSecret();
      requireProofServer(ctx);

      const result = await ctx.chain.proveAuthorship(secret, reportId, audience, identityPayload);
      res.status(201).json({
        ...result,
        note: 'The disclosure is on chain and world-readable. The audience label says who it is addressed to; it does not restrict who can read it.',
      });
    }),
  );

  return router;
};
