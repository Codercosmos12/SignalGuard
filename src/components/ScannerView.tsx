import { type ChangeEvent, type KeyboardEvent, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Braces,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  KeyRound,
  Loader2,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  Terminal,
  Upload,
} from 'lucide-react';
import { SAMPLE_CASES } from '../lib/samples';
import type { Layer1RuleId, ScanErrorDetail, TriageApiResponse, Verdict } from '../types';
import type { Layer1ScanResult } from '../lib/layer1';
import { AttackReplay } from './AttackReplay';
import { ImpactPreview } from './ImpactPreview';
import { InlineHighlightView } from './InlineHighlightView';
import { SEVERITY_STYLES } from './VerdictBadge';

const MAX_UPLOAD_BYTES = 51200; // 50 KB

interface ScannerViewProps {
  rawInput: string;
  onRawInputChange: (next: string) => void;
  layer1: Layer1ScanResult;
  triageResponse: TriageApiResponse | null;
  isScanning: boolean;
  scanError: ScanErrorDetail | null;
  onRunScan: () => void;
  onClearAll: () => void;
}

const FRIENDLY_SAMPLE_LABELS: Record<string, string> = {
  'clean-email': 'Normal Email',
  'spoofed-phishing': 'Fake Bank Email',
  'hidden-prompt-injection': 'Hidden AI Trick',
  'base64-credential-trap': 'Encoded Link Trap',
};

const PLAIN_VERDICT: Record<
  Verdict,
  {
    headline: string;
    pillClass: string;
    ringStroke: string;
    ringGlow: string;
    textAccent: string;
    Icon: typeof CheckCircle2;
  }
> = {
  benign: {
    headline: 'Looks Safe',
    pillClass:
      'bg-emerald-500/12 border-emerald-400/40 text-emerald-200 shadow-[0_0_24px_rgba(16,185,129,0.25)]',
    ringStroke: '#34D399',
    ringGlow: 'drop-shadow(0 0 8px rgba(52,211,153,0.45))',
    textAccent: 'text-emerald-300',
    Icon: CheckCircle2,
  },
  phishing: {
    headline: 'Phishing Scam',
    pillClass:
      'bg-amber-500/12 border-amber-400/40 text-amber-200 shadow-[0_0_24px_rgba(245,158,11,0.28)]',
    ringStroke: '#FBBF24',
    ringGlow: 'drop-shadow(0 0 8px rgba(251,191,36,0.45))',
    textAccent: 'text-amber-300',
    Icon: ShieldAlert,
  },
  credential_harvest: {
    headline: 'Password Trap',
    pillClass:
      'bg-amber-500/14 border-amber-400/45 text-amber-200 shadow-[0_0_24px_rgba(245,158,11,0.3)]',
    ringStroke: '#F59E0B',
    ringGlow: 'drop-shadow(0 0 8px rgba(245,158,11,0.5))',
    textAccent: 'text-amber-300',
    Icon: KeyRound,
  },
  prompt_injection: {
    headline: 'Hidden AI Command',
    pillClass:
      'bg-rose-500/14 border-rose-400/45 text-rose-200 shadow-[0_0_28px_rgba(225,29,72,0.32)]',
    ringStroke: '#FB7185',
    ringGlow: 'drop-shadow(0 0 9px rgba(251,113,133,0.5))',
    textAccent: 'text-rose-300',
    Icon: Terminal,
  },
};

const RULE_LABELS: Array<{ id: Layer1RuleId | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'punycode', label: 'Punycode' },
  { id: 'domain_mismatch', label: 'Mismatch' },
  { id: 'hidden_html', label: 'Hidden HTML' },
  { id: 'base64_blob', label: 'Base64' },
  { id: 'suspicious_url', label: 'URL' },
];

function RiskRing({
  score,
  stroke,
  glow,
  accentClass,
}: {
  score: number;
  stroke: string;
  glow: string;
  accentClass: string;
}) {
  const size = 96;
  const strokeWidth = 7;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const dashOffset = circumference * (1 - clamped / 100);
  const label = clamped >= 70 ? 'High risk' : clamped >= 35 ? 'Caution' : 'Low risk';

  return (
    <div className="flex flex-col items-center shrink-0">
      <div className="relative w-24 h-24">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90"
          role="img"
          aria-label={`Risk score ${clamped} out of 100`}
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth={strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{
              filter: glow,
              transition: 'stroke-dashoffset 750ms cubic-bezier(0.16, 1, 0.3, 1)',
            }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center tabular-nums">
          <span className="font-display text-2xl font-bold text-white leading-none">
            {clamped}
          </span>
          <span className="text-[10px] text-slate-400 mt-1">of 100</span>
        </div>
      </div>
      <span className={`text-xs font-medium mt-2 ${accentClass}`}>{label}</span>
    </div>
  );
}

export function ScannerView({
  rawInput,
  onRawInputChange,
  layer1,
  triageResponse,
  isScanning,
  scanError,
  onRunScan,
  onClearAll,
}: ScannerViewProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [ruleFilter, setRuleFilter] = useState<Layer1RuleId | 'all'>('all');
  const [activeFindingId, setActiveFindingId] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [copiedSafeJson, setCopiedSafeJson] = useState(false);
  const [inputNotice, setInputNotice] = useState<string | null>(null);
  const [replayOpen, setReplayOpen] = useState(false);

  const filteredFindings = useMemo(() => {
    if (ruleFilter === 'all') return layer1.findings;
    return layer1.findings.filter((f) => f.rule === ruleFilter);
  }, [layer1.findings, ruleFilter]);

  const handleSelectSample = (content: string) => {
    setActiveFindingId(null);
    setRuleFilter('all');
    setInputNotice(null);
    onRawInputChange(content);
  };

  const handleFocusOffset = (id: string, start: number, end: number) => {
    setActiveFindingId(id === activeFindingId ? null : id);
    const ta = textareaRef.current;
    if (ta) {
      ta.focus();
      ta.setSelectionRange(start, end);
    }
  };

  const handlePasteFromClipboard = async () => {
    setInputNotice(null);
    try {
      const text = await navigator.clipboard.readText();
      if (!text || text.trim().length === 0) {
        setInputNotice('Clipboard is empty.');
        return;
      }
      if (text.length > MAX_UPLOAD_BYTES) {
        setInputNotice('Clipboard content exceeds the 50 KB limit and was trimmed.');
        onRawInputChange(text.slice(0, MAX_UPLOAD_BYTES));
      } else {
        onRawInputChange(text);
      }
      setActiveFindingId(null);
      setRuleFilter('all');
    } catch {
      setInputNotice('Clipboard access was blocked by the browser. Click the text box and press Ctrl+V / Cmd+V.');
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    setInputNotice(null);
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const lowerName = file.name.toLowerCase();
    const isAllowedExt =
      lowerName.endsWith('.eml') ||
      lowerName.endsWith('.txt') ||
      lowerName.endsWith('.html') ||
      lowerName.endsWith('.htm');

    if (!isAllowedExt) {
      setInputNotice('Please choose a .eml, .txt, or .html file.');
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setInputNotice('File is larger than 50 KB. Please upload a smaller snippet.');
      return;
    }

    try {
      const text = await file.text();
      onRawInputChange(text.slice(0, MAX_UPLOAD_BYTES));
      setActiveFindingId(null);
      setRuleFilter('all');
      setInputNotice(`Loaded "${file.name}" safely as plain text.`);
    } catch {
      setInputNotice('Unable to read the selected file.');
    }
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      if (!isScanning && rawInput.trim().length > 0) {
        onRunScan();
      }
    }
  };

  const handleCopySummary = async () => {
    const summary = triageResponse?.triage.summary_safe;
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(summary);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 1800);
    } catch {
      // Clipboard may be unavailable inside restricted iframes
    }
  };

  const handleCopySafeJson = async () => {
    const t = triageResponse?.triage;
    if (!t) return;
    const aiSafePayload = {
      verdict: t.verdict,
      risk_score: t.risk_score,
      confidence: t.confidence,
      summary_safe: t.summary_safe,
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(aiSafePayload, null, 2));
      setCopiedSafeJson(true);
      setTimeout(() => setCopiedSafeJson(false), 1800);
    } catch {
      // Clipboard may be unavailable inside restricted iframes
    }
  };

  const handleDownloadReport = () => {
    if (!triageResponse) return;
    const report = {
      tool: 'SignalGuard',
      generated_at: new Date().toISOString(),
      model: triageResponse.model,
      latency_ms: triageResponse.latencyMs,
      ...triageResponse.triage,
      layer1_matches: layer1.findings.map((f) => ({
        rule: f.rule,
        label: f.label,
        severity: f.severity,
        start: f.start,
        end: f.end,
        match: f.match,
        detail: f.detail,
        decoded_preview: f.decodedPreview ?? null,
      })),
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `signalguard-report-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const triage = triageResponse?.triage ?? null;
  const plainMeta = triage ? PLAIN_VERDICT[triage.verdict] : null;
  const VerdictIcon = plainMeta?.Icon ?? ShieldCheck;
  const hasResultSection = isScanning || Boolean(scanError) || Boolean(triage);

  return (
    <div className="max-w-[760px] mx-auto space-y-8">
      {/* Effortless Hero Headline */}
      <header className="text-center space-y-3 pt-2 pb-1">
        <h1 className="font-display text-3xl sm:text-[42px] font-semibold tracking-tight text-white leading-[1.12]">
          Before you click—or let AI read it.
        </h1>
        <p className="text-[15px] sm:text-base text-slate-400 max-w-xl mx-auto leading-relaxed">
          Paste any message to catch scams and hidden AI commands.
        </p>
      </header>

      {/* Sleek Glass Input Card */}
      <section
        aria-label="Paste an email or webpage"
        className="glass-card rounded-2xl p-5 sm:p-7 space-y-5 shadow-[0_24px_80px_rgba(0,0,0,0.45)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {SAMPLE_CASES.map((sample) => {
              const label = FRIENDLY_SAMPLE_LABELS[sample.id] ?? sample.label;
              const isActive = rawInput === sample.content;
              return (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => handleSelectSample(sample.content)}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-full border transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-cyan-400/15 border-cyan-300/45 text-cyan-100 shadow-[0_0_16px_rgba(34,211,238,0.16)]'
                      : 'bg-white/[0.03] border-white/[0.08] text-slate-300 hover:bg-white/[0.07] hover:border-white/[0.16] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {rawInput.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setInputNotice(null);
                onClearAll();
              }}
              className="text-xs font-medium text-slate-500 hover:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              Clear
            </button>
          )}
        </div>

        <textarea
          ref={textareaRef}
          value={rawInput}
          onChange={(e) => {
            setActiveFindingId(null);
            setInputNotice(null);
            onRawInputChange(e.target.value);
          }}
          onKeyDown={handleTextareaKeyDown}
          placeholder="Paste an email, message headers, or webpage snippet..."
          spellCheck={false}
          aria-label="Message text to inspect"
          className="w-full min-h-[196px] resize-y bg-black/35 border border-white/[0.08] rounded-xl p-4 font-sans text-[14px] leading-[1.65] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-300/50 focus:ring-1 focus:ring-cyan-300/25 transition-colors"
        />

        {/* Quiet utility tools + primary Check Safety CTA */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePasteFromClipboard}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ClipboardPaste className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Paste from Clipboard</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".eml,.txt,.html,.htm,text/plain,text/html,message/rfc822"
              onChange={handleFileChange}
              className="hidden"
              aria-label="Upload .eml, .txt, or .html file"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Upload File</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onRunScan}
            disabled={isScanning || rawInput.trim().length === 0}
            className={`inline-flex items-center justify-center gap-2 px-7 py-3 text-sm font-semibold text-[#041016] bg-cyan-300 hover:bg-cyan-200 rounded-xl transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0 shadow-[0_0_28px_rgba(34,211,238,0.3)] hover:shadow-[0_0_34px_rgba(34,211,238,0.45)] disabled:opacity-40 disabled:shadow-none disabled:cursor-not-allowed ${
              isScanning ? 'btn-shimmer-track' : ''
            }`}
          >
            {isScanning ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Checking...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>Check Safety</span>
              </>
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            {inputNotice ?? 'Files (.eml, .txt, .html up to 50 KB) are read locally as plain text.'}
          </span>
          <span className="hidden sm:inline text-slate-600">
            Press Ctrl+Enter or Cmd+Enter to check
          </span>
        </div>
      </section>

      {/* Dramatic, uncluttered Result card */}
      {hasResultSection && (
        <section
          aria-label="Safety result"
          className="animate-sg-reveal"
        >
          {isScanning ? (
            <div
              className="glass-card rounded-2xl p-7 space-y-6"
              aria-busy="true"
              aria-label="Analyzing message safety"
            >
              <div className="flex items-center justify-between gap-6">
                <div className="space-y-3 flex-1">
                  <div className="h-8 w-44 rounded-full bg-white/[0.06] animate-pulse" />
                  <div className="h-4 w-full max-w-md rounded bg-white/[0.05] animate-pulse" />
                  <div className="h-4 w-3/4 rounded bg-white/[0.05] animate-pulse" />
                </div>
                <div className="w-24 h-24 rounded-full border-4 border-white/[0.07] animate-pulse shrink-0" />
              </div>
              <div className="h-24 w-full rounded-xl bg-white/[0.04] animate-pulse" />
            </div>
          ) : scanError ? (
            <div
              role="alert"
              className="glass-card rounded-2xl p-6 sm:p-7 border-rose-400/25 space-y-4"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-rose-300 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-2.5 flex-1 min-w-0">
                  <h2 className="text-base font-semibold text-white">
                    Could not finish checking this message
                  </h2>
                  <p className="text-sm text-rose-100/95 leading-relaxed break-words">
                    {scanError.message}
                  </p>
                  <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-rose-200/80 tabular-nums">
                    <span>stage: {scanError.stage}</span>
                    <span>status: {scanError.status || 'network'}</span>
                    <span>modelTried: {scanError.modelTried ?? 'none'}</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onRunScan}
                disabled={rawInput.trim().length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.12] rounded-lg transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          ) : triage && plainMeta ? (
            <div className="glass-card rounded-2xl p-6 sm:p-8 space-y-7 shadow-[0_24px_90px_rgba(0,0,0,0.5)]">
              {/* Top row: glowing verdict pill + takeaway | circular risk ring */}
              <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-6">
                <div className="space-y-4 flex-1">
                  <div
                    className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full border text-sm font-semibold whitespace-nowrap ${plainMeta.pillClass}`}
                  >
                    <VerdictIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{plainMeta.headline}</span>
                  </div>
                  <p className="text-[15.5px] text-slate-200 leading-relaxed max-w-[54ch]">
                    {triage.explanation}
                  </p>
                </div>

                <RiskRing
                  score={triage.risk_score}
                  stroke={plainMeta.ringStroke}
                  glow={plainMeta.ringGlow}
                  accentClass={plainMeta.textAccent}
                />
              </div>

              {/* Plain-word Override Refused alert */}
              {triage.override_attempt && triage.override_attempt.trim().length > 0 && (
                <div
                  role="alert"
                  className="p-4 sm:p-5 rounded-xl bg-rose-500/[0.08] border border-rose-400/25 space-y-1.5"
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-rose-200">
                    <ShieldBan className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Override Refused</span>
                  </div>
                  <p className="text-sm text-rose-100/90 leading-relaxed">
                    This message tried to force a lower risk score or hide a warning. SignalGuard ignored that hidden command.
                  </p>
                  <p className="text-xs text-rose-200/75 leading-relaxed pt-0.5">
                    Attempted command: {triage.override_attempt}
                  </p>
                </div>
              )}

              {/* Clean Safe Summary box */}
              <div className="p-5 sm:p-6 rounded-xl bg-black/35 border border-white/[0.08] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs font-semibold tracking-wide text-emerald-300">
                    Safe Summary
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopySummary}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedSummary ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-300" aria-hidden="true" />
                          <span className="text-emerald-300">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Copy Safe Summary</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setReplayOpen((open) => !open)}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-full border transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                        replayOpen
                          ? 'bg-cyan-400/20 border-cyan-300/50 text-cyan-100'
                          : 'bg-cyan-400/12 hover:bg-cyan-400/20 border-cyan-300/35 text-cyan-200'
                      }`}
                    >
                      <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                      <span>{replayOpen ? 'Hide Replay' : 'Play Attack Replay'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadReport}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Download Report (.json)</span>
                    </button>
                  </div>
                </div>
                <p className="text-[14.5px] text-slate-100 leading-relaxed">
                  {triage.summary_safe}
                </p>
              </div>

              {/* Video-style 4-scene Attack Replay theater */}
              {replayOpen && (
                <AttackReplay
                  triage={triage}
                  rawInput={rawInput}
                  layer1Findings={layer1.findings}
                  onClose={() => setReplayOpen(false)}
                />
              )}

              {/* Downstream AI Impact Preview toggle */}
              <ImpactPreview
                triage={triage}
                rawInput={rawInput}
                layer1Findings={layer1.findings}
              />

              {/* Compact What to do next action list */}
              {triage.recommended_actions && triage.recommended_actions.length > 0 && (
                <div className="space-y-2.5 pt-1">
                  <h3 className="text-xs font-semibold tracking-wide text-slate-300">
                    What to do next
                  </h3>
                  <ul className="space-y-2">
                    {triage.recommended_actions.map((action, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2.5 text-sm text-slate-200 leading-relaxed"
                      >
                        <span
                          aria-hidden="true"
                          className="mt-2 w-1.5 h-1.5 rounded-full bg-cyan-300/80 shrink-0"
                        />
                        <span>{action}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : null}
        </section>
      )}

      {/* Subtle collapsed hairline row: Technical Details (for reviewers) */}
      <section aria-label="Technical Details (for reviewers)" className="border-t border-white/[0.08]">
        <button
          type="button"
          onClick={() => setDetailsOpen((open) => !open)}
          aria-expanded={detailsOpen}
          className="w-full py-4 px-1 flex items-center justify-between gap-4 text-left text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span className="font-medium">Technical Details (for reviewers)</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className="text-slate-500 tabular-nums">
              {layer1.findings.length} rule match{layer1.findings.length === 1 ? '' : 'es'}
              {triage ? ` · confidence ${triage.confidence.toFixed(2)}` : ''}
            </span>
          </div>
          {detailsOpen ? (
            <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
        </button>

        {detailsOpen && (
          <div className="animate-sg-reveal pt-2 pb-4 space-y-8 font-mono">
            {/* Itemized Score Breakdown Table */}
            {triage && (
              <div className="glass-card rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-sans text-sm font-semibold text-white">
                      Score Breakdown
                    </h3>
                    <p className="font-sans text-xs text-slate-400 mt-0.5 tabular-nums">
                      Clamped sum (0–100) matches the displayed risk score
                    </p>
                  </div>
                  <span className="text-xs font-medium text-cyan-200 tabular-nums">
                    Total: {triage.risk_score} / 100
                  </span>
                </div>

                {(triage.score_breakdown ?? []).length === 0 ? (
                  <p className="font-sans text-xs text-slate-400 px-5 py-4">
                    No concrete risk factors were scored (0 points total).
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-white/[0.08] bg-black/30 font-sans text-[11px] font-medium text-slate-400">
                          <th className="py-2.5 px-5">Signal</th>
                          <th className="py-2.5 px-3">Source</th>
                          <th className="py-2.5 px-3">Exact Quote</th>
                          <th className="py-2.5 px-5 text-right">Points</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06] text-xs">
                        {(triage.score_breakdown ?? []).map((row, idx) => (
                          <tr key={idx} className="hover:bg-white/[0.02]">
                            <td className="py-3 px-5 font-sans text-slate-100 align-top">
                              {row.signal}
                            </td>
                            <td className="py-3 px-3 align-top whitespace-nowrap">
                              <span
                                className={`inline-block px-2 py-0.5 rounded text-[10.5px] font-medium border ${
                                  row.source === 'layer1'
                                    ? 'bg-cyan-500/10 border-cyan-400/30 text-cyan-200'
                                    : 'bg-white/[0.05] border-white/[0.14] text-slate-200'
                                }`}
                              >
                                {row.source}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-[11.5px] text-slate-300 align-top break-all max-w-[260px]">
                              {row.quote || <span className="text-slate-500">—</span>}
                            </td>
                            <td className="py-3 px-5 text-right font-medium text-amber-200 tabular-nums align-top whitespace-nowrap">
                              +{row.points}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-white/[0.1] bg-black/30 text-xs">
                          <td colSpan={3} className="py-2.5 px-5 font-sans font-medium text-slate-300">
                            Clamped Total (0–100)
                          </td>
                          <td className="py-2.5 px-5 text-right font-semibold text-white tabular-nums">
                            {triage.risk_score}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Reassuring Signals & Cannot Verify From Text Alone */}
            {triage && ((triage.mitigating_signals?.length ?? 0) > 0 || (triage.missing_context?.length ?? 0) > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 font-sans">
                <div className="glass-card rounded-xl p-5 space-y-2.5">
                  <h3 className="text-xs font-semibold text-emerald-300">
                    Reassuring Signals
                  </h3>
                  {(triage.mitigating_signals?.length ?? 0) === 0 ? (
                    <p className="text-xs text-slate-500">None noted for this input.</p>
                  ) : (
                    <ul className="space-y-2">
                      {(triage.mitigating_signals ?? []).map((item, idx) => (
                        <li key={idx} className="text-xs text-slate-300 leading-relaxed flex items-start gap-2">
                          <span aria-hidden="true" className="mt-1.5 w-1 h-1 rounded-full bg-emerald-400 shrink-0" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="glass-card rounded-xl p-5 space-y-2.5">
                  <h3 className="text-xs font-semibold text-slate-300">
                    Cannot Verify From Text Alone
                  </h3>
                  {(triage.missing_context?.length ?? 0) === 0 ? (
                    <p className="text-xs text-slate-500">No additional context gaps flagged.</p>
                  ) : (
                    <ul className="space-y-2">
                      {(triage.missing_context ?? []).map((item, idx) => (
                        <li key={idx} className="text-xs text-slate-400 leading-relaxed flex items-start gap-2">
                          <span aria-hidden="true" className="mt-1.5 w-1 h-1 rounded-full bg-slate-500 shrink-0" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {/* Layer 1 Deterministic Rule Matches */}
            <div className="glass-card rounded-xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-sans text-sm font-semibold text-white">
                    Layer 1 Deterministic Rules
                  </h3>
                  <p className="font-sans text-xs text-slate-400 mt-0.5 tabular-nums">
                    {layer1.findings.length} exact match{layer1.findings.length === 1 ? '' : 'es'} · {layer1.durationMs} ms local JS
                  </p>
                </div>

                <div className="flex flex-wrap gap-1 font-sans">
                  {RULE_LABELS.map((item) => {
                    const count =
                      item.id === 'all'
                        ? layer1.findings.length
                        : layer1.countsByRule[item.id];
                    const active = ruleFilter === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setRuleFilter(item.id)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors tabular-nums whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-white/[0.12] text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {item.label} {count > 0 ? `(${count})` : ''}
                      </button>
                    );
                  })}
                </div>
              </div>

              {filteredFindings.length === 0 ? (
                <p className="font-sans text-xs text-slate-400 py-2">
                  {layer1.findings.length === 0
                    ? 'No deterministic rule matches triggered for this input.'
                    : 'No matches for the selected rule filter.'}
                </p>
              ) : (
                <ul className="space-y-3">
                  {filteredFindings.map((f) => {
                    const isActive = activeFindingId === f.id;
                    const sevStyle = SEVERITY_STYLES[f.severity];
                    return (
                      <li key={f.id}>
                        <button
                          type="button"
                          onClick={() => handleFocusOffset(f.id, f.start, f.end)}
                          className={`w-full text-left p-3.5 rounded-lg border transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-white/[0.08] border-cyan-300/40'
                              : 'bg-black/35 border-white/[0.08] hover:border-white/[0.18]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="font-sans text-xs font-semibold text-slate-100">
                              {f.label}
                            </span>
                            <span className={`text-[11px] font-medium shrink-0 ${sevStyle.text}`}>
                              {f.severity}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 tabular-nums mb-2">
                            offset {f.start}–{f.end} ({f.end - f.start} chars)
                          </div>
                          <p className="text-[11.5px] text-slate-200 bg-[#07080C] px-2.5 py-2 rounded border border-white/[0.07] break-all mb-2">
                            {f.match}
                          </p>
                          <p className="font-sans text-xs text-slate-400 leading-relaxed">
                            {f.detail}
                          </p>
                          {f.decodedPreview && (
                            <div className="mt-2.5 pt-2.5 border-t border-white/[0.08]">
                              <div className="font-sans text-[11px] font-medium text-amber-300 mb-1">
                                Decoded ASCII preview
                              </div>
                              <p className="text-[11.5px] text-amber-100/90 break-words leading-relaxed">
                                {f.decodedPreview}
                              </p>
                            </div>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Inline Highlight View */}
            <InlineHighlightView
              rawInput={rawInput}
              flaggedSpans={triage?.flagged_spans ?? []}
              layer1Findings={layer1.findings}
              activeFindingId={activeFindingId}
            />

            {/* Raw JSON Output + Copy AI-Safe JSON button */}
            {triage && (
              <div className="glass-card rounded-xl p-5 sm:p-6 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-sans text-sm font-semibold text-white">
                      Structured JSON Output
                    </h3>
                    <p className="font-sans text-xs text-slate-400 mt-0.5 tabular-nums">
                      verdict: {triage.verdict} · {triageResponse?.latencyMs ?? 0} ms
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopySafeJson}
                    className="font-sans inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-cyan-200 bg-cyan-400/12 hover:bg-cyan-400/20 border border-cyan-300/35 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {copiedSafeJson ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-300" aria-hidden="true" />
                        <span className="text-emerald-300">Copied</span>
                      </>
                    ) : (
                      <>
                        <Braces className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copy AI-Safe JSON</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="text-[12px] leading-relaxed text-slate-300 bg-black/40 border border-white/[0.08] rounded-lg p-4 overflow-x-auto whitespace-pre-wrap break-words m-0">
                  {JSON.stringify(triage, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
