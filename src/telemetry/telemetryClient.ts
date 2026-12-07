import type { PatternScoreResult } from '@/scoring/patternScore';

const SECRET_KEY = 'nikash_subject_secret_v1';
const SUBJECT_ID_KEY = 'nikash_subject_id_v1';
const HANDLE_KEY = 'nikash_public_handle_v1';
const QUEUE_KEY = 'nikash_telemetry_queue_v1';
const RECOVERY_PREFIX = 'ntk_rec_';

export interface ClientTelemetryEvent {
  sessionId: string;
  arena: string;
  eventType: string;
  difficulty?: string;
  passed?: boolean;
  latencyMs?: number;
  mistakeTags?: string[];
  payload?: Record<string, unknown>;
}

export interface PendingConsentRequest {
  id: number;
  reason: string;
  requested_at: string;
}

export interface TelemetrySyncResponse {
  ok: boolean;
  synced?: number;
  score?: PatternScoreResult;
  pendingConsent?: PendingConsentRequest | null;
  error?: string;
}

export interface RestoreRecoveryKeyResult {
  ok: boolean;
  subjectId?: string;
  error?: string;
}

const SESSION_ID = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

let flushTimer: number | null = null;
let cachedSubjectId: string | null = null;
let latestScore: PatternScoreResult | null = null;
let latestPendingConsent: PendingConsentRequest | null = null;

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytes; i += 1) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0') +
    randomHex(8)
  );
}

async function deriveSubjectIdFromSecret(secret: string): Promise<string> {
  const hash = await sha256Hex(`nikash-tarka:${secret}`);
  return `subj_${hash.slice(0, 32)}`;
}

export async function getOrCreateSubjectId(): Promise<string> {
  if (cachedSubjectId) return cachedSubjectId;
  try {
    const existing = window.localStorage.getItem(SUBJECT_ID_KEY);
    if (existing && /^subj_[a-f0-9]{16,64}$/i.test(existing)) {
      cachedSubjectId = existing;
      return existing;
    }
    let secret = window.localStorage.getItem(SECRET_KEY);
    if (!secret) {
      secret = randomHex(24);
      window.localStorage.setItem(SECRET_KEY, secret);
    }
    const subjectId = await deriveSubjectIdFromSecret(secret);
    window.localStorage.setItem(SUBJECT_ID_KEY, subjectId);
    cachedSubjectId = subjectId;
    return subjectId;
  } catch {
    cachedSubjectId = `subj_${randomHex(16)}`;
    return cachedSubjectId;
  }
}

/** Returns the portable zero-PII Recovery Key (ntk_rec_...) for the current browser identity. */
export async function getRecoveryKey(): Promise<string> {
  await getOrCreateSubjectId();
  try {
    let secret = window.localStorage.getItem(SECRET_KEY);
    if (!secret) {
      secret = randomHex(24);
      window.localStorage.setItem(SECRET_KEY, secret);
      const subjectId = await deriveSubjectIdFromSecret(secret);
      window.localStorage.setItem(SUBJECT_ID_KEY, subjectId);
      cachedSubjectId = subjectId;
    }
    return `${RECOVERY_PREFIX}${secret}`;
  } catch {
    return '';
  }
}

/**
 * Restores a learner's exact pseudonymous subject_id from a saved Recovery Key.
 * Does not flush immediately so the caller can first pull any saved handle from D1.
 */
export async function restoreFromRecoveryKey(
  rawKey: string
): Promise<RestoreRecoveryKeyResult> {
  const cleaned = rawKey.trim();
  const match = cleaned.match(/^(?:ntk_rec_)?([a-f0-9]{32,96})$/i);
  if (!match) {
    return {
      ok: false,
      error: 'Invalid Recovery Key format. Paste the full ntk_rec_... key.',
    };
  }

  const secret = match[1].toLowerCase();
  const subjectId = await deriveSubjectIdFromSecret(secret);

  try {
    window.localStorage.setItem(SECRET_KEY, secret);
    window.localStorage.setItem(SUBJECT_ID_KEY, subjectId);
  } catch {
    return {
      ok: false,
      error: 'Browser storage is blocked. Enable localStorage to restore your ID.',
    };
  }

  cachedSubjectId = subjectId;
  latestScore = null;
  latestPendingConsent = null;

  try {
    window.dispatchEvent(
      new CustomEvent('nikash-identity-restored', { detail: { subjectId } })
    );
  } catch {
    /* ignore */
  }

  return { ok: true, subjectId };
}

export function getPublicHandle(subjectId?: string): string {
  try {
    const saved = window.localStorage.getItem(HANDLE_KEY);
    if (saved && saved.trim().length >= 2) return saved.trim().slice(0, 28);
  } catch {
    /* ignore */
  }
  const suffix = (subjectId || cachedSubjectId || '0000').slice(-4).toUpperCase();
  return `Learner-${suffix}`;
}

export function setPublicHandle(handle: string): void {
  const clean = handle.trim().slice(0, 28);
  if (clean.length < 2) return;
  try {
    window.localStorage.setItem(HANDLE_KEY, clean);
  } catch {
    /* ignore */
  }
}

export function getLatestPatternScore(): PatternScoreResult | null {
  return latestScore;
}

export function getLatestPendingConsent(): PendingConsentRequest | null {
  return latestPendingConsent;
}

function readQueue(): ClientTelemetryEvent[] {
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ClientTelemetryEvent[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(events: ClientTelemetryEvent[]): void {
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(events.slice(-100)));
  } catch {
    /* ignore */
  }
}

export function enqueueTelemetryEvent(
  event: Omit<ClientTelemetryEvent, 'sessionId'>
): void {
  const queue = readQueue();
  queue.push({ ...event, sessionId: SESSION_ID });
  writeQueue(queue);

  if (event.eventType === 'challenge_completed' || event.eventType === 'challenge_attempt' || event.eventType === 'guardrail_check' || queue.length >= 5) {
    if (flushTimer !== null) {
      window.clearTimeout(flushTimer);
      flushTimer = null;
    }
    void flushTelemetryQueue();
  } else if (flushTimer === null) {
    flushTimer = window.setTimeout(() => {
      flushTimer = null;
      void flushTelemetryQueue();
    }, 4000);
  }
}

/** The local secret behind subjectId. The server re-derives subjectId from it to prove ownership. */
function readSubjectSecret(): string | undefined {
  try {
    return window.localStorage.getItem(SECRET_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export async function flushTelemetryQueue(consentResponse?: {
  requestId: number;
  decision: 'granted' | 'denied';
  disclosedProfile?: { name?: string; email?: string; note?: string };
}): Promise<TelemetrySyncResponse> {
  const subjectId = await getOrCreateSubjectId();
  const publicHandle = getPublicHandle(subjectId);
  const queue = readQueue();
  const batch = queue.slice(0, 25);

  try {
    const res = await fetch('/api/telemetry-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subjectId,
        subjectSecret: readSubjectSecret(),
        publicHandle,
        events: batch,
        consentResponse,
      }),
    });

    const data = (await res.json()) as TelemetrySyncResponse;
    if (res.ok && data.ok) {
      if (batch.length > 0) {
        writeQueue(queue.slice(batch.length));
      }
      if (data.score) {
        latestScore = data.score;
        window.dispatchEvent(new CustomEvent('nikash-score-update', { detail: data.score }));
      }
      latestPendingConsent = data.pendingConsent ?? null;
      window.dispatchEvent(
        new CustomEvent('nikash-consent-request', { detail: latestPendingConsent })
      );
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Telemetry sync failed',
    };
  }
}

export async function respondToConsentRequest(
  requestId: number,
  decision: 'granted' | 'denied',
  disclosedProfile?: { name?: string; email?: string; note?: string }
): Promise<TelemetrySyncResponse> {
  return flushTelemetryQueue({ requestId, decision, disclosedProfile });
}