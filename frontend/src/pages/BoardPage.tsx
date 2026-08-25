import { useEffect, useState } from 'react';

import { api, ApiRequestError, type Channel, type Report } from '../api/client';
import { ReportCard } from '../components/ReportCard';
import { StatusBanner } from '../components/StatusBanner';

/**
 * The public case board. No login, no wallet, no agent of your own required:
 * this is the artefact the whole design exists to produce.
 */
export const BoardPage = () => {
  const [channel, setChannel] = useState<Channel | null>(null);
  const [reports, setReports] = useState<readonly Report[] | null>(null);
  const [error, setError] = useState<ApiRequestError | null>(null);

  useEffect(() => {
    let cancelled = false;

    const load = async (): Promise<void> => {
      try {
        const [nextChannel, nextReports] = await Promise.all([api.channel(), api.reports()]);
        if (!cancelled) {
          setChannel(nextChannel);
          setReports(nextReports.reports);
          setError(null);
        }
      } catch (caught) {
        if (!cancelled) {
          setError(
            caught instanceof ApiRequestError
              ? caught
              : new ApiRequestError(0, 'INTERNAL', String(caught), ''),
          );
          // Deliberately leaves `reports` as null rather than setting []: an
          // empty array renders as "no reports yet", which would be a lie.
        }
      }
    };

    void load();
    const timer = setInterval(() => void load(), 8_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  return (
    <div className="page board">
      <StatusBanner persona="public" />

      <header className="board-head">
        <h1>{channel?.channelName ?? 'Canary'}</h1>
        <p className="lede">
          Every case below was published by a verified employee of this organisation. Nobody -
          including the employer that runs the channel - can tell which one.
        </p>
        {channel !== null && (
          <dl className="chain-facts">
            <div>
              <dt>Contract</dt>
              <dd>
                <a href={channel.explorerUrl} target="_blank" rel="noreferrer">
                  <code>{channel.contractAddress}</code>
                </a>
              </dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd>Midnight {channel.networkId}</dd>
            </div>
            <div>
              <dt>Enrolled</dt>
              <dd>
                {channel.enrolledCount} of {channel.capacity}
              </dd>
            </div>
            <div>
              <dt>Reporting round</dt>
              <dd>{channel.roundId}</dd>
            </div>
          </dl>
        )}
      </header>

      {reports === null && error === null && <p className="muted">Loading cases...</p>}

      {reports !== null && reports.length === 0 && (
        <div className="empty-state">
          <h2>No cases have been filed yet.</h2>
          <p>
            That is what an untouched channel looks like. When an enrolled employee files a report
            it appears here immediately, and permanently.
          </p>
        </div>
      )}

      {reports !== null && reports.map((report) => <ReportCard key={report.id} report={report} />)}
    </div>
  );
};
