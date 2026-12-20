import { readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';

const files = readdirSync(new URL('../tests/', import.meta.url))
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => new URL(`../tests/${name}`, import.meta.url).pathname);
const timeoutMs = Number.parseInt(process.env.MEK_TEST_TIMEOUT_MS || '120000', 10);
const child = spawn(process.execPath, ['--test-timeout=60000', '--test', ...files], {
  stdio: 'inherit',
  detached: process.platform !== 'win32',
});
let timedOut = false;
const stopGroup = (signal) => {
  if (process.platform === 'win32') {
    child.kill(signal);
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
};
const timer = setTimeout(() => {
  timedOut = true;
  stopGroup('SIGTERM');
  setTimeout(() => stopGroup('SIGKILL'), 3000).unref();
}, Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 120000);
timer.unref();
child.once('error', (error) => {
  clearTimeout(timer);
  console.error(`[test-runner] ${error.message}`);
  process.exitCode = 1;
});
child.once('close', (code, signal) => {
  clearTimeout(timer);
  if (timedOut) {
    console.error(`[test-runner] timed out after ${timeoutMs}ms and terminated the test process group`);
    process.exitCode = 124;
  } else if (signal) {
    process.exitCode = 1;
  } else {
    process.exitCode = code ?? 1;
  }
});
