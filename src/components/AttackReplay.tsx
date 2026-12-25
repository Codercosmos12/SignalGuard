import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Pause,
  Play,
  RotateCcw,
  ShieldBan,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Layer1Finding, TriageVerdict } from '../types';
import {
  ALL_ARCHETYPES,
  type ArchetypeId,
  type Storyboard,
  type StoryboardScene,
  type WipeDirection,
  buildStoryboard,
  hashString,
} from '../lib/replayDirector';
import { type SfxSeverity, sfxEngine } from '../lib/sfxEngine';

interface AttackReplayProps {
  triage: TriageVerdict;
  rawInput: string;
  layer1Findings: Layer1Finding[];
  onClose: () => void;
}

const FALLBACK_SCENE_MS = 4000;
const BREATH_PAUSE_MS = 220;
const HANDOFF_MS = 420;
const WAVE_BAR_COUNT = 18;

const TEXT_SCAN_KEYFRAMES = `
@keyframes sgTextScanSweep {
  0% { transform: translateX(-120%); }
  100% { transform: translateX(220%); }
}
@keyframes sgTextLineGlow {
  0%, 100% { background-position: 200% 0; }
  50% { background-position: 0% 0; }
}
`;

// Module-level Blob URL cache keyed strictly by scanId + sceneIndex (verifying script matches)
const ttsBlobUrlCache = new Map<string, { script: string; url: string }>();

interface PreparedSlot {
  audio: HTMLAudioElement | null;
  script: string;
}

function getTtsCacheKey(scanId: string, sceneIndex: number): string {
  return `${scanId}:${sceneIndex}`;
}

function getCachedTtsUrl(scanId: string, sceneIndex: number, sceneScript: string): string | null {
  const entry = ttsBlobUrlCache.get(getTtsCacheKey(scanId, sceneIndex));
  if (!entry || entry.script !== sceneScript) return null;
  return entry.url;
}

function setGlobalActiveUtterance(utter: SpeechSynthesisUtterance | null): void {
  if (typeof window === 'undefined') return;
  (window as unknown as { __sgActiveUtterance?: SpeechSynthesisUtterance | null }).__sgActiveUtterance = utter;
}

function pickBestEnglishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const preferred = [
    /Google US English/i,
    /Microsoft.*Natural/i,
    /Samantha/i,
    /Daniel/i,
    /Karen/i,
    /Alex/i,
    /Google UK English/i,
  ];
  for (const pat of preferred) {
    const match = voices.find((v) => pat.test(v.name) && v.lang.startsWith('en'));
    if (match) return match;
  }
  return (
    voices.find((v) => v.lang.toLowerCase() === 'en-us') ??
    voices.find((v) => v.lang.startsWith('en')) ??
    voices[0]
  );
}

function cancelSpeech(): void {
  setGlobalActiveUtterance(null);
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // Ignore synthesis cancel errors inside sandboxes
    }
  }
}

function easeOutExpo(t: number): number {
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

function easeInCubic(t: number): number {
  return t * t * t;
}

function applyIncomingTransform(
  el: HTMLDivElement | null,
  archetype: ArchetypeId,
  wipe: WipeDirection,
  progress: number,
  reducedMotion: boolean
): void {
  if (!el) return;
  const e = easeOutExpo(Math.max(0, Math.min(1, progress)));
  if (reducedMotion) {
    el.style.opacity = `${e}`;
    el.style.transform = 'none';
    el.style.clipPath = 'none';
    return;
  }
  if (e >= 0.999) {
    el.style.opacity = '1';
    el.style.transform = 'translate3d(0, 0, 0) scale(1)';
    el.style.clipPath = 'inset(0% 0% 0% 0%)';
    return;
  }
  const inv = 1 - e;
  if (archetype === 'depth-stack-flythrough') {
    el.style.opacity = `${Math.min(1, e * 1.35)}`;
    el.style.transform = `perspective(1100px) translate3d(${(inv * 36).toFixed(1)}%, ${(inv * 8).toFixed(1)}%, ${(-inv * 180).toFixed(1)}px) rotateY(${(-inv * 24).toFixed(2)}deg)`;
    el.style.clipPath = 'none';
  } else if (wipe === 'right') {
    el.style.opacity = `${Math.min(1, 0.25 + e * 0.75)}`;
    el.style.transform = `translate3d(${(-inv * 104).toFixed(2)}%, 0, 0)`;
    el.style.clipPath = `inset(0% ${(inv * 48).toFixed(1)}% 0% 0%)`;
  } else if (wipe === 'up') {
    el.style.opacity = `${Math.min(1, 0.25 + e * 0.75)}`;
    el.style.transform = `translate3d(0, ${(inv * 82).toFixed(2)}%, 0)`;
    el.style.clipPath = `inset(${(inv * 42).toFixed(1)}% 0% 0% 0%)`;
  } else if (wipe === 'down') {
    el.style.opacity = `${Math.min(1, 0.25 + e * 0.75)}`;
    el.style.transform = `translate3d(0, ${(-inv * 82).toFixed(2)}%, 0)`;
    el.style.clipPath = `inset(0% 0% ${(inv * 42).toFixed(1)}% 0%)`;
  } else if (wipe === 'diagonal') {
    el.style.opacity = `${Math.min(1, 0.2 + e * 0.8)}`;
    el.style.transform = `translate3d(${(-inv * 88).toFixed(2)}%, ${(inv * 22).toFixed(2)}%, 0) skewX(${(-inv * 6).toFixed(2)}deg)`;
    el.style.clipPath = `inset(0% ${(inv * 35).toFixed(1)}% 0% 0%)`;
  } else {
    el.style.opacity = `${Math.min(1, 0.25 + e * 0.75)}`;
    el.style.transform = `translate3d(${(inv * 104).toFixed(2)}%, 0, 0)`;
    el.style.clipPath = `inset(0% 0% 0% ${(inv * 48).toFixed(1)}%)`;
  }
}

function applyOutgoingTransform(
  el: HTMLDivElement | null,
  archetype: ArchetypeId,
  wipe: WipeDirection,
  progress: number,
  reducedMotion: boolean
): void {
  if (!el) return;
  const e = easeInCubic(Math.max(0, Math.min(1, progress)));
  if (reducedMotion) {
    el.style.opacity = `${Math.max(0, 1 - e)}`;
    el.style.transform = 'none';
    return;
  }
  const scale = 1 - e * 0.08;
  el.style.opacity = `${Math.max(0, 1 - e)}`;
  if (archetype === 'depth-stack-flythrough') {
    el.style.transform = `perspective(1100px) translate3d(${(-e * 42).toFixed(1)}%, 0, ${(-e * 180).toFixed(1)}px) rotateY(${(e * 22).toFixed(2)}deg) scale(${scale.toFixed(3)})`;
  } else {
    const xDir = wipe === 'right' ? 78 : wipe === 'left' ? -78 : wipe === 'diagonal' ? 62 : 0;
    const yDir = wipe === 'up' ? -64 : wipe === 'down' ? 64 : wipe === 'diagonal' ? -18 : 0;
    el.style.transform = `translate3d(${(e * xDir).toFixed(2)}%, ${(e * yDir).toFixed(2)}%, 0) scale(${scale.toFixed(3)})`;
  }
}

function accentClasses(accent: StoryboardScene['accent']) {
  if (accent === 'emerald') {
    return {
      text: 'text-emerald-300',
      hex: '#34d399',
      softBg: 'bg-emerald-500/[0.1]',
      border: 'border-emerald-400/35',
      pill: 'bg-emerald-400/15 border-emerald-400/40 text-emerald-200',
    };
  }
  if (accent === 'rose') {
    return {
      text: 'text-rose-300',
      hex: '#fb7185',
      softBg: 'bg-rose-500/[0.1]',
      border: 'border-rose-400/35',
      pill: 'bg-rose-400/15 border-rose-400/40 text-rose-200',
    };
  }
  if (accent === 'amber') {
    return {
      text: 'text-amber-300',
      hex: '#fbbf24',
      softBg: 'bg-amber-500/[0.1]',
      border: 'border-amber-400/35',
      pill: 'bg-amber-400/15 border-amber-400/40 text-amber-200',
    };
  }
  return {
    text: 'text-cyan-300',
    hex: '#22d3ee',
    softBg: 'bg-cyan-500/[0.1]',
    border: 'border-cyan-400/35',
    pill: 'bg-cyan-400/15 border-cyan-400/40 text-cyan-200',
  };
}

function ThreatBrackets({ color }: { color: string }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1 left-1 w-3 h-3 border-t-2 border-l-2 animate-pulse"
        style={{ borderColor: color }}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1 right-1 w-3 h-3 border-t-2 border-r-2 animate-pulse"
        style={{ borderColor: color }}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-1 left-1 w-3 h-3 border-b-2 border-l-2 animate-pulse"
        style={{ borderColor: color }}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-1 right-1 w-3 h-3 border-b-2 border-r-2 animate-pulse"
        style={{ borderColor: color }}
      />
    </>
  );
}

function ScanBeamOverlay({ isPlaying }: { isPlaying: boolean }) {
  return (
    <div
      aria-hidden="true"
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        width: '42%',
        pointerEvents: 'none',
        zIndex: 20,
        background:
          'linear-gradient(90deg, transparent, rgba(56,189,248,0.34), rgba(244,63,94,0.42), transparent)',
        borderRight: '2px solid #38bdf8',
        boxShadow: '2px 0 14px rgba(56,189,248,0.75)',
        willChange: 'transform',
        animation: `sgTextScanSweep ${isPlaying ? '1.5s' : '2.8s'} linear infinite`,
      }}
    />
  );
}

function ScannableQuoteText({
  isPlaying,
  text,
  mono = true,
  className = '',
}: {
  isPlaying: boolean;
  text: string;
  mono?: boolean;
  className?: string;
}) {
  return (
    <p
      className={`relative z-10 text-xs sm:text-[13px] leading-relaxed whitespace-normal break-words ${
        mono ? 'font-mono' : 'font-sans'
      } ${className}`}
      style={{
        backgroundImage:
          'linear-gradient(90deg, rgba(226,232,240,0.88) 0%, rgba(226,232,240,0.92) 38%, rgba(255,255,255,1) 50%, rgba(56,189,248,0.98) 56%, rgba(226,232,240,0.9) 70%, rgba(226,232,240,0.88) 100%)',
        backgroundSize: '220% 100%',
        WebkitBackgroundClip: 'text',
        backgroundClip: 'text',
        color: 'transparent',
        animation: `sgTextLineGlow ${isPlaying ? '2.2s' : '3.6s'} ease-in-out infinite`,
      }}
    >
      {text}
    </p>
  );
}

function QuotedEvidence({
  text,
  accent,
  mono = true,
  isPlaying = true,
}: {
  text: string;
  accent: StoryboardScene['accent'];
  mono?: boolean;
  isPlaying?: boolean;
}) {
  const tone = accentClasses(accent);
  return (
    <div className="relative overflow-hidden rounded-lg bg-black/60 border border-white/[0.1] p-3">
      <ThreatBrackets color={tone.hex} />
      <ScanBeamOverlay isPlaying={isPlaying} />
      <ScannableQuoteText text={text} mono={mono} isPlaying={isPlaying} className="px-1" />
    </div>
  );
}

function BadgeStrip({ scene }: { scene: StoryboardScene }) {
  const items = scene.allEvidence ?? (scene.evidence ? [scene.evidence] : []);
  if (items.length === 0 || scene.kind === 'safe-summary' || scene.kind === 'all-clear') return null;

  return (
    <div className="flex flex-wrap gap-1.5">
      {items.slice(0, 3).map((item, idx) => {
        const active = scene.evidence?.title === item.title;
        return (
          <span
            key={`${scene.id}-b-${idx}`}
            className={`animate-sg-badge-pop inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10.5px] font-mono tabular-nums ${
              active
                ? 'bg-amber-400/20 border-amber-300/50 text-amber-100'
                : 'bg-white/[0.04] border-white/[0.1] text-slate-300'
            }`}
            style={{ animationDelay: `${100 + idx * 90}ms` }}
          >
            <span className="truncate max-w-[120px] font-sans">{item.title}</span>
            {item.points !== null && <span className="text-amber-300 font-semibold">+{item.points}</span>}
          </span>
        );
      })}
    </div>
  );
}

interface SceneViewProps {
  scene: StoryboardScene;
  allScenes: StoryboardScene[];
  sceneIndex: number;
  archetype: ArchetypeId;
  initialScore: number;
  finalRiskScore: number;
  isPlaying: boolean;
  isOutgoing?: boolean;
}

function ScoreReadout({
  initialScore,
  isOutgoing,
  className = '',
  prefix = '',
}: {
  initialScore: number;
  isOutgoing?: boolean;
  className?: string;
  prefix?: string;
}) {
  return (
    <span data-sg-score={isOutgoing ? undefined : 'true'} className={className}>
      {prefix}
      {initialScore}
    </span>
  );
}

/* ======== ARCHETYPE 1: SPLIT-WIPE DUEL (50% / 50% vertical split + glowing diagonal seam) ======== */
function SplitWipeDuelLayout({ scene, initialScore, finalRiskScore, isPlaying, isOutgoing }: SceneViewProps) {
  const tone = accentClasses(scene.accent);
  const rawText =
    scene.kind === 'override-intercept'
      ? scene.overrideQuote || scene.subline
      : scene.kind === 'hook'
        ? scene.snippet || scene.subline
        : scene.subline;

  return (
    <div className="relative h-full w-full grid grid-cols-2 gap-0 rounded-xl overflow-hidden border border-white/[0.12] bg-[#080A11]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-[-16px] left-1/2 -translate-x-1/2 w-[3px] -skew-x-6 z-20"
        style={{
          background: `linear-gradient(180deg, transparent, ${tone.hex}, #34d399, transparent)`,
          boxShadow: `0 0 18px ${tone.hex}`,
        }}
      />

      <div className="p-4 sm:p-6 pr-6 sm:pr-8 bg-rose-950/25 flex flex-col justify-between min-w-0">
        <div className="space-y-2.5 min-w-0">
          <span className="inline-flex items-center px-2 py-0.5 rounded bg-rose-500/15 border border-rose-400/35 text-[10px] font-mono uppercase tracking-wider text-rose-200">
            Raw Input
          </span>
          <QuotedEvidence
            text={rawText}
            accent={scene.kind === 'all-clear' ? 'emerald' : 'rose'}
            mono={scene.kind !== 'safe-summary'}
            isPlaying={isPlaying}
          />
        </div>
        <div className="text-[11px] font-mono text-rose-200/75 tabular-nums pt-2">
          {scene.kind === 'override-intercept' ? (
            'PAYLOAD INTERCEPTED'
          ) : (
            <>
              RISK <ScoreReadout initialScore={initialScore} isOutgoing={isOutgoing} /> / {Math.max(100, finalRiskScore)}
            </>
          )}
        </div>
      </div>

      <div className="p-4 sm:p-6 pl-6 sm:pl-8 bg-emerald-950/20 flex flex-col justify-between min-w-0">
        <div className="space-y-2.5 min-w-0">
          <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-mono uppercase tracking-wider ${tone.pill}`}>
            SignalGuard
          </span>
          <h3 className="font-display text-lg sm:text-2xl font-semibold text-white leading-[1.14]">
            {scene.headline}
          </h3>
          {scene.kind === 'override-intercept' ? (
            <svg viewBox="0 0 180 42" className="w-full h-10 overflow-visible" aria-hidden="true">
              <g transform="translate(115, 21)">
                <polygon
                  points="0,-16 14,-8 14,8 0,16 -14,8 -14,-8"
                  fill="rgba(16,185,129,0.22)"
                  stroke="#34d399"
                  strokeWidth="1.8"
                  className="animate-sg-shield-pulse"
                />
              </g>
              <g className="animate-sg-packet-deflect">
                <rect x="18" y="15" width="14" height="12" rx="3" fill="#f43f5e" />
              </g>
              <line x1="132" y1="21" x2="170" y2="21" stroke="rgba(52,211,153,0.65)" strokeWidth="2" />
            </svg>
          ) : scene.kind === 'all-clear' && scene.mitigating ? (
            <ul className="space-y-1.5">
              {scene.mitigating.slice(0, 2).map((m, i) => (
                <li key={i} className="flex items-start gap-1.5 text-[11px] text-emerald-100">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="line-clamp-2">{m}</span>
                </li>
              ))}
            </ul>
          ) : (
            <BadgeStrip scene={scene} />
          )}
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-emerald-300 font-medium pt-2">
          {scene.kind === 'override-intercept' ? (
            <ShieldBan className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">{scene.recommendedAction ?? scene.kicker}</span>
        </div>
      </div>
    </div>
  );
}

/* ======== ARCHETYPE 2: DEPTH-STACK FLYTHROUGH (3 fanned overlapping 3D cards) ======== */
function DepthStackFlythroughLayout({
  scene,
  allScenes,
  sceneIndex,
  initialScore,
  isPlaying,
  isOutgoing,
}: SceneViewProps) {
  const tone = accentClasses(scene.accent);
  const prevScene = allScenes[(sceneIndex - 1 + allScenes.length) % allScenes.length];
  const nextScene = allScenes[(sceneIndex + 1) % allScenes.length];

  return (
    <div
      className="relative h-full w-full flex items-center justify-center overflow-hidden"
      style={{ perspective: '1100px' }}
    >
      <div
        aria-hidden="true"
        className="absolute w-[56%] h-[78%] rounded-2xl border border-white/[0.1] bg-[#0B0E17]/75 p-4 flex flex-col justify-between opacity-55"
        style={{ transform: 'translate3d(-44%, 2%, -130px) rotateY(24deg) scale(0.84)' }}
      >
        <span className="text-[10px] font-mono text-slate-400 uppercase">{prevScene.chapterLabel}</span>
        <div className="font-display text-sm font-semibold text-slate-300 line-clamp-2">
          {prevScene.headline}
        </div>
      </div>

      <div
        aria-hidden="true"
        className="absolute w-[56%] h-[78%] rounded-2xl border border-white/[0.1] bg-[#0B0E17]/75 p-4 flex flex-col justify-between opacity-55"
        style={{ transform: 'translate3d(44%, 2%, -130px) rotateY(-24deg) scale(0.84)' }}
      >
        <span className="text-[10px] font-mono text-slate-400 uppercase">{nextScene.chapterLabel}</span>
        <div className="font-display text-sm font-semibold text-slate-300 line-clamp-2">
          {nextScene.headline}
        </div>
      </div>

      <div
        className="relative z-10 w-[72%] sm:w-[66%] max-h-[92%] rounded-2xl bg-[#0D111D]/95 border border-white/[0.18] p-5 sm:p-6 space-y-3"
        style={{
          transform: 'translate3d(0, 0, 36px) rotateY(0deg)',
          boxShadow: `0 24px 70px rgba(0,0,0,0.75), 0 0 0 1px ${tone.hex}33`,
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <span className={`inline-flex px-2 py-0.5 rounded-full border text-[10px] font-medium ${tone.pill}`}>
              {scene.kicker}
            </span>
            <h3 className="font-display text-xl sm:text-[24px] font-semibold text-white leading-[1.12] truncate">
              {scene.headline}
            </h3>
          </div>
          <div className="text-right shrink-0 tabular-nums">
            {scene.kind === 'signal' && scene.evidence?.points !== null && scene.evidence?.points !== undefined ? (
              <div className={`font-mono text-2xl font-bold leading-none ${tone.text}`}>
                +{scene.evidence.points}
              </div>
            ) : (
              <ScoreReadout
                initialScore={initialScore}
                isOutgoing={isOutgoing}
                className={`font-mono text-2xl font-bold leading-none ${tone.text}`}
              />
            )}
            <div className="text-[9.5px] font-mono text-slate-400 mt-1">
              {scene.kind === 'signal' && scene.evidence?.points !== null ? 'PTS' : 'RISK'}
            </div>
          </div>
        </div>

        <QuotedEvidence
          text={scene.kind === 'hook' ? (scene.snippet || scene.subline) : (scene.overrideQuote || scene.subline)}
          accent={scene.accent}
          mono={scene.kind !== 'safe-summary'}
          isPlaying={isPlaying}
        />

        <BadgeStrip scene={scene} />
      </div>
    </div>
  );
}

/* ======== ARCHETYPE 3: BENTO KINETIC GRID (2x2 asymmetric dashboard grid) ======== */
function BentoKineticGridLayout({ scene, initialScore, finalRiskScore, isPlaying, isOutgoing }: SceneViewProps) {
  const tone = accentClasses(scene.accent);
  const quoteText =
    scene.kind === 'override-intercept'
      ? scene.overrideQuote || scene.subline
      : scene.kind === 'hook'
        ? scene.snippet || scene.subline
        : scene.subline;

  return (
    <div className="h-full w-full grid grid-cols-12 grid-rows-2 gap-2.5">
      <div
        className={`animate-sg-bento-left col-span-8 row-span-1 rounded-xl border p-3.5 sm:p-4 flex flex-col justify-between min-w-0 ${tone.softBg} ${tone.border}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className={`text-[10.5px] font-mono uppercase tracking-wider ${tone.text}`}>
            {scene.kicker}
          </span>
          <span className="text-[10px] font-mono text-slate-400 truncate">
            {scene.chapterLabel}
          </span>
        </div>
        <div className="mt-1.5 min-w-0">
          <QuotedEvidence
            text={quoteText}
            accent={scene.accent}
            mono={scene.kind !== 'safe-summary'}
            isPlaying={isPlaying}
          />
        </div>
      </div>

      <div className="animate-sg-bento-right col-span-4 row-span-1 rounded-xl bg-black/60 border border-white/[0.12] p-3.5 flex flex-col items-center justify-center text-center tabular-nums">
        <span className="text-[10px] font-mono uppercase text-slate-400 mb-1">Risk</span>
        <ScoreReadout
          initialScore={initialScore}
          isOutgoing={isOutgoing}
          className={`font-mono text-3xl sm:text-4xl font-bold leading-none ${tone.text}`}
        />
        <span className="text-[10px] font-mono text-slate-500 mt-1">/ {Math.max(100, finalRiskScore)}</span>
      </div>

      <div className="animate-sg-bento-bottom col-span-5 row-span-1 rounded-xl bg-black/55 border border-white/[0.1] p-3.5 flex flex-col justify-between min-w-0">
        <span className="text-[10px] font-mono uppercase text-slate-400">Active Finding</span>
        <h3 className="font-display text-sm sm:text-base font-semibold text-white leading-snug line-clamp-2">
          {scene.headline}
        </h3>
        {scene.evidence?.points !== null && scene.evidence?.points !== undefined ? (
          <span className="font-mono text-xs font-semibold text-amber-300 tabular-nums">
            +{scene.evidence.points} pts · {scene.evidence.source}
          </span>
        ) : (
          <span className="font-mono text-[10.5px] text-emerald-300">
            {scene.kind === 'override-intercept' ? 'Blocked' : 'Verified'}
          </span>
        )}
      </div>

      <div className="animate-sg-bento-top col-span-7 row-span-1 rounded-xl bg-[#0D101B]/90 border border-white/[0.11] p-3.5 flex flex-col justify-center gap-2 min-w-0">
        {scene.kind === 'all-clear' && scene.mitigating ? (
          <div className="space-y-1">
            {scene.mitigating.slice(0, 2).map((m, i) => (
              <div key={i} className="flex items-center gap-1.5 text-[11px] text-emerald-100 truncate">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" aria-hidden="true" />
                <span className="truncate">{m}</span>
              </div>
            ))}
          </div>
        ) : (
          <>
            <BadgeStrip scene={scene} />
            <p className="text-[11px] text-slate-300 truncate">
              {scene.recommendedAction ?? 'Isolated as plain untrusted data by SignalGuard.'}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/* ======== ARCHETYPE 4: SPOTLIGHT EDITORIAL (left-anchored huge headline + full-bleed ribbon) ======== */
function SpotlightEditorialLayout({ scene, initialScore, isPlaying, isOutgoing }: SceneViewProps) {
  const tone = accentClasses(scene.accent);
  const ribbonText =
    scene.kind === 'override-intercept'
      ? scene.overrideQuote || scene.subline
      : scene.kind === 'hook'
        ? scene.senderOrSubject || scene.subline
        : scene.subline;

  return (
    <div className="h-full w-full flex flex-col justify-between py-2">
      <div className="text-left pl-4 border-l-2 space-y-1.5 max-w-[82%]" style={{ borderColor: tone.hex }}>
        <div className={`text-[11px] font-mono uppercase tracking-[0.2em] ${tone.text}`}>
          {scene.kicker}
          {scene.kind === 'signal' && scene.evidence?.points !== null && scene.evidence?.points !== undefined ? (
            `  //  +${scene.evidence.points} PTS`
          ) : (
            <>
              {'  //  RISK '}
              <ScoreReadout initialScore={initialScore} isOutgoing={isOutgoing} />
            </>
          )}
        </div>
        <h3 className="font-display text-3xl sm:text-[42px] font-bold tracking-tight text-white leading-[1.03]">
          {scene.headline}
        </h3>
      </div>

      <div
        className="relative overflow-hidden animate-sg-ribbon-whip -mx-4 sm:-mx-6 px-5 sm:px-8 py-3.5 border-y flex items-center justify-between gap-4"
        style={{
          background:
            scene.kind === 'safe-summary' || scene.kind === 'all-clear'
              ? 'linear-gradient(90deg, rgba(16,185,129,0.22), rgba(16,185,129,0.08))'
              : 'linear-gradient(90deg, rgba(255,255,255,0.09), rgba(0,0,0,0.65))',
          borderColor: `${tone.hex}55`,
        }}
      >
        <ScanBeamOverlay isPlaying={isPlaying} />
        <ScannableQuoteText
          text={ribbonText}
          mono={scene.kind !== 'safe-summary'}
          isPlaying={isPlaying}
          className="flex-1 min-w-0"
        />
        {scene.kind === 'signal' && scene.evidence?.points !== null && scene.evidence?.points !== undefined ? (
          <span className={`font-mono text-lg sm:text-xl font-bold shrink-0 tabular-nums ${tone.text}`}>
            +{scene.evidence.points}
          </span>
        ) : (
          <ScoreReadout
            initialScore={initialScore}
            isOutgoing={isOutgoing}
            className={`font-mono text-lg sm:text-xl font-bold shrink-0 tabular-nums ${tone.text}`}
          />
        )}
      </div>

      <div className="flex items-center justify-between gap-3 text-[11px] text-slate-400">
        <BadgeStrip scene={scene} />
        {scene.recommendedAction && (
          <span className="truncate text-emerald-300 hidden sm:inline">
            {scene.recommendedAction}
          </span>
        )}
      </div>
    </div>
  );
}

function renderArchetypeScene(props: SceneViewProps) {
  switch (props.archetype) {
    case 'split-wipe-duel':
      return <SplitWipeDuelLayout {...props} />;
    case 'depth-stack-flythrough':
      return <DepthStackFlythroughLayout {...props} />;
    case 'bento-kinetic-grid':
      return <BentoKineticGridLayout {...props} />;
    default:
      return <SpotlightEditorialLayout {...props} />;
  }
}

export function AttackReplay({
  triage,
  rawInput,
  layer1Findings,
  onClose,
}: AttackReplayProps) {
  const scanId = useMemo(
    () =>
      hashString(
        `${rawInput.slice(0, 500)}|${triage.verdict}|${triage.risk_score}|${triage.summary_safe.slice(0, 120)}`
      ),
    [rawInput, triage.verdict, triage.risk_score, triage.summary_safe]
  );

  const reducedMotion = useMemo(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    []
  );

  const [storyboard, setStoryboard] = useState<Storyboard>(() =>
    buildStoryboard(triage, rawInput, layer1Findings)
  );
  const [sceneIdx, setSceneIdx] = useState(0);
  const [transitionSeq, setTransitionSeq] = useState(0);
  const [exiting, setExiting] = useState<{
    scene: StoryboardScene;
    allScenes: StoryboardScene[];
    sceneIndex: number;
    archetype: ArchetypeId;
    wipe: WipeDirection;
    score: number;
    key: number;
  } | null>(null);
  const [prevScore, setPrevScore] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [sfxOn, setSfxOn] = useState(true);
  const [voiceBadge, setVoiceBadge] = useState<'gemini' | 'browser' | 'captions'>('browser');

  // Playback run isolation refs (zero stale callbacks or overlapping audio)
  const playbackRunIdRef = useRef(0);
  const preparedSlotsRef = useRef<Map<string, PreparedSlot>>(new Map());
  const abortControllersRef = useRef<AbortController[]>([]);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  // Direct DOM refs mutated inside rAF — ZERO React setState calls per frame!
  const incomingRef = useRef<HTMLDivElement | null>(null);
  const outgoingRef = useRef<HTMLDivElement | null>(null);
  const chapterBarRefs = useRef<Array<HTMLDivElement | null>>([]);
  const wordRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const waveRectRefs = useRef<Array<SVGRectElement | null>>([]);
  const coordsRef = useRef<HTMLSpanElement | null>(null);

  const rafRef = useRef<number | null>(null);
  const advanceTimerRef = useRef<number | null>(null);
  const safetyTimerRef = useRef<number | null>(null);
  const sfxTimeoutsRef = useRef<number[]>([]);
  const sceneStartPerfRef = useRef<number>(0);
  const pausedElapsedRef = useRef<number>(0);
  const handoffStartRef = useRef<number>(0);
  const lastWordIdxRef = useRef<number>(-1);
  const lastCoordsTickRef = useRef<number>(0);

  const isPlayingRef = useRef(false);
  const isMutedRef = useRef(false);
  const sfxOnRef = useRef(true);
  const sceneIdxRef = useRef(0);
  const voiceModeRef = useRef<'gemini' | 'browser' | 'captions'>('browser');
  const prevScoreRef = useRef(0);
  const storyboardRef = useRef(storyboard);
  const lastScanIdRef = useRef(scanId);

  isPlayingRef.current = isPlaying;
  isMutedRef.current = isMuted;
  sfxOnRef.current = sfxOn;
  sceneIdxRef.current = sceneIdx;
  voiceModeRef.current = voiceBadge;
  storyboardRef.current = storyboard;

  const activeScene = storyboard.scenes[sceneIdx] ?? storyboard.scenes[0];

  const stopAllMediaAndTimers = useCallback(() => {
    playbackRunIdRef.current += 1;

    for (const ac of abortControllersRef.current) {
      try {
        ac.abort();
      } catch {
        // Ignore abort errors
      }
    }
    abortControllersRef.current = [];

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    if (safetyTimerRef.current !== null) {
      window.clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
    for (const id of sfxTimeoutsRef.current) window.clearTimeout(id);
    sfxTimeoutsRef.current = [];
    sfxEngine.stopAll();
    cancelSpeech();

    if (activeAudioRef.current) {
      try {
        activeAudioRef.current.onended = null;
        activeAudioRef.current.pause();
      } catch {
        // Ignore pause errors
      }
      activeAudioRef.current = null;
    }

    for (const slot of preparedSlotsRef.current.values()) {
      if (slot.audio) {
        try {
          slot.audio.onended = null;
          slot.audio.pause();
        } catch {
          // Ignore pause errors
        }
      }
    }
  }, []);

  const scheduleSfxForScene = useCallback((scene: StoryboardScene, runId: number) => {
    if (!sfxOnRef.current) return;
    sfxEngine.unlock();
    sfxEngine.playPanelWhoosh(scene.wipe);

    const queue = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        if (playbackRunIdRef.current === runId && isPlayingRef.current && sfxOnRef.current) {
          fn();
        }
      }, ms);
      sfxTimeoutsRef.current.push(id);
    };

    if (scene.kind === 'signal') {
      const sev: SfxSeverity =
        (scene.evidence?.points ?? 0) >= 35
          ? 'high'
          : (scene.evidence?.points ?? 0) >= 18
            ? 'medium'
            : 'low';
      queue(() => sfxEngine.playThreatLock(sev), 160);
      const count = Math.min(3, (scene.allEvidence ?? []).length || 1);
      for (let i = 0; i < count; i += 1) {
        queue(() => sfxEngine.playTelemetryTick(i), 140 + i * 90);
      }
    } else if (scene.kind === 'override-intercept') {
      queue(() => sfxEngine.playShieldDeflect(), 210);
    } else if (scene.kind === 'safe-summary' || scene.kind === 'all-clear') {
      queue(() => sfxEngine.playSafeChord(), 240);
    } else if (scene.kind === 'hook' && triage.risk_score > 0) {
      queue(() => sfxEngine.playTelemetryTick(0), 190);
      queue(() => sfxEngine.playTelemetryTick(1), 280);
    }
  }, [triage.risk_score]);

  const setChapterBarScale = useCallback((idx: number, ratio: number) => {
    const clamped = Math.max(0, Math.min(1, ratio));
    const el = chapterBarRefs.current[idx];
    if (el) {
      el.style.transform = `scaleX(${clamped.toFixed(4)})`;
    }
  }, []);

  const updateWordHighlights = useCallback((ratio: number, playing: boolean) => {
    const words = wordRefs.current;
    const total = words.length;
    if (total === 0) return;
    const activeIdx = ratio >= 0.99 ? total : Math.min(total - 1, Math.floor(ratio * total));
    if (activeIdx === lastWordIdxRef.current) return;
    lastWordIdxRef.current = activeIdx;

    for (let i = 0; i < total; i += 1) {
      const span = words[i];
      if (!span) continue;
      if (i === activeIdx && playing) {
        span.style.color = '#ffffff';
        span.style.fontWeight = '600';
      } else if (i < activeIdx || ratio >= 0.99) {
        span.style.color = '#e2e8f0';
        span.style.fontWeight = '400';
      } else {
        span.style.color = '#64748b';
        span.style.fontWeight = '400';
      }
    }
  }, []);

  const runSceneLoop = useCallback(
    (runId: number, idx: number, durationMs: number, audioEl: HTMLAudioElement | null, exitWipe: WipeDirection) => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      const board = storyboardRef.current;
      const scene = board.scenes[idx];
      if (!scene) return;

      // Sync chapter bars for prior & future scenes once
      for (let i = 0; i < board.scenes.length; i += 1) {
        if (i < idx) setChapterBarScale(i, 1);
        else if (i > idx) setChapterBarScale(i, 0);
      }

      const fromScore = prevScoreRef.current;
      const toScore = scene.targetScore;
      lastWordIdxRef.current = -1;
      handoffStartRef.current = performance.now();
      sceneStartPerfRef.current = performance.now() - pausedElapsedRef.current;

      const tick = (now: number) => {
        if (playbackRunIdRef.current !== runId || !isPlayingRef.current) return;

        // 1. Direct DOM handoff transforms (zero React re-renders)
        const handoffElapsed = now - handoffStartRef.current;
        const hp = Math.min(1, handoffElapsed / HANDOFF_MS);
        applyIncomingTransform(incomingRef.current, board.archetype, scene.wipe, hp, reducedMotion);
        if (outgoingRef.current) {
          applyOutgoingTransform(outgoingRef.current, board.archetype, exitWipe, hp, reducedMotion);
        }

        // 2. Direct DOM risk score counter easing (zero React re-renders)
        const sp = Math.min(1, handoffElapsed / 720);
        const easedScore = Math.round(fromScore + (toScore - fromScore) * (1 - Math.pow(1 - sp, 3)));
        const scoreEl = incomingRef.current?.querySelector<HTMLElement>('[data-sg-score="true"]');
        if (scoreEl) {
          scoreEl.textContent = String(easedScore);
        }

        // 3. Direct DOM chapter progress bar & word-by-word caption highlight
        let ratio = 0;
        if (audioEl && !audioEl.paused && Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
          ratio = Math.min(1, audioEl.currentTime / audioEl.duration);
          pausedElapsedRef.current = audioEl.currentTime * 1000;
        } else {
          const elapsed = now - sceneStartPerfRef.current;
          pausedElapsedRef.current = elapsed;
          ratio = Math.min(1, elapsed / durationMs);
        }
        setChapterBarScale(idx, ratio);
        updateWordHighlights(ratio, true);

        // 4. Direct DOM drifting grid coordinates
        if (coordsRef.current && now - lastCoordsTickRef.current > 110) {
          lastCoordsTickRef.current = now;
          const x = Math.round(118 + Math.sin(now * 0.0012) * 34);
          const y = Math.round(46 + Math.cos(now * 0.0009) * 18);
          coordsRef.current.textContent = `X:${x} Y:${y}`;
        }

        // 5. Direct DOM animated SVG waveform bars
        const voiceLive = !isMutedRef.current && (voiceModeRef.current === 'gemini' || voiceModeRef.current === 'browser');
        const energy = voiceLive ? 0.92 : sfxOnRef.current ? 0.45 : 0.16;
        for (let i = 0; i < WAVE_BAR_COUNT; i += 1) {
          const rect = waveRectRefs.current[i];
          if (!rect) continue;
          const w = 0.48 + 0.36 * Math.sin(now * 0.012 + i * 0.65) + 0.16 * Math.cos(now * 0.019 - i * 0.9);
          const h = Math.max(2, Math.round(Math.max(0.14, Math.min(1, w * energy)) * 14));
          rect.setAttribute('height', String(h));
          rect.setAttribute('y', String(Math.round((16 - h) / 2)));
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [reducedMotion, setChapterBarScale, updateWordHighlights]
  );

  // Forward declaration via ref so startSceneAt can schedule itself cleanly
  const startSceneAtRef = useRef<(idx: number, runId: number, fromBoard?: Storyboard) => void>(() => {});

  const startSceneAt = useCallback(
    (idx: number, runId: number, fromBoard?: Storyboard) => {
      if (playbackRunIdRef.current !== runId) return;
      const board = fromBoard ?? storyboardRef.current;
      const scene = board.scenes[idx];
      if (!scene) return;

      // Clear prior scene timers/audio before starting exact t=0 sync
      if (advanceTimerRef.current !== null) {
        window.clearTimeout(advanceTimerRef.current);
        advanceTimerRef.current = null;
      }
      if (safetyTimerRef.current !== null) {
        window.clearTimeout(safetyTimerRef.current);
        safetyTimerRef.current = null;
      }
      cancelSpeech();
      if (activeAudioRef.current) {
        try {
          activeAudioRef.current.onended = null;
          activeAudioRef.current.pause();
        } catch {
          // Ignore pause error
        }
        activeAudioRef.current = null;
      }

      const cachedUrl = getCachedTtsUrl(scanId, idx, scene.script);
      let readyAudio = preparedSlotsRef.current.get(`${runId}:${idx}`)?.audio ?? null;
      if (!readyAudio && cachedUrl && !isMutedRef.current) {
        const instantAudio = new Audio(cachedUrl);
        instantAudio.preload = 'auto';
        readyAudio = instantAudio;
        preparedSlotsRef.current.set(`${runId}:${idx}`, {
          audio: instantAudio,
          script: scene.script,
        });
      }
      const hasReadyAudio = readyAudio !== null;
      const hasFiniteAudio =
        readyAudio !== null && Number.isFinite(readyAudio.duration) && readyAudio.duration > 0;

      const advanceAfterPause = () => {
        if (playbackRunIdRef.current !== runId || !isPlayingRef.current) return;
        if (advanceTimerRef.current !== null) return;
        setChapterBarScale(idx, 1);
        updateWordHighlights(1, false);
        advanceTimerRef.current = window.setTimeout(() => {
          advanceTimerRef.current = null;
          if (playbackRunIdRef.current !== runId || !isPlayingRef.current) return;
          if (idx < board.scenes.length - 1) {
            const current = board.scenes[idx];
            prevScoreRef.current = current.targetScore;
            setPrevScore(current.targetScore);
            setExiting({
              scene: current,
              allScenes: board.scenes,
              sceneIndex: idx,
              archetype: board.archetype,
              wipe: board.scenes[idx + 1].wipe,
              score: current.targetScore,
              key: Date.now() + idx,
            });
            setSceneIdx(idx + 1);
            setTransitionSeq((n) => n + 1);
            startSceneAtRef.current(idx + 1, runId, board);
          } else {
            cancelSpeech();
            setIsPlaying(false);
          }
        }, hasFiniteAudio ? BREATH_PAUSE_MS : 80);
      };

      // Schedule SFX synced to t = 0
      scheduleSfxForScene(scene, runId);

      const speakWithBrowserVoice = (onDone: () => void) => {
        try {
          if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
            const utter = new SpeechSynthesisUtterance(scene.script);
            const v = pickBestEnglishVoice();
            if (v) utter.voice = v;
            utter.rate = 1.0;
            utter.pitch = 1.0;
            activeUtteranceRef.current = utter;
            setGlobalActiveUtterance(utter);
            utter.onend = () => {
              if (activeUtteranceRef.current === utter) {
                activeUtteranceRef.current = null;
                setGlobalActiveUtterance(null);
              }
              if (playbackRunIdRef.current === runId) {
                onDone();
              }
            };
            utter.onerror = (ev) => {
              if (activeUtteranceRef.current === utter) {
                activeUtteranceRef.current = null;
                setGlobalActiveUtterance(null);
              }
              if (ev.error === 'canceled' || ev.error === 'interrupted') return;
              if (playbackRunIdRef.current === runId) {
                onDone();
              }
            };
            if (window.speechSynthesis.paused) {
              window.speechSynthesis.resume();
            }
            window.speechSynthesis.speak(utter);
            setVoiceBadge('browser');
          } else {
            setVoiceBadge('captions');
          }
        } catch {
          setVoiceBadge('captions');
        }
        const wordEstMs = Math.max(FALLBACK_SCENE_MS, scene.words.length * 460 + 2200);
        safetyTimerRef.current = window.setTimeout(() => {
          if (playbackRunIdRef.current === runId) {
            onDone();
          }
        }, wordEstMs);
      };

      // Start narration synchronously at exact t = 0 with zero network wait
      const wordDurationMs = Math.max(FALLBACK_SCENE_MS, scene.words.length * 400);
      let durationMs = wordDurationMs;
      let activeEl: HTMLAudioElement | null = null;

      if (!isMutedRef.current && hasReadyAudio && readyAudio) {
        readyAudio.currentTime = 0;
        readyAudio.muted = false;
        activeEl = readyAudio;
        activeAudioRef.current = readyAudio;
        durationMs = hasFiniteAudio ? readyAudio.duration * 1000 : wordDurationMs;
        setVoiceBadge('gemini');

        readyAudio.onended = () => {
          if (playbackRunIdRef.current === runId) {
            advanceAfterPause();
          }
        };

        const ceilingMs = hasFiniteAudio
          ? Math.round(readyAudio.duration * 1000) + 800
          : wordDurationMs + 1600;
        safetyTimerRef.current = window.setTimeout(() => {
          if (playbackRunIdRef.current === runId) {
            advanceAfterPause();
          }
        }, ceilingMs);

        readyAudio.play().catch(() => {
          if (playbackRunIdRef.current !== runId) return;
          if (safetyTimerRef.current !== null) {
            window.clearTimeout(safetyTimerRef.current);
            safetyTimerRef.current = null;
          }
          activeAudioRef.current = null;
          speakWithBrowserVoice(advanceAfterPause);
        });
      } else if (!isMutedRef.current) {
        speakWithBrowserVoice(advanceAfterPause);
      } else {
        setVoiceBadge('captions');
        safetyTimerRef.current = window.setTimeout(advanceAfterPause, FALLBACK_SCENE_MS);
      }

      // Trigger zero-setState 60fps rAF loop at t = 0
      pausedElapsedRef.current = 0;
      const exitWipe = scene.wipe;
      runSceneLoop(runId, idx, durationMs, activeEl, exitWipe);
    },
    [runSceneLoop, scanId, scheduleSfxForScene, setChapterBarScale, updateWordHighlights]
  );

  startSceneAtRef.current = startSceneAt;

  // Start Scene 1 immediately at t = 0 ms; only use cached /api/tts if already present in memory
  const playImmediately = useCallback(
    (board: Storyboard, startIndex = 0) => {
      stopAllMediaAndTimers();
      sfxEngine.unlock();

      const runId = playbackRunIdRef.current;
      preparedSlotsRef.current.clear();
      setExiting(null);
      prevScoreRef.current = 0;
      setPrevScore(0);
      setSceneIdx(startIndex);
      setTransitionSeq((n) => n + 1);
      setIsPlaying(true);
      isPlayingRef.current = true;

      // Kick off Scene 1 visual entrance, scanline, SFX, and voice synchronously at t = 0 ms
      startSceneAt(startIndex, runId, board);
    },
    [startSceneAt, stopAllMediaAndTimers]
  );

  // Initial mount: launch immediately at t = 0 ms
  useEffect(() => {
    sfxEngine.unlock();
    sfxEngine.setEnabled(sfxOnRef.current);
    playImmediately(storyboard, 0);
    return () => {
      stopAllMediaAndTimers();
      sfxEngine.setVoiceActive(false);
    };
    // Run only once on initial mount; scanId changes are handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // If underlying scan changes while open, rebuild & play immediately
  useEffect(() => {
    if (lastScanIdRef.current === scanId) return;
    lastScanIdRef.current = scanId;
    const nextBoard = buildStoryboard(triage, rawInput, layer1Findings, {
      archetype: storyboard.archetype,
      seed: storyboard.seed,
    });
    setStoryboard(nextBoard);
    storyboardRef.current = nextBoard;
    playImmediately(nextBoard, 0);
  }, [scanId, triage, rawInput, layer1Findings, storyboard.archetype, storyboard.seed, playImmediately]);

  useEffect(() => {
    sfxEngine.setEnabled(sfxOn);
  }, [sfxOn]);

  useEffect(() => {
    sfxEngine.setVoiceActive(
      isPlaying && !isMuted && (voiceBadge === 'gemini' || voiceBadge === 'browser')
    );
  }, [isPlaying, isMuted, voiceBadge]);

  const handleTogglePlay = () => {
    sfxEngine.unlock();

    if (isPlaying) {
      stopAllMediaAndTimers();
      setIsPlaying(false);
      isPlayingRef.current = false;
      return;
    }

    const runId = playbackRunIdRef.current + 1;
    playbackRunIdRef.current = runId;
    setIsPlaying(true);
    isPlayingRef.current = true;
    const targetIdx =
      sceneIdxRef.current >= storyboard.scenes.length - 1 && pausedElapsedRef.current >= 3800
        ? 0
        : sceneIdxRef.current;

    if (targetIdx === 0 && sceneIdxRef.current !== 0) {
      setSceneIdx(0);
      setTransitionSeq((n) => n + 1);
    }

    startSceneAt(targetIdx, runId, storyboardRef.current);
  };

  const handleRestart = () => {
    sfxEngine.unlock();
    playImmediately(storyboardRef.current, 0);
  };

  // Deterministic cycling: (currentIndex + 1) % 4
  const handleRemixCut = () => {
    sfxEngine.unlock();
    const currentIdx = ALL_ARCHETYPES.indexOf(storyboardRef.current.archetype);
    const nextArchetype = ALL_ARCHETYPES[(currentIdx + 1) % ALL_ARCHETYPES.length];
    const nextBoard = buildStoryboard(triage, rawInput, layer1Findings, {
      archetype: storyboardRef.current.archetype,
      forceArchetype: nextArchetype,
      seed: storyboardRef.current.seed,
    });
    setStoryboard(nextBoard);
    storyboardRef.current = nextBoard;
    playImmediately(nextBoard, 0);
  };

  const handleChapterClick = (idx: number) => {
    sfxEngine.unlock();
    stopAllMediaAndTimers();
    const runId = playbackRunIdRef.current;
    const current = storyboardRef.current.scenes[sceneIdxRef.current];
    if (current && idx !== sceneIdxRef.current) {
      prevScoreRef.current = current.targetScore;
      setPrevScore(current.targetScore);
      setExiting({
        scene: current,
        allScenes: storyboardRef.current.scenes,
        sceneIndex: sceneIdxRef.current,
        archetype: storyboardRef.current.archetype,
        wipe: storyboardRef.current.scenes[idx].wipe,
        score: current.targetScore,
        key: Date.now() + idx,
      });
    }
    pausedElapsedRef.current = 0;
    setSceneIdx(idx);
    setTransitionSeq((n) => n + 1);
    setIsPlaying(true);
    isPlayingRef.current = true;
    startSceneAt(idx, runId, storyboardRef.current);
  };

  const handleToggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    isMutedRef.current = nextMuted;
    if (nextMuted) {
      cancelSpeech();
      if (activeAudioRef.current) {
        activeAudioRef.current.muted = true;
        activeAudioRef.current.pause();
      }
      setVoiceBadge('captions');
    }
  };

  const handleClose = () => {
    stopAllMediaAndTimers();
    onClose();
  };

  const badgeText =
    voiceBadge === 'gemini'
      ? 'Kore Voice'
      : voiceBadge === 'browser'
        ? 'Browser Voice'
        : 'Captions';

  return (
    <div
      role="region"
      aria-label="Attack Replay kinetic theater"
      className="animate-sg-reveal rounded-2xl border border-white/[0.12] bg-[#06070B] overflow-hidden shadow-[0_32px_100px_rgba(0,0,0,0.72)]"
    >
      <style>{TEXT_SCAN_KEYFRAMES}</style>
      {/* Top chrome bar with live SVG waveform bars */}
      <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-black/55">
        <div className="flex items-center gap-2 min-w-0 text-xs text-slate-300 tabular-nums">
          <span className="font-semibold text-white shrink-0">Attack Replay</span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="text-cyan-200/90 font-medium truncate">{storyboard.archetypeLabel}</span>
          <span aria-hidden="true" className="hidden sm:inline text-slate-600">·</span>
          <span className="hidden sm:inline text-slate-400">
            {sceneIdx + 1}/{storyboard.scenes.length}
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span className="text-[10.5px] font-mono text-slate-400">{badgeText}</span>

          <svg
            width={WAVE_BAR_COUNT * 4}
            height="16"
            viewBox={`0 0 ${WAVE_BAR_COUNT * 4} 16`}
            className="hidden sm:block"
            aria-hidden="true"
          >
            {Array.from({ length: WAVE_BAR_COUNT }).map((_, idx) => (
              <rect
                key={idx}
                ref={(el) => {
                  waveRectRefs.current[idx] = el;
                }}
                x={idx * 4}
                y="6"
                width="2.5"
                height="4"
                rx="1.2"
                fill={storyboard.palette.accentHex}
                opacity={isMuted && !sfxOn ? 0.3 : 0.92}
              />
            ))}
          </svg>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Attack Replay"
            className="p-1 text-slate-400 hover:text-white hover:bg-white/[0.08] rounded-md transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* 16:9 Viewport Stage */}
      <div className="relative sm:aspect-video min-h-[310px] w-full flex flex-col justify-between p-4 sm:p-6 overflow-hidden bg-[#06070B]">
        {/* Drifting mesh + hairline grid */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="animate-sg-mesh-a absolute -top-24 -left-16 w-[360px] h-[360px] rounded-full blur-[90px] will-change-transform"
            style={{ backgroundColor: storyboard.palette.blobA }}
          />
          <div
            className="animate-sg-mesh-b absolute -bottom-24 -right-12 w-[340px] h-[340px] rounded-full blur-[90px] will-change-transform"
            style={{ backgroundColor: storyboard.palette.blobB }}
          />
          <div
            className="absolute inset-0 opacity-[0.055]"
            style={{
              backgroundImage:
                'linear-gradient(to right, rgba(255,255,255,0.7) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.7) 1px, transparent 1px)',
              backgroundSize: '40px 40px',
            }}
          />
        </div>

        {/* Continuous GPU laser scanline */}
        <div
          aria-hidden="true"
          className="animate-sg-laser pointer-events-none absolute inset-x-0 top-0 h-10 z-20 will-change-transform"
          style={{
            background: `linear-gradient(180deg, transparent, ${storyboard.palette.accentHex}28, ${storyboard.palette.accentHex}55)`,
            borderBottom: `1px solid ${storyboard.palette.accentHex}88`,
          }}
        />

        {/* Subtle film grain */}
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.03]">
          <filter id="sg-grain-v3">
            <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch" />
          </filter>
          <rect width="100%" height="100%" filter="url(#sg-grain-v3)" />
        </svg>

        {/* Commercial crop marks + drifting coordinates (updated via ref) */}
        <span aria-hidden="true" className="pointer-events-none absolute top-2 left-2 w-3.5 h-3.5 border-t border-l border-white/25 z-30" />
        <span aria-hidden="true" className="pointer-events-none absolute top-2 right-2 w-3.5 h-3.5 border-t border-r border-white/25 z-30" />
        <span aria-hidden="true" className="pointer-events-none absolute bottom-2 left-2 w-3.5 h-3.5 border-b border-l border-white/25 z-30" />
        <span aria-hidden="true" className="pointer-events-none absolute bottom-2 right-2 w-3.5 h-3.5 border-b border-r border-white/25 z-30" />
        <span
          ref={coordsRef}
          aria-hidden="true"
          className="pointer-events-none absolute top-2.5 right-7 text-[9.5px] font-mono text-white/30 tabular-nums z-30"
        >
          X:118 Y:46
        </span>

        {/* Dual-panel slot mutated strictly via DOM refs (zero double-flash) */}
        <div className="relative z-10 flex-1 min-h-0 overflow-hidden">
          {exiting && (
            <div
              ref={outgoingRef}
              key={`out-${exiting.key}`}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 will-change-transform"
            >
              {renderArchetypeScene({
                scene: exiting.scene,
                allScenes: exiting.allScenes,
                sceneIndex: exiting.sceneIndex,
                archetype: exiting.archetype,
                initialScore: exiting.score,
                finalRiskScore: triage.risk_score,
                isPlaying: false,
                isOutgoing: true,
              })}
            </div>
          )}

          <div
            ref={incomingRef}
            key={`in-${storyboard.seed}-${transitionSeq}`}
            className="relative h-full w-full will-change-transform"
          >
            {renderArchetypeScene({
              scene: activeScene,
              allScenes: storyboard.scenes,
              sceneIndex: sceneIdx,
              archetype: storyboard.archetype,
              initialScore: prevScore,
              finalRiskScore: triage.risk_score,
              isPlaying,
            })}
          </div>
        </div>

        {/* Kinetic Word-by-Word Caption Pill (mutated strictly via DOM refs) */}
        <div className="relative z-20 mt-3">
          <div className="mx-auto max-w-2xl rounded-full bg-black/75 backdrop-blur-md border border-white/[0.11] px-4 sm:px-5 py-2 text-center leading-relaxed shadow-[0_8px_28px_rgba(0,0,0,0.45)]">
            <p className="text-[11.5px] sm:text-[13px]">
              {activeScene.words.map((word, idx) => (
                <span
                  key={`${storyboard.seed}-${sceneIdx}-w-${idx}`}
                  ref={(el) => {
                    wordRefs.current[idx] = el;
                  }}
                  style={{ color: '#64748b' }}
                >
                  {word}{' '}
                </span>
              ))}
            </p>
          </div>
        </div>
      </div>

      {/* Slim segmented chapter bar + playback controls */}
      <div className="px-4 py-3 bg-black/60 border-t border-white/[0.08] space-y-3">
        <div
          className="grid gap-2"
          style={{ gridTemplateColumns: `repeat(${storyboard.scenes.length}, minmax(0, 1fr))` }}
          role="tablist"
          aria-label="Replay chapters"
        >
          {storyboard.scenes.map((scene, idx) => (
            <button
              key={`${storyboard.seed}-${scene.id}`}
              type="button"
              role="tab"
              aria-selected={idx === sceneIdx}
              onClick={() => handleChapterClick(idx)}
              className="text-left group cursor-pointer space-y-1.5 min-w-0"
            >
              <div className="h-[3px] w-full rounded-full bg-white/[0.12] overflow-hidden">
                <div
                  ref={(el) => {
                    chapterBarRefs.current[idx] = el;
                  }}
                  className="h-full w-full origin-left rounded-full will-change-transform"
                  style={{
                    transform: idx < sceneIdx ? 'scaleX(1)' : 'scaleX(0)',
                    backgroundColor:
                      idx === storyboard.scenes.length - 1
                        ? '#34d399'
                        : storyboard.palette.accentHex,
                  }}
                />
              </div>
              <span
                className={`block text-[10.5px] truncate transition-colors ${
                  idx === sceneIdx
                    ? 'text-white font-medium'
                    : 'text-slate-500 group-hover:text-slate-300'
                }`}
              >
                {idx + 1}. {scene.chapterLabel}
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTogglePlay}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#041016] bg-white hover:bg-slate-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  <span>Play</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleRestart}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Restart</span>
            </button>

            <button
              type="button"
              onClick={handleRemixCut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:text-white bg-white/[0.05] hover:bg-white/[0.11] border border-white/[0.1] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Remix Cut</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                sfxEngine.unlock();
                setSfxOn((on) => !on);
              }}
              aria-pressed={sfxOn}
              aria-label={sfxOn ? 'Mute sound effects' : 'Enable sound effects'}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-full border transition-colors cursor-pointer whitespace-nowrap ${
                sfxOn
                  ? 'bg-white/[0.08] border-white/[0.16] text-white'
                  : 'bg-white/[0.03] border-white/[0.08] text-slate-500 hover:text-slate-300'
              }`}
            >
              <Sparkles className={`w-3 h-3 ${sfxOn ? 'text-cyan-300' : 'text-slate-500'}`} aria-hidden="true" />
              <span>SFX</span>
            </button>

            <button
              type="button"
              onClick={handleToggleMute}
              aria-label={isMuted ? 'Unmute narration' : 'Mute narration'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {isMuted ? (
                <>
                  <VolumeX className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                  <span>Muted</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-3.5 h-3.5 text-cyan-300" aria-hidden="true" />
                  <span>Voice On</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
