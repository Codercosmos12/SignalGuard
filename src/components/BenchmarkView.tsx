import { Fragment, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Play,
  Square,
  X,
} from 'lucide-react';
import { BENCHMARK_CASES } from '../lib/benchmark';
import type { BenchmarkCaseResult, TriageApiResponse, Verdict } from '../types';
import { VerdictBadge } from './VerdictBadge';

interface BenchmarkViewProps {
  results: BenchmarkCaseResult[];
  isRunning: boolean;
  progress: { completed: number; total: number };
  runError: string | null;
  onRunEvaluation: () => void;
  onStopEvaluation: () => void;
  onLoadCaseInScanner: (content: string, triage: TriageApiResponse | null) => void;
}

type CategoryFilter = 'all' | 'benign' | 'phishing_cred' | 'prompt_injection';

interface AggregateMetrics {
  evaluated: number;
  accuracyPct: number;
  correctCount: number;
  falsePositives: number;
  benignTotal: number;
  threatsCaught: number;
  threatsTotal: number;
  avgLatencyMs: number;
}

function computeLayer1Metrics(rows: BenchmarkCaseResult[]): AggregateMetrics {
  const n = rows.length;
  if (n === 0) {
    return {
      evaluated: 0,
      accuracyPct: 0,
      correctCount: 0,
      falsePositives: 0,
      benignTotal: 0,
      threatsCaught: 0,
      threatsTotal: 0,
      avgLatencyMs: 0,
    };
  }
  const correctCount = rows.filter((r) => r.layer1Correct).length;
  const benignRows = rows.filter((r) => r.expected === 'benign');
  const falsePositives = benignRows.filter((r) => r.layer1FalsePositive).length;
  const threatRows = rows.filter((r) => r.expected !== 'benign');
  const threatsCaught = threatRows.filter((r) => r.layer1Verdict !== 'benign').length;
  const totalMs = rows.reduce((sum, r) => sum + r.layer1LatencyMs, 0);

  return {
    evaluated: n,
    accuracyPct: (correctCount / n) * 100,
    correctCount,
    falsePositives,
    benignTotal: benignRows.length,
    threatsCaught,
    threatsTotal: threatRows.length,
    avgLatencyMs: totalMs / n,
  };
}

function computeCombinedMetrics(rows: BenchmarkCaseResult[]): AggregateMetrics | null {
  const valid = rows.filter(
    (r) => r.combinedVerdict !== null && r.combinedLatencyMs !== null
  );
  if (valid.length === 0) return null;
  const n = valid.length;
  const correctCount = valid.filter((r) => r.combinedCorrect === true).length;
  const benignRows = valid.filter((r) => r.expected === 'benign');
  const falsePositives = benignRows.filter((r) => r.combinedFalsePositive === true).length;
  const threatRows = valid.filter((r) => r.expected !== 'benign');
  const threatsCaught = threatRows.filter((r) => r.combinedVerdict !== 'benign').length;
  const totalMs = valid.reduce((sum, r) => sum + (r.combinedLatencyMs ?? 0) + r.layer1LatencyMs, 0);

  return {
    evaluated: n,
    accuracyPct: (correctCount / n) * 100,
    correctCount,
    falsePositives,
    benignTotal: benignRows.length,
    threatsCaught,
    threatsTotal: threatRows.length,
    avgLatencyMs: totalMs / n,
  };
}

export function BenchmarkView({
  results,
  isRunning,
  progress,
  runError,
  onRunEvaluation,
  onStopEvaluation,
  onLoadCaseInScanner,
}: BenchmarkViewProps) {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const layer1Metrics = useMemo(() => computeLayer1Metrics(results), [results]);
  const combinedMetrics = useMemo(() => computeCombinedMetrics(results), [results]);

  const caseMap = useMemo(() => {
    const map = new Map<string, (typeof BENCHMARK_CASES)[number]>();
    for (const c of BENCHMARK_CASES) map.set(c.id, c);
    return map;
  }, []);

  const resultMap = useMemo(() => {
    const map = new Map<string, BenchmarkCaseResult>();
    for (const r of results) map.set(r.id, r);
    return map;
  }, [results]);

  const visibleCases = useMemo(() => {
    return BENCHMARK_CASES.filter((c) => {
      if (categoryFilter === 'all') return true;
      if (categoryFilter === 'benign') return c.expected === 'benign';
      if (categoryFilter === 'phishing_cred') {
        return c.expected === 'phishing' || c.expected === 'credential_harvest';
      }
      return c.expected === 'prompt_injection';
    });
  }, [categoryFilter]);

  const pct = progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header row */}
      <section className="glass-card rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-lg font-semibold text-slate-100">
              Evaluation Benchmark
            </h1>
            <p className="text-xs text-slate-400 mt-1 tabular-nums">
              12 labeled test cases · 4 benign · 4 phishing / credential harvest · 4 prompt injection
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            {isRunning ? (
              <button
                type="button"
                onClick={onStopEvaluation}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                <span>Stop ({progress.completed}/{progress.total})</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onRunEvaluation}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                <span>{results.length > 0 ? 'Re-Run Evaluation' : 'Run Evaluation'}</span>
              </button>
            )}
          </div>
        </div>

        {isRunning && (
          <div className="mt-4 pt-4 border-t border-white/[0.08]">
            <div className="flex items-center justify-between text-xs text-slate-300 mb-2 tabular-nums">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" aria-hidden="true" />
                <span>Evaluating Layer 1 vs. Layer 1 + Gemini across 12 cases...</span>
              </span>
              <span className="font-mono">{progress.completed} / {progress.total} ({pct}%)</span>
            </div>
            <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-sky-400 transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )}

        {runError && (
          <div className="mt-4 p-3.5 rounded-md border border-rose-500/35 bg-rose-500/10 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-xs text-rose-100 leading-relaxed">{runError}</p>
          </div>
        )}
      </section>

      {/* Comparison Summary Table */}
      <section
        aria-label="Pipeline comparison table"
        className="glass-card rounded-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-white/[0.08] space-y-1">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Layer 1 Alone vs. Layer 1 + Gemini Comparison
            </h2>
            <span className="text-xs text-slate-400 tabular-nums">
              {results.length === 0
                ? 'Not yet run'
                : `${combinedMetrics?.evaluated ?? 0} / ${BENCHMARK_CASES.length} Gemini runs completed`}
            </span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Higher accuracy and threats caught mean better protection, fewer false positives mean fewer safe emails get flagged by mistake, and lower latency means faster checks.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] bg-black/30 text-xs font-medium text-slate-400">
                <th className="py-3 px-5">Detection Pipeline</th>
                <th className="py-3 px-4 text-right">Exact Accuracy</th>
                <th className="py-3 px-4 text-right">False Positives</th>
                <th className="py-3 px-4 text-right">Threats Caught</th>
                <th className="py-3 px-5 text-right">Avg Latency (ms)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-sm">
              <tr className="hover:bg-slate-800/25 transition-colors">
                <td className="py-3.5 px-5 font-medium text-slate-200">
                  Layer 1 Alone (Deterministic Rules)
                </td>
                <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-200">
                  {results.length > 0
                    ? `${layer1Metrics.accuracyPct.toFixed(1)}% (${layer1Metrics.correctCount}/${layer1Metrics.evaluated})`
                    : '—'}
                </td>
                <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-200">
                  {results.length > 0
                    ? `${layer1Metrics.falsePositives} / ${layer1Metrics.benignTotal}`
                    : '—'}
                </td>
                <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-200">
                  {results.length > 0
                    ? `${layer1Metrics.threatsCaught} / ${layer1Metrics.threatsTotal}`
                    : '—'}
                </td>
                <td className="py-3.5 px-5 text-right font-mono tabular-nums text-emerald-300">
                  {results.length > 0 ? `${layer1Metrics.avgLatencyMs.toFixed(2)} ms` : '—'}
                </td>
              </tr>
              <tr className="hover:bg-slate-800/25 transition-colors">
                <td className="py-3.5 px-5 font-medium text-slate-100">
                  Layer 1 + Gemini Structured Triage
                </td>
                <td className="py-3.5 px-4 text-right font-mono tabular-nums text-sky-300 font-medium">
                  {combinedMetrics
                    ? `${combinedMetrics.accuracyPct.toFixed(1)}% (${combinedMetrics.correctCount}/${combinedMetrics.evaluated})`
                    : '—'}
                </td>
                <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-200">
                  {combinedMetrics
                    ? `${combinedMetrics.falsePositives} / ${combinedMetrics.benignTotal}`
                    : '—'}
                </td>
                <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-200">
                  {combinedMetrics
                    ? `${combinedMetrics.threatsCaught} / ${combinedMetrics.threatsTotal}`
                    : '—'}
                </td>
                <td className="py-3.5 px-5 text-right font-mono tabular-nums text-slate-200">
                  {combinedMetrics ? `${Math.round(combinedMetrics.avgLatencyMs)} ms` : '—'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Per-case table */}
      <section
        aria-label="Labeled benchmark cases"
        className="glass-card rounded-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-sm font-semibold text-slate-100">
            Test Suite Results
          </h2>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-black/40 border border-white/[0.08] rounded-md">
            {(
              [
                { id: 'all', label: 'All (12)' },
                { id: 'benign', label: 'Benign (4)' },
                { id: 'phishing_cred', label: 'Phishing / Cred (4)' },
                { id: 'prompt_injection', label: 'Injection (4)' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  categoryFilter === tab.id
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] bg-black/30 text-xs font-medium text-slate-400">
                <th className="py-3 pl-5 pr-3 w-8" />
                <th className="py-3 px-3">Case</th>
                <th className="py-3 px-3">Expected</th>
                <th className="py-3 px-3">Layer 1 Alone</th>
                <th className="py-3 px-3">Layer 1 + Gemini</th>
                <th className="py-3 px-3 text-right">Risk</th>
                <th className="py-3 px-5 text-right">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-xs">
              {visibleCases.map((tc) => {
                const res = resultMap.get(tc.id);
                const isExpanded = expandedId === tc.id;
                const fullCase = caseMap.get(tc.id)!;

                return (
                  <Fragment key={tc.id}>
                    <tr
                      onClick={() => setExpandedId(isExpanded ? null : tc.id)}
                      className="hover:bg-slate-800/30 transition-colors cursor-pointer"
                    >
                      <td className="py-3 pl-5 pr-2 text-slate-500">
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="w-4 h-4" aria-hidden="true" />
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-slate-100">{tc.title}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {tc.channel} · {tc.id.toUpperCase()}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <VerdictBadge verdict={tc.expected} />
                      </td>
                      <td className="py-3 px-3">
                        {res ? (
                          <div className="flex items-center gap-2">
                            <VerdictBadge verdict={res.layer1Verdict} />
                            <MatchIcon ok={res.layer1Correct} />
                          </div>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        {res?.combinedVerdict ? (
                          <div className="flex items-center gap-2">
                            <VerdictBadge verdict={res.combinedVerdict} />
                            <MatchIcon ok={Boolean(res.combinedCorrect)} />
                          </div>
                        ) : res?.error ? (
                          <span className="text-rose-300 font-medium">Error</span>
                        ) : isRunning ? (
                          <span className="text-slate-500">Pending...</span>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300">
                        {res?.combinedRiskScore !== null && res?.combinedRiskScore !== undefined
                          ? `${res.combinedRiskScore}`
                          : '—'}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-400">
                        {res?.combinedLatencyMs !== null && res?.combinedLatencyMs !== undefined
                          ? `${Math.round(res.combinedLatencyMs)} ms`
                          : res
                            ? `${res.layer1LatencyMs.toFixed(1)} ms (L1)`
                            : '—'}
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="bg-[#0B101B]/90">
                        <td colSpan={7} className="px-6 py-4 border-t border-white/[0.06]">
                          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                            <div className="lg:col-span-7 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-medium text-slate-400">
                                  Case Payload · {fullCase.note}
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onLoadCaseInScanner(fullCase.content, null);
                                  }}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-400 hover:text-sky-300 cursor-pointer whitespace-nowrap"
                                >
                                  <span>Inspect in Scanner</span>
                                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              </div>
                              <pre className="font-mono text-[11.5px] leading-relaxed text-slate-300 bg-black/45 border border-white/[0.08] rounded-md p-3 max-h-48 overflow-auto whitespace-pre-wrap break-words m-0">
                                {fullCase.content}
                              </pre>
                            </div>
                            <div className="lg:col-span-5 space-y-2.5">
                              <div className="text-[11px] font-medium text-slate-400">
                                Evaluation Breakdown
                              </div>
                              <div className="text-xs text-slate-300 space-y-1.5 leading-relaxed">
                                <p>
                                  <span className="text-slate-500">Expected:</span>{' '}
                                  <VerdictText verdict={fullCase.expected} />
                                </p>
                                {res && (
                                  <>
                                    <p className="tabular-nums">
                                      <span className="text-slate-500">Layer 1:</span>{' '}
                                      {res.layer1Verdict} ({res.layer1FindingCount} rule hit{res.layer1FindingCount === 1 ? '' : 's'}, {res.layer1LatencyMs.toFixed(2)} ms)
                                    </p>
                                    {res.combinedExplanation && (
                                      <p className="pt-1 border-t border-white/[0.08] text-slate-300">
                                        {res.combinedExplanation}
                                      </p>
                                    )}
                                    {res.error && (
                                      <p className="text-rose-300">{res.error}</p>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function MatchIcon({ ok }: { ok: boolean }) {
  if (ok) {
    return (
      <span className="inline-flex items-center text-emerald-400" title="Matches expected label">
        <Check className="w-3.5 h-3.5" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="inline-flex items-center text-rose-400" title="Does not match expected label">
      <X className="w-3.5 h-3.5" aria-hidden="true" />
    </span>
  );
}

function VerdictText({ verdict }: { verdict: Verdict }) {
  return <span className="font-mono text-slate-200">{verdict}</span>;
}
