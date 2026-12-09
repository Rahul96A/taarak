import { appConfig, NativePlatform } from '../platform/native';
import type {
  AbuseReport, AstrologerProfile, Booking, ChatMessage, City, Kundali, KundaliSummary, PlaceResolution, PrepareResult, Session,
  Slot, User, VerifyResult,
} from './types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

const REFRESH_KEY = 'refresh_token';

type Listener = (user: User | null) => void;

/**
 * Small typed client. Access tokens stay in memory; the refresh token is stored with an
 * Android Keystore-backed key. A 401 triggers one refresh and a retry.
 */
class Api {
  private accessToken: string | null = null;
  private refreshing: Promise<boolean> | null = null;
  private listeners = new Set<Listener>();

  get baseUrl(): string {
    return appConfig().apiBaseUrl.replace(/\/$/, '');
  }

  onSessionChange(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  async adoptSession(s: Session): Promise<void> {
    this.accessToken = s.accessToken;
    await NativePlatform.secureSet(REFRESH_KEY, s.refreshToken);
  }

  async restore(): Promise<User | null> {
    const ok = await this.refresh();
    if (!ok) return null;
    try {
      return (await this.get<{ user: User }>('/v1/me')).user;
    } catch {
      return null;
    }
  }

  async signOut(): Promise<void> {
    const rt = await NativePlatform.secureGet(REFRESH_KEY);
    if (rt) await this.post('/v1/auth/logout', { refreshToken: rt }, false).catch(() => undefined);
    await this.clear();
  }

  async clear(): Promise<void> {
    this.accessToken = null;
    await NativePlatform.secureDelete(REFRESH_KEY);
    this.listeners.forEach((l) => l(null));
  }

  /** Current bearer header, refreshed if needed (used by the native PDF downloader). */
  async authorization(): Promise<string> {
    if (!this.accessToken) await this.refresh();
    return `Bearer ${this.accessToken ?? ''}`;
  }

  async refresh(): Promise<boolean> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      const rt = await NativePlatform.secureGet(REFRESH_KEY);
      if (!rt) return false;
      try {
        const s = await this.request<{ accessToken: string; refreshToken: string }>('POST', '/v1/auth/refresh', { refreshToken: rt }, false);
        this.accessToken = s.accessToken;
        await NativePlatform.secureSet(REFRESH_KEY, s.refreshToken);
        return true;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) await this.clear();
        return false;
      }
    })();
    try {
      return await this.refreshing;
    } finally {
      this.refreshing = null;
    }
  }

  async request<T>(method: string, path: string, body?: unknown, auth = true, retried = false): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth && this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new ApiError(0, 'network');
    }
    if (res.status === 401 && auth && !retried) {
      if (await this.refresh()) return this.request<T>(method, path, body, auth, true);
    }
    const text = await res.text();
    const json = text ? (JSON.parse(text) as unknown) : {};
    if (!res.ok) throw new ApiError(res.status, (json as { error?: string }).error ?? 'error');
    return json as T;
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }
  post<T>(path: string, body?: unknown, auth = true): Promise<T> {
    return this.request<T>('POST', path, body ?? {}, auth);
  }
  put<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PUT', path, body);
  }
  del<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('DELETE', path, body);
  }

  // ---- Typed endpoints ----
  googleSignIn = (idToken: string) => this.post<Session>('/v1/auth/google', { idToken }, false);
  demoSignIn = () => this.post<Session>('/v1/auth/demo', {}, false);
  serverConfig = () => this.request<{ devLogin: boolean; demoLogin?: boolean }>('GET', '/v1/config', undefined, false);
  devSignIn = (email: string) => this.post<Session>('/v1/auth/dev', { email, name: email.split('@')[0] }, false);
  me = () => this.get<{ user: User; astrologerProfile: AstrologerProfile | null; unlockedKundaliIds: string[] }>('/v1/me');
  updateMe = (b: { displayName?: string; locale?: 'en' | 'hi' }) => this.request<{ user: User }>('PATCH', '/v1/me', b);
  deleteAccount = () => this.del<{ ok: true }>('/v1/me', { confirm: 'DELETE' });

  searchPlaces = (q: string) => this.get<{ results: City[] }>(`/v1/places?q=${encodeURIComponent(q)}`);
  resolvePlace = (cityId: number, birthDate: string, birthTime: string) =>
    this.post<PlaceResolution>('/v1/places/resolve', { cityId, birthDate, birthTime });

  listKundalis = () => this.get<{ items: KundaliSummary[] }>('/v1/kundalis');
  getKundali = (id: string) => this.get<Kundali>(`/v1/kundalis/${id}`);
  createKundali = (b: { name: string; gender: string; birthDate: string; birthTime: string; cityId: number; timeChoice?: 'earlier' | 'later' }) =>
    this.post<Kundali>('/v1/kundalis', { ...b, cityConfirmed: true });
  deleteKundali = (id: string) => this.del<{ ok: true }>(`/v1/kundalis/${id}`);
  pdfUrl = (id: string, lang: 'en' | 'hi') => `${this.baseUrl}/v1/kundalis/${id}/pdf?lang=${lang}`;

  prepare = (kundaliId: string) => this.post<PrepareResult>('/v1/billing/prepare', { kundaliId });
  verify = (kundaliId: string, productId: string, purchaseToken: string) =>
    this.post<VerifyResult>('/v1/billing/verify', { kundaliId, productId, purchaseToken });

  astrologers = (f: { language?: string; specialty?: string; online?: boolean }) => {
    const qs = new URLSearchParams();
    if (f.language) qs.set('language', f.language);
    if (f.specialty) qs.set('specialty', f.specialty);
    if (f.online) qs.set('online', 'true');
    return this.get<{ items: AstrologerProfile[] }>(`/v1/astrologers?${qs.toString()}`);
  };
  astrologer = (id: string) => this.get<AstrologerProfile & { slots: Slot[] }>(`/v1/astrologers/${id}`);
  book = (slotId: string, topic: string) => this.post<{ id: string; status: string }>('/v1/bookings', { slotId, topic });
  myBookings = () => this.get<{ items: Booking[] }>('/v1/bookings');
  bookingAction = (id: string, action: 'confirm' | 'decline' | 'cancel' | 'complete') => this.post<{ status: string }>(`/v1/bookings/${id}/${action}`);
  messages = (id: string, after: number) => this.get<{ items: ChatMessage[] }>(`/v1/bookings/${id}/messages?after=${after}`);
  sendMessage = (id: string, body: string) => this.post<ChatMessage>(`/v1/bookings/${id}/messages`, { body });
  report = (targetType: 'astrologer' | 'message' | 'booking', targetId: string, reason: string) =>
    this.post<{ id: string }>('/v1/reports', { targetType, targetId, reason });

  saveProfile = (b: { displayName: string; bio: string; languages: string[]; specialties: string[]; experienceYears: number }) =>
    this.put<AstrologerProfile>('/v1/astrologer/profile', b);
  setOnline = (online: boolean) => this.put<{ online: boolean }>('/v1/astrologer/online', { online });
  mySlots = () => this.get<{ items: Slot[] }>('/v1/astrologer/slots');
  addSlot = (startsAt: string, minutes: number) => this.post<Slot>('/v1/astrologer/slots', { startsAt, minutes });
  cancelSlot = (id: string) => this.del<{ ok: true }>(`/v1/astrologer/slots/${id}`);
  inbox = () => this.get<{ items: Booking[] }>('/v1/astrologer/inbox');

  modProfiles = () => this.get<{ items: AstrologerProfile[] }>('/v1/mod/astrologers?status=pending');
  moderate = (id: string, decision: 'approve' | 'reject' | 'suspend', note = '') =>
    this.post<{ status: string }>(`/v1/mod/astrologers/${id}/${decision}`, { note });
  modReports = () => this.get<{ items: AbuseReport[] }>('/v1/mod/reports?status=open');
  modReport = (id: string) => this.get<AbuseReport>(`/v1/mod/reports/${id}`);
  resolveReport = (id: string, outcome: 'resolved' | 'dismissed', suspendAstrologer = false) =>
    this.post<{ status: string }>(`/v1/mod/reports/${id}/resolve`, { outcome, note: '', suspendAstrologer });

  // Local QA (fake Play) only
  devPlayPurchase = (b: { productId: string; obfuscatedAccountId: string; obfuscatedProfileId: string; pending: boolean }) =>
    this.post<{ purchaseToken: string }>('/dev/play/purchase', b);
  devPlayOwned = () =>
    this.get<{ items: { purchaseToken: string; productId: string; obfuscatedProfileId: string; pending: boolean }[] }>('/dev/play/owned');
  devPlayConsume = (purchaseToken: string, productId: string) => this.post<{ ok: true }>('/dev/play/consume', { purchaseToken, productId });
}

export const api = new Api();
