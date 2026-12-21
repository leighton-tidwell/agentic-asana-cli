# Evidence: OpenAPI drift and CI

Terminal output captured on the `fix/openapi-drift-ci` branch (macOS, Node 26, npm 11; CI runs Node 20 and 22). Each file starts with the command and ends with its exit code.

| File                       | What it shows                                                                                                     |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `00-environment.txt`       | Local Node and npm versions                                                                                       |
| `01-drift-refresh.txt`     | `spec:update`, `codegen` and `docs:generate-commands` re-run on the branch produce byte-identical files: no drift |
| `02-lint.txt`              | `npm run lint`                                                                                                    |
| `03-format-check.txt`      | `npm run format:check`                                                                                            |
| `04-test.txt`              | `npm test`: 166 of 166 pass                                                                                       |
| `05-build.txt`             | `npm run build`                                                                                                   |
| `06-test-api-coverage.txt` | `npm run test:api-coverage`, the operation coverage gate                                                          |
| `07-test-packaging.txt`    | `npm run test:packaging`                                                                                          |
| `08-docs-build.txt`        | `npm run docs:build` (local checkout path replaced with `<repo>`)                                                 |
| `09-manifest-diff.txt`     | Commands added, removed and changed between the old and new catalog                                               |
| `10-failing-drift-run.txt` | Log lines from the failing scheduled drift run on the default branch                                              |
| `11-run-history.txt`       | Drift and CI run history, and the never-started CI on the bot pull request                                        |
| `12-tests-without-fix.txt` | The new guard tests fail when the `src/` change is reverted                                                       |
| `13-review-findings.txt`   | What the two reviewers found and what was done                                                                    |

`npm test` was run with `XDG_CONFIG_HOME` pointing at an empty directory. A developer's own `asn` configuration with read-only workspaces otherwise leaks into three existing tests that spawn the CLI. CI has no such file.
