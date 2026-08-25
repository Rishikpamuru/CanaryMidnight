import { useEffect, useState } from 'react';

import { api, ApiRequestError, type Health, type Persona } from '../api/client';

type Problem = {
  readonly tone: 'error' | 'warning';
  readonly title: string;
  readonly detail: string;
};

const problemsFor = (health: Health | null, error: ApiRequestError | null): Problem[] => {
  if (error !== null) {
    return [
      {
        tone: 'error',
        title: 'Agent unreachable',
        detail: `${error.message} ${error.hint}`.trim(),
      },
    ];
  }
  if (health === null) {
    return [];
  }

  const problems: Problem[] = [];

  if (health.readOnly) {
    problems.push({
      tone: 'warning',
      title: 'No channel deployed yet',
      detail:
        'This agent has no CONTRACT_ADDRESS, so it is running read-only. Deploy the contract and set the address to enable enrolment and reporting.',
    });
  }
  if (health.indexer.status === 'down') {
    problems.push({
      tone: 'error',
      title: 'Indexer unreachable',
      detail: `Public chain data cannot be read right now, so this page may be empty or stale. It does not mean there are no reports. (${health.indexer.error ?? health.indexer.url})`,
    });
  }
  if (health.proofServer.status === 'down') {
    problems.push({
      tone: 'error',
      title: 'Proof server down',
      detail: `Nothing can be published until the local proof server is running: docker compose up -d proof-server (${health.proofServer.url})`,
    });
  }

  return problems;
};

/**
 * A persistent, honest read of what is broken.
 *
 * Distinguishing "the indexer is down" from "there are no reports" matters more
 * here than in most apps: an empty board could otherwise be read as "nobody has
 * ever reported anything", which is a very different claim.
 */
export const StatusBanner = ({ persona }: { persona: Persona }) => {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<ApiRequestError | null>(null);

  useEffect(() => {
    let cancelled = false;

    const poll = async (): Promise<void> => {
      try {
        const next = await api.health(persona);
        if (!cancelled) {
          setHealth(next);
          setError(null);
        }
      } catch (caught) {
        if (!cancelled) {
          setError(
            caught instanceof ApiRequestError
              ? caught
              : new ApiRequestError(0, 'INTERNAL', String(caught), ''),
          );
        }
      }
    };

    void poll();
    const timer = setInterval(() => void poll(), 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [persona]);

  const problems = problemsFor(health, error);
  if (problems.length === 0) {
    return null;
  }

  return (
    <div className="status-banners">
      {problems.map((problem) => (
        <div key={problem.title} className={`banner banner-${problem.tone}`} role="status">
          <span
            className={`accent-ring accent-ring-${problem.tone === 'error' ? 'danger' : 'warning'}`}
            aria-hidden="true"
          />
          <strong>{problem.title}.</strong> {problem.detail}
        </div>
      ))}
    </div>
  );
};
