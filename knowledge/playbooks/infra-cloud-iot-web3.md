# Infrastructure, Cloud, Network & IoT Playbook

## Network / DNS
- DNS records (A, AAAA, MX, TXT, CNAME) and zone transfer (AXFR) attempts.
- TLS: certificate expiry, weak protocols (TLS 1.0/1.1), self-signed certs, missing HSTS.
- Email: SPF/DKIM/DMARC posture (spoofable mail → phishing).
- Exposed services: common ports (22, 80, 443, 445, 3306, 5432, 6379, 8080, 8443, 9200, 27017); Redis/Mongo/Elasticsearch without auth.
- Subdomain takeover: dangling CNAMEs to unclaimed cloud resources (S3, Heroku, GitHub Pages, Vercel).

## Cloud configuration
- AWS: public S3 buckets (`aws s3 ls s3://bucket --no-sign-request`), over-permissive IAM, exposed Lambda URLs, IMDSv1 reachable via SSRF (`169.254.169.254/latest/meta-data/iam/security-credentials/`).
- GCP: public GCS buckets, metadata server `metadata.google.internal/computeMetadata/v1/` (header Metadata-Flavor: Google).
- Azure: public blob containers, IMDS `169.254.169.254/metadata/instance?api-version=2021-02-01` (header Metadata: true).
- Infrastructure as code: `checkov`/`trivy` for Terraform/Kubernetes/Dockerfile misconfigurations.
- Containers: exposed Docker API (2375), Kubernetes API anonymous access (6443, 10250 kubelet exec), etcd (2379) without auth.

## IoT / Hardware / Embedded
- Default credentials on admin panels (admin/admin, root/root); firmware updates over unencrypted HTTP.
- Exposed debug interfaces: UART/JTAG (physical), telnet (23), TR-069 (7547), MQTT brokers (1883/8883) without auth.
- Firmware analysis: `binwalk -e firmware.bin`, `firmwalker`, grep for credentials and certificates; check for hardcoded keys.
- Mobile/companion app APIs often weak (no auth on device endpoints).

## Web3 / Smart contracts
- Tools: Slither, Aderyn, Foundry (forge test), Mythril.
- Classes: reentrancy, access control, oracle manipulation, accounting desync, unchecked external calls, signature replay, proxy initialisation.

## AI/LLM features
- Prompt injection (direct and indirect via retrieved content), tool-use exfiltration, system-prompt leakage, cross-tenant RAG leakage.
