/**
 * Values shared by the contract, the agents and the UI.
 *
 * Deliberately in their own module, importing nothing: the compiled contract in
 * `src/managed` throws on import until `pnpm compile` has run, and the agents'
 * cryptography must be usable (and testable) without it.
 *
 * These MUST stay in step with src/canary.compact. The backend derives
 * commitments, nullifiers and author commitments from the same tags, so a change
 * here without a matching change there silently breaks every proof.
 */

/** Depth of the enrolled-set Merkle tree. Must equal the `HistoricMerkleTree<8, ...>` in the contract. */
export const TREE_DEPTH = 8;

/** 2 ** TREE_DEPTH. The hard cap on enrolled employees for one deployment. */
export const MAX_EMPLOYEES = 256;

/** Domain separation tags, applied as `pad(32, tag)` - UTF-8 then zero-filled to 32 bytes. */
export const DOMAIN_TAGS = {
  commitment: 'canary:commitment',
  nullifier: 'canary:nullifier',
  auth: 'canary:auth',
  ownerPk: 'canary:owner-pk',
} as const;

/** Fixed on-chain field widths, in bytes. */
export const FIELD_SIZES = {
  secret: 32,
  commitment: 32,
  body: 512,
  audience: 64,
  identityPayload: 256,
} as const;

/**
 * Report categories. The contract stores an opaque `Uint<8>`; the meaning of
 * each value is an application-level convention shared by the agents and the UI.
 */
export const CATEGORIES = [
  { id: 1, label: 'Financial misconduct' },
  { id: 2, label: 'Health and safety' },
  { id: 3, label: 'Harassment or discrimination' },
  { id: 4, label: 'Data protection breach' },
  { id: 5, label: 'Corruption or bribery' },
  { id: 6, label: 'Other' },
] as const;

export const categoryLabel = (id: number): string =>
  CATEGORIES.find((category) => category.id === id)?.label ?? `Unknown (${id})`;

/** The key under which every persona stores its Canary private state. */
export const canaryPrivateStateKey = 'canaryPrivateState';
export type CanaryPrivateStateId = typeof canaryPrivateStateKey;
