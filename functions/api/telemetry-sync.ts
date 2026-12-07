import { computePatternScore } from '../../src/scoring/patternScore';

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

interface Env {
  DB?: D1Database;
}

interface IncomingTelemetryEvent {
  sessionId: string;
  arena: string;
  eventType: string;
  difficulty?: string;
  passed?: boolean;
  latencyMs?: number;
  mistakeTags?: string[];
  payload?: Record<string, unknown>;
}

interface SyncRequestBody {
  subjectId: string;
  /** The learner's local secret (the hex part of the Recovery Key). Proves ownership of subjectId. */
  subjectSecret?: string;
  publicHandle?: string;
  localeOverride?: { country?: string; region?: string; city?: string };
  events?: IncomingTelemetryEvent[];
  consentResponse?: {
    requestId: number;
    decision: 'granted' | 'denied';
    disclosedProfile?: { name?: string; email?: string; note?: string };
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * subjectId is public (it is the learner's pseudonymous key), so it cannot be the credential.
 * The client derives it as subj_ + sha256('nikash-tarka:' + secret)[:32]; the caller proves
 * ownership by sending that secret, which is never stored or logged here.
 */
async function ownsSubject(subjectId: string, secret: unknown): Promise<boolean> {
  if (typeof secret !== 'string' || !/^[a-f0-9]{32,96}$/i.test(secret)) return false;
  const hash = await sha256Hex(`nikash-tarka:${secret.toLowerCase()}`);
  return subjectId.toLowerCase() === `subj_${hash.slice(0, 32)}`;
}

function difficultyWeight(diff?: string): number {
  const d = (diff || 'medium').toLowerCase();
  if (d === 'easy' || d === 'beginner') return 0.7;
  if (d === 'hard' || d === 'advanced') return 1.45;
  return 1.0;
}

export const onRequestPost = async (context: { request: Request; env: Env }) => {
  const { request, env } = context;
  if (!env.DB) {
    return json({ ok: false, error: 'D1 database binding (DB) not configured.' }, 503);
  }

  let body: SyncRequestBody;
  try {
    body = (await request.json()) as SyncRequestBody;
  } catch {
    return json({ ok: false, error: 'Invalid JSON payload.' }, 400);
  }

  const subjectId = (body.subjectId || '').trim();
  if (!/^subj_[a-f0-9]{16,64}$/i.test(subjectId)) {
    return json({ ok: false, error: 'Invalid pseudonymous subjectId.' }, 400);
  }
  if (!(await ownsSubject(subjectId, body.subjectSecret))) {
    return json({ ok: false, code: 'SUBJECT_PROOF_REQUIRED', error: 'subjectSecret does not match subjectId.' }, 403);
  }

  const cf = (request as Request & { cf?: Record<string, string> }).cf || {};
  const country = (body.localeOverride?.country || cf.country || 'GLOBAL').slice(0, 16).toUpperCase();
  const region = (body.localeOverride?.region || cf.region || 'UNKNOWN').slice(0, 48);
  const city = (body.localeOverride?.city || cf.city || 'UNKNOWN').slice(0, 48);
  const handle = (body.publicHandle || `Learner-${subjectId.slice(-4).toUpperCase()}`).slice(0, 28);

  // 1. Upsert anonymized learner profile (zero PII)
  await env.DB.prepare(
    `INSERT INTO learners (subject_id, public_handle, locale_country, locale_region, locale_city, last_seen_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(subject_id) DO UPDATE SET
       public_handle = excluded.public_handle,
       locale_country = excluded.locale_country,
       locale_region = excluded.locale_region,
       locale_city = excluded.locale_city,
       last_seen_at = datetime('now')`
  )
    .bind(subjectId, handle, country, region, city)
    .run();

  // 2. Process explicit user consent decision if provided
  // Only a pending request can be answered, and only with granted or denied, so an admin revoke stays final.
  const consentDecision = body.consentResponse?.decision;
  if (body.consentResponse && (consentDecision === 'granted' || consentDecision === 'denied')) {
    const { requestId, decision, disclosedProfile } = body.consentResponse;
    const safeProfile =
      decision === 'granted' && disclosedProfile ? JSON.stringify(disclosedProfile).slice(0, 1000) : null;
    await env.DB.prepare(
      `UPDATE consent_requests
       SET status = ?, disclosed_profile_json = ?, responded_at = datetime('now')
       WHERE id = ? AND subject_id = ? AND status = 'pending'`
    )
      .bind(decision, safeProfile, requestId, subjectId)
      .run();
  }

  // 3. Batch-insert telemetry events (capped at 25 per sync to conserve D1 writes)
  const events = Array.isArray(body.events) ? body.events.slice(0, 25) : [];
  if (events.length > 0) {
    const stmts = events.map((ev) =>
      env.DB!.prepare(
        `INSERT INTO telemetry_events
          (subject_id, session_id, arena, event_type, difficulty, passed, latency_ms, mistake_tags_json, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        subjectId,
        String(ev.sessionId || 'sess').slice(0, 48),
        String(ev.arena || 'arena_1_bare_metal').slice(0, 32),
        String(ev.eventType || 'unknown').slice(0, 40),
        String(ev.difficulty || 'medium').slice(0, 16),
        ev.passed ? 1 : 0,
        Math.max(0, Math.round(Number(ev.latencyMs || 0))),
        JSON.stringify(Array.isArray(ev.mistakeTags) ? ev.mistakeTags.slice(0, 12) : []),
        JSON.stringify(ev.payload || {}).slice(0, 2000)
      )
    );
    await env.DB.batch(stmts);
  }

    // 4. Recompute anti-gaming pattern score & update leaderboard
  const rows = await env.DB.prepare(
    `SELECT id, arena, event_type, difficulty, passed, mistake_tags_json, payload_json
     FROM telemetry_events
     WHERE subject_id = ?`
  )
    .bind(subjectId)
    .all<{
      id: number;
      arena: string;
      event_type: string;
      difficulty: string;
      passed: number;
      mistake_tags_json: string;
      payload_json: string;
    }>();

  let totalRuns = 0, passedRuns = 0, totalMistakes = 0;
  const uniqueTags = new Set<string>();
  const bestByChallenge = new Map<
    string,
    { arena: string; points: number; completed: boolean }
  >();

  for (const r of rows.results || []) {
    if (
      r.event_type === 'test_run' ||
      r.event_type === 'challenge_completed' ||
      r.event_type === 'challenge_attempt' ||
      r.event_type === 'guardrail_check'
    ) {
      totalRuns += 1;
      if (r.passed === 1) passedRuns += 1;
    }

    const isSubmission =
      r.event_type === 'challenge_completed' ||
      r.event_type === 'challenge_attempt' ||
      r.event_type === 'guardrail_check';

    if (isSubmission) {
      let dedupeKey = `${r.arena}:row_${r.id}`;
      let rawScore = r.passed === 1 ? 100 : 0;

      try {
        const payload = JSON.parse(r.payload_json || '{}') as {
          challengeKey?: string;
          title?: string;
          totalScore?: number;
        };
        if (payload.challengeKey || payload.title) {
          dedupeKey = `${r.arena}:${String(payload.challengeKey || payload.title).toLowerCase()}`;
        }
        if (typeof payload.totalScore === 'number' && Number.isFinite(payload.totalScore)) {
          rawScore = Math.max(0, Math.min(100, payload.totalScore));
        }
      } catch { /* fallback to defaults */ }

      const isCompleted = r.event_type === 'challenge_completed' && r.passed === 1;
      // Zero score earns 0 points; partial attempts earn up to 75% proportional credit; full pass earns 100%
      const creditFraction = isCompleted
        ? 1.0
        : rawScore > 0
          ? (rawScore / 100) * 0.75
          : 0;

      if (creditFraction > 0) {
        const pts = difficultyWeight(r.difficulty) * creditFraction;
        const prev = bestByChallenge.get(dedupeKey);
        if (!prev) {
          bestByChallenge.set(dedupeKey, {
            arena: r.arena,
            points: pts,
            completed: isCompleted,
          });
        } else {
          bestByChallenge.set(dedupeKey, {
            arena: r.arena,
            points: Math.max(prev.points, pts),
            completed: prev.completed || isCompleted,
          });
        }
      }
    }

    try {
      const tags = JSON.parse(r.mistake_tags_json) as string[];
      if (Array.isArray(tags)) {
        totalMistakes += tags.length;
        tags.forEach((t) => uniqueTags.add(t));
      }
    } catch { /* ignore malformed tag JSON */ }
  }

  let arena1Solved = 0, arena2Solved = 0, arena3Solved = 0;
  let a1Pts = 0, a2Pts = 0, a3Pts = 0;
  for (const entry of bestByChallenge.values()) {
    if (entry.arena.includes('arena_3')) {
      a3Pts += entry.points;
      if (entry.completed) arena3Solved += 1;
    } else if (entry.arena.includes('arena_2')) {
      a2Pts += entry.points;
      if (entry.completed) arena2Solved += 1;
    } else {
      a1Pts += entry.points;
      if (entry.completed) arena1Solved += 1;
    }
  }

  const score = computePatternScore({
    arena1Solved,
    arena2Solved,
    arena3Solved,
    arena1WeightedPoints: a1Pts,
    arena2WeightedPoints: a2Pts,
    arena3WeightedPoints: a3Pts,
    totalTestRuns: totalRuns,
    passedTestRuns: passedRuns,
    totalMistakeTags: totalMistakes,
    uniqueMistakeCategories: uniqueTags.size,
  });

  await env.DB.prepare(
    `INSERT INTO leaderboard_scores
      (subject_id, public_handle, locale_country, locale_region, arena1_solved, arena2_solved, arena3_solved,
       total_runs, telemetry_integrity, breadth_multiplier, pattern_signature, final_score, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(subject_id) DO UPDATE SET
       public_handle = excluded.public_handle,
       locale_country = excluded.locale_country,
       locale_region = excluded.locale_region,
       arena1_solved = excluded.arena1_solved,
       arena2_solved = excluded.arena2_solved,
       arena3_solved = excluded.arena3_solved,
       total_runs = excluded.total_runs,
       telemetry_integrity = excluded.telemetry_integrity,
       breadth_multiplier = excluded.breadth_multiplier,
       pattern_signature = excluded.pattern_signature,
       final_score = excluded.final_score,
       updated_at = datetime('now')`
  )
    .bind(
      subjectId, handle, country, region,
      arena1Solved, arena2Solved, arena3Solved, totalRuns,
      score.telemetryIntegrity, score.breadthMultiplier, score.patternSignature, score.finalScore
    )
    .run();

  // 5. Return any pending Admin Consent Requests for this learner
  const pendingConsent = await env.DB.prepare(
    `SELECT id, reason, requested_at
     FROM consent_requests
     WHERE subject_id = ? AND status = 'pending'
     ORDER BY id DESC LIMIT 1`
  )
    .bind(subjectId)
    .first();

  return json({
    ok: true,
    synced: events.length,
    score,
    pendingConsent: pendingConsent || null,
  });
};