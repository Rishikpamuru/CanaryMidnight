/**
 * The private state of a single Canary agent instance.
 *
 * This is what lives in the persona's encrypted LevelDB store and is the only
 * place a secret ever exists. There is exactly one shape for all three personas
 * so that the contract's witnesses have one signature; which fields are
 * meaningful depends on who is running the agent:
 *
 *   employer     - `secret` is the owner key behind the contract's `owner`
 *                  field. `leafIndex` is unused. `labels` maps commitment hex
 *                  to a local, never-published nickname.
 *   employee     - `secret` is the credential behind their enrolment
 *                  commitment. `leafIndex` caches the position last seen on
 *                  chain, purely for display; it is never a witness and is
 *                  re-derived from chain state before every write.
 *   investigator - holds no secret at all. Reads public state only.
 */
export type CanaryPrivateState = {
  /** 32 random bytes, generated locally, never transmitted. `null` until created. */
  readonly secret: Uint8Array | null;
  /** Last observed leaf index in the enrolled tree, or `null` if not enrolled. */
  readonly leafIndex: number | null;
  /** Contract address this private state belongs to (guards against cross-channel reuse). */
  readonly channelAddress: string;
  /**
   * Employer-only, purely local: commitment hex -> human label. Never written to
   * the ledger; the whole point is that the employer's who-is-who mapping stays
   * off chain.
   */
  readonly labels: Readonly<Record<string, string>>;
};

/** A fresh, empty private state for a persona that has not created a credential yet. */
export const createCanaryPrivateState = (channelAddress: string): CanaryPrivateState => ({
  secret: null,
  leafIndex: null,
  channelAddress,
  labels: {},
});

/** The private state with a locally generated secret installed. */
export const withSecret = (state: CanaryPrivateState, secret: Uint8Array): CanaryPrivateState => ({
  ...state,
  secret,
});
