# Session 02 · Inside an agent harness

Open on [the goal slide](cursus/00-goal.html): from here on, the course lab is a fully autonomous
system for scientific research. Then start [the deck](cursus/01-harness.html). It opens on two recent results, then directs a
live build in [Pi](https://pi.dev): a model alone, then file tools, a shell, context, sub-agents
and memory, one step at a time.

In Part 2, [the second deck](cursus/02-research-harness.html) sets up a team exercise: each team
adds one of four parts to a small research harness, from the starter in
[`cursus/demos/harness/research/`](cursus/demos/harness/research/README.md).

| Path | What it is |
| --- | --- |
| `cursus/00-goal.html` | One slide: the course's new goal, and today's plan (harness basics in the morning, the system's design in the afternoon). |
| `cursus/01-harness.html` | The deck. Each step slide's notes hold the exact commands and prompts. |
| `cursus/demos/harness/` | What both parts share: `package.json`, which pins Pi and pi-sandbox, and `backend.ts`, the model. |
| `cursus/demos/harness/live-build/` | The live build: [runbook](cursus/demos/harness/live-build/README.md), `scratch.ts` (edited live), `solution.ts` (finished), `presenter.ts` (the `/step` shortcut), `workspace/` (where the agent works). |
| `cursus/02-research-harness.html` | Part 2's deck, six slides: the exercise, what the harness must achieve as its sources grow, the four parts, building a part eval first, keeping a part, picking one. Its notes hold the commands. |
| `cursus/demos/harness/research/` | Part 2's starter: [guide](cursus/demos/harness/research/README.md), `harness.ts` (four tools and the trace; the shell, `bash`, comes from pi-sandbox), one empty file per part in `parts/`, `contracts.ts`, the question with its sources, and the shell's sandbox rules. |
| `tests/lessons/research.test.mjs` | Runs the starter in Pi with a scripted model: the tools, the shell's sandbox, the trace, the brief, `PARTS`, `research:run`, the sources' provenance, the deck's commands. It tests no part itself. |
| `tests/lessons/harness.test.mjs` | Runs `solution.ts` and `/step` in Pi with a scripted model, and checks the deck's commands against the runbook. |

## Setup

One guide, one command: [Session 02 setup](../../setup/session-02-agent-harness.md).

```sh
bash setup/session-02-agent-harness.sh
```

It installs Node, Pi, pi-sandbox and `rhi`, then prints what is left: the sandbox's system
programs, the login to the course endpoint, and `MISTRAL_API_KEY`, the key of the fallback
(Mistral's `GLM-5.3`). The tests need neither login, only the sandbox's programs.

## Tests

From the repository root:

```sh
node tools/html-pages/tests/run-suite.mjs sessions/02-agent-harness/tests/lessons/harness.test.mjs
node tools/html-pages/check-page.mjs sessions/02-agent-harness/cursus/01-harness.html
node tools/html-pages/tests/run-suite.mjs sessions/02-agent-harness/tests/lessons/research.test.mjs
node tools/html-pages/check-page.mjs sessions/02-agent-harness/cursus/02-research-harness.html
```

The suite installs Pi in `cursus/demos/harness/` with `npm ci` when it is missing.
