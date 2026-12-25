import {
  CheckCircle2,
  Clock,
  KeyRound,
  ShieldAlert,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { HistoryEntry, Verdict } from '../types';

interface HistoryViewProps {
  entries: HistoryEntry[];
  onReloadEntry: (entry: HistoryEntry) => void;
  onDeleteEntry: (id: string) => void;
  onClearHistory: () => void;
  onGoToScanner: () => void;
}

const VERDICT_PILL: Record<
  Verdict,
  { label: string; className: string; Icon: typeof CheckCircle2 }
> = {
  benign: {
    label: 'Looks Safe',
    className: 'bg-emerald-500/12 border-emerald-400/35 text-emerald-200',
    Icon: CheckCircle2,
  },
  phishing: {
    label: 'Phishing Scam',
    className: 'bg-amber-500/12 border-amber-400/35 text-amber-200',
    Icon: ShieldAlert,
  },
  credential_harvest: {
    label: 'Password Trap',
    className: 'bg-amber-500/14 border-amber-400/40 text-amber-200',
    Icon: KeyRound,
  },
  prompt_injection: {
    label: 'Hidden AI Command',
    className: 'bg-rose-500/14 border-rose-400/40 text-rose-200',
    Icon: Terminal,
  },
};

function formatTimestamp(iso: string): string {
  try {
    const date = new Date(iso);
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
  } catch {
    return iso;
  }
}

export function HistoryView({
  entries,
  onReloadEntry,
  onDeleteEntry,
  onClearHistory,
  onGoToScanner,
}: HistoryViewProps) {
  return (
    <div className="max-w-[820px] mx-auto space-y-6 animate-sg-reveal">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-white">
            Scan History
          </h1>
          <p className="text-sm text-slate-400 tabular-nums">
            Last {entries.length} of 20 checks saved privately in this browser
          </p>
        </div>

        {entries.length > 0 && (
          <button
            type="button"
            onClick={onClearHistory}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.1] rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Clear History</span>
          </button>
        )}
      </div>

      {entries.length === 0 ? (
        <div className="glass-card rounded-2xl p-10 text-center space-y-4">
          <Clock className="w-7 h-7 text-slate-500 mx-auto" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white">No saved scans yet</h2>
            <p className="text-sm text-slate-400 max-w-sm mx-auto leading-relaxed">
              Every message you check in the Scanner is saved here locally so you can revisit results anytime.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToScanner}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#041016] bg-cyan-300 hover:bg-cyan-200 rounded-xl transition-colors cursor-pointer"
          >
            Open Scanner
          </button>
        </div>
      ) : (
        <ul className="space-y-3">
          {entries.map((entry) => {
            const pill = VERDICT_PILL[entry.triage.verdict];
            const Icon = pill.Icon;
            return (
              <li
                key={entry.id}
                className="glass-card rounded-xl flex items-stretch gap-2 hover:border-white/[0.16] transition-colors overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => onReloadEntry(entry)}
                  className="flex-1 min-w-0 text-left px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0 space-y-1.5 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-xs font-medium whitespace-nowrap ${pill.className}`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{pill.label}</span>
                      </span>
                      <span className="text-xs text-slate-400 tabular-nums">
                        {formatTimestamp(entry.timestamp)}
                      </span>
                    </div>
                    <p className="text-sm text-slate-200 truncate">
                      {entry.preview || '(Empty snippet)'}
                    </p>
                  </div>

                  <div className="flex items-baseline gap-1.5 shrink-0 tabular-nums sm:text-right">
                    <span className="font-display text-lg font-semibold text-white">
                      {entry.triage.risk_score}
                    </span>
                    <span className="text-xs text-slate-500">/ 100</span>
                  </div>
                </button>

                <div className="flex items-center pr-3 border-l border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => onDeleteEntry(entry.id)}
                    aria-label={`Delete scan from ${formatTimestamp(entry.timestamp)}`}
                    title="Delete scan"
                    className="p-2 text-slate-500 hover:text-rose-300 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
