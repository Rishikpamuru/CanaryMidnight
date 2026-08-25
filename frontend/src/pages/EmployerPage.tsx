import { useCallback, useEffect, useState } from 'react';

import { api, ApiRequestError, type EnrollmentList } from '../api/client';
import { PrivacyNotice } from '../components/PrivacyNotice';
import { StatusBanner } from '../components/StatusBanner';

const COMMITMENT_PATTERN = /^(0x)?[0-9a-fA-F]{64}$/;

/**
 * The employer's console.
 *
 * Note what is not here, and cannot be added without changing the contract:
 * there is no field that accepts a secret, no button that generates one, and no
 * view that maps a report to a person. The employer's entire power over this
 * channel is publishing commitments and opening new rounds.
 */
export const EmployerPage = () => {
  const [list, setList] = useState<EnrollmentList | null>(null);
  const [commitment, setCommitment] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<ApiRequestError | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setList(await api.employer.enrollments());
    } catch (caught) {
      if (caught instanceof ApiRequestError) {
        setError(caught);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const malformed = commitment.trim() !== '' && !COMMITMENT_PATTERN.test(commitment.trim());
  const full = list?.full ?? false;

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.employer.enroll(
        commitment.trim(),
        label.trim() === '' ? null : label.trim(),
      );
      setMessage(
        [
          `Enrolled at index ${result.leafIndex} (${result.enrolledCount}/${result.capacity}). Transaction ${result.txId}.`,
          result.warning ?? '',
        ]
          .join(' ')
          .trim(),
      );
      setCommitment('');
      setLabel('');
      await refresh();
    } catch (caught) {
      if (caught instanceof ApiRequestError) {
        setError(caught);
      }
    } finally {
      setBusy(false);
    }
  };

  const advance = async (): Promise<void> => {
    if (
      !window.confirm(
        'Advance the reporting round?\n\nEvery enrolled employee gets a fresh one-report allowance. Reports already filed stay published, and nobody can re-file an old round.',
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.employer.advanceRound();
      setMessage(`Round is now ${result.roundId}. ${result.note}`);
      await refresh();
    } catch (caught) {
      if (caught instanceof ApiRequestError) {
        setError(caught);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <StatusBanner persona="employer" />
      <header className="page-head">
        <h1>Employer console</h1>
      </header>

      <PrivacyNotice title="What you can and cannot do here">
        You never see employee secrets, and this console has no way to accept or generate one. You
        enrol a <strong>commitment</strong> - a hash the employee's own agent produced. You cannot
        determine who filed any report, in this round or any other. If you enrol people who do not
        exist, the enrolled count on the public board will not match your headcount, and anyone can
        check that.
      </PrivacyNotice>

      <section className="panel">
        <h2>Enrol an employee</h2>
        {full && (
          <p className="banner banner-warning">
            <span className="accent-ring accent-ring-warning" aria-hidden="true" />
            This channel is full at {list?.capacity} enrolled commitments. The tree depth is fixed at
            deployment; a larger channel needs a new deployment.
          </p>
        )}
        <form onSubmit={(event) => void submit(event)}>
          <label htmlFor="commitment">Commitment (64 hex characters)</label>
          <input
            id="commitment"
            value={commitment}
            spellCheck={false}
            autoComplete="off"
            placeholder="9f2c..."
            onChange={(event) => setCommitment(event.target.value)}
            disabled={busy || full}
          />
          {malformed && (
            <p className="field-error">
              That is not a 64-character hex commitment. Ask the employee to paste exactly what
              their agent showed them.
            </p>
          )}

          <label htmlFor="label">Your own label (optional, stays on this machine)</label>
          <input
            id="label"
            value={label}
            placeholder="e.g. Warehouse team, starter Jan 2026"
            onChange={(event) => setLabel(event.target.value)}
            disabled={busy || full}
          />
          <p className="muted small">
            Labels are stored only in this agent's encrypted private state. They are never an
            argument to any circuit and never reach the chain.
          </p>

          <button type="submit" disabled={busy || full || !COMMITMENT_PATTERN.test(commitment.trim())}>
            {busy ? 'Publishing...' : 'Enrol commitment'}
          </button>
        </form>
      </section>

      <section className="panel">
        <h2>Reporting round</h2>
        <p>
          Current round: <strong>{list?.roundId ?? '-'}</strong>. Each enrolled employee may file one
          report per round.
        </p>
        <button type="button" onClick={() => void advance()} disabled={busy}>
          Advance round
        </button>
      </section>

      <section className="panel">
        <h2>
          Enrolled commitments ({list?.enrolledCount ?? 0} / {list?.capacity ?? 0})
        </h2>
        {list !== null && list.enrollments.length === 0 && (
          <p className="muted">Nobody is enrolled yet. Until someone is, no report can be filed.</p>
        )}
        {list !== null && list.enrollments.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Index</th>
                <th>Commitment</th>
                <th>Your label</th>
              </tr>
            </thead>
            <tbody>
              {list.enrollments.map((entry) => (
                <tr key={entry.leafIndex}>
                  <td>{entry.leafIndex}</td>
                  <td>
                    <code>{entry.commitment}</code>
                    {entry.duplicateOf !== null && (
                      <span className="pill pill-warning" title="Same commitment as an earlier index">
                        duplicate of #{entry.duplicateOf}
                      </span>
                    )}
                  </td>
                  <td>{entry.label ?? <span className="muted">-</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {message !== null && (
        <p className="banner banner-ok">
          <span className="accent-ring accent-ring-success" aria-hidden="true" />
          {message}
        </p>
      )}
      {error !== null && (
        <div className="banner banner-error">
          <span className="accent-ring accent-ring-danger" aria-hidden="true" />
          <strong>{error.message}</strong>
          {error.hint !== '' && <div className="small">{error.hint}</div>}
        </div>
      )}
    </div>
  );
};
