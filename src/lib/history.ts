import type { HistoryEntry, TriageVerdict, Verdict } from '../types';

const STORAGE_KEY = 'signalguard_scan_history_v1';
const MAX_HISTORY_ITEMS = 20;

const VALID_VERDICTS = new Set<Verdict>([
  'benign',
  'phishing',
  'prompt_injection',
  'credential_harvest',
]);

function isValidEntry(value: unknown): value is HistoryEntry {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || typeof v.timestamp !== 'string') return false;
  if (typeof v.preview !== 'string' || typeof v.rawInput !== 'string') return false;
  if (!v.triage || typeof v.triage !== 'object') return false;
  const t = v.triage as Record<string, unknown>;
  if (typeof t.verdict !== 'string' || !VALID_VERDICTS.has(t.verdict as Verdict)) return false;
  if (typeof t.risk_score !== 'number') return false;
  return true;
}

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidEntry).slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

export function saveHistory(entries: HistoryEntry[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_HISTORY_ITEMS)));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function buildPreview(rawInput: string): string {
  const collapsed = rawInput.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= 96) return collapsed;
  return `${collapsed.slice(0, 96)}...`;
}

export function createHistoryEntry(
  rawInput: string,
  triage: TriageVerdict,
  latencyMs: number,
  model: string
): HistoryEntry {
  return {
    id: `scan-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    preview: buildPreview(rawInput),
    rawInput,
    triage,
    latencyMs,
    model,
  };
}
