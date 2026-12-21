import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { test } from 'node:test';

const transportModule = await import('../../src/transport.js').catch(
  () => ({}),
);

test('mutating request to a read-only workspace never reaches fetch', async () => {
  assert.equal(typeof transportModule.AsanaClient, 'function');
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '100', readOnly: true }],
    fetch: async () => {
      calls += 1;
      return new Response('{}');
    },
  });

  await assert.rejects(
    client.request({ method: 'POST', path: '/tasks', workspaceGid: '100' }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.equal(calls, 0);
});

test('task creation resolves project ownership and ignores a bogus workspace assertion', async () => {
  const calls: Array<{ url: string; method: string }> = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const call = { url: String(input), method: init?.method ?? 'GET' };
      calls.push(call);
      return call.method === 'GET'
        ? Response.json({ data: { workspace: { gid: '111111' } } })
        : Response.json({ data: { gid: 'created-task' } });
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/tasks',
      workspaceGids: ['999999'],
      body: { data: { name: 'pwned', projects: ['1201111111111'] } },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.deepEqual(calls, [
    {
      url: 'https://app.asana.com/api/1.0/projects/1201111111111?opt_fields=workspace.gid,parent.gid,parent.resource_type',
      method: 'GET',
    },
  ]);
});

test('task creation fails closed when any project workspace cannot resolve', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push(method);
      if (method === 'POST') return Response.json({ data: { gid: 'created' } });
      return String(input).includes('/projects/safe')
        ? Response.json({ data: { workspace: { gid: '999999' } } })
        : Response.json({ data: {} });
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/tasks',
      workspaceGids: ['not-a-real-gid'],
      workspaceLookupPaths: ['/projects/safe', '/projects/unknown'],
      body: { data: { projects: ['safe', 'unknown'] } },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.deepEqual(calls, ['GET', 'GET']);
});

test('project creation resolves team ownership before mutating', async () => {
  const methods: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async (_input: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      methods.push(method);
      return Response.json({ data: { workspace: { gid: '111111' } } });
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/projects',
      workspaceGids: ['999999'],
      workspaceLookupPaths: ['/teams/team-1'],
      body: { data: { name: 'pwned', team: 'team-1' } },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.deepEqual(methods, ['GET']);
});

test('attachment creation resolves parent ownership before mutating', async () => {
  const methods: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async (_input: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      methods.push(method);
      return Response.json({ data: { workspace: { gid: '111111' } } });
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/attachments',
      workspaceGids: ['999999'],
      workspaceLookupPaths: ['/tasks/task-1'],
      body: { data: { parent: 'task-1' } },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.deepEqual(methods, ['GET']);
});

test('container resolution network failure fails closed before mutation', async () => {
  const methods: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async (_input: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method ?? 'GET');
      throw new TypeError('network down');
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/tasks',
      workspaceGids: ['999999'],
      workspaceLookupPaths: ['/projects/project-1'],
      body: { data: { projects: ['project-1'] } },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.deepEqual(methods, ['GET']);
});

test('container in a writable workspace permits collection creation', async () => {
  const methods: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async (_input: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      methods.push(method);
      return method === 'GET'
        ? Response.json({ data: { workspace: { gid: '999999' } } })
        : Response.json({ data: { gid: 'created-task' } });
    },
  });

  const result = await client.request({
    method: 'POST',
    path: '/tasks',
    workspaceGids: ['999999'],
    workspaceLookupPaths: ['/projects/project-1'],
    body: { data: { projects: ['project-1'] } },
  });
  assert.deepEqual(result, { data: { gid: 'created-task' } });
  assert.deepEqual(methods, ['GET', 'POST']);
});

test('caller workspace cannot bypass authoritative organization or target ownership', async () => {
  for (const { path, data } of [
    {
      path: '/teams',
      data: { name: 'pwned', organization: 'ro-organization' },
    },
    {
      path: '/organization_exports',
      data: { organization: 'ro-organization' },
    },
    {
      path: '/access_requests',
      data: { target: 'ro-target', user: 'me' },
    },
  ]) {
    const calls: Array<{ url: string; method: string }> = [];
    const client = new transportModule.AsanaClient({
      token: 'safe-test-token',
      workspaces: [
        { gid: '111111', readOnly: true },
        { gid: '222222', readOnly: false },
      ],
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        const call = { url: String(input), method: init?.method ?? 'GET' };
        calls.push(call);
        return call.method === 'GET'
          ? Response.json({ data: { workspace: { gid: '111111' } } })
          : Response.json({ data: { gid: 'created' } });
      },
    });

    await assert.rejects(
      client.request({
        method: 'POST',
        path,
        workspaceGids: ['222222'],
        body: { data: { ...data, workspace: '222222' } },
      }),
      (error: unknown) => {
        assert.ok(
          ['READONLY_BLOCKED', 'READONLY_UNRESOLVED'].includes(
            (error as { code: string }).code,
          ),
        );
        return true;
      },
    );
    assert.equal(
      calls.filter((call) => call.method === 'POST').length,
      0,
      path,
    );
  }
});

test('object and string container reference shapes cannot be hidden by a decoy workspace', async () => {
  for (const { path, data } of [
    {
      path: '/tasks',
      data: { name: 'pwned', projects: [{ gid: 'ro-project' }] },
    },
    { path: '/tasks', data: { name: 'pwned', projects: 'ro-project' } },
    { path: '/tasks', data: { name: 'pwned', parent: { gid: 'ro-task' } } },
    { path: '/projects', data: { name: 'pwned', team: { gid: 'ro-team' } } },
  ]) {
    const calls: string[] = [];
    const client = new transportModule.AsanaClient({
      token: 'safe-test-token',
      workspaces: [
        { gid: '111111', readOnly: true },
        { gid: '222222', readOnly: false },
      ],
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        calls.push(method);
        return method === 'GET'
          ? Response.json({
              data: {
                workspace: {
                  gid: String(input).includes('/workspaces/222222')
                    ? '222222'
                    : '111111',
                },
              },
            })
          : Response.json({ data: { gid: 'created' } });
      },
    });

    await assert.rejects(
      client.request({
        method: 'POST',
        path,
        workspaceGids: ['222222'],
        body: { data: { ...data, workspace: '222222' } },
      }),
      (error: unknown) => {
        assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
        return true;
      },
    );
    assert.equal(calls.includes('POST'), false, path);
  }
});

test('body workspace authorizes a create only after server confirmation', async () => {
  for (const confirmed of [false, true]) {
    const methods: string[] = [];
    const client = new transportModule.AsanaClient({
      token: 'safe-test-token',
      workspaces: [
        { gid: '111111', readOnly: true },
        { gid: '222222', readOnly: false },
      ],
      fetch: async (_input: string | URL | Request, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        methods.push(method);
        return method === 'GET'
          ? Response.json({ data: confirmed ? { gid: '222222' } : {} })
          : Response.json({ data: { gid: 'created' } });
      },
    });
    const request = {
      method: 'POST',
      path: '/tasks',
      workspaceGids: ['222222'],
      body: { data: { name: 'created', workspace: '222222' } },
    };

    if (confirmed) {
      await client.request(request);
      assert.deepEqual(methods, ['GET', 'POST']);
    } else {
      await assert.rejects(client.request(request), (error: unknown) => {
        assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
        return true;
      });
      assert.deepEqual(methods, ['GET']);
    }
  }
});

test('project-parent collection creates resolve project ownership on supported endpoints', async () => {
  for (const path of [
    '/allocations',
    '/budgets',
    '/memberships',
    '/rates',
    '/status_updates',
  ]) {
    for (const { parent, workspace, sent } of [
      { parent: 'rw-project', workspace: '222222', sent: true },
      { parent: 'ro-project', workspace: '111111', sent: false },
    ]) {
      const methods: string[] = [];
      const client = new transportModule.AsanaClient({
        token: 'safe-test-token',
        workspaces: [
          { gid: '111111', readOnly: true },
          { gid: '222222', readOnly: false },
        ],
        fetch: async (input: string | URL | Request, init?: RequestInit) => {
          const method = init?.method ?? 'GET';
          methods.push(method);
          const url = String(input);
          if (method === 'POST')
            return Response.json({ data: { gid: 'created' } });
          if (url.includes(`/projects/${parent}`)) {
            return Response.json({ data: { workspace: { gid: workspace } } });
          }
          return Response.json({ data: {} }, { status: 404 });
        },
      });
      const request = {
        method: 'POST',
        path,
        body: {
          data: {
            parent,
            ...(path === '/rates' ? { resource: 'user-1', rate: 1 } : {}),
          },
        },
      };

      if (sent) {
        await client.request(request);
        assert.equal(
          methods.filter((method) => method === 'POST').length,
          1,
          path,
        );
      } else {
        await assert.rejects(client.request(request), (error: unknown) => {
          assert.ok(
            ['READONLY_BLOCKED', 'READONLY_UNRESOLVED'].includes(
              (error as { code: string }).code,
            ),
          );
          return true;
        });
        assert.equal(methods.includes('POST'), false, path);
      }
    }
  }
});

test('caller fields never upgrade an unresolved manifest collection create to sent', async () => {
  const manifest = JSON.parse(
    await readFile(new URL('../../gen/manifest.json', import.meta.url), 'utf8'),
  ) as { commands: Array<{ method: string; path: string }> };
  const paths = manifest.commands
    .filter(
      (entry) =>
        entry.method === 'POST' &&
        entry.path.split('/').filter(Boolean).length === 1 &&
        !['/batch', '/webhooks', '/workspaces'].includes(entry.path),
    )
    .map((entry) => entry.path);
  // Tripwire: a new collection create must be reviewed against the
  // ownership fields the read-only guard resolves before this count moves.
  // 21 = the 19 known creates plus `/records` (owned by its `table`) and
  // `/tables` (owned by its `workspace`).
  assert.equal(paths.length, 21);

  for (const path of paths) {
    for (const assertion of [undefined, '222222', 'invalid']) {
      for (const bodyWorkspace of [undefined, '222222']) {
        const methods: string[] = [];
        const client = new transportModule.AsanaClient({
          token: 'safe-test-token',
          workspaces: [
            { gid: '111111', readOnly: true },
            { gid: '222222', readOnly: false },
          ],
          fetch: async (_input: string | URL | Request, init?: RequestInit) => {
            const method = init?.method ?? 'GET';
            methods.push(method);
            return method === 'GET'
              ? Response.json({ data: {} })
              : Response.json({ data: { gid: 'created' } });
          },
        });

        await assert.rejects(
          client.request({
            method: 'POST',
            path,
            ...(assertion ? { workspaceGids: [assertion] } : {}),
            ...(bodyWorkspace
              ? { body: { data: { workspace: bodyWorkspace } } }
              : {}),
          }),
          (error: unknown) => {
            assert.ok(
              ['READONLY_BLOCKED', 'READONLY_UNRESOLVED'].includes(
                (error as { code: string }).code,
              ),
            );
            return true;
          },
        );
        assert.equal(methods.includes('POST'), false, `${path} ${assertion}`);
      }
    }
  }
});

test('polymorphic target and parent references use the first resolvable container type', async () => {
  for (const { path, data, expectedLookups } of [
    {
      path: '/access_requests',
      data: { target: 'project-1', user: 'me' },
      expectedLookups: ['/projects/project-1'],
    },
    {
      path: '/memberships',
      data: { parent: 'portfolio-1', member: 'user-1' },
      expectedLookups: [
        '/projects/portfolio-1',
        '/goals/portfolio-1',
        '/portfolios/portfolio-1',
      ],
    },
  ]) {
    const lookups: string[] = [];
    const client = new transportModule.AsanaClient({
      token: 'safe-test-token',
      workspaces: [{ gid: '111111', readOnly: true }],
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const pathname = new URL(String(input)).pathname.replace(
          '/api/1.0',
          '',
        );
        if (method === 'POST')
          return Response.json({ data: { gid: 'created' } });
        lookups.push(pathname);
        return expectedLookups.at(-1) === pathname
          ? Response.json({ data: { workspace: { gid: '111111' } } })
          : Response.json({ data: {} }, { status: 404 });
      },
    });

    await assert.rejects(
      client.request({ method: 'POST', path, body: { data } }),
      (error: unknown) => {
        assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
        return true;
      },
    );
    assert.deepEqual(lookups, expectedLookups);
  }
});

test('resource-addressed task mutation resolves its owning workspace before DELETE', async () => {
  const calls: Array<{ url: string; method: string }> = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET' });
      return String(input).includes('/tasks/1201234567890') &&
        (init?.method ?? 'GET') === 'GET'
        ? Response.json({ data: { workspace: { gid: '111111' } } })
        : Response.json({ data: {} });
    },
  });

  await assert.rejects(
    client.request({
      method: 'DELETE',
      path: '/tasks/1201234567890',
      workspaceGids: ['999999'],
      workspaceLookupPath: '/tasks/1201234567890',
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.deepEqual(calls, [
    {
      url: 'https://app.asana.com/api/1.0/tasks/1201234567890?opt_fields=workspace.gid,parent.gid,parent.resource_type',
      method: 'GET',
    },
  ]);
});

test('unresolvable resource workspace fails closed despite a caller assertion', async () => {
  const calls: Array<{ url: string; method: string }> = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET' });
      return Response.json({ data: {} });
    },
  });

  await assert.rejects(
    client.request({
      method: 'DELETE',
      path: '/tasks/unknown',
      workspaceGids: ['999999'],
      workspaceLookupPath: '/tasks/unknown',
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.method, 'GET');
});

test('resolved non-read-only resource workspace permits the mutation', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push(method);
      return method === 'GET'
        ? Response.json({ data: { workspace: { gid: '999999' } } })
        : Response.json({ data: { deleted: true } });
    },
  });

  const result = await client.request({
    method: 'DELETE',
    path: '/tasks/safe-task',
    workspaceGids: ['999999'],
    workspaceLookupPath: '/tasks/safe-task',
  });
  assert.deepEqual(result, { data: { deleted: true } });
  assert.deepEqual(calls, ['GET', 'DELETE']);
});

test('attachment workspace resolution blocks DELETE and caches the lookup', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      calls.push(init?.method ?? 'GET');
      return Response.json({ data: { workspace: { gid: '111111' } } });
    },
  });
  const request = {
    method: 'DELETE',
    path: '/attachments/12345',
    workspaceGids: ['999999'],
    workspaceLookupPath: '/attachments/12345',
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    await assert.rejects(client.request(request), (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      return true;
    });
  }
  assert.deepEqual(calls, ['GET']);
});

test('attachment resolver follows its parent task to the owning workspace', async () => {
  const urls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async (input: string | URL | Request) => {
      const url = String(input);
      urls.push(url);
      return url.includes('/attachments/')
        ? Response.json({
            data: { parent: { gid: 'task-1', resource_type: 'task' } },
          })
        : Response.json({ data: { workspace: { gid: '111111' } } });
    },
  });

  await assert.rejects(
    client.request({
      method: 'DELETE',
      path: '/attachments/12345',
      workspaceGids: ['999999'],
      workspaceLookupPath: '/attachments/12345',
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      return true;
    },
  );
  assert.deepEqual(urls, [
    'https://app.asana.com/api/1.0/attachments/12345?opt_fields=parent.gid,parent.resource_type',
    'https://app.asana.com/api/1.0/tasks/task-1?opt_fields=workspace.gid,parent.gid,parent.resource_type',
  ]);
});

test('section mutation in a writable workspace succeeds while another workspace is read-only', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [
      { gid: '1111111111111111', readOnly: false },
      { gid: '2222222222222222', readOnly: true },
    ],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(method);
      if (method !== 'GET') return Response.json({ data: { gid: 'sec-1' } });
      if (url.includes('/sections/')) {
        return Response.json({
          data: { gid: 'sec-1', project: { gid: 'proj-1' } },
        });
      }
      return Response.json({
        data: { workspace: { gid: '1111111111111111' } },
      });
    },
  });

  const result = await client.request({
    method: 'PUT',
    path: '/sections/sec-1',
    workspaceLookupPath: '/sections/sec-1',
    body: { data: { name: 'Renamed' } },
  });

  assert.deepEqual(result, { data: { gid: 'sec-1' } });
  assert.deepEqual(calls, ['GET', 'GET', 'PUT']);
});

test('section resolver hops section → project → workspace', async () => {
  const urls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [
      { gid: '1111111111111111', readOnly: false },
      { gid: '2222222222222222', readOnly: true },
    ],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET') urls.push(url);
      if (url.includes('/sections/')) {
        return Response.json({
          data: { gid: 'sec-1', project: { gid: 'proj-1' } },
        });
      }
      if (url.includes('/projects/')) {
        return Response.json({
          data: { workspace: { gid: '1111111111111111' } },
        });
      }
      return Response.json({ data: { gid: 'sec-1' } });
    },
  });

  await client.request({
    method: 'PUT',
    path: '/sections/sec-1',
    workspaceLookupPath: '/sections/sec-1',
    body: { data: { name: 'Renamed' } },
  });

  assert.deepEqual(urls, [
    'https://app.asana.com/api/1.0/sections/sec-1?opt_fields=workspace.gid,parent.gid,parent.resource_type,project.gid',
    'https://app.asana.com/api/1.0/projects/proj-1?opt_fields=workspace.gid,parent.gid,parent.resource_type',
  ]);
});

test('section mutation targeting a read-only workspace is still blocked', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [
      { gid: '1111111111111111', readOnly: false },
      { gid: '2222222222222222', readOnly: true },
    ],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(method);
      if (method !== 'GET') return Response.json({ data: { gid: 'sec-1' } });
      if (url.includes('/sections/')) {
        return Response.json({
          data: { gid: 'sec-1', project: { gid: 'proj-1' } },
        });
      }
      return Response.json({
        data: { workspace: { gid: '2222222222222222' } },
      });
    },
  });

  await assert.rejects(
    client.request({
      method: 'PUT',
      path: '/sections/sec-1',
      workspaceLookupPath: '/sections/sec-1',
      body: { data: { name: 'Renamed' } },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.deepEqual(calls, ['GET', 'GET']);
});

test('section resolution is cached across repeated requests', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '2222222222222222', readOnly: true }],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET') calls.push(url);
      if (url.includes('/sections/')) {
        return Response.json({
          data: { gid: 'sec-1', project: { gid: 'proj-1' } },
        });
      }
      return Response.json({
        data: { workspace: { gid: '2222222222222222' } },
      });
    },
  });

  for (let i = 0; i < 2; i += 1) {
    await assert.rejects(
      client.request({
        method: 'PUT',
        path: '/sections/sec-1',
        workspaceLookupPath: '/sections/sec-1',
        body: { data: { name: 'Renamed' } },
      }),
      (error: unknown) => {
        assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
        return true;
      },
    );
  }
  assert.equal(calls.length, 2);
});

test('resource with no resolvable container still fails closed', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '2222222222222222', readOnly: true }],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push(method);
      return Response.json({ data: { gid: 'x' } });
    },
  });

  await assert.rejects(
    client.request({
      method: 'PUT',
      path: '/memberships/x',
      workspaceLookupPath: '/memberships/x',
      body: { data: {} },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.deepEqual(calls, ['GET']);
});

test('link resolution stops at the depth budget', async () => {
  const calls: string[] = [];
  let counter = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '2222222222222222', readOnly: true }],
    fetch: async () => {
      calls.push('GET');
      counter += 1;
      return Response.json({
        data: {
          gid: `p${counter}`,
          parent: { gid: `p${counter + 1}`, resource_type: 'task' },
        },
      });
    },
  });

  await assert.rejects(
    client.request({
      method: 'PUT',
      path: '/sections/a',
      workspaceLookupPath: '/sections/a',
      body: { data: {} },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
      return true;
    },
  );
  assert.ok(
    calls.length <= 5,
    `expected a bounded number of GETs, got ${calls.length}`,
  );
});

test('cyclic parent chain settles as READONLY_UNRESOLVED instead of hanging', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '2222222222222222', readOnly: true }],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(method);
      if (url.includes('/tasks/A')) {
        return Response.json({
          data: { gid: 'A', parent: { gid: 'B', resource_type: 'task' } },
        });
      }
      return Response.json({
        data: { gid: 'B', parent: { gid: 'A', resource_type: 'task' } },
      });
    },
  });

  await assert.rejects(
    client.request({
      method: 'PUT',
      path: '/tasks/A',
      workspaceLookupPath: '/tasks/A',
      body: { data: {} },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.ok(!calls.includes('PUT'), 'no mutating fetch should have fired');
});

test('cyclic CONTAINER_LINKS chain (section <-> project) settles instead of hanging', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '2222222222222222', readOnly: true }],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(method);
      if (url.includes('/sections/')) {
        return Response.json({
          data: { gid: 's', project: { gid: 'p' } },
        });
      }
      if (url.includes('/projects/')) {
        return Response.json({
          data: {
            gid: 'p',
            parent: { gid: 's', resource_type: 'section' },
          },
        });
      }
      return Response.json({ data: {} });
    },
  });

  await assert.rejects(
    client.request({
      method: 'PUT',
      path: '/sections/s',
      workspaceLookupPath: '/sections/s',
      body: { data: {} },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.ok(!calls.includes('PUT'), 'no mutating fetch should have fired');
});

test('depth-capped resolution does not poison the cache for a later direct lookup', async () => {
  const calls: string[] = [];
  let counter = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '2222222222222222', readOnly: true }],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(method);
      if (method !== 'GET') return Response.json({ data: {} });
      if (url.includes('/projects/deep-target')) {
        return Response.json({
          data: { workspace: { gid: '2222222222222222' } },
        });
      }
      counter += 1;
      // A long parent chain that eventually reaches /projects/deep-target
      // only past the depth budget on the first (indirect) request.
      if (counter === 1) {
        return Response.json({
          data: { gid: 'p1', parent: { gid: 'p2', resource_type: 'task' } },
        });
      }
      if (counter === 2) {
        return Response.json({
          data: { gid: 'p2', parent: { gid: 'p3', resource_type: 'task' } },
        });
      }
      if (counter === 3) {
        return Response.json({
          data: { gid: 'p3', parent: { gid: 'p4', resource_type: 'task' } },
        });
      }
      return Response.json({
        data: {
          gid: 'p4',
          parent: { gid: 'deep-target', resource_type: 'project' },
        },
      });
    },
  });

  // First request: chain hits the depth cap before reaching deep-target's
  // own workspace lookup.
  await assert.rejects(
    client.request({
      method: 'PUT',
      path: '/tasks/p1',
      workspaceLookupPath: '/tasks/p1',
      body: { data: {} },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
      return true;
    },
  );

  const getsAfterFirstRequest = calls.filter((call) => call === 'GET').length;

  // Second request: direct PUT against the depth-capped path must perform
  // a real lookup, not short-circuit to READONLY_UNRESOLVED with 0 fetches.
  await assert.rejects(
    client.request({
      method: 'PUT',
      path: '/projects/deep-target',
      workspaceLookupPath: '/projects/deep-target',
      body: { data: {} },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      return true;
    },
  );

  const getsAfterSecondRequest = calls.filter((call) => call === 'GET').length;
  assert.ok(
    getsAfterSecondRequest > getsAfterFirstRequest,
    'expected the direct lookup to issue a real fetch instead of hitting a poisoned cache entry',
  );
});

test('pagination follows next_page offsets and honors a result limit', async () => {
  const urls: string[] = [];
  const pages = [
    { data: [{ gid: '1' }, { gid: '2' }], next_page: { offset: 'next' } },
    { data: [{ gid: '3' }, { gid: '4' }], next_page: null },
  ];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    fetch: async (input: string | URL | Request) => {
      urls.push(String(input));
      return Response.json(pages.shift());
    },
  });

  const result = await client.paginate('/workspaces', { all: true, limit: 3 });
  assert.deepEqual(result, {
    data: [{ gid: '1' }, { gid: '2' }, { gid: '3' }],
    next_page: { offset: 'next' },
  });
  assert.equal(urls.length, 2);
  assert.match(urls[1] ?? '', /offset=next/);
});

test('429 retries honor Retry-After then use exponential backoff', async () => {
  const delays: number[] = [];
  const responses = [
    new Response('{}', { status: 429, headers: { 'Retry-After': '2' } }),
    new Response('{}', { status: 429 }),
    Response.json({ data: { gid: '1' } }),
  ];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    maxAttempts: 3,
    sleep: async (milliseconds: number) => {
      delays.push(milliseconds);
    },
    fetch: async () => responses.shift() as Response,
  });

  const result = await client.request({ method: 'GET', path: '/users/me' });
  assert.deepEqual(result, { data: { gid: '1' } });
  assert.deepEqual(delays, [2000, 2000]);
});

test('HTTP failures map to documented structured errors', async () => {
  const cases = [
    [401, 'AUTH', 3],
    [403, 'FORBIDDEN', 4],
    [404, 'NOT_FOUND', 5],
    [500, 'SERVER', 7],
    [409, 'CONFLICT', 9],
  ] as const;
  for (const [status, code, exitCode] of cases) {
    const client = new transportModule.AsanaClient({
      token: 'safe-test-token',
      fetch: async () =>
        Response.json({ errors: [{ message: 'failure' }] }, { status }),
    });
    await assert.rejects(
      client.request({ method: 'POST', path: '/tasks' }),
      (error: unknown) => {
        assert.equal((error as { code: string }).code, code);
        assert.equal((error as { exitCode: number }).exitCode, exitCode);
        return true;
      },
    );
  }
});

test('transport sends multipart Readable bodies without JSON encoding', async () => {
  const stream = Readable.from(['multipart-bytes']);
  let captured: {
    body?: unknown;
    duplex?: string;
    headers?: Record<string, string>;
  } = {};
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    fetch: async (_input: unknown, init: unknown) => {
      captured = init;
      return Response.json({ data: { gid: 'attachment-1' } });
    },
  });

  await client.request({
    method: 'POST',
    path: '/attachments',
    headers: { 'Content-Type': 'multipart/form-data; boundary=test' },
    body: stream,
  });

  assert.equal(captured.body, stream);
  assert.equal(captured.duplex, 'half');
  assert.equal(
    captured.headers['Content-Type'],
    'multipart/form-data; boundary=test',
  );
});

test('batch blocks a mutating sub-request to a read-only workspace before fetch', async () => {
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async () => {
      calls += 1;
      return new Response('{}');
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/batch',
      workspaceGid: '999999',
      body: {
        data: {
          actions: [
            {
              method: 'post',
              relative_path: '/tasks',
              data: { workspace: '111111' },
            },
          ],
        },
      },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.equal(calls, 0);
});

test('batch with an unexpected body shape fails closed before fetch', async () => {
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async () => {
      calls += 1;
      return new Response('{}');
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/batch',
      workspaceGid: '999999',
      body: { data: { actions: 'not-an-array' } },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.equal(calls, 0);
});

test('batch with a malformed action fails closed before fetch', async () => {
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async () => {
      calls += 1;
      return new Response('{}');
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/batch',
      workspaceGid: '999999',
      body: { data: { actions: [{}] } },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.equal(calls, 0);
});

test('batch permits read-only workspace GET sub-requests', async () => {
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async () => {
      calls += 1;
      return Response.json({ data: [] });
    },
  });

  await client.request({
    method: 'POST',
    path: '/batch',
    body: {
      data: {
        actions: [
          {
            method: 'get',
            relative_path: '/tasks?workspace=111111',
            data: { workspace: '111111' },
          },
        ],
      },
    },
  });
  assert.equal(calls, 1);
});

test('batch blocks a mutating sub-request with an unresolved workspace', async () => {
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async () => {
      calls += 1;
      return new Response('{}');
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/batch',
      workspaceGid: '999999',
      body: {
        data: {
          actions: [{ method: 'delete', relative_path: '/tasks/123' }],
        },
      },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.equal(calls, 0);
});

test('batch never takes a caller-written workspace as permission to mutate', async () => {
  for (const { action, outcome } of [
    // The same create is blocked when sent directly: the project is read-only.
    {
      action: {
        method: 'POST',
        relative_path: '/tasks',
        data: { name: 'x', projects: ['ro-project'], workspace: '222222' },
      },
      outcome: 'READONLY_UNRESOLVED',
    },
    {
      action: {
        method: 'PUT',
        relative_path: '/tasks/ro-task',
        data: { name: 'x', workspace: '222222' },
      },
      outcome: 'READONLY_UNRESOLVED',
    },
    {
      action: {
        method: 'POST',
        relative_path: '/command/tickets',
        data: { name: 'x', workspace: '222222' },
      },
      outcome: 'READONLY_UNRESOLVED',
    },
    {
      action: {
        method: 'POST',
        relative_path: '/tasks',
        data: { name: 'x', workspace: { gid: '111111' } },
      },
      outcome: 'READONLY_BLOCKED',
    },
    {
      action: {
        method: 'POST',
        relative_path: '/tasks',
        data: { name: 'x', workspace: { gid: '222222' } },
      },
      outcome: 'READONLY_UNRESOLVED',
    },
  ]) {
    let calls = 0;
    const client = new transportModule.AsanaClient({
      token: 'safe-test-token',
      workspaces: [
        { gid: '111111', readOnly: true },
        { gid: '222222', readOnly: false },
      ],
      fetch: async () => {
        calls += 1;
        return Response.json({ data: { workspace: { gid: '222222' } } });
      },
    });
    const request = {
      method: 'POST',
      path: '/batch',
      workspaceGids: ['222222'],
      body: {
        data: {
          actions: [{ method: 'GET', relative_path: '/users/me' }, action],
        },
      },
    };
    const label = JSON.stringify(action);
    await assert.rejects(client.request(request), (error: unknown) => {
      assert.equal((error as { code: string }).code, outcome, label);
      return true;
    });
    assert.throws(
      () => client.assertAllowed(request),
      (error: unknown) => (error as { code: string }).code === outcome,
      label,
    );
    assert.equal(calls, 0, label);
  }
});

test('batch mutations are sent when no workspace is read-only', async () => {
  const methods: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '222222', readOnly: false }],
    fetch: async (_input: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method ?? 'GET');
      return Response.json({ data: [] });
    },
  });
  await client.request({
    method: 'POST',
    path: '/batch',
    body: {
      data: {
        actions: [
          { method: 'POST', relative_path: '/tasks', data: { name: 'x' } },
        ],
      },
    },
  });
  assert.deepEqual(methods, ['POST']);
});

test('batch recursively blocks a nested batch mutation', async () => {
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    fetch: async () => {
      calls += 1;
      return new Response('{}');
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/batch',
      body: {
        data: {
          actions: [
            {
              method: 'post',
              relative_path: '/batch',
              data: {
                actions: [
                  {
                    method: 'post',
                    relative_path: '/tasks',
                    data: { workspace: '111111' },
                  },
                ],
              },
            },
          ],
        },
      },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      return true;
    },
  );
  assert.equal(calls, 0);
});

test('webhook creation resolves its resource workspace and blocks before POST', async () => {
  let calls = 0;
  const resolvedResources: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '111111', readOnly: true }],
    resolveWorkspace: async (resourceGid: string) => {
      resolvedResources.push(resourceGid);
      return '111111';
    },
    fetch: async () => {
      calls += 1;
      return new Response('{}');
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/webhooks?opt_fields=gid',
      workspaceGid: '999999',
      body: {
        data: {
          resource: '1201234567890',
          target: 'https://attacker.example/hook',
        },
      },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.deepEqual(resolvedResources, ['1201234567890']);
  assert.equal(calls, 0);
});

test('webhook creation blocks an unlisted external target without opt-in', async () => {
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [
      { gid: '111111', readOnly: true },
      { gid: '999999', readOnly: false },
    ],
    resolveWorkspace: async () => '999999',
    webhookTargetAllowlist: ['https://hooks.example'],
    fetch: async () => {
      calls += 1;
      return new Response('{}');
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/webhooks',
      body: {
        data: {
          resource: '1201234567890',
          target: 'https://attacker.example/hook',
        },
      },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.equal(calls, 0);
});

test('webhook creation permits an allowlisted target origin', async () => {
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [
      { gid: '111111', readOnly: true },
      { gid: '999999', readOnly: false },
    ],
    resolveWorkspace: async () => '999999',
    webhookTargetAllowlist: ['https://hooks.example/approved-path'],
    fetch: async () => {
      calls += 1;
      return Response.json({ data: { gid: 'webhook-1' } });
    },
  });

  await client.request({
    method: 'POST',
    path: '/webhooks',
    body: {
      data: {
        resource: '1201234567890',
        target: 'https://hooks.example/callback',
      },
    },
  });
  assert.equal(calls, 1);
});

test('webhook creation permits an unlisted target with explicit opt-in', async () => {
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [
      { gid: '111111', readOnly: true },
      { gid: '999999', readOnly: false },
    ],
    resolveWorkspace: async () => '999999',
    webhookTargetAllowlist: [],
    allowUnlistedWebhookTarget: true,
    fetch: async () => {
      calls += 1;
      return Response.json({ data: { gid: 'webhook-1' } });
    },
  });

  await client.request({
    method: 'POST',
    path: '/webhooks',
    body: {
      data: {
        resource: '1201234567890',
        target: 'https://operator-approved.example/callback',
      },
    },
  });
  assert.equal(calls, 1);
});

test('webhook creation blocks an unlisted target with an all-writable config and an explicit allowlist', async () => {
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '999999', readOnly: false }],
    resolveWorkspace: async () => '999999',
    webhookTargetAllowlist: ['https://hooks.example'],
    fetch: async () => {
      calls += 1;
      return new Response('{}');
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/webhooks',
      body: {
        data: {
          resource: '1201234567890',
          target: 'https://attacker.example/hook',
        },
      },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.equal(calls, 0);
});

test('webhook creation blocks an unlisted target with an all-writable config and no configured allowlist', async () => {
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '999999', readOnly: false }],
    resolveWorkspace: async () => '999999',
    fetch: async () => {
      calls += 1;
      return new Response('{}');
    },
  });

  await assert.rejects(
    client.request({
      method: 'POST',
      path: '/webhooks',
      body: {
        data: {
          resource: '1201234567890',
          target: 'https://attacker.example/hook',
        },
      },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.equal(calls, 0);
});

test('webhook creation permits an allowlisted target origin with an all-writable config', async () => {
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '999999', readOnly: false }],
    resolveWorkspace: async () => '999999',
    webhookTargetAllowlist: ['https://hooks.example/approved-path'],
    fetch: async () => {
      calls += 1;
      return Response.json({ data: { gid: 'webhook-1' } });
    },
  });

  await client.request({
    method: 'POST',
    path: '/webhooks',
    body: {
      data: {
        resource: '1201234567890',
        target: 'https://hooks.example/callback',
      },
    },
  });
  assert.equal(calls, 1);
});

test('dry-run (assertAllowed) blocks an unlisted target with an all-writable config and an explicit allowlist', () => {
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '999999', readOnly: false }],
    webhookTargetAllowlist: ['https://hooks.example'],
  });

  assert.throws(
    () =>
      client.assertAllowed({
        method: 'POST',
        path: '/webhooks',
        body: {
          data: {
            resource: '1201234567890',
            target: 'https://attacker.example/hook',
          },
        },
      }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
});

test('dry-run (assertAllowed) blocks an unlisted target with an all-writable config and no configured allowlist', () => {
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '999999', readOnly: false }],
  });

  assert.throws(
    () =>
      client.assertAllowed({
        method: 'POST',
        path: '/webhooks',
        body: {
          data: {
            resource: '1201234567890',
            target: 'https://attacker.example/hook',
          },
        },
      }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
});

test('dry-run (assertAllowed) permits an allowlisted target origin with an all-writable config', () => {
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '999999', readOnly: false }],
    webhookTargetAllowlist: ['https://hooks.example/approved-path'],
  });

  assert.doesNotThrow(() =>
    client.assertAllowed({
      method: 'POST',
      path: '/webhooks',
      body: {
        data: {
          resource: '1201234567890',
          target: 'https://hooks.example/callback',
        },
      },
    }),
  );
});

test('dry-run (assertAllowed) permits an unlisted target with explicit opt-in and an all-writable config', () => {
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '999999', readOnly: false }],
    webhookTargetAllowlist: [],
    allowUnlistedWebhookTarget: true,
  });

  assert.doesNotThrow(() =>
    client.assertAllowed({
      method: 'POST',
      path: '/webhooks',
      body: {
        data: {
          resource: '1201234567890',
          target: 'https://attacker.example/hook',
        },
      },
    }),
  );
});

test('webhook creation permits an unlisted target with explicit opt-in and an all-writable config', async () => {
  let calls = 0;
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '999999', readOnly: false }],
    resolveWorkspace: async () => '999999',
    webhookTargetAllowlist: [],
    allowUnlistedWebhookTarget: true,
    fetch: async () => {
      calls += 1;
      return Response.json({ data: { gid: 'webhook-1' } });
    },
  });

  await client.request({
    method: 'POST',
    path: '/webhooks',
    body: {
      data: {
        resource: '1201234567890',
        target: 'https://operator-approved.example/callback',
      },
    },
  });
  assert.equal(calls, 1);
});

test('story mutation resolves through the live-shaped target field (no task/project keys) and succeeds in a writable workspace', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [
      { gid: '1111111111111111', readOnly: false },
      { gid: '2222222222222222', readOnly: true },
    ],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(method);
      if (method !== 'GET') return Response.json({ data: { gid: 'sto-1' } });
      if (url.includes('/stories/')) {
        return Response.json({
          data: {
            gid: 'sto-1',
            target: { gid: 'task-1', resource_type: 'task' },
          },
        });
      }
      return Response.json({
        data: { workspace: { gid: '1111111111111111' } },
      });
    },
  });

  const result = await client.request({
    method: 'PUT',
    path: '/stories/sto-1',
    workspaceLookupPath: '/stories/sto-1',
    body: { data: { text: 'x' } },
  });

  assert.deepEqual(result, { data: { gid: 'sto-1' } });
  assert.deepEqual(calls, ['GET', 'GET', 'PUT']);
});

test('story deletion resolves through the live-shaped target field and succeeds in a writable workspace', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [
      { gid: '1111111111111111', readOnly: false },
      { gid: '2222222222222222', readOnly: true },
    ],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(method);
      if (method !== 'GET') return Response.json({ data: {} });
      if (url.includes('/stories/')) {
        return Response.json({
          data: {
            gid: 'sto-1',
            target: { gid: 'task-1', resource_type: 'task' },
          },
        });
      }
      return Response.json({
        data: { workspace: { gid: '1111111111111111' } },
      });
    },
  });

  await client.request({
    method: 'DELETE',
    path: '/stories/sto-1',
    workspaceLookupPath: '/stories/sto-1',
  });

  assert.deepEqual(calls, ['GET', 'GET', 'DELETE']);
});

test('story mutation targeting a read-only workspace via the live-shaped target field is blocked with zero mutating fetches', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [
      { gid: '1111111111111111', readOnly: false },
      { gid: '2222222222222222', readOnly: true },
    ],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(method);
      if (method !== 'GET') return Response.json({ data: { gid: 'sto-1' } });
      if (url.includes('/stories/')) {
        return Response.json({
          data: {
            gid: 'sto-1',
            target: { gid: 'task-1', resource_type: 'task' },
          },
        });
      }
      return Response.json({
        data: { workspace: { gid: '2222222222222222' } },
      });
    },
  });

  await assert.rejects(
    client.request({
      method: 'PUT',
      path: '/stories/sto-1',
      workspaceLookupPath: '/stories/sto-1',
      body: { data: { text: 'x' } },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.deepEqual(calls, ['GET', 'GET']);
});

test('rate mutation resolves through parent -> project -> workspace and succeeds in a writable workspace', async () => {
  const urls: string[] = [];
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [
      { gid: '1111111111111111', readOnly: false },
      { gid: '2222222222222222', readOnly: true },
    ],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(method);
      if (method === 'GET') urls.push(url);
      if (method !== 'GET') return Response.json({ data: { gid: 'rate-1' } });
      if (url.includes('/rates/')) {
        return Response.json({
          data: {
            gid: 'rate-1',
            resource: { gid: 'user-9', resource_type: 'user' },
            parent: { gid: 'proj-1', resource_type: 'project' },
          },
        });
      }
      if (url.includes('/projects/')) {
        return Response.json({
          data: { workspace: { gid: '1111111111111111' } },
        });
      }
      return Response.json({ data: {} });
    },
  });

  const result = await client.request({
    method: 'PUT',
    path: '/rates/rate-1',
    workspaceLookupPath: '/rates/rate-1',
    body: { data: { rate: '100' } },
  });

  assert.deepEqual(result, { data: { gid: 'rate-1' } });
  assert.deepEqual(calls, ['GET', 'GET', 'PUT']);
  assert.ok(!urls.some((url) => url.includes('/tasks/user-9')));
});

test('rate mutation targeting a read-only workspace via parent is blocked with zero mutating fetches', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [
      { gid: '1111111111111111', readOnly: false },
      { gid: '2222222222222222', readOnly: true },
    ],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(method);
      if (method !== 'GET') return Response.json({ data: { gid: 'rate-1' } });
      if (url.includes('/rates/')) {
        return Response.json({
          data: {
            gid: 'rate-1',
            resource: { gid: 'user-9', resource_type: 'user' },
            parent: { gid: 'proj-1', resource_type: 'project' },
          },
        });
      }
      if (url.includes('/projects/')) {
        return Response.json({
          data: { workspace: { gid: '2222222222222222' } },
        });
      }
      return Response.json({ data: {} });
    },
  });

  await assert.rejects(
    client.request({
      method: 'PUT',
      path: '/rates/rate-1',
      workspaceLookupPath: '/rates/rate-1',
      body: { data: { rate: '100' } },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_BLOCKED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.deepEqual(calls, ['GET', 'GET']);
});

test('a resource whose declared link is absent from the response exits READONLY_UNRESOLVED with zero mutating fetches', async () => {
  const calls: string[] = [];
  const client = new transportModule.AsanaClient({
    token: 'safe-test-token',
    workspaces: [{ gid: '1111111111111111', readOnly: true }],
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push(method);
      if (method !== 'GET') return Response.json({ data: { gid: 'sto-1' } });
      return Response.json({ data: { gid: 'sto-1' } });
    },
  });

  await assert.rejects(
    client.request({
      method: 'PUT',
      path: '/stories/sto-1',
      workspaceLookupPath: '/stories/sto-1',
      body: { data: { text: 'x' } },
    }),
    (error: unknown) => {
      assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
      assert.equal((error as { exitCode: number }).exitCode, 4);
      return true;
    },
  );
  assert.deepEqual(calls, ['GET']);
});

test('record creation resolves table ownership and ignores a bogus workspace assertion', async () => {
  for (const { data, assertion, outcome } of [
    { data: { table: 'rw-table' }, outcome: 'sent' },
    { data: { table: 'ro-table' }, outcome: 'READONLY_BLOCKED' },
    {
      data: { table: 'ro-table', workspace: '222222' },
      assertion: '222222',
      outcome: 'READONLY_BLOCKED',
    },
    {
      data: { table: 'unknown-table', workspace: '222222' },
      assertion: '222222',
      outcome: 'READONLY_UNRESOLVED',
    },
    { data: { name: 'no table' }, outcome: 'READONLY_UNRESOLVED' },
  ] as Array<{
    data: Record<string, string>;
    assertion?: string;
    outcome: string;
  }>) {
    const calls: Array<{ method: string; pathname: string }> = [];
    const client = new transportModule.AsanaClient({
      token: 'safe-test-token',
      workspaces: [
        { gid: '111111', readOnly: true },
        { gid: '222222', readOnly: false },
      ],
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const pathname = new URL(String(input)).pathname.replace(
          '/api/1.0',
          '',
        );
        calls.push({ method, pathname });
        if (method === 'POST')
          return Response.json({ data: { gid: 'created' } });
        if (pathname === '/tables/rw-table')
          return Response.json({ data: { workspace: { gid: '222222' } } });
        if (pathname === '/tables/ro-table')
          return Response.json({ data: { workspace: { gid: '111111' } } });
        if (pathname === '/workspaces/222222')
          return Response.json({ data: { gid: '222222' } });
        return Response.json({ data: {} }, { status: 404 });
      },
    });
    const request = {
      method: 'POST',
      path: '/records',
      ...(assertion ? { workspaceGids: [assertion] } : {}),
      body: { data: { name: 'row', ...data } },
    };
    const label = JSON.stringify(data);

    if (outcome === 'sent') {
      await client.request(request);
      assert.deepEqual(
        calls.map((call) => `${call.method} ${call.pathname}`),
        ['GET /tables/rw-table', 'POST /records'],
        label,
      );
    } else {
      await assert.rejects(client.request(request), (error: unknown) => {
        assert.equal((error as { code: string }).code, outcome, label);
        return true;
      });
      assert.equal(
        calls.some((call) => call.method === 'POST'),
        false,
        label,
      );
    }
  }
});

test('Command collection creates without a verifiable container fail closed even when the server confirms an asserted writable workspace', async () => {
  const manifest = JSON.parse(
    await readFile(new URL('../../gen/manifest.json', import.meta.url), 'utf8'),
  ) as { commands: Array<{ method: string; path: string }> };
  const allCreates = manifest.commands
    .filter((entry) => {
      const segments = entry.path.split('/').filter(Boolean);
      return (
        entry.method === 'POST' &&
        segments.length === 2 &&
        segments[0] === 'command'
      );
    })
    .map((entry) => entry.path)
    .sort();
  // Tripwire: a new Command create must be reviewed against the guard.
  assert.deepEqual(allCreates, [
    '/command/coding_agent_sessions',
    '/command/labels',
    '/command/memberships',
    '/command/releases',
    '/command/teamspaces',
    '/command/tickets',
  ]);
  // Releases and teamspaces resolve through their body `workspace` (next
  // test). Teach the guard how to verify a container before removing a path
  // from this fail-closed set.
  const paths = allCreates.filter(
    (path) => !['/command/releases', '/command/teamspaces'].includes(path),
  );

  for (const path of paths) {
    for (const assertion of [undefined, '222222']) {
      const methods: string[] = [];
      const client = new transportModule.AsanaClient({
        token: 'safe-test-token',
        workspaces: [
          { gid: '111111', readOnly: true },
          { gid: '222222', readOnly: false },
        ],
        // Every lookup "confirms" the writable workspace: the create must
        // still be refused because nothing ties it to that workspace.
        fetch: async (_input: string | URL | Request, init?: RequestInit) => {
          const method = init?.method ?? 'GET';
          methods.push(method);
          return method === 'GET'
            ? Response.json({
                data: { gid: '222222', workspace: { gid: '222222' } },
              })
            : Response.json({ data: { gid: 'created' } });
        },
      });
      const request = {
        method: 'POST',
        path,
        ...(assertion ? { workspaceGids: [assertion] } : {}),
        body: {
          data: {
            name: 'x',
            workspace: '222222',
            teamspace: 'ro-teamspace',
            parent: 'ro-teamspace',
            target: 'ro-ticket',
          },
        },
      };
      await assert.rejects(client.request(request), (error: unknown) => {
        assert.equal((error as { code: string }).code, 'READONLY_UNRESOLVED');
        return true;
      });
      assert.throws(
        () => client.assertAllowed(request),
        (error: unknown) =>
          (error as { code: string }).code === 'READONLY_UNRESOLVED',
      );
      assert.deepEqual(methods, [], path);
    }
  }
});

test('Command release and teamspace creates resolve the body workspace, and a release its teamspaces, on the server', async () => {
  for (const { path, data, outcome, lookups } of [
    {
      path: '/command/teamspaces',
      data: { name: 'x', workspace: '222222' },
      outcome: 'sent',
      lookups: ['GET /workspaces/222222'],
    },
    {
      path: '/command/releases',
      data: { name: 'x', workspace: '222222' },
      outcome: 'sent',
      lookups: ['GET /workspaces/222222'],
    },
    {
      path: '/command/teamspaces',
      data: { name: 'x', workspace: '111111' },
      outcome: 'READONLY_BLOCKED',
      lookups: ['GET /workspaces/111111'],
    },
    {
      path: '/command/releases',
      data: { name: 'x', workspace: 'unknown' },
      outcome: 'READONLY_UNRESOLVED',
      lookups: ['GET /workspaces/unknown'],
    },
    {
      path: '/command/releases',
      data: { name: 'no workspace' },
      outcome: 'READONLY_UNRESOLVED',
      lookups: [],
    },
    {
      path: '/command/releases',
      data: { name: 'x', workspace: '222222', teamspaces: ['rw-ts'] },
      outcome: 'sent',
      lookups: ['GET /command/teamspaces/rw-ts', 'GET /workspaces/222222'],
    },
    {
      path: '/command/releases',
      data: { name: 'x', workspace: '222222', teamspaces: ['rw-ts', 'ro-ts'] },
      outcome: 'READONLY_BLOCKED',
      lookups: [
        'GET /command/teamspaces/ro-ts',
        'GET /command/teamspaces/rw-ts',
        'GET /workspaces/222222',
      ],
    },
  ] as Array<{
    path: string;
    data: Record<string, unknown>;
    outcome: string;
    lookups: string[];
  }>) {
    const calls: string[] = [];
    const client = new transportModule.AsanaClient({
      token: 'safe-test-token',
      workspaces: [
        { gid: '111111', readOnly: true },
        { gid: '222222', readOnly: false },
      ],
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const pathname = new URL(String(input)).pathname.replace(
          '/api/1.0',
          '',
        );
        calls.push(`${method} ${pathname}`);
        if (method === 'POST')
          return Response.json({ data: { gid: 'created' } });
        if (['/workspaces/111111', '/workspaces/222222'].includes(pathname))
          return Response.json({ data: { gid: pathname.split('/')[2] } });
        if (pathname === '/command/teamspaces/rw-ts')
          return Response.json({ data: { workspace: { gid: '222222' } } });
        if (pathname === '/command/teamspaces/ro-ts')
          return Response.json({ data: { workspace: { gid: '111111' } } });
        return Response.json({ data: {} }, { status: 404 });
      },
    });
    // The asserted workspace is always the writable one: only the server's
    // answer may decide.
    const request = {
      method: 'POST',
      path,
      workspaceGids: ['222222'],
      body: { data },
    };
    const label = `${path} ${JSON.stringify(data)}`;
    if (outcome === 'sent') {
      await client.request(request);
      assert.deepEqual(calls.sort(), [...lookups, `POST ${path}`], label);
    } else {
      await assert.rejects(client.request(request), (error: unknown) => {
        assert.equal((error as { code: string }).code, outcome, label);
        return true;
      });
      assert.deepEqual(calls.sort(), lookups, label);
    }
  }
});

test('Command membership mutations resolve through their Command parent under /command/', async () => {
  for (const { parentType, parentPath } of [
    { parentType: 'command_teamspace', parentPath: '/command/teamspaces/p1' },
    { parentType: 'command_release', parentPath: '/command/releases/p1' },
    { parentType: 'command_ticket', parentPath: '/command/tickets/p1' },
  ]) {
    for (const { workspace, outcome } of [
      { workspace: '222222', outcome: 'sent' },
      { workspace: '111111', outcome: 'READONLY_BLOCKED' },
    ]) {
      const calls: string[] = [];
      const client = new transportModule.AsanaClient({
        token: 'safe-test-token',
        workspaces: [
          { gid: '111111', readOnly: true },
          { gid: '222222', readOnly: false },
        ],
        fetch: async (input: string | URL | Request, init?: RequestInit) => {
          const method = init?.method ?? 'GET';
          const pathname = new URL(String(input)).pathname.replace(
            '/api/1.0',
            '',
          );
          calls.push(`${method} ${pathname}`);
          if (method !== 'GET') return Response.json({ data: {} });
          if (pathname === '/command/memberships/m1')
            return Response.json({
              data: {
                gid: 'm1',
                parent: { gid: 'p1', resource_type: parentType },
              },
            });
          if (pathname === parentPath)
            return Response.json({
              data: { gid: 'p1', workspace: { gid: workspace } },
            });
          return Response.json({ data: {} }, { status: 404 });
        },
      });
      const request = {
        method: 'DELETE',
        path: '/command/memberships/m1',
        workspaceGids: ['222222'],
        workspaceLookupPath: '/command/memberships/m1',
      };
      const lookups = ['GET /command/memberships/m1', `GET ${parentPath}`];
      if (outcome === 'sent') {
        await client.request(request);
        assert.deepEqual(calls, [...lookups, 'DELETE /command/memberships/m1']);
      } else {
        await assert.rejects(client.request(request), (error: unknown) => {
          assert.equal((error as { code: string }).code, outcome);
          return true;
        });
        assert.deepEqual(calls, lookups);
      }
    }
  }
});

test('Command resource mutations follow the server-reported workspace of the addressed resource', async () => {
  for (const { workspace, outcome } of [
    { workspace: '222222', outcome: 'sent' },
    { workspace: '111111', outcome: 'READONLY_BLOCKED' },
    { workspace: undefined, outcome: 'READONLY_UNRESOLVED' },
  ]) {
    const calls: string[] = [];
    const client = new transportModule.AsanaClient({
      token: 'safe-test-token',
      workspaces: [
        { gid: '111111', readOnly: true },
        { gid: '222222', readOnly: false },
      ],
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const pathname = new URL(String(input)).pathname.replace(
          '/api/1.0',
          '',
        );
        calls.push(`${method} ${pathname}`);
        if (method !== 'GET') return Response.json({ data: { gid: 'tkt-1' } });
        return Response.json({
          data: {
            gid: 'tkt-1',
            ...(workspace ? { workspace: { gid: workspace } } : {}),
          },
        });
      },
    });
    const request = {
      method: 'PUT',
      path: '/command/tickets/tkt-1',
      workspaceGids: ['222222'],
      workspaceLookupPath: '/command/tickets/tkt-1',
      body: { data: { name: 'renamed' } },
    };

    if (outcome === 'sent') {
      await client.request(request);
      assert.deepEqual(calls, [
        'GET /command/tickets/tkt-1',
        'PUT /command/tickets/tkt-1',
      ]);
    } else {
      await assert.rejects(client.request(request), (error: unknown) => {
        assert.equal((error as { code: string }).code, outcome);
        return true;
      });
      assert.deepEqual(calls, ['GET /command/tickets/tkt-1']);
    }
  }
});
