import type { CheckContext, CheckModule } from '../context';
import { execShell, shellQuote } from '../exec';

export const tlsModule: CheckModule = {
  id: 'tls',
  name: 'TLS Certificate',
  description: 'Inspects certificate expiry, issuer and self-signed status via openssl.',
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
    const notAfter = (out.match(/notAfter=(.+)/) || [])[1]?.trim() || '';
    const subject = (out.match(/subject=(.+)/) || [])[1]?.trim() || '';
    const issuer = (out.match(/issuer=(.+)/) || [])[1]?.trim() || '';
    const expiry = new Date(notAfter);
    const daysLeft = Math.floor((expiry.getTime() - Date.now()) / 86_400_000);
    ctx.log('out', `TLS certificate subject="${subject}" issuer="${issuer}" expires=${notAfter} (${daysLeft} days)`);

    if (!Number.isNaN(expiry.getTime()) && daysLeft < 0) {
      await ctx.addFinding({
        title: 'TLS certificate has expired',
        severity: 'high',
        cvss: 7.4,
        category: 'tls',
        technique: 'tls',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: `The TLS certificate expired on ${expiry.toISOString().slice(0, 10)}. Visitors get browser warnings and transport security cannot be trusted.`,
        impact: 'Users face interception warnings; encrypted traffic trust is broken.',
        remediation: 'Renew and deploy the certificate; enable auto-renewal (ACME/Let\'s Encrypt).',
        confidence: 'confirmed',
        verified: true,
        evidence: [
          { label: 'openssl output', content: out },
          { label: 'Command', content: cmd },
        ],
        tags: ['tls', 'certificate'],
      });
    } else if (!Number.isNaN(expiry.getTime()) && daysLeft <= 30) {
      await ctx.addFinding({
        title: `TLS certificate expires in ${daysLeft} days`,
        severity: 'medium',
        cvss: 4.9,
        category: 'tls',
        technique: 'tls',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: `The TLS certificate expires on ${expiry.toISOString().slice(0, 10)} (${daysLeft} days from now). An expired certificate will cause browser errors and service disruption.`,
        impact: 'Site breaks for users after expiry unless renewed.',
        remediation: 'Renew the certificate before expiry and automate renewal.',
        confidence: 'confirmed',
        verified: true,
        evidence: [{ label: 'openssl output', content: out }],
        tags: ['tls', 'certificate'],
      });
    }

    if (subject && issuer && subject === issuer && !/Let's Encrypt|DigiCert|Sectigo|Google Trust|ZeroSSL|Amazon|Cloudflare|GlobalSign/i.test(issuer)) {
      await ctx.addFinding({
        title: 'TLS certificate is self-signed',
        severity: 'low',
        cvss: 3.7,
        category: 'tls',
        technique: 'tls',
        asset: ctx.targetUrl,
        url: ctx.targetUrl,
        description: 'The certificate is self-signed (subject equals issuer), so clients cannot validate it against a trusted CA.',
        impact: 'Browsers show trust warnings; clients may skip validation.',
        remediation: 'Deploy a certificate issued by a trusted CA (e.g. Let\'s Encrypt).',
        confidence: 'confirmed',
        verified: true,
        evidence: [{ label: 'openssl output', content: out }],
        tags: ['tls', 'certificate'],
      });
    }
  },
};
