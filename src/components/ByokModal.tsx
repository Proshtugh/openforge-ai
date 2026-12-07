import { ByokProviderGuide } from '@/components/ByokProviderGuide';
import { useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useWorkspace } from '@/context/WorkspaceContext';
import type { ByokConfig, ByokProvider } from '@/types/workbench';
import {
  clearByokStorage,
  detectProviderFromKey,
  loadByokFromStorage,
  maskApiKey,
  saveByokToStorage,
  startOpenRouterPkce,
  type ByokPersistenceMode,
} from '@/utils/byokHelpers';

interface ByokModalProps {
  open: boolean;
  onClose: () => void;
}

interface KeyTestOutcome {
  ok: boolean;
  keySource?: 'learner_byok' | 'trust_pool';
  keyFingerprint?: string;
  provider?: string;
  model?: string;
  latencyMs?: number;
  error?: string;
}

const DEFAULT_MODEL_BY_PROVIDER: Record<ByokProvider, string> = {
  groq: 'openai/gpt-oss-120b',
  openrouter: 'openrouter/free',
  custom: 'gpt-4o-mini',
};

export default function ByokModal({ open, onClose }: ByokModalProps) {
  const { byok, setByok, clearByok } = useWorkspace();

  const [activeTab, setActiveTab] = useState<'configure' | 'tutorial'>('configure');
  const [provider, setProvider] = useState<ByokProvider>(byok.provider);
  const [apiKey, setApiKey] = useState<string>(byok.apiKey);
  const [model, setModel] = useState<string>(byok.model);
  const [customBaseUrl, setCustomBaseUrl] = useState<string>(byok.customBaseUrl);
  const [persistence, setPersistence] = useState<ByokPersistenceMode>('device');
  const [showKey, setShowKey] = useState<boolean>(false);
  const [oauthLoading, setOauthLoading] = useState<boolean>(false);
  const [testingKey, setTestingKey] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<KeyTestOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const stored = loadByokFromStorage<ByokConfig>();
    setProvider(byok.provider);
    setApiKey(byok.apiKey);
    setModel(byok.model || DEFAULT_MODEL_BY_PROVIDER[byok.provider]);
    setCustomBaseUrl(byok.customBaseUrl);
    setPersistence(stored?.mode ?? 'device');
    setShowKey(false);
    setOauthLoading(false);
    setTestingKey(false);
    setTestResult(null);
    setError(null);
  }, [open, byok]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const validateInputs = (): {
    valid: boolean;
    trimmedKey: string;
    trimmedModel: string;
    trimmedUrl: string;
  } => {
    const trimmedKey = apiKey.trim();
    const trimmedModel = model.trim();
    const trimmedUrl = customBaseUrl.trim();

    if (trimmedKey.length < 8) {
      setError('Enter a valid API key (at least 8 characters).');
      return { valid: false, trimmedKey, trimmedModel, trimmedUrl };
    }
    if (!trimmedModel) {
      setError('Enter a model ID to route requests to.');
      return { valid: false, trimmedKey, trimmedModel, trimmedUrl };
    }
    if (provider === 'custom' && !trimmedUrl.startsWith('https://')) {
      setError('Custom OpenAI-compatible base URL must start with https://');
      return { valid: false, trimmedKey, trimmedModel, trimmedUrl };
    }

    return { valid: true, trimmedKey, trimmedModel, trimmedUrl };
  };

  const handleProviderChange = (next: ByokProvider) => {
    setProvider(next);
    setModel(DEFAULT_MODEL_BY_PROVIDER[next]);
    setTestResult(null);
    setError(null);
  };

  const handleKeyInput = (nextVal: string) => {
    setApiKey(nextVal);
    setTestResult(null);
    setError(null);
    const detected = detectProviderFromKey(nextVal);
    if (detected && detected !== provider) {
      setProvider(detected);
      setModel(DEFAULT_MODEL_BY_PROVIDER[detected]);
    }
  };

  const handleOpenRouterConnect = async () => {
    setOauthLoading(true);
    setError(null);
    try {
      await startOpenRouterPkce(persistence);
    } catch (err) {
      setOauthLoading(false);
      setError(err instanceof Error ? err.message : 'Unable to start OpenRouter OAuth flow.');
    }
  };

  const handleTestKey = async () => {
    setError(null);
    setTestResult(null);
    const check = validateInputs();
    if (!check.valid) return;

    setTestingKey(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-OpenForge-BYOK-Key': check.trimmedKey,
        'X-OpenForge-BYOK-Provider': provider,
        'X-OpenForge-BYOK-Model': check.trimmedModel,
      };
      if (provider === 'custom' && check.trimmedUrl) {
        headers['X-OpenForge-BYOK-BaseUrl'] = check.trimmedUrl;
      }

      const response = await fetch('/api/test-ai', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          prompt: 'Verify learner BYOK key connectivity in 1 short sentence.',
        }),
      });

      const data = (await response.json()) as KeyTestOutcome;
      if (!response.ok || !data.ok) {
        setTestResult({
          ok: false,
          keySource: data.keySource ?? 'learner_byok',
          keyFingerprint: data.keyFingerprint ?? maskApiKey(check.trimmedKey),
          error: data.error || `Verification failed (HTTP ${response.status}).`,
        });
        return;
      }

      setTestResult(data);
    } catch (err) {
      setTestResult({
        ok: false,
        keySource: 'learner_byok',
        keyFingerprint: maskApiKey(check.trimmedKey),
        error: err instanceof Error ? err.message : 'Network error while testing key.',
      });
    } finally {
      setTestingKey(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const check = validateInputs();
    if (!check.valid) return;

    const nextConfig: ByokConfig = {
      enabled: true,
      provider,
      apiKey: check.trimmedKey,
      model: check.trimmedModel,
      customBaseUrl: check.trimmedUrl,
    };

    saveByokToStorage(nextConfig, persistence);
    setByok(nextConfig);
    onClose();
  };

  const handleClear = () => {
    clearByokStorage();
    clearByok();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="byok-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl border border-amber-900/20 dark:border-[#1E293B] bg-[#FAF6EE] dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-amber-900/15 dark:border-[#1E293B] bg-white/80 dark:bg-[#0B1120] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#D94E2A] dark:text-[#F59E0B]" />
            <h2 id="byok-modal-title" className="text-sm font-semibold">
              Learner BYOK (Bring Your Own Key)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close BYOK settings"
            className="p-1 rounded-md text-slate-400 hover:text-[#D94E2A]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Switch Tabs */}
        <div className="px-4 pt-3 flex items-center gap-2 border-b border-amber-900/10 dark:border-[#1E293B] bg-white/50 dark:bg-[#0B1120]/50">
          <button
            type="button"
            onClick={() => setActiveTab('configure')}
            className={`pb-2 px-1 text-xs font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 ${
              activeTab === 'configure'
                ? 'border-[#D94E2A] text-[#B83B1D] dark:text-[#FB923C]'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            Connect / Enter Key
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('tutorial')}
            className={`pb-2 px-1 text-xs font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 ${
              activeTab === 'tutorial'
                ? 'border-[#0D9488] text-teal-800 dark:text-[#14B8A6]'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            30-Sec Key Setup Guide (Free)
          </button>
        </div>

        {activeTab === 'tutorial' ? (
          <div className="p-4 space-y-3.5 max-h-[75vh] overflow-y-auto text-xs">
            <div className="rounded-lg border border-teal-500/30 bg-teal-500/10 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-teal-900 dark:text-[#14B8A6] inline-flex items-center gap-1.5">
                  <Zap className="h-3.5 w-3.5" />
                  Option 1: OpenRouter (1-Click Automatic — No Copy/Paste)
                </span>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-teal-500/20 text-teal-800 dark:text-teal-200">
                  Fastest
                </span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                Sign in with Google/GitHub on OpenRouter and approve access once. Nikash Tarka
                automatically receives your personal key via OAuth PKCE and routes to{' '}
                <code className="font-mono">openrouter/free</code> ($0 credit card required).
              </p>
              <button
                type="button"
                disabled={oauthLoading}
                onClick={() => void handleOpenRouterConnect()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-gradient-to-r from-[#0D9488] to-[#14B8A6] hover:brightness-110 transition disabled:opacity-60"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {oauthLoading ? 'Redirecting to OpenRouter...' : 'Connect with OpenRouter Automatically'}
              </button>
            </div>

            <div className="rounded-lg border border-amber-900/15 dark:border-[#1E293B] bg-white/80 dark:bg-[#0B1120] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-white">
                  Option 2: Groq Free Tier (Fastest LPU Inference)
                </span>
                <a
                  href="https://console.groq.com/keys"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-mono text-[#D94E2A] dark:text-[#F59E0B] hover:underline"
                >
                  Open Groq Keys
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <ol className="list-decimal pl-4 space-y-1.5 text-slate-600 dark:text-slate-300 leading-relaxed">
                <li>
                  Click <strong>Open Groq Keys</strong> above and sign in with Google or GitHub
                  (no credit card required for the Free tier).
                </li>
                <li>
                  Click <strong>Create API Key</strong>, give it any name (e.g.,{' '}
                  <code className="font-mono">nikash-tarka</code>), and copy the key starting with{' '}
                  <code className="font-mono">gsk_</code>.
                </li>
                <li>
                  Switch back to <strong>Connect / Enter Key</strong>, paste it, and click{' '}
                  <strong>Test Key</strong> to verify live routing.
                </li>
              </ol>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setActiveTab('configure')}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-gradient-to-r from-[#D94E2A] to-[#EA580C] hover:brightness-110 transition"
              >
                I Have My Key → Enter Now
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-4 space-y-3.5 max-h-[75vh] overflow-y-auto">
            {/* Active Routing Status Banner */}
            <div
              className={`rounded-lg border px-3 py-2 text-[11px] font-mono flex items-center justify-between gap-2 ${
                byok.enabled && byok.apiKey.trim()
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-[#10B981]'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-[#F59E0B]'
              }`}
            >
              <span>
                {byok.enabled && byok.apiKey.trim()
                  ? `Active Route: Your BYOK (${byok.provider} ${maskApiKey(byok.apiKey)})`
                  : 'BYOK Required: Connect your Groq API Key to run AI features'}
              </span>
              <span className="opacity-80">
                {byok.enabled && byok.apiKey.trim() ? 'Pool Bypassed' : '10s Cooldown'}
              </span>
            </div>

            {/* 1-Click Automated Connect Banner */}
            <div className="rounded-lg border border-teal-500/30 bg-teal-500/10 p-3 flex items-center justify-between gap-3">
              <div className="text-xs text-slate-700 dark:text-slate-200 leading-snug">
                <strong className="text-teal-900 dark:text-[#14B8A6]">
                  Skip manual key setup:
                </strong>{' '}
                Auto-provision a free personal key via OpenRouter OAuth.
              </div>
              <button
                type="button"
                disabled={oauthLoading}
                onClick={() => void handleOpenRouterConnect()}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-gradient-to-r from-[#0D9488] to-[#14B8A6] hover:brightness-110 transition disabled:opacity-60"
              >
                <Zap className="h-3 w-3" />
                {oauthLoading ? 'Connecting...' : '1-Click Connect'}
              </button>
            </div>

            <ByokProviderGuide provider={provider} model={model} />

            {/* Provider Selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Provider
                </label>
                {provider === 'groq' && (
                  <a
                    href="https://console.groq.com/keys"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-[#D94E2A] dark:text-[#F59E0B] hover:underline"
                  >
                    Get free Groq key
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['groq', 'openrouter', 'custom'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => handleProviderChange(option)}
                    className={`px-2.5 py-2 rounded-lg text-xs font-medium border capitalize transition-colors ${
                      provider === option
                        ? 'border-[#D94E2A] bg-[#D94E2A]/10 text-[#B83B1D] dark:text-[#FB923C]'
                        : 'border-amber-900/15 dark:border-[#1E293B] bg-white dark:bg-[#0B1120] text-slate-600 dark:text-slate-400 hover:border-slate-400'
                    }`}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>

            {/* API Key Input */}
            <div className="space-y-1.5">
              <label
                htmlFor="byok-api-key"
                className="text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                API Key{' '}
                <span className="text-[10px] font-mono text-slate-400">
                  (auto-detects gsk_ / sk-or-)
                </span>
              </label>
              <div className="relative">
                <input
                  id="byok-api-key"
                  type={showKey ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKey}
                  onChange={(e) => handleKeyInput(e.target.value)}
                  placeholder={
                    provider === 'groq'
                      ? 'gsk_...'
                      : provider === 'openrouter'
                      ? 'sk-or-v1-...'
                      : 'sk-...'
                  }
                  className="w-full rounded-lg border border-amber-900/15 dark:border-[#1E293B] bg-white dark:bg-[#0B1120] pl-3 pr-9 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#D94E2A]/35 focus:border-[#D94E2A]"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            {/* Model ID */}
            <div className="space-y-1.5">
              <label
                htmlFor="byok-model-id"
                className="text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Model ID
              </label>
              <input
                id="byok-model-id"
                type="text"
                value={model}
                onChange={(e) => {
                  setModel(e.target.value);
                  setTestResult(null);
                }}
                placeholder="openai/gpt-oss-20b"
                className="w-full rounded-lg border border-amber-900/15 dark:border-[#1E293B] bg-white dark:bg-[#0B1120] px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#D94E2A]/35 focus:border-[#D94E2A]"
              />
            </div>

            {/* Custom Base URL */}
            {provider === 'custom' && (
              <div className="space-y-1.5">
                <label
                  htmlFor="byok-base-url"
                  className="text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  OpenAI-Compatible Base URL (HTTPS)
                </label>
                <input
                  id="byok-base-url"
                  type="url"
                  value={customBaseUrl}
                  onChange={(e) => {
                    setCustomBaseUrl(e.target.value);
                    setTestResult(null);
                  }}
                  placeholder="https://api.example.com/v1"
                  className="w-full rounded-lg border border-amber-900/15 dark:border-[#1E293B] bg-white dark:bg-[#0B1120] px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#D94E2A]/35 focus:border-[#D94E2A]"
                />
              </div>
            )}

            {/* Persistence Choice */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Key Storage (Stays 100% on Your System — Never Sent to Any Database)
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPersistence('device')}
                  className={`p-2.5 rounded-lg border text-left transition-colors ${
                    persistence === 'device'
                      ? 'border-[#0D9488] bg-teal-500/10 text-teal-900 dark:text-[#14B8A6]'
                      : 'border-amber-900/15 dark:border-[#1E293B] bg-white dark:bg-[#0B1120] text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <HardDrive className="h-3.5 w-3.5" />
                    Remember on Device
                  </div>
                  <p className="text-[10px] opacity-80 mt-0.5">
                    Saved locally until you click Forget Key.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setPersistence('session')}
                  className={`p-2.5 rounded-lg border text-left transition-colors ${
                    persistence === 'session'
                      ? 'border-[#D94E2A] bg-[#D94E2A]/10 text-[#B83B1D] dark:text-[#FB923C]'
                      : 'border-amber-900/15 dark:border-[#1E293B] bg-white dark:bg-[#0B1120] text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Delete on Tab Close
                  </div>
                  <p className="text-[10px] opacity-80 mt-0.5">
                    Auto-wiped when you close this browser tab.
                  </p>
                </button>
              </div>
            </div>

            {/* Strict Key Test Proof Box */}
            {testResult && (
              <div
                className={`rounded-lg border px-3 py-2.5 text-xs space-y-1 ${
                  testResult.ok
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
                    : 'border-rose-500/35 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  {testResult.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-[#10B981] shrink-0" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 text-rose-600 dark:text-[#F43F5E] shrink-0" />
                  )}
                  <span>
                    {testResult.ok
                      ? `Verified via Your BYOK (${testResult.keyFingerprint}) — Zero Trust Pool Fallback`
                      : `BYOK Verification Failed (${testResult.keyFingerprint})`}
                  </span>
                </div>
                {testResult.ok ? (
                  <div className="text-[11px] font-mono opacity-90">
                    {testResult.provider} • Model: {testResult.model} • {testResult.latencyMs}ms
                  </div>
                ) : (
                  <div className="text-[11px] font-mono opacity-90 break-words">
                    {testResult.error}
                  </div>
                )}
              </div>
            )}

            {error && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-[#F43F5E]">
                {error}
              </div>
            )}

            {/* Actions */}
            <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
              {byok.enabled ? (
                <button
                  type="button"
                  onClick={handleClear}
                  className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium text-rose-600 dark:text-[#F43F5E] border border-rose-500/30 hover:bg-rose-500/10 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Forget Key
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500">
                  <Lock className="h-3 w-3" />
                  Local Only
                </span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={testingKey}
                  onClick={() => void handleTestKey()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-mono font-medium border border-teal-500/40 bg-teal-500/10 text-teal-800 dark:text-[#14B8A6] hover:bg-teal-500/20 transition disabled:opacity-60"
                >
                  {testingKey ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Activity className="h-3.5 w-3.5" />
                  )}
                  {testingKey ? 'Testing...' : 'Test Key'}
                </button>

                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-gradient-to-r from-[#D94E2A] to-[#EA580C] hover:brightness-110 transition"
                >
                  Save &amp; Activate
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}