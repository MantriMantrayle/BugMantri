import type { CheckModule } from '../context';
import { execShell, shellQuote } from '../exec';
import { evaluateTls, type CertInfo } from '../validators/tls';

export const tlsModule: CheckModule = {
  id: 'tls',
  name: 'TLS Certificate',
  description:
    'Inspects certificate expiry, issuer and self-signed status via openssl. Valid certificates are not findings; only expiry within 7 days, expiration or self-signed certificates are reported (Low).',
  run: async (ctx) => {
    if (!ctx.targetUrl.startsWith('https://')) {
      ctx.log('info', 'TLS: target is plain HTTP — skipping certificate check');
      return;
    }
    let host = ctx.targetHost;
    let port = '443';
    try {
      const u = new URL(ctx.targetUrl);
      host = u.hostname;
      port = u.port || '443';
    } catch {
      /* ignore */
    }
    const cmd = `echo | openssl s_client -connect ${shellQuote(`${host}:${port}`)} -servername ${shellQuote(host)} 2>/dev/null | openssl x509 -noout -subject -issuer -dates`;
    ctx.log('cmd', cmd);
    const res = await execShell(cmd, { timeoutMs: 15_000, signal: ctx.signal });
    const out = res.stdout || '';
    if (!out.includes('notAfter')) {
      ctx.log('info', 'TLS: could not read certificate (handshake failed or non-TLS endpoint)');
      return;
    }
    const notAfterRaw = (out.match(/notAfter=(.+)/) || [])[1]?.trim() || '';
    const notBeforeRaw = (out.match(/notBefore=(.+)/) || [])[1]?.trim() || '';
    const subject = (out.match(/subject=(.+)/) || [])[1]?.trim() || '';
    const issuer = (out.match(/issuer=(.+)/) || [])[1]?.trim() || '';
    const expiry = new Date(notAfterRaw);
    const start = notBeforeRaw ? new Date(notBeforeRaw) : null;
    const daysLeft = Number.isNaN(expiry.getTime()) ? Number.NaN : Math.floor((expiry.getTime() - Date.now()) / 86_400_000);
    ctx.log('out', `TLS certificate subject="${subject}" issuer="${issuer}" expires=${notAfterRaw} (${daysLeft} days)`);

    if (Number.isNaN(expiry.getTime())) {
      ctx.log('info', 'TLS: could not parse certificate expiry — skipping finding');
      return;
    }

    const cert: CertInfo = {
      subject,
      issuer,
      notBefore: start && !Number.isNaN(start.getTime()) ? start : null,
      notAfter: expiry,
      daysLeft,
      validityDays: start && !Number.isNaN(start.getTime()) ? Math.round((expiry.getTime() - start.getTime()) / 86_400_000) : null,
    };
    const drafts = evaluateTls(cert);
    if (drafts.length === 0) {
      ctx.log('info', `TLS: certificate is currently valid (${daysLeft} days left, issuer ${issuer || 'unknown'}) — no finding`);
      return;
    }

    for (const draft of drafts) {
      await ctx.addFinding({
        title: draft.title,
        severity: draft.severity,
        cvss: draft.cvss,
        cvssVector: draft.cvssVector,
        category: 'tls',
        kind: 'tls',
        technique: 'tls',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: draft.description,
        impact: draft.impact,
        remediation: draft.remediation,
        confidence: 'low',
        verified: true,
        impactDemonstrated: false,
        collector: 'http-client',
        responseSource: 'app',
        preconditions: [
          {
            name: 'certificate-read-from-target',
            status: 'verified',
            evidence: `openssl read certificate for ${host}:${port}; subject="${subject}"; issuer="${issuer}"; notAfter=${notAfterRaw}; daysLeft=${daysLeft}`,
          },
          {
            name: 'not-an-edge-challenge-sample',
            status: 'verified',
            evidence: 'TLS certificate is transport-level evidence, not derived from a WAF/challenge page',
          },
          {
            name: 'collector-browser',
            status: 'unverified',
            evidence: 'certificate inspected with openssl (HTTP-client collector — supporting evidence)',
          },
        ],
        evidence: [
          { label: 'openssl certificate output', kind: 'command', content: out.slice(0, 1400), url: ctx.targetUrl, collector: 'http-client', responseSource: 'app' },
          { label: 'Command', kind: 'command', content: cmd },
          {
            label: 'TLS evaluation',
            kind: 'note',
            content: `daysLeft=${daysLeft}; validityDays=${cert.validityDays ?? 'n/a'}; selfSigned=${subject.toLowerCase() === issuer.toLowerCase()}; drafts=${drafts.map((d) => d.title).join(' | ')}`,
          },
        ],
        tags: draft.tags,
      });
    }
  },
};

