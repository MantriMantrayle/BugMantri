# Bug bounty platform submission templates (Bugcrowd, HackerOne, Intigriti, YesWeHack)

Researched from each platform's official documentation (August 2026). BugMantri uses these field
lists and option sets in the **Submit to bug bounty platform** panel on every audit / finding.

## Bugcrowd

**Source:** https://docs.bugcrowd.com/researchers/reporting-managing-submissions/reporting-a-bug/ ·
VRT JSON: https://github.com/bugcrowd/vulnerability-rating-taxonomy (release 2026-07-08, 544 selectable entries).

Required form fields:
- **Summary Title** — brief overview of bug type, location and overall impact.
- **Target** — the affected in-scope asset from the program brief (or “Other”).
- **Technical Severity (VRT)** — searchable Vulnerability Rating Taxonomy classification. VRT baseline
  priority: **P1 Critical, P2 High, P3 Medium, P4 Low, P5 Informational**; entries with `null` priority
  are “Varies” (context-dependent). The VRT suggested priority is not guaranteed once impact is considered.
- **URL / Location of vulnerability** — optional.
- **Description** (max 25,000 characters) — pre-populated sections:
  **Overview · Walkthrough and POC · Vulnerability Evidence · Demonstrated Impact**.
- **Attachments** — up to 20 files, each under 400 MB; POC video or screenshots strongly recommended.
- **Confirmation** — “I have followed the program brief and agree to Bugcrowd's terms & conditions”.

Submission is queued for 3 minutes and can be recalled to draft only inside that window.

## HackerOne

**Source:** https://docs.hackerone.com/en/articles/8473994-submitting-reports ·
Weaknesses: https://docs.hackerone.com/en/articles/8475333-weaknesses ·
Severity: https://docs.hackerone.com/en/articles/8475343-severity

Form fields / steps:
- **Asset / Structured Scope** — select the asset type and in-scope asset.
- **Report template** — program-provided template if any.
- **Title** — concise, specific.
- **Weakness** — HackerOne's CWE subset plus CAPEC entries (141 options in BugMantri's snapshot);
  programs can enable, disable or hide individual weaknesses.
- **Severity** — **None, Low, Medium, High, Critical** (CVSS 3.0/3.1/4.0 calculator supported).
  Starting 21 Sep 2026 programs may require a severity selection.
- **Description / proof of concept**, covering: what the vulnerability is, **Steps To Reproduce**,
  **Impact**, **Supporting Material**.
- **Additional information** — program-specific custom fields.
- Attach screenshots and videos directly to the report — do not link to external videos.

## Intigriti

**Source:** https://kb.intigriti.com/en/articles/5379086-how-to-write-and-submit-a-good-report ·
Triage standards: https://kb.intigriti.com/en/articles/10335710-intigriti-triage-standards

Required/submission fields:
- **Submission Title**
- **Asset** — select the relevant in-scope asset.
- **Endpoint** — optional but recommended.
- **Type of vulnerability** — chosen from the options provided on the form.
- **Severity** — CVSS calculator recommended, manual selector available:
  **Exceptional, Critical, High, Medium, Low, Informational**.
- **Description**, **Steps to reproduce**, **Proof of Concept** (raw HTTP requests pasted as text are
  preferred over screenshots; redact cookies/tokens), **Impact**.
- **Recommended solution** (optional), **IP address used during testing** (optional but recommended).
- **Attachments** — PNG/JPG/GIF up to 10 MB; other files up to 1 GB; zip large image sets.
- An automated **scope validation assistant** checks the draft against out-of-scope rules.

## YesWeHack

**Source:** https://helpcenter.yeswehack.io/en/articles/586823-submit-a-vulnerability-report ·
Metadata: https://helpcenter.yeswehack.io/en/articles/376648-reports-metadata-and-title-generation ·
Template: https://helpcenter.yeswehack.io/en/articles/483263-report-template ·
Writing guide: https://github.com/yeswehack/claude-kit (skills/write)

Metadata fields:
- **Bug type** — CWE name + ID.
- **Scope** — impacted asset from the program scope.
- **Endpoint** — precise endpoint for the vulnerability.
- **Vulnerable part** — API parameter, HTTP method, Cookie, Header, etc. — plus **Part name**.
- **Payload** — crafted data/code used to trigger the bug.
- **Technical environment** — OS, browser, tools and versions.
- **Application fingerprint** (optional), **CVE** (optional), **Impact** (optional dropdown), **IP used**.
- **CVSS** — CVSS 3.1 Base metrics only; leave Temporal/Environmental untouched.
- **Title** auto-generation format:
  `$CVE_ID $BUGTYPE_short on $SCOPE through $ENDPOINT via $VULNERABLE_PART $PARTNAME leads to $IMPACT`
  (at least bug type and scope required).
- **Bug description** sections (official): **Description · Vulnerability discovery · Proof of Concept
  (PoC) · Exploitation · Impact · Remediation (optional) · References (optional)**.
- Attachments optional; chain checkbox; KYC verification required; submission may cost credits.

## BugMantri implementation

- `lib/vrtData.ts` — full Bugcrowd VRT option list (544 subcategory/variant entries, generated from the
  official taxonomy JSON) with priorities and the “Varies” rule.
- `lib/h1Weaknesses.ts` — 141 HackerOne weakness options parsed from the official weakness list.
- `lib/reportPlatforms.ts` — platform field specs, CWE/severity mappings, automatic suggestions
  (CWE, HackerOne weakness, Bugcrowd VRT + priority, CVSS vector from the finding) and the field /
  markdown generators.
- `components/PlatformReport.tsx` — platform picker (“Which platform are you submitting to?”),
  target picker from the audit scope, searchable VRT / weakness / CWE selectors, severity selector,
  per-field copy buttons and full report copy.
- `POST /api/audits/[id]/submission` — API access to the same generator.
