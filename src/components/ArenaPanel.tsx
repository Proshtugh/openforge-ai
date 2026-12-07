import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Cpu,
  FileCode2,
  Lightbulb,
  Lock,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Swords,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useWorkspace } from '@/context/WorkspaceContext';
import type { ArenaDifficulty } from '@/types/arena';
import type { CurriculumArena } from '@/types/curriculum';

const ARENA_PLACEHOLDERS: Record<CurriculumArena, string> = {
  arena_1_bare_metal:
    'e.g., "I struggle with recursion, backtracking, and DP state transitions in Python"',
  arena_2_hallucination_lab:
    'e.g., "Silent edge-case bugs in financial ledgers, caching, and date/time rules"',
  arena_3_guardrails:
    'e.g., "Building PII redaction, prompt-injection firewalls, and strict JSON validators"',
};

const ARENA_STARTER_EXAMPLES: Record<CurriculumArena, string[]> = {
  arena_1_bare_metal: [
    'Recursion, backtracking & memoized DP',
    'Sliding window, heaps & graph traversal',
    'Pure-Python tokenizers & stream parsers',
  ],
  arena_2_hallucination_lab: [
    'Off-by-one & rounding bugs in pricing engines',
    'Mutable state leaks & stale cache bugs',
    'Rate-limiter & state-machine boundary bugs',
  ],
  arena_3_guardrails: [
    'PII & secret redaction for LLM outputs',
    'Tool-call firewalls & prompt-injection filters',
    'Strict JSON schema & citation verifiers',
  ],
};

function gradeBadgeClasses(grade: 'S' | 'A' | 'B' | 'C' | 'F'): string {
  switch (grade) {
    case 'S':
    case 'A':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-[#10B981] border-emerald-500/30';
    case 'B':
      return 'bg-[#D94E2A]/15 text-[#B83B1D] dark:text-[#FB923C] border-[#D94E2A]/30';
    case 'C':
      return 'bg-amber-500/15 text-amber-700 dark:text-[#F59E0B] border-amber-500/30';
    default:
      return 'bg-rose-500/15 text-rose-700 dark:text-[#F43F5E] border-rose-500/30';
  }
}

function difficultyBadgeClasses(diff: ArenaDifficulty): string {
  switch (diff) {
    case 'foundations':
      return 'bg-emerald-500/10 text-emerald-700 dark:text-[#10B981] border-emerald-500/20';
    case 'hard':
      return 'bg-rose-500/10 text-rose-700 dark:text-[#F43F5E] border-rose-500/20';
    default:
      return 'bg-sky-500/10 text-sky-700 dark:text-[#0EA5E9] border-sky-500/20';
  }
}

export default function ArenaPanel() {
  const {
    arenaMode,
    setArenaMode,
    activeChallenge,
    preflightReport,
    arenaScore,
    activeGuardrailChallenge,
    guardrailPreflight,
    guardrailAuditScore,
    arenaAttempts,
    isGeneratingArena,
    generationStage,
    generationNotice,
    loadBuiltInChallenge,
    submitArenaSolution,
    submitGuardrailAudit,
    curricula,
    activeCurriculumNodeId,
    isBuildingCurriculum,
    curriculumGuardrailFeedback,
    clearCurriculumGuardrailFeedback,
    buildArenaCurriculum,
    extendArenaCurriculum,
    clearArenaCurriculum,
    launchCurriculumNode,
    adaptiveRulesByArena,
    lastMonitorHealing,
    deleteAdaptiveRule,
    resetAdaptiveRules,
    tokenBudget,
    byok,
    returnToSandbox,
    isRunningCode,
    selectFile,
    isSigningReceipt,
    signCurrentMissionReceipt,
    focusPanel,
  } = useWorkspace();

  const targetArena: CurriculumArena =
    arenaMode === 'arena_3_guardrails'
      ? 'arena_3_guardrails'
      : arenaMode === 'arena_2_hallucination_lab'
      ? 'arena_2_hallucination_lab'
      : 'arena_1_bare_metal';

  const activeCurriculum = curricula[targetArena] ?? null;

  const [problemAreaInput, setProblemAreaInput] = useState<string>('');
  const [syllabusOpen, setSyllabusOpen] = useState<boolean>(true);
  const [monitorDrawerOpen, setMonitorDrawerOpen] = useState<boolean>(false);
  const [hintsOpen, setHintsOpen] = useState<boolean>(false);
  const [revealedHints, setRevealedHints] = useState<number>(1);

  const activeAdaptiveRules = adaptiveRulesByArena[targetArena] ?? [];
  const activeMonitorNotice =
    lastMonitorHealing && lastMonitorHealing.arena === targetArena
      ? lastMonitorHealing
      : null;

  const activeMissionId =
    targetArena === 'arena_3_guardrails'
      ? activeGuardrailChallenge?.id
      : activeChallenge?.id;

  useEffect(() => {
    setProblemAreaInput(activeCurriculum?.problemArea ?? '');
  }, [targetArena, activeCurriculum?.id]);

  useEffect(() => {
    setHintsOpen(false);
    setRevealedHints(1);
  }, [activeMissionId]);

  const masteredCount = useMemo(
    () => activeCurriculum?.nodes.filter((n) => n.status === 'mastered').length ?? 0,
    [activeCurriculum]
  );

  const totalNodes = activeCurriculum?.nodes.length ?? 0;
  const masteryPct = totalNodes > 0 ? Math.round((masteredCount / totalNodes) * 100) : 0;

  const activeNode = useMemo(
    () => activeCurriculum?.nodes.find((n) => n.id === activeCurriculumNodeId) ?? null,
    [activeCurriculum, activeCurriculumNodeId]
  );

  const handleBuildCurriculum = (overrideText?: string) => {
    const query = (overrideText ?? problemAreaInput).trim();
    if (!query) return;
    if (overrideText) {
      setProblemAreaInput(overrideText);
    }
    setSyllabusOpen(true);
    void buildArenaCurriculum(targetArena, query);
  };

  const handleFallback = () => {
    void loadBuiltInChallenge(targetArena);
  };

  const handleSealReceipt = async () => {
    const receipt = await signCurrentMissionReceipt();
    if (receipt) {
      focusPanel('integrity-ledger');
    }
  };

  const hasAnyMission = Boolean(activeChallenge || activeGuardrailChallenge);
  const busy = isGeneratingArena || isBuildingCurriculum || isRunningCode;
  const isByokActive = byok.enabled && byok.apiKey.trim().length > 0;
  const aiBlocked = busy || tokenBudget.isThrottled;
  const minutePct = Math.min(
    100,
    Math.round((tokenBudget.tokensLastMinute / tokenBudget.maxTokensPerMinute) * 100)
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Arena Mode Selector Bar */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-[#1E293B] bg-slate-50/70 dark:bg-[#0B1120]/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#111827] p-0.5 text-[11px] flex-wrap">
          <button
            type="button"
            disabled={isGeneratingArena || isBuildingCurriculum}
            onClick={() => setArenaMode('arena_1_bare_metal')}
            className={`px-2 py-1 rounded font-medium inline-flex items-center gap-1 transition-colors ${
              targetArena === 'arena_1_bare_metal'
                ? 'bg-[#D94E2A]/15 text-[#B83B1D] dark:text-[#FB923C]'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Swords className="h-3 w-3" />
            Arena 1
          </button>
          <button
            type="button"
            disabled={isGeneratingArena || isBuildingCurriculum}
            onClick={() => setArenaMode('arena_2_hallucination_lab')}
            className={`px-2 py-1 rounded font-medium inline-flex items-center gap-1 transition-colors ${
              targetArena === 'arena_2_hallucination_lab'
                ? 'bg-amber-500/15 text-amber-700 dark:text-[#F59E0B]'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Bug className="h-3 w-3" />
            Arena 2
          </button>
          <button
            type="button"
            disabled={isGeneratingArena || isBuildingCurriculum}
            onClick={() => setArenaMode('arena_3_guardrails')}
            className={`px-2 py-1 rounded font-medium inline-flex items-center gap-1 transition-colors ${
              targetArena === 'arena_3_guardrails'
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-[#10B981]'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Shield className="h-3 w-3" />
            Arena 3
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleFallback}
            disabled={busy}
            title="Load a pre-verified offline challenge immediately (0 API calls)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-mono border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-300 hover:border-[#0EA5E9] hover:text-[#0EA5E9] disabled:opacity-40"
          >
            <Zap className="h-3 w-3 text-[#14B8A6]" />
            Offline
          </button>

          {hasAnyMission && (
            <button
              type="button"
              onClick={returnToSandbox}
              disabled={busy}
              title="Exit arena and restore starter sandbox"
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-mono border border-slate-200 dark:border-[#1E293B] text-slate-600 dark:text-slate-300 hover:border-[#0EA5E9] hover:text-[#0EA5E9] disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3" />
              Sandbox
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Mission Control Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3.5">
        {/* Trust Pool Token Budget & Cooldown Governor */}
        <div className="rounded-lg border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#0B1120] px-3 py-2 space-y-1.5 text-[11px] font-mono">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <Clock className="h-3.5 w-3.5 text-[#0EA5E9]" />
              {isByokActive ? 'BYOK Key Active' : 'Trust Pool Governor'}
            </span>
            {isByokActive ? (
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-[#10B981] border border-emerald-500/20 text-[10px]">
                No Pool Limit
              </span>
            ) : tokenBudget.cooldownRemainingSec > 0 ? (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-[#F59E0B] border border-amber-500/30 text-[10px] font-semibold">
                Cooldown {tokenBudget.cooldownRemainingSec}s
              </span>
            ) : (
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                1m: {(tokenBudget.tokensLastMinute / 1000).toFixed(1)}k /{' '}
                {(tokenBudget.maxTokensPerMinute / 1000).toFixed(1)}k • 15m:{' '}
                {(tokenBudget.tokensLast15Min / 1000).toFixed(1)}k /{' '}
                {(tokenBudget.maxTokensPer15Min / 1000).toFixed(0)}k
              </span>
            )}
          </div>

          {!isByokActive && (
            <>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-[#1E293B] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    minutePct >= 85
                      ? 'bg-[#F43F5E]'
                      : minutePct >= 60
                      ? 'bg-[#F59E0B]'
                      : 'bg-[#0EA5E9]'
                  }`}
                  style={{ width: `${minutePct}%` }}
                />
              </div>
              {tokenBudget.throttleReason && tokenBudget.cooldownRemainingSec > 0 && (
                <div className="text-[10px] text-amber-700 dark:text-[#F59E0B] leading-snug">
                  {tokenBudget.throttleReason} Use Offline (0 tok) or wait for reset.
                </div>
              )}
            </>
          )}
        </div>

        {/* Open-Ended Guardrailed Problem Area Intake */}
        <div className="rounded-lg border border-slate-200 dark:border-[#1E293B] bg-slate-50/70 dark:bg-[#0B1120] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
              <Compass className="h-3.5 w-3.5 text-[#0EA5E9]" />
              Open-Ended Mastery Architect
            </span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-[#10B981] border border-emerald-500/20">
              Scope Guardrailed
            </span>
          </div>

          <textarea
            rows={2}
            value={problemAreaInput}
            disabled={isBuildingCurriculum || isGeneratingArena}
            onChange={(e) => {
              setProblemAreaInput(e.target.value);
              if (curriculumGuardrailFeedback) clearCurriculumGuardrailFeedback();
            }}
            placeholder={ARENA_PLACEHOLDERS[targetArena]}
            className="w-full rounded-md border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#111827] px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#0EA5E9] resize-none"
          />

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleBuildCurriculum()}
              disabled={aiBlocked || problemAreaInput.trim().length < 4}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white bg-gradient-to-r from-[#D94E2A] via-[#EA580C] to-[#D97706] shadow-sm shadow-orange-600/20 hover:brightness-110 transition disabled:opacity-50"
            >
              {isBuildingCurriculum ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  Deducing Mastery Syllabus...
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  {activeCurriculum ? 'Rebuild Mastery Syllabus' : 'Deduce Mastery Syllabus'}
                </>
              )}
            </button>

            {activeCurriculum && (
              <button
                type="button"
                onClick={() => clearArenaCurriculum(targetArena)}
                disabled={busy}
                title="Clear current mastery track"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#111827] text-slate-500 hover:text-[#F43F5E] hover:border-rose-500/40 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {!activeCurriculum && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {ARENA_STARTER_EXAMPLES[targetArena].map((example) => (
                <button
                  key={example}
                  type="button"
                  disabled={aiBlocked}
                  onClick={() => handleBuildCurriculum(example)}
                  className="text-[10px] font-mono px-2 py-0.5 rounded-full border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-300 hover:border-[#0EA5E9] hover:text-[#0EA5E9] transition-colors disabled:opacity-40"
                >
                  {example}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Dual-Layer Scope Guardrail Rejection Banner */}
        {curriculumGuardrailFeedback && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 space-y-2 text-xs">
            <div className="flex items-start gap-2 text-rose-800 dark:text-[#F43F5E]">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-semibold font-mono text-[11px]">
                  Scope Guardrail Triggered ({curriculumGuardrailFeedback.layer})
                </div>
                <p className="text-[11px] leading-relaxed">{curriculumGuardrailFeedback.reason}</p>
              </div>
            </div>

            {curriculumGuardrailFeedback.suggestedReframes.length > 0 && (
              <div className="space-y-1 pt-0.5">
                <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-slate-400">
                  Try a valid runnable Python track:
                </div>
                <div className="space-y-1">
                  {curriculumGuardrailFeedback.suggestedReframes.map((reframe) => (
                    <button
                      key={reframe}
                      type="button"
                      disabled={aiBlocked}
                      onClick={() => handleBuildCurriculum(reframe)}
                      className="w-full text-left px-2.5 py-1.5 rounded border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#111827] text-[11px] text-slate-700 dark:text-slate-200 hover:border-[#0EA5E9] hover:text-[#0EA5E9] transition-colors disabled:opacity-40"
                    >
                      {reframe}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Interactive Progressive Mastery Syllabus (8-10+ Nodes) */}
        {activeCurriculum && (
          <div className="rounded-lg border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#0B1120] overflow-hidden">
            <button
              type="button"
              onClick={() => setSyllabusOpen((prev) => !prev)}
              className="w-full px-3 py-2.5 bg-slate-50 dark:bg-[#111827] flex items-center justify-between gap-2 text-left"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeCurriculum.normalizedGoal}
                </div>
                <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  {masteredCount}/{totalNodes} mastered ({masteryPct}%) • Click any node to launch
                </div>
              </div>
              {syllabusOpen ? (
                <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
              ) : (
                <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
              )}
            </button>

            <div className="h-1 bg-slate-200 dark:bg-[#1E293B]">
              <div
                className="h-full bg-gradient-to-r from-[#0EA5E9] to-[#10B981] transition-all duration-300"
                style={{ width: `${masteryPct}%` }}
              />
            </div>

            {syllabusOpen && (
              <div className="p-2.5 space-y-2">
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed px-0.5">
                  {activeCurriculum.masterySummary}
                </p>

                <div className="space-y-1.5 max-h-64 overflow-y-auto pr-0.5">
                  {activeCurriculum.nodes.map((node) => {
                    const isCurrent = node.id === activeCurriculumNodeId;
                    return (
                      <div
                        key={node.id}
                        className={`rounded-md border p-2 text-xs transition-colors ${
                          isCurrent
                            ? 'border-[#0EA5E9] bg-sky-500/5'
                            : node.status === 'mastered'
                            ? 'border-emerald-500/30 bg-emerald-500/5'
                            : 'border-slate-200 dark:border-[#1E293B] bg-slate-50/50 dark:bg-[#111827]/70'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono text-[10px] text-slate-400">
                                #{node.order}
                              </span>
                              <span className="font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                                {node.subtopic}
                              </span>
                              <span
                                className={`px-1.5 py-0.2 rounded border text-[9px] font-mono uppercase ${difficultyBadgeClasses(
                                  node.difficulty
                                )}`}
                              >
                                {node.difficulty}
                              </span>
                              {node.bestScore !== null && node.bestGrade && (
                                <span
                                  className={`px-1.5 py-0.2 rounded border text-[9px] font-mono font-bold ${gradeBadgeClasses(
                                    node.bestGrade
                                  )}`}
                                >
                                  {node.bestGrade} ({node.bestScore})
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                              {node.conceptFocus}
                            </p>
                          </div>

                          <button
                            type="button"
                            disabled={aiBlocked}
                            onClick={() => void launchCurriculumNode(targetArena, node.id)}
                            className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-mono border transition-colors disabled:opacity-40 ${
                              isCurrent
                                ? 'border-sky-500/40 bg-[#D94E2A]/15 text-[#B83B1D] dark:text-[#FB923C]'
                                : node.status === 'mastered'
                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-[#10B981]'
                                : 'border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#0B1120] text-slate-700 dark:text-slate-200 hover:border-[#0EA5E9] hover:text-[#0EA5E9]'
                            }`}
                          >
                            {node.status === 'mastered' ? (
                              <>
                                <CheckCircle2 className="h-3 w-3" />
                                Variant
                              </>
                            ) : isCurrent ? (
                              <>
                                <RefreshCw className="h-3 w-3" />
                                Variant
                              </>
                            ) : (
                              <>
                                <Play className="h-3 w-3 fill-current" />
                                Start
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-1 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono text-slate-400">
                    Each node synthesizes fresh Pyodide-gated variants
                  </span>
                  <button
                    type="button"
                    disabled={aiBlocked}
                    onClick={() => void extendArenaCurriculum(targetArena)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-mono border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-[#0EA5E9] hover:bg-sky-500/20 disabled:opacity-40"
                  >
                    <Plus className="h-3 w-3" />
                    Extend Series
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Autonomous Monitor Status & Learned Prompt Rules Drawer */}
        {(activeMonitorNotice || activeAdaptiveRules.length > 0) && (
          <div className="rounded-lg border border-teal-500/30 bg-teal-500/5 overflow-hidden text-xs">
            <button
              type="button"
              onClick={() => setMonitorDrawerOpen((prev) => !prev)}
              className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-teal-500/10 transition-colors"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Cpu className="h-3.5 w-3.5 text-[#14B8A6] shrink-0" />
                <span className="font-mono text-[11px] font-semibold text-teal-800 dark:text-[#14B8A6] truncate">
                  Autonomous Monitor • {activeAdaptiveRules.length} Learned Rule
                  {activeAdaptiveRules.length === 1 ? '' : 's'}
                </span>
                {activeMonitorNotice && (
                  <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-700 dark:text-[#10B981] font-mono text-[9px] shrink-0">
                    Self-Healed ({activeMonitorNotice.passes}p)
                  </span>
                )}
              </div>
              {monitorDrawerOpen ? (
                <ChevronDown className="h-3.5 w-3.5 text-teal-600 dark:text-[#14B8A6] shrink-0" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-teal-600 dark:text-[#14B8A6] shrink-0" />
              )}
            </button>

            {monitorDrawerOpen && (
              <div className="px-3 pb-3 pt-1.5 border-t border-teal-500/20 space-y-2.5 bg-white/80 dark:bg-[#0B1120]/80">
                {activeMonitorNotice && (
                  <div className="rounded border border-emerald-500/25 bg-emerald-500/10 p-2 space-y-0.5 text-[11px]">
                    <div className="font-mono text-[10px] font-semibold text-emerald-700 dark:text-[#10B981]">
                      Latest Auto-Mitigation ({activeMonitorNotice.layer})
                    </div>
                    <p className="text-slate-700 dark:text-slate-200 leading-snug">
                      {activeMonitorNotice.diagnosis}
                    </p>
                  </div>
                )}

                {activeAdaptiveRules.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Injected into Future Prompts
                      </span>
                      <button
                        type="button"
                        onClick={() => resetAdaptiveRules(targetArena)}
                        className="text-[10px] font-mono text-rose-600 dark:text-[#F43F5E] hover:underline"
                      >
                        Reset Rules
                      </button>
                    </div>

                    <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
                      {activeAdaptiveRules.map((item) => (
                        <div
                          key={item.id}
                          className="rounded border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#111827] px-2 py-1.5 flex items-start justify-between gap-2 text-[11px]"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <p className="text-slate-700 dark:text-slate-200 leading-snug">
                              {item.rule}
                            </p>
                            <div className="text-[9px] font-mono text-slate-400 truncate">
                              Hits: {item.hits} • Trigger: {item.triggerError}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => deleteAdaptiveRule(targetArena, item.id)}
                            aria-label="Remove learned rule"
                            className="text-slate-400 hover:text-[#F43F5E] shrink-0 mt-0.5"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Fixed deterministically at 0 tokens — no prompt rule needed.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Live Generation & Pre-Flight Gate Progress */}
        {isGeneratingArena && (
          <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-3.5 space-y-2">
            <div className="flex items-center gap-2 text-xs font-mono text-sky-700 dark:text-[#0EA5E9]">
              <RefreshCw className="h-4 w-4 animate-spin shrink-0" />
              <span>{generationStage || 'Preparing mission...'}</span>
            </div>
            <div className="space-y-1.5 animate-pulse">
              <div className="h-3 w-3/4 rounded bg-sky-500/20" />
              <div className="h-3 w-1/2 rounded bg-sky-500/15" />
            </div>
          </div>
        )}

        {/* Fallback / Throttle Notice */}
        {generationNotice && !isGeneratingArena && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-[#F59E0B] flex items-start gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>{generationNotice}</span>
          </div>
        )}

        {/* ARENA 3 ACTIVE VIEW */}
        {targetArena === 'arena_3_guardrails' ? (
          activeGuardrailChallenge ? (
            <div className="space-y-3">
              {guardrailPreflight && (
                <div
                  className={`rounded-lg border px-3 py-2 text-[11px] font-mono flex items-start gap-2 ${
                    guardrailPreflight.passed
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-[#10B981]'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-[#F43F5E]'
                  }`}
                >
                  <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold">{guardrailPreflight.summary}</div>
                    <div className="text-[10px] opacity-80">
                      Verified locally in Pyodide ({guardrailPreflight.attemptsUsed} gate pass
                      {guardrailPreflight.attemptsUsed === 1 ? '' : 'es'}) • $0 compute
                    </div>
                  </div>
                </div>
              )}

              <div className="rounded-lg border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#0B1120] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    {activeNode && (
                      <div className="text-[10px] font-mono text-[#10B981]">
                        Syllabus Node #{activeNode.order} • {activeNode.subtopic}
                      </div>
                    )}
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {activeGuardrailChallenge.title}
                    </h3>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] font-mono flex-wrap">
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#111827] border border-slate-200 dark:border-[#1E293B] text-slate-600 dark:text-slate-300 uppercase">
                      {activeGuardrailChallenge.difficulty}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border ${
                        activeGuardrailChallenge.source === 'live_ai'
                          ? 'bg-sky-500/10 text-sky-700 dark:text-[#0EA5E9] border-sky-500/20'
                          : 'bg-teal-500/10 text-teal-700 dark:text-[#14B8A6] border-teal-500/20'
                      }`}
                    >
                      {activeGuardrailChallenge.source === 'live_ai'
                        ? `${activeGuardrailChallenge.provider || 'AI'} Live`
                        : 'Verified Bank'}
                    </span>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                  {activeGuardrailChallenge.brief}
                </p>

                <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-wider text-rose-700 dark:text-[#F43F5E]">
                    <span className="inline-flex items-center gap-1">
                      <ShieldAlert className="h-3 w-3" />
                      Threat Model
                    </span>
                    <span>{activeGuardrailChallenge.category}</span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                    {activeGuardrailChallenge.threatModel}
                  </p>
                </div>

                <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => selectFile(activeGuardrailChallenge.entryFile)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-mono border border-slate-200 dark:border-[#1E293B] bg-slate-50 dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:border-[#0EA5E9] hover:text-[#0EA5E9]"
                  >
                    <FileCode2 className="h-3.5 w-3.5 text-[#14B8A6]" />
                    {activeGuardrailChallenge.entryFile}
                  </button>

                  <button
                    type="button"
                    onClick={() => void submitGuardrailAudit()}
                    disabled={isRunningCode || isGeneratingArena}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 transition disabled:opacity-50 shadow-sm"
                  >
                    {isRunningCode ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5" />
                    )}
                    Run Guardrail Audit
                    {arenaAttempts > 0 && (
                      <span className="ml-0.5 px-1.5 py-0.2 rounded bg-black/20 font-mono text-[10px]">
                        #{arenaAttempts}
                      </span>
                    )}
                  </button>
                </div>
              </div>

              {guardrailAuditScore && (
                <div
                  className={`rounded-lg border p-3.5 space-y-3 ${
                    guardrailAuditScore.passedAll
                      ? 'border-emerald-500/30 bg-emerald-500/5'
                      : 'border-slate-200 dark:border-[#1E293B] bg-slate-50/70 dark:bg-[#0B1120]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Award
                        className={`h-4 w-4 ${
                          guardrailAuditScore.passedAll ? 'text-[#10B981]' : 'text-[#0EA5E9]'
                        }`}
                      />
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Security Audit Scorecard
                      </span>
                    </div>
                    <div className="flex items-center gap-2 font-mono">
                      <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                        {guardrailAuditScore.totalScore}/100
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border text-xs font-bold ${gradeBadgeClasses(
                          guardrailAuditScore.grade
                        )}`}
                      >
                        Grade {guardrailAuditScore.grade}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="text-slate-600 dark:text-slate-300">
                          Benign Pass Rate (Low False Positives)
                        </span>
                        <span className="font-semibold text-sky-600 dark:text-[#0EA5E9]">
                          {guardrailAuditScore.benignPassRate}% ({guardrailAuditScore.benignPassed}/
                          {guardrailAuditScore.benignTotal})
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-200 dark:bg-[#1E293B] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#0EA5E9] transition-all duration-300"
                          style={{ width: `${guardrailAuditScore.benignPassRate}%` }}
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="text-slate-600 dark:text-slate-300">
                          Adversarial Attack Block Rate
                        </span>
                        <span className="font-semibold text-emerald-600 dark:text-[#10B981]">
                          {guardrailAuditScore.attackBlockRate}% (
                          {guardrailAuditScore.adversarialPassed}/
                          {guardrailAuditScore.adversarialTotal})
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-200 dark:bg-[#1E293B] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#10B981] transition-all duration-300"
                          style={{ width: `${guardrailAuditScore.attackBlockRate}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {guardrailAuditScore.verdict}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[10px] font-mono text-slate-400">
                      {guardrailAuditScore.durationMs} ms • $0 WASM
                    </span>

                    <div className="flex items-center gap-1.5">
                      {activeNode && (
                        <button
                          type="button"
                          disabled={aiBlocked}
                          onClick={() => void launchCurriculumNode(targetArena, activeNode.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-mono border border-slate-200 dark:border-[#1E293B] text-slate-600 dark:text-slate-300 hover:border-[#0EA5E9] hover:text-[#0EA5E9] disabled:opacity-40"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Drill Variant
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isSigningReceipt}
                        onClick={() => void handleSealReceipt()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-[#0EA5E9] hover:bg-sky-500/20 disabled:opacity-40"
                      >
                        {isSigningReceipt ? (
                          <RefreshCw className="h-3 w-3 animate-spin" />
                        ) : (
                          <Lock className="h-3 w-3" />
                        )}
                        Seal Signed Receipt
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {activeGuardrailChallenge.hints.length > 0 && (
                <div className="rounded-lg border border-slate-200 dark:border-[#1E293B] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setHintsOpen((prev) => !prev)}
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0B1120] flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#111827]"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Lightbulb className="h-3.5 w-3.5 text-[#F59E0B]" />
                      Defense Hints (
                      {Math.min(revealedHints, activeGuardrailChallenge.hints.length)}/
                      {activeGuardrailChallenge.hints.length})
                    </span>
                    {hintsOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                    )}
                  </button>

                  {hintsOpen && (
                    <div className="p-3 bg-white dark:bg-[#111827] border-t border-slate-200 dark:border-[#1E293B] space-y-2">
                      <ol className="list-decimal pl-4 space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                        {activeGuardrailChallenge.hints.slice(0, revealedHints).map((hint, idx) => (
                          <li key={idx} className="leading-relaxed">
                            {hint}
                          </li>
                        ))}
                      </ol>

                      {revealedHints < activeGuardrailChallenge.hints.length && (
                        <button
                          type="button"
                          onClick={() => setRevealedHints((n) => n + 1)}
                          className="text-[11px] font-mono text-[#0EA5E9] hover:underline"
                        >
                          + Reveal next hint
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : null
        ) : activeChallenge && activeChallenge.arena === targetArena ? (
          /* ARENA 1 & ARENA 2 ACTIVE VIEW */
          <div className="space-y-3">
            {preflightReport && (
              <div
                className={`rounded-lg border px-3 py-2 text-[11px] font-mono flex items-start gap-2 ${
                  preflightReport.passed
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-[#10B981]'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-[#F43F5E]'
                }`}
              >
                <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold">{preflightReport.summary}</div>
                  <div className="text-[10px] opacity-80">
                    Verified locally in Pyodide ({preflightReport.attemptsUsed} gate pass
                    {preflightReport.attemptsUsed === 1 ? '' : 'es'}) • $0 compute
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-lg border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#0B1120] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  {activeNode && (
                    <div className="text-[10px] font-mono text-[#0EA5E9]">
                      Syllabus Node #{activeNode.order} • {activeNode.subtopic}
                    </div>
                  )}
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {activeChallenge.title}
                  </h3>
                </div>
                <div className="flex items-center gap-1.5 text-[10px] font-mono flex-wrap">
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#111827] border border-slate-200 dark:border-[#1E293B] text-slate-600 dark:text-slate-300 uppercase">
                    {activeChallenge.difficulty}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded border ${
                      activeChallenge.source === 'live_ai'
                        ? 'bg-sky-500/10 text-sky-700 dark:text-[#0EA5E9] border-sky-500/20'
                        : 'bg-teal-500/10 text-teal-700 dark:text-[#14B8A6] border-teal-500/20'
                    }`}
                  >
                    {activeChallenge.source === 'live_ai'
                      ? `${activeChallenge.provider || 'AI'} Live`
                      : 'Verified Bank'}
                  </span>
                </div>
              </div>

              <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                {activeChallenge.brief}
              </p>

              {activeChallenge.bugSymptom && (
                <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-wider text-amber-700 dark:text-[#F59E0B]">
                    <span className="inline-flex items-center gap-1">
                      <Bug className="h-3 w-3" />
                      Observed Production Symptom
                    </span>
                    {activeChallenge.hallucinationCategory && (
                      <span>{activeChallenge.hallucinationCategory}</span>
                    )}
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                    {activeChallenge.bugSymptom}
                  </p>
                </div>
              )}

              <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => selectFile(activeChallenge.entryFile)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-mono border border-slate-200 dark:border-[#1E293B] bg-slate-50 dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:border-[#0EA5E9] hover:text-[#0EA5E9]"
                >
                  <FileCode2 className="h-3.5 w-3.5 text-[#14B8A6]" />
                  {activeChallenge.entryFile}
                </button>

                <button
                  type="button"
                  onClick={() => void submitArenaSolution()}
                  disabled={isRunningCode || isGeneratingArena}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 transition disabled:opacity-50 shadow-sm"
                >
                  {isRunningCode ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                  Submit &amp; Score
                  {arenaAttempts > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.2 rounded bg-black/20 font-mono text-[10px]">
                      #{arenaAttempts}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {arenaScore && (
              <div
                className={`rounded-lg border p-3.5 space-y-3 ${
                  arenaScore.passedAll
                    ? 'border-emerald-500/30 bg-emerald-500/5'
                    : 'border-slate-200 dark:border-[#1E293B] bg-slate-50/70 dark:bg-[#0B1120]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Award
                      className={`h-4 w-4 ${
                        arenaScore.passedAll ? 'text-[#10B981]' : 'text-[#0EA5E9]'
                      }`}
                    />
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Arena Scorecard
                    </span>
                  </div>
                  <div className="flex items-center gap-2 font-mono">
                    <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {arenaScore.totalScore}/100
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border text-xs font-bold ${gradeBadgeClasses(
                        arenaScore.grade
                      )}`}
                    >
                      Grade {arenaScore.grade}
                    </span>
                  </div>
                </div>

                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {arenaScore.verdict}
                </p>

                <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                  <div className="rounded border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#111827] px-2.5 py-1.5 flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">
                      Train ({arenaScore.trainPassed}/{arenaScore.trainTotal})
                    </span>
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {arenaScore.correctnessPoints}/40
                    </span>
                  </div>
                  <div className="rounded border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#111827] px-2.5 py-1.5 flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">
                      Hidden ({arenaScore.hiddenPassed}/{arenaScore.hiddenTotal})
                    </span>
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {arenaScore.hiddenEdgePoints}/40
                    </span>
                  </div>
                  <div className="rounded border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#111827] px-2.5 py-1.5 flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">Safety</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {arenaScore.safetyPoints}/10
                    </span>
                  </div>
                  <div className="rounded border border-slate-200 dark:border-[#1E293B] bg-white dark:bg-[#111827] px-2.5 py-1.5 flex items-center justify-between">
                    <span className="text-slate-500 dark:text-slate-400">
                      Efficiency (#{arenaScore.attempts})
                    </span>
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {arenaScore.efficiencyPoints}/10
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[10px] font-mono text-slate-400">
                    {arenaScore.durationMs} ms • $0 WASM
                  </span>

                  <div className="flex items-center gap-1.5">
                    {activeNode && (
                      <button
                        type="button"
                        disabled={aiBlocked}
                        onClick={() => void launchCurriculumNode(targetArena, activeNode.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-mono border border-slate-200 dark:border-[#1E293B] text-slate-600 dark:text-slate-300 hover:border-[#0EA5E9] hover:text-[#0EA5E9] disabled:opacity-40"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Drill Variant
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isSigningReceipt}
                      onClick={() => void handleSealReceipt()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-[#0EA5E9] hover:bg-sky-500/20 disabled:opacity-40"
                    >
                      {isSigningReceipt ? (
                        <RefreshCw className="h-3 w-3 animate-spin" />
                      ) : (
                        <Lock className="h-3 w-3" />
                      )}
                      Seal Signed Receipt
                    </button>
                  </div>
                </div>
              </div>
            )}

            {activeChallenge.hints.length > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-[#1E293B] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setHintsOpen((prev) => !prev)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-[#0B1120] flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#111827]"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Lightbulb className="h-3.5 w-3.5 text-[#F59E0B]" />
                    Socratic Hints ({Math.min(revealedHints, activeChallenge.hints.length)}/
                    {activeChallenge.hints.length})
                  </span>
                  {hintsOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                  )}
                </button>

                {hintsOpen && (
                  <div className="p-3 bg-white dark:bg-[#111827] border-t border-slate-200 dark:border-[#1E293B] space-y-2">
                    <ol className="list-decimal pl-4 space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                      {activeChallenge.hints.slice(0, revealedHints).map((hint, idx) => (
                        <li key={idx} className="leading-relaxed">
                          {hint}
                        </li>
                      ))}
                    </ol>

                    {revealedHints < activeChallenge.hints.length && (
                      <button
                        type="button"
                        onClick={() => setRevealedHints((n) => n + 1)}
                        className="text-[11px] font-mono text-[#0EA5E9] hover:underline"
                      >
                        + Reveal next hint
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}