// Platform-specific bug bounty submission templates.
// Field names, options and body structures follow each platform's official documentation:
//  - Bugcrowd:  https://docs.bugcrowd.com/researchers/reporting-managing-submissions/reporting-a-bug/
//               VRT: https://github.com/bugcrowd/vulnerability-rating-taxonomy (v1.19.1 snapshot in vrtData.ts)
//  - HackerOne: https://docs.hackerone.com/en/articles/8473994-submitting-reports
//               Weaknesses: https://docs.hackerone.com/en/articles/8475333-weaknesses
//               Severity: https://docs.hackerone.com/en/articles/8475343-severity
//  - Intigriti: https://kb.intigriti.com/en/articles/5379086-how-to-write-and-submit-a-good-report
//               Triage standards: https://kb.intigriti.com/en/articles/10335710-intigriti-triage-standards
//  - YesWeHack: https://helpcenter.yeswehack.io/en/articles/586823-submit-a-vulnerability-report
//               Metadata: https://helpcenter.yeswehack.io/en/articles/376648-reports-metadata-and-title-generation
//               Report template: https://helpcenter.yeswehack.io/en/articles/483263-report-template
//               Official writing guide: https://github.com/yeswehack/claude-kit (skills/write)

import type { Audit, Finding } from './types';
import { H1_WEAKNESSES, type WeaknessOption } from './h1Weaknesses';
import { VRT_OPTIONS, VRT_RELEASE, vrtPriorityLabel, type VrtOption } from './vrtData';

export type PlatformId = 'bugcrowd' | 'hackerone' | 'intigriti' | 'yeswehack';

export interface PlatformSpec {
  id: PlatformId;
  name: string;
  severityLabel: string;
  severityOptions: string[];
  docsUrl: string;
  color: string;
  tagline: string;
  notes: string[];
}

export const PLATFORMS: PlatformSpec[] = [
  {
    id: 'bugcrowd',
    name: 'Bugcrowd',
    severityLabel: 'Priority (P1–P5)',
    severityOptions: ['P1 — Critical', 'P2 — High', 'P3 — Medium', 'P4 — Low', 'P5 — Informational'],
    docsUrl: 'https://docs.bugcrowd.com/researchers/reporting-managing-submissions/reporting-a-bug/',
    color: '#f97316',
    tagline: 'Summary Title · Target · Technical Severity (VRT) · Description (Overview / Walkthrough & POC / Vulnerability Evidence / Demonstrated Impact) · Attachments',
    notes: [
      `VRT snapshot: Bugcrowd Vulnerability Rating Taxonomy release ${VRT_RELEASE.slice(0, 10)} (all ${VRT_OPTIONS.length} selectable VRT entries).`,
      'Bugcrowd auto-fills the baseline priority (P1 Critical … P5 Informational) from the VRT classification; adjust it if your demonstrated impact differs.',
      'Description limit is 25,000 characters. Attachments: up to 20 files, under 400 MB each (POC video or screenshots strongly recommended).',
      "Before submitting, tick: “I have followed the program brief and agree to Bugcrowd's terms & conditions.”",
    ],
  },
  {
    id: 'hackerone',
    name: 'HackerOne',
    severityLabel: 'Severity (CVSS)',
    severityOptions: ['Critical', 'High', 'Medium', 'Low', 'None'],
    docsUrl: 'https://docs.hackerone.com/en/articles/8473994-submitting-reports',
    color: '#22c55e',
    tagline: 'Title · Asset · Weakness (CWE) · Severity · Description (Summary / Steps To Reproduce / Impact / Supporting Material)',
    notes: [
      `Weakness list: ${H1_WEAKNESSES.length} official HackerOne weakness options (CWE subset + CAPEC entries). Programs can disable or hide individual weaknesses.`,
      'HackerOne requires a severity selection on programs that require severity; use the CVSS score/vector as guidance.',
      'Attach screenshots and videos directly to the report — do not link to external videos.',
      'Some programs add custom fields under “Additional information”.',
    ],
  },
  {
    id: 'intigriti',
    name: 'Intigriti',
    severityLabel: 'Severity (CVSS or manual)',
    severityOptions: ['Exceptional', 'Critical', 'High', 'Medium', 'Low', 'Informational'],
    docsUrl: 'https://kb.intigriti.com/en/articles/5379086-how-to-write-and-submit-a-good-report',
    color: '#a855f7',
    tagline: 'Submission Title · Asset · Endpoint · Type of vulnerability · Severity/CVSS · Description · Steps · Proof of Concept · Impact · Recommended solution',
    notes: [
      'Intigriti uses a CVSS calculator (recommended) with a manual severity selector fallback: Exceptional / Critical / High / Medium / Low / Informational.',
      'The “Type of vulnerability” dropdown is provided by the program; pick the closest option — the suggested CWE type is shown.',
      'Attachments: PNG/JPG/GIF up to 10 MB; other file types up to 1 GB. Zip larger sets of images if needed.',
      'An automated scope validation assistant checks the draft against out-of-scope rules before submission.',
    ],
  },
  {
    id: 'yeswehack',
    name: 'YesWeHack',
    severityLabel: 'CVSS 3.1 (base)',
    severityOptions: ['Critical', 'High', 'Medium', 'Low', 'Informational'],
    docsUrl: 'https://helpcenter.yeswehack.io/en/articles/586823-submit-a-vulnerability-report',
    color: '#38bdf8',
    tagline: 'Bug type (CWE) · Scope · Endpoint · Vulnerable part · Payload · Technical environment · Impact · CVSS · Bug description (Description / Vulnerability discovery / PoC / Exploitation / Impact / Remediation)',
    notes: [
      'YesWeHack metadata fields: Bug type (CWE), Scope, Endpoint, Vulnerable part + Part name, Payload, Technical environment, Application fingerprint (optional), CVE (optional), Impact (optional dropdown), IP used, CVSS metrics.',
      'Title auto-generation format: $CVE_ID $BUGTYPE_short on $SCOPE through $ENDPOINT via $VULNERABLE_PART $PARTNAME leads to $IMPACT (CVE and impact are optional).',
      'Official report body structure: Description, Vulnerability discovery, Proof of Concept (PoC), Exploitation, Impact, Remediation (optional), References (optional).',
      'Use CVSS 3.1 Base metrics only; leave Temporal and Environmental metrics untouched.',
      'KYC verification is required to submit on programs; each submission may cost credits depending on the program.',
    ],
  },
];

export function platformById(id: string): PlatformSpec | undefined {
  return PLATFORMS.find((p) => p.id === id);
}

// ---------------------------------------------------------------------------
// CWE options
// ---------------------------------------------------------------------------

export interface CweOption {
  id: string;
  name: string;
}

const CWE_NAMES: Record<string, string> = {
  'CWE-16': 'Configuration',
  'CWE-20': 'Improper Input Validation',
  'CWE-22': 'Path Traversal',
  'CWE-23': 'Relative Path Traversal',
  'CWE-77': 'Command Injection',
  'CWE-78': 'OS Command Injection',
  'CWE-79': 'Cross-site Scripting (XSS)',
  'CWE-89': 'SQL Injection',
  'CWE-90': 'LDAP Injection',
  'CWE-91': 'XML Injection',
  'CWE-93': 'CRLF Injection',
  'CWE-94': 'Code Injection',
  'CWE-98': 'Remote File Inclusion',
  'CWE-113': 'HTTP Response Splitting',
  'CWE-119': 'Memory Corruption',
  'CWE-120': 'Classic Buffer Overflow',
  'CWE-134': 'Use of Externally-Controlled Format String',
  'CWE-190': 'Integer Overflow',
  'CWE-200': 'Information Disclosure',
  'CWE-203': 'Information Exposure Through Discrepancy',
  'CWE-208': 'Information Exposure Through Timing Discrepancy',
  'CWE-209': 'Information Exposure Through an Error Message',
  'CWE-215': 'Information Exposure Through Debug Information',
  'CWE-256': 'Plaintext Storage of a Password',
  'CWE-259': 'Use of Hard-coded Password',
  'CWE-269': 'Improper Privilege Management',
  'CWE-284': 'Improper Access Control',
  'CWE-285': 'Improper Authorization',
  'CWE-287': 'Improper Authentication',
  'CWE-288': 'Authentication Bypass Using an Alternate Path or Channel',
  'CWE-290': 'Authentication Bypass by Spoofing',
  'CWE-295': 'Improper Certificate Validation',
  'CWE-306': 'Missing Authentication for Critical Function',
  'CWE-307': 'Brute Force',
  'CWE-311': 'Missing Encryption of Sensitive Data',
  'CWE-312': 'Cleartext Storage of Sensitive Information',
  'CWE-319': 'Cleartext Transmission of Sensitive Information',
  'CWE-321': 'Use of Hard-coded Cryptographic Key',
  'CWE-326': 'Inadequate Encryption Strength',
  'CWE-327': 'Use of a Broken or Risky Cryptographic Algorithm',
  'CWE-330': 'Use of Insufficiently Random Values',
  'CWE-338': 'Use of Cryptographically Weak PRNG',
  'CWE-345': 'Insufficient Verification of Data Authenticity',
  'CWE-346': 'Origin Validation Error',
  'CWE-347': 'Improper Verification of Cryptographic Signature',
  'CWE-352': 'Cross-Site Request Forgery (CSRF)',
  'CWE-359': 'Privacy Violation',
  'CWE-362': 'Race Condition',
  'CWE-367': 'Time-of-check Time-of-use (TOCTOU) Race Condition',
  'CWE-384': 'Session Fixation',
  'CWE-400': 'Denial of Service',
  'CWE-416': 'Use After Free',
  'CWE-425': 'Forced Browsing',
  'CWE-434': 'Unrestricted Upload of File with Dangerous Type',
  'CWE-444': 'HTTP Request Smuggling',
  'CWE-451': 'UI Misrepresentation of Critical Information',
  'CWE-471': 'Modification of Assumed-Immutable Data (MAID)',
  'CWE-476': 'NULL Pointer Dereference',
  'CWE-489': 'Leftover Debug Code (Backdoor)',
  'CWE-497': 'Exposure of Sensitive System Information to an Unauthorized Control Sphere',
  'CWE-502': 'Deserialization of Untrusted Data',
  'CWE-522': 'Insufficiently Protected Credentials',
  'CWE-525': 'Use of Web Browser Cache Containing Sensitive Information',
  'CWE-538': 'File and Directory Information Exposure',
  'CWE-540': 'Inclusion of Sensitive Information in Source Code',
  'CWE-548': 'Information Exposure Through Directory Listing',
  'CWE-601': 'Open Redirect',
  'CWE-602': 'Client-Side Enforcement of Server-Side Security',
  'CWE-610': 'Externally Controlled Reference to a Resource in Another Sphere',
  'CWE-611': 'XML External Entities (XXE)',
  'CWE-613': 'Insufficient Session Expiration',
  'CWE-614': "Sensitive Cookie in HTTPS Session Without 'Secure' Attribute",
  'CWE-620': 'Unverified Password Change',
  'CWE-639': 'Insecure Direct Object Reference (IDOR)',
  'CWE-640': 'Weak Password Recovery Mechanism for Forgotten Password',
  'CWE-642': 'External Control of Critical State Data',
  'CWE-656': 'Security Through Obscurity',
  'CWE-657': 'Violation of Secure Design Principles',
  'CWE-693': 'Protection Mechanism Failure',
  'CWE-697': 'Incorrect Comparison',
  'CWE-703': 'Improper Check or Handling of Exceptional Conditions',
  'CWE-749': 'Exposed Dangerous Method or Function',
  'CWE-770': 'Allocation of Resources Without Limits or Throttling',
  'CWE-784': 'Reliance on Cookies without Validation and Integrity Checking',
  'CWE-798': 'Use of Hard-coded Credentials',
  'CWE-807': 'Reliance on Untrusted Inputs in a Security Decision',
  'CWE-840': 'Business Logic Errors',
  'CWE-863': 'Incorrect Authorization',
  'CWE-917': 'Expression Language Injection',
  'CWE-918': 'Server-Side Request Forgery (SSRF)',
  'CWE-922': 'Insecure Storage of Sensitive Information',
  'CWE-926': 'Improper Export of Android Application Components',
  'CWE-942': 'Permissive Cross-domain Policy with Untrusted Domains',
  'CWE-1004': "Sensitive Cookie Without 'HttpOnly' Flag",
  'CWE-1021': 'Improper Restriction of Rendered UI Layers or Frames (Clickjacking)',
  'CWE-1104': 'Use of Unmaintained Third Party Components',
  'CWE-1321': "Improperly Controlled Modification of Object Prototype Attributes ('Prototype Pollution')",
  'CWE-1336': 'Improper Neutralization of Special Elements Used in a Template Engine (SSTI)',
  'CWE-1395': 'Dependency on Vulnerable Third-Party Component',
};

function cweNum(id: string): number {
  return parseInt(id.replace(/^CWE-/, ''), 10) || 99999;
}

export const CWE_OPTIONS: CweOption[] = (() => {
  const map = new Map<string, string>();
  for (const w of H1_WEAKNESSES) {
    if (!w.id.startsWith('CWE-')) continue;
    if (!map.has(w.id)) map.set(w.id, w.name.replace(/\s+-\s+(Generic|DOM|Reflected|Stored)$/i, ''));
  }
  for (const [id, name] of Object.entries(CWE_NAMES)) map.set(id, name);
  return [...map.entries()]
    .map(([id, name]) => ({ id, name: CWE_NAMES[id] || name }))
    .sort((a, b) => cweNum(a.id) - cweNum(b.id));
})();

export function cweOption(id: string): CweOption {
  return CWE_OPTIONS.find((c) => c.id === id) || { id, name: CWE_NAMES[id] || id };
}

function h1Weakness(cweId: string, nameIncludes?: string): WeaknessOption {
  const all = H1_WEAKNESSES.filter((w) => w.id === cweId);
  if (nameIncludes) {
    const match = all.find((w) => w.name.toLowerCase().includes(nameIncludes.toLowerCase()));
    if (match) return match;
  }
  if (all.length) return all.find((w) => !/generic/i.test(w.name)) || all[0];
  return H1_WEAKNESSES.find((w) => w.id === 'CWE-200') || H1_WEAKNESSES[0];
}

// ---------------------------------------------------------------------------
// VRT helpers
// ---------------------------------------------------------------------------

function findVrt(candidates: string[]): VrtOption | null {
  for (const cand of candidates) {
    const lower = cand.toLowerCase();
    const exact = VRT_OPTIONS.find((v) => v.path.toLowerCase() === lower);
    if (exact) return exact;
  }
  for (const cand of candidates) {
    const lower = cand.toLowerCase();
    const partial = VRT_OPTIONS.find((v) => v.path.toLowerCase().includes(lower));
    if (partial) return partial;
  }
  return null;
}

export function vrtByPath(path: string): VrtOption | null {
  return VRT_OPTIONS.find((v) => v.path === path) || null;
}

// ---------------------------------------------------------------------------
// Suggestions from a BugMantri finding
// ---------------------------------------------------------------------------

export interface SubmissionMeta {
  cwe: CweOption;
  h1Weakness: WeaknessOption;
  vrt: VrtOption | null;
  vulnType: string;
  cvssScore: number;
  cvssVector: string;
  vectorIsSuggestion: boolean;
  h1Severity: string;
  intigritiSeverity: string;
  ywhSeverity: string;
  bugcrowdPriority: number;
  bugcrowdPriorityLabel: string;
  title: string;
  target: string;
  endpoint: string;
  endpointPath: string;
  host: string;
  baseUrl: string;
  vulnPart: string;
  partName: string;
  payload: string;
  serverFingerprint: string;
  cve: string;
}

interface RuleResult {
  cwe: string;
  vulnType: string;
  h1Cwe: string;
  h1Name?: string;
  vrt: string[];
  vector: string;
  vulnPart: string;
}

const RULES: Record<string, RuleResult> = {
  xss: {
    cwe: 'CWE-79',
    vulnType: 'Cross-Site Scripting (XSS)',
    h1Cwe: 'CWE-79',
    h1Name: 'Reflected',
    vrt: ['Cross-Site Scripting (XSS) > Reflected > Non-Self', 'Cross-Site Scripting (XSS) > Reflected > Self'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N',
    vulnPart: 'URL parameter',
  },
  sqli: {
    cwe: 'CWE-89',
    vulnType: 'SQL Injection',
    h1Cwe: 'CWE-89',
    vrt: ['Server-Side Injection > SQL Injection'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
    vulnPart: 'URL parameter',
  },
  ssrf: {
    cwe: 'CWE-918',
    vulnType: 'Server-Side Request Forgery (SSRF)',
    h1Cwe: 'CWE-918',
    vrt: ['Server Security Misconfiguration > Server-Side Request Forgery (SSRF) > Internal Data Exposure', 'Server Security Misconfiguration > Server-Side Request Forgery (SSRF)'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:N/A:N',
    vulnPart: 'URL parameter',
  },
  csrf: {
    cwe: 'CWE-352',
    vulnType: 'Cross-Site Request Forgery (CSRF)',
    h1Cwe: 'CWE-352',
    vrt: ['Cross-Site Request Forgery (CSRF) > Application-Wide', 'Cross-Site Request Forgery (CSRF) > Action-Specific > Authenticated Action'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:H/A:N',
    vulnPart: 'POST form',
  },
  idor: {
    cwe: 'CWE-639',
    vulnType: 'Insecure Direct Object Reference (IDOR)',
    h1Cwe: 'CWE-639',
    vrt: [
      'Broken Access Control (BAC) > Insecure Direct Object References (IDOR) > View Sensitive Information(Iterable Object Identifiers)',
      'Broken Access Control (BAC) > Insecure Direct Object References (IDOR) > Modify/View Sensitive Information(Complex Object Identifiers GUID/UUID)',
    ],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N',
    vulnPart: 'Object identifier',
  },
  redirect: {
    cwe: 'CWE-601',
    vulnType: 'Open Redirect',
    h1Cwe: 'CWE-601',
    vrt: ['Unvalidated Redirects and Forwards > Open Redirect > GET-Based', 'Unvalidated Redirects and Forwards > Open Redirect > POST-Based', 'Unvalidated Redirects and Forwards > Open Redirect'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N',
    vulnPart: 'URL parameter',
  },
  traversal: {
    cwe: 'CWE-22',
    vulnType: 'Path Traversal',
    h1Cwe: 'CWE-22',
    vrt: ['Server Security Misconfiguration > Path Traversal'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N',
    vulnPart: 'URL parameter',
  },
  headers: {
    cwe: 'CWE-693',
    vulnType: 'Security headers misconfiguration',
    h1Cwe: 'CWE-657',
    vrt: ['Server Security Misconfiguration > Lack of Security Headers > Content-Security-Policy'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:L/A:N',
    vulnPart: 'HTTP response header',
  },
  cookies: {
    cwe: 'CWE-614',
    vulnType: 'Session cookie misconfiguration',
    h1Cwe: 'CWE-522',
    vrt: ['Server Security Misconfiguration > Missing Secure or HTTPOnly Cookie Flag > Session Token', 'Server Security Misconfiguration > Missing Secure or HTTPOnly Cookie Flag > Non-Session Cookie'],
    vector: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:L/A:N',
    vulnPart: 'Cookie',
  },
  methods: {
    cwe: 'CWE-693',
    vulnType: 'Unsafe HTTP method enabled',
    h1Cwe: 'CWE-657',
    vrt: ['Server Security Misconfiguration > Potentially Unsafe HTTP Method Enabled > TRACE', 'Server Security Misconfiguration > Potentially Unsafe HTTP Method Enabled > OPTIONS'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:N/A:N',
    vulnPart: 'HTTP method',
  },
  cors: {
    cwe: 'CWE-942',
    vulnType: 'Cross-Origin Resource Sharing (CORS) misconfiguration',
    h1Cwe: 'CWE-284',
    vrt: ['Server Security Misconfiguration > Unsafe Cross-Origin Resource Sharing'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:H/I:N/A:N',
    vulnPart: 'HTTP request header',
  },
  tls: {
    cwe: 'CWE-295',
    vulnType: 'TLS certificate / configuration issue',
    h1Cwe: 'CWE-295',
    vrt: ['Server Security Misconfiguration > Insecure SSL > Certificate Error', 'Server Security Misconfiguration > Insecure SSL > Insecure Cipher Suite', 'Server Security Misconfiguration > Insecure SSL > Lack of Forward Secrecy'],
    vector: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:L/A:N',
    vulnPart: 'TLS configuration',
  },
  ssti: {
    cwe: 'CWE-1336',
    vulnType: 'Server-Side Template Injection (SSTI)',
    h1Cwe: 'CWE-94',
    vrt: ['Server-Side Injection > Server-Side Template Injection (SSTI)', 'Server-Side Injection > Server-Side Template Injection (SSTI) > Custom', 'Server-Side Injection > Server-Side Template Injection (SSTI) > Basic'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H',
    vulnPart: 'URL parameter',
  },
  domxss: {
    cwe: 'CWE-79',
    vulnType: 'DOM-based Cross-Site Scripting (XSS)',
    h1Cwe: 'CWE-79',
    h1Name: 'DOM',
    vrt: ['Cross-Site Scripting (XSS) > Reflected', 'Cross-Site Scripting (XSS) > Reflected > Non-Self'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N',
    vulnPart: 'DOM sink (client-side)',
  },
  exposures: {
    cwe: 'CWE-538',
    vulnType: 'Sensitive file / information exposure',
    h1Cwe: 'CWE-538',
    vrt: ['Sensitive Data Exposure > Disclosure of Secrets > For Publicly Accessible Asset', 'Sensitive Data Exposure > Disclosure of Secrets'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N',
    vulnPart: 'Endpoint',
  },
  captcha: {
    cwe: 'CWE-307',
    vulnType: 'CAPTCHA weakness',
    h1Cwe: 'CWE-307',
    vrt: ['Server Security Misconfiguration > CAPTCHA > Implementation Vulnerability', 'Server Security Misconfiguration > CAPTCHA > Missing'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N',
    vulnPart: 'CAPTCHA challenge',
  },
  nuclei: {
    cwe: 'CWE-1395',
    vulnType: 'Vulnerable component / known vulnerability',
    h1Cwe: 'CWE-657',
    vrt: ['Server Security Misconfiguration > Fingerprinting/Banner Disclosure > Software Versions Disclosed in Response Headers'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:L/A:N',
    vulnPart: 'Endpoint',
  },
  recon: {
    cwe: 'CWE-200',
    vulnType: 'Information disclosure (fingerprinting / asset discovery)',
    h1Cwe: 'CWE-200',
    vrt: ['Server Security Misconfiguration > Fingerprinting/Banner Disclosure > Software Versions Disclosed in Response Headers'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N',
    vulnPart: 'Endpoint',
  },
  graphql: {
    cwe: 'CWE-200',
    vulnType: 'GraphQL introspection enabled',
    h1Cwe: 'CWE-200',
    vrt: ['Sensitive Data Exposure > GraphQL Introspection Enabled'],
    vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N',
    vulnPart: 'GraphQL endpoint',
  },
};

interface KeywordRule extends RuleResult {
  test: RegExp;
}

const KEYWORD_RULES: KeywordRule[] = [
  { test: /\bssti\b|template injection|template expression/i, ...RULES.ssti },
  { test: /dom[- ]based xss|dom xss|innerhtml|document\.write/i, ...RULES.domxss },
  { test: /\b(xss|cross[- ]site scripting|script injection|reflected script)\b/i, ...RULES.xss },
  { test: /\bsql\s*injection|\bsqli\b/i, ...RULES.sqli },
  { test: /\bssrf\b|server[- ]side request forgery/i, ...RULES.ssrf },
  { test: /\bcsrf\b|cross[- ]site request forgery/i, ...RULES.csrf },
  { test: /\bidor\b|insecure direct object/i, ...RULES.idor },
  { test: /open redirect|unvalidated redirect/i, ...RULES.redirect },
  { test: /path traversal|local file inclusion|\blfi\b|directory traversal/i, ...RULES.traversal },
  { test: /cors\b|cross[- ]origin/i, ...RULES.cors },
  { test: /clickjack|ui redressing/i, cwe: 'CWE-1021', vulnType: 'Clickjacking (UI redressing)', h1Cwe: 'CAPEC-103', vrt: ['Server Security Misconfiguration > Clickjacking > Sensitive Click-Based Action', 'Server Security Misconfiguration > Clickjacking > Non-Sensitive Action'], vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:N/I:L/A:N', vulnPart: 'Web page' },
  { test: /graphql introspection/i, ...RULES.graphql },
  { test: /directory listing/i, cwe: 'CWE-548', vulnType: 'Directory listing enabled', h1Cwe: 'CWE-548', vrt: ['Server Security Misconfiguration > Directory Listing Enabled > Sensitive Data Exposure', 'Server Security Misconfiguration > Directory Listing Enabled > Non-Sensitive Data Exposure'], vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:N/A:N', vulnPart: 'Directory' },
  { test: /jwt|json web token/i, cwe: 'CWE-347', vulnType: 'JSON Web Token (JWT) weakness', h1Cwe: 'CWE-347', vrt: ['Broken Authentication and Session Management > Excessive JSON Web Token (JWT) Lifetime', 'Sensitive Data Exposure > Disclosure of Secrets > Sensitive Information Disclosed in JSON Web Token (JWT)'], vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N', vulnPart: 'JWT token' },
  { test: /authentication bypass|auth bypass|login bypass/i, cwe: 'CWE-287', vulnType: 'Authentication bypass', h1Cwe: 'CWE-287', vrt: ['Broken Authentication and Session Management > Authentication Bypass'], vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N', vulnPart: 'Authentication endpoint' },
  { test: /race condition|toctou/i, cwe: 'CWE-362', vulnType: 'Race condition', h1Cwe: 'CWE-362', vrt: ['Server Security Misconfiguration > Race Condition'], vector: 'CVSS:3.1/AV:N/AC:H/PR:L/UI:N/S:U/C:L/I:L/A:N', vulnPart: 'Endpoint' },
  { test: /subdomain takeover|dangling dns/i, cwe: 'CWE-350', vulnType: 'Subdomain takeover', h1Cwe: 'CWE-350', vrt: ['Server Security Misconfiguration > Misconfigured DNS > Subdomain Takeover'], vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N', vulnPart: 'DNS record' },
  { test: /default credential|default password/i, cwe: 'CWE-1392', vulnType: 'Default credentials', h1Cwe: 'CWE-798', vrt: ['Server Security Misconfiguration > Using Default Credentials'], vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', vulnPart: 'Login form' },
  { test: /exposed|disclosure|leak|secret|\.env|\.git|backup|config|api key|access token|stack trace/i, ...RULES.exposures },
  { test: /missing security header|content-security-policy|\bcsp\b|hsts|strict-transport|x-frame-options|frame-ancestors/i, ...RULES.headers },
  { test: /cookie|httponly|samesite/i, ...RULES.cookies },
  { test: /tls|certificate|ssl/i, ...RULES.tls },
];

function textOf(f: Finding): string {
  return [f.category, f.technique, f.title, f.description, f.impact, f.url || '', f.asset || ''].join(' ').toLowerCase();
}

function parseUrl(raw?: string): URL | null {
  if (!raw) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function extractPart(f: Finding): { part: string; name: string; payload: string } {
  const t = `${f.title} ${f.description}`;
  let part = '';
  let name = '';
  let payload = '';

  const pm =
    f.description.match(/payload\s+"(.+?)"(?=\s+[a-z])/i) ||
    f.description.match(/payload\s+"([^"]+)"/i);
  if (pm) payload = pm[1];
  if (!payload) {
    const sm =
      f.description.match(/(?:supplying|with|using)\s+"(.+?)"(?=\s+[a-z])/i) ||
      f.description.match(/(?:supplying|with|using)\s+"([^"]+)"/i);
    if (sm) payload = sm[1];
  }
  const qm = f.title.match(/parameter\s+"([^"]+)"/i) || f.title.match(/via\s+parameter\s+"([^"]+)"/i);
  if (qm) {
    name = qm[1];
    part = 'URL parameter';
  }
  const ck = f.title.match(/cookie\s+"([^"]+)"/i);
  if (ck) {
    name = ck[1];
    part = 'Cookie';
    if (/httponly/i.test(f.title)) payload = 'HttpOnly flag missing';
    else if (/samesite/i.test(f.title)) payload = 'SameSite flag missing';
    else if (/secure/i.test(f.title)) payload = 'Secure flag missing';
  }
  const hd = f.title.match(/header[s]?\s+"([^"]+)"/i);
  if (hd) {
    name = hd[1];
    part = 'HTTP response header';
  }
  if (!part) {
    if (/cors/i.test(t)) {
      part = 'HTTP request header';
      name = 'Origin';
      payload = 'Origin: https://evil.bugmantri.test';
    } else if (/csrf/i.test(t)) {
      part = 'POST form';
      name = '';
    } else if (/trace method/i.test(t)) {
      part = 'HTTP method';
      name = 'TRACE';
    } else if (/options/i.test(t) && /method/i.test(t)) {
      part = 'HTTP method';
      name = 'OPTIONS';
    } else if (/exposure|exposed|\.env|\.git|directory listing|graphql/i.test(f.category + ' ' + f.title)) {
      part = 'Endpoint';
      const u = parseUrl(f.url);
      name = u ? u.pathname : '';
    } else if (/redirect/i.test(t)) {
      part = 'URL parameter';
    } else if (/traversal|file/i.test(t)) {
      part = 'URL parameter';
    } else if (/tls|certificate/i.test(t)) {
      part = 'TLS configuration';
      name = '';
    }
  }
  if (!payload) {
    const u = parseUrl(f.url);
    if (u) {
      for (const [, v] of u.searchParams) {
        if (v.length > 1 && /[<>'"()=;]|alert|\.\.|etc\/passwd|http/i.test(v)) {
          payload = v;
          break;
        }
      }
      if (!name && u.searchParams.keys().next().value) {
        name = String(u.searchParams.keys().next().value);
        if (!part) part = 'URL parameter';
      }
    }
  }
  return { part: part || 'Web application input', name: name || '', payload: payload || '' };
}

function extractFingerprint(f: Finding): string {
  const all = (f.evidence || []).map((e) => e.content).join('\n');
  const bits: string[] = [];
  const srv = all.match(/^Server:\s*(.+)$/im);
  if (srv) bits.push(`Server: ${srv[1].trim()}`);
  const pow = all.match(/^X-Powered-By:\s*(.+)$/im);
  if (pow) bits.push(`X-Powered-By: ${pow[1].trim()}`);
  return bits.join('; ');
}

function extractCve(f: Finding): string {
  const m = `${f.title} ${f.description} ${(f.evidence || []).map((e) => e.content).join(' ')}`.match(/CVE-\d{4}-\d{4,}/i);
  return m ? m[0].toUpperCase() : '';
}

function severityWord(sev: string): 'critical' | 'high' | 'medium' | 'low' | 'info' {
  const s = String(sev || '').toLowerCase();
  if (s.startsWith('crit')) return 'critical';
  if (s.startsWith('high')) return 'high';
  if (s.startsWith('med')) return 'medium';
  if (s.startsWith('low')) return 'low';
  return 'info';
}

const PRIORITY_BY_SEV: Record<string, number> = { critical: 1, high: 2, medium: 3, low: 4, info: 5 };
const H1_SEV_BY_SEV: Record<string, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', info: 'None' };
const INTI_SEV_BY_SEV: Record<string, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', info: 'Informational' };
const YWH_SEV_BY_SEV: Record<string, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', info: 'Informational' };

export function suggestRule(f: Finding, allFindings?: Finding[]): RuleResult {
  if (f.category === 'chain' && f.chain?.from?.length && allFindings) {
    const src = allFindings.find((x) => x.id === f.chain!.from[0]);
    if (src) {
      const base = suggestRule(src, allFindings);
      const kw = Math.max(0, ...KEYWORD_RULES.map((r) => (r.test.test(textOf(f)) ? 1 : 0)));
      if (kw === 0) return base;
    }
  }
  const direct = RULES[f.category] || RULES[f.technique];
  if (direct) return refineRule(direct, f);
  const t = textOf(f);
  for (const r of KEYWORD_RULES) {
    if (r.test.test(t)) return refineRule(r, f);
  }
  return RULES.exposures;
}

function refineRule(rule: RuleResult, f: Finding): RuleResult {
  const t = textOf(f);
  if (rule === RULES.headers || f.category === 'headers') {
    if (/missing security headers/i.test(f.title)) {
      return { ...rule, vrt: ['Server Security Misconfiguration > Lack of Security Headers > Content-Security-Policy'] };
    }
    if (/content-security-policy|\bcsp\b/i.test(t)) {
      return { ...rule, vrt: ['Server Security Misconfiguration > Lack of Security Headers > Content-Security-Policy'] };
    }
    if (/strict-transport|\bhsts\b/i.test(t)) {
      return { ...rule, vrt: ['Server Security Misconfiguration > Lack of Security Headers > Strict-Transport-Security'] };
    }
    if (/x-content-type/i.test(t)) {
      return { ...rule, vrt: ['Server Security Misconfiguration > Lack of Security Headers > X-Content-Type-Options'] };
    }
    if (/clickjack|x-frame|frame-ancestors|framable/i.test(t)) {
      return {
        ...rule,
        vrt: ['Server Security Misconfiguration > Clickjacking > Sensitive Click-Based Action', 'Server Security Misconfiguration > Clickjacking > Non-Sensitive Action'],
      };
    }
  }
  if (rule === RULES.exposures || f.category === 'exposures' || f.category === 'graphql') {
    if (/graphql/i.test(t)) return { ...RULES.graphql };
    if (/directory listing/i.test(t)) {
      return {
        ...rule,
        cwe: 'CWE-548',
        vulnType: 'Directory listing enabled',
        h1Cwe: 'CWE-548',
        vrt: ['Server Security Misconfiguration > Directory Listing Enabled > Sensitive Data Exposure', 'Server Security Misconfiguration > Directory Listing Enabled > Non-Sensitive Data Exposure'],
      };
    }
    if (/security\.txt|robots\.txt|crossdomain\.xml/i.test(f.title)) {
      return {
        ...rule,
        cwe: 'CWE-200',
        vulnType: 'Public information file disclosure',
        h1Cwe: 'CWE-200',
        vrt: ['Sensitive Data Exposure > Disclosure of Known Public Information'],
      };
    }
    if (/\.env|aws|ssh|private key|database dump|db\.sql|wp-config|backup|\.git|\.svn|config\.json|dockerfile|package\.json|phpinfo|actuator|swagger|openapi/i.test(f.title)) {
      return {
        ...rule,
        cwe: 'CWE-538',
        vulnType: /swagger|openapi|actuator|phpinfo/i.test(f.title) ? 'Exposed diagnostic / API documentation' : 'Sensitive file exposure',
        h1Cwe: 'CWE-538',
        vrt:
          /\.env|aws|ssh|private key|database dump|db\.sql|wp-config|backup|\.git|\.svn/i.test(f.title)
            ? ['Sensitive Data Exposure > Disclosure of Secrets > For Publicly Accessible Asset', 'Sensitive Data Exposure > Disclosure of Secrets']
            : ['Sensitive Data Exposure > Disclosure of Known Public Information'],
      };
    }
  }
  if (rule === RULES.methods || f.category === 'methods') {
    if (/trace/i.test(t)) return { ...rule, vrt: ['Server Security Misconfiguration > Potentially Unsafe HTTP Method Enabled > TRACE'], vulnPart: 'HTTP method' };
    return { ...rule, vrt: ['Server Security Misconfiguration > Potentially Unsafe HTTP Method Enabled > OPTIONS'], vulnPart: 'HTTP method' };
  }
  if (rule === RULES.cookies || f.category === 'cookies') {
    return {
      ...rule,
      vrt: /session/i.test(t)
        ? ['Server Security Misconfiguration > Missing Secure or HTTPOnly Cookie Flag > Session Token']
        : ['Server Security Misconfiguration > Missing Secure or HTTPOnly Cookie Flag > Non-Session Cookie'],
    };
  }
  if (rule === RULES.tls || f.category === 'tls') {
    if (/self-signed|expired|expires/i.test(t)) return { ...rule, vrt: ['Server Security Misconfiguration > Insecure SSL > Certificate Error'] };
    return rule;
  }
  return rule;
}

export function suggestSubmission(f: Finding, audit?: Audit | null, allFindings?: Finding[]): SubmissionMeta {
  const rule = suggestRule(f, allFindings);
  const sev = severityWord(f.severity);
  const u = parseUrl(f.url) || parseUrl(f.asset) || parseUrl(audit?.targetUrl);
  const host = u?.hostname || '';
  const baseUrl = u ? `${u.protocol}//${u.host}` : f.asset || audit?.targetUrl || '';
  const endpoint = f.url || f.asset || audit?.targetUrl || '';
  const endpointPath = u ? `${u.pathname}${u.search ? '' : ''}` : '/';
  const vrt = findVrt(rule.vrt);
  const cwe = cweOption(rule.cwe);
  const h1 = h1Weakness(rule.h1Cwe, rule.h1Name);
  const knownVector = f.cvssVector && /^CVSS:3\.[01]\//i.test(f.cvssVector) ? f.cvssVector : '';
  const part = extractPart(f);
  const score = typeof f.cvss === 'number' ? f.cvss : 0;
  const priorityFromVrt = vrt?.priority ?? null;
  const priority = priorityFromVrt ?? PRIORITY_BY_SEV[sev] ?? 5;
  const target =
    host ||
    f.asset ||
    (audit?.scope?.inScope?.[0] ?? '') ||
    audit?.targetUrl ||
    '';
  return {
    cwe,
    h1Weakness: h1,
    vrt,
    vulnType: rule.vulnType,
    cvssScore: score,
    cvssVector: knownVector || rule.vector,
    vectorIsSuggestion: !knownVector,
    h1Severity: H1_SEV_BY_SEV[sev] || 'Medium',
    intigritiSeverity: INTI_SEV_BY_SEV[sev] || 'Medium',
    ywhSeverity: YWH_SEV_BY_SEV[sev] || 'Medium',
    bugcrowdPriority: priority,
    bugcrowdPriorityLabel: vrtPriorityLabel(priority),
    title: f.title,
    target: target.replace(/^https?:\/\//, '').split('/')[0] || target,
    endpoint,
    endpointPath,
    host,
    baseUrl,
    vulnPart: part.part || rule.vulnPart,
    partName: part.name,
    payload: part.payload,
    serverFingerprint: extractFingerprint(f),
    cve: extractCve(f),
  };
}

// ---------------------------------------------------------------------------
// Report builders
// ---------------------------------------------------------------------------

export interface SubmissionField {
  key: string;
  label: string;
  value: string;
  required?: boolean;
  hint?: string;
  maxLength?: number;
  long?: boolean;
}

export interface SubmissionResult {
  platform: PlatformSpec;
  finding: Finding;
  meta: SubmissionMeta;
  fields: SubmissionField[];
  markdown: string;
}

export interface BuildSubmissionOptions {
  platform: PlatformId;
  finding: Finding;
  audit?: Audit | null;
  allFindings?: Finding[];
  target?: string;
  vrtPath?: string;
  h1WeaknessId?: string;
  h1WeaknessName?: string;
  cweId?: string;
  severity?: string;
  priority?: number;
  ip?: string;
  technicalEnv?: string;
}

function codeBlock(text: string): string {
  const clean = String(text || '').replace(/```/g, '``\\`');
  return ['```text', clean.trim(), '```'].join('\n');
}

function evidenceMarkdown(f: Finding): string {
  if (!f.evidence?.length) return '(No stored evidence — attach the request/response you used.)';
  return f.evidence
    .map((ev, i) => `#### Evidence ${i + 1} — ${ev.label}\n\n${codeBlock(ev.content)}`)
    .join('\n\n');
}

function curlCommand(f: Finding): string {
  const ev = f.evidence || [];
  const hit = ev.find((e) => /^curl\b/im.test(e.content.trim()) || /curl/i.test(e.label));
  if (hit) return hit.content.trim();
  return '';
}

function buildSteps(f: Finding, meta: SubmissionMeta): string {
  const lines: string[] = [];
  lines.push('Preconditions: the target is reachable from the internet; the request below was executed without privileged access unless noted otherwise.');
  const cmd = curlCommand(f);
  if (cmd) {
    lines.push('');
    lines.push('1. Send the recorded request:');
    lines.push('');
    lines.push(codeBlock(cmd));
  } else if (meta.endpoint) {
    lines.push('');
    lines.push(`1. Open or request: ${meta.endpoint}`);
  }
  if (meta.payload) {
    lines.push('');
    lines.push(`2. Use the payload: \`${meta.payload}\``);
    lines.push('');
    lines.push(`3. Observe the response showing: ${f.description.split(/(?<=\.)\s/)[0] || f.title}`);
  } else {
    lines.push('');
    lines.push(`2. Observe the response / behaviour showing: ${f.description.split(/(?<=\.)\s/)[0] || f.title}`);
  }
  lines.push('');
  lines.push('4. Compare with the evidence below (response headers/body captured during testing).');
  return lines.join('\n');
}

function verificationFooter(f: Finding): string {
  const bits: string[] = [`Confidence: ${f.confidence}`];
  if (f.verified) bits.push('verified by the BugMantri engine');
  if (f.ai) bits.push(`AI triage: ${f.ai.verdict}${f.ai.severitySuggestion ? ` (suggested ${f.ai.severitySuggestion})` : ''}`);
  if (f.reverify) bits.push(`re-verification: ${f.reverify.ok ? 'confirmed' : 'inconclusive'}`);
  return bits.join(' · ');
}

function clamp(text: string, max?: number): string {
  if (!max || text.length <= max) return text;
  return `${text.slice(0, max - 40)}\n…[truncated at ${max} characters]`;
}

export function buildSubmission(opts: BuildSubmissionOptions): SubmissionResult {
  const platform = platformById(opts.platform) || PLATFORMS[0];
  const f = opts.finding;
  const audit = opts.audit || null;
  const base = suggestSubmission(f, audit, opts.allFindings);
  const meta: SubmissionMeta = { ...base };

  const target = (opts.target || meta.target || '').replace(/^https?:\/\//, '').split('/')[0] || meta.target || '(select the in-scope asset)';
  meta.target = target;

  const selectedCwe = opts.cweId ? cweOption(opts.cweId) : meta.cwe;
  meta.cwe = selectedCwe;
  if (opts.cweId) {
    meta.vulnType = selectedCwe.name;
    meta.h1Weakness = h1Weakness(selectedCwe.id, meta.h1Weakness.name);
  }
  if (opts.h1WeaknessId) {
    const chosen = H1_WEAKNESSES.find((w) => w.id === opts.h1WeaknessId && (!opts.h1WeaknessName || w.name === opts.h1WeaknessName));
    if (chosen) meta.h1Weakness = chosen;
  }
  if (opts.vrtPath) {
    const chosenVrt = vrtByPath(opts.vrtPath);
    if (chosenVrt) {
      meta.vrt = chosenVrt;
      if (chosenVrt.priority) meta.bugcrowdPriority = chosenVrt.priority;
    }
  }
  if (opts.priority) meta.bugcrowdPriority = opts.priority;
  meta.bugcrowdPriorityLabel = vrtPriorityLabel(meta.bugcrowdPriority);

  const sev = severityWord(f.severity);
  const h1Severity = opts.severity || meta.h1Severity;
  const intiSeverity = opts.severity || meta.intigritiSeverity;
  const ywhSeverity = opts.severity || meta.ywhSeverity;
  const bugPriority = opts.severity
    ? parseInt(opts.severity.replace(/[^0-9]/g, ''), 10) || meta.bugcrowdPriority
    : meta.bugcrowdPriority;

  meta.title = f.title;
  const title = f.title;
  const endpoint = meta.endpoint || meta.baseUrl;
  const host = meta.host || target;
  const payload = meta.payload || '(see Proof of Concept below)';
  const impact = f.impact || 'Describe the demonstrated impact of this vulnerability.';
  const remediation = f.remediation || f.ai?.remediation || '';
  const desc = f.description || 'Describe the vulnerability.';
  const steps = buildSteps(f, meta);
  const evidence = evidenceMarkdown(f);
  const footer = verificationFooter(f);
  const fingerprint = meta.serverFingerprint || '(optional — add the observed server/technology fingerprint)';
  const cve = meta.cve || '';
  const ip = opts.ip || '[add the IP address used during testing]';
  const techEnv =
    opts.technicalEnv ||
    'Black-box HTTP testing with curl via the BugMantri engine (Linux server); no browser interaction required unless stated in the steps.';
  const vecNote = meta.vectorIsSuggestion ? ' (suggested base vector — verify against your PoC)' : '';
  const cvssLine = `${meta.cvssScore.toFixed(1)} — ${meta.cvssVector}${vecNote}`;

  const fields: SubmissionField[] = [];

  if (platform.id === 'bugcrowd') {
    const vrtText = meta.vrt
      ? `${meta.vrt.path} [${vrtPriorityLabel(meta.vrt.priority)}]`
      : '(select the closest VRT entry in the Technical Severity dropdown)';
    const description = clamp(
      [
        '### Overview',
        desc,
        '',
        '### Walkthrough and POC',
        steps,
        '',
        `Payload: ${payload}`,
        '',
        '### Vulnerability Evidence',
        evidence,
        '',
        `_${footer}_`,
        '',
        '### Demonstrated Impact',
        impact,
      ].join('\n'),
      25000
    );
    fields.push(
      { key: 'title', label: 'Summary Title', value: title, required: true, hint: 'Brief overview of the bug type, where it was found and the overall impact.' },
      { key: 'target', label: 'Target', value: target, required: true, hint: 'The affected in-scope asset from the program brief (or “Other”).' },
      { key: 'vrt', label: 'Technical Severity (VRT)', value: vrtText, required: true, hint: 'Searchable Bugcrowd Vulnerability Rating Taxonomy selection.' },
      { key: 'priority', label: 'Priority', value: `P${bugPriority} — ${vrtPriorityLabel(bugPriority).replace(/^P\d+\s*—\s*/, '')}`, hint: 'Baseline priority from the VRT selection; adjust for demonstrated impact.' },
      { key: 'location', label: 'URL / Location of vulnerability (optional)', value: endpoint },
      { key: 'description', label: 'Description', value: description, required: true, long: true, maxLength: 25000, hint: 'Pre-populated format: Overview · Walkthrough and POC · Vulnerability Evidence · Demonstrated Impact.' },
      {
        key: 'attachments',
        label: 'Attachments',
        value:
          'Attach the POC evidence: screenshots/terminal recording of the reproduction above (up to 20 files, under 400 MB each). ' +
          `Captured evidence: ${(f.evidence || []).map((e) => e.label).join(', ') || 'none stored'}.`,
        hint: 'You can embed images/videos by drag-and-drop or paste inside the description.',
      },
      {
        key: 'confirmation',
        label: 'Confirmation',
        value: "☑ I have followed the program brief and agree to Bugcrowd's terms & conditions.",
      }
    );
  } else if (platform.id === 'hackerone') {
    const summary = [
      desc,
      '',
      `Affected asset: ${endpoint}`,
      meta.payload ? `Payload: \`${meta.payload}\`` : '',
      '',
      `_${footer}_`,
    ]
      .filter(Boolean)
      .join('\n');
    const supporting = [
      evidence,
      '',
      meta.payload ? `Payload: \`${meta.payload}\`` : '',
      'Attachments: attach screenshots / screen recordings / raw HTTP captures directly to this report (do not link to external videos).',
    ]
      .filter(Boolean)
      .join('\n');
    fields.push(
      { key: 'title', label: 'Title', value: title, required: true, hint: 'Short, specific title — vulnerability type, location and parameter.' },
      { key: 'asset', label: 'Asset (Structured Scope)', value: target, required: true, hint: 'Select the in-scope asset from the program scope.' },
      { key: 'weakness', label: 'Weakness (CWE)', value: `${meta.h1Weakness.id}: ${meta.h1Weakness.name}`, required: true, hint: 'HackerOne weakness list (programs can hide/disable individual weaknesses).' },
      { key: 'severity', label: 'Severity', value: `${h1Severity} — CVSS ${meta.cvssScore.toFixed(1)} (${meta.cvssVector}${meta.vectorIsSuggestion ? ', suggested' : ''})`, required: true, hint: 'Critical / High / Medium / Low / None — use the CVSS calculator or manual selection.' },
      { key: 'description', label: 'Description — Summary', value: summary, required: true, long: true },
      { key: 'steps', label: 'Steps To Reproduce', value: steps, required: true, long: true },
      { key: 'impact', label: 'Impact', value: impact, required: true, long: true },
      { key: 'supporting', label: 'Supporting Material', value: supporting, long: true, hint: 'Evidence, request/response captures and attachments note.' },
      { key: 'additional', label: 'Additional Information', value: '(Complete any program-specific custom fields shown on the submission form.)' },
    );
  } else if (platform.id === 'intigriti') {
    fields.push(
      { key: 'title', label: 'Submission Title', value: title, required: true },
      { key: 'asset', label: 'Asset', value: target, required: true, hint: 'Select the relevant in-scope asset.' },
      { key: 'endpoint', label: 'Endpoint (optional, recommended)', value: endpoint },
      { key: 'type', label: 'Type of vulnerability', value: `${meta.cwe.name} (${meta.cwe.id})`, required: true, hint: 'Pick the closest option from the program’s type dropdown.' },
      { key: 'severity', label: 'Severity / CVSS', value: `${intiSeverity} — CVSS ${meta.cvssScore.toFixed(1)} (${meta.cvssVector}${meta.vectorIsSuggestion ? ', suggested' : ''})`, required: true, hint: 'Use the CVSS calculator (recommended) or the manual severity selector.' },
      { key: 'description', label: 'Description', value: desc, required: true, long: true },
      { key: 'steps', label: 'Steps to reproduce', value: steps, required: true, long: true },
      { key: 'poc', label: 'Proof of Concept', value: evidence, required: true, long: true, hint: 'Raw HTTP requests are preferred over screenshots; redact cookies/tokens.' },
      { key: 'impact', label: 'Impact', value: impact, required: true, long: true },
      { key: 'remediation', label: 'Recommended solution (optional)', value: remediation || '(optional)' },
      { key: 'ip', label: 'IP address used during testing (optional, recommended)', value: ip },
      {
        key: 'attachments',
        label: 'Attachments',
        value: 'Attach screenshots/evidence (PNG/JPG/GIF ≤ 10 MB; other files ≤ 1 GB). Zip larger image sets.',
      }
    );
  } else {
    const body = [
      '## Description',
      desc,
      '',
      '## Vulnerability discovery',
      `Identified during an automated black-box audit of ${target} with the BugMantri "${f.technique}" technique.`,
      '',
      `_${footer}_`,
      '',
      '## Proof of Concept (PoC)',
      evidence,
      '',
      '## Exploitation',
      steps,
      '',
      '## Impact',
      impact,
      '',
      '## Remediation',
      remediation || '(optional)',
    ].join('\n');
    const autoTitle = `${meta.cve ? meta.cve + ' ' : ''}${meta.vulnType} on ${target} through ${meta.endpointPath || '/'}${meta.partName ? ` via ${meta.vulnPart.toLowerCase()} ${meta.partName}` : ''} leads to ${f.impact ? f.impact.split(/[.!?]/)[0] : 'security impact'}`;
    fields.push(
      {
        key: 'title',
        label: 'Title',
        value: title,
        required: true,
        hint: `Auto-generation pattern: $CVE_ID $BUGTYPE_short on $SCOPE through $ENDPOINT via $VULNERABLE_PART $PARTNAME leads to $IMPACT — e.g. ${autoTitle.slice(0, 180)}`,
      },
      { key: 'bugType', label: 'Bug type (CWE)', value: `${meta.cwe.id} — ${meta.cwe.name}`, required: true, hint: 'CWE name + ID from the YesWeHack bug type selector.' },
      { key: 'scope', label: 'Scope', value: target, required: true, hint: 'Select the impacted asset from the program scope.' },
      { key: 'endpoint', label: 'Endpoint', value: meta.endpointPath || endpoint, required: true, hint: 'Precise the vulnerability scope together with the selected scope.' },
      { key: 'vulnPart', label: 'Vulnerable part', value: meta.vulnPart, required: true, hint: 'API parameter, HTTP method, Cookie, Header, etc.' },
      { key: 'partName', label: 'Part name', value: meta.partName || '(name of the parameter/header/cookie)', required: true },
      { key: 'payload', label: 'Payload', value: payload, required: true },
      { key: 'techEnv', label: 'Technical environment', value: techEnv, required: true, hint: 'OS, browser, tools and versions used.' },
      { key: 'fingerprint', label: 'Application fingerprint (optional)', value: fingerprint },
      { key: 'cve', label: 'CVE (optional)', value: cve || '(none)' },
      { key: 'impactMeta', label: 'Impact (optional dropdown)', value: impact.split(/(?<=\.)\s/)[0] || impact, hint: 'Link the bug to its main impact in the form dropdown.' },
      { key: 'ip', label: 'IP used', value: ip },
      { key: 'cvss', label: 'CVSS 3.1 (base score + vector)', value: `${cvssLine} · severity: ${ywhSeverity}`, required: true, hint: 'Base metrics only; leave Temporal/Environmental untouched.' },
      { key: 'description', label: 'Bug description', value: body, required: true, long: true, hint: 'Official structure: Description / Vulnerability discovery / PoC / Exploitation / Impact / Remediation (optional) / References (optional).' },
      {
        key: 'attachments',
        label: 'Attachments',
        value: 'Optional images/videos. Tick “chain” on the form if this bug depends on another report.',
      }
    );
  }

  const markdown = [
    `# ${platform.name} submission — ${title}`,
    '',
    `_Fields match the official ${platform.name} submission form · reference: ${platform.docsUrl}_`,
    '',
    '---',
    '',
    fields
      .map((fl) => {
        const head = `## ${fl.label}${fl.required ? ' (required)' : ''}`;
        const body = fl.long ? fl.value : fl.value;
        return `${head}\n\n${body}`;
      })
      .join('\n\n---\n\n'),
    '',
    '---',
    '',
    `_Generated by BugMantri · ${new Date().toISOString()} · finding ${f.id}_`,
  ].join('\n');

  return { platform, finding: f, meta, fields, markdown };
}
