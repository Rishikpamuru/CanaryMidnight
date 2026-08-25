---
name: midnight-network
description: Reference for the Midnight blockchain (docs.midnight.network) — its privacy architecture, the Compact contract language, network environments (Undeployed/Preview/PreProd/Mainnet), and the full-stack dApp toolchain and deployment flow. Load this whenever working on the Brainwave 2026 Midnight Blockchain Track hackathon project, or any task that touches Midnight, Compact contracts, zero-knowledge/private-state design, or deploying to Midnight Preview/PreProd.
---

# Midnight Network

Source: https://docs.midnight.network/ (fetched 2026-08-24). This is a condensed reference, not a mirror — for anything load-bearing (exact API signatures, current CLI flags), fetch the linked page directly since docs evolve.

## What Midnight is

Midnight is a privacy-first, proof-of-stake blockchain with a native bridge to Cardano for asset transfers. Its pitch: verify correctness on a public ledger without exposing the sensitive data behind it.

- **Public state** — on-chain, visible to everyone (like any blockchain).
- **Private state** — stays encrypted, local to the user, never sent to the network.
- **Zero-knowledge proofs (zk-SNARKs)** — prove a computation was done correctly over private inputs without revealing those inputs. Proofs are ~128 bytes regardless of computation complexity; verification is fast (milliseconds) on-chain.
- **Selective disclosure** — users choose exactly what to reveal, to whom, and when — rather than "everything public" or "everything hidden."

Canonical example use cases (straight from the docs — good hackathon-idea seeds):
- Healthcare: policy-based access to records that stay private.
- Finance: prove KYC/compliance without exposing balances or identity.
- Governance: private voting, credential verification without doxxing the voter.
- AI/data: computation over encrypted datasets without revealing the data.

## Compact — the contract language

Compact is Midnight's own DSL, TypeScript-flavored, purpose-built for privacy contracts:
- You write contract logic that looks like typed TypeScript.
- The Compact compiler turns it into **zero-knowledge circuits** that prove correctness of interactions with the ledger — you don't hand-write ZK circuits yourself.
- Contracts distinguish **public ledger state** from **private state / witness functions** (private inputs a party supplies locally, never submitted on-chain).
- Full reference (data types, stdlib, compilation/tooling, contract security) lives under `/compact` on the docs site — fetch the specific subsection when you need exact syntax rather than relying on this summary.

## Network environments

All four environments run the identical stack; moving between them is a config change (network ID + service endpoints), not a code change.

| Environment | Purpose | Funding | Value at risk |
|---|---|---|---|
| **Undeployed** (local) | Local dev — full node/indexer/proof server via Docker, iterate on contracts | Pre-funded genesis wallet | None |
| **Preview** | Early experimentation on shared public testnet infra | Rate-limited faucet (tDUST) | None |
| **PreProd** | Final validation before mainnet; tracks mainnet most closely | Rate-limited faucet (tDUST) | None |
| **Mainnet** | Production | Real NIGHT → cNIGHT cross-chain registration generates DUST | Real |

**For this hackathon: deploy to Preview or PreProd** — both are free/faucet-funded, no real value at risk.

Every environment exposes three services a dApp talks to:
1. **Node** — JSON-RPC over HTTPS/WebSocket (submits transactions).
2. **Indexer** — GraphQL over HTTP/WebSocket (queries public contract state).
3. **Proof server** — always local, port 6300, regardless of target network (it handles your private data, so it never leaves your machine).

Switching networks in code:
```javascript
import { setNetworkId } from '@midnight-ntwrk/midnight-js-network-id';
setNetworkId('preprod'); // or 'preview' | 'undeployed' | 'mainnet'
```
Keep network ID + node URL + indexer URL bundled together per environment — mixing (e.g. preprod ID with preview indexer) is a real footgun the docs call out explicitly. Address formats are also network-tagged (`mn_addr_preview` vs `mn_addr`) to prevent cross-network mistakes.

## Toolchain / SDK

- **Lace wallet** — the wallet used for dev and for holding/funding tDUST.
- **`@midnight-ntwrk/midnight-js-network-id`** and related `@midnight-ntwrk/midnight-js-*` packages — the JS/TS SDK for providers, proofs, and contract calls.
- **`MidnightProviders`** config bundle needed before deploying, six slots:
  1. `privateStateProvider` — `levelPrivateStateProvider`, encrypted local LevelDB, needs an `accountId` + a password (16+ chars, 3+ character classes).
  2. `publicDataProvider` — `indexerPublicDataProvider`, points at the target network's indexer GraphQL endpoint.
  3. `zkConfigProvider` — `NodeZkConfigProvider`, reads compiled circuit artifacts from `keys/` and `zkir/`.
  4. `proofProvider` — `httpClientProofProvider`, points at the local proof server.
  5–6. `walletProvider` + `midnightProvider` — one class implementing both, backed by `WalletFacade`.

## Deploy flow (Preview/PreProd)

1. `setNetworkId('preview' | 'preprod')` before initializing providers.
2. Fund the dev wallet: request tNIGHT from the network's faucet, then register it for DUST generation (deployment fails with `Wallet.InsufficientFunds` if you skip this or deploy too soon after funding — DUST generation takes time).
3. Deploy:
   ```javascript
   const deployed = await deployContract(providers, {
     compiledContract: compiled,
     privateStateId: 'myPrivateState',
     initialPrivateState: { secretKey },
   });
   const contractAddress = deployed.deployTxData.public.contractAddress;
   ```
4. Frontend reconnects to the deployed contract by address:
   ```javascript
   const found = await findDeployedContract(providers, {
     contractAddress,
     compiledContract: compiled,
     privateStateId: 'myPrivateState',
     initialPrivateState: { secretKey },
   });
   const call = await found.callTx.post('someCircuit');
   ```
5. Read public state via `publicDataProvider.queryContractState(contractAddress)`, decoded with the generated `ledger()` function.

## Reference example contracts/dApps (from `/examples`)

Standalone contracts (good for learning single concepts):
- **Calculator** — basic contract mechanics.
- **Token transfers** — native token (NIGHT) operations.
- **Private guest list** — private state + witness functions.
- **Election** — access control, state-machine pattern.
- **Private reserve auction** — commitments, hashing, privacy boundaries.
- **Battleship** — ZK proofs + state management in a game.

Full dApps (contract + TS integration + deployment, good starting templates):
- **Bulletin board** (`example-bboard` on GitHub, `midnightntwrk/example-bboard`) — the canonical "hello world" full-stack template: Compact contract + CLI + React UI, deploy + interact.
- **ZK Loan** — loan mechanics using ZK proofs.

## Key doc pages (fetch directly for authoritative detail)

- Overview: https://docs.midnight.network/
- What is Midnight: https://docs.midnight.network/what-is-midnight
- Getting started: https://docs.midnight.network/getting-started
- Hello World contract: https://docs.midnight.network/getting-started/hello-world
- Compact language: https://docs.midnight.network/compact
- Guides index: https://docs.midnight.network/category/guides
- Networks & environments: https://docs.midnight.network/guides/networks-and-environments
- Deploying an app: https://docs.midnight.network/guides/deploy-mn-app
- Examples index: https://docs.midnight.network/examples
- Tokens: https://docs.midnight.network/tokens
- SDKs: https://docs.midnight.network/sdks
- API reference: https://docs.midnight.network/api-reference
- Glossary: https://docs.midnight.network/glossary
- FAQ: https://docs.midnight.network/troubleshoot/faq
- bboard template repo: https://github.com/midnightntwrk/example-bboard

## Hackathon track requirements this project must satisfy

(Brainwave 2026 Midnight Blockchain Track — Open Innovation)
- Full-stack app (frontend + backend + contract) on the Midnight ecosystem.
- Meaningful use of Midnight (not a token integration — privacy/ZK/selective-disclosure should be load-bearing to the idea, not decorative).
- Smart contract deployed to **Preview or PreProd** (not just local Undeployed).
- Working demo, clear documentation + setup instructions.
- A clearly articulated problem, and an explanation of how Midnight specifically enables/improves the solution (vs. a plain web app or a non-private chain).
