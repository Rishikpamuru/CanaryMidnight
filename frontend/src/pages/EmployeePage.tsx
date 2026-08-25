import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  api,
  ApiRequestError,
  type Channel,
  type EmployeeStatus,
  type Report,
} from '../api/client';
import { PrivacyNotice } from '../components/PrivacyNotice';
import { StatusBanner } from '../components/StatusBanner';

const BODY_LIMIT = 512;
const AUDIENCE_LIMIT = 64;
const IDENTITY_LIMIT = 256;

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

const downloadRecoveryFile = (commitment: string, secretHex: string): void => {
  const contents = [
    'CANARY RECOVERY FILE',
    '',
    'This file contains the ONLY copy of your reporting secret.',
    'Anyone who has it can file and disclose reports as you.',
    'Canary cannot recover it for you if you lose it.',
    '',
    `commitment: ${commitment}`,
    `secret:     ${secretHex}`,
    `created:    ${new Date().toISOString()}`,
    '',
  ].join('\n');

  const url = URL.createObjectURL(new Blob([contents], { type: 'text/plain' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `canary-recovery-${commitment.slice(0, 8)}.txt`;
  anchor.click();
  URL.revokeObjectURL(url);
};

/**
 * The employee's console. This is the only place in the whole system where a
 * reporting secret exists, and the only page that ever displays one.
 */
export const EmployeePage = () => {
  const [status, setStatus] = useState<EmployeeStatus | null>(null);
  const [channel, setChannel] = useState<Channel | null>(null);
  const [reports, setReports] = useState<readonly Report[]>([]);

  const [revealedSecret, setRevealedSecret] = useState<{ commitment: string; secretHex: string } | null>(
    null,
  );
  const [importValue, setImportValue] = useState('');

  const [category, setCategory] = useState(1);
  const [body, setBody] = useState('');

  const [discloseReportId, setDiscloseReportId] = useState('');
  const [audience, setAudience] = useState('');
  const [identityPayload, setIdentityPayload] = useState('');

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<ApiRequestError | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const nextStatus = await api.employee.status();
      setStatus(nextStatus);
      if (!nextStatus.readOnly) {
        const [nextChannel, nextReports] = await Promise.all([
          api.channel('employee'),
          api.reports('employee'),
        ]);
        setChannel(nextChannel);
        setReports(nextReports.reports);
      }
    } catch (caught) {
      if (caught instanceof ApiRequestError) {
        setError(caught);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const bodyBytes = useMemo(() => byteLength(body), [body]);
  const bodyTooLong = bodyBytes > BODY_LIMIT;
  const bodyEmpty = body.trim() === '';

  const run = async (action: () => Promise<string>): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      setMessage(await action());
      await refresh();
    } catch (caught) {
      if (caught instanceof ApiRequestError) {
        setError(caught);
      }
    } finally {
      setBusy(false);
    }
  };

  const canReport =
    status?.hasSecret === true &&
    status.isEnrolled &&
    !status.hasReportedThisRound &&
    !bodyEmpty &&
    !bodyTooLong;

  return (
    <div className="page">
      <StatusBanner persona="employee" />
      <header className="page-head">
        <h1>Employee console</h1>
      </header>

      {/* ---------------------------------------------------------------- */}
      <section className="panel">
        <h2>Your credential</h2>

        {status?.hasSecret !== true && (
          <>
            <PrivacyNotice tone="danger" title="Generated here, stored here, recoverable nowhere">
              Your secret is created inside this agent instance and never leaves it. Your employer
              never sees it. If you lose it you permanently lose the ability to file a report or to
              prove you wrote one - there is no reset, by design. Download the recovery file the
              moment it is shown.
            </PrivacyNotice>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const result = await api.employee.createCredential();
                  if (result.secretHex !== null) {
                    setRevealedSecret({
                      commitment: result.commitment,
                      secretHex: result.secretHex,
                    });
                  }
                  return 'Credential created. Save it now - this is the only time it will be shown.';
                })
              }
            >
              Generate my credential
            </button>
          </>
        )}

        {revealedSecret !== null && (
          <div className="secret-reveal">
            <PrivacyNotice tone="danger" title="Shown once. Never again.">
              This is your secret. Canary has no copy it can give back to you.
            </PrivacyNotice>
            <label>Secret</label>
            <code className="secret">{revealedSecret.secretHex}</code>
            <label>Commitment (this is what you give your employer)</label>
            <code>{revealedSecret.commitment}</code>
            <div className="row">
              <button
                type="button"
                onClick={() =>
                  downloadRecoveryFile(revealedSecret.commitment, revealedSecret.secretHex)
                }
              >
                Download recovery file
              </button>
              <button type="button" className="secondary" onClick={() => setRevealedSecret(null)}>
                I have saved it - hide
              </button>
            </div>
          </div>
        )}

        {status?.hasSecret === true && revealedSecret === null && (
          <dl className="chain-facts">
            <div>
              <dt>Commitment</dt>
              <dd>
                <code>{status.commitment}</code>
              </dd>
            </div>
            <div>
              <dt>Enrolled</dt>
              <dd>
                {status.isEnrolled ? (
                  <>yes, at index {status.leafIndex}</>
                ) : (
                  <span className="warn">
                    not yet - give your employer the commitment above
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt>Round</dt>
              <dd>{status.roundId ?? '-'}</dd>
            </div>
            <div>
              <dt>Filed this round</dt>
              <dd>{status.hasReportedThisRound ? 'yes' : 'no'}</dd>
            </div>
          </dl>
        )}

        <details className="import">
          <summary>Import an existing secret</summary>
          <label htmlFor="import">Secret (64 hex characters, from your recovery file)</label>
          <input
            id="import"
            value={importValue}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setImportValue(event.target.value)}
            disabled={busy}
          />
          <button
            type="button"
            disabled={busy || importValue.trim() === ''}
            onClick={() =>
              void run(async () => {
                const result = await api.employee.importCredential(importValue.trim());
                setImportValue('');
                return result.isEnrolled
                  ? `Imported. Enrolled at index ${result.leafIndex}.`
                  : `Imported, but this commitment is not enrolled on this channel. ${result.note ?? ''}`;
              })
            }
          >
            Import
          </button>
        </details>
      </section>

      {/* ---------------------------------------------------------------- */}
      <section className="panel">
        <h2>File a report</h2>

        {status?.isEnrolled === false && status.hasSecret && (
          <p className="banner banner-warning">
            <span className="accent-ring accent-ring-warning" aria-hidden="true" />
            You are not enrolled yet, so you cannot file. Send your employer this commitment:{' '}
            <code>{status.commitment}</code>
          </p>
        )}
        {status?.hasReportedThisRound === true && (
          <p className="banner banner-warning">
            <span className="accent-ring accent-ring-warning" aria-hidden="true" />
            You have already filed a report in round {status.roundId}. You can file again once your
            employer advances the round. Trying again would be rejected on chain by your nullifier,
            and would not reveal who you are either way.
          </p>
        )}

        <label htmlFor="category">Category</label>
        <select
          id="category"
          value={category}
          onChange={(event) => setCategory(Number(event.target.value))}
          disabled={busy}
        >
          {(channel?.categories ?? []).map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>

        <PrivacyNotice tone="danger" title="This text is published in full, to everyone, forever">
          Do not include details that only you would know. Naming the one meeting you attended
          alone, or a document only you had access to, identifies you just as surely as signing it
          would - and the chain cannot take it back.
        </PrivacyNotice>

        <label htmlFor="body">What happened</label>
        <textarea
          id="body"
          rows={8}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          disabled={busy}
        />
        <div className={`counter ${bodyTooLong ? 'over' : ''}`}>
          {bodyBytes} / {BODY_LIMIT} bytes
          {bodyTooLong && ' - too long. The limit is UTF-8 bytes, not characters: accented letters cost 2 and emoji cost 4.'}
        </div>

        <button
          type="button"
          disabled={busy || !canReport}
          onClick={() =>
            void run(async () => {
              const result = await api.employee.report(category, body.trim());
              setBody('');
              return `Published in round ${result.roundId}. Transaction ${result.txId}.`;
            })
          }
        >
          {busy ? 'Proving and publishing...' : 'Publish anonymously'}
        </button>
      </section>

      {/* ---------------------------------------------------------------- */}
      <section className="panel">
        <h2>Disclose authorship</h2>
        <p className="muted">
          Optional, and entirely yours to decide. You can do this at any time, for any report you
          wrote - including one from an earlier round - and to as many audiences as you like.
        </p>

        <label htmlFor="report">Report</label>
        <select
          id="report"
          value={discloseReportId}
          onChange={(event) => setDiscloseReportId(event.target.value)}
          disabled={busy}
        >
          <option value="">Select a case...</option>
          {reports.map((report) => (
            <option key={report.id} value={String(report.id)}>
              #{report.id} - round {report.roundId} - {report.categoryLabel} -{' '}
              {report.body.slice(0, 40)}
            </option>
          ))}
        </select>
        <p className="muted small">
          Only the case you actually wrote will work. Selecting somebody else's is rejected by the
          contract, not by this page.
        </p>

        <label htmlFor="audience">Audience</label>
        <input
          id="audience"
          value={audience}
          placeholder="e.g. External Counsel"
          onChange={(event) => setAudience(event.target.value)}
          disabled={busy}
        />
        <div className={`counter ${byteLength(audience) > AUDIENCE_LIMIT ? 'over' : ''}`}>
          {byteLength(audience)} / {AUDIENCE_LIMIT} bytes
        </div>

        <PrivacyNotice tone="danger" title="The audience label is a name tag, not a lock">
          This text becomes permanently public. Use a contact handle rather than your legal name
          unless you intend the whole world to see it. Naming an audience says who the disclosure is
          <em> addressed to</em>; it does not stop anyone else reading it.
        </PrivacyNotice>

        <label htmlFor="identity">What you want that audience to know</label>
        <textarea
          id="identity"
          rows={4}
          value={identityPayload}
          onChange={(event) => setIdentityPayload(event.target.value)}
          disabled={busy}
        />
        <div className={`counter ${byteLength(identityPayload) > IDENTITY_LIMIT ? 'over' : ''}`}>
          {byteLength(identityPayload)} / {IDENTITY_LIMIT} bytes
        </div>

        <button
          type="button"
          disabled={
            busy ||
            discloseReportId === '' ||
            audience.trim() === '' ||
            identityPayload.trim() === '' ||
            byteLength(audience) > AUDIENCE_LIMIT ||
            byteLength(identityPayload) > IDENTITY_LIMIT
          }
          onClick={() =>
            void run(async () => {
              const result = await api.employee.disclose(
                Number(discloseReportId),
                audience.trim(),
                identityPayload.trim(),
              );
              setAudience('');
              setIdentityPayload('');
              setDiscloseReportId('');
              return `Disclosure published. Transaction ${result.txId}.`;
            })
          }
        >
          Publish disclosure
        </button>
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
