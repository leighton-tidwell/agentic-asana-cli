import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');

async function runCli(args: string[]) {
  const home = await mkdtemp(join(tmpdir(), 'asn-excess-'));
  try {
    return spawnSync(
      process.execPath,
      ['--import', 'tsx', 'src/main.ts', ...args],
      {
        cwd: root,
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: home,
          XDG_CONFIG_HOME: home,
          ASANA_PAT: '',
        },
      },
    );
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

test('too many arguments reports the count without echoing the values', async () => {
  const secret = 'pat-sensitive-extra-argument';
  for (const args of [
    ['tasks', 'get-task', '123', secret],
    ['tasks', 'get-task', '123', secret, 'second. extra'],
    ['schema', 'tasks', 'get-task', secret],
    ['workspace', 'list', secret],
    ['auth', 'login', secret],
  ]) {
    const run = await runCli(args);
    assert.equal(run.status, 1, run.stderr);
    assert.equal(`${run.stdout}${run.stderr}`.includes(secret), false);
    assert.match(
      run.stderr,
      /^error: too many arguments for '[\w-]+'\. Expected \d+ arguments? but got \d+\.\n$/,
    );
  }
});

test('other commander errors are not altered', async () => {
  const run = await runCli(['--bogus-flag']);
  assert.equal(run.status, 1);
  assert.equal(run.stderr, "error: unknown option '--bogus-flag'\n");
});
