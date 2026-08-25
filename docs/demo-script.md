# Canary demo script

Nine beats, about six minutes. Every claim made out loud is visible on screen at
the moment it is made.

**Before you start:** proof server running (`docker compose up -d proof-server`),
all three agents up (`pnpm dev:employer`, `pnpm dev:employee`,
`pnpm dev:investigator`), frontend up (`pnpm dev:web`), contract deployed and
`CONTRACT_ADDRESS` set in all three `.env` files.

For beat 2 you need three employee credentials. The simplest honest way is three
employee agents on ports 3002/3004/3005, each with its own
`PRIVATE_STATE_DB_PATH`; the quicker way is one employee agent, generating a
credential, downloading the recovery file, and re-importing others later. Say
which one you did.

---

### 1. An empty board, and a real contract

Open `/`. The board is empty and says so in words rather than showing nothing.

Click the contract address in the header — it opens the Preview explorer. Say:
*"This is on Midnight Preview. Everything I am about to show you happens on that
contract, and you can check all of it after I sit down."*

### 2. Three employees generate credentials; the employer enrols them

On `/employee`, click **Generate my credential**. The secret appears — point out
that this is the only time it is ever shown, and download the recovery file.

Copy the **commitment**. Switch to `/employer`, paste it, add a local label, and
enrol. Repeat for two more employees.

Say the important line here: *"I just pasted a hash. The employer's console has
no field that accepts a secret and no button that generates one — the employee's
own agent made it, on the employee's own machine."*

### 3. Employee A files a report

Back on `/employee`. Choose a category, write the allegation, watch the byte
counter. Publish.

Switch to `/`. The card appears: case number, category, round, body, and a
**Verified employee** badge next to an author of *anonymous*.

*"The contract accepted a zero-knowledge proof that whoever filed this is one of
the three enrolled commitments. It does not know which one. Neither does the
employer."*

### 4. Employee A tries again — blocked

Same agent, same round: the publish button is already disabled and the page
explains why. (If you want to show the on-chain enforcement rather than the UI,
re-submit through the API directly; you get `409 NULLIFIER_SPENT`.)

*"One report per employee per round, enforced by a nullifier on chain — not by
this page being polite about it."*

### 5. A non-enrolled instance is rejected

Import a fresh, never-enrolled secret (or use a second employee agent that the
employer has not enrolled). The status panel says **not enrolled** and the report
button stays disabled; forcing the call gives `403 NOT_ENROLLED`.

*"Membership is the whole gate. No enrolment, no report — and the failure happens
inside the proof, not in a permission check somebody could edit."*

### 6. Employee B files a different report

Second employee, different category, different text. Two cards on the board now.

### 7. The employer sees three commitments and nothing else

Open `/employer`. Three commitments, the local labels, current round.

*"That is the entire employer view. Three hashes. Two reports on the board. There
is nothing here — and nothing on chain — that connects one to the other."*

Leave that screen up for a beat. It is the strongest moment in the demo.

### 8. Employee A discloses to External Counsel; the investigator verifies

Back on `/employee`, in **Disclose authorship**: select case #1, audience
`External Counsel`, and an identity payload. Note the warning above the field
that the text becomes permanently public. Publish.

Open `/investigator`, filter by `External Counsel`, click **Verify**. Read the
verdict aloud, and show the underlying public values below it.

Then go back to `/`. Case #1 now carries a verified disclosure block. **Case #2
is still anonymous.**

*"Disclosure is per report and per author. Nothing about coming forward on one
case says anything about who wrote the other."*

### 9. The employer advances the round; employee A can file again

`/employer` → **Advance round** → confirm. Back on `/employee`, the report form
is live again.

*"Fresh allowance for everyone. The old nullifiers stay spent forever, so nobody
can replay an old round — the employer opens a new window, they do not reset
anything."*

---

## If something goes wrong on stage

- **`INSUFFICIENT_FUNDS`** — the wallet is out of DUST. Nothing to do live; have
  a recorded fallback. Mention that NIGHT from the faucet does not pay fees until
  it is registered for DUST generation and DUST accrues.
- **`PROOF_SERVER_DOWN`** — the banner already says the fix; run
  `docker compose up -d proof-server` on screen. It is a good moment to explain
  *why* the proof server is local: it sees the private witness data.
- **`ROOT_MISMATCH` / `CONFLICT`** — an enrolment landed mid-submission. The
  agent already retried once. Retry and say so: it is a genuine distributed
  systems race, and the historic-root design is what keeps it a retry rather than
  a failure.
