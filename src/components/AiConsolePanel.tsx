import { tracedFetch } from '@/diagnostics/networkTap';
import { useState, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  FileCode2,
  KeyRound,
  Play,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useWorkspace } from '@/context/WorkspaceContext';

interface AiSuccessResponse {
  ok: true;
  provider: string;
  model: string;
  keySource: 'trust_pool' | 'learner_byok';
  latencyMs: number;
  repaired: boolean;
  failoverTrace: Array<{ provider: string; model: string; reason: string }>;
  data: {
    summary: string;
    findings: string[];
    nextAction: string;
  };
}

interface AiErrorResponse {
  ok: false;
  code?: string;
  keySource?: 'trust_pool' | 'learner_byok';
  error: string;
  failoverTrace?: Array<{ provider: string; model: string; reason: string }>;
}

type AiResponse = AiSuccessResponse | AiErrorResponse;

const QUICK_PROMPTS: Array<{ label: string; text: string }> = [
  {
    label: 'Explain Active File',
    text: 'Explain what the active Python file does and identify any edge cases it handles or misses.',
  },
  {
    label: 'Spot Edge Cases',
    text: 'Inspect this code for subtle bugs, type issues, or unhandled boundary inputs without rewriting the whole file.',
  },
  {
    label: 'Suggest Tests',
    text: 'Suggest 3 high-value pytest test cases (including one tricky hidden edge case) for the active file.',
  },
];

export default function AiConsolePanel() {
  const { activeFile, selectedModel, byok, recordTelemetry, pushToast, requireAiKey } = useWorkspace();

  const [prompt, setPrompt] = useState<string>(QUICK_PROMPTS[0].text);
  const [attachActiveFile, setAttachActiveFile] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [result, setResult] = useState<AiResponse | null>(null);
  const [showRawJson, setShowRawJson] = useState<boolean>(false);

  const runAiChat = async () => {
    if (loading || !prompt.trim()) return;
    if (!requireAiKey()) return;
    setLoading(true);
    setResult(null);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (byok.enabled && byok.apiKey.trim()) {
      headers['X-OpenForge-BYOK-Key'] = byok.apiKey.trim();
      headers['X-OpenForge-BYOK-Provider'] = byok.provider;
      headers['X-OpenForge-BYOK-Model'] = byok.model.trim();
      if (byok.provider === 'custom' && byok.customBaseUrl.trim()) {
        headers['X-OpenForge-BYOK-BaseUrl'] = byok.customBaseUrl.trim();
      }
    }

    try {
      const response = await tracedFetch('/api/ai-chat', {
        surface: 'digibot',
        method: 'POST',
        headers,
        body: JSON.stringify({
          prompt: prompt.trim(),
          modelId: selectedModel,
          activeFilePath: attachActiveFile && activeFile ? activeFile.path : undefined,
          activeFileContent: attachActiveFile && activeFile ? activeFile.content : undefined,
        }),
      });

      const payload = (await response.json()) as AiResponse;
      setResult(payload);

      if (payload.ok) {
        recordTelemetry({
          arena: 'studio',
          eventType: 'ai_relay_call',
          filePath: attachActiveFile && activeFile ? activeFile.path : undefined,
          mistakeTags: [],
          payload: {
            provider: payload.provider,
            model: payload.model,
            keySource: payload.keySource,
            latencyMs: payload.latencyMs,
            repaired: payload.repaired,
            ok: true,
          },
        });
        pushToast(
          'pass',
          `${payload.provider} responded in ${payload.latencyMs} ms (${
            payload.keySource === 'learner_byok' ? 'BYOK' : 'Trust Pool'
          }).`
        );
      } else {
        recordTelemetry({
          arena: 'studio',
          eventType: 'ai_relay_call',
          filePath: attachActiveFile && activeFile ? activeFile.path : undefined,
          mistakeTags: ['schema_violation'],
          payload: {
            provider: byok.enabled ? byok.provider : selectedModel,
            model: byok.enabled ? byok.model : selectedModel,
            keySource: byok.enabled ? 'learner_byok' : 'trust_pool',
            latencyMs: 0,
            repaired: false,
            ok: false,
          },
        });
        pushToast('fail', 'AI relay request failed.');
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Network error contacting /api/ai-chat.';
      setResult({ ok: false, error: message });
      pushToast('fail', 'Could not reach /api/ai-chat.');
    } finally {
      setLoading(false);
    }
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void runAiChat();
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Routing Mode Strip */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-[#1E293B] bg-slate-50/70 dark:bg-[#0B1120]/70 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {byok.enabled ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-[#F59E0B] border border-amber-500/20">
              <KeyRound className="h-3 w-3" />
              BYOK ({byok.provider})
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-[#10B981] border border-emerald-500/20">
              <Sparkles className="h-3 w-3" />
              Trust Free Pool
            </span>
          )}
          <span className="text-slate-500 dark:text-slate-400 truncate">
            {byok.enabled ? byok.model : selectedModel}
          </span>
        </div>

        {activeFile && (
          <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-600 dark:text-slate-300 select-none">
            <input
              type="checkbox"
              checked={attachActiveFile}
              onChange={(e) => setAttachActiveFile(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600 text-[#0EA5E9] focus:ring-[#0EA5E9]"
            />
            <FileCode2 className="h-3 w-3 text-[#14B8A6]" />
            <span className="truncate max-w-[130px]">{activeFile.path}</span>
          </label>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-4">
        {/* Quick Prompt Chips */}
        <div className="flex flex-wrap gap-1.5">
          {QUICK_PROMPTS.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => setPrompt(item.text)}
              className="px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-[#1E293B] bg-slate-50 dark:bg-[#0B1120] text-slate-600 dark:text-slate-300 hover:border-[#0EA5E9] hover:text-[#0EA5E9] transition-colors"
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Prompt Input */}
        <div className="space-y-2">
          <textarea
            rows={3}
            maxLength={1200}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={handleTextareaKeyDown}
            placeholder="Ask the open-weight relay about your active code..."
            className="w-full rounded-lg border border-slate-200 dark:border-[#1E293B] bg-slate-50 dark:bg-[#0B1120] px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]/40 focus:border-[#0EA5E9]"
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400 font-mono">
              Ctrl + Enter inside box
            </span>
            <button
              type="button"
              onClick={() => void runAiChat()}
              disabled={loading || !prompt.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium text-white bg-gradient-to-r from-[#0EA5E9] to-[#14B8A6] hover:brightness-110 transition disabled:opacity-50"
            >
              {loading ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  Running...
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Run AI Relay
                </>
              )}
            </button>
          </div>
        </div>

        {/* Response Display */}
        {loading ? (
          <div className="space-y-2.5 animate-pulse pt-2 border-t border-slate-200 dark:border-[#1E293B]">
            <div className="h-5 w-44 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="h-16 rounded-lg bg-slate-100 dark:bg-[#0B1120]" />
            <div className="h-20 rounded-lg bg-slate-100 dark:bg-[#0B1120]" />
          </div>
        ) : result ? (
          result.ok ? (
            <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-[#1E293B]">
              {/* Status Badges */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-[#10B981] border border-emerald-500/20">
                  <CheckCircle2 className="h-3 w-3" />
                  {result.provider}
                </span>
                <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-[#0B1120] border border-slate-200 dark:border-[#1E293B] text-slate-600 dark:text-slate-300 truncate max-w-[180px]">
                  {result.model}
                </span>
                <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-[#0B1120] border border-slate-200 dark:border-[#1E293B] text-slate-500 dark:text-slate-400">
                  {result.latencyMs} ms
                </span>
                <span
                  className={`px-2 py-0.5 rounded border ${
                    result.keySource === 'learner_byok'
                      ? 'bg-amber-500/10 text-amber-700 dark:text-[#F59E0B] border-amber-500/20'
                      : 'bg-sky-500/10 text-sky-700 dark:text-[#0EA5E9] border-sky-500/20'
                  }`}
                >
                  {result.keySource === 'learner_byok' ? 'BYOK' : 'Trust Pool'}
                </span>
                {result.repaired && (
                  <span className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-[#F59E0B] border border-amber-500/20">
                    Auto-Repaired
                  </span>
                )}
              </div>

              {/* Summary */}
              <div className="rounded-lg border border-slate-200 dark:border-[#1E293B] bg-slate-50 dark:bg-[#0B1120] p-3 space-y-1">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Summary
                </div>
                <p className="text-xs leading-relaxed text-slate-800 dark:text-slate-100">
                  {result.data.summary}
                </p>
              </div>

              {/* Findings */}
              <div className="rounded-lg border border-slate-200 dark:border-[#1E293B] bg-slate-50 dark:bg-[#0B1120] p-3 space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Key Findings
                </div>
                <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-200 list-disc pl-4">
                  {result.data.findings.map((finding, index) => (
                    <li key={index} className="leading-relaxed">
                      {finding}
                    </li>
                  ))}
                </ul>
              </div>

              {/* Next Action */}
              <div className="rounded-lg border border-sky-500/20 bg-sky-500/5 p-3 space-y-1">
                <div className="text-[10px] font-mono uppercase tracking-wider text-sky-700 dark:text-[#0EA5E9]">
                  Next Step
                </div>
                <p className="text-xs leading-relaxed text-slate-800 dark:text-slate-100">
                  {result.data.nextAction}
                </p>
              </div>

              {/* Raw JSON Inspector */}
              <div className="rounded-lg border border-slate-200 dark:border-[#1E293B] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowRawJson((prev) => !prev)}
                  className="w-full px-3 py-1.5 bg-slate-50 dark:bg-[#0B1120] flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Code2 className="h-3.5 w-3.5" />
                    Inspect Raw Relay JSON
                  </span>
                  {showRawJson ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
                {showRawJson && (
                  <pre className="p-3 text-[11px] font-mono overflow-x-auto bg-slate-900 text-slate-100 border-t border-[#1E293B]">
                    {JSON.stringify(result, null, 2)}
                  </pre>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3.5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-[#F43F5E]">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Relay Request Failed
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-300">{result.error}</p>
              {result.failoverTrace && result.failoverTrace.length > 0 && (
                <div className="space-y-1 pt-1">
                  {result.failoverTrace.map((item, idx) => (
                    <div
                      key={`${item.provider}-${idx}`}
                      className="text-[11px] font-mono rounded bg-black/10 dark:bg-black/30 px-2 py-1 text-slate-700 dark:text-slate-300"
                    >
                      {item.provider} ({item.model}): {item.reason}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        ) : (
          <div className="rounded-lg border border-dashed border-slate-300 dark:border-[#1E293B] bg-slate-50/50 dark:bg-[#0B1120]/50 p-5 text-center space-y-1.5">
            <Sparkles className="h-5 w-5 mx-auto text-[#14B8A6]" />
            <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
              Open-Weight Studio Relay Ready
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Switch models in the top bar or configure optional BYOK. Every response validates JSON
              automatically and logs to Telemetry.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}