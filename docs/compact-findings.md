# Compact notes

Things we had to look up while writing `canary.compact`, kept here so the
contract's design choices are traceable to something other than "it seemed
right at the time".

Sources: the [Compact reference](https://docs.midnight.network/compact/reference/compact-reference)
and [smart contract security](https://docs.midnight.network/compact/smart-contract-security)
docs. Quoted code is verbatim from them.

## Hashing

`persistentHash`, `transientHash`, `leafHash`. The last one is Merkle-specific,
use it for tree leaves and `persistentHash` everywhere else.

```compact
persistentHash<Vector<2, Bytes<32>>>([
  pad(32, "nullifier-domain"),
  secretKey
])
```

So it takes a fixed-size vector of `Bytes<32>` and returns `Bytes<32>`.
`pad(32, "some-string")` turns a string literal into a `Bytes<32>` domain tag.
We use string tags (`pad(32, "canary:commitment")` and friends) rather than
single-byte tags, since that's the documented idiom and collides less.

## Private by default, and `disclose()`

This is the one that would have bitten us. A value computed inside a circuit
stays private unless you explicitly wrap it in `disclose()` before it touches
public ledger state. The docs' own nullifier example:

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

Worth being precise about what that means: `usedNullifiers.member(nul)` does
*not* force `nul` to become a public transaction input. The check happens
inside the proof. Only `insert()` needs `disclose()`, and at that point the
nullifier has to become public anyway, otherwise the next attempt to reuse it
couldn't be checked.

`submitReport` in Canary is this pattern almost verbatim. Same for the
commitment and the author commitment: compute inside the circuit, `disclose()`
only the specific hash that needs to land on the ledger, never anything
upstream of it. The secret itself is never disclosed anywhere.

## Merkle trees

`MerkleTree` and `HistoricMerkleTree` are real ledger types, good for inclusion
proofs up to 2^32 elements. `HistoricMerkleTree` keeps prior roots, which is
what we needed: a membership proof can be checked against a past root, so an
enrolment landing while someone's proof is being generated doesn't invalidate
it. We'd originally planned to hand-roll a root-history ring buffer and this
made that unnecessary.

`findPathForLeaf` finds the path for a given leaf. The docs warn it's O(n) and
to avoid it on large trees. Canary's tree is depth 8, so 256 leaves, small
enough that calling it from the backend is fine. We do it once per submission
rather than per render.

## Text and numbers

`Bytes<n>` is the type for byte vectors of length n. Report bodies are
`Bytes<512>`, which is where the 512-byte cap in the UI comes from.

`Vector<n, T>` is shorthand for the n-tuple `[T, ..., T]`.

Loops come in two forms, `for (const i of start .. end)` over a range and
`for (const x of expr)` over vectors, tuples or byte vectors. The iteration
count has to be known at compile time, so no data-dependent bounds. Our
depth-8 tree walk is fine since 8 is a constant. Ternaries work inside
circuits.

## Caller authorisation

The docs are blunt about this: **"Never use `ownPublicKey()` for verification
of the caller of a particular Compact circuit."** The pattern they give instead
derives a app-specific public key from a locally held secret, stores it as the
authority once, then checks it on every gated call:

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

That's exactly how `enroll` and `advanceRound` are gated. The employer's agent
holds an owner secret in its own private state, the `owner` ledger field stores
`publicKey(ownerSecret)` from the constructor, and both circuits recompute it
and assert a match. As a bonus the same pattern supports rotating the key for
anti-linkability later, though we didn't need that here.

## Still open

Two things we never found a definitive answer on, neither of which blocked us:

- **Reading time or block height inside a circuit.** We didn't need it. Rounds
  are an employer-advanced counter rather than anything time-based, so the
  question never became load-bearing.
- **Whether the fee-paying wallet address is visible on chain.** Canary never
  binds a wallet to an enrolment or a report either way, so the answer doesn't
  change the privacy properties. It's noted in the threat model as an open
  item rather than resolved.
