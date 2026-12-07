import { useCallback, useEffect, useState } from 'react';
import { BookOpen, X } from 'lucide-react';
import {
  AGENTIC_NOTICE_SEEN_KEY,
  AgenticNoticeModal,
  DiagnosticsPacingToast,
} from '@/components/AgenticNoticeModal';
import AdminConsoleModal from '@/components/AdminConsoleModal';
import ByokModal from '@/components/ByokModal';
import ConsentRequestModal from '@/components/ConsentRequestModal';
import LeaderboardModal from '@/components/LeaderboardModal';
import LearnerIdentityModal from '@/components/LearnerIdentityModal';
import { flushTelemetryQueue } from '@/telemetry/telemetryClient';
import FirstVisitGuide from '@/components/FirstVisitGuide';
import InteractiveTour, { STUDIO_TOUR_SEEN_KEY } from '@/components/InteractiveTour';
import LandingPage from '@/components/LandingPage';
import StudioHeader from '@/components/StudioHeader';
import { WorkspaceProvider, useWorkspace } from '@/context/WorkspaceContext';
import type { ArenaMode } from '@/types/arena';
import type { ByokConfig, ModelOption } from '@/types/workbench';
import {
  consumeOpenRouterCallback,
  hasPendingOpenRouterCallback,
  loadByokFromStorage,
  maskApiKey,
  saveByokToStorage,
} from '@/utils/byokHelpers';
import JsonLayoutRenderer from '@/workbench/JsonLayoutRenderer';
import { renderRegisteredPanel } from '@/workbench/PanelRegistry';

interface ModelsApiResponse {
  ok: boolean;
  vaultSealed: boolean;
  models: ModelOption[];
}

const FALLBACK_MODELS: ModelOption[] = [
  {
    id: 'auto',
    label: 'Auto Failover (Trust Free Pool)',
    provider: 'auto',
    providerLabel: 'Groq / OpenRouter',
    description: 'Automatic failover across configured open-weight models',
    available: true,
  },
];

function StudioShell() {
  const {
    layout,
    maximizedPanel,
    updateSplitSizes,
    setActiveTab,
    setMaximizedPanel,
    setArenaMode,
    byok,
    setByok,
    runTests,
    isRunningCode,
    toast,
    pushToast,
    dismissToast,
    byokPromptOpen: byokModalOpen,
    openByokPrompt,
    closeByokPrompt,
    activeChallenge,
    activeGuardrailChallenge,
    loadBuiltInChallenge,
  } = useWorkspace();

  const [showLanding, setShowLanding] = useState<boolean>(
    () => window.location.hash !== '#studio' && !hasPendingOpenRouterCallback()
  );
  const [models, setModels] = useState<ModelOption[]>(FALLBACK_MODELS);
  const [modelsLoading, setModelsLoading] = useState<boolean>(true);
  const [vaultSealed, setVaultSealed] = useState<boolean>(false);
  const [guideOpen, setGuideOpen] = useState<boolean>(false);
  const [tourOpen, setTourOpen] = useState<boolean>(false);
  const [agenticNoticeOpen, setAgenticNoticeOpen] = useState<boolean>(false);
  const [leaderboardOpen, setLeaderboardOpen] = useState<boolean>(false);
  const [adminConsoleOpen, setAdminConsoleOpen] = useState<boolean>(false);
  const [identityModalOpen, setIdentityModalOpen] = useState<boolean>(false);

  // Handle OpenRouter 1-click OAuth callback OR restore saved local BYOK key
  useEffect(() => {
    let active = true;

    void (async () => {
      const oauth = await consumeOpenRouterCallback();
      if (!active) return;

      if (oauth) {
        setShowLanding(false);
        if (oauth.ok && oauth.key) {
          const nextConfig: ByokConfig = {
            enabled: true,
            provider: 'openrouter',
            apiKey: oauth.key,
            model: 'openrouter/free',
            customBaseUrl: '',
          };
          saveByokToStorage(nextConfig, oauth.mode);
          setByok(nextConfig);
          pushToast(
            'pass',
            `OpenRouter BYOK active (${maskApiKey(oauth.key)} • saved to ${oauth.mode === 'device' ? 'device' : 'session'}).`
          );
        } else if (oauth.error) {
          pushToast('fail', `OpenRouter OAuth failed: ${oauth.error}`);
        }
        return;
      }

      const stored = loadByokFromStorage<ByokConfig>();
      if (stored?.config?.enabled && stored.config.apiKey.trim().length >= 8) {
        setByok(stored.config);
      }
    })();

    return () => {
      active = false;
    };
  }, [setByok, pushToast]);

  // Open Admin Console via ?admin=1 URL param or Ctrl+Shift+A (nikash-admin-shortcut-wired)
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('admin') === '1') {
        setShowLanding(false);
        setAdminConsoleOpen(true);
      }
    } catch {
      // Ignore URL parsing errors
    }

    const onAdminHotkey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        setShowLanding(false);
        setAdminConsoleOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onAdminHotkey);
    return () => window.removeEventListener('keydown', onAdminHotkey);
  }, []);

  // Initial telemetry heartbeat sync on Studio entry (registers pseudonymous ID & checks pending consent)
  useEffect(() => {
    if (showLanding) return;
    void flushTelemetryQueue();
  }, [showLanding]);

  // The landing page explains the arenas itself; the 5-step guide opens only from its buttons.

  const isByokActive = byok.enabled && byok.apiKey.trim().length > 0;

  // First-visit spotlight tour upon entering Studio (no key needed to look around)
  useEffect(() => {
    if (showLanding || guideOpen || byokModalOpen) return;
    try {
      if (!window.localStorage.getItem(STUDIO_TOUR_SEEN_KEY)) {
        const timer = window.setTimeout(() => setTourOpen(true), 450);
        return () => window.clearTimeout(timer);
      }
    } catch {
      // Ignore storage errors
    }
  }, [showLanding, guideOpen, byokModalOpen]);

  // Token-usage notice: once per device, after the learner has connected a key and seen the tour
  useEffect(() => {
    if (showLanding || !isByokActive || byokModalOpen || guideOpen || tourOpen) return;
    try {
      const tourSeen = Boolean(window.localStorage.getItem(STUDIO_TOUR_SEEN_KEY));
      const noticeSeen = Boolean(window.localStorage.getItem(AGENTIC_NOTICE_SEEN_KEY));
      if (tourSeen && !noticeSeen) {
        const timer = window.setTimeout(() => setAgenticNoticeOpen(true), 350);
        return () => window.clearTimeout(timer);
      }
    } catch {
      // Ignore storage errors
    }
  }, [showLanding, isByokActive, byokModalOpen, guideOpen, tourOpen]);

  useEffect(() => {
    const onHashChange = () => {
      setShowLanding(window.location.hash !== '#studio');
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const loadModels = useCallback(async () => {
    setModelsLoading(true);
    try {
      const response = await fetch('/api/models', { cache: 'no-store' });
      if (!response.ok) return;
      const data = (await response.json()) as ModelsApiResponse;
      if (data.ok && Array.isArray(data.models) && data.models.length > 0) {
        setModels(data.models);
        setVaultSealed(Boolean(data.vaultSealed));
      }
    } catch {
      // Keep fallback model entry if local Functions are not running
    } finally {
      setModelsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  useEffect(() => {
    if (showLanding) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key !== 'Enter') return;
      if (byokModalOpen || guideOpen || tourOpen || leaderboardOpen || adminConsoleOpen || identityModalOpen) return;

      const target = event.target;
      const isRegularTextarea =
        target instanceof HTMLTextAreaElement && !target.classList.contains('inputarea');
      if (isRegularTextarea) return;

      event.preventDefault();
      event.stopPropagation();
      if (!isRunningCode) {
        void runTests('all');
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [showLanding, byokModalOpen, guideOpen, tourOpen, leaderboardOpen, adminConsoleOpen, identityModalOpen, isRunningCode, runTests]);

  const handleLaunchStudio = (targetMode?: ArenaMode) => {
    if (targetMode) {
      // Keep a mission already in progress for this arena; otherwise start the
      // learner on the arena's built-in challenge so there is a task to work on.
      const hasMissionForArena =
        targetMode === 'arena_3_guardrails'
          ? Boolean(activeGuardrailChallenge)
          : activeChallenge?.arena === targetMode;
      setArenaMode(targetMode);
      if (targetMode !== 'studio' && !hasMissionForArena) {
        void loadBuiltInChallenge(targetMode);
      }
    }
    window.location.hash = 'studio';
    setShowLanding(false);
  };

  const handleReturnHome = () => {
    setTourOpen(false);
    setAgenticNoticeOpen(false);
    window.history.replaceState(null, '', window.location.pathname);
    setShowLanding(true);
  };

  return (
    <>
      {showLanding ? (
        <LandingPage
          onEnterWorkbench={handleLaunchStudio}
          onOpenGuide={() => setGuideOpen(true)}
        />
      ) : (
        <div className="nikash-studio h-screen w-screen overflow-hidden flex flex-col bg-[#FAF6EE] text-slate-900 dark:bg-[#0B1120] dark:text-slate-100 transition-colors duration-200">
          <StudioHeader
            models={models}
            modelsLoading={modelsLoading}
            vaultSealed={vaultSealed}
            onOpenByok={openByokPrompt}
            onReturnHome={handleReturnHome}
            onStartTour={() => setTourOpen(true)}
            onOpenLeaderboard={() => setLeaderboardOpen(true)}
            onOpenIdentity={() => setIdentityModalOpen(true)}
          />

          <main
            data-tour="studio-workspace"
            className="flex-1 min-h-0 p-2 sm:p-2.5 overflow-hidden"
          >
            <JsonLayoutRenderer
              layout={layout}
              maximizedPanel={maximizedPanel}
              onResizeSplit={updateSplitSizes}
              onSelectTab={setActiveTab}
              onToggleMaximize={setMaximizedPanel}
              renderPanel={renderRegisteredPanel}
            />
          </main>

          <ByokModal open={byokModalOpen} onClose={closeByokPrompt} />

          <InteractiveTour open={tourOpen} onClose={() => setTourOpen(false)} />

          <AgenticNoticeModal open={agenticNoticeOpen} onClose={() => setAgenticNoticeOpen(false)} />

          <DiagnosticsPacingToast />

          <LeaderboardModal open={leaderboardOpen} onClose={() => setLeaderboardOpen(false)} />

          <AdminConsoleModal open={adminConsoleOpen} onClose={() => setAdminConsoleOpen(false)} />

          <LearnerIdentityModal open={identityModalOpen} onClose={() => setIdentityModalOpen(false)} />

          <ConsentRequestModal />

          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            title="Open 5-step student guideline"
            className="fixed bottom-4 left-4 z-40 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-mono border border-[#D94E2A]/35 bg-gradient-to-r from-[#D94E2A] to-[#EA580C] text-white shadow-lg hover:brightness-110 transition"
          >
            <BookOpen className="h-3.5 w-3.5" />
            Guide
          </button>

          {toast && (
            <div
              role="status"
              className="fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border border-amber-900/20 dark:border-[#1E293B] bg-[#FAF6EE] dark:bg-[#0F172A] shadow-lg px-3.5 py-2.5 flex items-center gap-2.5 text-xs"
            >
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  toast.tone === 'pass'
                    ? 'bg-[#10B981]'
                    : toast.tone === 'warn'
                    ? 'bg-[#F59E0B]'
                    : 'bg-[#F43F5E]'
                }`}
              />
              <span className="text-slate-700 dark:text-slate-200">{toast.text}</span>
              <button
                type="button"
                onClick={dismissToast}
                aria-label="Dismiss notification"
                className="ml-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      <FirstVisitGuide
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        onLaunchWorkbench={() => handleLaunchStudio('arena_1_bare_metal')}
      />
    </>
  );
}

export default function App() {
  return (
    <WorkspaceProvider>
      <StudioShell />
    </WorkspaceProvider>
  );
}