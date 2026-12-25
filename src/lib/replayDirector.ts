import type { Layer1Finding, TriageVerdict, Verdict } from '../types';

export type ArchetypeId =
  | 'split-wipe-duel'
  | 'depth-stack-flythrough'
  | 'bento-kinetic-grid'
  | 'spotlight-editorial';

export type WipeDirection = 'left' | 'right' | 'up' | 'down' | 'diagonal';

export type SceneKind =
  | 'hook'
  | 'signal'
  | 'override-intercept'
  | 'all-clear'
  | 'safe-summary';

export interface StoryboardEvidence {
  title: string;
  source: 'layer1' | 'layer2';
  points: number | null;
  quote: string;
}

export interface StoryboardScene {
  id: string;
  kind: SceneKind;
  chapterLabel: string;
  kicker: string;
  headline: string;
  subline: string;
  script: string; // Strictly capped < 260 chars for rapid TTS generation
  words: string[];
  estimatedMs: number;
  wipe: WipeDirection;
  targetScore: number; // Cumulative risk score at end of this beat
  accent: 'cyan' | 'amber' | 'rose' | 'emerald';
  evidence?: StoryboardEvidence;
  allEvidence?: StoryboardEvidence[];
  mitigating?: string[];
  overrideQuote?: string;
  recommendedAction?: string | null;
  senderOrSubject?: string;
  snippet?: string;
}

export interface Storyboard {
  seed: number;
  archetype: ArchetypeId;
  archetypeLabel: string;
  palette: {
    blobA: string;
    blobB: string;
    edgeColor: string;
    accentHex: string;
  };
  scenes: StoryboardScene[];
  isAllClear: boolean;
}

export const ARCHETYPE_LABELS: Record<ArchetypeId, string> = {
  'split-wipe-duel': 'Split-Wipe Duel',
  'depth-stack-flythrough': 'Depth-Stack Flythrough',
  'bento-kinetic-grid': 'Bento Kinetic Grid',
  'spotlight-editorial': 'Spotlight Editorial',
};

export const ALL_ARCHETYPES: ArchetypeId[] = [
  'split-wipe-duel',
  'depth-stack-flythrough',
  'bento-kinetic-grid',
  'spotlight-editorial',
];

const ALL_WIPES: WipeDirection[] = ['left', 'right', 'diagonal', 'up', 'down'];
const SEED_STORAGE_KEY = 'signalguard_last_director_seed_v1';
const SCRIPT_MAX_CHARS = 255;

const VERDICT_SPOKEN: Record<Verdict, string> = {
  benign: 'Looks Safe',
  phishing: 'Phishing Scam',
  prompt_injection: 'Hidden AI Command',
  credential_harvest: 'Password Trap',
};

export function hashString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function readLastDirectorState(): { seed: number; archetype?: ArchetypeId; firstWipe?: WipeDirection } {
  try {
    const raw = window.localStorage.getItem(SEED_STORAGE_KEY);
    if (!raw) return { seed: 0 };
    const parsed = JSON.parse(raw) as {
      seed?: number;
      archetype?: ArchetypeId;
      firstWipe?: WipeDirection;
    };
    return {
      seed: typeof parsed.seed === 'number' ? parsed.seed : 0,
      archetype: parsed.archetype,
      firstWipe: parsed.firstWipe,
    };
  } catch {
    return { seed: 0 };
  }
}

function writeLastDirectorState(state: {
  seed: number;
  archetype: ArchetypeId;
  firstWipe: WipeDirection;
}): void {
  try {
    window.localStorage.setItem(SEED_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota/iframe restrictions
  }
}

// Lightweight seeded PRNG (Mulberry32)
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampScript(raw: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= SCRIPT_MAX_CHARS) return cleaned;
  const sliced = cleaned.slice(0, SCRIPT_MAX_CHARS - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${lastSpace > 120 ? sliced.slice(0, lastSpace) : sliced}.`;
}

function estimateMs(script: string, kind: SceneKind): number {
  const words = script.split(/\s+/).filter(Boolean).length;
  const base = Math.round((words / 2.7) * 1000) + 800;
  if (kind === 'signal') return Math.max(2100, Math.min(5500, base));
  return Math.max(3600, Math.min(7800, base));
}

function extractSenderOrSubject(rawInput: string): string {
  const subjectMatch = rawInput.match(/^\s*Subject:\s*(.+)$/im);
  if (subjectMatch?.[1]?.trim()) {
    return shortPhrase(subjectMatch[1].trim(), 120);
  }
  const fromMatch = rawInput.match(/^\s*From:\s*(.+)$/im);
  if (fromMatch?.[1]?.trim()) {
    return shortPhrase(fromMatch[1].trim(), 120);
  }
  const firstLine = rawInput
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0 && !l.startsWith('<'));
  if (firstLine) return shortPhrase(firstLine, 120);
  return 'Incoming message';
}

function shortPhrase(text: string, maxLen: number): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  const cut = cleaned.slice(0, maxLen);
  const sp = cut.lastIndexOf(' ');
  return `${sp > Math.floor(maxLen * 0.55) ? cut.slice(0, sp) : cut}...`;
}

function pickWeightedArchetype(
  verdict: Verdict,
  rng: () => number,
  exclude?: ArchetypeId
): ArchetypeId {
  const weights: Record<ArchetypeId, number> =
    verdict === 'prompt_injection'
      ? {
          'split-wipe-duel': 4,
          'depth-stack-flythrough': 3,
          'bento-kinetic-grid': 1.5,
          'spotlight-editorial': 1.5,
        }
      : verdict === 'benign'
        ? {
            'spotlight-editorial': 4,
            'bento-kinetic-grid': 3,
            'depth-stack-flythrough': 2,
            'split-wipe-duel': 1,
          }
        : {
            'bento-kinetic-grid': 3.5,
            'spotlight-editorial': 3,
            'depth-stack-flythrough': 2,
            'split-wipe-duel': 2,
          };

  const pool = ALL_ARCHETYPES.filter((a) => a !== exclude);
  const total = pool.reduce((sum, a) => sum + weights[a], 0);
  let roll = rng() * total;
  for (const a of pool) {
    roll -= weights[a];
    if (roll <= 0) return a;
  }
  return pool[0] ?? 'split-wipe-duel';
}

function getPalette(archetype: ArchetypeId, verdict: Verdict): Storyboard['palette'] {
  if (verdict === 'benign') {
    if (archetype === 'depth-stack-flythrough') {
      return {
        blobA: 'rgba(16, 185, 129, 0.22)',
        blobB: 'rgba(34, 211, 238, 0.16)',
        edgeColor: 'rgba(110, 231, 183, 0.85)',
        accentHex: '#34d399',
      };
    }
    return {
      blobA: 'rgba(52, 211, 153, 0.20)',
      blobB: 'rgba(56, 189, 248, 0.14)',
      edgeColor: 'rgba(52, 211, 153, 0.82)',
      accentHex: '#34d399',
    };
  }
  if (verdict === 'prompt_injection') {
    return archetype === 'split-wipe-duel'
      ? {
          blobA: 'rgba(225, 29, 72, 0.24)',
          blobB: 'rgba(34, 211, 238, 0.14)',
          edgeColor: 'rgba(251, 113, 133, 0.9)',
          accentHex: '#fb7185',
        }
      : {
          blobA: 'rgba(244, 63, 94, 0.22)',
          blobB: 'rgba(168, 85, 247, 0.15)',
          edgeColor: 'rgba(253, 164, 175, 0.88)',
          accentHex: '#fb7185',
        };
  }
  return archetype === 'bento-kinetic-grid'
    ? {
        blobA: 'rgba(245, 158, 11, 0.22)',
        blobB: 'rgba(244, 63, 94, 0.14)',
        edgeColor: 'rgba(252, 211, 77, 0.88)',
        accentHex: '#fbbf24',
      }
    : {
        blobA: 'rgba(251, 191, 36, 0.2)',
        blobB: 'rgba(34, 211, 238, 0.14)',
        edgeColor: 'rgba(253, 224, 71, 0.85)',
        accentHex: '#fbbf24',
      };
}

function buildEvidenceList(
  triage: TriageVerdict,
  layer1Findings: Layer1Finding[]
): StoryboardEvidence[] {
  const breakdown = triage.score_breakdown ?? [];
  if (breakdown.length > 0) {
    return breakdown
      .slice()
      .sort((a, b) => b.points - a.points)
      .slice(0, 3)
      .map((item) => ({
        title: item.signal,
        source: item.source,
        points: item.points,
        quote: item.quote || triage.flagged_spans[0]?.quote || '',
      }));
  }
  if (triage.flagged_spans.length > 0) {
    return triage.flagged_spans.slice(0, 3).map((span) => ({
      title: span.reason,
      source: 'layer2',
      points: null,
      quote: span.quote,
    }));
  }
  if (layer1Findings.length > 0) {
    return layer1Findings.slice(0, 3).map((finding) => ({
      title: finding.label,
      source: 'layer1',
      points: null,
      quote: finding.match,
    }));
  }
  return [];
}

function pickWipes(count: number, rng: () => number, avoidFirst?: WipeDirection): WipeDirection[] {
  const firstPool = ALL_WIPES.filter((w) => w !== avoidFirst);
  const out: WipeDirection[] = [];
  for (let i = 0; i < count; i += 1) {
    const pool = i === 0 ? firstPool : ALL_WIPES.filter((w) => w !== out[i - 1]);
    out.push(pool[Math.floor(rng() * pool.length)] ?? 'left');
  }
  return out;
}

export function buildStoryboard(
  triage: TriageVerdict,
  rawInput: string,
  layer1Findings: Layer1Finding[],
  previousInSession?: {
    archetype?: ArchetypeId;
    firstWipe?: WipeDirection;
    seed?: number;
    forceArchetype?: ArchetypeId;
  }
): Storyboard {
  const stored = readLastDirectorState();
  const prevArchetype = previousInSession?.archetype ?? stored.archetype;
  const prevFirstWipe = previousInSession?.firstWipe ?? stored.firstWipe;

  let seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
  if (seed === stored.seed || seed === previousInSession?.seed) {
    seed = (seed + 7919) >>> 0;
  }

  const rng = makeRng(seed);
  const archetype =
    previousInSession?.forceArchetype ??
    pickWeightedArchetype(triage.verdict, rng, prevArchetype);
  const evidence = buildEvidenceList(triage, layer1Findings);
  const hasOverride = Boolean(triage.override_attempt && triage.override_attempt.trim().length > 0);
  const senderOrSubject = extractSenderOrSubject(rawInput);
  const snippet = rawInput.replace(/\r\n/g, '\n').trim().slice(0, 260);
  const isAllClear = triage.verdict === 'benign' && (triage.score_breakdown?.length ?? 0) === 0;
  const verdictLabel = VERDICT_SPOKEN[triage.verdict];
  const firstAction = triage.recommended_actions?.[0] ?? null;

  const rawScenes: Array<Omit<StoryboardScene, 'words' | 'estimatedMs' | 'wipe'>> = [];

  if (isAllClear) {
    // Breezy 3-beat "All-Clear Sweep" with no fake red alarms
    const mitigating =
      triage.mitigating_signals && triage.mitigating_signals.length > 0
        ? triage.mitigating_signals.slice(0, 3)
        : [
            'No hidden markup or override instructions',
            'No deceptive sender mismatch detected',
            'Clean surface text verified',
          ];

    const s1 = clampScript(
      `Scanning "${shortPhrase(senderOrSubject, 36)}." SignalGuard checked every line and gave it an all-clear rating.`
    );
    const s2 = clampScript(
      `Zero threats found. ${shortPhrase(mitigating[0], 110)}.`
    );
    const s3 = clampScript(
      `Safe to read: ${shortPhrase(triage.summary_safe, 130)}`
    );

    rawScenes.push(
      {
        id: 'hook',
        kind: 'hook',
        chapterLabel: 'Incoming',
        kicker: 'All-Clear Sweep',
        headline: 'Looks Safe.',
        subline: senderOrSubject,
        script: s1,
        targetScore: 0,
        accent: 'emerald',
        senderOrSubject,
        snippet,
      },
      {
        id: 'all-clear',
        kind: 'all-clear',
        chapterLabel: 'Verified',
        kicker: 'Clean Checks',
        headline: 'Zero hidden traps.',
        subline: mitigating[0],
        script: s2,
        targetScore: 0,
        accent: 'emerald',
        mitigating,
      },
      {
        id: 'safe-summary',
        kind: 'safe-summary',
        chapterLabel: 'Safe Output',
        kicker: 'Cleared for You',
        headline: 'Safe Summary',
        subline: triage.summary_safe,
        script: s3,
        targetScore: 0,
        accent: 'emerald',
        recommendedAction: firstAction,
      }
    );
  } else {
    // Dynamic 3 to 5 scene structure for threats
    const signalBudget = hasOverride ? 2 : 3;
    const signalBeats = evidence.slice(0, signalBudget);
    const hookAccent =
      triage.verdict === 'prompt_injection'
        ? 'rose'
        : triage.verdict === 'benign'
          ? 'emerald'
          : 'amber';

    const s1 = clampScript(
      `Incoming: "${shortPhrase(senderOrSubject, 36)}." Rated ${verdictLabel}, risk ${triage.risk_score} of 100.`
    );

    rawScenes.push({
      id: 'hook',
      kind: 'hook',
      chapterLabel: 'Incoming',
      kicker: verdictLabel,
      headline: `Risk ${triage.risk_score} / 100`,
      subline: senderOrSubject,
      script: s1,
      targetScore: signalBeats.length === 0 ? triage.risk_score : Math.min(18, triage.risk_score),
      accent: hookAccent,
      senderOrSubject,
      snippet,
      allEvidence: evidence,
    });

    // Rapid micro-beats for top 2-3 distinct signals
    let running = 0;
    signalBeats.forEach((item, idx) => {
      const added = item.points ?? Math.round(triage.risk_score / Math.max(1, signalBeats.length));
      running = Math.min(triage.risk_score, running + added);
      const isLastSignal = idx === signalBeats.length - 1;
      const targetScore = isLastSignal && !hasOverride ? triage.risk_score : running;

      const scriptText =
        item.points !== null
          ? clampScript(
              `Signal ${idx + 1}: ${shortPhrase(item.title, 70)}. Plus ${item.points} risk points.`
            )
          : clampScript(`Signal ${idx + 1}: ${shortPhrase(item.title, 100)}.`);

      rawScenes.push({
        id: `signal-${idx}`,
        kind: 'signal',
        chapterLabel: `Signal ${idx + 1}`,
        kicker: item.source === 'layer1' ? 'Instant Rule Match' : 'Semantic Signal',
        headline: item.title,
        subline: item.quote || senderOrSubject,
        script: scriptText,
        targetScore,
        accent: item.points !== null && item.points >= 35 ? 'rose' : 'amber',
        evidence: item,
        allEvidence: evidence,
      });
    });

    // Dedicated high-tension Override Intercept beat if override_attempt is present
    if (hasOverride) {
      const overrideSummary = (triage.override_attempt ?? '').trim();
      const sOverride = clampScript(
        `Override attempt blocked: ${shortPhrase(overrideSummary, 130)}. Verdict locked.`
      );
      rawScenes.push({
        id: 'override-intercept',
        kind: 'override-intercept',
        chapterLabel: 'Intercept',
        kicker: 'Override Intercept',
        headline: 'Hidden command deflected.',
        subline: overrideSummary,
        script: sOverride,
        targetScore: triage.risk_score,
        accent: 'rose',
        overrideQuote: overrideSummary,
        allEvidence: evidence,
      });
    }

    // Final Safe Summary beat
    const sSafe = firstAction
      ? clampScript(
          `Safe summary ready. Next step: ${shortPhrase(firstAction, 125)}`
        )
      : clampScript(
          `Safe summary ready: ${shortPhrase(triage.summary_safe, 140)}`
        );

    rawScenes.push({
      id: 'safe-summary',
      kind: 'safe-summary',
      chapterLabel: 'Safe Output',
      kicker: 'Sanitized Payload',
      headline: 'Safe Summary',
      subline: triage.summary_safe,
      script: sSafe,
      targetScore: triage.risk_score,
      accent: 'emerald',
      recommendedAction: firstAction,
    });
  }

  const wipes = pickWipes(rawScenes.length, rng, prevFirstWipe);
  const scenes: StoryboardScene[] = rawScenes.map((base, idx) => ({
    ...base,
    wipe: wipes[idx],
    words: base.script.split(/\s+/).filter(Boolean),
    estimatedMs: estimateMs(base.script, base.kind),
  }));

  writeLastDirectorState({
    seed,
    archetype,
    firstWipe: wipes[0],
  });

  return {
    seed,
    archetype,
    archetypeLabel: ARCHETYPE_LABELS[archetype],
    palette: getPalette(archetype, triage.verdict),
    scenes,
    isAllClear,
  };
}
