import type { Report } from '../api/client';

const shortHex = (hex: string): string => `${hex.slice(0, 8)}...${hex.slice(-8)}`;

/**
 * One case on the public board.
 *
 * The two claims the card makes are deliberately separated: "verified employee"
 * is always true of every report here (the contract would not have recorded it
 * otherwise), while "author has come forward" is true only where a disclosure
 * exists. A card without a disclosure block is not a weaker report - it is a
 * report whose author has chosen, so far, to stay anonymous.
 */
export const ReportCard = ({ report }: { report: Report }) => (
  <article className="card">
    <header className="card-head">
      <span className="case-id">Case #{report.id}</span>
      <span className="pill pill-category">{report.categoryLabel}</span>
      <span className="pill">Round {report.roundId}</span>
      <span className="pill pill-verified" title="The contract accepted a zero-knowledge proof of membership in the enrolled set before recording this.">
        Verified employee
      </span>
    </header>

    <p className="card-body">{report.body}</p>

    <footer className="card-foot">
      <span className="muted">
        Author: <strong>anonymous</strong> - authorship tag{' '}
        <code title={report.authorCommit}>{shortHex(report.authorCommit)}</code>
      </span>
    </footer>

    {report.disclosures.length > 0 && (
      <div className="disclosure-block">
        <div className="disclosure-title">Author has voluntarily identified themselves</div>
        {report.disclosures.map((disclosure) => (
          <div key={disclosure.id} className="disclosure">
            <div className="disclosure-meta">
              Disclosure #{disclosure.id} &middot; addressed to <strong>{disclosure.audience}</strong>
            </div>
            <blockquote>{disclosure.identityPayload}</blockquote>
          </div>
        ))}
        <p className="muted small">
          The chain proves the person who published this is the same person who wrote the case
          above, and that they are enrolled on this channel. It does not vouch for the truth of
          what they say about themselves.
        </p>
      </div>
    )}
  </article>
);
