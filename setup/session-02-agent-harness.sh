#!/usr/bin/env bash
# Set up Session 02 (Inside an agent harness) on a clone, then check it. Guide:
# setup/session-02-agent-harness.md. Linux, macOS, and WSL on Windows: the research harness's
# sandbox runs on Linux and macOS only.
#
# Installs, each step skipped when already done:
#   1. Node 24.15.0 with mise (sessions/02-agent-harness/mise.toml), into mise's per-user directory;
#   2. Pi 1.5.2 and pi-sandbox 0.9.0 with `npm ci`, into sessions/02-agent-harness/cursus/demos/harness/node_modules/;
#   3. rhi, the course endpoint's CLI, with `uv tool install`, pinned to RHI_SOURCE below.
# It never runs sudo and never logs in: for what is missing (the sandbox's system programs, the
# logins), it prints the exact command to run, then the check shows what is left.
#
# Checks: Pi's version; that the shell's sandbox starts and runs a command (on the course's
# scripted model, offline); the login to the endpoint; MISTRAL_API_KEY, the fallback. Exits 1
# if one fails.
# When OpenCode is installed and the endpoint login is done, writes ~/.config/rhi/opencode.json,
# OpenCode's provider for the endpoint, read only when OPENCODE_CONFIG names it.
#
#   bash setup/session-02-agent-harness.sh           # install, then check
#   bash setup/session-02-agent-harness.sh --check   # check only
set -euo pipefail

RHI_SOURCE="git+https://github.com/GuilhemBusset/research-harness-inference@19491e2233ffa9ddceec030d3cd2e64a406d1637#subdirectory=client"
PI_VERSION="1.5.2"

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
session="$repo/sessions/02-agent-harness"
harness="$session/cursus/demos/harness"
rhi_config="${XDG_CONFIG_HOME:-$HOME/.config}/rhi"
guide="setup/session-02-agent-harness.md"

say() { printf '[s02] %s\n' "$*"; }
ok() { printf '  ok    %s\n' "$*"; }
todo() { printf '  TODO  %s\n' "$1"; shift; for line in "$@"; do printf '        %s\n' "$line"; done; failed=1; }

case "${1:-}" in
  "") install=1 ;;
  --check) install=0 ;;
  *) echo "usage: bash setup/session-02-agent-harness.sh [--check]" >&2; exit 2 ;;
esac

for tool in mise uv; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    say "$tool is required: run the course setup first (setup/student/README.md)." >&2
    exit 1
  fi
done

# The sandbox's system programs that are not on PATH: ripgrep on macOS, whose sandbox is built in;
# bubblewrap, socat and ripgrep on Linux.
missing_programs() {
  local programs="bwrap socat rg" program
  [ "$(uname -s)" = Darwin ] && programs="rg"
  for program in $programs; do
    command -v "$program" >/dev/null 2>&1 || printf '%s ' "$program"
  done
}

# The package-manager line that installs them.
sandbox_install_command() {
  if [ "$(uname -s)" = Darwin ]; then echo "brew install ripgrep"
  elif command -v apt-get >/dev/null 2>&1; then echo "sudo apt install bubblewrap socat ripgrep"
  elif command -v dnf >/dev/null 2>&1; then echo "sudo dnf install bubblewrap socat ripgrep"
  elif command -v pacman >/dev/null 2>&1; then echo "sudo pacman -S bubblewrap socat ripgrep"
  else echo "install bubblewrap, socat and ripgrep with your package manager"
  fi
}

if [ "$install" = 1 ]; then
  say "1/3 Node, from sessions/02-agent-harness/mise.toml"
  (cd "$session" && mise trust --quiet mise.toml && mise install --quiet)
  say "2/3 Pi and pi-sandbox, from cursus/demos/harness/package-lock.json"
  (cd "$harness" && mise exec -- npm ci --no-audit --no-fund --loglevel=error)
  say "3/3 rhi, the course endpoint's CLI"
  if uv tool list --show-version-specifiers 2>/dev/null | grep -qF "$RHI_SOURCE"; then
    echo "rhi is already installed at the pinned commit"
  else
    uv tool install --force "$RHI_SOURCE"
  fi
fi

failed=0
say "Check"

version="$( (cd "$harness" && mise exec -- npx --no-install pi --version) 2>/dev/null || true)"
if [ "$version" = "$PI_VERSION" ]; then
  ok "Pi $PI_VERSION"
else
  todo "Pi $PI_VERSION is not installed (found: ${version:-none})" "bash setup/session-02-agent-harness.sh"
fi

missing="$(missing_programs)"
if [ -n "$missing" ]; then
  todo "the shell's sandbox needs programs that are missing: ${missing% }" "$(sandbox_install_command)" \
    "then: bash setup/session-02-agent-harness.sh --check"
elif [ "$version" = "$PI_VERSION" ]; then
  # One command in the sandbox, on the scripted model the tests use: offline, no login needed.
  result="$( (cd "$harness" && mise exec -- npm run --silent research -- \
    -e ../../../../../tests/lessons/scripted-model.ts --model scripted/model \
    --print 'CALL bash {"command":"echo sandboxed"}') 2>&1 || true)"
  if printf '%s' "$result" | grep -q '^RESULT sandboxed'; then
    ok "the shell's sandbox runs a command"
  elif [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ]; then
    todo "the shell's sandbox does not start: AppArmor blocks it (Ubuntu 24.04 and later)" \
      "sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0" \
      "if [ -e /etc/apparmor.d/bwrap-userns-restrict ]; then sudo apparmor_parser -R /etc/apparmor.d/bwrap-userns-restrict; fi" \
      "then: bash setup/session-02-agent-harness.sh --check   (both last until the next reboot)"
  else
    todo "the shell's sandbox does not start" "$(printf '%s' "$result" | grep -m1 . || echo "no output")" "see Troubleshooting in $guide"
  fi
fi

endpoint=""
if [ -f "$rhi_config/config.json" ]; then
  endpoint="$(cd "$harness" && mise exec -- node -e \
    'try { process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).endpoint || "")) } catch {}' \
    "$rhi_config/config.json")"
fi
if ! command -v rhi >/dev/null 2>&1; then
  todo "rhi is not on PATH: open a new terminal, or add $(uv tool dir --bin 2>/dev/null || echo "$HOME/.local/bin") to PATH"
elif [ -n "$endpoint" ] && rhi token >/dev/null 2>&1; then
  ok "logged in to the course endpoint"
else
  todo "log in to the course endpoint (its address is in the course's channel)" \
    "CLAUDE_CONFIG_DIR=~/.config/rhi/claude rhi login --endpoint <address>"
fi

if grep -q 'rhi token' "$HOME/.claude/settings.json" 2>/dev/null; then
  todo "a login without CLAUDE_CONFIG_DIR pointed every Claude Code session at the endpoint" \
    "remove apiKeyHelper, and ANTHROPIC_BASE_URL and CLAUDE_CODE_AUTO_COMPACT_WINDOW in env, from ~/.claude/settings.json"
fi

# The fallback is Mistral's API, on the model GLM-5.3: Pi reads the key from MISTRAL_API_KEY, as
# backend.ts does.
if [ -n "${MISTRAL_API_KEY:-}" ]; then
  ok "MISTRAL_API_KEY is set, the fallback"
else
  todo "set MISTRAL_API_KEY: the fallback runs Mistral's GLM-5.3 on that key" "export MISTRAL_API_KEY=<key> in your shell profile"
fi

if [ -n "$endpoint" ] && command -v opencode >/dev/null 2>&1 && [ ! -f "$rhi_config/opencode.json" ]; then
  cat >"$rhi_config/opencode.json" <<JSON
{
  "\$schema": "https://opencode.ai/config.json",
  "provider": {
    "rhi": {
      "name": "Course endpoint",
      "npm": "@ai-sdk/openai-compatible",
      "options": { "baseURL": "${endpoint%/}/v1", "apiKey": "{env:RHI_API_KEY}" },
      "models": { "coursework": { "name": "Coursework model" } }
    }
  }
}
JSON
  ok "wrote $rhi_config/opencode.json, OpenCode's provider for the endpoint"
fi

if [ "$failed" = 1 ]; then
  say "Not ready: run each TODO's command, in order. Guide: $guide"
  exit 1
fi
say "Ready. In class, once the instructor has booked the endpoint: rhi wait coursework"
