# Canary

**Anonymous, but verified, internal whistleblowing — on Midnight.**

A public case board where every report provably comes from a real, enrolled
employee of the organisation, and nobody — including the employer that runs the
channel — can tell which one. If the reporter later decides to come forward, they
can prove authorship to a named investigator, cryptographically, without ever
having stored a password, a token, or a "case reference number".

---

## The problem

The EU Whistleblower Directive (2019/1937) requires organisations above 50
employees to operate an internal reporting channel and to protect reporters from
retaliation. Almost every implementation has the same structural flaw: **the
channel is operated by the organisation the report is about.**

That produces a trust gap nobody can close with policy:

- The employee cannot verify that the channel is anonymous. The operator holds
  the database, the mail server, the access logs. "We promise we don't look" is
  the entire security model.
- The organisation cannot verify that reports are genuine. An anonymous inbox
  that anyone on the internet can post to is not evidence of anything, so
  organisations demand identity — and reporters stop reporting.
- The investigator (external counsel, a regulator, an ombudsman) receives a claim
  from the accused party's own system and has no independent way to confirm that
  the reporter was a real employee, or that a person claiming authorship of a
  report actually wrote it.

The result is the observed outcome everywhere: reporting rates far below the
incidence of misconduct, and reporters who identify themselves being
"restructured" six months later.

Canary makes anonymity and verification the *same* mechanism instead of opposite
ends of a dial.

## How Midnight enables this

The load-bearing requirement is a contradiction: **prove membership of a set
without revealing which member you are, and let that same secret optionally
un-anonymise you later, at your sole discretion.**

**Why not a plain backend?** Every property Canary claims would reduce to "trust
the operator". A server can say it does not log the connection that filed report
#3 — it cannot prove it, and it is run by the organisation the report accuses.
Worse, a server *must* hold the mapping in order to enforce "one report per
employee per round" at all: the only way to know you have already reported is to
know who you are.

**Why not a plain public chain?** Ethereum-style transparency inverts the
problem. You can prove membership with a Merkle proof, but the transaction itself
is public: the sender address, the calldata, the timing. You would have published
exactly the thing you were protecting. Building anonymity back on top means
bolting on mixers and relayers — more moving parts, each one a new place for the
identity to leak.

Midnight's private-by-default execution model is the fit:

- **Private state.** The employee's 32-byte secret lives in their own agent's
  encrypted store. It is a *witness* to the proof, never an argument to a
  transaction, and there is no code path that puts it on chain.
- **Explicit disclosure.** In Compact, a circuit argument or witness value is
  private until it is wrapped in `disclose()`. Privacy is not something we
  remembered to add; it is the default we have to explicitly override — and every
  override in `canary.compact` is one line you can read.
- **Zero-knowledge membership.** `HistoricMerkleTree.checkRoot` lets a reporter
  prove their commitment is in the enrolled set against a *current or past* root,
  so an enrolment landing mid-submission does not invalidate an in-flight proof.
- **Nullifiers.** `persistentHash(secret, round)` gives one-report-per-round
  enforcement that is *public and unlinkable at the same time*. The chain can see
  that a nullifier is spent. Nobody can see whose it is.
- **Selective disclosure.** The same secret that hides the author is what proves
  authorship later. Coming forward is a new transaction the reporter chooses to
  send — not a permission somebody grants them, and not something the operator
  can do on their behalf.

## Architecture

```
  EMPLOYEE                    EMPLOYER                  INVESTIGATOR
  agent :3002                 agent :3001               agent :3003
  ┌──────────────┐            ┌──────────────┐          ┌──────────────┐
  │ secret       │            │ owner key    │          │ (no secret)  │
  │ (32 bytes,   │            │ + local      │          │              │
  │  never sent) │            │   labels     │          │ reads only   │
  └──────┬───────┘            └──────┬───────┘          └──────┬───────┘
         │ encrypted LevelDB, per persona, never shared        │
         │                           │                         │
         ▼                           ▼                         ▼
  ┌──────────────────────────────────────────────────────────────────┐
  │  proof server  localhost:6300   (private witness data - LOCAL)   │
  └──────────────────────────────┬───────────────────────────────────┘
                                 │ zk proof (~128 bytes)
                                 ▼
  ┌──────────────────────────────────────────────────────────────────┐
  │  Midnight Preview                                                │
  │  ┌────────────────────────────────────────────────────────────┐  │
  │  │ canary.compact                                             │  │
  │  │   owner, channelName            (sealed at deployment)     │  │
  │  │   enrolled : HistoricMerkleTree<8, Bytes<32>>              │  │
  │  │   enrolledLeaves, nextLeafIndex (public, auditable copy)   │  │
  │  │   spentNullifiers : Set<Bytes<32>>                         │  │
  │  │   roundId, reports, disclosures                            │  │
  │  │                                                            │  │
  │  │   enroll()  submitReport()  proveAuthorship()  advanceRound│  │
  │  └────────────────────────────────────────────────────────────┘  │
  └──────────────────────────────┬───────────────────────────────────┘
                                 │ indexer (GraphQL, public reads)
                                 ▼
                       ┌────────────────────┐
                       │ React case board   │
                       │ /  /employer       │
                       │ /employee          │
                       │ /investigator      │
                       └────────────────────┘
```

Three agent **processes**, not one server with three roles. Each has its own
private-state database, its own password and its own funded wallet. The employee
agent is the only process in the system that ever holds an employee secret, and
it runs on the employee's machine.

## Cryptographic scheme

```
secret       = 32 random bytes, generated by the employee's agent, never transmitted
commitment   = persistentHash([pad(32,"canary:commitment"), secret])          -> Merkle leaf, public
nullifier    = persistentHash([pad(32,"canary:nullifier"),  secret, round])   -> public on report
authorCommit = persistentHash([pad(32,"canary:auth"),       secret, round])   -> public on report
ownerPk      = persistentHash([pad(32,"canary:owner-pk"),   secret])          -> the employer's authority
```

Three properties worth stating plainly:

1. **The employer knows employee ↔ commitment, and learns nothing from it.**
   Linking a nullifier or an authorship tag back to a commitment requires the
   secret. All three are `persistentHash` outputs under *distinct* domain tags,
   so knowing one tells you nothing about the others, and preimage resistance
   stops you working backwards from any of them.
2. **`authorCommit` is deterministic from the secret alone.** There is no
   separate nonce for the reporter to write down, store somewhere, or lose. If
   you still have the secret you filed with, you can still prove authorship —
   years later, from a different machine.
3. **Enrolment binds a commitment, never a wallet address.** Nothing on chain
   connects an enrolment to the wallet that paid for it, or a report to the
   wallet that paid for it.

The TypeScript agents compute these with the *same* `persistentHash` primitive
the circuit uses (`backend/src/crypto.ts`), so they cannot silently drift apart
from the contract while still appearing to work.

## Prerequisites

- **Node.js 22 or newer** (`node --version`). Node 24 recommended.
- **pnpm 10+** — `npm install -g pnpm`
- **Docker Desktop** — for the local proof server only. No node, no indexer:
  Canary uses the public Preview infrastructure for both.
- **Lace wallet** (browser extension) — to hold and fund the Preview wallets.
- **The Compact toolchain** — the compiler that turns `canary.compact` into ZK
  circuits:
  ```bash
  curl --proto '=https' --tlsv1.2 -LsSf \
    https://github.com/midnightntwrk/compact/releases/latest/download/compact-installer.sh | sh
  compact update
  ```

> **Windows.** The Compact toolchain ships for macOS and Linux only. This repo's
> verified path is the **`dev` Docker service** (`docker-compose.yml` /
> `docker/dev.Dockerfile`) — a Linux container with Compact and Node/pnpm
> pre-installed, with the repo bind-mounted so it's the same checkout you edit
> on Windows:
> ```powershell
> docker compose up -d proof-server dev
> docker compose exec dev pnpm install
> docker compose exec dev pnpm compile
> docker compose exec dev pnpm typecheck
> docker compose exec dev pnpm --filter @canary/backend exec vitest run
> ```
> Everything that needs the Compact toolchain or the container's native
> modules (`pnpm compile`, `pnpm test`, `pnpm build`) should run through
> `docker compose exec dev ...` rather than directly on Windows — the
> container's `node_modules` is kept in its own named volumes specifically so
> Linux-built native binaries never collide with a Windows-side install.
> Everything else — the frontend, editing files, git — works natively in
> PowerShell as normal.
>
> Raw WSL 2 (`wsl --install -d ubuntu`, then following
> [Windows Compact setup](https://docs.midnight.network/guides/windows-compact-setup))
> is a legitimate alternative if you'd rather not go through Docker for this,
> but it's not the path this build was actually verified against.

## Setup

Commands are shown for **Windows PowerShell**, which is this repo's development
environment. bash equivalents are noted where they differ.

### 1. Install

On macOS/Linux, or Windows via the `dev` container (see the Windows note
above):

```powershell
git clone <this repo>
cd blockchianhack
docker compose up -d proof-server dev
docker compose exec dev pnpm install
```

macOS/Linux without Docker: drop the `docker compose exec dev` prefix and run
`pnpm install` directly.

### 2. Compile the contract

```powershell
docker compose exec dev pnpm compile
```

This writes `contract/src/managed/canary/{compiler,contract,zkir,keys}` — the
generated TypeScript plus the proving and verifier keys. It is build output and
is gitignored.

```powershell
docker compose exec dev pnpm --filter @canary/contract run build
```

> If you only want to typecheck the workspace on a machine without the Compact
> toolchain, `pnpm --filter @canary/contract run stub` writes a declaration-only
> placeholder. It is not a build: the JavaScript beside it throws on import, on
> purpose.

### 3. Start the proof server

Already started in step 1 if you're following the `dev`-container path. Verify
it's actually up (not crash-looping):

```powershell
curl http://localhost:6300/health
# -> {"status":"ok","timestamp":"..."}
```

macOS/Linux without the `dev` container: `docker compose up -d proof-server` on
its own.

The proof server is the one service that must be local. It handles your private
witness data, which is exactly why it never leaves your machine.

### 4. Create three environments

```powershell
Copy-Item .env.example .env.employer
Copy-Item .env.example .env.employee
Copy-Item .env.example .env.investigator
```

```bash
# bash
cp .env.example .env.employer && cp .env.example .env.employee && cp .env.example .env.investigator
```

Edit each so that `PERSONA`, `PORT`, `PRIVATE_STATE_DB_PATH`,
`PRIVATE_STATE_ACCOUNT_ID` and — importantly — `WALLET_SEED` differ:

| file | PERSONA | PORT | PRIVATE_STATE_DB_PATH |
|---|---|---|---|
| `.env.employer` | `employer` | `3001` | `./data/employer` |
| `.env.employee` | `employee` | `3002` | `./data/employee` |
| `.env.investigator` | `investigator` | `3003` | `./data/investigator` |

Generate three distinct seeds:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Sharing one seed across personas still works on chain, and the agent will warn
you loudly on boot — but it collapses the entire point of the demo, because all
three personas would then be paying fees from one wallet.

`PRIVATE_STATE_PASSWORD` must be at least 16 characters, use at least 3 of the 4
character classes, contain no more than 3 identical characters in a row and no
run of 4 sequential characters. The agent quotes the rule back at you and refuses
to boot if it is not met.

### 5. Fund the wallets — and read this bit

Each agent prints its unshielded address on first boot. For each of the three:

1. Request tNIGHT from the **Preview faucet**:
   <https://midnight-tmnight-preview.nethermind.dev/>
2. **Wait.** This is the step everyone skips.

> **`Wallet.InsufficientFunds` gotcha.** NIGHT does not pay transaction fees.
> **DUST** does, and DUST is *generated* by NIGHT that has been registered for
> DUST generation — a separate transaction, followed by several minutes of
> accrual. Funding your wallet and immediately running `pnpm deploy` fails with
> `Wallet.InsufficientFunds` every time. `pnpm deploy` registers your NIGHT UTXOs
> for you and then waits for a non-zero DUST balance before submitting, so the
> fix is usually just patience; if it times out, wait a few minutes and re-run.

### 6. Deploy

From the **employer** environment (the owner secret is stored in the deploying
agent's private state and cannot be moved afterwards):

```powershell
docker compose exec dev pnpm deploy
```

(`pnpm deploy` loads `.env.employer` for you. If your employer environment lives
somewhere else, set the variables yourself and run
`docker compose exec dev pnpm --filter @canary/backend run deploy:env` instead.
macOS/Linux without the `dev` container: drop the `docker compose exec dev`
prefix.)

This writes **`deployment.preview.json`** at the repo root:

```json
{
  "contractAddress": "...",
  "networkId": "preview",
  "channelName": "...",
  "deployedAt": "...",
  "ownerKey": "...",
  "txId": "..."
}
```

That file is committed on purpose — it is the proof of deployment. Redeploying is
deliberate only: `pnpm deploy -- --force`. It creates a brand new channel and
every existing credential stops working against it.

### 7. Record the address

Put the `contractAddress` into `CONTRACT_ADDRESS` in **all three** `.env` files.

If you leave it unset, the agent boots in **read-only mode**: public reads work,
the UI shows a banner explaining why, and every write endpoint answers
`503 NO_CONTRACT`. That is a supported state, not a broken one — you can bring
the whole stack up and look at it before you have deployed anything.

### 8. Run the three agents and the frontend

Four terminals:

```powershell
docker compose exec dev pnpm dev:employer       # :3001
docker compose exec dev pnpm dev:employee       # :3002
docker compose exec dev pnpm dev:investigator   # :3003
docker compose exec dev pnpm dev:web            # :5173
```

(macOS/Linux without the `dev` container: drop the `docker compose exec dev`
prefix and run these directly.)

Then open <http://localhost:5173>.

## Deployed contract

```
Contract address:  609798fdcc41a37fd2166bdf275861353444bc8f1a62a7614723ba9d16dadacc
Network:           Midnight Preview
Deployed:          2026-08-25T02:37:21.998Z
Tx:                00fecc9fd232f728a26c84c50fe10a59260cefda0559df389683facd6e5070cbb9
Explorer:          https://explorer.preview.midnight.network/contracts/stream/609798fdcc41a37fd2166bdf275861353444bc8f1a62a7614723ba9d16dadacc
```

This is a live deployment on Midnight Preview, recorded in
`deployment.preview.json` (committed — it is the proof of deployment).
`CONTRACT_ADDRESS` is set in all three `.env.*` files; run
`docker compose exec dev pnpm dev:employer` (and `dev:employee`,
`dev:investigator`, `dev:web`) to bring the demo up against it.

## How to verify our claims from public data alone

You do not have to trust any agent in this repo, including the investigator's.
Everything below is readable straight off the contract with
`publicDataProvider.queryContractState(address)` and the generated `ledger()`
decoder — the same two calls `backend/src/chain.ts` makes.

- **"Every report came from an enrolled employee."** Read `enrolledLeaves`. Every
  report on the board exists because the contract verified
  `enrolled.checkRoot(merkleTreePathRoot(path))` inside a proof; a transaction
  with a path to a root the tree never had would have been rejected before it
  landed. There is no admin path around that check — read `submitReport` in
  `contract/src/canary.compact`.
- **"Nobody can tell who filed which report."** Read any report's `authorCommit`
  and any entry in `spentNullifiers`. Compare them with the full list of
  `enrolledLeaves`. There is no computation you can perform on those three public
  values that links them, because each is a hash of a secret you do not have,
  under a different domain tag.
- **"One report per employee per round."** Count entries in `spentNullifiers`
  against reports at each `roundId`. They match exactly, because
  `submitReport` inserts precisely one nullifier per accepted report and refuses
  a nullifier that is already a member.
- **"This disclosure really is from that report's author."** `proveAuthorship`
  recomputes `authorCommitOf(secret, report.roundId)` — the round stored *on the
  report*, not the current one — and asserts it equals the report's stored
  `authorCommit`, then re-proves enrolled membership. Both assertions are in the
  circuit; a disclosure that exists is a disclosure that passed them.
- **"The employer cannot forge headcount undetectably."** `nextLeafIndex` is
  public, and so is every `enroll` transaction. A channel enrolling more
  commitments than the organisation has employees is visible to anyone who knows
  the headcount.

## Demo

See [`docs/demo-script.md`](docs/demo-script.md) — nine beats, about six minutes.

## Threat model

See [`docs/threat-model.md`](docs/threat-model.md) for the full table of what the
employer, a public chain observer and an investigator can each learn, and for the
accepted risks summarised below.

## Known limitations

Stated plainly, because a whistleblowing tool that oversells itself is worse than
none.

- **The employer controls enrolment.** They can enrol sock-puppet commitments
  whose secrets they hold, and file "employee" reports themselves. This is
  *detectable* — public `nextLeafIndex` and enrol-transaction count versus known
  headcount — but not prevented. The production fix is enrolment by a third party
  (works council, ombudsman, regulator); the contract already treats the owner as
  a key that could belong to anyone.
- **The employer can refuse to enrol** someone they suspect. Same fix.
- **Disclosed identity is public plaintext.** `identityPayload` is not encrypted
  to the investigator's key. Choosing *whether*, *when*, *which report* and *to
  whom (by label)* is selective; the text itself, once published, is world
  readable. The UI says so directly above the field.
- **Report bodies are public by design.** The allegation is meant to be read.
  Hiding it would defeat the purpose and is explicitly out of scope.
- **Fee-payer visibility is unresolved.** We have not established what a Preview
  observer can determine about the wallet paying for a transaction. The design
  never binds a wallet to an enrolment or a report, so this would degrade
  anonymity rather than break it — but it is why the setup insists on three
  separate funded wallets.
- **Timing and side-channel correlation is out of scope.** An employer who knows
  who was in the building when a report landed has information no contract can
  take away from them.
- **Lost secrets are unrecoverable**, deliberately. Any recovery mechanism is a
  party who can impersonate the reporter.
- **256 employees per deployment.** The Merkle depth is fixed at 8 at compile
  time. A larger organisation needs a deeper tree and a new deployment.
- **Key rotation is not implemented.** The `publicKey(secretKey)` authority
  pattern the owner gate uses supports rotating the owner key; Canary does not
  expose it. It is a natural extension, not a redesign.

## Repository layout

```
contract/
  src/canary.compact        the contract: ledger state + 4 circuits
  src/constants.ts          domain tags, sizes, categories (no compiled deps)
  src/witnesses.ts          private-state accessors
  src/types.ts              CanaryPrivateState
  src/index.ts              compiled contract + witnesses, bound together
  compile.mjs               invokes the Compact compiler (--stub-only for typecheck)

backend/
  src/config.ts             env parsing, fail-fast validation
  src/providers.ts          six-slot MidnightProviders; setNetworkId lives here
  src/wallet.ts             WalletFacade-backed walletProvider + midnightProvider
  src/crypto.ts             hash derivations mirroring the circuit exactly
  src/chain.ts              ledger reads, Merkle paths, circuit calls, error model
  src/deploy.ts             one-shot deployment -> deployment.preview.json
  src/routes/               public / employer / employee / investigator
  src/index.ts              Express app; mounts routes per PERSONA

frontend/
  src/pages/                BoardPage, EmployerPage, EmployeePage, InvestigatorPage
  src/components/           ReportCard, StatusBanner, PrivacyNotice
  src/api/client.ts         typed fetch wrapper, one base URL per persona

docs/
  threat-model.md
  demo-script.md
  compact-findings.md       Compact stdlib research behind the contract's design
```
