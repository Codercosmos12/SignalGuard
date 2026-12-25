import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Shield } from 'lucide-react';
import { BENCHMARK_CASES } from './lib/benchmark';
import { createHistoryEntry, loadHistory, saveHistory } from './lib/history';
import { classifyWithLayer1Only, runLayer1Scan } from './lib/layer1';
import { SAMPLE_CASES } from './lib/samples';
import type {
  BenchmarkCaseResult,
  HistoryEntry,
  ScanErrorDetail,
  TriageApiResponse,
  Verdict,
} from './types';
import { BenchmarkView } from './components/BenchmarkView';
import { HistoryView } from './components/HistoryView';
import { HowItWorksView } from './components/HowItWorksView';
import { ScannerView } from './components/ScannerView';

type ActiveTab = 'scanner' | 'history' | 'benchmark' | 'how-it-works';

const FETCH_TIMEOUT_MS = 20000;

class TriageRequestError extends Error {
  detail: ScanErrorDetail;
  constructor(detail: ScanErrorDetail) {
    super(detail.message);
    this.name = 'TriageRequestError';
    this.detail = detail;
  }
}

async function requestGeminiTriage(
  rawInput: string,
  layer1Findings: ReturnType<typeof runLayer1Scan>['findings'],
  externalSignal?: AbortSignal
): Promise<TriageApiResponse> {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FETCH_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawInput, layer1Findings }),
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const payload = isJson
      ? ((await response.json().catch(() => ({}))) as {
          error?: boolean | string;
          stage?: string;
          status?: number;
          message?: string;
          modelTried?: string | null;
          triage?: TriageApiResponse['triage'];
          latencyMs?: number;
          model?: string;
        })
      : null;

    if (!response.ok) {
      if (payload && typeof payload === 'object') {
        const message =
          typeof payload.message === 'string'
            ? payload.message
            : typeof payload.error === 'string'
              ? payload.error
              : `Request failed with HTTP ${response.status}.`;
        throw new TriageRequestError({
          stage: typeof payload.stage === 'string' ? payload.stage : 'server_response',
          status: typeof payload.status === 'number' ? payload.status : response.status,
          message,
          modelTried: typeof payload.modelTried === 'string' ? payload.modelTried : null,
        });
      }
      throw new TriageRequestError({
        stage: 'server_response',
        status: response.status,
        message: `Server returned non-JSON response (HTTP ${response.status}).`,
        modelTried: null,
      });
    }

    if (!payload || !payload.triage) {
      throw new TriageRequestError({
        stage: 'response_parse',
        status: 502,
        message: 'Server response did not include a triage verdict.',
        modelTried: null,
      });
    }

    return {
      triage: payload.triage,
      latencyMs: payload.latencyMs ?? 0,
      model: payload.model ?? 'gemini-3.5-flash-lite',
    };
  } catch (err) {
    if (err instanceof TriageRequestError) {
      throw err;
    }
    if (timedOut) {
      throw new TriageRequestError({
        stage: 'client_timeout',
        status: 504,
        message: 'The safety check timed out after 20 seconds. Please retry.',
        modelTried: null,
      });
    }
    throw new TriageRequestError({
      stage: 'network',
      status: 0,
      message: err instanceof Error ? err.message : 'Unable to reach /api/scan.',
      modelTried: null,
    });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

function getAmbientGlowGradient(verdict: Verdict | null, activeTab: ActiveTab): string {
  if (activeTab !== 'scanner' || !verdict) {
    return 'radial-gradient(ellipse 68% 58% at 50% 42%, rgba(34, 211, 238, 0.16) 0%, rgba(14, 116, 144, 0.08) 42%, transparent 74%)';
  }
  switch (verdict) {
    case 'benign':
      return 'radial-gradient(ellipse 68% 58% at 50% 42%, rgba(16, 185, 129, 0.22) 0%, rgba(5, 150, 105, 0.09) 44%, transparent 74%)';
    case 'phishing':
    case 'credential_harvest':
      return 'radial-gradient(ellipse 68% 58% at 50% 42%, rgba(245, 158, 11, 0.22) 0%, rgba(217, 119, 6, 0.09) 44%, transparent 74%)';
    case 'prompt_injection':
      return 'radial-gradient(ellipse 68% 58% at 50% 42%, rgba(225, 29, 72, 0.24) 0%, rgba(192, 38, 211, 0.11) 46%, transparent 76%)';
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('scanner');

  // Health indicator from GET /api/health
  const [keyConfigured, setKeyConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then((res) => res.json())
      .then((data: { ok?: boolean; keyConfigured?: boolean }) => {
        if (active && typeof data.keyConfigured === 'boolean') {
          setKeyConfigured(data.keyConfigured);
        }
      })
      .catch(() => {
        if (active) setKeyConfigured(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Scanner state — preload with Hidden AI Trick sample so users can scan in one click
  const [rawInput, setRawInput] = useState<string>(SAMPLE_CASES[2].content);
  const [triageResponse, setTriageResponse] = useState<TriageApiResponse | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<ScanErrorDetail | null>(null);

  // History state (persisted in localStorage, last 20 scans)
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>(() => loadHistory());

  const pushHistory = useCallback((inputText: string, response: TriageApiResponse) => {
    setHistoryEntries((prev) => {
      const next = [
        createHistoryEntry(inputText, response.triage, response.latencyMs, response.model),
        ...prev,
      ].slice(0, 20);
      saveHistory(next);
      return next;
    });
  }, []);

  const handleDeleteHistory = useCallback((id: string) => {
    setHistoryEntries((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveHistory(next);
      return next;
    });
  }, []);

  const handleClearHistory = useCallback(() => {
    setHistoryEntries([]);
    saveHistory([]);
  }, []);

  const handleReloadHistory = useCallback((entry: HistoryEntry) => {
    setRawInput(entry.rawInput);
    setTriageResponse({
      triage: entry.triage,
      latencyMs: entry.latencyMs,
      model: entry.model,
    });
    setScanError(null);
    setActiveTab('scanner');
  }, []);

  // Benchmark state
  const [benchmarkResults, setBenchmarkResults] = useState<BenchmarkCaseResult[]>([]);
  const [isBenchmarkRunning, setIsBenchmarkRunning] = useState(false);
  const [benchmarkProgress, setBenchmarkProgress] = useState({ completed: 0, total: BENCHMARK_CASES.length });
  const [benchmarkError, setBenchmarkError] = useState<string | null>(null);
  const benchmarkAbortRef = useRef<AbortController | null>(null);

  // Layer 1 always runs synchronously and deterministically on the client BEFORE calling Gemini
  const layer1 = useMemo(() => runLayer1Scan(rawInput), [rawInput]);

  const handleRawInputChange = useCallback((next: string) => {
    setRawInput(next);
    setTriageResponse(null);
    setScanError(null);
  }, []);

  const handleClearAll = useCallback(() => {
    setRawInput('');
    setTriageResponse(null);
    setScanError(null);
  }, []);

  const handleRunScan = useCallback(async () => {
    if (rawInput.trim().length === 0) return;
    setIsScanning(true);
    setScanError(null);
    setTriageResponse(null);

    try {
      const result = await requestGeminiTriage(rawInput, layer1.findings);
      setTriageResponse(result);
      pushHistory(rawInput, result);
      setKeyConfigured(true);
    } catch (err) {
      if (err instanceof TriageRequestError) {
        setScanError(err.detail);
      } else {
        setScanError({
          stage: 'network',
          status: 0,
          message: err instanceof Error ? err.message : 'Unable to reach triage endpoint.',
          modelTried: null,
        });
      }
    } finally {
      setIsScanning(false);
    }
  }, [rawInput, layer1.findings, pushHistory]);

  const handleStopEvaluation = useCallback(() => {
    benchmarkAbortRef.current?.abort();
  }, []);

  const handleRunEvaluation = useCallback(async () => {
    benchmarkAbortRef.current?.abort();
    const controller = new AbortController();
    benchmarkAbortRef.current = controller;

    setIsBenchmarkRunning(true);
    setBenchmarkError(null);
    setBenchmarkProgress({ completed: 0, total: BENCHMARK_CASES.length });

    const initialRows: BenchmarkCaseResult[] = BENCHMARK_CASES.map((tc) => {
      const scan = runLayer1Scan(tc.content);
      const l1Verdict = classifyWithLayer1Only(scan.findings);
      return {
        id: tc.id,
        title: tc.title,
        channel: tc.channel,
        expected: tc.expected,
        layer1Verdict: l1Verdict,
        layer1LatencyMs: scan.durationMs,
        layer1FindingCount: scan.findings.length,
        layer1Correct: l1Verdict === tc.expected,
        layer1FalsePositive: tc.expected === 'benign' && l1Verdict !== 'benign',
        combinedVerdict: null,
        combinedRiskScore: null,
        combinedConfidence: null,
        combinedLatencyMs: null,
        combinedCorrect: null,
        combinedFalsePositive: null,
        combinedExplanation: null,
        error: null,
      };
    });
    setBenchmarkResults(initialRows);

    const updatedRows = [...initialRows];
    let consecutiveErrors = 0;

    for (let i = 0; i < BENCHMARK_CASES.length; i++) {
      if (controller.signal.aborted) break;
      const tc = BENCHMARK_CASES[i];
      const l1Scan = runLayer1Scan(tc.content);

      try {
        const res = await requestGeminiTriage(tc.content, l1Scan.findings, controller.signal);
        const v = res.triage.verdict;
        updatedRows[i] = {
          ...updatedRows[i],
          combinedVerdict: v,
          combinedRiskScore: res.triage.risk_score,
          combinedConfidence: res.triage.confidence,
          combinedLatencyMs: res.latencyMs,
          combinedCorrect: v === tc.expected,
          combinedFalsePositive: tc.expected === 'benign' && v !== 'benign',
          combinedExplanation: res.triage.explanation,
          error: null,
        };
        consecutiveErrors = 0;
      } catch (err) {
        if (controller.signal.aborted) break;
        const msg = err instanceof Error ? err.message : 'Request failed.';
        updatedRows[i] = { ...updatedRows[i], error: msg };
        consecutiveErrors++;
        setBenchmarkError(msg);

        if (
          msg.includes('GEMINI_API_KEY') ||
          msg.includes('rejected the configured key') ||
          consecutiveErrors >= 3
        ) {
          setBenchmarkResults([...updatedRows]);
          setBenchmarkProgress({ completed: i + 1, total: BENCHMARK_CASES.length });
          break;
        }
      }

      setBenchmarkResults([...updatedRows]);
      setBenchmarkProgress({ completed: i + 1, total: BENCHMARK_CASES.length });

      // Gentle spacing between requests to reduce rate-limit bursts
      if (i < BENCHMARK_CASES.length - 1 && !controller.signal.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
    }

    setIsBenchmarkRunning(false);
  }, []);

  const handleLoadCaseInScanner = useCallback((content: string, triage: TriageApiResponse | null) => {
    setRawInput(content);
    setTriageResponse(triage);
    setScanError(null);
    setActiveTab('scanner');
  }, []);

  const activeVerdict = triageResponse?.triage.verdict ?? null;

  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'scanner', label: 'Scanner' },
    { id: 'history', label: 'History' },
    { id: 'benchmark', label: 'Benchmark' },
    { id: 'how-it-works', label: 'How It Works' },
  ];

  return (
    <div className="relative min-h-screen bg-[#07080C] text-[#F4F6FB] flex flex-col overflow-x-clip">
      {/* Verdict-reactive ambient radial glow layer */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden z-0">
        {(['idle', 'benign', 'phishing', 'prompt_injection'] as const).map((tone) => {
          const isCurrent =
            activeTab !== 'scanner' || !activeVerdict
              ? tone === 'idle'
              : activeVerdict === 'credential_harvest'
                ? tone === 'phishing'
                : tone === activeVerdict;
          const mappedVerdict: Verdict | null = tone === 'idle' ? null : tone;
          return (
            <div
              key={tone}
              className="absolute top-[6%] left-1/2 w-[1080px] h-[680px] max-w-[140vw] animate-sg-ambient transition-opacity duration-700 ease-out"
              style={{
                opacity: isCurrent ? 1 : 0,
                background: getAmbientGlowGradient(mappedVerdict, tone === 'idle' ? 'benchmark' : 'scanner'),
                filter: 'blur(42px)',
              }}
            />
          );
        })}
      </div>

      {/* Minimal Single-Row Header */}
      <header className="relative z-10 border-b border-white/[0.06] bg-[#07080C]/70 backdrop-blur-md">
        <div className="max-w-[1280px] mx-auto px-5 sm:px-6 h-16 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => setActiveTab('scanner')}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Shield className="w-[18px] h-[18px] text-cyan-300 shrink-0" aria-hidden="true" />
            <span className="font-display text-[17px] font-semibold tracking-tight text-white">
              SignalGuard
            </span>
          </button>

          <nav aria-label="Primary navigation" className="flex items-center gap-4 sm:gap-7 text-xs sm:text-sm font-medium overflow-x-auto">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative py-5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === item.id
                    ? 'text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
                {item.id === 'history' && historyEntries.length > 0 && (
                  <span className="ml-1.5 text-[11px] text-slate-500 tabular-nums">
                    {historyEntries.length}
                  </span>
                )}
                {activeTab === item.id && (
                  <span className="absolute inset-x-0 bottom-0 h-px bg-cyan-300/90" />
                )}
              </button>
            ))}
          </nav>

          {/* Subtle /api/health status dot */}
          <div
            className="hidden sm:flex items-center gap-2 text-xs whitespace-nowrap shrink-0"
            title={
              keyConfigured === null
                ? 'Checking AI connection...'
                : keyConfigured
                  ? 'Gemini API key is configured on the server'
                  : 'GEMINI_API_KEY is missing in Settings -> Secrets'
            }
          >
            {keyConfigured === null ? (
              <span className="w-2 h-2 rounded-full bg-slate-500" aria-hidden="true" />
            ) : keyConfigured ? (
              <>
                <span className="w-2 h-2 rounded-full bg-emerald-400" aria-hidden="true" />
                <span className="text-emerald-300/90 font-medium">AI Ready</span>
              </>
            ) : (
              <>
                <span className="w-2 h-2 rounded-full bg-amber-400" aria-hidden="true" />
                <span className="text-amber-300/90 font-medium">Key Missing</span>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={`relative z-10 flex-1 w-full mx-auto px-5 sm:px-6 ${
          activeTab === 'benchmark' ? 'max-w-[1280px] py-10' : 'max-w-[1000px] pt-12 sm:pt-16 pb-20'
        }`}
      >
        {activeTab === 'scanner' && (
          <ScannerView
            rawInput={rawInput}
            onRawInputChange={handleRawInputChange}
            layer1={layer1}
            triageResponse={triageResponse}
            isScanning={isScanning}
            scanError={scanError}
            onRunScan={handleRunScan}
            onClearAll={handleClearAll}
          />
        )}

        {activeTab === 'history' && (
          <HistoryView
            entries={historyEntries}
            onReloadEntry={handleReloadHistory}
            onDeleteEntry={handleDeleteHistory}
            onClearHistory={handleClearHistory}
            onGoToScanner={() => setActiveTab('scanner')}
          />
        )}

        {activeTab === 'benchmark' && (
          <BenchmarkView
            results={benchmarkResults}
            isRunning={isBenchmarkRunning}
            progress={benchmarkProgress}
            runError={benchmarkError}
            onRunEvaluation={handleRunEvaluation}
            onStopEvaluation={handleStopEvaluation}
            onLoadCaseInScanner={handleLoadCaseInScanner}
          />
        )}

        {activeTab === 'how-it-works' && (
          <HowItWorksView onTryScanner={() => setActiveTab('scanner')} />
        )}
      </main>
    </div>
  );
}
