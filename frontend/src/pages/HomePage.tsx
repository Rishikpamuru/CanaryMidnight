import { OrigamiBird } from '../components/OrigamiBird';

const CONTRACT_ADDRESS =
  '609798fdcc41a37fd2166bdf275861353444bc8f1a62a7614723ba9d16dadacc';
const EXPLORER_URL =
  'https://explorer.preview.midnight.network/contracts/stream/609798fdcc41a37fd2166bdf275861353444bc8f1a62a7614723ba9d16dadacc';

/**
 * The landing page. Purely additive: a place to sit before a demo. The top
 * nav provides direct links into the four live consoles, so this page holds
 * no state and links nowhere itself - just the pitch and the deployment
 * proof.
 */
export const HomePage = () => (
  <div className="page home">
    <section className="hero">
      <div className="hero-mark">
        <h1 className="hero-wordmark" aria-label="Canary">
          CANARY
        </h1>
        <OrigamiBird />
      </div>
      <p className="hero-tagline">Anonymous, verified internal whistleblowing on Midnight.</p>
      <p className="hero-pitch">
        Employer-run reporting channels require trusting the employer, and anonymous tip lines
        can&apos;t be verified as coming from anyone real. Canary reports are anonymous, but
        cryptographically proven to come from a real enrolled employee - nobody, not even the
        employer, can tell who filed a report.
      </p>
    </section>

    <section className="panel deployment-proof">
      <h3>Live on Midnight</h3>
      <dl className="chain-facts">
        <div>
          <dt>Contract</dt>
          <dd>
            <a href={EXPLORER_URL} target="_blank" rel="noreferrer">
              <code>{CONTRACT_ADDRESS}</code>
            </a>
          </dd>
        </div>
        <div>
          <dt>Network</dt>
          <dd>Midnight Preview</dd>
        </div>
        <div>
          <dt>Explorer</dt>
          <dd>
            <a href={EXPLORER_URL} target="_blank" rel="noreferrer">
              View on explorer &#8594;
            </a>
          </dd>
        </div>
      </dl>
    </section>
  </div>
);
