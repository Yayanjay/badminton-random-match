import { api, ApiClientError } from '$lib/api/client';
import { i18n } from '$lib/i18n/index.svelte';
import type { SessionSnapshotDto } from '$shared/types';

export type TopTab = 'live' | 'ranking' | 'players' | 'history' | 'more';

export type Route =
  | { name: 'live' }
  | { name: 'ranking' }
  | { name: 'session-leaderboard'; sessionId: string }
  | { name: 'club-leaderboard'; clubId: string }
  | { name: 'umpire'; sessionId: string; courtNumber: number }
  | { name: 'scoreboard'; sessionId: string; courtNumber: number }
  | { name: 'players'; subtab?: 'roster' | 'setup' }
  | { name: 'history' }
  | { name: 'history-detail'; sessionId: string }
  | { name: 'cost'; sessionId: string }
  | { name: 'more' }
  | { name: 'backup' }
  | { name: 'about' };

export interface ToastItem {
  id: number;
  message: string;
  variant: 'default' | 'success' | 'error';
}

function parseCourtRoute(
  clean: string,
  prefix: '/umpire/' | '/scoreboard/',
  name: 'umpire' | 'scoreboard',
): Route | null {
  if (!clean.startsWith(prefix)) return null;
  const rest = clean.slice(prefix.length);
  const parts = rest.split('/');
  if (parts.length !== 3 || parts[1] !== 'court') return null;
  const rawSid = parts[0];
  const rawCourt = parts[2];
  if (!rawSid || !rawCourt || !/^[1-9]\d*$/.test(rawCourt)) return null;
  const courtNumber = Number.parseInt(rawCourt, 10);
  if (!Number.isSafeInteger(courtNumber) || courtNumber < 1) return null;
  let sessionId = rawSid;
  try {
    sessionId = decodeURIComponent(rawSid);
  } catch {
    sessionId = rawSid;
  }
  if (!sessionId) return null;
  return { name, sessionId, courtNumber };
}

function parsePathname(pathname: string): Route {
  const pathOnly = pathname.split('?')[0]?.split('#')[0] ?? '/';
  const clean = pathOnly.replace(/\/+$/, '') || '/';
  if (clean === '/' || clean === '/live') return { name: 'live' };
  if (clean === '/ranking') return { name: 'ranking' };
  const umpireRoute = parseCourtRoute(clean, '/umpire/', 'umpire');
  if (umpireRoute) return umpireRoute;
  const scoreboardRoute = parseCourtRoute(clean, '/scoreboard/', 'scoreboard');
  if (scoreboardRoute) return scoreboardRoute;
  if (clean.startsWith('/leaderboard/session/')) {
    const raw = clean.slice('/leaderboard/session/'.length);
    if (raw && !raw.includes('/')) {
      try {
        const sessionId = decodeURIComponent(raw);
        if (sessionId) return { name: 'session-leaderboard', sessionId };
      } catch {
        return { name: 'session-leaderboard', sessionId: raw };
      }
    }
  }
  if (clean.startsWith('/leaderboard/')) {
    const raw = clean.slice('/leaderboard/'.length);
    if (raw && !raw.includes('/')) {
      try {
        const clubId = decodeURIComponent(raw);
        if (clubId) return { name: 'club-leaderboard', clubId };
      } catch {
        return { name: 'club-leaderboard', clubId: raw };
      }
    }
  }
  if (clean === '/players') return { name: 'players', subtab: 'roster' };
  if (clean === '/players/new') return { name: 'players', subtab: 'setup' };
  if (clean === '/history') return { name: 'history' };
  if (clean.startsWith('/history/')) {
    const id = decodeURIComponent(clean.slice('/history/'.length));
    if (id) return { name: 'history-detail', sessionId: id };
  }
  if (clean.startsWith('/cost/')) {
    const id = decodeURIComponent(clean.slice('/cost/'.length));
    if (id) return { name: 'cost', sessionId: id };
  }
  if (clean === '/more') return { name: 'more' };
  if (clean === '/backup') return { name: 'backup' };
  if (clean === '/about') return { name: 'about' };
  return { name: 'live' };
}

class AppStore {
  // Routing
  route = $state<Route>(
    typeof window !== 'undefined' ? parsePathname(window.location.pathname) : { name: 'live' },
  );

  // Auth
  isHost = $state(false);
  pinConfigured = $state(true);
  authLoaded = $state(false);
  pinModalOpen = $state(false);
  lockConfirmOpen = $state(false);

  // Active session & live polling
  activeSnapshot = $state<SessionSnapshotDto | null>(null);
  activeLoading = $state(true);
  activeEtag = $state<string | null>(null);
  lastSyncedAt = $state<Date | null>(null);
  isStale = $state(false);

  // Toasts
  toasts = $state<ToastItem[]>([]);
  private nextToastId = 1;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  get isTopLevelRoute(): boolean {
    return (
      this.route.name === 'live' ||
      this.route.name === 'ranking' ||
      this.route.name === 'players' ||
      this.route.name === 'history' ||
      this.route.name === 'more'
    );
  }

  get activeTab(): TopTab | null {
    switch (this.route.name) {
      case 'live':
      case 'ranking':
      case 'players':
      case 'history':
      case 'more':
        return this.route.name;
      default:
        return null;
    }
  }

  init() {
    if (typeof window === 'undefined') return;
    document.documentElement.lang = i18n.locale;

    window.addEventListener('popstate', () => {
      this.route = parsePathname(window.location.pathname);
      if (this.route.name !== 'umpire' && this.route.name !== 'scoreboard') {
        if (!this.authLoaded) void this.refreshAuth();
        if (this.route.name === 'live' && !this.activeSnapshot) {
          void this.refreshActiveSession(true);
        }
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (
        !document.hidden &&
        this.route.name !== 'session-leaderboard' &&
        this.route.name !== 'umpire' &&
        this.route.name !== 'scoreboard'
      ) {
        void this.refreshActiveSession(false);
      }
    });

    if (this.route.name !== 'umpire' && this.route.name !== 'scoreboard') {
      void this.refreshAuth();
      void this.refreshActiveSession(true);
    } else {
      this.activeLoading = false;
    }
    this.startPolling();
  }

  navigate(path: string, replace = false) {
    if (typeof window !== 'undefined') {
      if (replace) {
        window.history.replaceState({}, '', path);
      } else {
        window.history.pushState({}, '', path);
      }
    }
    this.route = parsePathname(path);
    if (this.route.name !== 'umpire' && this.route.name !== 'scoreboard') {
      if (!this.authLoaded) void this.refreshAuth();
      if (this.route.name === 'live' && !this.activeSnapshot) {
        void this.refreshActiveSession(true);
      }
    }
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }

  back(fallbackPath = '/') {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      window.history.back();
    } else {
      this.navigate(fallbackPath, true);
    }
  }

  toast(message: string, variant: ToastItem['variant'] = 'default') {
    const id = this.nextToastId++;
    this.toasts = [...this.toasts, { id, message, variant }];
    setTimeout(() => {
      this.toasts = this.toasts.filter((item) => item.id !== id);
    }, 3200);
  }

  handleError(err: unknown) {
    if (err instanceof ApiClientError) {
      if (err.code === 'UNAUTHORIZED') {
        this.isHost = false;
        this.pinModalOpen = true;
      }
      this.toast(i18n.errorMessage(err.code, err.details), 'error');
      return;
    }
    this.toast(i18n.t('err.generic'), 'error');
  }

  async refreshAuth() {
    try {
      const status = await api.getAuthStatus();
      this.isHost = status.isHost;
      this.pinConfigured = status.pinConfigured;
      this.authLoaded = true;
    } catch {
      this.authLoaded = true;
    }
  }

  async lockHost() {
    try {
      const status = await api.lockHost();
      this.isHost = status.isHost;
      this.pinConfigured = status.pinConfigured;
      this.lockConfirmOpen = false;
      this.toast(i18n.t('auth.off'));
    } catch (err) {
      this.handleError(err);
    }
  }

  async refreshActiveSession(force = false) {
    try {
      const res = await api.getActiveSession(force ? null : this.activeEtag);
      this.activeEtag = res.etag;
      this.lastSyncedAt = new Date();
      this.isStale = false;
      if (!res.notModified && res.data) {
        if ('session' in res.data && res.data.session === null) {
          this.activeSnapshot = null;
        } else {
          this.activeSnapshot = res.data as SessionSnapshotDto;
        }
      }
    } catch {
      if (this.lastSyncedAt) {
        this.isStale = true;
      }
    } finally {
      this.activeLoading = false;
    }
  }

  setActiveSnapshot(snapshot: SessionSnapshotDto | null) {
    this.activeSnapshot = snapshot;
    this.activeEtag = null;
    this.lastSyncedAt = new Date();
    this.isStale = false;
    this.activeLoading = false;
  }

  private startPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (
        this.route.name === 'live' ||
        this.route.name === 'ranking' ||
        this.route.name === 'club-leaderboard'
      ) {
        void this.refreshActiveSession(false);
      }
    }, 5000);
  }
}

export const app = new AppStore();
