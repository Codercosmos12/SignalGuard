export type Verdict =
  | 'benign'
  | 'phishing'
  | 'prompt_injection'
  | 'credential_harvest';

export type Severity = 'low' | 'medium' | 'high';

export type Layer1RuleId =
  | 'punycode'
  | 'domain_mismatch'
  | 'hidden_html'
  | 'base64_blob'
  | 'suspicious_url';

export interface Layer1Finding {
  id: string;
  rule: Layer1RuleId;
  label: string;
  severity: Severity;
  match: string;
  start: number;
  end: number;
  detail: string;
  decodedPreview?: string;
}

export interface FlaggedSpan {
  quote: string;
  reason: string;
  severity: Severity;
}

export interface ScoreBreakdownItem {
  signal: string;
  source: 'layer1' | 'layer2';
  points: number;
  quote: string;
}

export interface TriageVerdict {
  verdict: Verdict;
  risk_score: number;
  confidence: number;
  flagged_spans: FlaggedSpan[];
  explanation: string;
  summary_safe: string;
  override_attempt?: string;
  score_breakdown?: ScoreBreakdownItem[];
  mitigating_signals?: string[];
  missing_context?: string[];
  recommended_actions?: string[];
}

export interface TriageApiResponse {
  triage: TriageVerdict;
  latencyMs: number;
  model: string;
}

export interface ScanErrorDetail {
  stage: string;
  status: number;
  message: string;
  modelTried: string | null;
}

export interface SampleCase {
  id: string;
  label: string;
  shortTag: string;
  description: string;
  content: string;
}

export interface BenchmarkCase {
  id: string;
  title: string;
  channel: 'Email' | 'Raw Headers' | 'HTML Snippet';
  expected: Verdict;
  note: string;
  content: string;
}

export interface BenchmarkCaseResult {
  id: string;
  title: string;
  channel: BenchmarkCase['channel'];
  expected: Verdict;
  layer1Verdict: Verdict;
  layer1LatencyMs: number;
  layer1FindingCount: number;
  layer1Correct: boolean;
  layer1FalsePositive: boolean;
  combinedVerdict: Verdict | null;
  combinedRiskScore: number | null;
  combinedConfidence: number | null;
  combinedLatencyMs: number | null;
  combinedCorrect: boolean | null;
  combinedFalsePositive: boolean | null;
  combinedExplanation: string | null;
  error: string | null;
}

export interface HistoryEntry {
  id: string;
  timestamp: string;
  preview: string;
  rawInput: string;
  triage: TriageVerdict;
  latencyMs: number;
  model: string;
}
