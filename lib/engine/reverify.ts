// Evidence-first re-verification (v2 §7): re-fetch the stored URL with the SAME collector and
// session state (browser when the finding was browser-collected), then compare stored unique
// content markers — body sha256 and/or a unique DOM content marker. Never uses the domain name.
// A challenge page or a non-2xx response that differs from the original sample = inconclusive.
import { isHostInScope } from '../scope';
import type { Audit, CollectorKind, Finding, ResponseSource } from '../types';
import { BrowserCollector } from './browser';
import {
  classifyResponse,
  normalizeVisibleText,
  sampleFromHttpResult,
  type EvidenceSample,
} from './evidence';

function storedFingerprint(finding: Finding): {
  url: string;
  status: number;
  bodySha256: string;
  domMarker: string | null;
  collector: CollectorKind;
  mode: 'navigate' | 'request';
  bodyLength?: number;
} | null {
  if (finding.fingerprint && finding.fingerprint.bodySha256) {
    const fp = finding.fingerprint;
    return {
      url: fp.url || finding.url || '',
      status: fp.status,
      bodySha256: fp.bodySha256,
      domMarker: fp.domMarker || null,
      collector: fp.collector || finding.collector || 'http-client',
      mode: fp.mode || 'request',
      bodyLength: fp.bodyLength,
    };
  }
  // Fallback: look for stored sample metadata on evidence entries.
  for (const ev of finding.evidence || []) {
    if (ev.bodySha256) {
      return {
        url: ev.url || finding.url || '',
        status: typeof ev.status === 'number' ? ev.status : 200,
        bodySha256: ev.bodySha256,
        domMarker: ev.domMarker || null,
        collector: ev.collector || finding.collector || 'http-client',
        mode: 'request',
        bodyLength: ev.bodyLength,
      };
    }
  }
  return null;
}

function containsMarker(sample: EvidenceSample, marker: string): boolean {
  if (!marker) return false;
  const normalizedMarker = normalizeVisibleText(marker);
  if (!normalizedMarker) return false;
  const raw = sample.body || '';
  if (raw.includes(marker)) return true;
  const visible = normalizeVisibleText(raw);
  if (visible.includes(normalizedMarker)) return true;
  // Tolerate HTML entity/whitespace differences in rendered vs raw output.
  const compactVisible = visible.replace(/\s+/g, ' ').toLowerCase();
  const compactMarker = normalizedMarker.replace(/\s+/g, ' ').toLowerCase();
  return compactMarker.length >= 8 && compactVisible.includes(compactMarker);
}

async function fetchWithHttpClient(findingUrl: string, audit: Audit): Promise<EvidenceSample> {
  const ua = audit.options?.userAgent || 'Mozilla/5.0 (compatible; BugMantri-Reverify/1.0)';
  const headers: Record<string, string> = { 'User-Agent': ua, Accept: '*/*' };
  const auth = audit.options?.auth;
  if (auth?.cookie) headers.Cookie = auth.cookie;
  if (auth?.headers) Object.assign(headers, auth.headers);
  const res = await fetch(findingUrl, {
    method: 'GET',
    redirect: 'follow',
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.text();
  const flat: Record<string, string> = {};
  res.headers.forEach((v, k) => {
    flat[k.toLowerCase()] = v;
  });
  let setCookies: string[] = [];
  try {
    const anyHeaders = res.headers as unknown as { getSetCookie?: () => string[] };
    if (typeof anyHeaders.getSetCookie === 'function') setCookies = anyHeaders.getSetCookie();
  } catch {
    setCookies = [];
  }
  const rawHeaders = Object.entries(flat)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\r\n');
  const ct = (flat['content-type'] || '').toLowerCase();
  const expectAppPage = ct.includes('html');
  const cls = classifyResponse({ status: res.status, headers: flat, body }, { expectAppPage });
  return sampleFromHttpResult(
    {
      url: findingUrl,
      status: res.status,
      headers: flat,
      setCookies,
      rawHeaders,
      body,
      ms: 0,
      cmd: `curl -sS -k -i -L ${findingUrl}`,
    },
    { mode: 'request', expectAppPage }
  );
}

export async function reverifyFinding(
  finding: Finding,
  audit: Audit
): Promise<NonNullable<Finding['reverify']>> {
  const at = new Date().toISOString();
  const url = (finding.fingerprint?.url || finding.url || '').trim();
  if (!/^https?:\/\//i.test(url)) {
    return {
      at,
      ok: false,
      status: 0,
      note: 'No HTTP URL stored for this finding — verify manually.',
      outcome: 'inconclusive',
    };
  }
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    host = '';
  }
  if (!host) return { at, ok: false, status: 0, note: 'Stored URL is invalid.', outcome: 'inconclusive' };
  if (!isHostInScope(host, audit.scope || { inScope: [], outOfScope: [], notes: '', source: 'auto' })) {
    return {
      at,
      ok: false,
      status: 0,
      note: `${host} is outside the audit scope — request skipped to respect scope.`,
      outcome: 'inconclusive',
    };
  }

  const fp = storedFingerprint(finding);
  if (!fp || (!fp.bodySha256 && !fp.domMarker)) {
    return {
      at,
      ok: false,
      status: 0,
      note: 'No stored body_sha256 or unique DOM marker for this finding — automatic re-verification is inconclusive; verify manually.',
      outcome: 'inconclusive',
    };
  }
  if (fp.domMarker && host && fp.domMarker.toLowerCase() === host.toLowerCase()) {
    // Never allow a domain name to act as a marker (§7).
    fp.domMarker = null;
  }

  let sample: EvidenceSample | null = null;
  let usedCollector: CollectorKind = fp.collector;
  let browserNote = '';

  if (fp.collector === 'browser') {
    const browser = await BrowserCollector.create({
      scope: audit.scope,
      userAgent: audit.options?.userAgent,
      log: (type, msg) => {
        if (type === 'info') browserNote = msg;
      },
    });
    if (!browser) {
      return {
        at,
        ok: false,
        status: 0,
        note: 'Browser collector is unavailable (Chromium/playwright-core not found), so re-verification with the same collector cannot be done — treated as inconclusive, not confirmed.',
        outcome: 'inconclusive',
        collector: 'browser',
        markerChecked: fp.domMarker ? `dom:${fp.domMarker.slice(0, 60)}` : `sha256:${fp.bodySha256.slice(0, 16)}…`,
      };
    }
    try {
      await browser.seedAuth(audit.options?.auth, audit.targetUrl);
      const mode = fp.mode === 'navigate' && /^https?:\/\//i.test(url) && !/[?&](q|search|id|name|file)=/i.test(url) ? 'navigate' : 'request';
      sample = await browser.capture(url, { mode, follow: true, timeoutSec: 15, expectedAppPage: mode === 'navigate' });
    } catch (err) {
      return {
        at,
        ok: false,
        status: 0,
        note: `Browser re-fetch failed: ${err instanceof Error ? err.message : String(err)} — inconclusive.`,
        outcome: 'inconclusive',
        collector: 'browser',
      };
    } finally {
      await browser.close().catch(() => {});
    }
    if (!sample) {
      return { at, ok: false, status: 0, note: 'Browser re-fetch produced no sample — inconclusive.', outcome: 'inconclusive', collector: 'browser' };
    }
  } else {
    try {
      sample = await fetchWithHttpClient(url, audit);
      usedCollector = 'http-client';
    } catch (err) {
      return {
        at,
        ok: false,
        status: 0,
        note: `Re-fetch failed: ${err instanceof Error ? err.message : String(err)}`,
        outcome: 'failed',
        collector: 'http-client',
      };
    }
  }

  const markerLabel = fp.domMarker ? `dom:${fp.domMarker.slice(0, 60)}` : `sha256:${fp.bodySha256.slice(0, 16)}…`;
  const base: NonNullable<Finding['reverify']> = {
    at,
    ok: false,
    status: sample.status,
    note: '',
    outcome: 'inconclusive',
    markerChecked: markerLabel,
    collector: usedCollector,
    responseSource: sample.responseSource,
  };

  if (sample.status === 0) {
    return {
      ...base,
      outcome: 'failed',
      note: `Re-fetch failed: ${sample.error || 'no HTTP response'} — inconclusive, not confirmed.`,
    };
  }

  const source: ResponseSource = sample.responseSource;
  if (source === 'edge-challenge') {
    return {
      ...base,
      outcome: 'inconclusive',
      note: `Re-fetch returned an edge/WAF challenge page (HTTP ${sample.status}: ${sample.responseReasons.slice(0, 2).join('; ')}) — inconclusive, not confirmed.`,
    };
  }

  if (fp.status >= 200 && fp.status < 300 && (sample.status < 200 || sample.status >= 300)) {
    return {
      ...base,
      outcome: 'inconclusive',
      note: `Re-fetch returned HTTP ${sample.status} while the stored sample was HTTP ${fp.status} — inconclusive, not confirmed.`,
    };
  }

  const markerMatched = fp.domMarker ? containsMarker(sample, fp.domMarker) : false;
  const hashMatched = Boolean(fp.bodySha256) && sample.bodySha256 === fp.bodySha256 && (fp.bodyLength === undefined || fp.bodyLength > 0 || sample.bodyLength === 0);

  if (markerMatched || hashMatched) {
    const checks: string[] = [];
    if (markerMatched) checks.push(`DOM marker "${fp.domMarker!.slice(0, 64)}" is still present`);
    if (hashMatched) checks.push(`body SHA-256 matches stored sample (${fp.bodySha256.slice(0, 16)}…)`);
    return {
      ...base,
      ok: true,
      outcome: 'confirmed',
      note: `Re-fetched ${url} with the ${usedCollector} collector → HTTP ${sample.status} APP response; ${checks.join(' and ')}.`,
    };
  }

  return {
    ...base,
    outcome: 'inconclusive',
    note: `Re-fetched ${url} → HTTP ${sample.status} APP response (${sample.bodyLength} bytes) but the stored ${fp.domMarker ? `DOM marker "${fp.domMarker.slice(0, 48)}"` : ''}${fp.domMarker && fp.bodySha256 ? ' and ' : ''}${fp.bodySha256 ? `body SHA-256 (${fp.bodySha256.slice(0, 12)}…)` : ''} did not match — the page may have changed; review manually (inconclusive, not confirmed).`,
  };
}

