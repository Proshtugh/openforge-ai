interface ProviderConfig {
  id: 'groq' | 'cerebras' | 'openrouter' | 'custom';
  label: string;
  url: string;
  model: string;
  apiKey?: string;
  extraHeaders?: Record<string, string>;
  extraBody?: Record<string, unknown>;
}

interface DiagnosticPayload {
  message: string;
  readinessCheck: string;
  tip: string;
}

interface FailoverTrace {
  provider: string;
  model: string;
  reason: string;
}

interface ChatCompletionResponse {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
}

const SYSTEM_PROMPT = [
  'You are the Nikash Tarka Layer-1 Diagnostics Engine.',
  'Respond ONLY with a valid JSON object matching this exact schema:',
  '{"message":"short 1-2 sentence answer to the user prompt","readinessCheck":"1 short sentence confirming the open-weight relay is healthy","tip":"1 concise coding habit tip"}',
  'Do not wrap the JSON in markdown code fences. Do not add extra keys.',
].join(' ');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function maskFingerprint(key: string): string {
  const trimmed = key.trim();
  return trimmed.length <= 6 ? '••••' : `••••${trimmed.slice(-4)}`;
}

function normalizeCustomCompletionsUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  return clean.endsWith('/chat/completions') ? clean : `${clean}/chat/completions`;
}

function cleanModelOutput(raw: string): string {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenced = withoutThink.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : withoutThink;
}

function validateDiagnosticPayload(rawText: string): {
  valid: boolean;
  data?: DiagnosticPayload;
  error?: string;
} {
  try {
    const cleaned = cleanModelOutput(rawText);
    const parsed: unknown = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { valid: false, error: 'Output is not a JSON object.' };
    }

    const record = parsed as Record<string, unknown>;
    const message = typeof record.message === 'string' ? record.message.trim() : '';
    const readinessCheck =
      typeof record.readinessCheck === 'string' ? record.readinessCheck.trim() : '';
    const tip = typeof record.tip === 'string' ? record.tip.trim() : '';

    if (!message || !readinessCheck || !tip) {
      return {
        valid: false,
        error: 'Missing required non-empty string fields: message, readinessCheck, tip.',
      };
    }

    return {
      valid: true,
      data: { message, readinessCheck, tip },
    };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Invalid JSON syntax.',
    };
  }
}

async function extractErrorDetail(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return '';
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string }; message?: string };
      const msg = parsed.error?.message || parsed.message || text;
      return msg.replace(/\s+/g, ' ').trim().slice(0, 160);
    } catch {
      return text.replace(/\s+/g, ' ').trim().slice(0, 160);
    }
  } catch {
    return '';
  }
}

async function callOpenAICompatible(
  provider: ProviderConfig,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
): Promise<{ content: string; resolvedModel: string }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 45000);

  try {
    const response = await fetch(provider.url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${provider.apiKey}`,
        ...(provider.extraHeaders || {}),
      },
      body: JSON.stringify({
        model: provider.model,
        temperature: 0.2,
        messages,
        ...(provider.extraBody || {}),
      }),
    });

    if (!response.ok) {
      const detail = await extractErrorDetail(response);
      throw new Error(
        `HTTP ${response.status} from ${provider.label}${detail ? `: ${detail}` : ''}`
      );
    }

    const payload = (await response.json()) as ChatCompletionResponse;
    const content = payload.choices?.[0]?.message?.content;
    if (!content || typeof content !== 'string') {
      throw new Error('Empty completion content returned by model.');
    }

    return {
      content,
      resolvedModel: payload.model || provider.model,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

function resolveStrictByokProvider(request: Request): {
  present: boolean;
  provider?: ProviderConfig;
  fingerprint?: string;
  error?: string;
} {
  const rawKey = (request.headers.get('X-OpenForge-BYOK-Key') ?? '').trim();
  if (!rawKey) return { present: false };

  const rawProvider = (request.headers.get('X-OpenForge-BYOK-Provider') ?? 'groq')
    .trim()
    .toLowerCase();
  const rawModel = (request.headers.get('X-OpenForge-BYOK-Model') ?? '').trim();
  const rawBaseUrl = (request.headers.get('X-OpenForge-BYOK-BaseUrl') ?? '').trim();
  const fingerprint = maskFingerprint(rawKey);

  if (rawProvider === 'openrouter') {
    return {
      present: true,
      fingerprint,
      provider: {
        id: 'openrouter',
        label: 'OpenRouter (Your BYOK)',
        url: 'https://openrouter.ai/api/v1/chat/completions',
        model: rawModel || 'openrouter/free',
        apiKey: rawKey,
        extraHeaders: {
          'HTTP-Referer': request.headers.get('Origin') || 'https://nikashtarka.com',
          'X-Title': 'Nikash Tarka BYOK Verification',
        },
        extraBody: { max_tokens: 8192 },
      },
    };
  }

  if (rawProvider === 'groq') {
    return {
      present: true,
      fingerprint,
      provider: {
        id: 'groq',
        label: 'Groq (Your BYOK)',
        url: 'https://api.groq.com/openai/v1/chat/completions',
        model: rawModel || 'openai/gpt-oss-20b',
        apiKey: rawKey,
        extraBody: { max_completion_tokens: 512 },
      },
    };
  }

  if (rawProvider === 'custom') {
    if (!rawBaseUrl.startsWith('https://')) {
      return {
        present: true,
        fingerprint,
        error: 'Custom BYOK Base URL must start with https://',
      };
    }
    return {
      present: true,
      fingerprint,
      provider: {
        id: 'custom',
        label: 'Custom Endpoint (Your BYOK)',
        url: normalizeCustomCompletionsUrl(rawBaseUrl),
        model: rawModel || 'gpt-4o-mini',
        apiKey: rawKey,
        extraBody: { max_tokens: 512 },
      },
    };
  }

  return {
    present: true,
    fingerprint,
    error: `Unsupported BYOK provider "${rawProvider}".`,
  };
}

// No server secrets are read here: this route only relays the learner's own (BYOK) key.
export const onRequestPost: PagesFunction = async ({ request }) => {
  let userPrompt =
    'Confirm Nikash Tarka relay connectivity and share one clean Python debugging tip.';

  try {
    const body = (await request.json()) as { prompt?: unknown };
    if (typeof body.prompt === 'string' && body.prompt.trim().length > 0) {
      userPrompt = body.prompt.trim().slice(0, 500);
    }
  } catch {
    // Allow empty POST body with default diagnostic prompt.
  }

  // This route only verifies a learner's own key. It never spends the server's provider keys,
  // so a request without a BYOK key is rejected instead of falling back to the Trust Pool.
  const byokCheck = resolveStrictByokProvider(request);
  const keySource = 'learner_byok' as const;

  if (!byokCheck.present) {
    return jsonResponse(
      {
        ok: false,
        keySource,
        code: 'BYOK_REQUIRED',
        error:
          'Trust Pool is disabled. Open BYOK Settings and connect your own API key (Groq free tier recommended).',
      },
      401
    );
  }

  if (byokCheck.error || !byokCheck.provider) {
    return jsonResponse(
      {
        ok: false,
        keySource: 'learner_byok',
        keyFingerprint: byokCheck.fingerprint,
        code: 'INVALID_BYOK_CONFIG',
        error: byokCheck.error,
      },
      400
    );
  }

  const byokProvider = byokCheck.provider;
  const providerPool: ProviderConfig[] =
    byokProvider.id === 'openrouter' && byokProvider.model === 'openrouter/free'
      ? [
          byokProvider,
          { ...byokProvider, label: 'OpenRouter (Your BYOK • Retry 1)' },
          { ...byokProvider, label: 'OpenRouter (Your BYOK • Retry 2)' },
        ]
      : [byokProvider];

  const failoverTrace: FailoverTrace[] = [];

  for (const provider of providerPool) {
    const startedAt = Date.now();
    try {
      const initial = await callOpenAICompatible(provider, [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ]);

      const firstCheck = validateDiagnosticPayload(initial.content);
      if (firstCheck.valid && firstCheck.data) {
        return jsonResponse({
          ok: true,
          keySource,
          keyFingerprint: byokCheck.fingerprint,
          provider: provider.label,
          model: initial.resolvedModel,
          latencyMs: Date.now() - startedAt,
          repaired: false,
          failoverTrace,
          data: firstCheck.data,
        });
      }

      // Mandatory 1 automatic self-repair retry for malformed LLM JSON
      const repair = await callOpenAICompatible(provider, [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
        { role: 'assistant', content: initial.content },
        {
          role: 'user',
          content: `Your previous reply failed JSON validation (${firstCheck.error}). Return ONLY a valid raw JSON object with non-empty string keys "message", "readinessCheck", and "tip".`,
        },
      ]);

      const secondCheck = validateDiagnosticPayload(repair.content);
      if (secondCheck.valid && secondCheck.data) {
        return jsonResponse({
          ok: true,
          keySource,
          keyFingerprint: byokCheck.fingerprint,
          provider: provider.label,
          model: repair.resolvedModel,
          latencyMs: Date.now() - startedAt,
          repaired: true,
          failoverTrace,
          data: secondCheck.data,
        });
      }

      failoverTrace.push({
        provider: provider.label,
        model: repair.resolvedModel,
        reason: `Schema validation failed after self-repair: ${secondCheck.error}`,
      });
    } catch (err) {
      failoverTrace.push({
        provider: provider.label,
        model: provider.model,
        reason: err instanceof Error ? err.message : 'Upstream provider request failed.',
      });
    }
  }

  return jsonResponse(
    {
      ok: false,
      keySource,
      keyFingerprint: byokCheck.fingerprint,
      code: 'BYOK_VERIFICATION_FAILED',
      error: failoverTrace[0]?.reason || 'Your BYOK key failed verification (no Trust Pool fallback used).',
      failoverTrace,
    },
    502
  );
};