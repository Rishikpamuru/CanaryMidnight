/**
 * Typed access to the three persona agents.
 *
 * There is no session, no login and no role claim in this file. Which persona a
 * request acts as is decided entirely by which agent it is sent to, and each
 * agent only mounts its own routes. Pointing the employer page at the employee
 * agent does not grant anything - it gets a 403 WRONG_PERSONA.
 */

export type Persona = 'public' | 'employer' | 'employee' | 'investigator';

const BASE_URLS: Record<Persona, string> = {
  public: import.meta.env.VITE_PUBLIC_API ?? 'http://localhost:3001',
  employer: import.meta.env.VITE_EMPLOYER_API ?? 'http://localhost:3001',
  employee: import.meta.env.VITE_EMPLOYEE_API ?? 'http://localhost:3002',
  investigator: import.meta.env.VITE_INVESTIGATOR_API ?? 'http://localhost:3003',
};

export const baseUrlFor = (persona: Persona): string => BASE_URLS[persona];

export type ApiErrorBody = {
  readonly error: string;
  readonly code: string;
  readonly hint: string;
};

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly hint: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

const request = async <T>(
  persona: Persona,
  path: string,
  init?: RequestInit,
): Promise<T> => {
  let response: Response;
  try {
    response = await fetch(`${BASE_URLS[persona]}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    });
  } catch {
    // A network-level failure here means the agent process itself is not
    // running, which is a different problem from anything the agent could
    // report, so it gets its own code.
    throw new ApiRequestError(
      0,
      'AGENT_UNREACHABLE',
      `The ${persona} agent at ${BASE_URLS[persona]} did not respond.`,
      `Start it with \`pnpm dev:${persona === 'public' ? 'employer' : persona}\` and reload.`,
    );
  }

  const text = await response.text();
  const payload: unknown = text === '' ? null : JSON.parse(text);

  if (!response.ok) {
    const body = (payload ?? {}) as Partial<ApiErrorBody>;
    throw new ApiRequestError(
      response.status,
      body.code ?? 'INTERNAL',
      body.error ?? `Request failed with ${response.status}`,
      body.hint ?? '',
    );
  }

  return payload as T;
};

const get = <T>(persona: Persona, path: string): Promise<T> => request<T>(persona, path);

const post = <T>(persona: Persona, path: string, body?: unknown): Promise<T> =>
  request<T>(persona, path, {
    method: 'POST',
    body: JSON.stringify(body ?? {}),
  });

// ---------------------------------------------------------------------------
// Shapes returned by the agents
// ---------------------------------------------------------------------------

export type Category = { readonly id: number; readonly label: string };

export type Channel = {
  readonly contractAddress: string;
  readonly channelName: string;
  readonly owner: string;
  readonly roundId: number;
  readonly enrolledCount: number;
  readonly capacity: number;
  readonly merkleRoot: string;
  readonly reportCount: number;
  readonly disclosureCount: number;
  readonly networkId: string;
  readonly explorerUrl: string;
  readonly categories: readonly Category[];
};

export type Disclosure = {
  readonly id: number;
  readonly reportId: number;
  readonly audience: string;
  readonly identityPayload: string;
  readonly seq: number;
};

export type Report = {
  readonly id: number;
  readonly roundId: number;
  readonly category: number;
  readonly categoryLabel: string;
  readonly body: string;
  readonly authorCommit: string;
  readonly seq: number;
  readonly disclosures: readonly Disclosure[];
};

export type Health = {
  readonly persona: string;
  readonly networkProfile: string;
  readonly networkId: string;
  readonly contractAddress: string | null;
  readonly readOnly: boolean;
  readonly proofServer: { readonly url: string; readonly status: 'up' | 'down' };
  readonly indexer: {
    readonly url: string;
    readonly status: 'up' | 'down';
    readonly error: string | null;
  };
  readonly roundId: number | null;
};

export type Enrollment = {
  readonly leafIndex: number;
  readonly commitment: string;
  readonly duplicateOf: number | null;
  readonly label: string | null;
};

export type EnrollmentList = {
  readonly roundId: number;
  readonly enrolledCount: number;
  readonly capacity: number;
  readonly full: boolean;
  readonly enrollments: readonly Enrollment[];
};

export type EmployeeStatus = {
  readonly hasSecret: boolean;
  readonly commitment: string | null;
  readonly isEnrolled: boolean;
  readonly leafIndex: number | null;
  readonly roundId: number | null;
  readonly hasReportedThisRound: boolean;
  readonly readOnly: boolean;
};

export type CredentialResponse = {
  readonly commitment: string;
  readonly secretHex: string | null;
  readonly alreadyExisted: boolean;
  readonly warning?: string;
  readonly note?: string;
};

export type Verification = {
  readonly disclosure: Disclosure;
  readonly report: Report;
  readonly verified: boolean;
  readonly verdict: string;
  readonly evidence: Record<string, string>;
};

export const api = {
  health: (persona: Persona) => get<Health>(persona, '/api/health'),
  channel: (persona: Persona = 'public') => get<Channel>(persona, '/api/channel'),
  reports: (persona: Persona = 'public') =>
    get<{ reports: readonly Report[] }>(persona, '/api/reports'),

  employer: {
    enrollments: () => get<EnrollmentList>('employer', '/api/employer/enrollments'),
    enroll: (commitment: string, label: string | null) =>
      post<{
        txId: string;
        leafIndex: number;
        newRoot: string;
        enrolledCount: number;
        capacity: number;
        warning: string | null;
      }>('employer', '/api/employer/enroll', { commitment, label }),
    advanceRound: () =>
      post<{ txId: string; roundId: number; note: string }>('employer', '/api/employer/round/advance'),
  },

  employee: {
    status: () => get<EmployeeStatus>('employee', '/api/employee/status'),
    createCredential: () => post<CredentialResponse>('employee', '/api/employee/credential'),
    importCredential: (secretHex: string) =>
      post<{
        commitment: string;
        replacedExisting: boolean;
        isEnrolled: boolean;
        leafIndex: number | null;
        note: string | null;
      }>('employee', '/api/employee/credential/import', { secretHex }),
    report: (category: number, body: string) =>
      post<{ txId: string; roundId: number; note: string }>('employee', '/api/employee/report', {
        category,
        body,
      }),
    disclose: (reportId: number, audience: string, identityPayload: string) =>
      post<{ txId: string; note: string }>('employee', '/api/employee/disclose', {
        reportId,
        audience,
        identityPayload,
      }),
  },

  investigator: {
    disclosures: (audience: string) =>
      get<{ audience: string | null; disclosures: readonly Disclosure[] }>(
        'investigator',
        `/api/investigator/disclosures${audience === '' ? '' : `?audience=${encodeURIComponent(audience)}`}`,
      ),
    verify: (disclosureId: number) =>
      get<Verification>('investigator', `/api/investigator/verify/${disclosureId}`),
  },
};
