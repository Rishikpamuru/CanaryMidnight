# Compact stdlib findings (Task 0b)

Answers to the open `[UNVERIFIED]` questions in the Canary spec, resolved against
https://docs.midnight.network/compact/reference/compact-reference and
https://docs.midnight.network/compact/smart-contract-security (fetched 2026-08-24).
Quoted code blocks are verbatim from the docs. These findings **supersede** the
spec's guessed names and hand-rolled fallbacks wherever they conflict — follow this
file over the "[UNVERIFIED]" guesses in the spec.

## Q1 — Hash functions: RESOLVED

Real, confirmed names: `persistentHash`, `transientHash`, `leafHash` (the last is
Merkle-tree-specific — use it for tree leaves, `persistentHash` elsewhere).

Signature pattern, from the docs' own nullifier example:

```compact
persistentHash<Vector<2, Bytes<32>>>([
  pad(32, "nullifier-domain"),
  secretKey
])
```

So: `persistentHash<Vector<N, Bytes<32>>>([...])` takes a fixed-size vector of
`Bytes<32>` and returns `Bytes<32>`. `pad(32, "some-string")` turns a string
literal into a `Bytes<32>` domain tag — **use `pad(32, "canary:commitment")` etc.
instead of the spec's single-byte `0x01`/`0x02`/`0x03` domain tags.** String
domain tags are the documented idiom and avoid collisions better than single
bytes.

## Q2 — Does a Set/Map membership check leak the queried key publicly? RESOLVED (the concern doesn't apply)

Compact is **private-by-default**: a value computed inside a circuit (e.g. a
nullifier derived from a private secret) stays private *unless* you explicitly
wrap it in `disclose()` before it touches public ledger state. The docs' own
nullifier pattern:

```compact
export ledger usedNullifiers: Set<Bytes<32>>;

circuit nullifier(secretKey: Bytes<32>): Bytes<32> {
  return persistentHash<Vector<2, Bytes<32>>>([
    pad(32, "nullifier-domain"),
    secretKey
  ]);
}

export circuit spend(secretKey: Bytes<32>): [] {
  const nul = nullifier(secretKey);
  assert(!usedNullifiers.member(nul), "Already spent");
  usedNullifiers.insert(disclose(nul));
}
```

`usedNullifiers.member(nul)` does **not** force `nul` to become a public
transaction input — the check happens inside the proof. Only `insert()`
requires `disclose()`, and only at that point does the nullifier become public
(which is intended — it has to be, so the *next* attempt to reuse it can be
checked against public state).

**This is the exact shape of Canary's B2 `submitReport`.** Implement it near
verbatim: `nullifier = disclose(persistentHash<Vector<2, Bytes<32>>>([pad(32,
"canary:nullifier"), secretKey_and_round]))`, then
`assert(!spentNullifiers.member(nullifier))`, then `spentNullifiers.insert(...)`.

Same applies to `commitment` (B1/B2) and `authorCommit` (B2/B3): compute inside
the circuit, `disclose()` only the specific hash output that needs to land in
public ledger state, never anything upstream of it (the secret itself must
never be disclosed).

**Spec correction:** the planner's spec doesn't mention `disclose()` anywhere.
Every ledger write of a hash-derived value in `canary.compact` needs it. This
is the single most likely place the builder's first draft won't compile —
watch for it specifically.

## Q3 — Native Merkle tree: RESOLVED, changes the design

`MerkleTree` and `HistoricMerkleTree` are real ledger-state types (support
proofs of inclusion for up to 2^32 elements). `HistoricMerkleTree` additionally
retains prior roots — **this directly replaces the spec's hand-rolled
`rootHistory` ring buffer** (§B, `rootHistory`/`rootHistoryHead` fields), which
should be dropped in favor of the native type if its API covers "verify a path
against a root that is not the current one."

Known method: `findPathForLeaf` — finds the path for a given leaf. **Docs
explicitly warn this is O(n) and should be avoided for large trees.** Canary's
tree caps at 256 leaves (depth 8), which is small — fine to call from the
backend for path construction, but do it once per submission and cache
per-block, not per-render.

**Builder decision needed, not fully resolved by docs search:** the exact
method names for (a) inserting a leaf and getting the new root, (b) verifying
a supplied path against a specific historic root inside a circuit. Skim
`@midnight-ntwrk/compact-runtime`'s `StateBoundedMerkleTree` type (referenced
in the package's own type index) and the `election` / `private guest list`
example contracts referenced in the skill file for the real call sites before
writing `canary.compact` — those examples almost certainly use this exact
pattern (allowlist membership) already. If `HistoricMerkleTree`'s in-circuit
verification API doesn't cleanly support "verify against root N-of-16," fall
back to the spec's hand-rolled ring buffer — it's a correct, if more verbose,
substitute.

## Q4 — In-circuit time/block height: still unresolved, not a blocker

Not found in the fetched pages. Spec's fallback (an employer-triggered
monotonic `roundId` counter instead of real time) requires no ledger time
primitive at all — keep that design regardless of the answer.

## Q5 — `Opaque<"string">` / arbitrary text: RESOLVED

`Bytes<n>` is a real, confirmed type ("byte vectors of length n"). Use
`Bytes<512>` for report bodies as the spec's primary plan already assumes — no
need for the `Opaque<"string">` fallback question at all; `Bytes<n>` is
sufficient and confirmed.

## Q6 — Bounded loops / Vector / conditionals: RESOLVED, all supported

- `Vector<n, T>` is a real type: shorthand for the n-tuple `[T, ..., T]`.
- Two loop forms confirmed: `for (const i of start .. end) stmt` (range) and
  `for (const x of expr) stmt` (over vectors/tuples/byte vectors). Hard
  constraint: **iteration count must be determinable at compile time** — no
  data-dependent loop bounds. Canary's fixed depth-8 tree walk fits this
  exactly (8 is a compile-time constant).
- Ternary conditional confirmed usable inside circuits.

So the spec's Q6 fallback plan ("if not supported, stop and escalate") is moot
— proceed with the fixed-depth design as specced.

## Q7 — Fee-payer address visibility on-chain: still unresolved, not a blocker

Not found in the fetched pages. Per the spec's own reasoning (§B, property 3),
Canary's design never binds a wallet address to an enrollment or a report
regardless of the answer, so this doesn't block the build — just carry the
caveat into the threat model doc as the spec already directs.

## Q8 — Caller/owner authorization pattern: RESOLVED, use this instead of a guess

Docs explicitly warn: **"Never use `ownPublicKey()` for verification of the
caller of a particular Compact circuit."** Documented pattern instead — derive
a DApp-specific public key from a locally-held secret key via `persistentHash`,
establish it as the authority once, then check it on every gated call:

```compact
circuit publicKey(_sk: Bytes<32>): Bytes<32> {
  const hash = persistentHash<Vector<2, Bytes<32>>>([
    pad(32, "midnight:auth:pk"),
    _sk
  ]);
  return hash;
}

export circuit setAuthorized(): [] {
  const _sk = secretKey();
  const pk = publicKey(_sk);
  authority = disclose(pk);
}

export circuit authorizedOperation(newLedgerValue: Bytes<32>): [] {
  const _sk = secretKey();
  const pk = publicKey(_sk);
  assert(disclose(pk) == authority, "Authorization failed");
  ledgerValue = disclose(newLedgerValue);
}
```

**Apply this directly to Canary's `owner`/`enroll`/`advanceRound` gating**
(spec §B, `enroll` step 1 and `advanceRound`): the employer's agent holds an
owner secret key locally (private state, like the employee's `secret` but for
the employer persona); `owner` ledger field stores `publicKey(ownerSecret)`
from the constructor; `enroll`/`advanceRound` recompute `publicKey` from the
locally-held secret and assert it matches. This replaces the spec's vaguer
"owner key/hash, checked against a witness-supplied signing key" placeholder
with the actual documented idiom, and gets the rotating-key anti-linkability
property for free if ever needed later (out of scope for the hackathon build,
but note it in the README as a natural extension).

## Net effect on the spec

- Add `disclose()` at every public-ledger write of a hash output in
  `canary.compact` (commitment, nullifier, authorCommit, the owner pk).
- Use string domain tags via `pad(32, "canary:...")`, not single byte tags.
- Prefer native `HistoricMerkleTree` over the hand-rolled `rootHistory` ring
  buffer if its in-circuit API supports verifying against a non-current root
  — check the `election`/`private guest list` example source first; fall back
  to the spec's ring buffer only if it doesn't.
- Use the documented `publicKey(secretKey)` + `authority` pattern for the
  `owner` check in `enroll`/`advanceRound`, not a guessed signature scheme.
- Everything else in the spec (report/disclosure logic, nullifier scoping per
  round, `authorCommit` derivation, edge cases) is unaffected and can be
  implemented as specced.
