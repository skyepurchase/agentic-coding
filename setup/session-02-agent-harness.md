# Session 02 setup · Inside an agent harness

Everything Session 02 needs, in the order you do it. Do steps 1 to 4 before class. Run every
command from the repository root.

**Before you start:** the course setup is done ([`student/README.md`](student/README.md)): you have
the clone, mise and uv. On Windows, work in WSL: the research harness's shell runs in a sandbox
that exists on Linux and macOS only.

## 1 · Install

```sh
bash setup/session-02-agent-harness.sh
```

It installs, and skips what is already there:

| What | Version | Where |
| --- | --- | --- |
| Node, with mise | 24.15.0 | mise's per-user directory |
| [Pi](https://pi.dev), the harness, and [pi-sandbox](https://github.com/carderne/pi-sandbox), its sandboxed shell | 1.5.2 and 0.9.0 | `sessions/02-agent-harness/cursus/demos/harness/node_modules/` |
| `rhi`, the CLI of the course's [inference endpoint](https://github.com/GuilhemBusset/research-harness-inference) | pinned commit | uv's tool directory, linked into `~/.local/bin` |

Then it checks everything and prints a `TODO` with the exact command for each thing left. The
first run lists the steps below. It never uses `sudo` and never logs you in.

## 2 · Install the sandbox's programs

The shell's sandbox is built from programs of the operating system. Install them once, if the
check lists them:

```sh
sudo apt install bubblewrap socat ripgrep   # Debian, Ubuntu, WSL
sudo dnf install bubblewrap socat ripgrep   # Fedora
sudo pacman -S bubblewrap socat ripgrep     # Arch
brew install ripgrep                        # macOS: its sandbox, Seatbelt, is built in
```

## 3 · Log in to the course endpoint

The endpoint serves the class's model, `coursework`, while the instructor has booked it. Log in
with GitHub, with the address from the course's channel:

```sh
CLAUDE_CONFIG_DIR=~/.config/rhi/claude rhi login --endpoint https://…
```

Keep the `CLAUDE_CONFIG_DIR=` part, on this and every later login: without it, the login points
every Claude Code session you start at the endpoint, instead of your own account.

The login stores the address in `~/.config/rhi/config.json`, and your key in the system keychain or
`~/.config/rhi/key`. Pi reads both from there, so neither is in the repository. Keep that folder:
an account may have keys on two installations, and each new login counts as one.

## 4 · Set `MISTRAL_API_KEY`, the fallback

If the endpoint is down in class, Pi runs on Mistral's API instead, on the model `GLM-5.3`, with the
key the environment variable `MISTRAL_API_KEY` holds: no login, and no key in the repository. Export
it once in your shell profile (`~/.bashrc`, `~/.zshrc`), then open a new terminal:

```sh
export MISTRAL_API_KEY=<key>
```

## 5 · Check

```sh
bash setup/session-02-agent-harness.sh --check
```

Ready when every line is `ok`:

```text
[s02] Check
  ok    Pi 1.5.2
  ok    the shell's sandbox runs a command
  ok    logged in to the course endpoint
  ok    MISTRAL_API_KEY is set, the fallback
[s02] Ready. In class, once the instructor has booked the endpoint: rhi wait coursework
```

The sandbox line runs one command in the sandbox on the course's scripted model: offline, and
without a login.

## In class

Wait until the endpoint serves, then start the research harness (Part 2):

```sh
rhi wait coursework
cd sessions/02-agent-harness/cursus/demos/harness && mise exec -- npm run --silent research
```

If the endpoint is down (`rhi status` shows `coursework` unavailable, or Pi reports `no_session`,
`warming` or `capacity_unavailable`), add the fallback model to the same command:

```sh
cd sessions/02-agent-harness/cursus/demos/harness && mise exec -- npm run --silent research -- --model mistral/GLM-5.3
```

The [research harness guide](../sessions/02-agent-harness/cursus/demos/harness/research/README.md)
has the rest. The instructor's live build (Part 1) has its own
[runbook](../sessions/02-agent-harness/cursus/demos/harness/live-build/README.md).

## Optional · Your own agent on the endpoint

Pi is the session's harness, but you can run Claude Code, Codex or OpenCode on the same model.
Each command below uses the endpoint for that run only; your agent keeps its own login otherwise.

```sh
claude --settings ~/.config/rhi/claude/settings.json
codex --profile rhi
OPENCODE_CONFIG=~/.config/rhi/opencode.json RHI_API_KEY="$(rhi token)" opencode --model rhi/coursework
```

- **Claude Code:** the login wrote `~/.config/rhi/claude/settings.json` (the endpoint's address,
  `rhi token` as the key helper, auto-compact at 200,000 tokens). That session warns that
  claude.ai connectors are disabled: there, and only there, the endpoint's key comes first.
- **Codex:** the login wrote a profile, `~/.codex/rhi.config.toml`, read only with `--profile rhi`.
- **OpenCode:** the check writes `~/.config/rhi/opencode.json` when OpenCode is installed and you
  are logged in. The key stays in that one command's environment. After a new login, restart it.

The endpoint's [student guide](https://github.com/GuilhemBusset/research-harness-inference/blob/main/docs/student-guide.md)
lists the agent versions it is tested with and what each error means. Its section 3 changes your
agents' global settings: use the commands above instead.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `RESULT Not run: the shell's sandbox is off` | The sandbox did not start. Install its programs (step 2). On Ubuntu 24.04 and later, AppArmor blocks it; the check prints the two commands that lift that until the next reboot. |
| Pi stops on `Model "rhi/coursework" not found` | `rhi` has no endpoint stored: log in (step 3). |
| The login is refused: the account has keys on two installations | `rhi revoke --all`, then log in again. To retire one installation, run `rhi revoke` on it. |
| Every Claude Code session runs on the endpoint | A login without `CLAUDE_CONFIG_DIR` wrote to `~/.claude/settings.json`. Remove `apiKeyHelper`, and `ANTHROPIC_BASE_URL` and `CLAUDE_CODE_AUTO_COMPACT_WINDOW` in `env`. `claude auth status` then shows `"authMethod": "claude.ai"`. The check flags it. |
| `rhi: command not found` | Open a new terminal, or add `~/.local/bin` to `PATH`. |
| On the fallback, Pi stops on `Model "mistral/GLM-5.3" not found` | `MISTRAL_API_KEY` is not set in that terminal: export it (step 4), then start Pi again. |

## Remove

In this order: retire this installation's key, then delete. Codex and its login belong to the
course setup, and stay.

```sh
rhi revoke
uv tool uninstall rhi-cli
rm -rf ~/.config/rhi sessions/02-agent-harness/cursus/demos/harness/node_modules
```
