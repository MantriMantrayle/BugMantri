// Pure TLS validator (v2 §3.5, §10): a valid certificate is not a finding; expiry inside 7 days
// or already expired can be Low; 30/90-day ACME certificates with >7 days left produce nothing.

export interface CertInfo {
  subject: string;
  issuer: string;
  notBefore?: Date | null;
  notAfter?: Date | null;
  daysLeft: number;
  validityDays?: number | null;
}

export interface TlsDraft {
  title: string;
  severity: 'low';
  cvss: number;
  cvssVector: string;
  description: string;
  impact: string;
  remediation: string;
  tags: string[];
}

const ACME_ISSUER_RE = /let'?s encrypt|zerossl|google trust|buypass|actalis|harica|internet security research group/i;
const KNOWN_CA_RE =
  /let'?s encrypt|digicert|sectigo|google trust|zerossl|amazon|cloudflare|globalsign|buypass|actalis|harica|comodo|entrust|geotrust|godaddy|ssl\.com|microsoft|apple|pki/i;

export function isAcmeIssuer(issuer: string): boolean {
  return ACME_ISSUER_RE.test(issuer || '');
}

export function evaluateTls(cert: CertInfo): TlsDraft[] {
  const drafts: TlsDraft[] = [];
  const expiry = cert.notAfter instanceof Date ? cert.notAfter : null;
  const subject = (cert.subject || '').trim().toLowerCase();
  const issuer = (cert.issuer || '').trim().toLowerCase();
  const acme = isAcmeIssuer(cert.issuer || '');
  const validityDays =
    cert.validityDays ??
    (cert.notBefore instanceof Date && expiry ? Math.round((expiry.getTime() - cert.notBefore.getTime()) / 86_400_000) : null);

  const expiryDate = expiry ? expiry.toISOString().slice(0, 10) : 'unknown date';
  const expiryVector = 'CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:N/A:L';

  if (Number.isFinite(cert.daysLeft) && cert.daysLeft < 0) {
    drafts.push({
      title: 'TLS certificate has expired',
      severity: 'low',
      cvss: 3.7,
      cvssVector: expiryVector,
      description: `The TLS certificate expired on ${expiryDate} (${Math.abs(cert.daysLeft)} day(s) ago). Browsers show trust warnings until the certificate is renewed.`,
      impact: 'Visitors face browser trust warnings; transport trust is degraded until renewal.',
      remediation: 'Renew and deploy the certificate; enable automated renewal (ACME/Let\'s Encrypt).',
      tags: ['tls', 'certificate', 'expired'],
    });
  } else if (Number.isFinite(cert.daysLeft) && cert.daysLeft <= 7) {
    drafts.push({
      title: `TLS certificate expires in ${cert.daysLeft} day${cert.daysLeft === 1 ? '' : 's'}`,
      severity: 'low',
      cvss: 3.7,
      cvssVector: expiryVector,
      description: `The TLS certificate expires on ${expiryDate} (${cert.daysLeft} day(s) from now). Expiry inside 7 days can cause browser warnings if renewal fails.`,
      impact: 'Possible browser trust warnings after expiry unless renewed.',
      remediation: 'Renew the certificate before expiry and automate renewal.',
      tags: ['tls', 'certificate', 'expiring-soon'],
    });
  } else if (!acme && validityDays !== null && validityDays <= 100) {
    // A short-lived certificate from a non-ACME CA with >7 days left is still a currently valid cert.
    // §3.5: a currently valid certificate is not a finding — nothing is emitted.
  }

  if (subject && issuer && subject === issuer && !KNOWN_CA_RE.test(cert.issuer || '')) {
    drafts.push({
      title: 'TLS certificate is self-signed',
      severity: 'low',
      cvss: 3.1,
      cvssVector: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:N/I:L/A:N',
      description: 'The certificate is self-signed (subject equals issuer), so clients cannot validate it against a trusted CA.',
      impact: 'Clients cannot validate the certificate chain; browsers may show trust warnings.',
      remediation: 'Deploy a certificate issued by a trusted CA (e.g. Let\'s Encrypt).',
      tags: ['tls', 'certificate', 'self-signed'],
    });
  }

  return drafts;
}
