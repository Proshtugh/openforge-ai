interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

interface Env {
  DB?: D1Database;
}

interface LeaderboardRow {
  subject_id: string;
  public_handle: string;
  locale_country: string;
  locale_region: string;
  arena1_solved: number;
  arena2_solved: number;
  arena3_solved: number;
  total_runs: number;
  telemetry_integrity: number;
  breadth_multiplier: number;
  pattern_signature: string;
  final_score: number;
  updated_at: string;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

// subject_id is never returned: other endpoints key a learner's data on it, so the public board
// only says whether a row belongs to the caller (isMe).
function mapRow(row: LeaderboardRow, rank: number, callerSubjectId: string) {
  return {
    rank,
    isMe: callerSubjectId !== '' && row.subject_id.toLowerCase() === callerSubjectId,
    publicHandle: row.public_handle,
    localeCountry: row.locale_country,
    localeRegion: row.locale_region,
    arena1Solved: row.arena1_solved,
    arena2Solved: row.arena2_solved,
    arena3Solved: row.arena3_solved,
    totalRuns: row.total_runs,
    telemetryIntegrity: row.telemetry_integrity,
    breadthMultiplier: row.breadth_multiplier,
    patternSignature: row.pattern_signature,
    finalScore: row.final_score,
    updatedAt: row.updated_at,
  };
}

export const onRequestGet = async (context: { request: Request; env: Env }) => {
  const { request, env } = context;
  if (!env.DB) {
    return json({ ok: false, error: 'D1 database binding (DB) not configured.' }, 503);
  }

  const url = new URL(request.url);
  const scope = (url.searchParams.get('scope') || 'global').toLowerCase();
  const country = (url.searchParams.get('country') || '').trim().toUpperCase().slice(0, 16);
  const region = (url.searchParams.get('region') || '').trim().slice(0, 48);
  const subjectIdParam = (url.searchParams.get('subjectId') || '').trim().toLowerCase();
  const subjectId = /^subj_[a-f0-9]{16,64}$/.test(subjectIdParam) ? subjectIdParam : '';
  const limitRaw = Number(url.searchParams.get('limit') || 50);
  const limit = Number.isFinite(limitRaw) ? Math.max(5, Math.min(100, Math.round(limitRaw))) : 50;

  let whereClause = 'WHERE final_score > 0';
  const bindings: unknown[] = [];

  if (scope === 'country' && country) {
    whereClause += ' AND locale_country = ?';
    bindings.push(country);
  } else if (scope === 'region' && country && region) {
    whereClause += ' AND locale_country = ? AND locale_region = ?';
    bindings.push(country, region);
  }

  const topRows = await env.DB.prepare(
    `SELECT subject_id, public_handle, locale_country, locale_region,
            arena1_solved, arena2_solved, arena3_solved, total_runs,
            telemetry_integrity, breadth_multiplier, pattern_signature,
            final_score, updated_at
     FROM leaderboard_scores
     ${whereClause}
     ORDER BY final_score DESC, updated_at ASC
     LIMIT ?`
  )
    .bind(...bindings, limit)
    .all<LeaderboardRow>();

  const entries = (topRows.results || []).map((row, idx) => mapRow(row, idx + 1, subjectId));

  // Fetch caller's own standing even if outside top N
  let callerStanding: ReturnType<typeof mapRow> | null = null;
  if (subjectId) {
    const existing = entries.find((e) => e.isMe);
    if (existing) {
      callerStanding = existing;
    } else {
      const selfRow = await env.DB.prepare(
        `SELECT subject_id, public_handle, locale_country, locale_region,
                arena1_solved, arena2_solved, arena3_solved, total_runs,
                telemetry_integrity, breadth_multiplier, pattern_signature,
                final_score, updated_at
         FROM leaderboard_scores
         WHERE subject_id = ?`
      )
        .bind(subjectId)
        .first<LeaderboardRow>();

      if (selfRow) {
        const higher = await env.DB.prepare(
          `SELECT COUNT(*) AS cnt
           FROM leaderboard_scores
           ${whereClause} AND final_score > ?`
        )
          .bind(...bindings, selfRow.final_score)
          .first<{ cnt: number }>();

        callerStanding = mapRow(selfRow, (higher?.cnt ?? 0) + 1, subjectId);
      }
    }
  }

  // Distinct locales for UI dropdown filters
  const countriesRes = await env.DB.prepare(
    `SELECT DISTINCT locale_country AS country
     FROM leaderboard_scores
     WHERE final_score > 0
     ORDER BY locale_country ASC`
  ).all<{ country: string }>();

  const regionsRes = country
    ? await env.DB.prepare(
        `SELECT DISTINCT locale_region AS region
         FROM leaderboard_scores
         WHERE final_score > 0 AND locale_country = ?
         ORDER BY locale_region ASC`
      )
        .bind(country)
        .all<{ region: string }>()
    : { results: [] as { region: string }[] };

  return json({
    ok: true,
    scope,
    country: country || null,
    region: region || null,
    entries,
    callerStanding,
    availableCountries: (countriesRes.results || []).map((r) => r.country),
    availableRegions: (regionsRes.results || []).map((r) => r.region),
  });
};