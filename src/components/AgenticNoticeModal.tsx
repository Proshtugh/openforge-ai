import { useEffect, useState } from 'react';
import { Bot, Clock, ShieldAlert } from 'lucide-react';
import {
  getDiagnosticsPacingState,
  type DiagnosticsPacingState,
} from '@/diagnostics/groqCooldown';

export const AGENTIC_NOTICE_SEEN_KEY = 'nikash_agentic_notice_seen_v2';

interface AgenticNoticeModalProps {
  open: boolean;
  onClose: () => void;
}

const ARENA_GUIDE = [
  {
    name: 'Arena 1: Bare-Metal',
    purpose: 'Core algorithmic implementation, edge-case discipline, and fundamentals.',
    tokens: '~1.8K–2.8K tok / run',
    reliability: 'High Stability',
    badgeClass: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  },
  {
    name: 'Arena 2: Hallucination Lab',
    purpose: 'Auditing and rectifying subtle bugs in multi-file AI-generated code.',
    tokens: '~3.5K–5.5K tok / run',
    reliability: 'Higher Error / Cooldown Risk',
    badgeClass: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
  {
    name: 'Arena 3: Guardrails',
    purpose: 'Writing adversarial test harnesses and defensive specification checks.',
    tokens: '~4.0K–6.5K tok / run',
    reliability: 'Heaviest Load / Error-Prone',
    badgeClass: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  },
] as const;

export function AgenticNoticeModal({ open, onClose }: AgenticNoticeModalProps) {
  if (!open) return null;

  const handleAcknowledge = () => {
    try {
      window.localStorage.setItem(AGENTIC_NOTICE_SEEN_KEY, '1');
    } catch {
      // ignore storage errors
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-xl border border-[#1E293B] bg-[#0F172A] text-slate-200 shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1E293B] bg-[#0B1120] flex items-center gap-2">
          <Bot className="h-4 w-4 text-[#F59E0B] shrink-0" />
          <h2 className="text-sm font-semibold text-white">
            Autonomous Agent-Driven Studio &amp; Arena Token Guide
          </h2>
        </div>

        <div className="p-4 space-y-3 text-xs leading-relaxed text-slate-300">
          <p>
            Nikash Tarka&apos;s coding arenas, verification gates, and Digibot tutor (~1.4K
            tok / turn) are powered live by <strong>autonomous AI agents</strong> on your
            connected API key.
          </p>

          <div className="space-y-2">
            {ARENA_GUIDE.map((arena) => (
              <div
                key={arena.name}
                className="rounded-lg border border-[#1E293B] bg-[#0B1120]/80 p-2.5 space-y-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-semibold text-white">{arena.name}</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] text-slate-400">
                      {arena.tokens}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border font-mono text-[9px] ${arena.badgeClass}`}
                    >
                      {arena.reliability}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400">{arena.purpose}</p>
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 flex items-start gap-2 text-amber-200">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-[#F59E0B]" />
            <p className="text-[11px]">
              <strong>Note on Arenas 2 &amp; 3:</strong> Multi-file repos and adversarial
              harnesses consume significantly more tokens and are more susceptible to
              occasional agent errors or <strong>Groq 8K TPM cooldowns</strong>. Built-in
              diagnostics will automatically pace, wait out cooldowns, and retry to deliver
              a verified workspace.
            </p>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-[#1E293B] bg-[#0B1120] flex justify-end">
          <button
            type="button"
            onClick={handleAcknowledge}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-gradient-to-r from-[#D94E2A] via-[#EA580C] to-[#D97706] hover:brightness-110 transition"
          >
            Understood, Enter Studio
          </button>
        </div>
      </div>
    </div>
  );
}

export function DiagnosticsPacingToast() {
  const [pacing, setPacing] = useState<DiagnosticsPacingState | null>(() =>
    getDiagnosticsPacingState()
  );

  useEffect(() => {
    const handler = (event: Event) => {
      const custom = event as CustomEvent<DiagnosticsPacingState | null>;
      setPacing(custom.detail ?? getDiagnosticsPacingState());
    };
    window.addEventListener('nikash-diagnostics-pacing', handler);
    return () => window.removeEventListener('nikash-diagnostics-pacing', handler);
  }, []);

  if (!pacing || !pacing.active) return null;

  return (
    <div className="fixed bottom-4 right-4 z-[65] max-w-sm rounded-lg border border-teal-500/40 bg-[#0B1120]/95 backdrop-blur-md px-3.5 py-2.5 shadow-xl text-xs text-slate-200 flex items-start gap-2.5">
      <Clock className="h-4 w-4 text-[#14B8A6] shrink-0 mt-0.5 animate-pulse" />
      <div className="space-y-0.5">
        <div className="font-mono text-[11px] font-semibold text-[#14B8A6]">
          Auto-Diagnostics Pacing • {pacing.remainingSec}s (Cycle {pacing.attempt}/{pacing.maxAttempts})
        </div>
        <div className="text-[11px] text-slate-300 leading-snug">{pacing.message}</div>
      </div>
    </div>
  );
}