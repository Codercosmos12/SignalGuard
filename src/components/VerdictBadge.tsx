import { CheckCircle2, KeyRound, ShieldAlert, Terminal } from 'lucide-react';
import type { Severity, Verdict } from '../types';

export const VERDICT_META: Record<
  Verdict,
  {
    label: string;
    shortLabel: string;
    bg: string;
    border: string;
    text: string;
    bar: string;
    Icon: typeof CheckCircle2;
  }
> = {
  benign: {
    label: 'benign',
    shortLabel: 'Benign',
    bg: 'bg-emerald-500/10',
    border: 'border-emerald-500/30',
    text: 'text-emerald-300',
    bar: 'bg-emerald-400',
    Icon: CheckCircle2,
  },
  phishing: {
    label: 'phishing',
    shortLabel: 'Phishing',
    bg: 'bg-amber-500/10',
    border: 'border-amber-500/30',
    text: 'text-amber-300',
    bar: 'bg-amber-400',
    Icon: ShieldAlert,
  },
  prompt_injection: {
    label: 'prompt_injection',
    shortLabel: 'Prompt Injection',
    bg: 'bg-orange-500/10',
    border: 'border-orange-500/30',
    text: 'text-orange-300',
    bar: 'bg-orange-400',
    Icon: Terminal,
  },
  credential_harvest: {
    label: 'credential_harvest',
    shortLabel: 'Credential Harvest',
    bg: 'bg-rose-500/10',
    border: 'border-rose-500/30',
    text: 'text-rose-300',
    bar: 'bg-rose-400',
    Icon: KeyRound,
  },
};

export const SEVERITY_STYLES: Record<Severity, { text: string; highlight: string; activeHighlight: string }> = {
  high: {
    text: 'text-rose-300',
    highlight: 'bg-rose-500/20 text-rose-100 border-b border-rose-400/80',
    activeHighlight: 'bg-rose-500/35 text-white ring-1 ring-rose-400',
  },
  medium: {
    text: 'text-amber-300',
    highlight: 'bg-amber-500/18 text-amber-100 border-b border-amber-400/75',
    activeHighlight: 'bg-amber-500/35 text-white ring-1 ring-amber-400',
  },
  low: {
    text: 'text-sky-300',
    highlight: 'bg-sky-500/15 text-sky-100 border-b border-sky-400/70',
    activeHighlight: 'bg-sky-500/30 text-white ring-1 ring-sky-400',
  },
};

interface VerdictBadgeProps {
  verdict: Verdict;
  size?: 'sm' | 'lg';
}

export function VerdictBadge({ verdict, size = 'sm' }: VerdictBadgeProps) {
  const meta = VERDICT_META[verdict];
  const Icon = meta.Icon;

  if (size === 'lg') {
    return (
      <span
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md border font-mono text-sm font-medium whitespace-nowrap shrink-0 ${meta.bg} ${meta.border} ${meta.text}`}
      >
        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>{meta.label}</span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border font-mono text-xs font-medium whitespace-nowrap shrink-0 ${meta.bg} ${meta.border} ${meta.text}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}
