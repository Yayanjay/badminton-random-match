import type {
  AddSessionPlayerInput,
  AllTimeLeaderboardEntry,
  ApiErrorEnvelope,
  AuthStatusResponse,
  BackupEnvelopeV1,
  ClubDto,
  CourtScoreboardResponse,
  CreateClubInput,
  CreatePaymentAccountInput,
  CreatePlayerInput,
  CreateSessionInput,
  ErrorCode,
  FinishLiveMatchInput,
  FinishLiveMatchResponse,
  LiveScorePatchInput,
  LiveScoreUpdateResponse,
  MatchDto,
  PaymentAccountDto,
  PlayerDto,
  RoundDto,
  RoundStatus,
  SessionDto,
  SessionExpenseResponse,
  SessionFormat,
  SessionLeaderboardEntry,
  SessionListItemDto,
  SessionPaymentAccountsResponse,
  SessionPlayerDto,
  SessionSnapshotDto,
  SessionStatus,
  SetSessionPaymentAccountsInput,
  SetUmpirePinInput,
  SetUmpirePinResponse,
  Sport,
  SwapPlayersInput,
  UmpireLockResponse,
  UmpireUnlockInput,
  UmpireUnlockResponse,
  UpdateClubInput,
  UpdateExpenseParticipantInput,
  UpdateMatchScoreInput,
  UpdatePaymentAccountInput,
  UpdatePlayerInput,
  UpdateSessionInput,
  UpdateSessionPlayerInput,
  UpsertExpenseInput,
} from '$shared/types';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ErrorCode | 'NETWORK_ERROR';
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: ErrorCode | 'NETWORK_ERROR',
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface EtagResult<T> {
  notModified: boolean;
  etag: string | null;
  data: T | null;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      ...options,
      headers: {
        ...(options.body && typeof options.body === 'string'
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...options.headers,
      },
    });
  } catch {
    throw new ApiClientError(0, 'NETWORK_ERROR', 'Network error');
  }

  if (res.status === 204) {
    return undefined as T;
  }

  let body: unknown = null;
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      body = await res.json();
    } catch {
      body = null;
    }
  }

  if (!res.ok) {
    const env = body as ApiErrorEnvelope | null;
    const code = env?.error?.code ?? 'INTERNAL_ERROR';
    const message = env?.error?.message ?? 'Request failed';
    throw new ApiClientError(res.status, code, message, env?.error?.details);
  }

  return body as T;
}

async function requestWithEtag<T>(path: string, etag?: string | null): Promise<EtagResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      headers: etag ? { 'If-None-Match': etag } : undefined,
    });
  } catch {
    throw new ApiClientError(0, 'NETWORK_ERROR', 'Network error');
  }

  const nextEtag = res.headers.get('etag');
  if (res.status === 304) {
    return { notModified: true, etag: nextEtag ?? etag ?? null, data: null };
  }

  if (!res.ok) {
    let body: ApiErrorEnvelope | null = null;
    try {
      body = (await res.json()) as ApiErrorEnvelope;
    } catch {
      body = null;
    }
    throw new ApiClientError(
      res.status,
      body?.error?.code ?? 'INTERNAL_ERROR',
      body?.error?.message ?? 'Request failed',
      body?.error?.details,
    );
  }

  const data = (await res.json()) as T;
  return { notModified: false, etag: nextEtag, data };
}

export const api = {
  // Auth
  getAuthStatus(): Promise<AuthStatusResponse> {
    return request<AuthStatusResponse>('/api/auth/status');
  },
  unlockHost(pin: string): Promise<AuthStatusResponse> {
    return request<AuthStatusResponse>('/api/auth/unlock', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
  },
  lockHost(): Promise<AuthStatusResponse> {
    return request<AuthStatusResponse>('/api/auth/lock', { method: 'POST' });
  },

  // Clubs & Players
  listClubs(): Promise<{ clubs: ClubDto[] }> {
    return request<{ clubs: ClubDto[] }>('/api/clubs');
  },
  createClub(input: CreateClubInput): Promise<{ club: ClubDto }> {
    return request<{ club: ClubDto }>('/api/clubs', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  updateClub(clubId: string, input: UpdateClubInput): Promise<{ club: ClubDto }> {
    return request<{ club: ClubDto }>(`/api/clubs/${encodeURIComponent(clubId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },
  deleteClub(clubId: string): Promise<void> {
    return request<void>(`/api/clubs/${encodeURIComponent(clubId)}`, { method: 'DELETE' });
  },
  listClubPlayers(clubId: string, includeArchived = false): Promise<{ players: PlayerDto[] }> {
    const qs = includeArchived ? '?includeArchived=true' : '';
    return request<{ players: PlayerDto[] }>(
      `/api/clubs/${encodeURIComponent(clubId)}/players${qs}`,
    );
  },
  createPlayers(
    clubId: string,
    input: CreatePlayerInput | CreatePlayerInput[],
  ): Promise<{ player?: PlayerDto; players: PlayerDto[] }> {
    const body = Array.isArray(input) ? { players: input } : input;
    return request(`/api/clubs/${encodeURIComponent(clubId)}/players`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  updatePlayer(playerId: string, input: UpdatePlayerInput): Promise<{ player: PlayerDto }> {
    return request<{ player: PlayerDto }>(`/api/players/${encodeURIComponent(playerId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },
  deletePlayer(playerId: string): Promise<void> {
    return request<void>(`/api/players/${encodeURIComponent(playerId)}`, { method: 'DELETE' });
  },

  // Sessions
  listSessions(params?: {
    status?: SessionStatus;
    clubId?: string;
    sport?: Sport | 'all';
    limit?: number;
    offset?: number;
  }): Promise<{ sessions: SessionListItemDto[]; total: number }> {
    const sp = new URLSearchParams();
    if (params?.status) sp.set('status', params.status);
    if (params?.clubId) sp.set('clubId', params.clubId);
    if (params?.sport) sp.set('sport', params.sport);
    if (params?.limit !== undefined) sp.set('limit', String(params.limit));
    if (params?.offset !== undefined) sp.set('offset', String(params.offset));
    const qs = sp.toString();
    return request(`/api/sessions${qs ? `?${qs}` : ''}`);
  },
  getActiveSession(etag?: string | null): Promise<EtagResult<SessionSnapshotDto | { session: null }>> {
    return requestWithEtag<SessionSnapshotDto | { session: null }>('/api/sessions/active', etag);
  },
  getSession(sessionId: string, etag?: string | null): Promise<EtagResult<SessionSnapshotDto>> {
    return requestWithEtag<SessionSnapshotDto>(
      `/api/sessions/${encodeURIComponent(sessionId)}`,
      etag,
    );
  },
  createSession(input: CreateSessionInput): Promise<SessionSnapshotDto> {
    return request<SessionSnapshotDto>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  updateSession(sessionId: string, input: UpdateSessionInput): Promise<{ session: SessionDto }> {
    return request<{ session: SessionDto }>(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },
  deleteSession(sessionId: string): Promise<void> {
    return request<void>(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
  },
  addSessionPlayer(
    sessionId: string,
    input: AddSessionPlayerInput,
  ): Promise<{ player: SessionPlayerDto }> {
    return request<{ player: SessionPlayerDto }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/players`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },
  updateSessionPlayer(
    sessionId: string,
    spId: string,
    input: UpdateSessionPlayerInput,
  ): Promise<{ player: SessionPlayerDto }> {
    return request<{ player: SessionPlayerDto }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/players/${encodeURIComponent(spId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
    );
  },

  // Rounds & Scoring
  generateRound(sessionId: string): Promise<{ round: RoundDto; rounds?: RoundDto[] }> {
    return request(`/api/sessions/${encodeURIComponent(sessionId)}/rounds/generate`, {
      method: 'POST',
    });
  },
  nextCourtMatch(
    sessionId: string,
    courtNumber: number,
  ): Promise<{ round: RoundDto; freeBench: string[] }> {
    return request(
      `/api/sessions/${encodeURIComponent(sessionId)}/courts/${encodeURIComponent(String(courtNumber))}/next`,
      { method: 'POST' },
    );
  },
  startRound(sessionId: string, roundId: string): Promise<{ round: RoundDto }> {
    return request(
      `/api/sessions/${encodeURIComponent(sessionId)}/rounds/${encodeURIComponent(roundId)}/start`,
      { method: 'POST' },
    );
  },
  reshuffleRound(sessionId: string, roundId: string): Promise<{ round: RoundDto }> {
    return request(
      `/api/sessions/${encodeURIComponent(sessionId)}/rounds/${encodeURIComponent(roundId)}/reshuffle`,
      { method: 'POST' },
    );
  },
  swapPlayers(
    sessionId: string,
    roundId: string,
    input: SwapPlayersInput,
  ): Promise<{ round: RoundDto }> {
    return request(
      `/api/sessions/${encodeURIComponent(sessionId)}/rounds/${encodeURIComponent(roundId)}/swap`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },
  saveMatchScore(
    matchId: string,
    input: UpdateMatchScoreInput,
  ): Promise<{
    match: MatchDto;
    roundStatus: RoundStatus;
    leaderboard: SessionLeaderboardEntry[];
  }> {
    return request(`/api/matches/${encodeURIComponent(matchId)}/score`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  // Umpire & Live Court Scoreboard
  setUmpirePin(sessionId: string, input: SetUmpirePinInput): Promise<SetUmpirePinResponse> {
    return request<SetUmpirePinResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/umpire-pin`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },
  unlockUmpire(sessionId: string, input: UmpireUnlockInput): Promise<UmpireUnlockResponse> {
    return request<UmpireUnlockResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/umpire/unlock`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },
  lockUmpire(sessionId: string): Promise<UmpireLockResponse> {
    return request<UmpireLockResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/umpire/lock`,
      {
        method: 'POST',
      },
    );
  },
  getCourtScoreboard(
    sessionId: string,
    courtNumber: number,
    etag?: string | null,
  ): Promise<EtagResult<CourtScoreboardResponse>> {
    return requestWithEtag<CourtScoreboardResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/courts/${encodeURIComponent(String(courtNumber))}/scoreboard`,
      etag,
    );
  },
  updateLiveScore(
    matchId: string,
    input: LiveScorePatchInput,
  ): Promise<LiveScoreUpdateResponse> {
    return request<LiveScoreUpdateResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/live-score`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
    );
  },
  finishLiveMatch(
    matchId: string,
    input: FinishLiveMatchInput,
  ): Promise<FinishLiveMatchResponse> {
    return request<FinishLiveMatchResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/finish-live`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  // Expenses
  getSessionExpense(sessionId: string): Promise<SessionExpenseResponse> {
    return request<SessionExpenseResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/expense`,
    );
  },
  upsertSessionExpense(
    sessionId: string,
    input: UpsertExpenseInput,
  ): Promise<SessionExpenseResponse> {
    return request<SessionExpenseResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/expense`,
      {
        method: 'PUT',
        body: JSON.stringify(input),
      },
    );
  },
  updateExpenseParticipant(
    sessionId: string,
    spId: string,
    input: UpdateExpenseParticipantInput,
  ): Promise<SessionExpenseResponse> {
    return request<SessionExpenseResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/expense/participants/${encodeURIComponent(spId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
    );
  },

  // Payment Accounts (Host-Only)
  listPaymentAccounts(): Promise<{ accounts: PaymentAccountDto[] }> {
    return request<{ accounts: PaymentAccountDto[] }>('/api/payment-accounts');
  },
  createPaymentAccount(input: CreatePaymentAccountInput): Promise<{ account: PaymentAccountDto }> {
    return request<{ account: PaymentAccountDto }>('/api/payment-accounts', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  updatePaymentAccount(
    accountId: string,
    input: UpdatePaymentAccountInput,
  ): Promise<{ account: PaymentAccountDto }> {
    return request<{ account: PaymentAccountDto }>(
      `/api/payment-accounts/${encodeURIComponent(accountId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
    );
  },
  deletePaymentAccount(accountId: string): Promise<void> {
    return request<void>(`/api/payment-accounts/${encodeURIComponent(accountId)}`, {
      method: 'DELETE',
    });
  },
  getSessionPaymentAccounts(sessionId: string): Promise<SessionPaymentAccountsResponse> {
    return request<SessionPaymentAccountsResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/expense/payment-accounts`,
    );
  },
  setSessionPaymentAccounts(
    sessionId: string,
    input: SetSessionPaymentAccountsInput,
  ): Promise<SessionPaymentAccountsResponse> {
    return request<SessionPaymentAccountsResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/expense/payment-accounts`,
      {
        method: 'PUT',
        body: JSON.stringify(input),
      },
    );
  },

  // All-time stats
  getAllTimeLeaderboard(params?: {
    clubId?: string;
    format?: SessionFormat | 'all';
    sport?: Sport | 'all';
  }): Promise<{
    sport?: Sport | 'all';
    format: SessionFormat | 'all';
    clubId: string | null;
    leaderboard: AllTimeLeaderboardEntry[];
  }> {
    const sp = new URLSearchParams();
    if (params?.clubId) sp.set('clubId', params.clubId);
    if (params?.format) sp.set('format', params.format);
    if (params?.sport) sp.set('sport', params.sport);
    const qs = sp.toString();
    return request(`/api/stats/leaderboard${qs ? `?${qs}` : ''}`);
  },

  // Backup
  async exportBackup(): Promise<{ blob: Blob; filename: string }> {
    let res: Response;
    try {
      res = await fetch('/api/backup/export', { credentials: 'same-origin' });
    } catch {
      throw new ApiClientError(0, 'NETWORK_ERROR', 'Network error');
    }
    if (!res.ok) {
      let body: ApiErrorEnvelope | null = null;
      try {
        body = (await res.json()) as ApiErrorEnvelope;
      } catch {
        body = null;
      }
      throw new ApiClientError(
        res.status,
        body?.error?.code ?? 'INTERNAL_ERROR',
        body?.error?.message ?? 'Export failed',
        body?.error?.details,
      );
    }
    const cd = res.headers.get('content-disposition') ?? '';
    const match = cd.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? `courtmatch-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = await res.blob();
    return { blob, filename };
  },
  importBackup(envelope: BackupEnvelopeV1): Promise<{ ok: true; counts: Record<string, number> }> {
    return request('/api/backup/import', {
      method: 'POST',
      body: JSON.stringify(envelope),
    });
  },
};
