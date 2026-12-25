import { useMemo, useState } from 'react';
import type { FlaggedSpan, Layer1Finding, Severity } from '../types';
import { SEVERITY_STYLES } from './VerdictBadge';

interface HighlightSegment {
  text: string;
  start: number;
  end: number;
  spanIndex: number | null;
  source: 'gemini' | 'layer1' | null;
  severity: Severity | null;
  reason: string | null;
}

interface MatchedSpan {
  index: number;
  start: number;
  end: number;
  source: 'gemini' | 'layer1';
  quote: string;
  reason: string;
  severity: Severity;
}

interface InlineHighlightViewProps {
  rawInput: string;
  flaggedSpans: FlaggedSpan[];
  layer1Findings: Layer1Finding[];
  activeFindingId: string | null;
}

function findQuoteOffset(haystack: string, quote: string, searchFrom = 0): { start: number; end: number } | null {
  if (!quote) return null;
  const exactIdx = haystack.indexOf(quote, searchFrom);
  if (exactIdx !== -1) {
    return { start: exactIdx, end: exactIdx + quote.length };
  }
  const exactAny = haystack.indexOf(quote);
  if (exactAny !== -1) {
    return { start: exactAny, end: exactAny + quote.length };
  }
  const trimmed = quote.trim();
  if (trimmed.length > 0 && trimmed !== quote) {
    const tIdx = haystack.indexOf(trimmed);
    if (tIdx !== -1) {
      return { start: tIdx, end: tIdx + trimmed.length };
    }
  }
  const lowerIdx = haystack.toLowerCase().indexOf(trimmed.toLowerCase());
  if (lowerIdx !== -1 && trimmed.length > 0) {
    return { start: lowerIdx, end: lowerIdx + trimmed.length };
  }
  return null;
}

export function InlineHighlightView({
  rawInput,
  flaggedSpans,
  layer1Findings,
  activeFindingId,
}: InlineHighlightViewProps) {
  const [sourceMode, setSourceMode] = useState<'gemini' | 'layer1'>(
    flaggedSpans.length > 0 ? 'gemini' : 'layer1'
  );
  const [selectedSpanIdx, setSelectedSpanIdx] = useState<number | null>(null);

  const effectiveMode =
    flaggedSpans.length > 0 ? sourceMode : 'layer1';

  const { segments, matchedList, unmatchedQuotes } = useMemo(() => {
    const matches: MatchedSpan[] = [];
    const unmatched: FlaggedSpan[] = [];

    if (effectiveMode === 'gemini') {
      let cursor = 0;
      flaggedSpans.forEach((span, idx) => {
        const pos = findQuoteOffset(rawInput, span.quote, cursor);
        if (pos) {
          matches.push({
            index: idx,
            start: pos.start,
            end: pos.end,
            source: 'gemini',
            quote: rawInput.slice(pos.start, pos.end),
            reason: span.reason,
            severity: span.severity,
          });
          cursor = Math.max(cursor, pos.start + 1);
        } else {
          unmatched.push(span);
        }
      });
    } else {
      layer1Findings.forEach((f, idx) => {
        if (f.end > f.start && f.start >= 0 && f.end <= rawInput.length) {
          matches.push({
            index: idx,
            start: f.start,
            end: f.end,
            source: 'layer1',
            quote: rawInput.slice(f.start, f.end),
            reason: `${f.label}: ${f.detail}`,
            severity: f.severity,
          });
        }
      });
    }

    const sorted = [...matches].sort((a, b) => a.start - b.start || b.end - a.end);

    // Build non-overlapping segments for safe React text-node rendering (no dangerouslySetInnerHTML)
    const built: HighlightSegment[] = [];
    let pos = 0;
    for (const m of sorted) {
      if (m.end <= pos) continue;
      const start = Math.max(m.start, pos);
      if (start > pos) {
        built.push({
          text: rawInput.slice(pos, start),
          start: pos,
          end: start,
          spanIndex: null,
          source: null,
          severity: null,
          reason: null,
        });
      }
      built.push({
        text: rawInput.slice(start, m.end),
        start,
        end: m.end,
        spanIndex: m.index,
        source: m.source,
        severity: m.severity,
        reason: m.reason,
      });
      pos = m.end;
    }

    if (pos < rawInput.length) {
      built.push({
        text: rawInput.slice(pos),
        start: pos,
        end: rawInput.length,
        spanIndex: null,
        source: null,
        severity: null,
        reason: null,
      });
    }

    return { segments: built, matchedList: matches, unmatchedQuotes: unmatched };
  }, [rawInput, flaggedSpans, layer1Findings, effectiveMode]);

  const activeLayer1Idx = useMemo(() => {
    if (!activeFindingId || effectiveMode !== 'layer1') return null;
    const idx = layer1Findings.findIndex((f) => f.id === activeFindingId);
    return idx >= 0 ? idx : null;
  }, [activeFindingId, effectiveMode, layer1Findings]);

  const highlightedIdx = selectedSpanIdx ?? activeLayer1Idx;

  return (
    <section
      aria-label="Inline highlight view"
      className="glass-card rounded-xl overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 border-b border-white/[0.08]">
        <div>
          <h2 className="font-display text-sm font-semibold text-slate-100">
            Inline Evidence View
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
            {effectiveMode === 'gemini'
              ? `${matchedList.length} Gemini flagged span${matchedList.length === 1 ? '' : 's'} matched verbatim in source`
              : `${matchedList.length} Layer 1 deterministic match${matchedList.length === 1 ? '' : 'es'} highlighted by offset`}
            {' · '}Rendered safely as plain text
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-black/40 border border-white/[0.08] rounded-md">
          <button
            type="button"
            onClick={() => {
              setSourceMode('gemini');
              setSelectedSpanIdx(null);
            }}
            disabled={flaggedSpans.length === 0}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              effectiveMode === 'gemini'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Gemini Spans ({flaggedSpans.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSourceMode('layer1');
              setSelectedSpanIdx(null);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              effectiveMode === 'layer1'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Layer 1 Offsets ({layer1Findings.length})
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80">
        {/* Source code / raw input rendered strictly as escaped text */}
        <div className="lg:col-span-7 p-5 bg-[#0B101B] overflow-x-auto max-h-[420px] overflow-y-auto">
          {rawInput.trim().length === 0 ? (
            <p className="text-sm text-slate-500 font-mono">
              Paste content in the Scanner input panel to inspect inline highlights.
            </p>
          ) : (
            <pre className="font-mono text-[12.5px] leading-[1.7] text-slate-300 whitespace-pre-wrap break-words m-0">
              {segments.map((seg, idx) => {
                if (seg.spanIndex === null || seg.severity === null) {
                  return <span key={`${seg.start}-${idx}`}>{seg.text}</span>;
                }
                const isSelected = highlightedIdx === seg.spanIndex;
                const styles = SEVERITY_STYLES[seg.severity];
                return (
                  <mark
                    key={`${seg.start}-${idx}`}
                    title={seg.reason ?? undefined}
                    onClick={() =>
                      setSelectedSpanIdx(isSelected ? null : seg.spanIndex)
                    }
                    className={`rounded-sm px-0.5 py-px cursor-pointer transition-colors ${
                      isSelected ? styles.activeHighlight : styles.highlight
                    }`}
                  >
                    {seg.text}
                    <sup className="ml-0.5 text-[10px] font-semibold opacity-85 select-none">
                      {seg.spanIndex + 1}
                    </sup>
                  </mark>
                );
              })}
            </pre>
          )}
        </div>

        {/* Annotation list */}
        <div className="lg:col-span-5 p-5 max-h-[420px] overflow-y-auto">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-medium text-slate-300">
              {effectiveMode === 'gemini' ? 'Flagged Span Reasons' : 'Rule Match Annotations'}
            </h3>
            {highlightedIdx !== null && (
              <button
                type="button"
                onClick={() => setSelectedSpanIdx(null)}
                className="text-xs text-sky-400 hover:text-sky-300 cursor-pointer whitespace-nowrap"
              >
                Clear focus
              </button>
            )}
          </div>

          {matchedList.length === 0 && unmatchedQuotes.length === 0 ? (
            <p className="text-xs text-slate-500 leading-relaxed">
              {effectiveMode === 'gemini'
                ? 'No flagged spans were reported by Gemini for this input.'
                : 'No Layer 1 deterministic patterns matched this input.'}
            </p>
          ) : (
            <ul className="space-y-2.5">
              {matchedList.map((item) => {
                const isSelected = highlightedIdx === item.index;
                const sevStyle = SEVERITY_STYLES[item.severity];
                return (
                  <li key={`${item.source}-${item.index}`}>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedSpanIdx(isSelected ? null : item.index)
                      }
                      className={`w-full text-left p-3 rounded-md border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-slate-800/80 border-slate-600'
                          : 'bg-black/35 border-white/[0.08] hover:border-white/[0.18]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums mb-1.5">
                        <span className="text-slate-400">
                          #{item.index + 1} · chars {item.start}–{item.end}
                        </span>
                        <span className={`${sevStyle.text} font-medium`}>
                          {item.severity} severity
                        </span>
                      </div>
                      <p className="font-mono text-xs text-slate-200 break-all line-clamp-2 mb-1.5">
                        {item.quote}
                      </p>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        {item.reason}
                      </p>
                    </button>
                  </li>
                );
              })}

              {unmatchedQuotes.map((span, idx) => (
                <li
                  key={`unmatched-${idx}`}
                  className="p-3 rounded-md border border-white/[0.08] bg-black/35"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono mb-1.5">
                    <span className="text-slate-500">Unmatched verbatim quote</span>
                    <span className={SEVERITY_STYLES[span.severity].text}>
                      {span.severity} severity
                    </span>
                  </div>
                  <p className="font-mono text-xs text-slate-300 break-all mb-1.5">
                    {span.quote}
                  </p>
                  <p className="text-xs text-slate-400 leading-relaxed">{span.reason}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
