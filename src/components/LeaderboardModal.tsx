import { useCallback, useEffect, useState } from 'react';
import { Globe, MapPin, RefreshCw, ShieldCheck, Trophy, X } from 'lucide-react';
import { IDENTITY_UPDATED_EVENT } from '@/components/LearnerIdentityModal';
import { getOrCreateSubjectId } from '@/telemetry/telemetryClient';

interface LeaderboardModalProps {
  open: boolean;
  onClose: () => void;
}

interface LeaderboardEntry {
  rank: number;
  isMe: boolean;
  publicHandle: string;
  localeCountry: string;
  localeRegion: string;
  arena1Solved: number;
  arena2Solved: number;
  arena3Solved: number;
  totalRuns: number;
  telemetryIntegrity: number;
  breadthMultiplier: number;
  patternSignature: string;
  finalScore: number;
  updatedAt: string;
}

interface LeaderboardApiResponse {
  ok: boolean;
  entries?: LeaderboardEntry[];
  callerStanding?: LeaderboardEntry | null;
  availableCountries?: string[];
  availableRegions?: string[];
  error?: string;
}

type ScopeMode = 'global' | 'country' | 'region';

function integrityBadgeClass(integrity: number): string {
  if (integrity >= 0.9) {
    return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
  }
  if (integrity >= 0.65) {
    return 'border-teal-500/40 bg-teal-500/10 text-[#14B8A6]';
  }
  if (integrity >= 0.45) {
    return 'border-amber-500/40 bg-amber-500/10 text-amber-300';
  }
  return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
}

export default function LeaderboardModal({ open, onClose }: LeaderboardModalProps) {
  const [scope, setScope] = useState<ScopeMode>('global');
  const [country, setCountry] = useState<string>('');
  const [region, setRegion] = useState<string>('');
  const [subjectId, setSubjectId] = useState<string>('');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [callerStanding, setCallerStanding] = useState<LeaderboardEntry | null>(null);
  const [availableCountries, setAvailableCountries] = useState<string[]>([]);
  const [availableRegions, setAvailableRegions] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const fetchBoard = useCallback(
    async (
      targetScope: ScopeMode,
      targetCountry: string,
      targetRegion: string,
      activeSubjectId: string
    ) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          scope: targetScope,
          limit: '50',
        });
        if (targetCountry) params.set('country', targetCountry);
        if (targetRegion) params.set('region', targetRegion);
        if (activeSubjectId) params.set('subjectId', activeSubjectId);

        const res = await fetch(`/api/leaderboard?${params.toString()}`);
        const data = (await res.json()) as LeaderboardApiResponse;
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        setEntries(data.entries || []);
        setCallerStanding(data.callerStanding ?? null);
        setAvailableCountries(data.availableCountries || []);
        setAvailableRegions(data.availableRegions || []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load leaderboard.');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    let active = true;
    const load = async () => {
      const id = await getOrCreateSubjectId();
      if (!active) return;
      setSubjectId(id);
      await fetchBoard(scope, country, region, id);
    };
    void load();

    const onIdentityChange = () => {
      void load();
    };
    window.addEventListener(IDENTITY_UPDATED_EVENT, onIdentityChange);
    return () => {
      active = false;
      window.removeEventListener(IDENTITY_UPDATED_EVENT, onIdentityChange);
    };
  }, [open, scope, country, region, fetchBoard]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[72] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-xl border border-[#1E293B] bg-[#0F172A] text-slate-200 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#1E293B] bg-[#0B1120] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Trophy className="h-4 w-4 text-[#F59E0B] shrink-0" />
            <h2 className="text-sm font-semibold text-white truncate">
              Nikash Tarka Pattern Leaderboard
            </h2>
            <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono border border-teal-500/35 bg-teal-500/10 text-[#14B8A6]">
              <ShieldCheck className="h-3 w-3" />
              Anti-Gaming Telemetry Scored
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void fetchBoard(scope, country, region, subjectId)}
              disabled={loading}
              title="Refresh rankings"
              className="p-1.5 rounded-md border border-[#1E293B] bg-[#111827] text-slate-300 hover:border-[#14B8A6] hover:text-[#14B8A6] transition disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close leaderboard"
              className="p-1.5 rounded-md border border-[#1E293B] bg-[#111827] text-slate-400 hover:text-white transition"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Scope & Locale Filters */}
        <div className="px-4 py-2.5 border-b border-[#1E293B] bg-[#0B1120]/60 flex flex-wrap items-center gap-1.5 text-xs">
          {(['global', 'country', 'region'] as ScopeMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => {
                setScope(mode);
                if (mode === 'global') {
                  setCountry('');
                  setRegion('');
                } else if (mode === 'country') {
                  setRegion('');
                }
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-mono text-[11px] border transition ${
                scope === mode
                  ? 'border-[#D94E2A] bg-[#D94E2A]/20 text-[#FB923C]'
                  : 'border-[#1E293B] bg-[#111827] text-slate-300 hover:border-slate-600'
              }`}
            >
              {mode === 'global' ? (
                <Globe className="h-3 w-3" />
              ) : (
                <MapPin className="h-3 w-3" />
              )}
              {mode.toUpperCase()}
            </button>
          ))}

          {scope !== 'global' && (
            <select
              aria-label="Filter by country"
              value={country}
              onChange={(e) => {
                setCountry(e.target.value);
                setRegion('');
              }}
              className="rounded-md border border-[#1E293B] bg-[#111827] px-2 py-1 text-[11px] font-mono text-slate-200"
            >
              <option value="">All Countries</option>
              {availableCountries.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}

          {scope === 'region' && country && (
            <select
              aria-label="Filter by region"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="rounded-md border border-[#1E293B] bg-[#111827] px-2 py-1 text-[11px] font-mono text-slate-200"
            >
              <option value="">All Regions</option>
              {availableRegions.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Caller Standing Summary */}
        {callerStanding && (
          <div className="px-4 py-2 border-b border-[#1E293B] bg-teal-500/10 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-teal-500/20 text-[#14B8A6] font-bold">
                Your Rank #{callerStanding.rank}
              </span>
              <span className="text-white font-semibold">{callerStanding.publicHandle}</span>
              <span className="text-slate-400">
                ({callerStanding.localeCountry}
                {callerStanding.localeRegion !== 'UNKNOWN' ? ` • ${callerStanding.localeRegion}` : ''})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-slate-300">{callerStanding.patternSignature}</span>
              <span
                className={`px-1.5 py-0.5 rounded border ${integrityBadgeClass(
                  callerStanding.telemetryIntegrity
                )}`}
              >
                Integrity {Math.round(callerStanding.telemetryIntegrity * 100)}%
              </span>
              <span className="text-[#F59E0B] font-bold">
                {callerStanding.finalScore.toFixed(2)} pts
              </span>
            </div>
          </div>
        )}

        {/* Table Body */}
        <div className="flex-1 overflow-auto p-4">
          {error ? (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200 font-mono">
              {error}
            </div>
          ) : loading && entries.length === 0 ? (
            <div className="py-12 text-center text-xs font-mono text-slate-400">
              Loading leaderboard rankings...
            </div>
          ) : entries.length === 0 ? (
            <div className="py-12 text-center space-y-1">
              <p className="text-sm font-medium text-slate-300">No ranked learners in this scope yet.</p>
              <p className="text-xs text-slate-500">
                Complete a challenge in Arena 1, 2, or 3 to publish your anonymized pattern score.
              </p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#1E293B] text-[10px] font-mono uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-2">Rank</th>
                  <th className="py-2 px-2">Learner</th>
                  <th className="py-2 px-2">Locale</th>
                  <th className="py-2 px-2 text-center">A1 / A2 / A3</th>
                  <th className="py-2 px-2">Pattern Signature</th>
                  <th className="py-2 px-2 text-center">Integrity</th>
                  <th className="py-2 pl-2 text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B]/60 font-mono text-[11px]">
                {entries.map((entry) => {
                  const isMe = entry.isMe;
                  return (
                    <tr
                      key={`${entry.rank}-${entry.publicHandle}`}
                      className={
                        isMe
                          ? 'bg-teal-500/10 text-white'
                          : 'hover:bg-[#111827]/70 text-slate-300'
                      }
                    >
                      <td className="py-2.5 pr-2 font-bold text-[#F59E0B]">
                        #{entry.rank}
                      </td>
                      <td className="py-2.5 px-2">
                        <span className="font-semibold text-white">{entry.publicHandle}</span>
                        {isMe && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-teal-500/20 text-[#14B8A6] text-[9px]">
                            YOU
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-slate-400">
                        {entry.localeCountry}
                        {entry.localeRegion !== 'UNKNOWN' ? ` / ${entry.localeRegion}` : ''}
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        <span className="text-emerald-300">{entry.arena1Solved}</span>
                        <span className="text-slate-600"> / </span>
                        <span className="text-amber-300">{entry.arena2Solved}</span>
                        <span className="text-slate-600"> / </span>
                        <span className="text-rose-300">{entry.arena3Solved}</span>
                      </td>
                      <td className="py-2.5 px-2 text-slate-400 text-[10px]">
                        {entry.patternSignature}
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded border text-[10px] ${integrityBadgeClass(
                            entry.telemetryIntegrity
                          )}`}
                        >
                          {Math.round(entry.telemetryIntegrity * 100)}%
                        </span>
                      </td>
                      <td className="py-2.5 pl-2 text-right font-bold text-white">
                        {entry.finalScore.toFixed(2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer Formula Legend */}
        <div className="px-4 py-2 border-t border-[#1E293B] bg-[#0B1120] text-[10px] font-mono text-slate-400 flex flex-wrap items-center justify-between gap-2">
          <span>
            Weights: Arena 1 (1.0x) • Arena 2 (2.4x) • Arena 3 (3.8x) • Logarithmic cap prevents easy-problem farming
          </span>
          <span>Privacy: Pseudonymous IDs only</span>
        </div>
      </div>
    </div>
  );
}