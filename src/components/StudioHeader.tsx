import { LearnerIdentityButton } from '@/components/LearnerIdentityModal';
import {
  Compass, Trophy,
  KeyRound,
  LayoutGrid,
  Play,
  ShieldCheck,
  ShieldOff,
  Square,
} from 'lucide-react';
import { GroqCooldownBadge } from '@/components/GroqCooldownBadge';
import { useWorkspace } from '@/context/WorkspaceContext';
import type { ModelOption } from '@/types/workbench';
import { LAYOUT_PRESETS } from '@/workbench/defaultLayout';
import { maskApiKey } from '@/utils/byokHelpers';

interface StudioHeaderProps {
  models: ModelOption[];
  modelsLoading: boolean;
  vaultSealed: boolean;
  onOpenByok: () => void;
  onReturnHome: () => void;
  onStartTour: () => void;
  onOpenLeaderboard?: () => void;
  onOpenIdentity?: () => void;
}

export default function StudioHeader({
  models,
  modelsLoading,
  vaultSealed,
  onOpenByok,
  onReturnHome,
  onStartTour,
  onOpenLeaderboard,
  onOpenIdentity,
}: StudioHeaderProps) {
  const {
    layoutPresetId,
    setLayoutPreset,
    byok,
    workerStatus,
    isRunningCode,
    runTests,
    killExecution,
  } = useWorkspace();

  const isByokActive = byok.enabled && byok.apiKey.trim().length > 0;
  const maskedKey = isByokActive ? maskApiKey(byok.apiKey) : '';

  // Preserve prop compatibility with parent caller after removing Trust Pool model dropdown
  void models;
  void modelsLoading;
  void vaultSealed;

  return (
    <header className="h-12 px-3 border-b border-[#1E293B] bg-[#0B1120]/95 backdrop-blur-md flex items-center justify-between gap-2 shrink-0 select-none">
      {/* Left: Nikash Tarka Emblem & Layout Switcher */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onReturnHome}
          title="Return to Nikash Tarka overview"
          className="flex items-center gap-2 group min-w-0 text-left"
        >
          <div className="h-7 w-7 rounded-lg bg-gradient-to-br from-[#D94E2A] via-[#EA580C] to-[#F59E0B] text-white flex items-center justify-center shadow-sm shadow-orange-600/25 shrink-0 font-['Noto_Sans_Bengali',sans-serif] font-bold text-sm group-hover:brightness-110 transition">
            ন
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-bold text-sm tracking-tight text-white truncate group-hover:text-[#FB923C] transition-colors">
              Nikash Tarka
            </span>
            <span className="hidden sm:inline-flex font-['Noto_Sans_Bengali',sans-serif] text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-[#D94E2A]/15 text-[#FB923C] border border-[#D94E2A]/30">
              নিকাশ তর্ক
            </span>
          </div>
        </button>

        <div
          data-tour="studio-layout"
          className="hidden lg:flex items-center gap-1.5 pl-2 border-l border-[#1E293B]"
        >
          <LayoutGrid className="h-3.5 w-3.5 text-[#F59E0B]" />
          <select
            aria-label="Workspace layout preset"
            value={layoutPresetId}
            onChange={(e) => setLayoutPreset(e.target.value)}
            className="rounded-md border border-[#1E293B] bg-[#111827] px-2 py-1 text-[11px] font-mono text-slate-200 focus:border-[#D94E2A]"
          >
            {LAYOUT_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Center: Run Tests / Kill Switch */}
      <div data-tour="studio-run" className="flex items-center gap-1.5">
        {isRunningCode ? (
          <button
            type="button"
            onClick={killExecution}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 transition shadow-sm"
          >
            <Square className="h-3 w-3 fill-current" />
            Kill Switch
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void runTests('all')}
            disabled={workerStatus === 'loading'}
            title="Run all Python tests (Ctrl+Enter)"
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold text-white bg-gradient-to-r from-[#D94E2A] via-[#EA580C] to-[#D97706] hover:brightness-110 transition shadow-sm shadow-orange-600/20 disabled:opacity-50"
          >
            <Play className="h-3 w-3 fill-current" />
            <span>Run Tests</span>
            <span className="hidden md:inline text-[10px] font-mono opacity-85">
              Ctrl+↵
            </span>
          </button>
        )}
      </div>

      {/* Right: Tour Trigger, Groq Cooldown, BYOK & Route Status */}
      <div className="flex items-center gap-1.5">
        {onOpenLeaderboard && (
          <button
            type="button"
            onClick={onOpenLeaderboard}
            title="Open Nikash Tarka Pattern Leaderboard"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-mono border border-amber-500/35 bg-amber-500/10 text-[#F59E0B] hover:bg-amber-500/20 transition-colors"
          >
            <Trophy className="h-3 w-3" />
            <span className="hidden sm:inline">Ranks</span>
          </button>
        )}

        {onOpenIdentity && <LearnerIdentityButton onClick={onOpenIdentity} />}

        <button
          type="button"
          data-tour="studio-tour-btn"
          onClick={onStartTour}
          title="Start interactive spotlight tour"
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-mono border border-[#0D9488]/35 bg-teal-500/10 text-[#14B8A6] hover:bg-teal-500/20 transition-colors"
        >
          <Compass className="h-3 w-3" />
          <span className="hidden sm:inline">Tour</span>
        </button>

        {isByokActive && byok.provider === 'groq' && (
          <GroqCooldownBadge model={byok.model} />
        )}

        <button
          type="button"
          data-tour="studio-byok"
          onClick={onOpenByok}
          title={
            isByokActive
              ? `BYOK active: ${byok.provider} (${maskedKey}) • Model: ${byok.model}`
              : 'Connect your Groq API key to unlock AI features'
          }
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-mono border transition-colors ${
            isByokActive
              ? 'border-emerald-500/40 bg-emerald-500/15 text-[#10B981]'
              : 'border-[#1E293B] bg-[#111827] text-slate-200 hover:border-[#D94E2A] hover:text-[#FB923C]'
          }`}
        >
          <KeyRound className="h-3 w-3 shrink-0" />
          <span className="hidden sm:inline max-w-[165px] truncate">
            {isByokActive ? `BYOK: ${byok.provider} ${maskedKey}` : 'Connect Groq Key'}
          </span>
        </button>

        <span
          data-tour="studio-vault"
          title={
            isByokActive
              ? `All AI calls are routed directly through your personal ${byok.provider} key (${maskedKey})`
              : 'Trust Pool disabled — connect your own Groq API key in BYOK'
          }
          className={`hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-mono border ${
            isByokActive
              ? 'border-emerald-500/40 bg-emerald-500/15 text-[#10B981]'
              : 'border-amber-500/35 bg-amber-500/10 text-[#F59E0B]'
          }`}
        >
          {isByokActive ? (
            <>
              <ShieldCheck className="h-3 w-3" />
              Routed: Your BYOK
            </>
          ) : (
            <>
              <ShieldOff className="h-3 w-3" />
              BYOK Required
            </>
          )}
        </span>
      </div>
    </header>
  );
}