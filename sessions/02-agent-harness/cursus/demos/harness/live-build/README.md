# Live build: an agent harness in Pi

The runbook for the [harness deck](../../../01-harness.html). Pi runs the loop. You add the harness
parts one at a time to `scratch.ts`, reload Pi, and send the same request again.

| File | What it is |
| --- | --- |
| `scratch.ts` | The file you edit live: the imports and an empty extension. |
| `solution.ts` | The finished harness, one block per step. |
| `presenter.ts` | Your `/step` command: puts a step's code in `scratch.ts` and reloads Pi. Not a harness part. |
| `workspace/` | Where Pi starts. Tool paths resolve from here. |
| `../backend.ts` | The model: the course endpoint's `coursework` pool, as the provider `rhi`. Not edited live. |
| `../package.json` | Pins Pi 1.5.2. `npm run pi` loads `scratch.ts` and `presenter.ts`; `npm run solution` loads `solution.ts`. Both run on `rhi/coursework`. |

## Before class

Set up as the students do, with the [Session 02 setup](../../../../../../setup/session-02-agent-harness.md),
until `bash setup/session-02-agent-harness.sh --check` prints `Ready`. Book a session of the `coursework` pool hours before class (the endpoint's sessions runbook), then
wait until it serves:

```sh
rhi wait coursework
```

Rehearse the whole build once and save it with `/export rehearsal.html`: if the network fails in
class, open that file instead. Then reset, from the repository root. `git clean -fdX` deletes only
the files the agent wrote: `workspace/.gitignore` ignores everything but the README.

```sh
git restore sessions/02-agent-harness/cursus/demos/harness/live-build/scratch.ts && git clean -fdX sessions/02-agent-harness/cursus/demos/harness/live-build/workspace
```

## Start

Open the live build's VS Code window from the repository root. Its workspace file turns on auto
save in that window only: VS Code shows what `/step` writes only while `scratch.ts` has no unsaved
changes.

```sh
code sessions/02-agent-harness/cursus/demos/harness/live-build/live-build.code-workspace sessions/02-agent-harness/cursus/demos/harness/live-build/scratch.ts
```

In that window's terminal, which starts at the repository root:

```sh
cd sessions/02-agent-harness/cursus/demos/harness && mise exec -- npm run --silent pi
```

Put the editor with `scratch.ts` on one side of the screen and Pi on the other: View > Appearance >
Panel Position > Right puts the terminal beside the editor. Run in that terminal, `/step` also moves
the editor to the new block and focuses it. `` Ctrl+` `` gives the focus back to Pi. Pi's header lists
`scratch.ts` under Extensions, next to `backend.ts`, the model, and `presenter.ts`, the `/step`
command. Ignore the fd and ripgrep warnings: they are for Pi's own search tools, which are off.
After each edit, save and type `/reload`: Pi loads the new `scratch.ts` and keeps the conversation.

From Step 2 on, `/step` makes the edit for you, without leaving Pi: `/step 2` puts Step 2's code in
`scratch.ts` and reloads, as pasting the block, saving and `/reload` would. The room watches the
block appear in the editor, where you walk through it. The steps are `1`, `2`, `3-fail`, `3-drop`,
`3`, `4` and `5`. Type `/step ` and a digit to list them (Enter picks one, Enter again runs it), or
`/step` and Enter to choose from all of them. The code comes from `solution.ts` and, for the first
two versions of Step 3, from this runbook. A step already in `scratch.ts` is replaced from its
`// Step N` comment to the next one. Code with no `// Step` comment above it stays. In another
editor, save `scratch.ts` before `/step`: the editor shows the new file only if it has no unsaved
changes.

## Step 0 · The model alone

```text
What is 1 + 1?
```

```text
What is in README.md?
```

```text
How many primes are there below 1,234,567?
```

It cannot see the folder. Asked for the README, its thinking (Ctrl+T expands it) says it will read
the file, then the reply is empty, or says it cannot: it has no tool to read with. The prime count
is a guess. The true count is 95,360.

## Step 1 · Tools: files

Type `read_file` from the Step 1 block of `solution.ts` into `scratch.ts`, starting with its comment
line, `// Step 1 · Tools: read and write files`. Copy it and edit the copy into `write_file`, save,
then:

```text
/reload
```

```text
What is in README.md?
```

```text
List the files here.
```

It calls `read_file` and answers. It has no tool to list files: it tries `read_file` on `.` and
reads the error, or says it cannot. If the reload reports an error instead, `/step 1` replaces what
you typed, from the comment line on, with the block of `solution.ts`.

## Step 2 · Tools: a shell

Add the Step 2 block and reload:

```text
/step 2
```

```text
List the files here.
```

```text
How many primes are there below 1,234,567? Compute it.
```

It runs a Python sieve with `shell`, sometimes saved first with `write_file`, and answers 95,360.
If it reaches for a library that is not installed, it reads the error and writes its own sieve.

## Step 3 · Context

Three versions of one block. First, fail when the conversation is over the cap:

```text
/step 3-fail
```

It puts this block in `scratch.ts` and reloads:

```ts
  // Step 3 · Context: a hook that runs before every model call
  const LIMIT = 2_000;
  const size = (messages: AgentMessage[]) => messages.reduce((sum, message) => sum + estimateTokens(message), 0);

  pi.on("context", async ({ messages }, ctx) => {
    ctx.ui.setStatus("context", `context ${size(messages)} / ${LIMIT} tokens`);
    if (size(messages) <= LIMIT) return;

    ctx.ui.notify(`Context window full: ${size(messages)} > ${LIMIT} tokens`, "error");
    ctx.abort();
  });
```

From the next message on, the footer shows `context … / 2000 tokens`.

```text
Our deadline is 12 December.
```

```text
Print the primes below 20,000.
```

```text
When is our deadline?
```

The script's output alone is over the cap: `Context window full`, and the next request fails too.
Second, drop everything before the last message:

```text
/step 3-drop
```

It replaces the last two lines of the hook:

```ts
  // Step 3 · Context: a hook that runs before every model call
  const LIMIT = 2_000;
  const size = (messages: AgentMessage[]) => messages.reduce((sum, message) => sum + estimateTokens(message), 0);

  pi.on("context", async ({ messages }, ctx) => {
    ctx.ui.setStatus("context", `context ${size(messages)} / ${LIMIT} tokens`);
    if (size(messages) <= LIMIT) return;

    const last = messages.findLastIndex((message) => message.role === "user");
    const kept = messages.slice(last);
    ctx.ui.setStatus("context", `context ${size(kept)} / ${LIMIT} tokens (dropped from ${size(messages)})`);
    return { messages: kept };
  });
```

Ask "When is our deadline?" again: it no longer knows. Third, summarize instead, with the Step 3
block of `solution.ts`:

```text
/step 3
```

Ask again: 12 December. The summary appears as a notice, and the footer shows the count before and
after.

## Step 4 · Sub-agents

Start a fresh conversation, under the cap, then add the Step 4 block and reload:

```text
/new
```

```text
/step 4
```

```text
Use two sub-agents in parallel: one counts the primes below 1,000,000, the other the primes below 2,000,000. Then compare the two counts.
```

Two `subagent` calls in one reply run at once; the answers are 78,498 and 148,933. The footer stays
low: the scripts and their output stayed in the sub-agents' windows.

## Step 5 · Memory

First show the gap:

```text
/new
```

```text
When is our deadline?
```

Add the Step 5 block and reload:

```text
/step 5
```

```text
Remember that our deadline is 12 December.
```

```text
!!cat memory.md
```

Then `/new` again and ask "When is our deadline?": 12 December, from the system prompt.

## If the endpoint is down

When `rhi status` shows `coursework` unavailable, or Pi reports `no_session`, `warming` or
`capacity_unavailable`, switch to the fallback: Mistral's API, on the model `GLM-5.3`, with the key
`MISTRAL_API_KEY` holds. Quit Pi with
Ctrl+D and start it again with the model as one more flag:

```sh
cd sessions/02-agent-harness/cursus/demos/harness && mise exec -- npm run --silent pi -- --model mistral/GLM-5.3
```

The last `--model` wins. Sub-agents start with the same flags, so they use the fallback too. The
conversation starts over; `scratch.ts` keeps its edits. Every step works the same on it. In Step 0
it says it cannot read the README instead of going silent, and its prime count is a confident
number, now and then the exact one, never computed.

## After class

Quit Pi with Ctrl+D, then reset as in [Before class](#before-class).

## If something breaks

- If Pi stops on `Model "rhi/coursework" not found`, `rhi` has no endpoint stored: run the login of
  the [setup](../../../../../../setup/session-02-agent-harness.md#3--log-in-to-the-course-endpoint).
- If Pi stops on `Model "mistral/GLM-5.3" not found`, `MISTRAL_API_KEY` is not set in that terminal:
  export it
  ([setup](../../../../../../setup/session-02-agent-harness.md#4--set-mistral_api_key-the-fallback)),
  then start Pi again.
- If a reload reports an error, `/step` with that step's name puts its code back in place.
- To run the finished harness:

  ```sh
  cd sessions/02-agent-harness/cursus/demos/harness && mise exec -- npm run --silent solution
  ```

`../../../../tests/lessons/harness.test.mjs` runs `solution.ts` and the two Step 3 blocks above in Pi
with a scripted model, without an API key. It checks that `/step`, in this runbook's order, builds
`solution.ts` from `scratch.ts`, and that the deck's commands match this runbook.
