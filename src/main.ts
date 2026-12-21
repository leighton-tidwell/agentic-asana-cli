#!/usr/bin/env node
import { realpathSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import {
  defaultConfigPath,
  readConfig,
  redactSecrets,
  resolveToken,
  storeToken,
} from './config.js';
import { AsanaClient } from './transport.js';
import { CliError, errorEnvelope } from './errors.js';
import { renderOutput, type OutputFormat } from './output.js';
import { defaultWorkspaceCachePath, listWorkspaces } from './workspaces.js';
import { registerGeneratedCommands } from './dispatch.js';
import { loadManifest } from './manifest.js';
import { registerAttachmentCommands } from './attachments.js';
import {
  defaultUpdateCachePath,
  maybeNotifyUpdate,
  readUpdateCache,
  writeUpdateCache,
} from './update-check.js';
import {
  fetchLatestRelease,
  realExecutablePath,
  runUpgrade,
  type RunResult,
  type UpgradeContext,
} from './upgrade.js';

const CLI_VERSION = '0.1.5';

/**
 * Overrides for the `upgrade` command's side-effecting dependencies (network
 * fetch, filesystem, and the npm install subprocess). Production code
 * (`run()`) calls `createProgram()` with no overrides, so real dependencies
 * are used. Tests pass overrides to exercise the real argv-parsing path
 * (commander -> action handler -> runUpgrade) without touching the network
 * or installing anything.
 */
export interface UpgradeDepsOverride {
  env?: Record<string, string | undefined>;
  currentVersion?: string;
  realPath?: string;
  fetchLatest?: UpgradeContext['fetchLatest'];
  fileExists?: (path: string) => boolean;
  readFile?: (path: string) => string;
  runner?: (command: string, args: string[]) => Promise<RunResult>;
}

async function fetchLatestVersion(): Promise<string> {
  const response = await fetch(
    'https://api.github.com/repos/leighton-tidwell/agentic-asana-cli/releases/latest',
  );
  if (!response.ok) throw new Error(`update check failed: ${response.status}`);
  const body = (await response.json()) as { tag_name?: string };
  const tag = body.tag_name ?? '';
  return tag.startsWith('v') ? tag.slice(1) : tag;
}

async function checkForUpdate(argv: string[]): Promise<void> {
  await maybeNotifyUpdate({
    argv,
    env: process.env,
    isTTY: process.stderr.isTTY ?? false,
    cachePath: defaultUpdateCachePath(),
    now: Date.now,
    currentVersion: CLI_VERSION,
    cliName: 'asn',
    fetchLatest: fetchLatestVersion,
    readCache: readUpdateCache,
    writeCache: writeUpdateCache,
    write: (text: string) => process.stderr.write(text),
  });
}

export function createProgram(
  upgradeDepsOverride: UpgradeDepsOverride = {},
): Command {
  const program = new Command()
    .name('asn')
    // commander 15 lists the surplus values in its "too many arguments" error.
    // A token typed as an extra argument would reach stderr unredacted, so the
    // list is dropped and only the count is reported (as commander 14 did).
    // Set before any subcommand is created: subcommands inherit it.
    .configureOutput({
      outputError: (message, write) =>
        write(
          message.replace(
            /^(error: too many arguments.*? but got \d+): [\s\S]*\.\n$/,
            '$1.\n',
          ),
        ),
    })
    .description('Agent-first Asana CLI')
    .version(CLI_VERSION)
    .option('--token <pat>', 'PAT fallback (prefer ASANA_PAT)')
    .option('--config <path>', 'config file path', defaultConfigPath())
    .option('--output <format>', 'json, jsonl, or table', 'json')
    .option('--dry-run', 'print the redacted request without sending')
    .option(
      '--guard-workspace <gid>',
      'workspace gid assertion used only for read-only guard resolution',
    )
    .option(
      '--allow-outside-cwd',
      'allow reading non-sensitive files outside the working directory',
    )
    .option(
      '--allow-unlisted-webhook-target',
      'explicitly allow a webhook target outside webhookTargetAllowlist',
    )
    .option('--json-help', 'emit the machine-readable command catalog')
    .option('--no-update-check', 'skip the startup update check')
    .action(() => {
      if (program.opts<{ jsonHelp?: boolean }>().jsonHelp) {
        process.stdout.write(`${JSON.stringify(loadManifest())}\n`);
      } else {
        program.outputHelp();
      }
    });

  program
    .command('schema')
    .description('Emit the machine-readable command catalog')
    .action(() => {
      process.stdout.write(`${JSON.stringify(loadManifest())}\n`);
    });

  program
    .command('upgrade')
    .alias('update')
    .description('Upgrade this CLI to the latest published version')
    .option('--check', 'report versions without changing anything')
    .option('--target <x.y.z>', 'pin a specific target version')
    .option('--yes', 'install without an interactive confirmation')
    .action(
      async (commandOptions: {
        check?: boolean;
        target?: string;
        yes?: boolean;
      }) => {
        const argv1 = process.argv[1];
        const outcome = await runUpgrade(
          {
            check: commandOptions.check,
            version: commandOptions.target,
            yes: commandOptions.yes,
          },
          {
            env: upgradeDepsOverride.env ?? process.env,
            currentVersion: upgradeDepsOverride.currentVersion ?? CLI_VERSION,
            realPath: upgradeDepsOverride.realPath ?? realExecutablePath(argv1),
            fetchLatest:
              upgradeDepsOverride.fetchLatest ??
              (() => fetchLatestRelease(globalThis.fetch)),
            fileExists:
              upgradeDepsOverride.fileExists ??
              ((path: string) => existsSync(path)),
            readFile:
              upgradeDepsOverride.readFile ??
              ((path: string) => readFileSync(path, 'utf8')),
            runner:
              upgradeDepsOverride.runner ??
              (async (command: string, args: string[]) => {
                const { spawn } = await import('node:child_process');
                return new Promise((resolvePromise, rejectPromise) => {
                  const child = spawn(command, args, { stdio: 'pipe' });
                  let stdout = '';
                  let stderr = '';
                  child.stdout.on('data', (chunk: Buffer) => {
                    stdout += chunk.toString();
                  });
                  child.stderr.on('data', (chunk: Buffer) => {
                    stderr += chunk.toString();
                  });
                  child.on('error', rejectPromise);
                  child.on('close', (code) => {
                    resolvePromise({ code: code ?? 1, stdout, stderr });
                  });
                });
              }),
          },
        );
        process.stdout.write(`${outcome.message}\n`);
        process.exitCode = outcome.exitCode;
      },
    );

  const auth = program.command('auth').description('Manage authentication');
  auth
    .command('login')
    .description('Store a Personal Access Token')
    .action(async () => {
      const options = program.opts<{ token?: string; config: string }>();
      if (!options.token) throw new CliError('USAGE', '--token is required');
      await storeToken(options.config, options.token);
      process.stdout.write(
        `${JSON.stringify({ data: { stored: true }, next_page: null })}\n`,
      );
    });

  const workspace = program
    .command('workspace')
    .description('Manage workspaces');
  workspace
    .command('list')
    .description('List configured or auto-discovered workspaces')
    .option('--refresh', 'ignore the workspace cache')
    .option('--limit <count>', 'maximum workspaces', (value) => Number(value))
    .option('--all', 'fetch every page')
    .option('--opt-fields <fields>', 'comma-separated optional fields')
    .action(
      async (commandOptions: {
        refresh?: boolean;
        limit?: number;
        all?: boolean;
        optFields?: string;
      }) => {
        const options = program.opts<{
          token?: string;
          config: string;
          output: OutputFormat;
          dryRun?: boolean;
        }>();
        const config = await readConfig(options.config);
        const token = resolveToken({
          env: process.env,
          configToken: config.token,
          flagToken: options.token,
        });
        if (!token)
          throw new CliError('AUTH', 'no Personal Access Token configured');
        const query = commandOptions.optFields
          ? `?opt_fields=${encodeURIComponent(commandOptions.optFields)}`
          : '';
        if (options.dryRun) {
          process.stdout.write(
            `${JSON.stringify({ method: 'GET', url: `https://app.asana.com/api/1.0/workspaces${query}`, headers: { Authorization: 'Bearer ***' } })}\n`,
          );
          return;
        }
        const configured = config.workspaces ?? [];
        const client = new AsanaClient({ token, workspaces: configured });
        const data = await listWorkspaces({
          configured,
          cachePath: defaultWorkspaceCachePath(),
          client,
          refresh: commandOptions.refresh,
        });
        const limited = commandOptions.limit
          ? data.slice(0, commandOptions.limit)
          : data;
        process.stdout.write(
          `${renderOutput({ data: limited, next_page: null }, options.output)}\n`,
        );
      },
    );

  registerGeneratedCommands(program, loadManifest());
  registerAttachmentCommands(program);
  return program;
}

export async function run(argv = process.argv): Promise<number> {
  await checkForUpdate(argv.slice(2));
  try {
    await createProgram().parseAsync(argv);
    return 0;
  } catch (error) {
    const cliError =
      error instanceof CliError
        ? error
        : new CliError(
            'INTERNAL',
            error instanceof Error ? error.message : String(error),
          );
    const optionValue = (name: string): string | undefined => {
      const separateIndex = argv.lastIndexOf(name);
      if (separateIndex >= 0) return argv[separateIndex + 1];
      const prefix = `${name}=`;
      for (let index = argv.length - 1; index >= 0; index -= 1) {
        if (argv[index]?.startsWith(prefix))
          return argv[index]?.slice(prefix.length);
      }
      return undefined;
    };
    let configToken: string | undefined;
    try {
      configToken = (
        await readConfig(optionValue('--config') ?? defaultConfigPath())
      ).token;
    } catch {
      // Preserve the original command error when the config cannot be reread.
    }
    const resolvedToken = resolveToken({
      env: process.env,
      configToken,
      flagToken: optionValue('--token'),
    });
    const equalsTokens = argv
      .filter((argument) => argument.startsWith('--token='))
      .map((argument) => argument.slice('--token='.length));
    const rendered = redactSecrets(JSON.stringify(errorEnvelope(cliError)), [
      resolvedToken ?? '',
      ...equalsTokens,
    ]);
    process.stderr.write(`${rendered}\n`);
    return cliError.exitCode;
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exitCode = await run();
}
