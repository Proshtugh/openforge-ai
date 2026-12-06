import { classifyFailure, extractFailingLineEvidence, repairArenaFilesLocally, saveDiagnosticBundle } from '@/diagnostics/autoHealer';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ARENA_1_TOPICS, ARENA_2_TOPICS, pickFallbackChallenge } from '@/arenas/fallbackChallenges';
import {
  computeGuardrailAuditScore,
  verifyGuardrailPreflight,
} from '@/arenas/guardrailAuditor';
import { ARENA_3_TOPICS, pickFallbackGuardrailChallenge } from '@/arenas/guardrailChallenges';
import { computeArenaScore, verifyChallengePreflight } from '@/arenas/preflightGate';
import {
  clearArenaAdaptiveRules,
  getAdaptiveRuleStrings,
  getArenaAdaptiveRules,
  recordAdaptiveRule,
  removeAdaptiveRule,
  type AdaptivePromptRule,
} from '@/arenas/adaptivePromptLedger';
import { healWorkspaceDeterministically } from '@/arenas/deterministicHealer';
import {
  applyServerRetryAfter,
  checkClientBudget,
  getTokenBudgetSnapshot,
  recordClientTokenUsage,
  type TokenBudgetSnapshot,
} from '@/arenas/tokenBudgetLedger';
import {
  computeTestSuiteHash,
  isHiddenTestPath,
  isLockedTestPath,
  partitionMissionFilesSync,
  verifyTestSuiteIntegrity,
} from '@/arenas/testVault';
import {
  computeWorkspaceHash,
  loadLocalReceipts,
  saveLocalReceipts,
  signIntegrityClaim,
  verifyIntegrityReceiptApi,
} from '@/ledger/integrityClient';
import {
  isSupabaseConfigured,
  loadStoredCloudSession,
  pullReceiptsFromCloud,
  pushReceiptToCloud,
  pushTelemetrySnapshotToCloud,
  supabaseSignIn,
  supabaseSignOut,
  supabaseSignUp,
} from '@/ledger/supabaseClient';
import { pyodideManager } from '@/sandbox/PyodideManager';
import { buildWeaknessProfile } from '@/tutor/weaknessAnalyzer';
import type {
  ArenaChallenge,
  ArenaDifficulty,
  ArenaMode,
  ArenaScoreBreakdown,
  PreflightGateReport,
} from '@/types/arena';
import type {
  ArenaCurriculum,
  CurriculumArena,
  CurriculumGenerateContext,
  CurriculumGuardrailFeedback,
  CurriculumNode,
} from '@/types/curriculum';
import type {
  GuardrailAuditScore,
  GuardrailCategory,
  GuardrailChallenge,
  GuardrailPreflightReport,
} from '@/types/guardrails';
import type {
  CloudSessionUser,
  CloudSyncStatus,
  IntegrityClaim,
  IntegrityReceipt,
  IntegrityVerifyResult,
} from '@/types/ledger';
import type {
  ExecutionRunResult,
  FlightSnapshot,
  TestSuiteKind,
  WorkerStatus,
} from '@/types/runner';
import {
  TELEMETRY_SCHEMA_VERSION,
  type EditDiffPayload,
  type MistakeTag,
  type TelemetryEvent,
} from '@/types/telemetry';
import { enqueueTelemetryEvent } from '@/telemetry/telemetryClient';
import type {
  ByokConfig,
  LayoutNode,
  PanelId,
  VirtualFile,
} from '@/types/workbench';
import {
  INITIAL_FOLDERS,
  INITIAL_VIRTUAL_FILES,
  LAYOUT_PRESETS,
  cloneLayoutNode,
  countPanels,
} from '@/workbench/defaultLayout';

import { tracedFetch } from '@/diagnostics/networkTap';

export interface ToastNotice {
  id: number;
  tone: 'pass' | 'warn' | 'fail';
  text: string;
}

export interface MonitorHealingNotice {
  arena: CurriculumArena;
  passes: number;
  layer: 'deterministic' | 'monitor_agent';
  diagnosis: string;
  learnedRule?: string;
  timestamp: string;
}

type RecordableTelemetry = Omit<
  TelemetryEvent,
  'id' | 'schemaVersion' | 'sessionId' | 'createdAt'
>;

interface ActionResult {
  ok: boolean;
  error?: string;
}

interface GeneratedApiDraft {
  title: string;
  brief: string;
  entryFile: string;
  files: Record<string, string>;
  folders: string[];
  hints: string[];
  bugSymptom?: string;
  hallucinationCategory?: string;
}

interface ArenaGenerateApiSuccess {
  ok: true;
  provider: string;
  model: string;
  keySource: 'trust_pool' | 'learner_byok';
  latencyMs: number;
  repaired: boolean;
  challenge: GeneratedApiDraft;
}

interface ArenaGenerateApiError {
  ok: false;
  error: string;
  retryAfterSec?: number;
}

type ArenaGenerateApiResponse = ArenaGenerateApiSuccess | ArenaGenerateApiError;

interface GeneratedGuardrailApiDraft {
  title: string;
  category: GuardrailCategory;
  brief: string;
  threatModel: string;
  entryFile: string;
  files: Record<string, string>;
  folders: string[];
  hints: string[];
}

interface GuardrailGenerateApiSuccess {
  ok: true;
  provider: string;
  model: string;
  keySource: 'trust_pool' | 'learner_byok';
  latencyMs: number;
  repaired: boolean;
  challenge: GeneratedGuardrailApiDraft;
}

interface GuardrailGenerateApiError {
  ok: false;
  error: string;
  retryAfterSec?: number;
}

type GuardrailGenerateApiResponse =
  | GuardrailGenerateApiSuccess
  | GuardrailGenerateApiError;

interface RawCurriculumNodeApi {
  subtopic: string;
  conceptFocus: string;
  difficulty: ArenaDifficulty;
  prerequisite: string;
}

type CurriculumApiResponse =
  | {
      ok: true;
      allowed: false;
      layer: 'deterministic' | 'llm_classifier';
      reason: string;
      suggestedReframes: string[];
    }
  | {
      ok: true;
      allowed: true;
      provider: string;
      model: string;
      keySource: 'trust_pool' | 'learner_byok';
      latencyMs: number;
      normalizedGoal: string;
      masterySummary: string;
      nodes: RawCurriculumNodeApi[];
    }
  | {
      ok: false;
      error: string;
      retryAfterSec?: number;
    };

type MonitorApiResponse =
  | {
      ok: true;
      provider: string;
      model: string;
      keySource: 'trust_pool' | 'learner_byok';
      latencyMs: number;
      diagnosis: string;
      patchedFiles: Record<string, string>;
      learnedPromptRule: string;
    }
  | {
      ok: false;
      error: string;
      retryAfterSec?: number;
    };

type CurriculaMap = Partial<Record<CurriculumArena, ArenaCurriculum>>;

interface WorkspaceContextValue {
  darkMode: boolean;
  toggleDarkMode: () => void;
  sessionId: string;
  files: Record<string, VirtualFile>;
  folders: string[];
  activeFilePath: string | null;
  activeFile: VirtualFile | null;
  selectFile: (path: string) => void;
  updateFileContent: (path: string, nextContent: string) => void;
  createFile: (rawPath: string, initialContent?: string) => ActionResult;
  createFolder: (rawPath: string) => ActionResult;
  renameNode: (
    oldPath: string,
    rawNewPath: string,
    nodeType: 'file' | 'folder'
  ) => ActionResult;
  deleteNode: (targetPath: string, nodeType: 'file' | 'folder') => void;
  layoutPresetId: string;
  layout: LayoutNode;
  setLayoutPreset: (presetId: string) => void;
  updateSplitSizes: (splitId: string, sizes: number[]) => void;
  setActiveTab: (tabsNodeId: string, panelId: PanelId) => void;
  focusPanel: (panelId: PanelId) => void;
  maximizedPanel: PanelId | null;
  setMaximizedPanel: (panelId: PanelId | null) => void;
  telemetryEvents: TelemetryEvent[];
  recordTelemetry: (event: RecordableTelemetry) => void;
  clearTelemetry: () => void;
  workerStatus: WorkerStatus;
  workerMessage: string;
  isRunningCode: boolean;
  lastRun: ExecutionRunResult | null;
  runHistory: ExecutionRunResult[];
  runTests: (suiteFilter?: 'all' | TestSuiteKind) => Promise<ExecutionRunResult>;
  runActiveFile: () => Promise<ExecutionRunResult | null>;
  killExecution: () => void;
  flightSnapshots: FlightSnapshot[];
  restoreFlightSnapshot: (snapshotId: string) => void;
  arenaMode: ArenaMode;
  setArenaMode: (mode: ArenaMode) => void;
  activeChallenge: ArenaChallenge | null;
  preflightReport: PreflightGateReport | null;
  arenaScore: ArenaScoreBreakdown | null;
  activeGuardrailChallenge: GuardrailChallenge | null;
  guardrailPreflight: GuardrailPreflightReport | null;
  guardrailAuditScore: GuardrailAuditScore | null;
  arenaAttempts: number;
  isGeneratingArena: boolean;
  generationStage: string;
  generationNotice: string | null;
  generateArenaChallenge: (
    arena: 'arena_1_bare_metal' | 'arena_2_hallucination_lab',
    topic: string,
    difficulty: ArenaDifficulty,
    curriculumContext?: CurriculumGenerateContext
  ) => Promise<boolean>;
  loadFallbackArenaChallenge: (
    arena: 'arena_1_bare_metal' | 'arena_2_hallucination_lab',
    topic: string,
    difficulty: ArenaDifficulty
  ) => Promise<boolean>;
  submitArenaSolution: () => Promise<ArenaScoreBreakdown | null>;
  generateGuardrailChallenge: (
    topic: string,
    difficulty: ArenaDifficulty,
    curriculumContext?: CurriculumGenerateContext
  ) => Promise<boolean>;
  loadFallbackGuardrailChallenge: (
    topic: string,
    difficulty: ArenaDifficulty
  ) => Promise<boolean>;
  loadBuiltInChallenge: (mode: ArenaMode) => Promise<boolean>;
  submitGuardrailAudit: () => Promise<GuardrailAuditScore | null>;
  // Unified 3-Arena Open-Ended Curriculum Engine
  curricula: CurriculaMap;
  activeCurriculumNodeId: string | null;
  isBuildingCurriculum: boolean;
  curriculumGuardrailFeedback: CurriculumGuardrailFeedback | null;
  clearCurriculumGuardrailFeedback: () => void;
  buildArenaCurriculum: (
    arena: CurriculumArena,
    problemArea: string
  ) => Promise<boolean>;
  extendArenaCurriculum: (arena: CurriculumArena) => Promise<boolean>;
  clearArenaCurriculum: (arena: CurriculumArena) => void;
  launchCurriculumNode: (arena: CurriculumArena, nodeId: string) => Promise<boolean>;
  // Autonomous Monitor & Adaptive Prompt Rulebook
  adaptiveRulesByArena: Record<CurriculumArena, AdaptivePromptRule[]>;
  lastMonitorHealing: MonitorHealingNotice | null;
  deleteAdaptiveRule: (arena: CurriculumArena, ruleId: string) => void;
  resetAdaptiveRules: (arena: CurriculumArena) => void;
  // Dual-Layer Token Budget & Rate-Limit Governor
  tokenBudget: TokenBudgetSnapshot;
  returnToSandbox: () => void;
  // Stage 7: Signed Integrity Ledger & Cloud Sync
  receipts: IntegrityReceipt[];
  isSigningReceipt: boolean;
  learnerHandle: string;
  setLearnerHandle: (handle: string) => void;
  signCurrentMissionReceipt: () => Promise<IntegrityReceipt | null>;
  verifyIntegrityReceipt: (receipt: unknown) => Promise<IntegrityVerifyResult>;
  supabaseConfigured: boolean;
  cloudUser: CloudSessionUser | null;
  cloudSyncStatus: CloudSyncStatus;
  cloudSyncMessage: string;
  signInCloud: (email: string, password: string) => Promise<ActionResult>;
  signUpCloud: (
    email: string,
    password: string
  ) => Promise<{ ok: boolean; message?: string; error?: string }>;
  signOutCloud: () => Promise<void>;
  syncLedgerWithCloud: () => Promise<boolean>;
  selectedModel: string;
  setSelectedModel: (modelId: string) => void;
  byok: ByokConfig;
  setByok: (config: ByokConfig) => void;
  clearByok: () => void;
  toast: ToastNotice | null;
  pushToast: (tone: ToastNotice['tone'], text: string) => void;
  dismissToast: () => void;
  byokPromptOpen: boolean;
  openByokPrompt: () => void;
  closeByokPrompt: () => void;
  requireAiKey: () => boolean;
}

const DEFAULT_BYOK: ByokConfig = {
  enabled: false,
  provider: 'groq',
  apiKey: '',
  model: 'openai/gpt-oss-20b',
  customBaseUrl: '',
};

const MAX_TELEMETRY_EVENTS = 250;
const MAX_FLIGHT_SNAPSHOTS = 100;
const MAX_RUN_HISTORY = 25;
const LEARNER_HANDLE_KEY = 'openforge_learner_handle_v1';
const CURRICULA_STORAGE_KEY = 'openforge_arena_curricula_v1';

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function loadStoredCurricula(): CurriculaMap {
  try {
    const raw = window.localStorage.getItem(CURRICULA_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as CurriculaMap;
  } catch {
    return {};
  }
}

function saveStoredCurricula(map: CurriculaMap): void {
  try {
    window.localStorage.setItem(CURRICULA_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function inferLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'typescript';
  if (lower.endsWith('.js') || lower.endsWith('.jsx')) return 'javascript';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.md')) return 'markdown';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.html')) return 'html';
  return 'plaintext';
}

function sanitizePath(raw: string): { valid: boolean; normalized: string; error?: string } {
  const cleaned = raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!cleaned) {
    return { valid: false, normalized: '', error: 'Path cannot be empty.' };
  }
  const segments = cleaned.split('/').filter(Boolean);
  for (const segment of segments) {
    if (segment === '.' || segment === '..') {
      return { valid: false, normalized: '', error: 'Relative ".." segments are not allowed.' };
    }
    if (/[<>:"|?*]/.test(segment)) {
      return { valid: false, normalized: '', error: 'Path contains invalid characters.' };
    }
  }
  return { valid: true, normalized: segments.join('/') };
}

function collectAncestorFolders(filePath: string): string[] {
  const parts = filePath.split('/');
  const ancestors: string[] = [];
  for (let i = 1; i < parts.length; i += 1) {
    ancestors.push(parts.slice(0, i).join('/'));
  }
  return ancestors;
}

function toPlainFileMap(files: Record<string, VirtualFile>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).map(([path, file]) => [path, file.content])
  );
}

function computeEditDiff(before: string, after: string): EditDiffPayload {
  const beforeLines = before.split('\n');
  const afterLines = after.split('\n');
  const maxLen = Math.max(beforeLines.length, afterLines.length);

  let addedLines = 0;
  let removedLines = 0;
  let firstChangedLine = '';

  for (let i = 0; i < maxLen; i += 1) {
    const oldLine = beforeLines[i];
    const newLine = afterLines[i];
    if (oldLine === newLine) continue;
    if (oldLine === undefined && newLine !== undefined) {
      addedLines += 1;
      if (!firstChangedLine) firstChangedLine = `+ ${newLine.trim()}`;
    } else if (newLine === undefined && oldLine !== undefined) {
      removedLines += 1;
      if (!firstChangedLine) firstChangedLine = `- ${oldLine.trim()}`;
    } else {
      addedLines += 1;
      removedLines += 1;
      if (!firstChangedLine) firstChangedLine = `~ ${(newLine ?? '').trim()}`;
    }
  }

  return {
    charsBefore: before.length,
    charsAfter: after.length,
    lineDelta: afterLines.length - beforeLines.length,
    addedLines,
    removedLines,
    preview: (firstChangedLine || 'Edited content').slice(0, 120),
  };
}

function detectMistakeTags(result: ExecutionRunResult, mode: ArenaMode): MistakeTag[] {
  const tags = new Set<MistakeTag>();
  if (result.timedOut) {
    tags.add('infinite_loop');
  }

  const combinedText = [
    result.stderr,
    result.errorSummary ?? '',
    ...result.tests.map((t) => `${t.message ?? ''} ${t.traceback ?? ''}`),
  ].join('\n');

  if (
    combinedText.includes('SyntaxError') ||
    combinedText.includes('IndentationError') ||
    combinedText.includes('TabError')
  ) {
    tags.add('syntax_error');
  }

  if (
    result.mode === 'tests' &&
    result.hiddenTotal > 0 &&
    result.hiddenPassed < result.hiddenTotal
  ) {
    if (mode === 'arena_3_guardrails') {
      tags.add('missing_guardrail');
    } else if (result.trainTotal > 0 && result.trainPassed === result.trainTotal) {
      tags.add('edge_case_miss');
      if (mode === 'arena_2_hallucination_lab') {
        tags.add('silent_hallucination');
      }
    }
  }

  return Array.from(tags);
}

function mergeReceiptsById(
  localList: IntegrityReceipt[],
  cloudList: IntegrityReceipt[]
): IntegrityReceipt[] {
  const byId = new Map<string, IntegrityReceipt>();
  for (const item of localList) {
    byId.set(item.receiptId, item);
  }
  for (const item of cloudList) {
    byId.set(item.receiptId, { ...item, syncedToCloud: true });
  }
  return Array.from(byId.values()).sort((a, b) =>
    b.claim.issuedAt.localeCompare(a.claim.issuedAt)
  );
}

function updateSplitInTree(node: LayoutNode, splitId: string, sizes: number[]): LayoutNode {
  if (node.type === 'tabs') return node;
  if (node.id === splitId) {
    return { ...node, sizes };
  }
  return {
    ...node,
    children: node.children.map((child) => updateSplitInTree(child, splitId, sizes)),
  };
}

function updateTabInTree(node: LayoutNode, tabsNodeId: string, panelId: PanelId): LayoutNode {
  if (node.type === 'tabs') {
    if (node.id === tabsNodeId && node.tabs.includes(panelId)) {
      return { ...node, activeTab: panelId };
    }
    return node;
  }
  return {
    ...node,
    children: node.children.map((child) => updateTabInTree(child, tabsNodeId, panelId)),
  };
}

function focusPanelInTree(node: LayoutNode, panelId: PanelId): LayoutNode {
  if (node.type === 'tabs') {
    if (node.tabs.includes(panelId)) {
      return { ...node, activeTab: panelId };
    }
    return node;
  }
  return {
    ...node,
    children: node.children.map((child) => focusPanelInTree(child, panelId)),
  };
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = window.localStorage.getItem('openforge_theme');
    return saved ? saved === 'dark' : true;
  });

  const [sessionId] = useState<string>(() => makeId('sess'));
  const [files, setFiles] = useState<Record<string, VirtualFile>>(() => ({
    ...INITIAL_VIRTUAL_FILES,
  }));
  const [folders, setFolders] = useState<string[]>(() => [...INITIAL_FOLDERS]);
  const [activeFilePath, setActiveFilePath] = useState<string | null>('src/main.py');

  const [layoutPresetId, setLayoutPresetId] = useState<string>(LAYOUT_PRESETS[0].id);
  const [layout, setLayout] = useState<LayoutNode>(() =>
    cloneLayoutNode(LAYOUT_PRESETS[0].root)
  );
  const [maximizedPanel, setMaximizedPanel] = useState<PanelId | null>(null);

  const [telemetryEvents, setTelemetryEvents] = useState<TelemetryEvent[]>(() => [
    {
      id: makeId('evt'),
      schemaVersion: TELEMETRY_SCHEMA_VERSION,
      sessionId: 'bootstrap',
      arena: 'studio',
      eventType: 'layout_changed',
      mistakeTags: [],
      payload: {
        presetId: LAYOUT_PRESETS[0].id,
        panelCount: countPanels(LAYOUT_PRESETS[0].root),
      },
      createdAt: new Date().toISOString(),
    },
  ]);

  const [workerStatus, setWorkerStatus] = useState<WorkerStatus>('idle');
  const [workerMessage, setWorkerMessage] = useState<string>('Python WebAssembly idle');
  const [isRunningCode, setIsRunningCode] = useState<boolean>(false);
  const [lastRun, setLastRun] = useState<ExecutionRunResult | null>(null);
  const [runHistory, setRunHistory] = useState<ExecutionRunResult[]>([]);

  const [flightSnapshots, setFlightSnapshots] = useState<FlightSnapshot[]>(() => [
    {
      id: makeId('snap'),
      timestamp: new Date().toISOString(),
      label: 'Initial starter workspace',
      eventType: 'init',
      activeFilePath: 'src/main.py',
      changedFilePath: 'src/main.py',
      files: toPlainFileMap(INITIAL_VIRTUAL_FILES),
      folders: [...INITIAL_FOLDERS],
    },
  ]);

  // Arenas 1, 2 & 3 State
  const [arenaMode, setArenaModeState] = useState<ArenaMode>('studio');
  const [activeChallenge, setActiveChallenge] = useState<ArenaChallenge | null>(null);
  const [preflightReport, setPreflightReport] = useState<PreflightGateReport | null>(null);
  const [arenaScore, setArenaScore] = useState<ArenaScoreBreakdown | null>(null);
  const [activeGuardrailChallenge, setActiveGuardrailChallenge] =
    useState<GuardrailChallenge | null>(null);
  const [guardrailPreflight, setGuardrailPreflight] =
    useState<GuardrailPreflightReport | null>(null);
  const [guardrailAuditScore, setGuardrailAuditScore] =
    useState<GuardrailAuditScore | null>(null);
  const [arenaAttempts, setArenaAttempts] = useState<number>(0);
  const [isGeneratingArena, setIsGeneratingArena] = useState<boolean>(false);
  const [generationStage, setGenerationStage] = useState<string>('');
  const [generationNotice, setGenerationNotice] = useState<string | null>(null);

  // Unified 3-Arena Open-Ended Curriculum State
  const [curricula, setCurricula] = useState<CurriculaMap>(() => loadStoredCurricula());
  const [activeCurriculumNodeId, setActiveCurriculumNodeId] = useState<string | null>(null);
  const [isBuildingCurriculum, setIsBuildingCurriculum] = useState<boolean>(false);
  const [curriculumGuardrailFeedback, setCurriculumGuardrailFeedback] =
    useState<CurriculumGuardrailFeedback | null>(null);

  // Autonomous Monitor & Adaptive Prompt Rulebook State
  const [adaptiveRulesByArena, setAdaptiveRulesByArena] = useState<
    Record<CurriculumArena, AdaptivePromptRule[]>
  >(() => ({
    arena_1_bare_metal: getArenaAdaptiveRules('arena_1_bare_metal'),
    arena_2_hallucination_lab: getArenaAdaptiveRules('arena_2_hallucination_lab'),
    arena_3_guardrails: getArenaAdaptiveRules('arena_3_guardrails'),
  }));
  const [lastMonitorHealing, setLastMonitorHealing] =
    useState<MonitorHealingNotice | null>(null);

  // Stage 7: Signed Integrity Ledger & Supabase Cloud Sync State
  const supabaseConfigured = useMemo(() => isSupabaseConfigured(), []);
  const [receipts, setReceipts] = useState<IntegrityReceipt[]>(() => loadLocalReceipts());
  const [isSigningReceipt, setIsSigningReceipt] = useState<boolean>(false);
  const [learnerHandle, setLearnerHandleState] = useState<string>(() => {
    return window.localStorage.getItem(LEARNER_HANDLE_KEY) || 'nikash-engineer';
  });
  const [cloudUser, setCloudUser] = useState<CloudSessionUser | null>(() =>
    loadStoredCloudSession()
  );
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>(() => {
    if (!isSupabaseConfigured()) return 'unconfigured';
    return loadStoredCloudSession() ? 'synced' : 'signed_out';
  });
  const [cloudSyncMessage, setCloudSyncMessage] = useState<string>(() => {
    if (!isSupabaseConfigured()) {
      return 'Local browser ledger active. Add VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY to enable $0 cloud sync.';
    }
    const existing = loadStoredCloudSession();
    return existing
      ? `Signed in as ${existing.email} (Supabase Free Tier).`
      : 'Sign in to sync signed receipts and telemetry across devices.';
  });

  const [selectedModel, setSelectedModel] = useState<string>('auto');
  const [byok, setByokState] = useState<ByokConfig>(DEFAULT_BYOK);
  const [toast, setToast] = useState<ToastNotice | null>(null);

  // Dual-Layer Token Budget & Cooldown Governor
  const isByokActive = byok.enabled && byok.apiKey.trim().length > 0;
  const [tokenBudget, setTokenBudget] = useState<TokenBudgetSnapshot>(() =>
    getTokenBudgetSnapshot(false)
  );

  useEffect(() => {
    setTokenBudget(getTokenBudgetSnapshot(isByokActive));
  }, [isByokActive]);

  useEffect(() => {
    if (isByokActive) return;
    if (tokenBudget.cooldownRemainingSec <= 0 && tokenBudget.tokensLastMinute <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setTokenBudget(getTokenBudgetSnapshot(false));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isByokActive, tokenBudget.cooldownRemainingSec, tokenBudget.tokensLastMinute]);

  const filesRef = useRef<Record<string, VirtualFile>>(files);
  const foldersRef = useRef<string[]>(folders);
  const activeFilePathRef = useRef<string | null>(activeFilePath);
  const arenaModeRef = useRef<ArenaMode>(arenaMode);
  const arenaAttemptsRef = useRef<number>(arenaAttempts);
  const receiptsRef = useRef<IntegrityReceipt[]>(receipts);
  const telemetryEventsRef = useRef<TelemetryEvent[]>(telemetryEvents);
  const lastRunRef = useRef<ExecutionRunResult | null>(lastRun);
  const curriculaRef = useRef<CurriculaMap>(curricula);
  const activeCurriculumNodeIdRef = useRef<string | null>(activeCurriculumNodeId);

  const hiddenTestFilesRef = useRef<Record<string, string>>({});
  const testSuiteHashRef = useRef<string | null>(null);

  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  useEffect(() => {
    foldersRef.current = folders;
  }, [folders]);

  useEffect(() => {
    activeFilePathRef.current = activeFilePath;
  }, [activeFilePath]);

  useEffect(() => {
    arenaModeRef.current = arenaMode;
  }, [arenaMode]);

  useEffect(() => {
    arenaAttemptsRef.current = arenaAttempts;
  }, [arenaAttempts]);

  useEffect(() => {
    receiptsRef.current = receipts;
    saveLocalReceipts(receipts);
  }, [receipts]);

  useEffect(() => {
    telemetryEventsRef.current = telemetryEvents;
  }, [telemetryEvents]);

  useEffect(() => {
    lastRunRef.current = lastRun;
  }, [lastRun]);

  useEffect(() => {
    curriculaRef.current = curricula;
    saveStoredCurricula(curricula);
  }, [curricula]);

  useEffect(() => {
    activeCurriculumNodeIdRef.current = activeCurriculumNodeId;
  }, [activeCurriculumNodeId]);

  const lastCommittedContentRef = useRef<Record<string, string>>(
    toPlainFileMap(INITIAL_VIRTUAL_FILES)
  );
  const diffTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    const unsubscribe = pyodideManager.subscribeStatus((status, message) => {
      setWorkerStatus(status);
      setWorkerMessage(message);
    });
    pyodideManager.warmup();
    return unsubscribe;
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      window.localStorage.setItem('openforge_theme', 'dark');
    } else {
      root.classList.remove('dark');
      window.localStorage.setItem('openforge_theme', 'light');
    }
  }, [darkMode]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const timers = diffTimersRef.current;
    return () => {
      Object.values(timers).forEach((timerId) => window.clearTimeout(timerId));
    };
  }, []);

  const pushToast = useCallback((tone: ToastNotice['tone'], text: string) => {
    setToast({ id: Date.now(), tone, text });
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  // The BYOK dialog opens when a feature needs the learner's own key, not on Studio entry.
  const [byokPromptOpen, setByokPromptOpen] = useState<boolean>(false);
  const openByokPrompt = useCallback(() => setByokPromptOpen(true), []);
  const closeByokPrompt = useCallback(() => setByokPromptOpen(false), []);

  // For features the server only serves with the learner's key (BYOK_REQUIRED).
  // Returns true when a key is connected; otherwise opens the BYOK dialog.
  const requireAiKey = useCallback((): boolean => {
    if (isByokActive) return true;
    setByokPromptOpen(true);
    return false;
  }, [isByokActive]);

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => !prev);
  }, []);

  const deleteAdaptiveRule = useCallback((arena: CurriculumArena, ruleId: string) => {
    const updated = removeAdaptiveRule(arena, ruleId);
    setAdaptiveRulesByArena((prev) => ({ ...prev, [arena]: updated }));
  }, []);

  const resetAdaptiveRules = useCallback(
    (arena: CurriculumArena) => {
      clearArenaAdaptiveRules(arena);
      setAdaptiveRulesByArena((prev) => ({ ...prev, [arena]: [] }));
      pushToast('warn', 'Cleared learned Monitor directives for this arena.');
    },
    [pushToast]
  );

  const setLearnerHandle = useCallback((handle: string) => {
    const cleaned = handle.slice(0, 64);
    setLearnerHandleState(cleaned);
    window.localStorage.setItem(LEARNER_HANDLE_KEY, cleaned);
  }, []);

  const recordTelemetry = useCallback(
    (event: RecordableTelemetry) => {
      const fullEvent: TelemetryEvent = {
        ...event,
        id: makeId('evt'),
        schemaVersion: TELEMETRY_SCHEMA_VERSION,
        sessionId,
        createdAt: new Date().toISOString(),
      };
      setTelemetryEvents((prev) => [fullEvent, ...prev].slice(0, MAX_TELEMETRY_EVENTS));
    },
    [sessionId]
  );

  const pushFlightSnapshot = useCallback(
    (snapshot: Omit<FlightSnapshot, 'id' | 'timestamp'>) => {
      const entry: FlightSnapshot = {
        ...snapshot,
        id: makeId('snap'),
        timestamp: new Date().toISOString(),
      };
      setFlightSnapshots((prev) => [...prev, entry].slice(-MAX_FLIGHT_SNAPSHOTS));
    },
    []
  );

  const clearTelemetry = useCallback(() => {
    setTelemetryEvents([]);
    pushToast('warn', 'Local telemetry buffer cleared.');
  }, [pushToast]);

  const selectFile = useCallback(
    (path: string) => {
      if (!filesRef.current[path]) return;
      activeFilePathRef.current = path;
      setActiveFilePath(path);
      recordTelemetry({
        arena: arenaModeRef.current,
        eventType: 'file_opened',
        filePath: path,
        mistakeTags: [],
        payload: { nodeType: 'file' },
      });
    },
    [recordTelemetry]
  );

  const updateFileContent = useCallback(
    (path: string, nextContent: string) => {
      if (arenaModeRef.current !== 'studio' && isLockedTestPath(path)) {
        return;
      }
      const current = filesRef.current[path];
      if (!current || current.content === nextContent) return;

      const updatedFile: VirtualFile = {
        ...current,
        content: nextContent,
        dirty: true,
        updatedAt: new Date().toISOString(),
      };

      filesRef.current = {
        ...filesRef.current,
        [path]: updatedFile,
      };

      setFiles((prev) => {
        const existing = prev[path];
        if (!existing || existing.content === nextContent) return prev;
        return {
          ...prev,
          [path]: updatedFile,
        };
      });

      const existingTimer = diffTimersRef.current[path];
      if (existingTimer) {
        window.clearTimeout(existingTimer);
      }

      diffTimersRef.current[path] = window.setTimeout(() => {
        const baseline = lastCommittedContentRef.current[path] ?? '';
        if (baseline === nextContent) return;
        const diff = computeEditDiff(baseline, nextContent);
        lastCommittedContentRef.current[path] = nextContent;

        recordTelemetry({
          arena: arenaModeRef.current,
          eventType: 'edit_diff',
          filePath: path,
          mistakeTags: [],
          payload: diff,
        });

        const plainFiles = toPlainFileMap(filesRef.current);
        plainFiles[path] = nextContent;
        pushFlightSnapshot({
          label: `Edited ${path} (+${diff.addedLines}/-${diff.removedLines})`,
          eventType: 'edit_diff',
          activeFilePath: path,
          changedFilePath: path,
          files: plainFiles,
          folders: [...foldersRef.current],
        });
      }, 650);
    },
    [recordTelemetry, pushFlightSnapshot]
  );

  const createFile = useCallback(
    (rawPath: string, initialContent?: string): ActionResult => {
      const check = sanitizePath(rawPath);
      if (!check.valid) return { ok: false, error: check.error };
      const normalized = check.normalized;

      
      if (arenaModeRef.current !== 'studio' && (isLockedTestPath(normalized) || isHiddenTestPath(normalized))) {
        return { ok: false, error: 'Test files are locked during Arena missions.' };
      }

      if (filesRef.current[normalized]) {
        return { ok: false, error: `File "${normalized}" already exists.` };
      }
      if (foldersRef.current.includes(normalized)) {
        return { ok: false, error: `A folder named "${normalized}" already exists.` };
      }

      const language = inferLanguage(normalized);
      const starter =
        initialContent ??
        (language === 'python'
          ? `"""${normalized}"""\n\n\ndef solve() -> None:\n    pass\n`
          : '');

      const ancestors = collectAncestorFolders(normalized);
      const nextFolders =
        ancestors.length > 0
          ? Array.from(new Set([...foldersRef.current, ...ancestors])).sort()
          : [...foldersRef.current];

      if (ancestors.length > 0) {
        foldersRef.current = nextFolders;
        setFolders(nextFolders);
      }

      const now = new Date().toISOString();
      const nextFile: VirtualFile = {
        path: normalized,
        content: starter,
        language,
        dirty: false,
        updatedAt: now,
      };

      filesRef.current = {
        ...filesRef.current,
        [normalized]: nextFile,
      };
      setFiles((prev) => ({
        ...prev,
        [normalized]: nextFile,
      }));
      lastCommittedContentRef.current[normalized] = starter;
      activeFilePathRef.current = normalized;
      setActiveFilePath(normalized);

      recordTelemetry({
        arena: arenaModeRef.current,
        eventType: 'file_created',
        filePath: normalized,
        mistakeTags: [],
        payload: { nodeType: 'file' },
      });

      const plainFiles = toPlainFileMap(filesRef.current);
      pushFlightSnapshot({
        label: `Created ${normalized}`,
        eventType: 'file_created',
        activeFilePath: normalized,
        changedFilePath: normalized,
        files: plainFiles,
        folders: nextFolders,
      });

      pushToast('pass', `Created ${normalized}`);
      return { ok: true };
    },
    [recordTelemetry, pushFlightSnapshot, pushToast]
  );

  const createFolder = useCallback(
    (rawPath: string): ActionResult => {
      const check = sanitizePath(rawPath);
      if (!check.valid) return { ok: false, error: check.error };
      const normalized = check.normalized;

      if (foldersRef.current.includes(normalized) || filesRef.current[normalized]) {
        return { ok: false, error: `Path "${normalized}" already exists.` };
      }

      const ancestors = collectAncestorFolders(normalized);
      const nextFolders = Array.from(
        new Set([...foldersRef.current, ...ancestors, normalized])
      ).sort();
      foldersRef.current = nextFolders;
      setFolders(nextFolders);

      recordTelemetry({
        arena: arenaModeRef.current,
        eventType: 'file_created',
        filePath: normalized,
        mistakeTags: [],
        payload: { nodeType: 'folder' },
      });

      pushFlightSnapshot({
        label: `Created folder ${normalized}/`,
        eventType: 'file_created',
        activeFilePath: activeFilePathRef.current,
        files: toPlainFileMap(filesRef.current),
        folders: nextFolders,
      });

      pushToast('pass', `Created folder ${normalized}/`);
      return { ok: true };
    },
    [recordTelemetry, pushFlightSnapshot, pushToast]
  );

  const renameNode = useCallback(
    (oldPath: string, rawNewPath: string, nodeType: 'file' | 'folder'): ActionResult => {
      const check = sanitizePath(rawNewPath);
      if (!check.valid) return { ok: false, error: check.error };
      const newPath = check.normalized;
      if (newPath === oldPath) return { ok: true };

      if (
        arenaModeRef.current !== 'studio' &&
        (isLockedTestPath(oldPath) || isLockedTestPath(newPath) || oldPath === 'tests')
      ) {
        return { ok: false, error: 'Test files and the tests/ folder are locked during Arena missions.' };
      }

      const currentFiles = filesRef.current;
      const currentFolders = foldersRef.current;
      let nextFolders = [...currentFolders];
      let nextActive = activeFilePathRef.current;
      const nextPlainFiles = toPlainFileMap(currentFiles);

      if (nodeType === 'file') {
        if (!currentFiles[oldPath]) return { ok: false, error: 'Source file not found.' };
        if (currentFiles[newPath] || currentFolders.includes(newPath)) {
          return { ok: false, error: `Target "${newPath}" already exists.` };
        }

        const existing = currentFiles[oldPath];
        const ancestors = collectAncestorFolders(newPath);
        if (ancestors.length > 0) {
          nextFolders = Array.from(new Set([...currentFolders, ...ancestors])).sort();
          foldersRef.current = nextFolders;
          setFolders(nextFolders);
        }

        const nextFilesMap: Record<string, VirtualFile> = { ...currentFiles };
        delete nextFilesMap[oldPath];
        nextFilesMap[newPath] = {
          ...existing,
          path: newPath,
          language: inferLanguage(newPath),
          updatedAt: new Date().toISOString(),
        };
        filesRef.current = nextFilesMap;
        setFiles(nextFilesMap);

        delete nextPlainFiles[oldPath];
        nextPlainFiles[newPath] = existing.content;
        lastCommittedContentRef.current[newPath] =
          lastCommittedContentRef.current[oldPath] ?? existing.content;
        delete lastCommittedContentRef.current[oldPath];

        if (activeFilePathRef.current === oldPath) {
          nextActive = newPath;
          activeFilePathRef.current = newPath;
          setActiveFilePath(newPath);
        }
      } else {
        if (currentFolders.includes(newPath) || currentFiles[newPath]) {
          return { ok: false, error: `Target "${newPath}" already exists.` };
        }
        const prefix = `${oldPath}/`;
        const ancestors = collectAncestorFolders(newPath);
        const renamedFolders = currentFolders.map((folder) => {
          if (folder === oldPath) return newPath;
          if (folder.startsWith(prefix)) return `${newPath}/${folder.slice(prefix.length)}`;
          return folder;
        });
        nextFolders = Array.from(new Set([...renamedFolders, ...ancestors])).sort();
        foldersRef.current = nextFolders;
        setFolders(nextFolders);

        const nextFilesMap: Record<string, VirtualFile> = {};
        for (const [path, file] of Object.entries(currentFiles)) {
          if (path.startsWith(prefix)) {
            const updatedPath = `${newPath}/${path.slice(prefix.length)}`;
            nextFilesMap[updatedPath] = {
              ...file,
              path: updatedPath,
              updatedAt: new Date().toISOString(),
            };
            lastCommittedContentRef.current[updatedPath] =
              lastCommittedContentRef.current[path] ?? file.content;
            delete lastCommittedContentRef.current[path];
          } else {
            nextFilesMap[path] = file;
          }
        }
        filesRef.current = nextFilesMap;
        setFiles(nextFilesMap);

        for (const path of Object.keys(nextPlainFiles)) {
          if (path.startsWith(prefix)) {
            const updatedPath = `${newPath}/${path.slice(prefix.length)}`;
            nextPlainFiles[updatedPath] = nextPlainFiles[path];
            delete nextPlainFiles[path];
          }
        }

        if (activeFilePathRef.current && activeFilePathRef.current.startsWith(prefix)) {
          nextActive = `${newPath}/${activeFilePathRef.current.slice(prefix.length)}`;
          activeFilePathRef.current = nextActive;
          setActiveFilePath(nextActive);
        }
      }

      recordTelemetry({
        arena: arenaModeRef.current,
        eventType: 'file_renamed',
        filePath: newPath,
        mistakeTags: [],
        payload: { nodeType, previousPath: oldPath },
      });

      pushFlightSnapshot({
        label: `Renamed ${oldPath} to ${newPath}`,
        eventType: 'file_renamed',
        activeFilePath: nextActive,
        changedFilePath: nodeType === 'file' ? newPath : undefined,
        files: nextPlainFiles,
        folders: nextFolders,
      });

      pushToast('pass', `Renamed to ${newPath}`);
      return { ok: true };
    },
    [recordTelemetry, pushFlightSnapshot, pushToast]
  );

  const deleteNode = useCallback(
    (targetPath: string, nodeType: 'file' | 'folder') => {
      if (
        arenaModeRef.current !== 'studio' &&
        (isLockedTestPath(targetPath) || targetPath === 'tests')
      ) {
        pushToast('warn', 'Test files are locked during Arena missions.');
        return;
      }
      const currentFiles = filesRef.current;
      const currentFolders = foldersRef.current;
      let nextFolders = [...currentFolders];
      let nextActive = activeFilePathRef.current;
      const nextPlainFiles = toPlainFileMap(currentFiles);

      if (nodeType === 'file') {
        const nextFilesMap = { ...currentFiles };
        delete nextFilesMap[targetPath];
        filesRef.current = nextFilesMap;
        setFiles(nextFilesMap);
        delete nextPlainFiles[targetPath];
        delete lastCommittedContentRef.current[targetPath];

        if (activeFilePathRef.current === targetPath) {
          const remaining = Object.keys(nextPlainFiles).sort();
          nextActive = remaining[0] ?? null;
          activeFilePathRef.current = nextActive;
          setActiveFilePath(nextActive);
        }
      } else {
        const prefix = `${targetPath}/`;
        nextFolders = currentFolders.filter(
          (folder) => folder !== targetPath && !folder.startsWith(prefix)
        );
        foldersRef.current = nextFolders;
        setFolders(nextFolders);

        const nextFilesMap: Record<string, VirtualFile> = {};
        for (const [path, file] of Object.entries(currentFiles)) {
          if (!path.startsWith(prefix)) {
            nextFilesMap[path] = file;
          } else {
            delete lastCommittedContentRef.current[path];
          }
        }
        filesRef.current = nextFilesMap;
        setFiles(nextFilesMap);

        for (const path of Object.keys(nextPlainFiles)) {
          if (path.startsWith(prefix)) {
            delete nextPlainFiles[path];
          }
        }

        if (activeFilePathRef.current && activeFilePathRef.current.startsWith(prefix)) {
          const remaining = Object.keys(nextPlainFiles).sort();
          nextActive = remaining[0] ?? null;
          activeFilePathRef.current = nextActive;
          setActiveFilePath(nextActive);
        }
      }

      recordTelemetry({
        arena: arenaModeRef.current,
        eventType: 'file_deleted',
        filePath: targetPath,
        mistakeTags: [],
        payload: { nodeType },
      });

      pushFlightSnapshot({
        label: `Deleted ${targetPath}`,
        eventType: 'file_deleted',
        activeFilePath: nextActive,
        changedFilePath: targetPath,
        files: nextPlainFiles,
        folders: nextFolders,
      });

      pushToast('warn', `Deleted ${targetPath}`);
    },
    [recordTelemetry, pushFlightSnapshot, pushToast]
  );

  const setLayoutPreset = useCallback(
    (presetId: string) => {
      const preset = LAYOUT_PRESETS.find((item) => item.id === presetId);
      if (!preset) return;
      const cloned = cloneLayoutNode(preset.root);
      setLayoutPresetId(preset.id);
      setLayout(cloned);
      setMaximizedPanel(null);
      recordTelemetry({
        arena: arenaModeRef.current,
        eventType: 'layout_changed',
        mistakeTags: [],
        payload: {
          presetId: preset.id,
          panelCount: countPanels(cloned),
        },
      });
      pushToast('pass', `Switched layout to ${preset.name}`);
    },
    [recordTelemetry, pushToast]
  );

  const updateSplitSizes = useCallback((splitId: string, sizes: number[]) => {
    setLayout((prev) => updateSplitInTree(prev, splitId, sizes));
  }, []);

  const setActiveTab = useCallback((tabsNodeId: string, panelId: PanelId) => {
    setLayout((prev) => updateTabInTree(prev, tabsNodeId, panelId));
  }, []);

  const focusPanel = useCallback((panelId: PanelId) => {
    setMaximizedPanel((current) => (current && current !== panelId ? null : current));
    setLayout((prev) => focusPanelInTree(prev, panelId));
  }, []);

  const commitRunOutcome = useCallback(
    (
      result: ExecutionRunResult,
      suite: 'all' | TestSuiteKind,
      plainFiles: Record<string, string>,
      snapshotFolders: string[]
    ) => {
      setLastRun(result);
      setRunHistory((prev) => [result, ...prev].slice(0, MAX_RUN_HISTORY));

      const currentArena = arenaModeRef.current;
      const mistakeTags = detectMistakeTags(result, currentArena);
      recordTelemetry({
        arena: currentArena,
        eventType: 'test_run',
        filePath: result.targetFile,
        mistakeTags,
        payload: {
          suite,
          passed: result.mode === 'tests' ? result.passedCount : result.ok ? 1 : 0,
          failed: result.mode === 'tests' ? result.failedCount : result.ok ? 0 : 1,
          durationMs: result.durationMs,
          timedOut: result.timedOut,
        },
      });

      enqueueTelemetryEvent({
        arena: currentArena,
        eventType: 'test_run',
        difficulty: 'medium',
        passed:
          result.mode === 'tests'
            ? result.failedCount === 0 && result.passedCount > 0
            : Boolean(result.ok),
        latencyMs: Math.round(result.durationMs || 0),
        mistakeTags: mistakeTags.map(String),
        payload: {
          suite,
          passedCount: result.passedCount,
          failedCount: result.failedCount,
          timedOut: result.timedOut,
          targetFile: result.targetFile,
        },
      });

      const snapshotLabel = result.timedOut
        ? 'Kill Switch triggered (5.0s timeout)'
        : result.killedManually
        ? 'Execution stopped manually'
        : result.mode === 'file'
        ? `Ran ${result.targetFile ?? 'file'} (${result.ok ? 'OK' : 'Error'})`
        : `Tests: ${result.passedCount}/${result.passedCount + result.failedCount} passed`;

      pushFlightSnapshot({
        label: snapshotLabel,
        eventType: 'test_run',
        activeFilePath: activeFilePathRef.current,
        changedFilePath: result.targetFile ?? activeFilePathRef.current ?? undefined,
        files: plainFiles,
        folders: snapshotFolders,
        testSummary: {
          passed: result.mode === 'tests' ? result.passedCount : result.ok ? 1 : 0,
          failed: result.mode === 'tests' ? result.failedCount : result.ok ? 0 : 1,
          timedOut: result.timedOut,
          mode: result.mode,
        },
      });

      if (result.timedOut) {
        pushToast('warn', 'Kill Switch: terminated infinite loop at 5.0s and respawned worker.');
      } else if (result.killedManually) {
        pushToast('warn', 'Execution stopped and sandbox reset.');
      } else if (result.ok) {
        pushToast(
          'pass',
          result.mode === 'tests'
            ? `All ${result.passedCount} tests passed in ${result.durationMs} ms.`
            : `Ran ${result.targetFile ?? 'file'} cleanly in ${result.durationMs} ms.`
        );
      } else {
        pushToast(
          'fail',
          result.mode === 'tests'
            ? `${result.failedCount} test(s) failed — inspect tracebacks.`
            : `Execution error in ${result.targetFile ?? 'Python file'}.`
        );
      }
    },
    [recordTelemetry, pushFlightSnapshot, pushToast]
  );

  const runTests = useCallback(
    async (suiteFilter: 'all' | TestSuiteKind = 'all'): Promise<ExecutionRunResult> => {
      focusPanel('test-runner');
      setIsRunningCode(true);
      const visiblePlainFiles = toPlainFileMap(filesRef.current);
      const currentFolders = [...foldersRef.current];

      const includeHidden = suiteFilter !== 'train';
      const filesForWorker = includeHidden
        ? { ...visiblePlainFiles, ...hiddenTestFilesRef.current }
        : visiblePlainFiles;

      const foldersForWorker =
        includeHidden && Object.keys(hiddenTestFilesRef.current).length > 0
          ? Array.from(new Set([...currentFolders, 'tests'])).sort()
          : currentFolders;

      try {
        const result = await pyodideManager.run({
          mode: 'tests',
          files: filesForWorker,
          folders: foldersForWorker,
          suiteFilter,
        });
        // Snapshot only visible files so hidden tests never leak into Flight Recorder
        commitRunOutcome(result, suiteFilter, visiblePlainFiles, currentFolders);
        return result;
      } finally {
        setIsRunningCode(false);
      }
    },
    [focusPanel, commitRunOutcome]
  );

  const runActiveFile = useCallback(async (): Promise<ExecutionRunResult | null> => {
    const targetPath = activeFilePathRef.current;
    if (!targetPath || !filesRef.current[targetPath]) {
      pushToast('warn', 'Select a Python (.py) file first to execute it.');
      return null;
    }
    if (!targetPath.toLowerCase().endsWith('.py')) {
      pushToast('warn', `Cannot execute ${targetPath} — select a .py file.`);
      return null;
    }

    focusPanel('test-runner');
    setIsRunningCode(true);
    const plainFiles = toPlainFileMap(filesRef.current);
    const currentFolders = [...foldersRef.current];

    try {
      const result = await pyodideManager.run({
        mode: 'file',
        files: plainFiles,
        folders: currentFolders,
        entryFile: targetPath,
      });
      commitRunOutcome(result, 'all', plainFiles, currentFolders);
      return result;
    } finally {
      setIsRunningCode(false);
    }
  }, [focusPanel, commitRunOutcome, pushToast]);

  const killExecution = useCallback(() => {
    pyodideManager.killActiveRun('manual');
    setIsRunningCode(false);
  }, []);

  const restoreFlightSnapshot = useCallback(
    (snapshotId: string) => {
      const target = flightSnapshots.find((snap) => snap.id === snapshotId);
      if (!target) return;

      Object.values(diffTimersRef.current).forEach((timerId) => window.clearTimeout(timerId));
      diffTimersRef.current = {};

      const now = new Date().toISOString();
      const restoredFiles: Record<string, VirtualFile> = {};
      for (const [path, content] of Object.entries(target.files)) {
        restoredFiles[path] = {
          path,
          content,
          language: inferLanguage(path),
          dirty: true,
          updatedAt: now,
        };
      }

      lastCommittedContentRef.current = { ...target.files };
      filesRef.current = restoredFiles;
      foldersRef.current = [...target.folders];
      setFiles(restoredFiles);
      setFolders([...target.folders]);

      const nextActive =
        target.activeFilePath && restoredFiles[target.activeFilePath]
          ? target.activeFilePath
          : Object.keys(restoredFiles).sort()[0] ?? null;
      activeFilePathRef.current = nextActive;
      setActiveFilePath(nextActive);

      recordTelemetry({
        arena: arenaModeRef.current,
        eventType: 'edit_diff',
        filePath: nextActive ?? undefined,
        mistakeTags: [],
        payload: {
          charsBefore: 0,
          charsAfter: nextActive ? (restoredFiles[nextActive]?.content.length ?? 0) : 0,
          lineDelta: 0,
          addedLines: 0,
          removedLines: 0,
          preview: `Restored Flight Recorder snapshot: ${target.label}`,
        },
      });

      pushToast('pass', `Restored workspace to "${target.label}".`);
    },
    [flightSnapshots, recordTelemetry, pushToast]
  );

  const mountMissionFiles = useCallback(
    (
      arena: CurriculumArena,
      title: string,
      missionId: string,
      entryFile: string,
      missionFiles: Record<string, string>,
      missionFolders: string[],
      source: 'live_ai' | 'fallback_bank',
      preflightPassed: boolean
    ) => {
      Object.values(diffTimersRef.current).forEach((timerId) => window.clearTimeout(timerId));
      diffTimersRef.current = {};

      const { visibleFiles, visibleFolders, hiddenTestFiles, allTestFiles } =
        partitionMissionFilesSync(missionFiles, missionFolders);

      hiddenTestFilesRef.current = hiddenTestFiles;
      testSuiteHashRef.current = null;
      void computeTestSuiteHash(allTestFiles).then((hash) => {
        testSuiteHashRef.current = hash;
      });

      const now = new Date().toISOString();
      const nextFiles: Record<string, VirtualFile> = {};
      for (const [path, content] of Object.entries(visibleFiles)) {
        nextFiles[path] = {
          path,
          content,
          language: inferLanguage(path),
          dirty: false,
          updatedAt: now,
        };
      }

      const nextFolders = Array.from(
        new Set([
          ...visibleFolders,
          ...Object.keys(visibleFiles).flatMap(collectAncestorFolders),
        ])
      ).sort();

      const entryPath = nextFiles[entryFile]
        ? entryFile
        : Object.keys(nextFiles).sort()[0] ?? null;

      lastCommittedContentRef.current = { ...visibleFiles };
      filesRef.current = nextFiles;
      foldersRef.current = nextFolders;
      activeFilePathRef.current = entryPath;
      arenaModeRef.current = arena;
      arenaAttemptsRef.current = 0;

      setFiles(nextFiles);
      setFolders(nextFolders);
      setActiveFilePath(entryPath);
      setArenaModeState(arena);
      setArenaAttempts(0);
      setLastRun(null);

      setFlightSnapshots([
        {
          id: makeId('snap'),
          timestamp: now,
          label: `Mission Start: ${title}`,
          eventType: 'init',
          activeFilePath: entryPath,
          changedFilePath: entryPath ?? undefined,
          files: { ...visibleFiles },
          folders: nextFolders,
        },
      ]);

      recordTelemetry({
        arena,
        eventType: 'file_opened',
        filePath: entryPath ?? undefined,
        mistakeTags: [],
        payload: {
          nodeType: 'file',
          challengeId: missionId,
          source,
          preflightPassed,
        },
      });
    },
    [recordTelemetry]
  );

  const loadChallengeWorkspace = useCallback(
    (challenge: ArenaChallenge, report: PreflightGateReport) => {
      mountMissionFiles(
        challenge.arena,
        challenge.title,
        challenge.id,
        challenge.entryFile,
        challenge.files,
        challenge.folders,
        challenge.source,
        report.passed
      );
      setActiveChallenge(challenge);
      setPreflightReport(report);
      setArenaScore(null);
      setActiveGuardrailChallenge(null);
      setGuardrailPreflight(null);
      setGuardrailAuditScore(null);
    },
    [mountMissionFiles]
  );

  const loadGuardrailWorkspace = useCallback(
    (challenge: GuardrailChallenge, report: GuardrailPreflightReport) => {
      mountMissionFiles(
        'arena_3_guardrails',
        challenge.title,
        challenge.id,
        challenge.entryFile,
        challenge.files,
        challenge.folders,
        challenge.source,
        report.passed
      );
      setActiveGuardrailChallenge(challenge);
      setGuardrailPreflight(report);
      setGuardrailAuditScore(null);
      setActiveChallenge(null);
      setPreflightReport(null);
      setArenaScore(null);
    },
    [mountMissionFiles]
  );

  const buildByokHeaders = useCallback((): Record<string, string> => {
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
    return headers;
  }, [byok]);

  const recordCurriculumNodeOutcome = useCallback(
    (
      arena: CurriculumArena,
      nodeId: string | null,
      score: number,
      grade: 'S' | 'A' | 'B' | 'C' | 'F',
      passedAll: boolean,
      challengeTitle: string
    ) => {
      if (!nodeId) return;
      setCurricula((prev) => {
        const curr = prev[arena];
        if (!curr) return prev;
        const nextNodes = curr.nodes.map((node) => {
          if (node.id !== nodeId) return node;
          const prevBest = node.bestScore ?? -1;
          const improved = score >= prevBest;
          const nextTitles =
            challengeTitle && !node.completedTitles.includes(challengeTitle)
              ? [...node.completedTitles, challengeTitle].slice(-12)
              : node.completedTitles;
          return {
            ...node,
            attempts: node.attempts + 1,
            bestScore: improved ? score : node.bestScore,
            bestGrade: improved ? grade : node.bestGrade,
            status:
              passedAll || node.status === 'mastered'
                ? ('mastered' as const)
                : ('in_progress' as const),
            completedTitles: nextTitles,
          };
        });
        return {
          ...prev,
          [arena]: {
            ...curr,
            nodes: nextNodes,
            updatedAt: new Date().toISOString(),
          },
        };
      });
    },
    []
  );

  const requestArenaDraft = useCallback(
    async (
      arena: 'arena_1_bare_metal' | 'arena_2_hallucination_lab',
      topic: string,
      difficulty: ArenaDifficulty,
      curriculumContext?: CurriculumGenerateContext,
      repairContext?: { previousDraft: GeneratedApiDraft; gateError: string }
    ): Promise<ArenaGenerateApiResponse> => {
      try {
        setTokenBudget(recordClientTokenUsage('arena_generate', isByokActive));
        const response = await tracedFetch('/api/arena-generate', {
          surface: arena,
          method: 'POST',
          headers: buildByokHeaders(),
          body: JSON.stringify({
            arena,
            topic,
            difficulty,
            modelId: selectedModel,
            curriculumContext,
            adaptiveRules: getAdaptiveRuleStrings(arena),
            repairContext,
          }),
        });

        const payload = (await response.json()) as ArenaGenerateApiResponse;
        if (response.status === 429 && !payload.ok) {
          setTokenBudget(applyServerRetryAfter(payload.retryAfterSec ?? 15, isByokActive));
        }

        if (payload.ok) {
          recordTelemetry({
            arena,
            eventType: 'ai_relay_call',
            filePath: payload.challenge.entryFile,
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
        } else {
          recordTelemetry({
            arena,
            eventType: 'ai_relay_call',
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
        }
        return payload;
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Network error contacting /api/arena-generate.',
        };
      }
    },
    [buildByokHeaders, byok, isByokActive, selectedModel, recordTelemetry]
  );

  const requestGuardrailDraft = useCallback(
    async (
      topic: string,
      difficulty: ArenaDifficulty,
      curriculumContext?: CurriculumGenerateContext,
      repairContext?: { previousDraft: GeneratedGuardrailApiDraft; gateError: string }
    ): Promise<GuardrailGenerateApiResponse> => {
      try {
        setTokenBudget(recordClientTokenUsage('guardrail_generate', isByokActive));
        const response = await tracedFetch('/api/guardrail-generate', {
          surface: 'arena_3_guardrails',
          method: 'POST',
          headers: buildByokHeaders(),
          body: JSON.stringify({
            topic,
            difficulty,
            modelId: selectedModel,
            curriculumContext,
            adaptiveRules: getAdaptiveRuleStrings('arena_3_guardrails'),
            repairContext,
          }),
        });

        const payload = (await response.json()) as GuardrailGenerateApiResponse;
        if (response.status === 429 && !payload.ok) {
          setTokenBudget(applyServerRetryAfter(payload.retryAfterSec ?? 15, isByokActive));
        }

        if (payload.ok) {
          recordTelemetry({
            arena: 'arena_3_guardrails',
            eventType: 'ai_relay_call',
            filePath: payload.challenge.entryFile,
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
        } else {
          recordTelemetry({
            arena: 'arena_3_guardrails',
            eventType: 'ai_relay_call',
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
        }
        return payload;
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Network error contacting /api/guardrail-generate.',
        };
      }
    },
    [buildByokHeaders, byok, isByokActive, selectedModel, recordTelemetry]
  );

  const requestMonitorPatch = useCallback(
    async (
      arena: CurriculumArena,
      topic: string,
      difficulty: ArenaDifficulty,
      gateError: string,
      currentFiles: Record<string, string>,
      attempt: number
    ): Promise<MonitorApiResponse> => {
      try {
        setTokenBudget(recordClientTokenUsage('arena_monitor', isByokActive));
        const response = await tracedFetch('/api/arena-monitor', {
          surface: arena,
          method: 'POST',
          headers: buildByokHeaders(),
          body: JSON.stringify({
            arena,
            topic,
            difficulty,
            gateError,
            files: currentFiles,
            attempt,
            modelId: selectedModel,
          }),
        });

        const payload = (await response.json()) as MonitorApiResponse;
        if (response.status === 429 && !payload.ok) {
          setTokenBudget(applyServerRetryAfter(payload.retryAfterSec ?? 15, isByokActive));
        }

        recordTelemetry({
          arena,
          eventType: 'ai_relay_call',
          mistakeTags: payload.ok ? [] : ['schema_violation'],
          payload: {
            provider: payload.ok ? payload.provider : selectedModel,
            model: payload.ok ? payload.model : selectedModel,
            keySource: payload.ok
              ? payload.keySource
              : byok.enabled
              ? 'learner_byok'
              : 'trust_pool',
            latencyMs: payload.ok ? payload.latencyMs : 0,
            repaired: true,
            ok: payload.ok,
          },
        });
        return payload;
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Network error contacting /api/arena-monitor.',
        };
      }
    },
    [buildByokHeaders, byok, isByokActive, selectedModel, recordTelemetry]
  );

  const loadFallbackArenaChallenge = useCallback(
    async (
      arena: 'arena_1_bare_metal' | 'arena_2_hallucination_lab',
      topic: string,
      difficulty: ArenaDifficulty
    ): Promise<boolean> => {
      if (isGeneratingArena || isRunningCode) return false;
      setIsGeneratingArena(true);
      setGenerationNotice(null);
      setActiveCurriculumNodeId(null);
      setGenerationStage('Verifying offline fallback mission in Pyodide...');

      try {
        const fallback = pickFallbackChallenge(arena, topic, difficulty);
        const report = await verifyChallengePreflight(fallback, 1);
        loadChallengeWorkspace(fallback, report);
        pushToast('pass', `Loaded built-in challenge: ${fallback.title}`);
        return true;
      } finally {
        setIsGeneratingArena(false);
        setGenerationStage('');
      }
    },
    [isGeneratingArena, isRunningCode, loadChallengeWorkspace, pushToast]
  );

  const generateArenaChallenge = useCallback(
    async (
      arena: 'arena_1_bare_metal' | 'arena_2_hallucination_lab',
      topic: string,
      difficulty: ArenaDifficulty,
      curriculumContext?: CurriculumGenerateContext
    ): Promise<boolean> => {
      if (isGeneratingArena || isRunningCode) return false;

      const budgetCheck = checkClientBudget('arena_generate', isByokActive);
      setTokenBudget(budgetCheck.snapshot);
      if (!budgetCheck.allowed) {
        const msg =
          budgetCheck.reason ||
          `Wait ${budgetCheck.retryAfterSec}s before generating another lab, or click Offline (0 tokens).`;
        setGenerationNotice(msg);
        pushToast('warn', msg);
        return false;
      }

      setIsGeneratingArena(true);
      setGenerationNotice(null);
      setLastMonitorHealing(null);
      setGenerationStage(
        arena === 'arena_1_bare_metal'
          ? `Synthesizing bare-metal problem for "${topic}"...`
          : `Synthesizing multi-folder hallucination lab for "${topic}"...`
      );

      let fallbackReason = 'Upstream AI providers were unavailable.';
      let totalGateAttempts = 0;

      try {
        const firstApi = await requestArenaDraft(arena, topic, difficulty, curriculumContext);
        if (firstApi.ok) {
          let candidate: ArenaChallenge = {
            id: makeId(arena === 'arena_1_bare_metal' ? 'a1' : 'a2'),
            arena,
            title: firstApi.challenge.title,
            topic,
            difficulty,
            brief: firstApi.challenge.brief,
            entryFile: firstApi.challenge.entryFile,
            folders: firstApi.challenge.folders,
            files: firstApi.challenge.files,
            hints: firstApi.challenge.hints,
            bugSymptom: firstApi.challenge.bugSymptom,
            hallucinationCategory: firstApi.challenge.hallucinationCategory,
            source: 'live_ai',
            provider: firstApi.provider,
            model: firstApi.model,
            keySource: firstApi.keySource,
            latencyMs: firstApi.latencyMs,
            repairedByAi: firstApi.repaired,
            repairedByGate: false,
          };

          setGenerationStage('Running Pyodide Pre-Flight Verification Gate...');
          totalGateAttempts = 1;
          let gate = await verifyChallengePreflight(candidate, totalGateAttempts);

          if (gate.passed) {
            loadChallengeWorkspace(candidate, gate);
            pushToast('pass', `Pre-Flight Gate passed — ${candidate.title} ready.`);
            return true;
          }

          fallbackReason = gate.failureReason || gate.summary;

          // Layer 1: Deterministic Zero-Token Browser Healer
          const detHeal = healWorkspaceDeterministically(arena, candidate.files, fallbackReason);
          if (detHeal.healed) {
            setGenerationStage(
              'Layer 1 Auto-Healer patched mechanical syntax/imports — re-verifying...'
            );
            candidate = {
              ...candidate,
              files: detHeal.files,
              repairedByGate: true,
            };
            totalGateAttempts += 1;
            gate = await verifyChallengePreflight(candidate, totalGateAttempts);
            if (gate.passed) {
              setLastMonitorHealing({
                arena,
                passes: 1,
                layer: 'deterministic',
                diagnosis: detHeal.appliedFixes.join('; '),
                timestamp: new Date().toISOString(),
              });
              loadChallengeWorkspace(candidate, gate);
              pushToast('pass', `Auto-healed locally (0 tokens) — ${candidate.title} ready.`);
              return true;
            }
            fallbackReason = gate.failureReason || gate.summary;
          }

          // Layer 2: Autonomous Monitor Agent (bounded to 2 self-healing cycles)
          for (let monitorPass = 1; monitorPass <= 2; monitorPass += 1) {
            setGenerationStage(
              `Autonomous Monitor diagnosing & patching workspace (pass ${monitorPass}/2)...`
            );
            const lineEvidence = extractFailingLineEvidence(fallbackReason, candidate.files);
            const prevError = lineEvidence ? `${fallbackReason}\n\n${lineEvidence}` : fallbackReason;
            const monitorRes = await requestMonitorPatch(
              arena,
              topic,
              difficulty,
              prevError,
              candidate.files,
              monitorPass
            );

            if (!monitorRes.ok) {
              fallbackReason = monitorRes.error;
              break;
            }

            const mergedFiles = repairArenaFilesLocally({ ...candidate.files, ...monitorRes.patchedFiles }, candidate.hints).files;
            const safetyHeal = healWorkspaceDeterministically(arena, mergedFiles, prevError);
            const finalFiles = safetyHeal.healed ? safetyHeal.files : mergedFiles;
            const nextFolders = Array.from(
              new Set([
                ...candidate.folders,
                ...Object.keys(finalFiles).flatMap(collectAncestorFolders),
              ])
            ).sort();

            candidate = {
              ...candidate,
              files: finalFiles,
              folders: nextFolders,
              repairedByGate: true,
            };

            setGenerationStage(`Re-verifying Monitor patch ${monitorPass}/2 in Pyodide...`);
            totalGateAttempts += 1;
            gate = await verifyChallengePreflight(candidate, totalGateAttempts);

            if (gate.passed) {
              // Layer 3: Save learned directive to persistent Adaptive Prompt Rulebook
              if (monitorRes.learnedPromptRule) {
                const updatedRules = recordAdaptiveRule(
                  arena,
                  monitorRes.learnedPromptRule,
                  prevError,
                  'monitor_agent'
                );
                setAdaptiveRulesByArena((prev) => ({ ...prev, [arena]: updatedRules }));
              }

              setLastMonitorHealing({
                arena,
                passes: monitorPass,
                layer: 'monitor_agent',
                diagnosis: monitorRes.diagnosis,
                learnedRule: monitorRes.learnedPromptRule || undefined,
                timestamp: new Date().toISOString(),
              });
              loadChallengeWorkspace(candidate, gate);
              pushToast(
                'pass',
                `Monitor self-healed in ${monitorPass} pass(es) & saved adaptive prompt rule.`
              );
              return true;
            }

            fallbackReason = gate.failureReason || gate.summary;
          }
        } else {
          fallbackReason = firstApi.error;
        }

        saveDiagnosticBundle(arena, classifyFailure(fallbackReason), fallbackReason);
        setGenerationStage('Loading Pyodide-verified offline fallback mission...');
        const fallback = pickFallbackChallenge(arena, topic, difficulty);
        const fallbackReport = await verifyChallengePreflight(fallback, totalGateAttempts + 1);
        loadChallengeWorkspace(fallback, fallbackReport);
        setGenerationNotice(
          `Loaded pre-verified fallback lab (${fallbackReason}). You can click Drill Variant anytime.`
        );
        pushToast('warn', `Loaded verified fallback lab: ${fallback.title}`);
        return true;
      } finally {
        setIsGeneratingArena(false);
        setGenerationStage('');
      }
    },
    [
      isGeneratingArena,
      isRunningCode,
      isByokActive,
      requestArenaDraft,
      requestMonitorPatch,
      loadChallengeWorkspace,
      pushToast,
    ]
  );

  const loadFallbackGuardrailChallenge = useCallback(
    async (topic: string, difficulty: ArenaDifficulty): Promise<boolean> => {
      if (isGeneratingArena || isRunningCode) return false;
      setIsGeneratingArena(true);
      setGenerationNotice(null);
      setActiveCurriculumNodeId(null);
      setGenerationStage('Verifying offline Guardrail lab in Pyodide...');

      try {
        const fallback = pickFallbackGuardrailChallenge(topic, difficulty);
        const report = await verifyGuardrailPreflight(fallback, 1);
        loadGuardrailWorkspace(fallback, report);
        pushToast('pass', `Loaded verified guardrail lab: ${fallback.title}`);
        return true;
      } finally {
        setIsGeneratingArena(false);
        setGenerationStage('');
      }
    },
    [isGeneratingArena, isRunningCode, loadGuardrailWorkspace, pushToast]
  );

  // Loads the arena's first pre-verified challenge (no AI call, no key needed).
  const loadBuiltInChallenge = useCallback(
    (mode: ArenaMode): Promise<boolean> => {
      if (mode === 'arena_3_guardrails') {
        return loadFallbackGuardrailChallenge(ARENA_3_TOPICS[0], 'intermediate');
      }
      if (mode === 'arena_2_hallucination_lab') {
        return loadFallbackArenaChallenge(mode, ARENA_2_TOPICS[0], 'intermediate');
      }
      if (mode === 'arena_1_bare_metal') {
        return loadFallbackArenaChallenge(mode, ARENA_1_TOPICS[0], 'intermediate');
      }
      return Promise.resolve(false);
    },
    [loadFallbackArenaChallenge, loadFallbackGuardrailChallenge]
  );

  const generateGuardrailChallenge = useCallback(
    async (
      topic: string,
      difficulty: ArenaDifficulty,
      curriculumContext?: CurriculumGenerateContext
    ): Promise<boolean> => {
      if (isGeneratingArena || isRunningCode) return false;

      const budgetCheck = checkClientBudget('guardrail_generate', isByokActive);
      setTokenBudget(budgetCheck.snapshot);
      if (!budgetCheck.allowed) {
        const msg =
          budgetCheck.reason ||
          `Wait ${budgetCheck.retryAfterSec}s before generating another guardrail lab, or click Offline (0 tokens).`;
        setGenerationNotice(msg);
        pushToast('warn', msg);
        return false;
      }

      setIsGeneratingArena(true);
      setGenerationNotice(null);
      setLastMonitorHealing(null);
      setGenerationStage(`Synthesizing Guardrail Lab for "${topic}"...`);

      let fallbackReason = 'Upstream AI providers were unavailable.';
      let totalGateAttempts = 0;

      try {
        const firstApi = await requestGuardrailDraft(topic, difficulty, curriculumContext);
        if (firstApi.ok) {
          let candidate: GuardrailChallenge = {
            id: makeId('a3'),
            arena: 'arena_3_guardrails',
            title: firstApi.challenge.title,
            topic,
            category: firstApi.challenge.category,
            difficulty,
            brief: firstApi.challenge.brief,
            threatModel: firstApi.challenge.threatModel,
            entryFile: firstApi.challenge.entryFile,
            folders: firstApi.challenge.folders,
            files: firstApi.challenge.files,
            hints: firstApi.challenge.hints,
            source: 'live_ai',
            provider: firstApi.provider,
            model: firstApi.model,
            keySource: firstApi.keySource,
            latencyMs: firstApi.latencyMs,
            repairedByAi: firstApi.repaired,
            repairedByGate: false,
          };

          setGenerationStage('Running Pyodide Guardrail Pre-Flight Gate...');
          totalGateAttempts = 1;
          let gate = await verifyGuardrailPreflight(candidate, totalGateAttempts);

          if (gate.passed) {
            loadGuardrailWorkspace(candidate, gate);
            pushToast('pass', `Guardrail Gate passed — ${candidate.title} ready.`);
            return true;
          }

          fallbackReason = gate.failureReason || gate.summary;

          // Layer 1: Deterministic Zero-Token Browser Healer
          const detHeal = healWorkspaceDeterministically(
            'arena_3_guardrails',
            candidate.files,
            fallbackReason
          );
          if (detHeal.healed) {
            setGenerationStage('Layer 1 Auto-Healer patched guardrail workspace — re-verifying...');
            candidate = {
              ...candidate,
              files: detHeal.files,
              repairedByGate: true,
            };
            totalGateAttempts += 1;
            gate = await verifyGuardrailPreflight(candidate, totalGateAttempts);
            if (gate.passed) {
              setLastMonitorHealing({
                arena: 'arena_3_guardrails',
                passes: 1,
                layer: 'deterministic',
                diagnosis: detHeal.appliedFixes.join('; '),
                timestamp: new Date().toISOString(),
              });
              loadGuardrailWorkspace(candidate, gate);
              pushToast('pass', `Auto-healed locally (0 tokens) — ${candidate.title} ready.`);
              return true;
            }
            fallbackReason = gate.failureReason || gate.summary;
          }

          // Layer 2: Autonomous Monitor Agent (bounded to 2 cycles)
          for (let monitorPass = 1; monitorPass <= 2; monitorPass += 1) {
            setGenerationStage(
              `Autonomous Monitor patching guardrail lab (pass ${monitorPass}/2)...`
            );
            const lineEvidence = extractFailingLineEvidence(fallbackReason, candidate.files);
            const prevError = lineEvidence ? `${fallbackReason}\n\n${lineEvidence}` : fallbackReason;
            const monitorRes = await requestMonitorPatch(
              'arena_3_guardrails',
              topic,
              difficulty,
              prevError,
              candidate.files,
              monitorPass
            );

            if (!monitorRes.ok) {
              fallbackReason = monitorRes.error;
              break;
            }

            const mergedFiles = repairArenaFilesLocally({ ...candidate.files, ...monitorRes.patchedFiles }, candidate.hints).files;
            const safetyHeal = healWorkspaceDeterministically(
              'arena_3_guardrails',
              mergedFiles,
              prevError
            );
            const finalFiles = safetyHeal.healed ? safetyHeal.files : mergedFiles;
            const nextFolders = Array.from(
              new Set([
                ...candidate.folders,
                ...Object.keys(finalFiles).flatMap(collectAncestorFolders),
              ])
            ).sort();

            candidate = {
              ...candidate,
              files: finalFiles,
              folders: nextFolders,
              repairedByGate: true,
            };

            setGenerationStage(`Re-verifying Monitor patch ${monitorPass}/2 in Pyodide...`);
            totalGateAttempts += 1;
            gate = await verifyGuardrailPreflight(candidate, totalGateAttempts);

            if (gate.passed) {
              if (monitorRes.learnedPromptRule) {
                const updatedRules = recordAdaptiveRule(
                  'arena_3_guardrails',
                  monitorRes.learnedPromptRule,
                  prevError,
                  'monitor_agent'
                );
                setAdaptiveRulesByArena((prev) => ({
                  ...prev,
                  arena_3_guardrails: updatedRules,
                }));
              }

              setLastMonitorHealing({
                arena: 'arena_3_guardrails',
                passes: monitorPass,
                layer: 'monitor_agent',
                diagnosis: monitorRes.diagnosis,
                learnedRule: monitorRes.learnedPromptRule || undefined,
                timestamp: new Date().toISOString(),
              });
              loadGuardrailWorkspace(candidate, gate);
              pushToast(
                'pass',
                `Monitor self-healed in ${monitorPass} pass(es) & saved adaptive prompt rule.`
              );
              return true;
            }

            fallbackReason = gate.failureReason || gate.summary;
          }
        } else {
          fallbackReason = firstApi.error;
        }

        setGenerationStage('Loading Pyodide-verified offline guardrail lab...');
        const fallback = pickFallbackGuardrailChallenge(topic, difficulty);
        const fallbackReport = await verifyGuardrailPreflight(fallback, totalGateAttempts + 1);
        loadGuardrailWorkspace(fallback, fallbackReport);
        setGenerationNotice(
          `Loaded pre-verified guardrail lab (${fallbackReason}). You can click Drill Variant anytime.`
        );
        pushToast('warn', `Loaded verified guardrail lab: ${fallback.title}`);
        return true;
      } finally {
        setIsGeneratingArena(false);
        setGenerationStage('');
      }
    },
    [
      isGeneratingArena,
      isRunningCode,
      isByokActive,
      requestGuardrailDraft,
      requestMonitorPatch,
      loadGuardrailWorkspace,
      pushToast,
    ]
  );

  // Unified 3-Arena Curriculum Actions
  const clearCurriculumGuardrailFeedback = useCallback(() => {
    setCurriculumGuardrailFeedback(null);
  }, []);

  const buildArenaCurriculum = useCallback(
    async (arena: CurriculumArena, rawProblemArea: string): Promise<boolean> => {
      const problemArea = rawProblemArea.trim();
      if (!problemArea || isBuildingCurriculum || isGeneratingArena) return false;
      if (!requireAiKey()) return false;

      const budgetCheck = checkClientBudget('curriculum', isByokActive);
      setTokenBudget(budgetCheck.snapshot);
      if (!budgetCheck.allowed) {
        pushToast(
          'warn',
          budgetCheck.reason || `Wait ${budgetCheck.retryAfterSec}s before building another syllabus.`
        );
        return false;
      }

      setIsBuildingCurriculum(true);
      setCurriculumGuardrailFeedback(null);
      setGenerationNotice(null);

      try {
        setTokenBudget(recordClientTokenUsage('curriculum', isByokActive));
        const response = await tracedFetch('/api/arena-curriculum', {
          surface: arena,
          method: 'POST',
          headers: buildByokHeaders(),
          body: JSON.stringify({
            arena,
            problemArea,
            mode: 'create',
            modelId: selectedModel,
          }),
        });

        const payload = (await response.json()) as CurriculumApiResponse;
        if (response.status === 429 && !payload.ok) {
          setTokenBudget(applyServerRetryAfter(payload.retryAfterSec ?? 15, isByokActive));
        }

        if (!payload.ok) {
          pushToast('fail', payload.error || 'Failed to deduce mastery syllabus.');
          return false;
        }

        if (!payload.allowed) {
          setCurriculumGuardrailFeedback({
            allowed: false,
            reason: payload.reason,
            suggestedReframes: payload.suggestedReframes,
            layer: payload.layer,
          });
          pushToast('warn', 'Scope guardrail blocked off-task prompt.');
          return false;
        }

        const now = new Date().toISOString();
        const nodes: CurriculumNode[] = payload.nodes.map((item, idx) => ({
          id: makeId('node'),
          order: idx + 1,
          subtopic: item.subtopic,
          conceptFocus: item.conceptFocus,
          difficulty: item.difficulty,
          prerequisite: item.prerequisite,
          status: 'pending',
          attempts: 0,
          bestScore: null,
          bestGrade: null,
          completedTitles: [],
        }));

        const nextCurriculum: ArenaCurriculum = {
          id: makeId('curr'),
          arena,
          problemArea,
          normalizedGoal: payload.normalizedGoal,
          masterySummary: payload.masterySummary,
          nodes,
          provider: payload.provider,
          model: payload.model,
          keySource: payload.keySource,
          createdAt: now,
          updatedAt: now,
        };

        setCurricula((prev) => ({ ...prev, [arena]: nextCurriculum }));
        setActiveCurriculumNodeId(null);

        recordTelemetry({
          arena,
          eventType: 'ai_relay_call',
          mistakeTags: [],
          payload: {
            provider: payload.provider,
            model: payload.model,
            keySource: payload.keySource,
            latencyMs: payload.latencyMs,
            repaired: false,
            ok: true,
          },
        });

        pushToast(
          'pass',
          `Deduced ${nodes.length}-node mastery syllabus for "${payload.normalizedGoal}".`
        );
        return true;
      } catch (err) {
        pushToast(
          'fail',
          err instanceof Error ? err.message : 'Network error contacting /api/arena-curriculum.'
        );
        return false;
      } finally {
        setIsBuildingCurriculum(false);
      }
    },
    [
      isBuildingCurriculum,
      isGeneratingArena,
      isByokActive,
      buildByokHeaders,
      selectedModel,
      recordTelemetry,
      pushToast,
      requireAiKey,
    ]
  );

  const extendArenaCurriculum = useCallback(
    async (arena: CurriculumArena): Promise<boolean> => {
      const existing = curriculaRef.current[arena];
      if (!existing || isBuildingCurriculum || isGeneratingArena) return false;
      if (!requireAiKey()) return false;

      const budgetCheck = checkClientBudget('curriculum', isByokActive);
      setTokenBudget(budgetCheck.snapshot);
      if (!budgetCheck.allowed) {
        pushToast(
          'warn',
          budgetCheck.reason || `Wait ${budgetCheck.retryAfterSec}s before extending the syllabus.`
        );
        return false;
      }

      setIsBuildingCurriculum(true);
      setCurriculumGuardrailFeedback(null);

      try {
        setTokenBudget(recordClientTokenUsage('curriculum', isByokActive));
        const response = await tracedFetch('/api/arena-curriculum', {
          surface: arena,
          method: 'POST',
          headers: buildByokHeaders(),
          body: JSON.stringify({
            arena,
            problemArea: existing.problemArea,
            mode: 'extend',
            existingSubtopics: existing.nodes.map((n) => n.subtopic),
            modelId: selectedModel,
          }),
        });

        const payload = (await response.json()) as CurriculumApiResponse;
        if (response.status === 429 && !payload.ok) {
          setTokenBudget(applyServerRetryAfter(payload.retryAfterSec ?? 15, isByokActive));
        }

        if (!payload.ok || !payload.allowed) {
          pushToast('warn', 'Could not extend syllabus right now — try again in a moment.');
          return false;
        }

        const startOrder = existing.nodes.length + 1;
        const addedNodes: CurriculumNode[] = payload.nodes.map((item, idx) => ({
          id: makeId('node'),
          order: startOrder + idx,
          subtopic: item.subtopic,
          conceptFocus: item.conceptFocus,
          difficulty: item.difficulty,
          prerequisite: item.prerequisite,
          status: 'pending',
          attempts: 0,
          bestScore: null,
          bestGrade: null,
          completedTitles: [],
        }));

        setCurricula((prev) => {
          const current = prev[arena];
          if (!current) return prev;
          return {
            ...prev,
            [arena]: {
              ...current,
              nodes: [...current.nodes, ...addedNodes],
              updatedAt: new Date().toISOString(),
            },
          };
        });

        pushToast('pass', `Extended syllabus with ${addedNodes.length} deeper nodes.`);
        return true;
      } catch (err) {
        pushToast(
          'fail',
          err instanceof Error ? err.message : 'Network error extending curriculum.'
        );
        return false;
      } finally {
        setIsBuildingCurriculum(false);
      }
    },
    [
      isBuildingCurriculum,
      isGeneratingArena,
      isByokActive,
      buildByokHeaders,
      selectedModel,
      pushToast,
      requireAiKey,
    ]
  );

  const clearArenaCurriculum = useCallback(
    (arena: CurriculumArena) => {
      setCurricula((prev) => {
        const next = { ...prev };
        delete next[arena];
        return next;
      });
      setActiveCurriculumNodeId(null);
      setCurriculumGuardrailFeedback(null);
      pushToast('warn', 'Cleared mastery track — enter a new problem area anytime.');
    },
    [pushToast]
  );

  const launchCurriculumNode = useCallback(
    async (arena: CurriculumArena, nodeId: string): Promise<boolean> => {
      const curr = curriculaRef.current[arena];
      if (!curr) return false;
      const node = curr.nodes.find((n) => n.id === nodeId);
      if (!node) return false;

      setActiveCurriculumNodeId(node.id);
      activeCurriculumNodeIdRef.current = node.id;

      setCurricula((prev) => {
        const current = prev[arena];
        if (!current) return prev;
        return {
          ...prev,
          [arena]: {
            ...current,
            nodes: current.nodes.map((n) =>
              n.id === node.id && n.status === 'pending'
                ? { ...n, status: 'in_progress' as const }
                : n
            ),
          },
        };
      });

      const ctx: CurriculumGenerateContext = {
        problemArea: curr.normalizedGoal || curr.problemArea,
        conceptFocus: node.conceptFocus,
        avoidTitles: node.completedTitles,
      };

      if (arena === 'arena_3_guardrails') {
        return generateGuardrailChallenge(node.subtopic, node.difficulty, ctx);
      }
      return generateArenaChallenge(arena, node.subtopic, node.difficulty, ctx);
    },
    [generateArenaChallenge, generateGuardrailChallenge]
  );

  const submitArenaSolution = useCallback(async (): Promise<ArenaScoreBreakdown | null> => {
    if (!activeChallenge || isRunningCode || isGeneratingArena) return null;
    const integrity = await verifyTestSuiteIntegrity(
      testSuiteHashRef.current,
      toPlainFileMap(filesRef.current),
      hiddenTestFilesRef.current
    );
    if (!integrity.valid) {
      pushToast(
        'fail',
        'Test suite integrity check failed — modified test files cannot be scored or signed.'
      );
      return null;
    }
    const nextAttempts = arenaAttemptsRef.current + 1;
    arenaAttemptsRef.current = nextAttempts;
    setArenaAttempts(nextAttempts);

    const result = await runTests('all');
    const score = computeArenaScore(activeChallenge, result, nextAttempts);
    setArenaScore(score);

    recordCurriculumNodeOutcome(
      activeChallenge.arena,
      activeCurriculumNodeIdRef.current,
      score.totalScore,
      score.grade,
      score.passedAll,
      activeChallenge.title
    );

    const arenaChallengeKey =
      'id' in activeChallenge && typeof (activeChallenge as { id?: unknown }).id === 'string'
        ? String((activeChallenge as { id: string }).id)
        : activeChallenge.title;

    enqueueTelemetryEvent({
      arena: activeChallenge.arena,
      eventType: score.passedAll ? 'challenge_completed' : 'challenge_attempt',
      difficulty:
        'difficulty' in activeChallenge &&
        typeof (activeChallenge as { difficulty?: unknown }).difficulty === 'string'
          ? String((activeChallenge as { difficulty: string }).difficulty)
          : 'medium',
      passed: score.passedAll,
      latencyMs: Math.round(result.durationMs || 0),
      mistakeTags: score.passedAll ? [] : detectMistakeTags(result, activeChallenge.arena).map(String),
      payload: {
        challengeKey: arenaChallengeKey,
        title: activeChallenge.title,
        totalScore: score.totalScore,
        grade: score.grade,
        attempts: nextAttempts,
      },
    });

    pushToast(
      score.passedAll ? 'pass' : result.timedOut ? 'warn' : 'fail',
      `Grade ${score.grade} (${score.totalScore}/100) — Train ${score.trainPassed}/${score.trainTotal}, Hidden ${score.hiddenPassed}/${score.hiddenTotal}`
    );
    return score;
  }, [
    activeChallenge,
    isRunningCode,
    isGeneratingArena,
    runTests,
    recordCurriculumNodeOutcome,
    pushToast,
  ]);

  const submitGuardrailAudit = useCallback(async (): Promise<GuardrailAuditScore | null> => {
    if (!activeGuardrailChallenge || isRunningCode || isGeneratingArena) return null;
    const integrity = await verifyTestSuiteIntegrity(
      testSuiteHashRef.current,
      toPlainFileMap(filesRef.current),
      hiddenTestFilesRef.current
    );
    if (!integrity.valid) {
      pushToast(
        'fail',
        'Test suite integrity check failed — modified test files cannot be scored or signed.'
      );
      return null;
    }
    const nextAttempts = arenaAttemptsRef.current + 1;
    arenaAttemptsRef.current = nextAttempts;
    setArenaAttempts(nextAttempts);

    const result = await runTests('all');
    const audit = computeGuardrailAuditScore(activeGuardrailChallenge, result, nextAttempts);
    setGuardrailAuditScore(audit);

    recordCurriculumNodeOutcome(
      'arena_3_guardrails',
      activeCurriculumNodeIdRef.current,
      audit.totalScore,
      audit.grade,
      audit.passedAll,
      activeGuardrailChallenge.title
    );

    recordTelemetry({
      arena: 'arena_3_guardrails',
      eventType: 'guardrail_check',
      filePath: activeGuardrailChallenge.entryFile,
      mistakeTags: audit.passedAll ? [] : ['missing_guardrail'],
      payload: {
        category: activeGuardrailChallenge.category,
        benignPassRate: audit.benignPassRate,
        attackBlockRate: audit.attackBlockRate,
        totalScore: audit.totalScore,
        grade: audit.grade,
        attempts: nextAttempts,
      },
    });

    const guardrailChallengeKey =
      'id' in activeGuardrailChallenge &&
      typeof (activeGuardrailChallenge as { id?: unknown }).id === 'string'
        ? String((activeGuardrailChallenge as { id: string }).id)
        : activeGuardrailChallenge.title;

    enqueueTelemetryEvent({
      arena: 'arena_3_guardrails',
      eventType: audit.passedAll ? 'challenge_completed' : 'guardrail_check',
      difficulty:
        'difficulty' in activeGuardrailChallenge &&
        typeof (activeGuardrailChallenge as { difficulty?: unknown }).difficulty === 'string'
          ? String((activeGuardrailChallenge as { difficulty: string }).difficulty)
          : 'medium',
      passed: audit.passedAll,
      latencyMs: Math.round(result.durationMs || 0),
      mistakeTags: audit.passedAll ? [] : ['missing_guardrail'],
      payload: {
        challengeKey: guardrailChallengeKey,
        title: activeGuardrailChallenge.title,
        category: activeGuardrailChallenge.category,
        benignPassRate: audit.benignPassRate,
        attackBlockRate: audit.attackBlockRate,
        totalScore: audit.totalScore,
        grade: audit.grade,
        attempts: nextAttempts,
      },
    });

    pushToast(
      audit.passedAll ? 'pass' : result.timedOut ? 'warn' : 'fail',
      `Audit Grade ${audit.grade} (${audit.totalScore}/100) — Benign ${audit.benignPassRate}%, Blocked ${audit.attackBlockRate}%`
    );
    return audit;
  }, [
    activeGuardrailChallenge,
    isRunningCode,
    isGeneratingArena,
    runTests,
    recordCurriculumNodeOutcome,
    recordTelemetry,
    pushToast,
  ]);

  // Stage 7: Mint an HMAC-SHA256 Signed Integrity Receipt for the latest scored Arena mission
  const signCurrentMissionReceipt = useCallback(async (): Promise<IntegrityReceipt | null> => {
    if (isSigningReceipt) return null;

    let claimBase: Omit<IntegrityClaim, 'workspaceHash' | 'issuedAt'> | null = null;

    if (activeChallenge && arenaScore) {
      claimBase = {
        sessionId,
        learnerHandle: learnerHandle.trim() || cloudUser?.email || 'nikash-engineer',
        arena: activeChallenge.arena,
        challengeId: activeChallenge.id,
        challengeTitle: activeChallenge.title,
        score: arenaScore.totalScore,
        grade: arenaScore.grade,
        trainPassed: arenaScore.trainPassed,
        trainTotal: arenaScore.trainTotal,
        hiddenPassed: arenaScore.hiddenPassed,
        hiddenTotal: arenaScore.hiddenTotal,
        attempts: arenaScore.attempts,
        durationMs: arenaScore.durationMs,
      };
    } else if (activeGuardrailChallenge && guardrailAuditScore) {
      claimBase = {
        sessionId,
        learnerHandle: learnerHandle.trim() || cloudUser?.email || 'nikash-engineer',
        arena: 'arena_3_guardrails',
        challengeId: activeGuardrailChallenge.id,
        challengeTitle: activeGuardrailChallenge.title,
        score: guardrailAuditScore.totalScore,
        grade: guardrailAuditScore.grade,
        trainPassed: guardrailAuditScore.benignPassed,
        trainTotal: guardrailAuditScore.benignTotal,
        hiddenPassed: guardrailAuditScore.adversarialPassed,
        hiddenTotal: guardrailAuditScore.adversarialTotal,
        attempts: guardrailAuditScore.attempts,
        durationMs: guardrailAuditScore.durationMs,
      };
    }

    if (!claimBase) {
      pushToast(
        'warn',
        'Run Submit & Score (or Run Guardrail Audit) in an Arena before sealing a receipt.'
      );
      return null;
    }

    setIsSigningReceipt(true);
    try {
      const workspaceHash = await computeWorkspaceHash(toPlainFileMap(filesRef.current));
      const claim: IntegrityClaim = {
        ...claimBase,
        workspaceHash,
        issuedAt: new Date().toISOString(),
      };

      const signed = await signIntegrityClaim(claim);
      if (!signed.ok) {
        pushToast('fail', signed.error);
        return null;
      }

      let receipt: IntegrityReceipt = signed.receipt;
      if (cloudUser && supabaseConfigured) {
        const pushRes = await pushReceiptToCloud(cloudUser, receipt);
        if (pushRes.ok) {
          receipt = { ...receipt, syncedToCloud: true };
        }
      }

      setReceipts((prev) => [receipt, ...prev].slice(0, 50));
      pushToast(
        'pass',
        `Sealed HMAC-SHA256 receipt ${receipt.receiptId} (${receipt.claim.grade} • ${receipt.claim.score}/100).`
      );
      return receipt;
    } finally {
      setIsSigningReceipt(false);
    }
  }, [
    isSigningReceipt,
    activeChallenge,
    arenaScore,
    activeGuardrailChallenge,
    guardrailAuditScore,
    sessionId,
    learnerHandle,
    cloudUser,
    supabaseConfigured,
    pushToast,
  ]);

  const verifyIntegrityReceipt = useCallback(
    async (receipt: unknown): Promise<IntegrityVerifyResult> => {
      return verifyIntegrityReceiptApi(receipt);
    },
    []
  );

  const syncLedgerWithCloud = useCallback(async (): Promise<boolean> => {
    if (!supabaseConfigured) {
      setCloudSyncStatus('unconfigured');
      return false;
    }
    if (!cloudUser) {
      setCloudSyncStatus('signed_out');
      pushToast('warn', 'Sign in to Supabase first to sync receipts and telemetry.');
      return false;
    }

    setCloudSyncStatus('syncing');
    setCloudSyncMessage('Syncing receipts and telemetry with Supabase...');

    try {
      for (const item of receiptsRef.current) {
        if (!item.syncedToCloud) {
          const res = await pushReceiptToCloud(cloudUser, item);
          if (!res.ok) {
            setCloudSyncStatus('error');
            setCloudSyncMessage(res.error || 'Receipt upload failed.');
            pushToast('fail', res.error || 'Receipt upload failed.');
            return false;
          }
        }
      }

      const pulled = await pullReceiptsFromCloud(cloudUser);
      if (!pulled.ok) {
        setCloudSyncStatus('error');
        setCloudSyncMessage(pulled.error);
        pushToast('fail', pulled.error);
        return false;
      }

      const merged = mergeReceiptsById(
        receiptsRef.current.map((r) => ({ ...r, syncedToCloud: true })),
        pulled.receipts
      );
      setReceipts(merged);

      const profile = buildWeaknessProfile(telemetryEventsRef.current, lastRunRef.current);
      const teleRes = await pushTelemetrySnapshotToCloud(
        cloudUser,
        sessionId,
        profile.passRate,
        profile.topWeakness?.label ?? null,
        telemetryEventsRef.current
      );

      if (!teleRes.ok) {
        setCloudSyncStatus('error');
        setCloudSyncMessage(teleRes.error || 'Telemetry snapshot sync failed.');
        pushToast('warn', teleRes.error || 'Receipts synced, but telemetry snapshot failed.');
        return false;
      }

      const syncedTime = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      setCloudSyncStatus('synced');
      setCloudSyncMessage(`Synced ${merged.length} receipt(s) & telemetry at ${syncedTime}.`);
      pushToast('pass', `Cloud sync complete (${merged.length} receipts).`);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cloud sync failed.';
      setCloudSyncStatus('error');
      setCloudSyncMessage(msg);
      pushToast('fail', msg);
      return false;
    }
  }, [supabaseConfigured, cloudUser, sessionId, pushToast]);

  const signInCloud = useCallback(
    async (email: string, password: string): Promise<ActionResult> => {
      const res = await supabaseSignIn(email, password);
      if (!res.ok) {
        setCloudSyncStatus('error');
        setCloudSyncMessage(res.error);
        return { ok: false, error: res.error };
      }
      setCloudUser(res.user);
      setCloudSyncStatus('synced');
      setCloudSyncMessage(`Signed in as ${res.user.email}. Click Sync Now to merge cloud receipts.`);
      pushToast('pass', `Signed in as ${res.user.email}`);
      return { ok: true };
    },
    [pushToast]
  );

  const signUpCloud = useCallback(
    async (
      email: string,
      password: string
    ): Promise<{ ok: boolean; message?: string; error?: string }> => {
      const res = await supabaseSignUp(email, password);
      if (!res.ok) {
        setCloudSyncStatus('error');
        setCloudSyncMessage(res.error);
        return { ok: false, error: res.error };
      }
      if (res.user) {
        setCloudUser(res.user);
        setCloudSyncStatus('synced');
      }
      setCloudSyncMessage(res.message);
      pushToast('pass', res.message);
      return { ok: true, message: res.message };
    },
    [pushToast]
  );

  const signOutCloud = useCallback(async () => {
    await supabaseSignOut(cloudUser);
    setCloudUser(null);
    setCloudSyncStatus(supabaseConfigured ? 'signed_out' : 'unconfigured');
    setCloudSyncMessage('Signed out. Local browser receipts remain intact.');
    pushToast('warn', 'Signed out of Supabase Cloud Sync.');
  }, [cloudUser, supabaseConfigured, pushToast]);

  const returnToSandbox = useCallback(() => {
    Object.values(diffTimersRef.current).forEach((timerId) => window.clearTimeout(timerId));
    diffTimersRef.current = {};

    const starterFiles = { ...INITIAL_VIRTUAL_FILES };
    const starterFolders = [...INITIAL_FOLDERS];

    lastCommittedContentRef.current = toPlainFileMap(starterFiles);
    filesRef.current = starterFiles;
    foldersRef.current = starterFolders;
    activeFilePathRef.current = 'src/main.py';
    arenaModeRef.current = 'studio';
    arenaAttemptsRef.current = 0;

    hiddenTestFilesRef.current = {};
    testSuiteHashRef.current = null;

    setFiles(starterFiles);
    setFolders(starterFolders);
    setActiveFilePath('src/main.py');
    setArenaModeState('studio');
    setActiveChallenge(null);
    setPreflightReport(null);
    setArenaScore(null);
    setActiveGuardrailChallenge(null);
    setGuardrailPreflight(null);
    setGuardrailAuditScore(null);
    setActiveCurriculumNodeId(null);
    setArenaAttempts(0);
    setGenerationNotice(null);
    setLastMonitorHealing(null);
    setCurriculumGuardrailFeedback(null);
    setLastRun(null);

    setFlightSnapshots([
      {
        id: makeId('snap'),
        timestamp: new Date().toISOString(),
        label: 'Returned to starter sandbox',
        eventType: 'init',
        activeFilePath: 'src/main.py',
        changedFilePath: 'src/main.py',
        files: toPlainFileMap(starterFiles),
        folders: starterFolders,
      },
    ]);

    pushToast('pass', 'Returned to Free Sandbox workspace.');
  }, [pushToast]);

  const setArenaMode = useCallback(
    (mode: ArenaMode) => {
      arenaModeRef.current = mode;
      setArenaModeState(mode);
      setGenerationNotice(null);
      setCurriculumGuardrailFeedback(null);

      if (mode === 'studio') {
        if (activeChallenge || activeGuardrailChallenge) {
          returnToSandbox();
        }
        return;
      }

      if (mode === 'arena_3_guardrails') {
        if (activeChallenge) {
          setActiveChallenge(null);
          setPreflightReport(null);
          setArenaScore(null);
          setArenaAttempts(0);
          arenaAttemptsRef.current = 0;
          setActiveCurriculumNodeId(null);
        }
      } else {
        if (activeGuardrailChallenge) {
          setActiveGuardrailChallenge(null);
          setGuardrailPreflight(null);
          setGuardrailAuditScore(null);
          setArenaAttempts(0);
          arenaAttemptsRef.current = 0;
          setActiveCurriculumNodeId(null);
        }
        if (activeChallenge && activeChallenge.arena !== mode) {
          setActiveChallenge(null);
          setPreflightReport(null);
          setArenaScore(null);
          setArenaAttempts(0);
          arenaAttemptsRef.current = 0;
          setActiveCurriculumNodeId(null);
        }
      }

      focusPanel('arena-brief');
    },
    [activeChallenge, activeGuardrailChallenge, returnToSandbox, focusPanel]
  );

  const setByok = useCallback(
    (config: ByokConfig) => {
      setByokState(config);
      pushToast(
        config.enabled ? 'pass' : 'warn',
        config.enabled
          ? `Session BYOK active (${config.provider}) — stored in memory only.`
          : 'BYOK paused — using Trust free pool.'
      );
    },
    [pushToast]
  );

  const clearByok = useCallback(() => {
    setByokState(DEFAULT_BYOK);
    pushToast('warn', 'BYOK key cleared from memory — reverted to Trust free pool.');
  }, [pushToast]);

  const activeFile = activeFilePath ? (files[activeFilePath] ?? null) : null;

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      darkMode,
      toggleDarkMode,
      sessionId,
      files,
      folders,
      activeFilePath,
      activeFile,
      selectFile,
      updateFileContent,
      createFile,
      createFolder,
      renameNode,
      deleteNode,
      layoutPresetId,
      layout,
      setLayoutPreset,
      updateSplitSizes,
      setActiveTab,
      focusPanel,
      maximizedPanel,
      setMaximizedPanel,
      telemetryEvents,
      recordTelemetry,
      clearTelemetry,
      workerStatus,
      workerMessage,
      isRunningCode,
      lastRun,
      runHistory,
      runTests,
      runActiveFile,
      killExecution,
      flightSnapshots,
      restoreFlightSnapshot,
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
      generateArenaChallenge,
      loadFallbackArenaChallenge,
      submitArenaSolution,
      generateGuardrailChallenge,
      loadFallbackGuardrailChallenge,
      loadBuiltInChallenge,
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
      returnToSandbox,
      receipts,
      isSigningReceipt,
      learnerHandle,
      setLearnerHandle,
      signCurrentMissionReceipt,
      verifyIntegrityReceipt,
      supabaseConfigured,
      cloudUser,
      cloudSyncStatus,
      cloudSyncMessage,
      signInCloud,
      signUpCloud,
      signOutCloud,
      syncLedgerWithCloud,
      selectedModel,
      setSelectedModel,
      byok,
      setByok,
      clearByok,
      toast,
      pushToast,
      dismissToast,
      byokPromptOpen,
      openByokPrompt,
      closeByokPrompt,
      requireAiKey,
    }),
    [
      darkMode,
      toggleDarkMode,
      sessionId,
      files,
      folders,
      activeFilePath,
      activeFile,
      selectFile,
      updateFileContent,
      createFile,
      createFolder,
      renameNode,
      deleteNode,
      layoutPresetId,
      layout,
      setLayoutPreset,
      updateSplitSizes,
      setActiveTab,
      focusPanel,
      maximizedPanel,
      setMaximizedPanel,
      telemetryEvents,
      recordTelemetry,
      clearTelemetry,
      workerStatus,
      workerMessage,
      isRunningCode,
      lastRun,
      runHistory,
      runTests,
      runActiveFile,
      killExecution,
      flightSnapshots,
      restoreFlightSnapshot,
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
      generateArenaChallenge,
      loadFallbackArenaChallenge,
      submitArenaSolution,
      generateGuardrailChallenge,
      loadFallbackGuardrailChallenge,
      loadBuiltInChallenge,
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
      returnToSandbox,
      receipts,
      isSigningReceipt,
      learnerHandle,
      setLearnerHandle,
      signCurrentMissionReceipt,
      verifyIntegrityReceipt,
      supabaseConfigured,
      cloudUser,
      cloudSyncStatus,
      cloudSyncMessage,
      signInCloud,
      signUpCloud,
      signOutCloud,
      syncLedgerWithCloud,
      selectedModel,
      byok,
      setByok,
      clearByok,
      toast,
      pushToast,
      dismissToast,
      byokPromptOpen,
      openByokPrompt,
      closeByokPrompt,
      requireAiKey,
    ]
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used inside WorkspaceProvider');
  }
  return ctx;
}