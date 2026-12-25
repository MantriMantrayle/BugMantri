#!/usr/bin/env bash
# Downloads optional ProjectDiscovery tools (nuclei, subfinder) into ./bin.
# Safe to re-run; skips silently if downloads are unavailable.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN_DIR="$ROOT/bin"
mkdir -p "$BIN_DIR"

RAW_OS="$(uname -s)"
case "$RAW_OS" in
  Linux)  OS="linux" ;;
  Darwin) OS="macOS" ;;
  *) echo "unsupported OS: $RAW_OS"; exit 0 ;;
esac

ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64) ARCH="amd64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  *) echo "unsupported arch: $ARCH"; exit 0 ;;
esac

install_tool() {
  local repo="$1" name="$2"
  local url=""
  url="$(curl -fsSL "https://api.github.com/repos/${repo}/releases/latest" 2>/dev/null | node -e '
    let d="";
    process.stdin.on("data", (c) => (d += c)).on("end", () => {
      try {
        const r = JSON.parse(d);
        const re = new RegExp(process.argv[1] + "_.*_" + process.argv[2] + "_" + process.argv[3] + "\\.zip$");
        const a = (r.assets || []).find((x) => re.test(x.name));
        if (a) process.stdout.write(a.browser_download_url);
      } catch {}
    });
  ' "$name" "$OS" "$ARCH" 2>/dev/null || true)"

  if [ -z "$url" ]; then
    # Fallback without the GitHub API (rate-limited on shared build IPs):
    # resolve /releases/latest -> /releases/tag/<tag> and build the asset URL.
    local tag_url tag ver cand
    tag_url="$(curl -fsSL -o /dev/null -w '%{url_effective}' "https://github.com/${repo}/releases/latest" 2>/dev/null || true)"
    tag="${tag_url##*/}"
    ver="${tag#v}"
    if [ -n "$tag" ] && [ "$tag" != "latest" ]; then
      cand="https://github.com/${repo}/releases/download/${tag}/${name}_${ver}_${OS}_${ARCH}.zip"
      if curl -fsSLI -o /dev/null "$cand" 2>/dev/null; then url="$cand"; fi
    fi
  fi
  if [ -z "$url" ]; then
    echo "skip ${name}: no release asset for ${OS}/${ARCH}"
    return 0
  fi
  echo "downloading ${name}: ${url}"
  local zip="/tmp/${name}.zip"
  curl -fsSL "$url" -o "$zip"
  unzip -o -q "$zip" -d "$BIN_DIR" >/dev/null 2>&1 || true
  chmod +x "$BIN_DIR/${name}" 2>/dev/null || true
  rm -f "$zip"
  if [ -x "$BIN_DIR/${name}" ]; then
    echo "installed ${name} -> ${BIN_DIR}/${name}"
  else
    echo "warning: ${name} binary not found after unpack"
  fi
}

install_tool projectdiscovery/nuclei nuclei
install_tool projectdiscovery/subfinder subfinder
echo "done. Add ${BIN_DIR} to PATH (render.yaml already does)."
