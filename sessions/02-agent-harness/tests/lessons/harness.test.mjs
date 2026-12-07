import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// The live build works without a model key: Pi starts with the flags of `npm run pi` and a scripted
// model (scripted-model.ts), and each part of solution.ts, and each Step 3 block of the runbook, does
// what its step on the deck says. The deck's notes give the same commands and prompts as the runbook.
const here = path.dirname(fileURLToPath(import.meta.url));
const session = path.resolve(here, '../..');
const demo = path.join(session, 'cursus/demos/harness');
const build = path.join(demo, 'live-build');
const cli = path.join(demo, 'node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js');
const scripted = path.join(here, 'scripted-model.ts');
const solution = readFileSync(path.join(build, 'solution.ts'), 'utf8');
const runbook = readFileSync(path.join(build, 'README.md'), 'utf8');
const temporary = [];

before(() => {
  if (!existsSync(cli)) execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: demo, stdio: 'inherit' });
});

after(() => temporary.forEach(dir => rmSync(dir, { recursive: true, force: true })));

function tempDir() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'harness-')));
  temporary.push(dir);
  return dir;
}

function workspace() {
  const dir = tempDir();
  cpSync(path.join(build, 'workspace/README.md'), path.join(dir, 'README.md'));
  return dir;
}

// The flags `npm run pi` passes to Pi, read from package.json, with its relative paths made absolute.
function flags() {
  const script = JSON.parse(readFileSync(path.join(demo, 'package.json'), 'utf8')).scripts.harness;
  assert.match(script, /^cd live-build\/workspace && pi /);
  return [...script.slice('cd live-build/workspace && pi '.length).matchAll(/"([^"]*)"|(\S+)/g)]
    .map(m => m[1] ?? m[2])
    .map(flag => flag.startsWith('../') ? path.resolve(build, 'workspace', flag) : flag);
}

// The fenced code blocks of `text` in `language` (a regex alternation), without their indent.
function codeBlocks(text, language) {
  return [...text.matchAll(new RegExp(`^( *)\`\`\`(?:${language})\n([\\s\\S]*?)\n\\1\`\`\``, 'gm'))]
    .map(m => m[2].replace(new RegExp(`^${m[1]}`, 'gm'), ''));
}

const runbookSection = heading => runbook.split(/^## /m).find(part => part.startsWith(heading));

// solution.ts with its Step 3 block replaced, as the instructor types it live.
function withStep3(block) {
  const start = solution.indexOf('  // Step 3');
  const end = solution.indexOf('  // Step 4');
  assert.ok(start > 0 && end > start, 'solution.ts marks Step 3 and Step 4');
  const file = path.join(tempDir(), 'step3.ts');
  writeFileSync(file, `${solution.slice(0, start)}${block}\n\n${solution.slice(end)}`);
  return file;
}

// One Pi run in print mode. Prompts go on the command line; `stdin` is read as the only prompt, which
// keeps it out of the flags a sub-agent copies.
function pi(cwd, extension, { prompts = [], stdin = '', model = ['-e', scripted, '--model', 'scripted/model'], env = {} } = {}) {
  return new Promise(resolve => {
    const args = [cli, ...flags(), ...model, '-e', extension];
    if (prompts.length) args.push('--print', ...prompts);
    const child = spawn(process.execPath, args, {
      cwd, env: { ...process.env, PI_CODING_AGENT_DIR: tempDir(), XDG_CONFIG_HOME: tempDir(), CODEX_HOME: tempDir(), ...env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('close', code => resolve({ code, stdout, stderr }));
    child.stdin.end(stdin);
  });
}

async function echo(cwd, extension, history = []) {
  const run = await pi(cwd, extension, { prompts: [...history, 'ECHO'] });
  assert.equal(run.code, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split('\n').at(-1));
}

// One Pi session in RPC mode, as `npm run pi` runs it but with the scripted model, to type commands
// into one after the other. `prompt` resolves once a command is handled or a run has settled;
// `notices` collects what the extensions notify.
function rpc(cwd, extensions) {
  const child = spawn(process.execPath, [cli, ...flags(), '-e', scripted, '--model', 'scripted/model', ...extensions.flatMap(file => ['-e', file]), '--mode', 'rpc'], {
    cwd, env: { ...process.env, PI_CODING_AGENT_DIR: tempDir(), XDG_CONFIG_HOME: tempDir(), CODEX_HOME: tempDir() },
  });
  const notices = [];
  const pending = new Map();
  let settled = () => {};
  let stderr = '';
  let ids = 0;
  child.stderr.on('data', chunk => { stderr += chunk; });
  createInterface({ input: child.stdout }).on('line', line => {
    const record = JSON.parse(line);
    if (record.type === 'extension_ui_request' && record.method === 'notify') notices.push({ type: record.notifyType, message: record.message });
    if (record.type === 'response') pending.get(record.id)?.(record);
    if (record.type === 'agent_settled') settled();
  });
  const exited = new Promise(resolve => child.on('close', code => {
    pending.forEach(resolve => resolve({ success: false, error: `Pi exited (${code}): ${stderr}` }));
    settled();
    resolve(code);
  }));
  const send = command => new Promise(resolve => {
    const id = `c${++ids}`;
    pending.set(id, resolve);
    child.stdin.write(`${JSON.stringify({ id, ...command })}\n`);
  });
  const session = {
    notices,
    async prompt(message) {
      const run = new Promise(resolve => { settled = resolve; });
      const response = await send({ type: 'prompt', message });
      assert.ok(response.success, response.error);
      if (response.data.disposition !== 'handled') await run;
    },
    async echo() {
      await session.prompt('ECHO');
      return JSON.parse((await send({ type: 'get_last_assistant_text' })).data.text);
    },
    close: () => { child.stdin.end(); return exited; },
  };
  return session;
}

test('backend.ts sends the build to the address `rhi login` stored, with the key `rhi token` prints', async () => {
  const requests = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      requests.push({ url: request.url, authorization: request.headers.authorization, body: JSON.parse(body) });
      const chunk = data => response.write(`data: ${JSON.stringify(data)}\n\n`);
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      chunk({ id: 'c', object: 'chat.completion.chunk', model: 'coursework', choices: [{ index: 0, delta: { role: 'assistant', content: 'pong' }, finish_reason: null }] });
      chunk({ id: 'c', object: 'chat.completion.chunk', model: 'coursework', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
      response.end('data: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const config = tempDir();
    mkdirSync(path.join(config, 'rhi'));
    writeFileSync(path.join(config, 'rhi/config.json'), JSON.stringify({ endpoint: `http://127.0.0.1:${server.address().port}` }));
    const bin = tempDir();
    writeFileSync(path.join(bin, 'rhi'), '#!/bin/sh\n[ "$1" = token ] && echo rhi_test_key\n', { mode: 0o755 });

    const run = await pi(workspace(), path.join(build, 'scratch.ts'), {
      prompts: ['ping'], model: [], env: { XDG_CONFIG_HOME: config, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
    });
    assert.equal(run.code, 0, run.stderr);
    assert.equal(run.stdout.trim(), 'pong');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, '/v1/chat/completions');
    assert.equal(requests[0].authorization, 'Bearer rhi_test_key');
    assert.equal(requests[0].body.model, 'coursework');
  } finally {
    server.close();
  }
});

test('backend.ts runs the fallback on Mistral\'s API, with the key `MISTRAL_API_KEY` holds', async () => {
  const requests = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      requests.push({ url: request.url, authorization: request.headers.authorization, body: JSON.parse(body) });
      const chunk = data => response.write(`data: ${JSON.stringify(data)}\n\n`);
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      chunk({ id: 'c', object: 'chat.completion.chunk', model: 'GLM-5.3', choices: [{ index: 0, delta: { role: 'assistant', content: 'pong' }, finish_reason: null }] });
      chunk({ id: 'c', object: 'chat.completion.chunk', model: 'GLM-5.3', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
      response.end('data: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    // One run of the fallback command on the key `MISTRAL_API_KEY` holds. Pi's settings send
    // mistral to the stub server, over SSE.
    const run = async key => {
      const agent = tempDir();
      writeFileSync(path.join(agent, 'models.json'), JSON.stringify({ providers: { mistral: { baseUrl: `http://127.0.0.1:${server.address().port}` } } }));
      return pi(workspace(), path.join(build, 'scratch.ts'), {
        prompts: ['ping'], model: ['--model', 'mistral/GLM-5.3'],
        env: { MISTRAL_API_KEY: key, PI_CODING_AGENT_DIR: agent },
      });
    };

    // With a key: Pi sends it as the bearer token, and asks for the model `GLM-5.3`.
    const result = await run('mistral_test_key');
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'pong');
    assert.deepEqual(requests.at(-1), { url: '/chat/completions', authorization: 'Bearer mistral_test_key', body: { model: 'GLM-5.3' } });

    // Without one: the fallback is absent, and Pi cannot start on it.
    assert.notEqual((await run(undefined)).code, 0);
    assert.equal(requests.length, 1);
  } finally {
    server.close();
  }
});

test('scratch.ts starts as the model alone, with every import the steps use', async () => {
  const imports = text => text.split('\n').filter(line => line.startsWith('import '));
  assert.deepEqual(imports(readFileSync(path.join(build, 'scratch.ts'), 'utf8')), imports(solution));
  const seen = await echo(workspace(), path.join(build, 'scratch.ts'));
  assert.deepEqual(seen.tools, []);
  assert.match(seen.system, /^You are a research assistant\. Be concise\./);
  assert.deepEqual(seen.messages, [['user', 'ECHO']]);
});

test('Step 1: read_file and write_file work in the folder Pi runs in', async () => {
  const dir = workspace();
  const run = await pi(dir, path.join(build, 'solution.ts'), {
    prompts: ['CALL write_file {"path":"notes.md","content":"hello"}', 'CALL read_file {"path":"README.md"}'],
  });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(readFileSync(path.join(dir, 'notes.md'), 'utf8'), 'hello');
  assert.match(run.stdout, /RESULT # Prime counts/);
});

test('Step 2: shell runs a command there and returns its output', async () => {
  const dir = workspace();
  const run = await pi(dir, path.join(build, 'solution.ts'), { prompts: ['CALL shell {"command":"pwd; echo $((6*7))"}'] });
  assert.equal(run.code, 0, run.stderr);
  assert.ok(run.stdout.includes(`exit code 0\n${dir}\n42`), run.stdout);
});

test('Step 3: the runbook’s overflow prompt is over the cap on its own', () => {
  const [, n] = runbook.match(/^Print the primes below ([\d,]+)\.$/m);
  const limit = Number(solution.match(/const LIMIT = ([\d_]+);/)[1].replace(/_/g, ''));
  const below = Number(n.replace(/,/g, ''));
  const sieve = new Uint8Array(below).fill(1, 2);
  for (let i = 2; i * i < below; i++) if (sieve[i]) for (let j = i * i; j < below; j += i) sieve[j] = 0;
  const output = [...sieve.keys()].filter(i => sieve[i]).join('\n');
  assert.ok(output.length / 4 > limit, `the primes below ${n} are about ${Math.round(output.length / 4)} tokens`);
});

test('Step 3: under the cap the history is sent as is; over it, fail, drop and summarize', async () => {
  const [fail, drop] = codeBlocks(runbookSection('Step 3'), 'ts');
  assert.ok(fail.includes('ctx.abort()') && drop.includes('messages.slice(last)'), 'the runbook gives the fail and drop blocks');
  const fact = 'Our deadline is 12 December.';
  const long = 'CALL shell {"command":"seq 1 3000"}';

  const seen = await echo(workspace(), path.join(build, 'solution.ts'), [fact]);
  assert.deepEqual(seen.messages, [['user', fact], ['assistant', `OK ${fact}`], ['user', 'ECHO']]);

  const failed = await pi(workspace(), withStep3(fail), { prompts: [fact, long, 'ECHO'] });
  assert.notEqual(failed.code, 0);
  assert.match(failed.stdout + failed.stderr, /aborted/i);

  // Over the cap in the middle of a tool call, then on the next question. The scripted model, like
  // OpenAI, rejects a tool result sent without its tool call, so each run passing shows the cut keeps them together.
  const dropped = await echo(workspace(), withStep3(drop), [fact, long]);
  assert.deepEqual(dropped.messages, [['user', 'ECHO']]);

  const summarized = await echo(workspace(), path.join(build, 'solution.ts'), [fact, long]);
  assert.deepEqual(summarized.messages, [['user', `Summary of the conversation so far:\nSUMMARY ${fact}`], ['user', 'ECHO']]);
});

test('Step 4: a sub-agent is a fresh Pi with one task and no subagent tool, and two run at once', async () => {
  const dir = workspace();
  const child = await pi(dir, path.join(build, 'solution.ts'), { stdin: 'CALL subagent {"task":"ECHO"}' });
  assert.equal(child.code, 0, child.stderr);
  const seen = JSON.parse(child.stdout.trim().slice('RESULT '.length));
  assert.deepEqual(seen.messages, [['user', 'ECHO']]);
  assert.ok(seen.tools.includes('shell') && !seen.tools.includes('subagent'), seen.tools.join(', '));
  assert.match(seen.system, /Do this one task and report back briefly\./);

  // Each sub-agent waits for the other to start: both see each other only if they run at the same time.
  const task = (me, other) => JSON.stringify({ task: `CALL shell ${JSON.stringify({
    command: `touch ${me}; for i in $(seq 100); do [ -f ${other} ] && break; sleep 0.1; done; [ -f ${other} ] && echo ${me} saw ${other}`,
  })}` });
  const both = await pi(dir, path.join(build, 'solution.ts'), { stdin: `CALL subagent ${task('one', 'two')} ;; subagent ${task('two', 'one')}` });
  assert.equal(both.code, 0, both.stderr);
  assert.match(both.stdout, /one saw two[\s\S]*\|[\s\S]*two saw one/);
});

test('Step 5: remember writes memory.md, and the next session’s system prompt carries it', async () => {
  const dir = workspace();
  const run = await pi(dir, path.join(build, 'solution.ts'), { prompts: ['CALL remember {"fact":"Our deadline is 12 December."}'] });
  assert.equal(run.code, 0, run.stderr);
  assert.equal(readFileSync(path.join(dir, 'memory.md'), 'utf8'), '- Our deadline is 12 December.\n');
  const seen = await echo(dir, path.join(build, 'solution.ts'));
  assert.match(seen.system, /What you remember from earlier sessions:\n- Our deadline is 12 December\./);
});

test('/step puts each step’s code in scratch.ts, in the runbook’s order, and reloads Pi', async () => {
  // `npm run pi` loads scratch.ts and the presenter's extension; the copies here read and write only this folder.
  const script = JSON.parse(readFileSync(path.join(demo, 'package.json'), 'utf8')).scripts.pi;
  const loaded = [...script.matchAll(/-e \.\.\/(\S+)/g)].map(m => m[1]);
  assert.ok(loaded.includes('scratch.ts') && loaded.length > 1, script);
  const dir = tempDir();
  for (const name of [...loaded, 'solution.ts', 'README.md']) cpSync(path.join(build, name), path.join(dir, name));
  const scratch = path.join(dir, 'scratch.ts');
  const read = () => readFileSync(scratch, 'utf8');
  const start = read();
  const [fail, drop] = codeBlocks(runbookSection('Step 3'), 'ts');

  const session = rpc(workspace(), loaded.map(name => path.join(dir, name)));
  try {
    await session.prompt('/step 6');
    assert.equal(read(), start);
    assert.equal(session.notices.at(-1)?.type, 'error');
    assert.match(session.notices.at(-1).message, /3-fail, 3-drop/);

    // Each reload keeps the conversation and loads the new code: the next request carries the new tools.
    await session.prompt('/step 1');
    await session.prompt('/step 2');
    const seen = await session.echo();
    assert.deepEqual(seen.tools, ['read_file', 'write_file', 'shell']);
    assert.deepEqual(seen.messages, [['user', 'ECHO']]);

    await session.prompt('/step 3-fail');
    assert.ok(read().includes(fail), read());
    await session.prompt('/step 3-drop');
    assert.ok(read().includes(drop) && !read().includes(fail), read());
    for (const step of ['3', '4', '5']) await session.prompt(`/step ${step}`);
    assert.equal(read(), solution);
    const all = await session.echo();
    assert.deepEqual(all.tools, ['read_file', 'write_file', 'shell', 'subagent', 'remember']);
    assert.equal(all.messages.length, 3);

    // Code typed without a `// Step` comment above it stays where it is.
    writeFileSync(scratch, start.replace('{\n}', '{\n  const typed = "by hand";\n}'));
    await session.prompt('/step 2');
    assert.match(read(), /\{\n {2}const typed = "by hand";\n\n {2}\/\/ Step 2 /);
  } finally {
    await session.close();
  }
});

test('the deck’s notes give the runbook’s commands and prompts', () => {
  const unescape = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const deck = readFileSync(path.join(session, 'cursus/01-harness.html'), 'utf8');
  const notes = [...deck.matchAll(/<pre id="[^"]+">([\s\S]*?)<\/pre>/g)].map(m => unescape(m[1]));
  const blocks = new Set(codeBlocks(runbook, 'sh|text'));
  assert.ok(notes.length >= 15, `found ${notes.length} commands in the notes`);
  for (const line of notes) assert.ok(blocks.has(line), `the runbook has no block for: ${line}`);
});
