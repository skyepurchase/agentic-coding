import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The research harness students extend: the plumbing every part relies on, never a part itself, whose
// eval its team writes. Pi runs with the flags of `npm run research` and a scripted model
// (scripted-model.ts), on a copy of research/, so no run lands in the repository.
const here = path.dirname(fileURLToPath(import.meta.url));
const session = path.resolve(here, '../..');
const demo = path.join(session, 'cursus/demos/harness');
const research = path.join(demo, 'research');
const cli = path.join(demo, 'node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js');
const scripted = path.join(here, 'scripted-model.ts');
const temporary = [];

before(() => {
  if (!existsSync(cli)) execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: demo, stdio: 'inherit' });
});

after(() => temporary.forEach(dir => rmSync(dir, { recursive: true, force: true })));

function tempDir() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'research-')));
  temporary.push(dir);
  return dir;
}

// A copy of research/ without its runs, next to the model's file and the scripts, sharing the installed Pi.
function copy() {
  const root = tempDir();
  cpSync(research, path.join(root, 'research'), { recursive: true, filter: source => path.basename(source) !== 'runs' });
  for (const file of ['backend.ts', 'package.json']) cpSync(path.join(demo, file), path.join(root, file));
  symlinkSync(path.join(demo, 'node_modules'), path.join(root, 'node_modules'));
  return path.join(root, 'research');
}

// The flags `npm run research` passes to Pi, with their relative paths made absolute against the copy.
function flags(dir) {
  const script = JSON.parse(readFileSync(path.join(demo, 'package.json'), 'utf8')).scripts.research;
  assert.match(script, /^cd research\/workspace && pi /);
  return [...script.slice('cd research/workspace && pi '.length).matchAll(/"([^"]*)"|(\S+)/g)]
    .map(m => m[1] ?? m[2])
    .map(flag => flag.startsWith('../') ? path.resolve(dir, 'workspace', flag) : flag);
}

// The caller's environment, without its own PARTS, and with the settings of Pi and rhi in
// temporary folders.
function environment(env = {}) {
  const { PARTS, ...rest } = process.env;
  return { ...rest, PI_CODING_AGENT_DIR: tempDir(), XDG_CONFIG_HOME: tempDir(), CODEX_HOME: tempDir(), ...env };
}

// One Pi run in print mode, in the copy's workspace, on the scripted model. Each prompt is one user turn.
function pi(dir, prompts, env = {}, extra = []) {
  const args = [cli, ...flags(dir), ...extra, '-e', scripted, '--model', 'scripted/model', '--print', ...prompts];
  const { status: code, stdout, stderr } = spawnSync(process.execPath, args, { cwd: path.join(dir, 'workspace'), env: environment(env), stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  return { code, stdout, stderr, last: stdout.trim().split('\n').at(-1) };
}

// The runs in a copy, oldest first: each its folder, its events and its brief.
function runs(dir) {
  const folder = path.join(dir, 'runs');
  if (!existsSync(folder)) return [];
  return readdirSync(folder).map(id => ({
    dir: path.join(folder, id),
    events: readFileSync(path.join(folder, id, 'trace.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line)),
    brief: readFileSync(path.join(folder, id, 'brief.md'), 'utf8'),
  })).sort((a, b) => a.events[0].time.localeCompare(b.events[0].time));
}

// Replaces a part's placeholder comment with code, in a copy.
function edit(dir, part, code) {
  const file = path.join(dir, 'parts', `${part}.ts`);
  writeFileSync(file, `import { Type } from "typebox";\n${readFileSync(file, 'utf8').replace(/^ {2}\/\/ .*$/m, code)}`);
}

test('as shipped, the harness is four tools, the citation line and a trace of every run', () => {
  const dir = copy();
  const call = 'CALL read_file {"path":"sources/swe-agent.md","source":"swe-agent","locator":"L5"}';
  const run = pi(dir, [call, 'ECHO']);
  assert.equal(run.code, 0, run.stderr);
  const seen = JSON.parse(run.last);
  assert.deepEqual(seen.tools, ['bash', 'read_file', 'write_file', 'subagent']);
  assert.match(seen.system, /cite the line that supports it as \[source Lline\]/);

  const [only] = runs(dir);
  assert.deepEqual(only.events.map(event => event.action), ['start', 'model', 'read_file', 'model', 'end', 'prompt', 'model', 'end']);
  for (const event of only.events) {
    assert.ok(event.run === only.events[0].run && /^[0-9a-f]{8}$/.test(event.version) && Number.isInteger(event.turn) && event.time && event.part, JSON.stringify(event));
  }
  const [start, model, tool, , end] = only.events;
  assert.deepEqual(start.details, { question: call, model: 'scripted/model', parts: ['sources', 'notebook', 'control', 'verify'], failed: [] });
  assert.equal(model.stop, 'toolUse');
  assert.deepEqual(Object.keys(model.usage), ['input', 'output', 'total', 'cost']);
  assert.deepEqual([tool.source, tool.locator, tool.check], ['swe-agent', 'L5', 'ok']);
  assert.match(tool.details.result, /^# SWE-agent/);
  assert.equal(end.stop, 'stop');
  assert.equal(only.brief, run.last, 'no part publishes, so the brief is the last reply');
});

// The result of one `bash` call in a copy, as its trace records it.
function shell(dir, command, extra = []) {
  const run = pi(dir, [`CALL bash ${JSON.stringify({ command })}`], {}, extra);
  assert.equal(run.code, 0, run.stderr);
  return runs(dir).at(-1).events.find(event => event.action === 'bash');
}

test('without its sandbox, the shell runs no command', () => {
  const dir = copy();
  const event = shell(dir, 'echo ran > ran.txt', ['--no-sandbox']);
  assert.equal(event.check, 'error');
  assert.match(event.details.result, /^Not run: the shell's sandbox is off\./);
  assert.equal(JSON.parse(event.details.args).command, 'echo ran > ran.txt', 'the trace keeps the model’s command');
  assert.ok(!existsSync(path.join(dir, 'workspace/ran.txt')));
});

test('in its sandbox, the shell reads and writes the workspace only, offline', () => {
  const dir = copy();
  const probe = shell(dir, 'echo $SANDBOX_RUNTIME');
  assert.equal(probe.check, 'ok', `The sandbox does not start here. Run setup/session-02-agent-harness.sh --check: it names what to install.\n${probe.details.result}`);

  const policy = readFileSync(path.join(dir, 'workspace/.pi/sandbox.json'), 'utf8');
  const event = shell(dir, [
    'head -1 sources/swe-agent.md',
    'echo kept > note.txt',
    'echo lost > ../outside.txt',
    'echo {} > .pi/sandbox.json || echo policy kept',
    `test -r '${here}/research.test.mjs' && echo repository seen || echo repository hidden`,
    '(echo > /dev/tcp/1.1.1.1/53) 2>/dev/null && echo online || echo offline',
  ].join('\n'));
  assert.equal(event.check, 'ok', event.details.result);
  const lines = event.details.result.split('\n');
  assert.equal(lines[0], '# SWE-agent: Agent-Computer Interfaces Enable Automated Software Engineering');
  // This repository is hidden when it sits in a home folder, as a clone usually does.
  const hidden = /^\/(home|Users)\//.test(here) ? ['repository hidden'] : [];
  for (const line of ['policy kept', ...hidden, 'offline']) assert.ok(lines.includes(line), event.details.result);
  assert.equal(readFileSync(path.join(dir, 'workspace/note.txt'), 'utf8'), 'kept\n');
  assert.ok(!existsSync(path.join(dir, 'outside.txt')));
  assert.equal(readFileSync(path.join(dir, 'workspace/.pi/sandbox.json'), 'utf8'), policy);
});

test('PARTS loads only the parts it names, and the version follows', () => {
  const dir = copy();
  edit(dir, 'sources', '  pi.registerTool({ name: "search", label: "Search", description: "Search the sources.", parameters: Type.Object({ query: Type.String() }), async execute() { return { content: [{ type: "text", text: "no hits" }], details: undefined }; } });');
  const tools = PARTS => JSON.parse(pi(dir, ['ECHO'], PARTS === undefined ? {} : { PARTS }).last).tools;
  assert.deepEqual([undefined, 'sources', 'verify,control', 'none'].map(parts => tools(parts).includes('search')), [true, true, false, false]);
  const starts = runs(dir).map(run => run.events[0]);
  assert.deepEqual(starts.map(event => event.details.parts), [['sources', 'notebook', 'control', 'verify'], ['sources'], ['verify', 'control'], []]);
  assert.equal(new Set(starts.map(event => event.version)).size, 4);

  // A part that fails to load is left out, and the run says why.
  writeFileSync(path.join(dir, 'parts/control.ts'), 'export default function () { throw new Error("not ready"); }\n');
  tools('sources,control');
  const { parts, failed } = runs(dir).at(-1).events[0].details;
  assert.deepEqual([parts, failed], [['sources'], ['control: not ready']]);
});

test('a part’s run.trace() and run.brief() land in the run', () => {
  const dir = copy();
  edit(dir, 'control', '  pi.registerTool({ name: "publish", label: "Publish", description: "Publish the brief.", parameters: Type.Object({ text: Type.String() }), async execute(_id, { text }) { run.trace({ part: "control", action: "publish", check: "accept", details: { id: run.id } }); run.brief(text); return { content: [{ type: "text", text: "published" }], details: undefined }; } });');
  const run = pi(dir, ['CALL publish {"text":"A brief [swe-agent L5]."}']);
  assert.equal(run.code, 0, run.stderr);
  const [only] = runs(dir);
  const event = only.events.find(each => each.action === 'publish');
  assert.deepEqual([event.part, event.check, event.details.id, event.run], ['control', 'accept', event.run, only.events[0].run]);
  assert.equal(only.brief, 'A brief [swe-agent L5].');
  assert.equal(run.last, 'RESULT published', 'the last reply is not the brief');
});

test('research:run asks the question in workspace/question.md', () => {
  const dir = copy();
  const out = execFileSync('npm', ['run', '--silent', 'research:run', '--', '-e', scripted, '--model', 'scripted/model'], { cwd: path.dirname(dir), env: environment(), encoding: 'utf8' });
  const [only] = runs(dir);
  assert.equal(only.events[0].details.question, readFileSync(path.join(dir, 'workspace/question.md'), 'utf8').trim());
  assert.equal(out.trim(), only.brief.trim());
});

test('each source names its title, authors, arXiv ID and licence before its text', () => {
  for (const name of readdirSync(path.join(research, 'workspace/sources'))) {
    const [title, provenance, blank, first] = readFileSync(path.join(research, 'workspace/sources', name), 'utf8').split('\n');
    assert.match(title, /^# \S/, name);
    assert.match(provenance, /^.+ · arXiv:\d{4}\.\d{4,5}(v\d+)? · abstract from arXiv's metadata, CC0 1\.0$/, name);
    assert.equal(blank, '', name);
    assert.ok(first, name);
  }
});

test('every command in the deck’s notes is in the guide', () => {
  const unescape = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const deck = readFileSync(path.join(session, 'cursus/02-research-harness.html'), 'utf8');
  const notes = [...deck.matchAll(/<pre id="[^"]+">([\s\S]*?)<\/pre>/g)].map(m => unescape(m[1]));
  const guide = readFileSync(path.join(research, 'README.md'), 'utf8');
  const blocks = [...guide.matchAll(/^```(?:sh|text)\n([\s\S]*?)\n```/gm)].map(m => m[1]);
  assert.ok(notes.length >= 2, `found ${notes.length} commands in the notes`);
  for (const note of notes) assert.ok(blocks.includes(note), `the guide has no block for: ${note}`);
});
