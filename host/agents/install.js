import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, rm, rename, chmod, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { executable, codexExecutable } from './executable.js';
import { badRequest } from '../helpers.js';

const run = promisify(execFile);
// Only host-defined packages and fixed flags. Never take a shell command,
// package name, registry or destination from the browser.
const recipes = {
  codex: ['codex', '@openai/codex'],
  claude: ['claude', '@anthropic-ai/claude-code'],
  agy: ['agy'],
  opencode: ['opencode', 'opencode-ai'],
  gemini: ['gemini', '@google/gemini-cli'],
  pi: ['pi-acp', 'pi-acp', '@earendil-works/pi-coding-agent'],
};
export function managedBin(dir, id) {
  return join(dir, 'cli', id, 'node_modules', '.bin', recipes[id][0]);
}
export function findAgent(dir, id, cmd) {
  if (id === 'grok') {
    if (cmd && cmd !== 'grok') return executable(cmd);
    return (
      executable('grok') ||
      executable(join(homedir(), '.local/bin/grok')) ||
      executable(join(homedir(), '.grok/bin/grok'))
    );
  }
  if (!Object.hasOwn(recipes, id)) return executable(cmd);
  const override = cmd && cmd !== recipes[id][0];
  const user = id === 'codex' ? codexExecutable(cmd) : executable(cmd || recipes[id][0]);
  if (user && executable(user)) return user;
  if (!override) {
    if (id === 'agy' && executable(join(homedir(), '.gemini/bin/agy'))) return join(homedir(), '.gemini/bin/agy');
    if (id === 'opencode' && executable(join(homedir(), '.opencode/bin/opencode')))
      return join(homedir(), '.opencode/bin/opencode');
  }
  return executable(managedBin(dir, id));
}
async function downloadAgy(cwd) {
  const platform = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  if (!platform || process.platform !== 'linux') throw new Error('unsupported');
  const base = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/linux_';
  const curl = async (args) =>
    run('curl', ['--proto', '=https', '-fsS', '--max-time', '150', ...args], { cwd, timeout: 155000 });
  const { stdout } = await curl([base + platform + '.json']);
  const { url, sha512 } = JSON.parse(stdout);
  if (
    !/^https:\/\/storage\.googleapis\.com\/antigravity-public\/antigravity-cli\/[a-zA-Z0-9./_-]+\.tar\.gz$/.test(
      url,
    ) ||
    !/^([a-f0-9]{128})$/.test(sha512)
  )
    throw new Error('manifest');
  await curl(['-o', 'package.tgz', url]);
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(join(cwd, 'package.tgz'))) hash.update(chunk);
  if (hash.digest('hex') !== sha512) throw new Error('checksum');
  await run('tar', ['-xzf', 'package.tgz', 'antigravity'], { cwd, timeout: 30000 });
  const bin = join(cwd, 'node_modules/.bin');
  await mkdir(bin, { recursive: true });
  await rename(join(cwd, 'antigravity'), join(bin, 'agy'));
  await chmod(join(bin, 'agy'), 0o700);
  await rm(join(cwd, 'package.tgz'));
}
export async function installCli(dir, id) {
  if (!Object.hasOwn(recipes, id)) throw badRequest('没有此安装方式');
  const root = join(dir, 'cli');
  await mkdir(root, { mode: 0o700, recursive: true });
  const cwd = await mkdtemp(join(root, '.install-'));
  try {
    const [command, ...packages] = recipes[id];
    if (id === 'agy') await downloadAgy(cwd);
    else {
      await writeFile(join(cwd, 'package.json'), '{"private":true}');
      await run(
        'npm',
        [
          'install',
          '--prefix',
          cwd,
          '--registry=https://registry.npmjs.org',
          '--ignore-scripts',
          '--no-audit',
          '--no-fund',
          '--fetch-retries=1',
          ...packages.map((name) => name + '@latest'),
        ],
        { cwd, timeout: 240000 },
      );
      // Only these two top-level packages link their platform binary after install.
      if (id === 'claude' || id === 'opencode')
        await run('npm', ['rebuild', packages[0], '--no-audit', '--no-fund'], { cwd, timeout: 60000 });
    }
    const bin = join(cwd, 'node_modules/.bin', command);
    if (!executable(bin)) throw new Error('missing executable');
    if (id !== 'pi') await run(bin, ['--version'], { cwd, timeout: 25000 });
    else await run(join(cwd, 'node_modules/.bin/pi'), ['--version'], { cwd, timeout: 25000 });
    await rename(cwd, join(root, id));
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export function setupInstaller(handlers, dir, registry, config) {
  const jobs = new Map();
  const tickets = new Map();
  function info(id) {
    const grok = id === 'grok' && !config.acpAgents?.some((agent) => agent?.id === id);
    if (!grok && !Object.hasOwn(recipes, id)) return {};
    const path = findAgent(
      dir,
      id,
      id === 'codex' ? config.codexBin || process.env.CODEX_BIN : config.agents?.[id]?.command,
    );
    const job = jobs.get(id);
    const managed = !grok && path === managedBin(dir, id);
    const loginPath =
      id === 'pi' ? (managed ? join(dir, 'cli/pi/node_modules/.bin/pi') : executable('pi') || 'pi') : path;
    const args = { grok: ' login', codex: ' login', claude: '', agy: ' login', gemini: '', opencode: ' auth login', pi: '' };
    return {
      path,
      managed,
      login: loginPath
        ? (/^[a-zA-Z0-9_./-]+$/.test(loginPath) ? loginPath : "'" + loginPath.replaceAll("'", "'\\''") + "'") +
          args[id]
        : null,
      job,
      installable: !grok && !path && config.allowAgentInstall !== false && process.platform === 'linux',
      source: grok
        ? 'Grok CLI（宿主安装）'
        : id === 'agy'
          ? 'Google Antigravity（SHA-512 校验）'
          : 'npm · ' + recipes[id].slice(1).join(' + '),
    };
  }
  handlers['agents.catalog'] = () => registry.catalog().map((row) => ({ ...row, ...info(row.id) }));
  handlers['agents.install.prepare'] = ({ agentId }) => {
    registry.get(agentId);
    const meta = info(agentId);
    if (!meta.installable || meta.job?.running) throw badRequest('已安装、正在安装或宿主不允许安装');
    const key = randomUUID();
    tickets.set(agentId, { key, expires: Date.now() + 60000 });
    return { key, source: meta.source };
  };
  handlers['agents.install'] = ({ agentId, key }) => {
    const ticket = tickets.get(agentId);
    if (
      !ticket ||
      ticket.key !== key ||
      ticket.expires < Date.now() ||
      !info(agentId).installable ||
      jobs.get(agentId)?.running
    )
      throw badRequest('请重新确认安装');
    tickets.delete(agentId);
    jobs.set(agentId, { running: true });
    void installCli(dir, agentId)
      .then(async () => {
        jobs.set(agentId, { running: false });
        if (agentId === 'codex') await handlers.restart();
      })
      .catch(() =>
        jobs.set(agentId, { running: false, error: '安装或启动失败，请检查网络、磁盘、npm 和命令路径后重试' }),
      );
    return { running: true };
  };
}
