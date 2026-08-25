import { useCallback, useEffect, useState } from 'react';

import { api, ApiRequestError, type Disclosure, type Verification } from '../api/client';
import { StatusBanner } from '../components/StatusBanner';

/**
 * The investigator's console.
 *
 * Everything on this page is derived from public chain state, which is the
 * point: an investigator who had to trust this server would have gained nothing
 * over trusting the employer's own hotline.
 */
export const InvestigatorPage = () => {
  const [audience, setAudience] = useState('');
  const [disclosures, setDisclosures] = useState<readonly Disclosure[]>([]);
  const [selected, setSelected] = useState<Verification | null>(null);
  const [error, setError] = useState<ApiRequestError | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (filter: string): Promise<void> => {
    try {
      const result = await api.investigator.disclosures(filter);
      setDisclosures(result.disclosures);
      setError(null);
    } catch (caught) {
      if (caught instanceof ApiRequestError) {
        setError(caught);
      }
    }
  }, []);

  useEffect(() => {
    void load('');
  }, [load]);

  const verify = async (id: number): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      setSelected(await api.investigator.verify(id));
    } catch (caught) {
      if (caught instanceof ApiRequestError) {
        setError(caught);
        setSelected(null);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <StatusBanner persona="investigator" />
      <header className="page-head">
        <h1>Investigator console</h1>
      </header>

      <section className="panel">
        <h2>Disclosures</h2>
        <label htmlFor="audience">Filter by audience</label>
        <div className="row">
          <input
            id="audience"
            value={audience}
            placeholder="e.g. External Counsel"
            onChange={(event) => setAudience(event.target.value)}
          />
          <button type="button" onClick={() => void load(audience.trim())}>
            Filter
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setAudience('');
              void load('');
            }}
          >
            Show all
          </button>
        </div>

        {disclosures.length === 0 && (
          <p className="muted">
            No disclosures match. Reports without a disclosure are not unverified - their authors
            have simply chosen to stay anonymous.
          </p>
        )}

        {disclosures.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Case</th>
                <th>Addressed to</th>
                <th>Says</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {disclosures.map((disclosure) => (
                <tr key={disclosure.id}>
                  <td>{disclosure.id}</td>
                  <td>#{disclosure.reportId}</td>
                  <td>{disclosure.audience}</td>
                  <td className="truncate">{disclosure.identityPayload}</td>
                  <td>
                    <button type="button" disabled={busy} onClick={() => void verify(disclosure.id)}>
                      Verify
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {selected !== null && (
        <section className={`panel verdict ${selected.verified ? 'verdict-pass' : 'verdict-fail'}`}>
          <div className="verdict-head">
            <h2>
              <span
                className={`accent-ring accent-ring-${selected.verified ? 'success' : 'warning'}`}
                aria-hidden="true"
              />
              Verification of disclosure #{selected.disclosure.id}
            </h2>
            <div
              className={`verdict-badge ${selected.verified ? 'verdict-badge-pass' : 'verdict-badge-fail'}`}
            >
              <span className="verdict-badge-icon" aria-hidden="true">
                {selected.verified ? '✓' : '!'}
              </span>
              <span>{selected.verified ? 'Verified' : 'Not verified'}</span>
            </div>
          </div>

          <div className="verdict-case">
            <h3>Case #{selected.report.id}</h3>
            <blockquote>{selected.report.body}</blockquote>
          </div>

          <div className="verdict-evidence">
            <pre className="verdict-text">{selected.verdict}</pre>

            <h3>Underlying public values</h3>
            <table>
              <tbody>
                {Object.entries(selected.evidence).map(([key, value]) => (
                  <tr key={key}>
                    <th>{key}</th>
                    <td>
                      <code>{value}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">
              Every value above is readable from the contract by anyone. You are not being asked to
              trust this page - you are being shown where to check it.
            </p>
          </div>
        </section>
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
