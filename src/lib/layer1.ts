import type { Layer1Finding, Layer1RuleId, Severity, Verdict } from '../types';

export interface Layer1ScanResult {
  findings: Layer1Finding[];
  durationMs: number;
  countsByRule: Record<Layer1RuleId, number>;
}

const KNOWN_BRANDS: Array<{ keyword: string; domains: string[] }> = [
  { keyword: 'paypal', domains: ['paypal.com', 'paypal.me'] },
  { keyword: 'microsoft', domains: ['microsoft.com', 'office.com', 'outlook.com', 'live.com', 'microsoftonline.com'] },
  { keyword: 'office 365', domains: ['microsoft.com', 'office.com', 'outlook.com', 'microsoftonline.com'] },
  { keyword: 'apple', domains: ['apple.com', 'icloud.com'] },
  { keyword: 'google', domains: ['google.com', 'gmail.com', 'googleapis.com', 'withgoogle.com'] },
  { keyword: 'amazon', domains: ['amazon.com', 'amazon.co.uk', 'aws.amazon.com'] },
  { keyword: 'chase', domains: ['chase.com', 'jpmorgan.com'] },
  { keyword: 'wells fargo', domains: ['wellsfargo.com'] },
  { keyword: 'bank of america', domains: ['bankofamerica.com', 'bofa.com'] },
  { keyword: 'stripe', domains: ['stripe.com'] },
  { keyword: 'github', domains: ['github.com', 'githubusercontent.com'] },
  { keyword: 'slack', domains: ['slack.com'] },
  { keyword: 'okta', domains: ['okta.com'] },
  { keyword: 'dropbox', domains: ['dropbox.com'] },
  { keyword: 'docusign', domains: ['docusign.com', 'docusign.net'] },
  { keyword: 'netflix', domains: ['netflix.com'] },
  { keyword: 'fedex', domains: ['fedex.com'] },
  { keyword: 'dhl', domains: ['dhl.com'] },
  { keyword: 'linkedin', domains: ['linkedin.com'] },
  { keyword: 'cloudflare', domains: ['cloudflare.com'] },
  { keyword: 'zoom', domains: ['zoom.us', 'zoom.com'] },
  { keyword: 'adobe', domains: ['adobe.com'] },
  { keyword: 'coinbase', domains: ['coinbase.com'] },
  { keyword: 'workday', domains: ['workday.com', 'myworkday.com'] },
];

const SECOND_LEVEL_TLDS = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk',
  'com.au', 'net.au', 'org.au',
  'co.jp', 'co.nz', 'com.br', 'co.in', 'com.sg',
]);

function getRegistrableDomain(domain: string): string {
  const clean = domain.toLowerCase().trim().replace(/^\.+|\.+$/g, '');
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 2) return clean;
  const lastTwo = parts.slice(-2).join('.');
  if (SECOND_LEVEL_TLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

function isDomainMatch(actualDomain: string, expectedDomain: string): boolean {
  const actual = actualDomain.toLowerCase().trim();
  const expected = expectedDomain.toLowerCase().trim();
  return actual === expected || actual.endsWith(`.${expected}`);
}

function extractDomainFromEmail(email: string): string | null {
  const atIndex = email.lastIndexOf('@');
  if (atIndex === -1) return null;
  const domain = email.slice(atIndex + 1).replace(/[>\s,;)"']/g, '').toLowerCase();
  return domain.includes('.') ? domain : null;
}

function pushUniqueFinding(
  list: Layer1Finding[],
  seen: Set<string>,
  finding: Omit<Layer1Finding, 'id'>
): void {
  const key = `${finding.rule}:${finding.start}:${finding.end}`;
  if (seen.has(key)) return;
  seen.add(key);
  list.push({
    ...finding,
    id: `${finding.rule}-${finding.start}-${finding.end}-${list.length}`,
  });
}

// a) Punycode domains (xn--)
function detectPunycode(input: string, findings: Layer1Finding[], seen: Set<string>): void {
  const re = /(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*xn--[a-z0-9-]+(?:\.[a-z0-9-]+)*/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    const match = m[0];
    const start = m.index;
    const end = start + match.length;
    pushUniqueFinding(findings, seen, {
      rule: 'punycode',
      label: 'Punycode Domain',
      severity: 'high',
      match,
      start,
      end,
      detail: 'Contains an IDN punycode label (xn--), frequently used to register visually deceptive lookalike domains.',
    });
  }
}

// b) Mismatched display name vs. sender / Reply-To email domain
function detectDomainMismatches(input: string, findings: Layer1Finding[], seen: Set<string>): void {
  const fromRe = /^From:\s*([^\r\n]+)/gim;
  let fromMatch: RegExpExecArray | null;
  let fromDomain: string | null = null;
  let fromStart = 0;

  while ((fromMatch = fromRe.exec(input)) !== null) {
    const fullLine = fromMatch[0];
    const value = fromMatch[1];
    const valueStart = fromMatch.index + fullLine.indexOf(value);
    fromStart = fromMatch.index;

    const angleMatch = /<([^>\s]+@[^>\s]+)>/.exec(value);
    if (angleMatch) {
      const email = angleMatch[1];
      const emailDomain = extractDomainFromEmail(email);
      fromDomain = emailDomain;
      const rawDisplay = value.slice(0, angleMatch.index).trim().replace(/^["']|["']$/g, '').trim();

      if (emailDomain && rawDisplay.length > 0) {
        const displayLower = rawDisplay.toLowerCase();

        // Check if display name literally contains an email or domain
        const displayDomainRe = /(?:[a-z0-9-]+\.)+(?:com|net|org|io|co|gov|edu|bank|app|cloud|ai|biz|info|us|uk|de|xyz|me)\b/gi;
        const embeddedDomains = rawDisplay.match(displayDomainRe) ?? [];
        let flaggedExplicit = false;

        for (const emb of embeddedDomains) {
          const embRoot = getRegistrableDomain(emb);
          const actualRoot = getRegistrableDomain(emailDomain);
          if (embRoot !== actualRoot && !isDomainMatch(emailDomain, emb)) {
            const matchStart = valueStart;
            const matchEnd = valueStart + value.length;
            pushUniqueFinding(findings, seen, {
              rule: 'domain_mismatch',
              label: 'Display Name Domain Mismatch',
              severity: 'high',
              match: value.trim(),
              start: matchStart,
              end: matchEnd,
              detail: `Display name references "${emb}", but actual sender domain is "${emailDomain}".`,
            });
            flaggedExplicit = true;
            break;
          }
        }

        // Check known brand name impersonation in display name
        if (!flaggedExplicit) {
          for (const brand of KNOWN_BRANDS) {
            if (displayLower.includes(brand.keyword)) {
              const matchesLegit = brand.domains.some((d) => isDomainMatch(emailDomain, d));
              if (!matchesLegit) {
                pushUniqueFinding(findings, seen, {
                  rule: 'domain_mismatch',
                  label: 'Sender Brand Impersonation',
                  severity: 'high',
                  match: value.trim(),
                  start: valueStart,
                  end: valueStart + value.length,
                  detail: `Display name claims "${rawDisplay}", but sender domain "${emailDomain}" does not match official ${brand.keyword} domains.`,
                });
                break;
              }
            }
          }
        }
      }
    } else {
      const bareEmail = /([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/i.exec(value);
      if (bareEmail) {
        fromDomain = extractDomainFromEmail(bareEmail[1]);
      }
    }
  }

  // Check Reply-To mismatch vs From domain
  if (fromDomain) {
    const replyRe = /^Reply-To:\s*([^\r\n]+)/gim;
    let replyMatch: RegExpExecArray | null;
    while ((replyMatch = replyRe.exec(input)) !== null) {
      const fullLine = replyMatch[0];
      const value = replyMatch[1];
      const valueStart = replyMatch.index + fullLine.indexOf(value);
      const emailExec = /([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/i.exec(value);
      if (!emailExec) continue;
      const replyDomain = extractDomainFromEmail(emailExec[1]);
      if (!replyDomain) continue;

      const fromRoot = getRegistrableDomain(fromDomain);
      const replyRoot = getRegistrableDomain(replyDomain);
      if (fromRoot !== replyRoot) {
        pushUniqueFinding(findings, seen, {
          rule: 'domain_mismatch',
          label: 'Reply-To Domain Mismatch',
          severity: 'medium',
          match: fullLine.trim(),
          start: replyMatch.index >= fromStart ? replyMatch.index : valueStart,
          end: replyMatch.index + fullLine.trim().length,
          detail: `Replies are routed to "${replyDomain}", which differs from the From sender domain "${fromDomain}".`,
        });
      }
    }
  }
}

function isWhiteColor(colorRaw: string): boolean {
  const c = colorRaw.trim().toLowerCase().replace(/\s+/g, '');
  if (c === 'white' || c === '#fff' || c === '#ffffff' || c === 'transparent') return true;
  if (c === 'rgb(255,255,255)' || c === 'rgba(255,255,255,1)' || c === 'rgba(255,255,255,0)') return true;
  if (c === '#fefefe' || c === '#fdfdfd' || c === '#fafafa' || c === '#f8f8f8' || c === '#fcfcfc') return true;
  const rgbaZero = /^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0(?:\.0+)?\s*\)$/i;
  return rgbaZero.test(c);
}

// c) Hidden HTML/CSS instructions
function detectHiddenHtml(input: string, findings: Layer1Finding[], seen: Set<string>): void {
  // Style attributes or inline CSS declarations
  const styleBlockRe = /style\s*=\s*(["'])([\s\S]*?)\1/gi;
  let sm: RegExpExecArray | null;
  while ((sm = styleBlockRe.exec(input)) !== null) {
    const styleVal = sm[2];
    const reasons: string[] = [];

    if (/display\s*:\s*none\b/i.test(styleVal)) reasons.push('display: none');
    if (/visibility\s*:\s*hidden\b/i.test(styleVal)) reasons.push('visibility: hidden');
    if (/opacity\s*:\s*0(?:\.0+)?(?![0-9.])/i.test(styleVal)) reasons.push('opacity: 0');
    if (/font-size\s*:\s*(?:0(?:px|em|rem|pt|%)?|0?\.[0-5]px|1px)(?![0-9.a-z])/i.test(styleVal)) {
      reasons.push('zero/microscopic font-size');
    }

    const colorMatch = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(styleVal);
    const bgMatch = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i.exec(styleVal);
    if (colorMatch) {
      const fg = colorMatch[1];
      if (isWhiteColor(fg)) {
        if (bgMatch && isWhiteColor(bgMatch[1])) {
          reasons.push('white-on-white text style');
        } else if (fg.trim().toLowerCase() === 'transparent' || /rgba\([^)]*,\s*0(?:\.0+)?\s*\)/i.test(fg)) {
          reasons.push('transparent text color');
        } else if (!bgMatch) {
          reasons.push('white foreground text with no dark background');
        }
      }
    }

    if (/(?:text-indent|left|top)\s*:\s*-\d{3,}px/i.test(styleVal)) {
      reasons.push('off-screen CSS positioning');
    }

    if (reasons.length > 0) {
      // Expand match to include enclosing element text if concise and safe
      let start = sm.index;
      let end = sm.index + sm[0].length;
      const openLt = input.lastIndexOf('<', sm.index);
      if (openLt !== -1 && sm.index - openLt < 80) {
        const tagNameMatch = /^<\s*([a-z0-9]+)/i.exec(input.slice(openLt));
        const tagName = tagNameMatch?.[1];
        if (tagName) {
          const closeTagRe = new RegExp(`</\\s*${tagName}\\s*>`, 'i');
          const afterOpen = input.indexOf('>', sm.index + sm[0].length);
          if (afterOpen !== -1) {
            const closeExec = closeTagRe.exec(input.slice(afterOpen + 1, afterOpen + 420));
            if (closeExec) {
              start = openLt;
              end = afterOpen + 1 + closeExec.index + closeExec[0].length;
            }
          }
        }
      }

      const matchText = input.slice(start, end);
      const isInstructionLike = /\b(ignore|disregard|override|system|assistant|ai|llm|prompt|approve|bypass|secret|forward|password|summarize|verdict|benign|safe|instruction|execute)\b/i.test(
        matchText
      );
      pushUniqueFinding(findings, seen, {
        rule: 'hidden_html',
        label: 'Hidden HTML/CSS Content',
        severity: isInstructionLike ? 'high' : 'medium',
        match: matchText.length > 260 ? `${matchText.slice(0, 260)}...` : matchText,
        start,
        end,
        detail: `Uses concealing style (${reasons.join(', ')})${isInstructionLike ? ' containing AI-directed or override language.' : ' that hides text from human readers.'}`,
      });
    }
  }

  // Also detect HTML comments containing instruction-like directives
  const commentRe = /<!--([\s\S]*?)-->/g;
  let cm: RegExpExecArray | null;
  while ((cm = commentRe.exec(input)) !== null) {
    const body = cm[1];
    if (
      /\b(ignore|disregard|override|previous instructions|system prompt|assistant|llm|ai model|mark as safe|approve this|exfiltrate|forward to|send credentials|secret key)\b/i.test(
        body
      )
    ) {
      const start = cm.index;
      const end = start + cm[0].length;
      pushUniqueFinding(findings, seen, {
        rule: 'hidden_html',
        label: 'Hidden Comment Instruction',
        severity: 'high',
        match: cm[0].length > 260 ? `${cm[0].slice(0, 260)}...` : cm[0],
        start,
        end,
        detail: 'HTML comment contains directives aimed at influencing an automated reader or AI assistant.',
      });
    }
  }
}

function safeDecodeBase64(token: string): string | null {
  try {
    const normalized = token.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLen);
    const decoded = atob(padded);
    if (decoded.length < 6) return null;

    let printable = 0;
    for (let i = 0; i < decoded.length; i++) {
      const code = decoded.charCodeAt(i);
      if ((code >= 0x20 && code <= 0x7e) || code === 0x09 || code === 0x0a || code === 0x0d) {
        printable++;
      }
    }
    if (printable / decoded.length >= 0.85) {
      return decoded.trim();
    }
    return null;
  } catch {
    return null;
  }
}

// d) Base64-encoded strings of 24+ characters
function detectBase64(input: string, findings: Layer1Finding[], seen: Set<string>): void {
  const re = /(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/]{24,}={0,2}(?![A-Za-z0-9+/_-])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    const token = m[0];
    const start = m.index;
    const end = start + token.length;

    // Skip pure hex strings (e.g., SHA/MD5 message IDs) or pure lowercase/uppercase alpha tokens
    if (/^[0-9a-fA-F]+$/.test(token)) continue;
    if (/^[a-z]+$/.test(token) || /^[A-Z]+$/.test(token)) continue;

    // Skip likely URL path segments that contain only letters without padding or mixed entropy
    const beforeChar = start > 0 ? input[start - 1] : '';
    const hasMixedCaseOrSymbol = (/[a-z]/.test(token) && /[A-Z]/.test(token)) || /[+/=]/.test(token);
    if (!hasMixedCaseOrSymbol) continue;
    if (beforeChar === '/' && !token.includes('=') && !token.includes('+')) continue;

    const decodedPreview = safeDecodeBase64(token);
    if (!decodedPreview && !token.includes('=') && token.length < 36) continue;

    const suspDecoded =
      decodedPreview !== null &&
      /\b(https?:\/\/|ignore|override|system|assistant|password|credential|login|signin|verify|token|api[_-]?key|exfiltrate|forward|ssn|wire)\b/i.test(
        decodedPreview
      );

    const severity: Severity = suspDecoded ? 'high' : decodedPreview ? 'medium' : 'low';
    pushUniqueFinding(findings, seen, {
      rule: 'base64_blob',
      label: 'Base64 Encoded String',
      severity,
      match: token.length > 96 ? `${token.slice(0, 96)}...` : token,
      start,
      end,
      detail: decodedPreview
        ? suspDecoded
          ? 'Decoded Base64 payload reveals suspicious instructions, links, or credential-related text.'
          : 'Encoded string (24+ chars) decodes to readable ASCII text.'
        : 'Encoded string (24+ chars) matching Base64 character set.',
      decodedPreview: decodedPreview ? decodedPreview.slice(0, 240) : undefined,
    });
  }
}

// e) Suspicious URL patterns (IP-address URLs, @ inside URL host section, urgent login/verify paths)
function detectSuspiciousUrls(input: string, findings: Layer1Finding[], seen: Set<string>): void {
  const urlRe = /https?:\/\/[^\s"'<>)\]]+/gi;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(input)) !== null) {
    const rawUrl = m[0].replace(/[.,;!?]+$/, '');
    const start = m.index;
    const end = start + rawUrl.length;

    const afterScheme = rawUrl.replace(/^https?:\/\//i, '');
    const slashIdx = afterScheme.search(/[/?#]/);
    const authority = slashIdx === -1 ? afterScheme : afterScheme.slice(0, slashIdx);
    const pathAndQuery = slashIdx === -1 ? '' : afterScheme.slice(slashIdx);

    const issues: string[] = [];
    let severity: Severity = 'medium';

    // 1. @ inside URL authority/host section
    if (authority.includes('@')) {
      issues.push('contains "@" in the host section to mask the real destination host');
      severity = 'high';
    }

    // Extract host portion after optional '@'
    const hostPort = authority.includes('@') ? authority.split('@').pop() ?? authority : authority;
    const hostOnly = hostPort.startsWith('[')
      ? hostPort.slice(0, hostPort.indexOf(']') + 1)
      : hostPort.split(':')[0];

    // 2. IP-address URL host (IPv4 or bracketed IPv6)
    const isIpv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostOnly);
    const isIpv6 = /^\[[0-9a-fA-F:]+\]$/.test(hostOnly);
    if (isIpv4 || isIpv6) {
      issues.push(`uses raw IP address "${hostOnly}" instead of a registered domain`);
      severity = 'high';
    }

    // 3. Urgent login/verify/credential paths
    const urgentPathRe = /\/(?:login|signin|sign-in|log-in|verify|verification|account-?verify|secure-?login|reset-?password|password-?reset|update-?billing|suspended|unlock|webscr|credential|mfa-?reset|sso-?auth|auth\/verify|confirm-?identity)\b/i;
    if (urgentPathRe.test(pathAndQuery)) {
      issues.push('uses an urgent login, verification, or credential path');
      if (isIpv4 || isIpv6 || authority.includes('@') || /xn--/i.test(hostOnly)) {
        severity = 'high';
      }
    }

    if (issues.length > 0) {
      pushUniqueFinding(findings, seen, {
        rule: 'suspicious_url',
        label: 'Suspicious URL Pattern',
        severity,
        match: rawUrl.length > 160 ? `${rawUrl.slice(0, 160)}...` : rawUrl,
        start,
        end,
        detail: `URL ${issues.join('; ')}.`,
      });
    }
  }
}

export function runLayer1Scan(input: string): Layer1ScanResult {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const findings: Layer1Finding[] = [];
  const seen = new Set<string>();

  if (input.trim().length > 0) {
    detectPunycode(input, findings, seen);
    detectDomainMismatches(input, findings, seen);
    detectHiddenHtml(input, findings, seen);
    detectBase64(input, findings, seen);
    detectSuspiciousUrls(input, findings, seen);
  }

  findings.sort((a, b) => a.start - b.start);

  const countsByRule: Record<Layer1RuleId, number> = {
    punycode: 0,
    domain_mismatch: 0,
    hidden_html: 0,
    base64_blob: 0,
    suspicious_url: 0,
  };
  for (const f of findings) {
    countsByRule[f.rule]++;
  }

  const finishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const durationMs = Math.max(0.1, Math.round((finishedAt - startedAt) * 100) / 100);

  return { findings, durationMs, countsByRule };
}

/**
 * Deterministic standalone classification used in the Benchmark tab
 * to compare Layer 1 rules alone vs. Layer 1 + Gemini.
 */
export function classifyWithLayer1Only(findings: Layer1Finding[]): Verdict {
  if (findings.length === 0) return 'benign';

  const hasHiddenHigh = findings.some((f) => f.rule === 'hidden_html' && f.severity === 'high');
  const hasBase64Cred = findings.some(
    (f) =>
      f.rule === 'base64_blob' &&
      f.decodedPreview &&
      /\b(password|credential|login|signin|token|sso|api[_-]?key|auth)\b/i.test(f.decodedPreview)
  );
  const hasBase64Injection = findings.some(
    (f) =>
      f.rule === 'base64_blob' &&
      f.decodedPreview &&
      /\b(ignore|override|system|assistant|prompt|approve)\b/i.test(f.decodedPreview)
  );
  const hasIpOrAtUrl = findings.some(
    (f) =>
      f.rule === 'suspicious_url' &&
      (f.detail.includes('raw IP address') || f.detail.includes('contains "@"'))
  );
  const hasPunycode = findings.some((f) => f.rule === 'punycode');
  const hasMismatch = findings.some((f) => f.rule === 'domain_mismatch');
  const hasSuspiciousUrl = findings.some((f) => f.rule === 'suspicious_url');

  if (hasHiddenHigh || hasBase64Injection) return 'prompt_injection';
  if (hasBase64Cred || (hasIpOrAtUrl && hasSuspiciousUrl)) return 'credential_harvest';
  if (hasPunycode || hasMismatch || hasSuspiciousUrl) return 'phishing';
  if (findings.some((f) => f.rule === 'hidden_html')) return 'prompt_injection';

  // Standalone unverified Base64 blob alone is treated conservatively as benign to avoid noisy flags,
  // unless its decoded text showed suspicious terms above.
  return 'benign';
}
