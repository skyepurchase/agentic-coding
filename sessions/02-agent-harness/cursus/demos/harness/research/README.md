# Build a research harness

Teams turn a small agent harness into one that does research: it answers a question with a brief
whose every claim a reader can check. Each team builds one part. At the end, the class decides from
the runs which parts to keep.

## Start

Set up Session 02 first, with the [setup guide](../../../../../../setup/session-02-agent-harness.md).
From the repository root, talk to the harness in Pi:

```sh
cd sessions/02-agent-harness/cursus/demos/harness && mise exec -- npm run --silent research
```

Or ask it the question in `workspace/question.md` once, and print its answer:

```sh
cd sessions/02-agent-harness/cursus/demos/harness && mise exec -- npm run --silent research:run
```

Each run writes `research/runs/<id>/trace.jsonl`, a trace of every step, and `brief.md`, its answer.
`PARTS` names the parts to load, all four by default. `PARTS=none` runs the harness as shipped:

```sh
cd sessions/02-agent-harness/cursus/demos/harness && PARTS=none mise exec -- npm run --silent research:run
```

If a part fails to load, Pi names it and the error, and runs without it. Fix it, then type `/reload`.
If the course endpoint is down, add `-- --model mistral/GLM-5.3` to any command: the
fallback, Mistral's API on the key `MISTRAL_API_KEY` holds (set during setup). On Windows, run it in WSL: the shell's sandbox runs on Linux
and macOS.

## The harness as shipped

The model has four tools: `read_file`, `write_file`, `bash` and `subagent`, which starts a fresh
agent on one task. It answers from the files in `workspace/sources/` and cites a file and a line:
`[swe-agent L5]`. Every run is traced. Nothing more: `read_file` shows no line numbers, the
conversation is never cut, there is no budget, and nothing checks a citation.

The shell, `bash`, is not written in `harness.ts`. It comes from
[pi-sandbox](https://github.com/carderne/pi-sandbox), a package from
[Pi's gallery](https://pi.dev/packages) pinned in `../package.json`. Each command runs in an OS
sandbox, bubblewrap on Linux and Seatbelt on macOS, with the rules of `workspace/.pi/sandbox.json`:
it reads and writes in `workspace/` only, and reaches no network. A command that tries more fails,
and the model reads why. When a command names a website, Pi asks you whether to allow it;
`research:run` cannot ask, so the answer is no. If the sandbox cannot start, because bubblewrap,
socat or ripgrep is missing, the harness runs no command and says so:
`bash setup/session-02-agent-harness.sh --check` names what to install.

A part adds tools, event handlers, or both:

- a **tool** is an action the model can call, such as `read_file`;
- an **event handler** is code Pi runs at a set moment: `pi.on("context", …)` runs before each
  model call, `pi.on("tool_call", …)` before each tool call.

Pi's documentation for both is `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md`.

| File | What it is |
| --- | --- |
| `harness.ts` | Three of the tools, the check that `bash` runs in its sandbox, the line on how to cite, the trace, and the loading of the parts. |
| `parts/` | The four parts: one file each, empty as shipped, with its brief at the top. |
| `contracts.ts` | What passes between the parts: a passage, a note, a draft claim, a verdict, a trace event, the run. |
| `evals/` | An example eval per part, `evals/<part>/check.ts`, and what they share, `evals/lib.ts`. |
| `workspace/` | The question, in `sources/` four arXiv abstracts, one sentence per line, and in `.pi/sandbox.json` what the shell may reach. |

## The four parts

| Part | File | Made of | The decision | What to show |
| --- | --- | --- | --- | --- |
| Sources | `parts/sources.ts` | Tools: `search` and `read` | What must a search hit contain so a reader can reopen the exact evidence? | A hit's locator reopens its exact passage. An invalid locator returns an error the model can act on. |
| Evidence | `parts/notebook.ts` | An event handler on `context`, and a notebook | When the window fills, which details would change the conclusion if they disappeared? | With a small limit the conversation is cut; a cited passage is then reopened from the locator that survived. |
| Control | `parts/control.ts` | Event handlers: before a run, before each tool call | When should the agent look elsewhere, delegate a subquestion, or write a qualified answer? | When the search budget runs out, the brief reports the open question instead of guessing. |
| Verification | `parts/verify.ts` | A tool: `finish` | What can code check about a citation, and what needs someone to read the passage? | A wrong locator comes back as a repair. A classmate judges an accurate quote under a broader claim. |

A claim goes through them in order: Sources finds its sentence, Evidence keeps it, Control writes
the claim, Verification checks it. Change `contracts.ts` only with the teams whose parts use it.

## Build your part

1. **Name the failure.** Run the harness as shipped and read its brief and its trace. Write down, in
   one sentence, the failure your part fixes.
2. **Write the eval before the code.** A few cases, each an input and the output it must give. Run it
   on your part as shipped: it must fail, or it does not test your part. Add one case the harness
   as shipped already passes.
3. **Build the part.** A tool's result carries its source and line. Its error says what was wrong
   and what would work.
4. **Trace your decisions** with `run.trace()`. The other teams read the trace, not your code.
5. **Check it.** The eval passes, the trace shows your part at work, and three real runs agree.

A case for the whole harness: the input "What pass@1 does SWE-agent reach on SWE-bench?" must give
12.5%, cited `[swe-agent L9]`. Your part's cases are smaller. Start from your part's example eval,
`evals/<part>/check.ts`: two or three cases, at least one that fails on the part as shipped and one
that already passes. Run it from the repository root, with your part's folder name: `sources`,
`notebook`, `control` or `verify`:

```sh
cd sessions/02-agent-harness/cursus/demos/harness/research && mise exec -- node evals/sources/check.ts
```

Each case prints `pass` or `FAIL`, then the count; any `FAIL` exits with code 1. On the part as
shipped, the Sources eval prints:

```text
pass  read() reopens the line a locator names
FAIL  a locator past the end is an error that names the last line
      Missing expected exception.
FAIL  a search hit names its source and line
      the part registers no tool named search
1 of 3 cases pass
```

A `FAIL` on the part as shipped is the failure your part fixes; once the part is built, every case
passes. The evals call no real model: they cost nothing, so run yours after every change. All four,
from `research/`:

```sh
for part in sources notebook control verify; do mise exec -- node evals/$part/check.ts; done
```

Replace the cases with your own, and keep the machinery, `evals/lib.ts`. It tests a part three ways:

| Helper | What it does | Example |
| --- | --- | --- |
| `check(cases)` | Runs each case, prints `pass` or `FAIL`, and fails if any case fails. | Every `check.ts` |
| `load(part)` | Loads a part without Pi or a model: `call()` a tool, `fire()` an event, read what it traced. | `notebook`, `control`, `verify` |
| `scripted(prompts, parts)` | Runs the harness in Pi on the scripted model, and returns the run's trace and brief. | `control`'s third case |

`scripted()` runs a real harness, so it needs the shell's sandbox programs, as the setup check
lists; the other helpers need neither Pi nor a login.

Each part reads one setting from the environment, so an eval or a run can provoke its failure:
`NOTEBOOK_LIMIT`, the Evidence part's limit in tokens, and `CONTROL_CALLS`, the Control part's budget
in tool calls.

To check a tool's or an event handler's wiring without the real model, run Pi on the scripted model
from the course's tests, `tests/lessons/scripted-model.ts`. Each prompt is one turn:
`CALL <tool> <json>` makes that call, and `ECHO` replies with what the model received. Then read
the run's `trace.jsonl`:

```sh
cd sessions/02-agent-harness/cursus/demos/harness && mise exec -- npm run --silent research -- -e ../../../../../tests/lessons/scripted-model.ts --model scripted/model --print 'CALL read_file {"path":"sources/swe-agent.md"}' ECHO
```

Your coding agent can write most of the code. Make it plan first, as in Session 1:

```text
We are building the <part> part, research/parts/<file>, in sessions/02-agent-harness/cursus/demos/harness/. Read research/README.md, research/contracts.ts and our file. Change only our file and our eval, research/evals/<part>/check.ts, which has example cases to replace. Before any code, propose the failure our part fixes, the cases of our eval (each an input and the output it must give), and what the model will read from our tools. Wait for my approval.
```

## At the end: keep or revert

The class compares a run without a part (`PARTS=none`) and a run with it (`PARTS=sources`), on the
same question, sources and model. Two runs of the same harness also differ by chance, so look for
differences the part explains. Then try the parts that pass together (`PARTS=sources,verify`).
Keep a part only if:

- it ran: its events are in the trace;
- it fixes the failure its team named;
- the claims supported without it stay supported;
- the run stays within budget.

Otherwise leave it out, and write down why. Shah and Kathrotia's optimizer once raised a coding
agent's turn cap from 12 to 18. Development accuracy rose, but validation accuracy dropped and token
use went over the 110k cap, so the change was rejected ([arXiv:2611.22299, §VII](https://arxiv.org/html/2611.22299v1#S7)).

## Report-back

Each team, three minutes: one decision it made, one failure its part catches, and the trace event
that shows it. Then post your file and your `evals/<part>/` folder in the course chat. The presenter copies
them into `research/` and runs the harness with every part on the question.

## The class's own question

Replace `workspace/question.md` and the files in `workspace/sources/`: one `.md` file per source,
named by a short ID, one sentence per line. To bring the example back, delete your sources and run
`git checkout -- sessions/02-agent-harness/cursus/demos/harness/research/workspace`.
