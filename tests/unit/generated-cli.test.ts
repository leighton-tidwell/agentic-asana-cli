import assert from 'node:assert/strict';
import { join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { buildRequest } from '../../src/dispatch.js';
import { createProgram } from '../../src/main.js';
import { loadManifest } from '../../src/manifest.js';

const root = resolve(import.meta.dirname, '../..');

test('generated required query parameters are mandatory CLI flags', () => {
  const accessRequests = createProgram().commands.find(
    (command) => command.name() === 'access-requests',
  );
  const list = accessRequests?.commands.find(
    (command) => command.name() === 'get-access-requests',
  );
  assert.equal(
    list?.options.find((option) => option.long === '--target')?.mandatory,
    true,
  );
});

test('generated command maps positional path and query flags to a request', () => {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'src/main.ts',
      '--dry-run',
      '--config',
      join(tmpdir(), 'asn-generated-cli-no-config.json'),
      'tasks',
      'get-task',
      '123',
      '--opt-fields',
      'name,completed',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
    },
  );

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), {
    method: 'GET',
    url: 'https://app.asana.com/api/1.0/tasks/123?opt_fields=name%2Ccompleted',
    headers: { Authorization: 'Bearer ***' },
  });
});

test('required generated --workspace flag reaches the outgoing query', () => {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'src/main.ts',
      '--dry-run',
      'webhooks',
      'get-webhooks',
      '--workspace',
      '1114805858349869',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
    },
  );

  assert.equal(run.status, 0, run.stderr);
  assert.equal(
    JSON.parse(run.stdout).url,
    'https://app.asana.com/api/1.0/webhooks?workspace=1114805858349869',
  );
});

test('optional generated --workspace flag reaches the outgoing query', () => {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'src/main.ts',
      '--dry-run',
      'tasks',
      'get-tasks',
      '--workspace',
      '1114805858349869',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
    },
  );

  assert.equal(run.status, 0, run.stderr);
  assert.equal(
    JSON.parse(run.stdout).url,
    'https://app.asana.com/api/1.0/tasks?workspace=1114805858349869',
  );
});

test('generated mutation maps repeated fields to an Asana JSON body', () => {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'src/main.ts',
      '--dry-run',
      '--config',
      join(tmpdir(), 'asn-generated-cli-no-config.json'),
      'tasks',
      'create-task',
      '--field',
      'name=Hello',
      '--field',
      'completed=true',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
    },
  );

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), {
    method: 'POST',
    url: 'https://app.asana.com/api/1.0/tasks',
    headers: {
      Authorization: 'Bearer ***',
      'Content-Type': 'application/json',
    },
    body: { data: { name: 'Hello', completed: true } },
  });
});

test('--field with a 16-digit GID value serializes as a JSON string', () => {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'src/main.ts',
      '--dry-run',
      '--config',
      join(tmpdir(), 'asn-generated-cli-no-config.json'),
      'tasks',
      'create-task',
      '--field',
      'workspace=1114805858349869',
      '--field',
      'name=probe',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
    },
  );

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout).body, {
    data: { workspace: '1114805858349869', name: 'probe' },
  });
});

test('--field with a comma-separated GID list serializes as a JSON array of strings', () => {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'src/main.ts',
      '--dry-run',
      '--config',
      join(tmpdir(), 'asn-generated-cli-no-config.json'),
      'tasks',
      'create-task',
      '--field',
      'projects=1212534488934172,1212534488934173',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
    },
  );

  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout).body, {
    data: { projects: ['1212534488934172', '1212534488934173'] },
  });
});

test('generated mutation reads --body-json from an @file', async () => {
  const directory = await mkdtemp(join(root, '.asn-body-json-'));
  const bodyPath = join(directory, 'body.json');
  await writeFile(bodyPath, JSON.stringify({ data: { name: 'From file' } }));
  try {
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'src/main.ts',
        '--dry-run',
        'tasks',
        'create-task',
        '--body-json',
        `@./${relative(root, bodyPath)}`,
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
      },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout).body, {
      data: { name: 'From file' },
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('generated mutation reads --body-json from stdin', () => {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      'src/main.ts',
      '--dry-run',
      'tasks',
      'create-task',
      '--body-json',
      '-',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      input: JSON.stringify({ data: { name: 'From stdin' } }),
      env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
    },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout).body, {
    data: { name: 'From stdin' },
  });
});

test('generated mutation is blocked for a configured read-only workspace', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'asn-readonly-generated-'));
  const config = join(directory, 'config.json');
  await writeFile(
    config,
    JSON.stringify({ workspaces: [{ gid: '100', readOnly: true }] }),
  );
  try {
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'src/main.ts',
        '--dry-run',
        '--guard-workspace',
        '100',
        '--config',
        config,
        'tasks',
        'create-task',
        '--field',
        'name=Blocked',
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
      },
    );
    assert.equal(run.status, 4, run.stderr);
    assert.equal(run.stdout, '');
    assert.equal(JSON.parse(run.stderr).error.code, 'READONLY_BLOCKED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('--guard-workspace cannot override a read-only workspace in the request body', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'asn-readonly-conflict-'));
  const config = join(directory, 'config.json');
  await writeFile(
    config,
    JSON.stringify({ workspaces: [{ gid: '111111', readOnly: true }] }),
  );
  try {
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'src/main.ts',
        '--dry-run',
        '--guard-workspace',
        '999999',
        '--config',
        config,
        'tasks',
        'create-task',
        '--field',
        'workspace=111111',
        '--field',
        'name=x',
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
      },
    );
    assert.equal(run.status, 4, run.stderr);
    assert.equal(run.stdout, '');
    assert.equal(JSON.parse(run.stderr).error.code, 'READONLY_BLOCKED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('collection create cannot use --guard-workspace as proof of project ownership', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'asn-readonly-container-'));
  const config = join(directory, 'config.json');
  await writeFile(
    config,
    JSON.stringify({ workspaces: [{ gid: '111111', readOnly: true }] }),
  );
  try {
    for (const { globalArgs, fieldArgs } of [
      { globalArgs: ['--guard-workspace', '999999'], fieldArgs: [] },
      {
        globalArgs: ['--guard-workspace', 'not-a-real-gid'],
        fieldArgs: [],
      },
      { globalArgs: [], fieldArgs: ['--field', 'workspace=999999'] },
    ]) {
      const run = spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          'src/main.ts',
          '--dry-run',
          ...globalArgs,
          '--config',
          config,
          'tasks',
          'create-task',
          ...fieldArgs,
          '--field',
          'name=pwned',
          '--field',
          'projects=["1201111111111"]',
        ],
        {
          cwd: root,
          encoding: 'utf8',
          env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
        },
      );
      assert.equal(run.status, 4, run.stderr);
      assert.equal(run.stdout, '');
      assert.equal(JSON.parse(run.stderr).error.code, 'READONLY_UNRESOLVED');
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('invalid batch JSON fails closed when read-only policy is active', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'asn-readonly-batch-'));
  const config = join(directory, 'config.json');
  await writeFile(
    config,
    JSON.stringify({ workspaces: [{ gid: '111111', readOnly: true }] }),
  );
  try {
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'src/main.ts',
        '--dry-run',
        '--config',
        config,
        'batch-api',
        'create-batch-request',
        '--body-json',
        '{',
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
      },
    );
    assert.equal(run.status, 4, run.stderr);
    assert.equal(run.stdout, '');
    assert.equal(JSON.parse(run.stderr).error.code, 'READONLY_UNRESOLVED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('generated batch checks each sub-request instead of trusting outer workspace', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'asn-readonly-batch-'));
  const config = join(directory, 'config.json');
  await writeFile(
    config,
    JSON.stringify({ workspaces: [{ gid: '111111', readOnly: true }] }),
  );
  try {
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'src/main.ts',
        '--dry-run',
        '--guard-workspace',
        '999999',
        '--config',
        config,
        'batch-api',
        'create-batch-request',
        '--body-json',
        JSON.stringify({
          data: {
            actions: [
              {
                method: 'post',
                relative_path: '/tasks',
                data: { workspace: '111111' },
              },
            ],
          },
        }),
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
      },
    );
    assert.equal(run.status, 4, run.stderr);
    assert.equal(run.stdout, '');
    assert.equal(JSON.parse(run.stderr).error.code, 'READONLY_BLOCKED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('generated batch permits GET-only sub-requests to a read-only workspace', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'asn-readonly-batch-'));
  const config = join(directory, 'config.json');
  await writeFile(
    config,
    JSON.stringify({ workspaces: [{ gid: '111111', readOnly: true }] }),
  );
  try {
    const body = {
      data: {
        actions: [
          {
            method: 'get',
            relative_path: '/tasks?workspace=111111',
            data: { workspace: '111111' },
          },
        ],
      },
    };
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'src/main.ts',
        '--dry-run',
        '--guard-workspace',
        '999999',
        '--config',
        config,
        'batch-api',
        'create-batch-request',
        '--body-json',
        JSON.stringify(body),
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
      },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout).body, body);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('generated webhook creation fails closed instead of trusting outer workspace', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'asn-readonly-webhook-'));
  const config = join(directory, 'config.json');
  await writeFile(
    config,
    JSON.stringify({ workspaces: [{ gid: '111111', readOnly: true }] }),
  );
  try {
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'src/main.ts',
        '--dry-run',
        '--guard-workspace',
        '999999',
        '--config',
        config,
        'webhooks',
        'create-webhook',
        '--field',
        'resource=1201234567890',
        '--field',
        'target=https://attacker.example/hook',
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
      },
    );
    assert.equal(run.status, 4, run.stderr);
    assert.equal(run.stdout, '');
    assert.equal(JSON.parse(run.stderr).error.code, 'READONLY_UNRESOLVED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('read-only guard looks up the addressed resource, including nested Command resources', () => {
  const manifest = loadManifest();
  const lookupFor = (operationId: string, positional: string[]) => {
    const entry = manifest.commands.find(
      (command) => command.operationId === operationId,
    );
    assert.ok(entry, operationId);
    return buildRequest(entry, positional, {}).workspaceLookupPath;
  };

  assert.equal(lookupFor('updateTask', ['123']), '/tasks/123');
  assert.equal(lookupFor('updateRecord', ['123']), '/records/123');
  assert.equal(lookupFor('deleteTable', ['123']), '/tables/123');
  assert.equal(lookupFor('createStoryForRecord', ['123']), '/records/123');
  assert.equal(
    lookupFor('updateCommandTicket', ['123']),
    '/command/tickets/123',
  );
  assert.equal(lookupFor('createCommandTodo', ['123']), '/command/tickets/123');
  assert.equal(
    lookupFor('addCommandReleaseTickets', ['123']),
    '/command/releases/123',
  );
  assert.equal(lookupFor('deleteCommandTodo', ['a/b']), '/command/todos/a%2Fb');
  // Collection creates have no addressed resource to look up.
  assert.equal(lookupFor('createCommandTicket', []), undefined);
  assert.equal(lookupFor('createRecord', []), undefined);
  assert.equal(lookupFor('createTask', []), undefined);
});

test('Command create is refused in dry-run while a workspace is read-only, and allowed without one', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'asn-readonly-command-'));
  const readOnlyConfig = join(directory, 'readonly.json');
  const openConfig = join(directory, 'open.json');
  await writeFile(
    readOnlyConfig,
    JSON.stringify({ workspaces: [{ gid: '111111', readOnly: true }] }),
  );
  await writeFile(openConfig, JSON.stringify({}));
  const run = (config: string) =>
    spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'src/main.ts',
        '--dry-run',
        '--guard-workspace',
        '222222',
        '--config',
        config,
        'command-tickets',
        'create-command-ticket',
        '--field',
        'name=Ship it',
        '--field',
        'teamspace=1201234567890',
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, ASANA_PAT: 'safe-generated-test-token' },
      },
    );
  try {
    const blocked = run(readOnlyConfig);
    assert.equal(blocked.status, 4, blocked.stderr);
    assert.equal(blocked.stdout, '');
    assert.equal(JSON.parse(blocked.stderr).error.code, 'READONLY_UNRESOLVED');

    const allowed = run(openConfig);
    assert.equal(allowed.status, 0, allowed.stderr);
    const preview = JSON.parse(allowed.stdout);
    assert.equal(preview.method, 'POST');
    assert.equal(preview.url, 'https://app.asana.com/api/1.0/command/tickets');
    assert.deepEqual(preview.body, {
      data: { name: 'Ship it', teamspace: '1201234567890' },
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
