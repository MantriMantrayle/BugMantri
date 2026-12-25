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
  apt-get install -y -qq --no-install-recommends \
    ca-certificates git nmap python3 python3-pip python3-venv xz-utils unzip default-jre-headless iputils-ping \
    >/dev/null 2>&1 || say "apt: base packages partially unavailable (continuing)"
  for pkg in sqlmap ffuf apktool; do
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
  case "$asset" in
    *.zip) unzip -oq "$tmp/$asset" -d "$tmp/x" >/dev/null 2>&1 || true ;;
    *.tar.gz|*.tgz) mkdir -p "$tmp/x" && tar -xzf "$tmp/$asset" -C "$tmp/x" >/dev/null 2>&1 || true ;;
    *.tar.xz) mkdir -p "$tmp/x" && tar -xJf "$tmp/$asset" -C "$tmp/x" >/dev/null 2>&1 || true ;;
    *.jar) mkdir -p "$tmp/x" && cp "$tmp/$asset" "$tmp/x/${name}.jar" ;;
  esac
  local copied=0
  while IFS= read -r -d '' f; do
    local base; base="$(basename "$f")"
    case "$base" in
      "$name"|forge|cast|anvil|chisel) cp -f "$f" "$BIN_DIR/$base" 2>/dev/null && chmod +x "$BIN_DIR/$base" 2>/dev/null && copied=1 ;;
    esac
  done < <(find "$tmp/x" -type f -print0 2>/dev/null)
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
install_gh ffuf/ffuf ffuf "ffuf_{ver}_{os}_{arch}.tar.gz"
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
for t in curl python3 openssl git node nuclei subfinder httpx katana nmap dalfox sqlmap ffuf amass jadx apktool frida mobsf semgrep gitleaks trivy slither forge docker prowler burpsuite aderyn; do
  if have "$t"; then echo "  ✔ $t"; else echo "  ✘ $t"; fi
done
say "BIN_DIR=$BIN_DIR"
exit 0
