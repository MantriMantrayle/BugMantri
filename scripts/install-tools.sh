#!/usr/bin/env bash
# BugMantri toolchain installer — installs the security toolkit used by the server-side engine
# and exposes every binary on PATH (Docker image: /usr/local/bin) or in ./bin for local runs.
# Safe to re-run: already-installed tools are skipped. Individual failures never abort the rest.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -z "${BIN_DIR:-}" ]; then
  if [ "$(id -u)" = "0" ] && [ -w /usr/local/bin ]; then BIN_DIR="/usr/local/bin"; else BIN_DIR="$ROOT/bin"; fi
fi
mkdir -p "$BIN_DIR"
export PATH="$PATH:$BIN_DIR:/usr/local/bin"

RAW_OS="$(uname -s)"
case "$RAW_OS" in
  Linux)  OS="linux" ;;
  Darwin) OS="darwin" ;;
  *) echo "unsupported OS: $RAW_OS"; exit 0 ;;
esac
ARCH_RAW="$(uname -m)"
case "$ARCH_RAW" in
  x86_64|amd64) ARCH="amd64"; XARCH="x86_64"; DARCH="x64" ;;
  aarch64|arm64) ARCH="arm64"; XARCH="aarch64"; DARCH="arm64" ;;
  *) echo "unsupported arch: $ARCH_RAW"; exit 0 ;;
esac
IS_ROOT=0; [ "$(id -u)" = "0" ] && IS_ROOT=1

have() { command -v "$1" >/dev/null 2>&1 || [ -x "$BIN_DIR/$1" ]; }
say() { echo "[tools] $*"; }

# ---------- system packages (Linux root) ----------
if [ "$IS_ROOT" = "1" ] && command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  say "installing system packages via apt…"
  apt-get update -qq || true
  # Required runtime packages first (never let one optional package abort the whole apt transaction).
  echo "wireshark-common wireshark-common/install-setuid boolean false" | debconf-set-selections >/dev/null 2>&1 || true
  apt-get install -y -qq --no-install-recommends \
    ca-certificates git nmap python3 python3-pip python3-venv xz-utils unzip default-jre-headless iputils-ping \
    >/dev/null 2>&1 || say "apt: base packages partially unavailable (continuing)"
  # Commonly usable security packages. Each installs on its own so one unavailable package never blocks the rest.
  for pkg in sqlmap ffuf apktool \
    masscan whatweb nikto tcpdump tshark arping hping3 dnsutils whois ldap-utils \
    smbclient netcat-openbsd ncat socat proxychains4 ngrep tcpflow iftop iperf3 mtr-tiny traceroute p0f wget openvpn wireguard-tools nload \
    dsniff ettercap-text-only gobuster dirb sslscan hydra john hashcat medusa ncrack crunch ophcrack-cli \
    aircrack-ng bettercap reaver macchanger iw hcxdumptool hcxtools bluez \
    yara binwalk foremost sleuthkit testdisk steghide libimage-exiftool-perl gdb strace ltrace binutils file \
    lynis chkrootkit rkhunter clamav jq sqlite3 adb aapt apksigner zipalign httpie awscli dnsrecon dnsenum fierce \
    perl libxml-writer-perl libjson-perl libnet-ldap-perl azure-cli; do
    apt-get install -y -qq --no-install-recommends "$pkg" >/dev/null 2>&1 || true
  done
  rm -rf /var/lib/apt/lists/* 2>/dev/null || true
fi

# ---------- helper: resolve latest tag without the GitHub API ----------
latest_tag() {
  local repo="$1"
  local url tag
  url="$(curl -fsSL -m 20 -o /dev/null -w '%{url_effective}' "https://github.com/${repo}/releases/latest" 2>/dev/null || true)"
  tag="${url##*/}"
  if [ -z "$tag" ] || [ "$tag" = "latest" ]; then return 1; fi
  printf '%s' "$tag"
}

# fetch_asset name tag asset_name — download a GitHub release asset of $GH_REPO and extract binaries into BIN_DIR.
GH_REPO=""
fetch_asset() {
  local name="$1" tag="$2" asset="$3"
  local url="https://github.com/${GH_REPO}/releases/download/${tag}/${asset}"
  local tmp="/tmp/bm-${name}-asset"
  rm -rf "$tmp"; mkdir -p "$tmp"
  if ! curl -fsSL --retry 4 --retry-delay 3 --retry-all-errors -m 300 "$url" -o "$tmp/$asset" 2>/dev/null; then
    rm -rf "$tmp"; return 1
  fi
  mkdir -p "$tmp/x"
  case "$asset" in
    *.zip) unzip -oq "$tmp/$asset" -d "$tmp/x" >/dev/null 2>&1 || true ;;
    *.tar.gz|*.tgz) tar -xzf "$tmp/$asset" -C "$tmp/x" >/dev/null 2>&1 || true ;;
    *.tar.xz) tar -xJf "$tmp/$asset" -C "$tmp/x" >/dev/null 2>&1 || true ;;
    *.jar) cp "$tmp/$asset" "$tmp/x/${name}.jar" ;;
    *) cp "$tmp/$asset" "$tmp/x/$name" ;;
  esac
  local copied=0
  while IFS= read -r -d '' f; do
    local base; base="$(basename "$f")"
    case "$base" in
      "$name"|forge|cast|anvil|chisel) cp -f "$f" "$BIN_DIR/$base" 2>/dev/null && chmod +x "$BIN_DIR/$base" 2>/dev/null && copied=1 ;;
    esac
  done < <(find "$tmp/x" -type f -print0 2>/dev/null)
  # Fallback: an archive holding a single file under a different name is the tool itself.
  if [ "$copied" != "1" ]; then
    local count; count="$(find "$tmp/x" -type f 2>/dev/null | wc -l | tr -d ' ')"
    if [ "$count" = "1" ]; then
      local single; single="$(find "$tmp/x" -type f 2>/dev/null | head -1)"
      if [ -n "$single" ]; then cp -f "$single" "$BIN_DIR/$name" 2>/dev/null && chmod +x "$BIN_DIR/$name" 2>/dev/null && copied=1; fi
    fi
  fi
  rm -rf "$tmp"
  [ "$copied" = "1" ]
}

install_gh() { # repo name asset-pattern (placeholders: {tag} {ver} {os} {arch} {xarch} {darch})
  local repo="$1" name="$2" pattern="$3"
  if have "$name"; then say "$name already installed"; return 0; fi
  GH_REPO="$repo"
  local tag ver asset
  tag="$(latest_tag "$repo")" || { say "$name: release tag not resolved"; return 0; }
  ver="${tag#v}"
  asset="${pattern//\{tag\}/$tag}"; asset="${asset//\{ver\}/$ver}"; asset="${asset//\{os\}/$OS}"; asset="${asset//\{arch\}/$ARCH}"
  asset="${asset//\{xarch\}/$XARCH}"; asset="${asset//\{darch\}/$DARCH}"
  if fetch_asset "$name" "$tag" "$asset"; then
    say "installed $name ($tag)"
  else
    say "skip $name: asset $asset not downloadable"
  fi
}

# ---------- ProjectDiscovery + web scanners (GitHub releases) ----------
install_gh projectdiscovery/nuclei nuclei "nuclei_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/subfinder subfinder "subfinder_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/httpx httpx "httpx_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/katana katana "katana_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/dnsx dnsx "dnsx_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/naabu naabu "naabu_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/tlsx tlsx "tlsx_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/asnmap asnmap "asnmap_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/alterx alterx "alterx_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/uncover uncover "uncover_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/urlfinder urlfinder "urlfinder_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/cdncheck cdncheck "cdncheck_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/cloudlist cloudlist "cloudlist_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/interactsh interactsh-client "interactsh-client_{ver}_{os}_{arch}.zip"
install_gh projectdiscovery/proxify proxify "proxify_{ver}_{os}_{arch}.zip"
install_gh ffuf/ffuf ffuf "ffuf_{ver}_{os}_{arch}.tar.gz"
install_gh tomnomnom/httprobe httprobe "httprobe-{os}-{arch}-{ver}.tgz"
install_gh tomnomnom/waybackurls waybackurls "waybackurls-{os}-{arch}-{ver}.tgz"
install_gh helm/helm helm "helm-{tag}-{os}-{arch}.tar.gz"
if ! have helm; then
  # Fallback to the official Helm CDN if the GitHub asset was unavailable.
  HELM_VER="$(latest_tag helm/helm || echo v3.17.0)"; HELM_VER="${HELM_VER#v}"
  if curl -fsSL -m 240 "https://get.helm.sh/helm-v${HELM_VER}-${OS}-${ARCH}.tar.gz" -o /tmp/helm.tgz 2>/dev/null; then
    rm -rf /tmp/helm-x && mkdir -p /tmp/helm-x && tar -xzf /tmp/helm.tgz -C /tmp/helm-x >/dev/null 2>&1 || true
    HELM_BIN="$(find /tmp/helm-x -type f -name helm 2>/dev/null | head -1)"
    if [ -n "${HELM_BIN:-}" ]; then cp -f "$HELM_BIN" "$BIN_DIR/helm" && chmod +x "$BIN_DIR/helm" && say "installed helm ($HELM_VER, CDN)"; fi
    rm -rf /tmp/helm.tgz /tmp/helm-x
  fi
fi
if [ "$OS" = "linux" ] || [ "$OS" = "darwin" ]; then
  if [ "$OS" = "linux" ]; then FEROX_OS="linux"; else FEROX_OS="macos"; fi
  if [ "$ARCH" = "amd64" ]; then FEROX_ARCH="x86_64"; else FEROX_ARCH="aarch64"; fi
  install_gh epi052/feroxbuster feroxbuster "${FEROX_ARCH}-${FEROX_OS}-feroxbuster.tar.gz"
  # Some architectures publish the archive only as .zip.
  have feroxbuster || install_gh epi052/feroxbuster feroxbuster "${FEROX_ARCH}-${FEROX_OS}-feroxbuster.zip"
fi
install_gh lc/gau gau "gau_{ver}_{os}_{arch}.tar.gz"
install_gh trufflesecurity/trufflehog trufflehog "trufflehog_{ver}_{os}_{arch}.tar.gz"
install_gh anchore/grype grype "grype_{ver}_{os}_{arch}.tar.gz"
install_gh anchore/syft syft "syft_{ver}_{os}_{arch}.tar.gz"
install_gh aquasecurity/kube-bench kube-bench "kube-bench_{ver}_{os}_{arch}.tar.gz"
install_gh google/osv-scanner osv-scanner "osv-scanner_{os}_{arch}"
if [ "$OS" = "linux" ]; then
  install_gh hahwul/dalfox dalfox "dalfox-{tag}-linux-{xarch}.tar.gz"
else
  install_gh hahwul/dalfox dalfox "dalfox-{tag}-macos-{xarch}.tar.gz"
fi
# amass release assets carry no version in the file name
if have amass; then say "amass already installed"; else
  tag="$(latest_tag owasp-amass/amass || true)"
  if [ -n "${tag:-}" ]; then
    GH_REPO="owasp-amass/amass"
    if fetch_asset amass "$tag" "amass_${OS}_${ARCH}.tar.gz"; then say "installed amass ($tag)"; else say "skip amass: asset not downloadable"; fi
  fi
fi
install_gh gitleaks/gitleaks gitleaks "gitleaks_{ver}_{os}_{darch}.tar.gz"
if [ "$OS" = "linux" ]; then
  if [ "$ARCH" = "amd64" ]; then
    install_gh aquasecurity/trivy trivy "trivy_{ver}_Linux-64bit.tar.gz"
  else
    install_gh aquasecurity/trivy trivy "trivy_{ver}_Linux-ARM64.tar.gz"
  fi
else
  if [ "$ARCH" = "amd64" ]; then
    install_gh aquasecurity/trivy trivy "trivy_{ver}_macOS-64bit.tar.gz"
  else
    install_gh aquasecurity/trivy trivy "trivy_{ver}_macOS-ARM64.tar.gz"
  fi
fi
install_gh foundry-rs/foundry forge "foundry_{tag}_${OS}_${ARCH}.tar.gz"

# ---------- jadx (GitHub release zip + wrapper) ----------
if ! have jadx && command -v java >/dev/null 2>&1; then
  tag="$(latest_tag skylot/jadx || true)"
  if [ -n "${tag:-}" ]; then
    ver="${tag#v}"
    if curl -fsSL --retry 3 --retry-delay 3 -m 240 "https://github.com/skylot/jadx/releases/download/${tag}/jadx-${ver}.zip" -o /tmp/jadx.zip 2>/dev/null; then
      JADX_HOME="$BIN_DIR/jadx-dist"
      rm -rf "$JADX_HOME"; mkdir -p "$JADX_HOME"
      unzip -oq /tmp/jadx.zip -d "$JADX_HOME" >/dev/null 2>&1 || true
      chmod +x "$JADX_HOME/bin/jadx" "$JADX_HOME/bin/jadx-gui" 2>/dev/null || true
      rm -f /tmp/jadx.zip
      if [ -f "$JADX_HOME/bin/jadx" ]; then
        printf '#!/bin/sh\nexec "%s/bin/jadx" "$@"\n' "$JADX_HOME" > "$BIN_DIR/jadx"
        chmod +x "$BIN_DIR/jadx"
        say "installed jadx ($tag)"
      else
        say "skip jadx: archive layout unexpected"
      fi
    else
      say "skip jadx: download failed"
    fi
  fi
fi

# ---------- apktool (jar + wrapper) ----------
if have apktool; then say "apktool already installed"; else
  tag="$(latest_tag iBotPeaches/Apktool || true)"
  if [ -n "${tag:-}" ] && command -v java >/dev/null 2>&1; then
    ver="${tag#v}"
    GH_REPO="iBotPeaches/Apktool"
    if fetch_asset apktool "$tag" "apktool_${ver}.jar" && [ -f "$BIN_DIR/apktool.jar" ]; then
      cat > "$BIN_DIR/apktool" <<EOF
#!/bin/sh
exec java -jar "$BIN_DIR/apktool.jar" "\$@"
EOF
      chmod +x "$BIN_DIR/apktool"
      say "installed apktool ($tag)"
    else
      say "skip apktool: jar not downloadable"
    fi
  fi
fi

# ---------- docker CLI (static binary, Linux) ----------
if ! have docker && [ "$OS" = "linux" ]; then
  for v in 27.5.1 27.3.1 26.1.4; do
    DW="https://download.docker.com/linux/static/stable/${XARCH}/docker-${v}.tgz"
    if curl -fsSL -m 120 "$DW" -o /tmp/docker.tgz 2>/dev/null; then
      mkdir -p /tmp/docker-x && tar -xzf /tmp/docker.tgz -C /tmp/docker-x >/dev/null 2>&1 || true
      if [ -f /tmp/docker-x/docker/docker ]; then cp -f /tmp/docker-x/docker/docker "$BIN_DIR/docker" && chmod +x "$BIN_DIR/docker" && say "installed docker CLI ($v)"; fi
      rm -rf /tmp/docker.tgz /tmp/docker-x
      break
    fi
  done
  have docker || say "skip docker: static CLI download failed"
fi

# ---------- kubectl (official Kubernetes release binary) ----------
if ! have kubectl; then
  KVER="$(curl -fsSL -m 20 https://dl.k8s.io/release/stable.txt 2>/dev/null || echo v1.33.0)"
  if curl -fsSL -m 240 "https://dl.k8s.io/release/${KVER}/bin/${OS}/${ARCH}/kubectl" -o "$BIN_DIR/kubectl" 2>/dev/null; then
    chmod +x "$BIN_DIR/kubectl"
    say "installed kubectl ($KVER)"
  else
    say "skip kubectl: download failed"
  fi
fi

# ---------- gcloud (Google Cloud SDK, Linux x86_64) ----------
if ! have gcloud && [ "$OS" = "linux" ] && [ "$ARCH" = "amd64" ]; then
  if curl -fsSL --retry 3 -m 600 "https://dl.google.com/dl/cloudsdk/channels/rapid/downloads/google-cloud-cli-linux-x86_64.tar.gz" -o /tmp/gcloud.tgz 2>/dev/null; then
    rm -rf /opt/google-cloud-sdk
    if tar -xzf /tmp/gcloud.tgz -C /opt >/dev/null 2>&1 && [ -x /opt/google-cloud-sdk/bin/gcloud ]; then
      ln -sf /opt/google-cloud-sdk/bin/gcloud "$BIN_DIR/gcloud"
      say "installed gcloud (Google Cloud SDK)"
    else
      say "skip gcloud: extraction failed"
    fi
    rm -f /tmp/gcloud.tgz
  else
    say "skip gcloud: download failed"
  fi
fi

# ---------- assetfinder (built from source with a temporary Go toolchain) ----------
if ! have assetfinder && [ "$OS" = "linux" ]; then
  GOVER="$(curl -fsSL -m 20 'https://go.dev/VERSION?m=text' 2>/dev/null | head -1)"
  if [ -n "${GOVER:-}" ] && curl -fsSL -m 300 "https://go.dev/dl/${GOVER}.linux-${ARCH}.tar.gz" -o /tmp/go.tgz 2>/dev/null; then
    rm -rf /tmp/go && tar -xzf /tmp/go.tgz -C /tmp >/dev/null 2>&1 || true
    if [ -x /tmp/go/bin/go ]; then
      if GOBIN="$BIN_DIR" PATH="/tmp/go/bin:$PATH" GO111MODULE=on go install github.com/tomnomnom/assetfinder@latest >/dev/null 2>&1 && have assetfinder; then
        say "installed assetfinder (go install)"
      else
        say "skip assetfinder: go install failed"
      fi
    else
      say "skip assetfinder: Go toolchain download failed"
    fi
    rm -rf /tmp/go /tmp/go.tgz
  else
    say "skip assetfinder: Go toolchain unavailable"
  fi
fi

# ---------- enum4linux (Perl script from source) ----------
if ! have enum4linux && command -v perl >/dev/null 2>&1; then
  ENUM_DIR="/opt/enum4linux"
  if [ "$IS_ROOT" != "1" ]; then ENUM_DIR="$BIN_DIR/enum4linux-src"; fi
  if git clone --depth 1 -q https://github.com/CiscoCXSecurity/enum4linux.git "$ENUM_DIR" >/dev/null 2>&1 && [ -f "$ENUM_DIR/enum4linux.pl" ]; then
    printf '#!/bin/sh\nexec perl "%s/enum4linux.pl" "$@"\n' "$ENUM_DIR" > "$BIN_DIR/enum4linux"
    chmod +x "$BIN_DIR/enum4linux"
    say "installed enum4linux (git)"
  else
    say "skip enum4linux: clone failed"
  fi
fi

# ---------- photon (OSINT crawler from source) ----------
if [ "$IS_ROOT" = "1" ] && ! have photon; then
  if git clone --depth 1 -q https://github.com/s0md3v/Photon.git /opt/photon >/dev/null 2>&1 && [ -f /opt/photon/photon.py ]; then
    python3 -m pip install --no-cache-dir --break-system-packages -q requests urllib3 tld >/dev/null 2>&1 \
      || python3 -m pip install --no-cache-dir -q requests urllib3 tld >/dev/null 2>&1 || true
    printf '#!/bin/sh\nexec python3 /opt/photon/photon.py "$@"\n' > "$BIN_DIR/photon"
    chmod +x "$BIN_DIR/photon"
    say "installed photon (git)"
  else
    say "skip photon: clone failed"
  fi
fi

# ---------- aderyn (upstream retired its release binaries; try known asset, else skip) ----------
if [ "$OS" = "linux" ] && ! have aderyn; then
  for u in \
    "https://github.com/Cyfrin/aderyn/releases/download/aderyn-v0.4.0/aderyn-x86_64-unknown-linux-gnu.tar.xz" \
    "https://github.com/Cyfrin/aderyn/releases/download/aderyn-v0.6.8/aderyn-x86_64-unknown-linux-gnu.tar.xz"; do
    if curl -fsSL -m 60 "$u" -o /tmp/aderyn.tar.xz 2>/dev/null && tar -xJf /tmp/aderyn.tar.xz -C /tmp >/dev/null 2>&1; then
      f="$(find /tmp -maxdepth 3 -type f -name aderyn 2>/dev/null | head -1)"
      if [ -n "$f" ]; then cp -f "$f" "$BIN_DIR/aderyn" && chmod +x "$BIN_DIR/aderyn" && say "installed aderyn"; rm -f "$f"; break; fi
    fi
  done
  have aderyn || say "skip aderyn: upstream binaries retired (install manually from Cyfrin if needed)"
fi

# ---------- python security tooling (pip) ----------
pip_install() {
  local pkg="$1" bin="$2"
  if have "$bin"; then say "$bin already installed"; return 0; fi
  if python3 -m pip --version >/dev/null 2>&1; then
    say "pip installing $pkg…"
    python3 -m pip install --no-cache-dir --break-system-packages -q "$pkg" >"/tmp/pip-${bin}.log" 2>&1 \
      || python3 -m pip install --no-cache-dir -q "$pkg" >>"/tmp/pip-${bin}.log" 2>&1 \
      || say "pip: $pkg install failed (see /tmp/pip-${bin}.log)"
    hash -r 2>/dev/null || true
    if have "$bin"; then say "installed $bin"; else say "pip: $pkg installed but '$bin' binary not found on PATH"; fi
  else
    say "skip $pkg: pip not available"
  fi
}
if [ "$IS_ROOT" = "1" ]; then
  pip_install semgrep semgrep
  pip_install frida-tools frida
  pip_install slither-analyzer slither
  pip_install prowler prowler
  pip_install mobsf mobsf
  pip_install wafw00f wafw00f
  pip_install sherlock-project sherlock
  pip_install holehe holehe
  pip_install dirsearch dirsearch
  pip_install wfuzz wfuzz
  pip_install arjun arjun
  pip_install sslyze sslyze
  pip_install wapiti3 wapiti
  pip_install graphw00f graphw00f
  pip_install scapy scapy
  pip_install impacket secretsdump.py
  pip_install smbmap smbmap
  pip_install pypykatz pypykatz
  pip_install certipy-ad certipy
  pip_install ldapdomaindump ldapdomaindump
  pip_install bloodhound bloodhound-python
  pip_install objection objection
  pip_install apkid apkid
  pip_install quark-engine quark
  pip_install pwntools pwn
  pip_install ropper ropper
  pip_install ROPgadget ROPgadget
  pip_install volatility3 vol
  pip_install bandit bandit
  pip_install njsscan njsscan
  pip_install checkov checkov
  pip_install cfn-lint cfn-lint
  pip_install scoutsuite scout
  pip_install crytic-compile crytic-compile
  pip_install censys censys
fi

# ---------- nikto (Perl web scanner; not packaged in Debian 12) ----------
if ! have nikto && command -v perl >/dev/null 2>&1; then
  NIKTO_DIR="/opt/nikto"
  if [ "$IS_ROOT" != "1" ]; then NIKTO_DIR="$BIN_DIR/nikto-src"; fi
  if git clone --depth 1 -q https://github.com/sullo/nikto.git "$NIKTO_DIR" >/dev/null 2>&1 && [ -f "$NIKTO_DIR/program/nikto.pl" ]; then
    printf '#!/bin/sh\nexec perl "%s/program/nikto.pl" "$@"\n' "$NIKTO_DIR" > "$BIN_DIR/nikto"
    chmod +x "$BIN_DIR/nikto"
    say "installed nikto (git)"
  else
    say "skip nikto: clone failed"
  fi
fi

# ---------- testssl.sh (TLS scanner, single shell script) ----------
if ! have testssl.sh; then
  if curl -fsSL -m 60 "https://raw.githubusercontent.com/drwetter/testssl.sh/master/testssl.sh" -o "$BIN_DIR/testssl.sh" 2>/dev/null; then
    chmod +x "$BIN_DIR/testssl.sh"
    say "installed testssl.sh"
  else
    say "skip testssl.sh: download failed"
  fi
fi

# ---------- jwt_tool (JWT attack toolkit from source) ----------
if [ "$IS_ROOT" = "1" ] && ! have jwt_tool; then
  if git clone --depth 1 -q https://github.com/ticarpi/jwt_tool.git /opt/jwt_tool >/dev/null 2>&1; then
    python3 -m pip install --no-cache-dir --break-system-packages -q pycryptodomex termcolor requests >/dev/null 2>&1 \
      || python3 -m pip install --no-cache-dir -q pycryptodomex termcolor requests >/dev/null 2>&1 || true
    printf '#!/bin/sh\nexec python3 /opt/jwt_tool/jwt_tool.py "$@"\n' > "$BIN_DIR/jwt_tool"
    chmod +x "$BIN_DIR/jwt_tool"
    say "installed jwt_tool"
  else
    say "skip jwt_tool: clone failed"
  fi
fi

# ---------- burpsuite (desktop GUI: launcher downloads the Community jar on first use) ----------
if [ "$OS" = "linux" ] && ! have burpsuite && command -v java >/dev/null 2>&1; then
  cat > "$BIN_DIR/burpsuite" <<'EOF'
#!/bin/sh
# Burp Suite Community Edition launcher. The Community jar (~685 MB) is downloaded on first use.
JAR="${BURP_JAR:-/tmp/burpsuite_community.jar}"
if [ ! -f "$JAR" ]; then
  echo "[burpsuite] downloading Burp Suite Community jar (first run)…" >&2
  curl -fsSL -m 900 "https://portswigger.net/burp/releases/download?product=community&type=Jar" -o "$JAR" || { echo "download failed" >&2; exit 1; }
fi
exec java ${BURP_JAVA_OPTS:--Xmx1g} -jar "$JAR" "$@"
EOF
  chmod +x "$BIN_DIR/burpsuite"
  say "installed burpsuite launcher (downloads the GUI jar on first use)"
fi

# ---------- nuclei templates (pre-fetched into the image so the first scan does not wait) ----------
if have nuclei; then
  say "updating nuclei templates…"
  (curl -fsSL -m 120 https://github.com/projectdiscovery/nuclei-templates/releases/latest -o /dev/null 2>/dev/null || true)
  (timeout 240 nuclei -update-templates -silent >/dev/null 2>&1 || nuclei -update-templates >/dev/null 2>&1 || say "nuclei templates will download on first run")
fi

# ---------- final report ----------
say "toolchain check:"
for t in curl python3 openssl git node nmap whatweb nikto tcpdump tshark hydra john hashcat gobuster feroxbuster dirsearch wafw00f arjun \
  nuclei subfinder httpx katana dnsx naabu tlsx dalfox sqlmap ffuf amass testssl.sh jwt_tool \
  jadx apktool frida mobsf objection semgrep gitleaks trufflehog trivy grype syft checkov secretsdump.py smbclient ldapsearch \
  slither forge docker prowler burpsuite helm kubectl httprobe waybackurls assetfinder photon enum4linux censys gcloud aderyn; do
  if have "$t"; then echo "  ✔ $t"; else echo "  ✘ $t"; fi
done
say "BIN_DIR=$BIN_DIR"
exit 0
