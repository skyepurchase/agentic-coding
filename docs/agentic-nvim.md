# Agentic Neovim: a sandboxed execution plane under CodeCompanion

A concrete scaffold for driving a sandboxed coding agent from your local Neovim:

- **Editor and harness UI**: your local nvim with
  [CodeCompanion.nvim](https://codecompanion.olimorris.dev). You keep your
  bindings, your config, visual selections, and diff review.
- **Execution plane**: a Docker container holding the repo (a git worktree per
  task), the agent's tools, and an egress allowlist that permits only the
  model API. No push credentials are mounted, so the agent can commit but
  structurally cannot push.

The container is a stand-in for a remote sandbox later: because the tool layer
speaks MCP over HTTP, moving the sandbox to a remote host is a URL change.

```
local nvim (CodeCompanion, your config)
   |  chat buffer / visual selection / diff review
   v
MCP tool layer  --HTTP-->  sandbox container
   read / edit / bash         repo worktree mounted
                              egress: model API only
                              git: commit yes, push no (no creds)
```

## 1. The sandbox

### `sandbox/Dockerfile`

```dockerfile
FROM python:3.12-slim

# git for commits, everything else stays minimal
RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace

# The MCP tool server (section 2)
COPY sandbox/mcp_server.py /opt/mcp_server.py
RUN pip install --no-cache-dir "mcp>=1.2"

# Non-root user; the repo worktree is mounted at /workspace
RUN useradd -ms /bin/bash agent && chown -R agent /workspace
USER agent

EXPOSE 8765
CMD ["python", "/opt/mcp_server.py", "--transport", "sse", "--port", "8765"]
```

### `sandbox/docker-compose.yml`

Egress is allowlisted with a proxy container: the sandbox has no direct route
out, only an HTTP proxy that permits the model API host. This mirrors how
hardened agent environments (e.g. Mistral's Vibe container) do it.

```yaml
services:
  egress-proxy:
    image: ubuntu/squid:latest
    volumes:
      - ./squid-allowlist.conf:/etc/squid/squid.conf:ro
    networks:
      - sandbox-net

  sandbox:
    build: .
    init: true
    environment:
      - HTTP_PROXY=http://egress-proxy:3128
      - HTTPS_PROXY=http://egress-proxy:3128
      - NO_PROXY=localhost
      # Model API key is injected at runtime, never baked into the image
      - MISTRAL_API_KEY=${MISTRAL_API_KEY}
    ports:
      - "127.0.0.1:8765:8765"   # MCP endpoint, localhost only
    volumes:
      # One worktree per task (section 4); never mount your main checkout
      - ${WORKTREE_PATH:-../.agent-worktrees/current}:/workspace
    networks:
      - sandbox-net
    depends_on:
      - egress-proxy

networks:
  sandbox-net:
    # No default gateway to the internet; all egress must go via the proxy.
    # For strict isolation, add: internal: true and use a second bridged
    # network only for the proxy's own uplink.
    driver: bridge
```

### `sandbox/squid-allowlist.conf`

```
http_port 3128

# Deny everything not explicitly allowed
http_access deny all

# Allow CONNECT only to the model API
acl model_api dstdomain .mistral.ai
http_access allow model_api
```

To allow a second provider, add another `acl`/`http_access allow` pair. To
allow package installs during experiments, add `pypi.org`, `files.pythonhosted.org`
— decide deliberately, each line widens the blast radius.

## 2. The MCP tool server

A minimal server exposing the agent's hands. It runs *inside* the container,
so tool implementations are versioned with the sandbox, not with your
dotfiles. `sandbox/mcp_server.py`:

```python
"""Minimal MCP tool server for the sandboxed execution plane.

Tools:
  read_file   - read a file (with optional line range)
  write_file  - create or overwrite a file
  edit_file   - exact-string replacement (fails loudly on ambiguity)
  bash        - run a command in /workspace, with a timeout
  git_commit  - commit all changes on the current branch

Deliberately absent: any push/fetch tool, any network tool. The container
has no credentials, so pushes are structurally impossible, not just forbidden.
"""

import argparse
import subprocess
from pathlib import Path

from mcp.server.fastmcp import FastMCP

WORKSPACE = Path("/workspace")
mcp = FastMCP("sandbox")


def _resolve(rel: str) -> Path:
    p = (WORKSPACE / rel).resolve()
    if not p.is_relative_to(WORKSPACE):
        raise ValueError(f"path escapes the workspace: {rel}")
    return p


@mcp.tool()
def read_file(path: str, offset: int = 0, limit: int | None = None) -> str:
    """Read a file inside the workspace. offset is 0-indexed."""
    lines = _resolve(path).read_text().splitlines()
    chunk = lines[offset : offset + limit] if limit else lines[offset:]
    return "\n".join(chunk)


@mcp.tool()
def write_file(path: str, content: str) -> str:
    """Create or overwrite a file inside the workspace."""
    _resolve(path).write_text(content)
    return f"wrote {len(content)} bytes to {path}"


@mcp.tool()
def edit_file(path: str, old_string: str, new_string: str) -> str:
    """Replace old_string with new_string. old_string must occur exactly once."""
    p = _resolve(path)
    text = p.read_text()
    n = text.count(old_string)
    if n != 1:
        raise ValueError(f"old_string occurs {n} times in {path}; expected exactly 1")
    p.write_text(text.replace(old_string, new_string, 1))
    return f"edited {path}"


@mcp.tool()
def bash(command: str, timeout: int = 120) -> str:
    """Run a shell command in /workspace. Returns stdout, stderr and exit code."""
    proc = subprocess.run(
        command, shell=True, cwd=WORKSPACE, capture_output=True,
        text=True, timeout=timeout,
    )
    return f"exit={proc.returncode}\n--- stdout ---\n{proc.stdout}\n--- stderr ---\n{proc.stderr}"


@mcp.tool()
def git_commit(message: str) -> str:
    """Stage all changes and commit on the current branch. Cannot push."""
    for cmd in (["git", "add", "-A"], ["git", "commit", "-m", message]):
        proc = subprocess.run(cmd, cwd=WORKSPACE, capture_output=True, text=True)
        if proc.returncode != 0:
            return f"failed: {' '.join(cmd)}\n{proc.stderr}"
    proc = subprocess.run(["git", "log", "--oneline", "-1"], cwd=WORKSPACE,
                           capture_output=True, text=True)
    return proc.stdout.strip()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--transport", choices=["stdio", "sse"], default="sse")
    ap.add_argument("--port", type=int, default=8765)
    args = ap.parse_args()
    if args.transport == "stdio":
        mcp.run("stdio")
    else:
        mcp.run("sse")
```

Start it:

```bash
WORKTREE_PATH=$(pwd)/.agent-worktrees/current docker compose -f sandbox/docker-compose.yml up -d
```

## 3. CodeCompanion wiring

Your local config. The agent strategy's tools are the MCP tools from the
sandbox; nothing executes on your host.

```lua
-- lua/plugins/codecompanion.lua
return {
  "olimorris/codecompanion.nvim",
  dependencies = {
    "nvim-lua/plenary.nvim",
    "nvim-treesitter/nvim-treesitter",
  },
  opts = {
    adapters = {
      -- Example: Mistral via OpenAI-compatible endpoint
      mistral = function()
        return require("codecompanion.adapters").extend("openai_compatible", {
          env = {
            url = "https://api.mistral.ai/v1",
            api_key = "MISTRAL_API_KEY",
            chat_url = "/chat/completions",
          },
          schema = { model = { default = "mistral-large-latest" } },
        })
      end,
    },
    strategies = {
      chat = { adapter = "mistral" },
      agent = {
        adapter = "mistral",
        tools = {
          opts = { auto_submit_success = true, auto_submit_errors = true },
        },
      },
    },
    opts = {
      log_level = "INFO",
      language = "English",
    },
  },
  config = function(_, opts)
    require("codecompanion").setup(opts)

    -- MCP connection to the sandbox (SSE over localhost; change the host
    -- when the sandbox moves remote)
    require("codecompanion").setup({
      adapters = opts.adapters,
      strategies = opts.strategies,
      mcp_servers = {
        sandbox = {
          url = "http://127.0.0.1:8765/sse",
          opts = { timeout = 30000 },
        },
      },
    })
  end,
}
```

> The exact MCP wiring depends on your CodeCompanion version: recent versions
> ship a built-in MCP extension (`extensions = { mcp = { ... } }`), and
> `mcphub.nvim` is the established alternative. The point of this section is
> the shape: one MCP server named `sandbox`, reachable over HTTP, whose tools
> become the agent's hands.

### Two agents, two modes

Define a **worker** (full tool set, commits allowed) and an **advisor**
(read-only Q&A about your selection, no edit tools). In CodeCompanion these
are separate prompts/agents in `opts.prompt_library`:

```lua
prompt_library = {
  ["Worker"] = {
    strategy = "agent",
    description = "Implement a task inside the sandbox worktree",
    opts = { index = 1, is_default = true },
    prompts = {
      {
        role = "system",
        content = [[You are a coding agent working in a sandboxed git worktree.
Make changes step by step, run the tests with the bash tool after each change,
and commit each logical step with git_commit. Never claim a change works
without running it. You cannot push; the human reviews and merges locally.]],
      },
    },
  },
  ["Advisor"] = {
    strategy = "chat",
    description = "Answer questions about the current selection, no edits",
    opts = { index = 2 },
    prompts = {
      {
        role = "system",
        content = "You are a code reviewer. Answer questions about the user's "
          .. "selection. Do not modify files.",
      },
    },
  },
},
```

### Selections and keymaps

```lua
vim.keymap.set("v", "<leader>ca", "<cmd>CodeCompanionAdd<cr>",
  { desc = "Add selection to CodeCompanion chat" })
vim.keymap.set("n", "<leader>cc", "<cmd>CodeCompanionChat Toggle<cr>",
  { desc = "Toggle CodeCompanion chat" })
vim.keymap.set("n", "<leader>ca", "<cmd>CodeCompanionActions<cr>",
  { desc = "CodeCompanion actions (pick agent/prompt)" })
```

## 4. The worktree workflow

Never mount your main checkout. One worktree per task keeps the agent away
from your uncommitted state and gives you a clean review unit:

```bash
# Start a task
git worktree add .agent-worktrees/current -b agent/task-name
WORKTREE_PATH=$(pwd)/.agent-worktrees/current \
  docker compose -f sandbox/docker-compose.yml up -d

# ... agent works, commits ...

# Review locally, where your editor and git credentials live
git log -p agent/task-name
git diff main...agent/task-name

# Merge or reject, then clean up
git merge agent/task-name        # or: git branch -D agent/task-name
git worktree remove .agent-worktrees/current
docker compose -f sandbox/docker-compose.yml down
```

The agent never sees your remote: no credentials in the container, no push
tool, no SSH keys mounted. Pushes and pulls happen on your machine, by you.

## 5. Going remote

Because the tool layer is MCP over HTTP, the migration is:

1. Host the same container (or a VM) somewhere remote.
2. Put TLS and a shared secret in front of port 8765 (a reverse proxy with a
   bearer-token check is enough; MCP over SSE works fine behind one).
3. Change the `mcp_servers.sandbox.url` in your CodeCompanion config.

Nothing else changes: the tools, the worktree workflow, and the review loop
are identical. The local Docker setup was always just a stand-in.

## 6. Known limitations

- CodeCompanion's harness is thinner than Pi/Vibe: no built-in
  verify-then-commit discipline, weaker context management. Encode the
  discipline in the system prompt and in the tools (e.g. a `git_commit` that
  refuses unless tests passed — an exercise left to the reader).
- Tool-call formats vary per model; Anthropic and OpenAI-compatible adapters
  are solid, some Qwen variants are flaky in CodeCompanion.
- MCP over HTTP adds a few milliseconds per call; stdio via
  `docker exec -i` is an alternative for purely local setups, at the cost of
  the clean remote-migration story.
