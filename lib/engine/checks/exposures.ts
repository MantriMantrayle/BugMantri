import type { CheckContext, CheckModule } from '../context';
import type { Severity } from '../../types';

interface ExposureRule {
  path: string;
  severity: Severity;
  title: string;
  sig: RegExp;
  description: string;
  remediation: string;
  tags: string[];
}

const RULES: ExposureRule[] = [
  {
    path: '/.env',
    severity: 'high',
    title: 'Exposed .env file leaks environment variables',
    sig: /(^|\n)\s*(?:[A-Z][A-Z0-9_]{2,})\s*=\s*\S/,
    description: 'The application root serves its .env file publicly. Environment files typically contain database credentials, API keys, JWT secrets and cloud tokens.',
    remediation: 'Block dotfiles at the web server/reverse proxy and rotate every secret the file contained.',
    tags: ['exposure', 'secrets', 'env'],
  },
  {
    path: '/.aws/credentials',
    severity: 'critical',
    title: 'Exposed AWS credentials file',
    sig: /aws_access_key_id|\[default\]/i,
    description: 'An AWS credentials file is served publicly — cloud account access may be possible with the included keys.',
    remediation: 'Remove the file from the web root and rotate the exposed keys immediately.',
    tags: ['exposure', 'secrets', 'aws'],
  },
  {
    path: '/id_rsa',
    severity: 'high',
    title: 'Exposed SSH private key (id_rsa)',
    sig: /BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY/,
    description: 'A private SSH key is downloadable from the web root. Anyone with it can authenticate as the associated user wherever that key is trusted.',
    remediation: 'Remove the key from the web root, rotate the key pair and restrict file permissions.',
    tags: ['exposure', 'secrets', 'ssh'],
  },
  {
    path: '/.git/config',
    severity: 'medium',
    title: 'Exposed .git repository (source code disclosure)',
    sig: /\[core\]|\[remote/,
    description: 'The .git directory is publicly readable. Attackers can download the full source history, find secrets in old commits and audit the code for vulnerabilities.',
    remediation: 'Block /.git and dotfiles in the web server configuration.',
    tags: ['exposure', 'source-code', 'git'],
  },
  {
    path: '/.git/HEAD',
    severity: 'low',
    title: 'Exposed .git/HEAD (Git metadata reachable)',
    sig: /^ref:\s*refs\//m,
    description: 'Git metadata is reachable over HTTP — the repository may be reconstructable with a git-dumper tool.',
    remediation: 'Block /.git from public access.',
    tags: ['exposure', 'git'],
  },
  {
    path: '/config.json',
    severity: 'medium',
    title: 'Exposed config.json',
    sig: /"[\w-]+"\s*:\s*("[^"]*"|\d+|true|false|\{|\[])/,
    description: 'A configuration file is publicly served and may contain API endpoints, keys or feature flags.',
    remediation: 'Move configuration files outside the web root or restrict access.',
    tags: ['exposure', 'config'],
  },
  {
    path: '/wp-config.php.bak',
    severity: 'high',
    title: 'Exposed WordPress config backup (wp-config.php.bak)',
    sig: /DB_PASSWORD|DB_NAME|table_prefix/,
    description: 'A backup of wp-config.php is downloadable, exposing database credentials and WordPress salts.',
    remediation: 'Delete backup files from the web root and rotate DB credentials/salts.',
    tags: ['exposure', 'wordpress', 'secrets'],
  },
  {
    path: '/backup.zip',
    severity: 'medium',
    title: 'Public backup archive (backup.zip)',
    sig: /^PK\x03\x04/,
    description: 'A backup archive is downloadable from the web root and likely contains source code or database dumps.',
    remediation: 'Move backups out of the web root or protect them with authentication.',
    tags: ['exposure', 'backup'],
  },
  {
    path: '/db.sql',
    severity: 'high',
    title: 'Exposed database dump (db.sql)',
    sig: /CREATE TABLE|INSERT INTO|DROP TABLE/i,
    description: 'A SQL dump is publicly served and may contain user data and password hashes.',
    remediation: 'Remove the dump from the web root and protect database exports.',
    tags: ['exposure', 'database'],
  },
  {
    path: '/phpinfo.php',
    severity: 'medium',
    title: 'phpinfo() page exposed',
    sig: /PHP Version|phpinfo\(\)/i,
    description: 'phpinfo() reveals the PHP version, loaded modules, environment variables and absolute paths.',
    remediation: 'Remove phpinfo.php or restrict it by IP.',
    tags: ['exposure', 'php', 'info-disclosure'],
  },
  {
    path: '/server-status',
    severity: 'medium',
    title: 'Apache server-status exposed',
    sig: /Apache Server Status|Server Status/i,
    description: 'Apache mod_status output is public — it leaks internal URLs and client IPs and can help time attacks.',
    remediation: 'Restrict /server-status to localhost in Apache configuration.',
    tags: ['exposure', 'apache'],
  },
  {
    path: '/actuator/env',
    severity: 'high',
    title: 'Spring Boot Actuator /env exposed',
    sig: /propertySources|activeProfiles/,
    description: 'Spring Boot Actuator env endpoint is exposed, leaking configuration properties and often database/API credentials.',
    remediation: 'Restrict actuator endpoints (management.endpoints.web.exposure.include) and secure them with auth.',
    tags: ['exposure', 'spring', 'secrets'],
  },
  {
    path: '/actuator',
    severity: 'low',
    title: 'Spring Boot Actuator root exposed',
    sig: /"_links"\s*:\s*\{[\s\S]*"self"/,
    description: 'Spring Boot Actuator endpoints are reachable and advertise further management endpoints.',
    remediation: 'Expose only required actuator endpoints and protect them.',
    tags: ['exposure', 'spring'],
  },
  {
    path: '/swagger.json',
    severity: 'low',
    title: 'Swagger/OpenAPI specification exposed',
    sig: /"swagger"\s*:|"openapi"\s*:/,
    description: 'An API specification is public — it maps every endpoint, parameter and model for the attacker.',
    remediation: 'Serve API docs only in non-production environments or behind authentication.',
    tags: ['exposure', 'api', 'openapi'],
  },
  {
    path: '/openapi.json',
    severity: 'low',
    title: 'OpenAPI specification exposed',
    sig: /"openapi"\s*:\s*"/,
    description: 'An OpenAPI document is public — it maps every endpoint, parameter and model for the attacker.',
    remediation: 'Restrict access to API documentation in production.',
    tags: ['exposure', 'api', 'openapi'],
  },
  {
    path: '/.well-known/security.txt',
    severity: 'info',
    title: 'security.txt present',
    sig: /Contact:|Policy:|Preferred-Languages:/i,
    description: 'A security.txt file was found — informational, useful for vulnerability disclosure contacts.',
    remediation: 'No action needed.',
    tags: ['exposure', 'info'],
  },
  {
    path: '/crossdomain.xml',
    severity: 'low',
    title: 'crossdomain.xml present (Flash-era cross-origin policy)',
    sig: /cross-domain-policy/i,
    description: 'A permissive crossdomain.xml can allow cross-origin reads by legacy Flash clients.',
    remediation: 'Remove if unused or restrict allow-access-from domains.',
    tags: ['exposure', 'crossdomain'],
  },
  {
    path: '/Dockerfile',
    severity: 'low',
    title: 'Dockerfile exposed',
    sig: /^FROM\s+\S+/m,
    description: 'A Dockerfile is publicly served and leaks build steps, base images and sometimes secrets.',
    remediation: 'Do not deploy build files into the web root.',
    tags: ['exposure', 'info-disclosure'],
  },
  {
    path: '/package.json',
    severity: 'low',
    title: 'package.json exposed',
    sig: /"dependencies"\s*:\s*\{/,
    description: 'The Node package manifest is public — dependency names and versions help attackers match known CVEs.',
    remediation: 'Do not serve package.json from production web roots.',
    tags: ['exposure', 'nodejs'],
  },
  {
    path: '/.svn/entries',
    severity: 'low',
    title: 'Exposed .svn metadata',
    sig: /^\d+\s*$/m,
    description: 'Subversion metadata is publicly reachable and may allow source code recovery.',
    remediation: 'Block .svn directories in the web server config.',
    tags: ['exposure', 'svn'],
  },
];

const DIR_LIST_PATHS = ['/uploads/', '/files/', '/backup/', '/backups/'];

export const exposuresModule: CheckModule = {
  id: 'exposures',
  name: 'Sensitive Files & Exposures',
  description: 'Checks well-known sensitive files (.env, .git, backups, actuator, swagger, GraphQL introspection, directory listings).',
  run: async (ctx) => {
    const rules = RULES.filter((r) => `${ctx.origin}${r.path}` !== ctx.targetUrl);
    for (const rule of rules) {
      if (ctx.signal.aborted) break;
      const url = `${ctx.origin}${rule.path}`;
      const res = await ctx.capture(url, { headers: { Accept: '*/*' } });
      if (res.status !== 200 || !res.body) continue;
      if (!rule.sig.test(res.body)) continue;
      await ctx.addFinding({
        title: rule.title,
        severity: rule.severity,
        cvss: rule.severity === 'critical' ? 9.4 : rule.severity === 'high' ? 7.5 : rule.severity === 'medium' ? 5.3 : rule.severity === 'low' ? 2.6 : 0,
        category: 'exposures',
        technique: 'exposures',
        asset: url,
        url,
        description: rule.description,
        impact:
          rule.severity === 'critical' || rule.severity === 'high'
            ? 'Direct disclosure of secrets or sensitive data enabling account/service compromise.'
            : 'Information disclosure that aids further attacks.',
        remediation: rule.remediation,
        confidence: 'confirmed',
        verified: true,
        impactDemonstrated: true,
        evidence: [
          { label: 'Curl command (reproduce)', content: res.cmd },
          { label: 'Response snippet', content: res.body.slice(0, 700) },
        ],
        tags: rule.tags,
      });
      await ctx.addAsset({ url, type: 'endpoint', statusCode: res.status, attributes: { exposure: rule.path } });
    }

    // Directory listing checks
    for (const dir of DIR_LIST_PATHS) {
      if (ctx.signal.aborted) break;
      const url = `${ctx.origin}${dir}`;
      const res = await ctx.capture(url, { headers: { Accept: 'text/html' } });
      if (res.status === 200 && /<title>\s*Index of\s*\//i.test(res.body)) {
        await ctx.addFinding({
          title: `Directory listing enabled at ${dir}`,
          severity: 'low',
          cvss: 2.6,
          category: 'exposures',
          technique: 'exposures',
          asset: url,
          url,
          description: `The web server lists the contents of ${dir} instead of serving an index page. Files that were meant to be unlisted become enumerable.`,
          impact: 'Information disclosure — attackers can browse files in the directory.',
          remediation: 'Disable autoindex / directory listing, or add an index file.',
          confidence: 'confirmed',
          verified: true,
          impactDemonstrated: true,
          evidence: [
            { label: 'Curl command (reproduce)', content: res.cmd },
            { label: 'Response snippet', content: res.body.slice(0, 500) },
          ],
          tags: ['exposure', 'directory-listing'],
        });
        await ctx.addAsset({ url, type: 'endpoint', statusCode: 200 });
        break;
      }
    }

    // GraphQL introspection
    if (!ctx.signal.aborted) {
      const gqlUrl = `${ctx.origin}/graphql`;
      const res = await ctx.capture(gqlUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query: '{__schema{queryType{name} mutationType{name} types{name}}' }),
      });
      if (res.status === 200) {
        try {
          const parsed = JSON.parse(res.body);
          if (parsed?.data?.__schema) {
            const types = Array.isArray(parsed.data.__schema.types) ? parsed.data.__schema.types.length : 0;
            await ctx.addFinding({
              title: 'GraphQL introspection enabled',
              severity: 'low',
              cvss: 3.7,
              category: 'graphql',
              technique: 'exposures',
              asset: gqlUrl,
              url: gqlUrl,
              description: `The GraphQL endpoint answers introspection queries and exposes its full schema (${types} types, queries and mutations). Attackers get a complete map of the API.`,
              impact: 'Information disclosure — complete API schema exposed.',
              remediation: 'Disable introspection in production or require authentication for it.',
              confidence: 'confirmed',
              verified: true,
              impactDemonstrated: true,
              evidence: [
                { label: 'Curl command (reproduce)', content: res.cmd },
                { label: 'Schema response', content: res.body.slice(0, 800) },
              ],
              tags: ['graphql', 'introspection'],
            });
            await ctx.addAsset({ url: gqlUrl, type: 'endpoint', statusCode: 200, attributes: { graphql: true } });
          }
        } catch {
          /* not JSON */
        }
      }
    }
  },
};
