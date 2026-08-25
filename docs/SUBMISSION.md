# Canary

Anonymous whistleblowing where the reports are still verifiable.

**Repo:** https://github.com/Rishikpamuru/CanaryMidnight

**Contract (Midnight Preview):**
`609798fdcc41a37fd2166bdf275861353444bc8f1a62a7614723ba9d16dadacc`

**Explorer:**
https://explorer.preview.midnight.network/contracts/stream/609798fdcc41a37fd2166bdf275861353444bc8f1a62a7614723ba9d16dadacc

---

## The problem

Big companies are legally required to run an internal whistleblowing channel.
The EU Whistleblower Directive mandates it, most other places have their own
version.

Barely anyone uses them. The employer runs the channel, so reporting your
employer means trusting your employer not to go digging for who filed it.
Maybe yours wouldn't. You have no way to check.

Anonymous tip lines swap that for a different problem. If anyone can submit,
nothing that arrives can be verified, so HR ends up treating real reports the
same as noise.

Canary does both at once. The report is anonymous, and it's provably from
someone who actually works there.

## How it works

| Role | Can do | Can't do |
|---|---|---|
| Employer | Enroll employees by commitment, advance rounds | See any secret, or work out who filed anything |
| Employee | File one anonymous report per round, optionally disclose authorship later | File twice in a round. The nullifier stops it |
| Investigator | Check a disclosure against on-chain values | Forge a disclosure, or unmask someone who hasn't disclosed |

The employee's secret is generated on their own machine and stays there. The
employer only ever sees a hash of it. When someone files, the contract checks
a zero-knowledge proof that they're in the enrolled set, without learning
which one they are. A nullifier stops the same credential filing twice in a
round.

Disclosure is the part we're happiest with. The reporter can come back later,
whenever or never, and prove they wrote a specific report, to a specific
person. It's tied to the round stored on the report itself rather than the
current round, so it still works months later, and nobody else can fake it.

## Checking it yourself

Don't take our UI's word for any of this. It all reads straight off the
contract:

- who's enrolled (as commitments) and how many
- which nullifiers are spent
- every report
- every disclosure

The investigator screen prints those raw values underneath its verdict on
purpose.

## Architecture

**Contract (Compact).** Enrollment commitments go into a `HistoricMerkleTree`.
Membership proofs check against historic roots rather than just the latest one,
because otherwise someone enrolling while your proof is being generated
silently breaks it. Nullifiers handle the one-per-round cap. `proveAuthorship`
reads the round stored on the report.

**Backend.** Three separate Node agents, one per role, each with its own wallet
and its own encrypted local store. Deliberately not one server with three
views. A shared backend could deanonymize everyone, and then there's no point
to any of this.

**Frontend.** React. Public board, employer console, employee console,
investigator console.

**Infra.** Compact's compiler has no Windows build, so the toolchain lives in a
Linux container. Proof server runs locally. Deployed to Preview.

## What's in this zip

| File | What it is |
|---|---|
| `README.md` | Setup and run instructions, including the Windows/Docker path |
| `docs/threat-model.md` | Who can see what, and which risks we accepted |
| `docs/demo-script.md` | Walkthrough of the demo |
| `docs/compact-findings.md` | Compact stdlib notes that shaped the contract |
| `deployment.preview.json` | Deployment record: address, tx hash, timestamp |

## Limitations

Things we know are unfinished or wrong:

- The employer controls who gets enrolled, so it could add fake employees and
  file reports as them. It's detectable, since the enrollment count and every
  enroll transaction are public and won't match real headcount. The proper fix
  is third-party enrollment.
- Disclosure text is public, not encrypted to the investigator. The reporter
  chooses whether, when, about what and to whom, but once it's up anyone can
  read it.
- Report bodies are public on purpose. We're protecting who wrote it, not what
  they wrote.
- We don't do anything about timing correlation. If someone can match report
  timestamps against who was in the building that day, that's outside what the
  cryptography covers.
