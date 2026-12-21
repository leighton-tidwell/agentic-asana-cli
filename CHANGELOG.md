# Changelog

All notable changes follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and semantic versioning.

## [Unreleased]

### Changed

- **Node.js 22.12 or newer is now required (was 20).** All dependencies were updated to their latest stable releases; `commander` 15 is ESM-only and requires Node.js `>=22.12.0`, so `engines.node` and the CI matrix (now Node 22, 24 and 26) moved with it. Node.js 20 reached end of life in April 2026.
- **Linting moved from ESLint to Biome** (`npm run lint` now runs `biome lint --error-on-warnings`). Formatting stays on Prettier. TypeScript moved from 5.9 to 7.1.
- **GitHub Actions updated to their latest releases**, every one pinned to a full commit SHA, including the two Pages actions that were on floating tags.

### Fixed

- **Section (and 7 other resource-class) mutations unresolvable under read-only protection:** `asn sections update-section`, `delete-section`, and `add-task-for-section` — plus mutations on `stories`, `teams`, `project_briefs`, `task_templates`, `project_portfolio_settings`, `goal_relationships`, `time_tracking_entries`, and `rates` — failed closed with `READONLY_UNRESOLVED` (exit 4) even when the target resource lived in a writable workspace, because the resolver only requested `workspace`/`parent` fields those resources don't expose. `AsanaClient.resolveWorkspace()` now follows each resource's declared container link (a section's `project`, a story's `target`, a team's `organization`, etc.) up to a bounded number of hops before giving up; fail-closed behavior for genuinely unresolvable resources and read-only-blocked mutations is unchanged. Note: `sections insert-section-for-project` was listed in the originating report but was never affected — its lookup path is `/projects/{gid}`, which already resolved.
- **`stories` and `rates` container-link fields did not match the live Asana API, silently defeating the fix above (SEC-I4-1):** `StoryResponse.task`/`.project` are conditional fields the live API omits on ordinary stories (e.g. `comment_added`), which only return `target`; and `RateCompact.resource` is a `User`, not a `Task`, so the previous `rates` link issued a `GET /tasks/{user_gid}` that 404s. Both defects made `asn stories update-story`/`delete-story` and `asn rates` mutations keep failing closed with `READONLY_UNRESOLVED` in a fully writable workspace — exactly the defect the entry above claimed to fix. `stories` now resolves through `target` first (falling back to `task`/`project`); `rates` now resolves through `parent` → `/projects/{gid}`. Fail-closed behavior is unchanged.

## [0.1.4] - 2026-08-18

### Fixed

- **--dry-run webhook allowlist bypass (SEC-4 follow-up, low/medium):** `--dry-run` previously skipped the webhook target-origin allowlist check, so previews of unlisted-target webhook creation incorrectly exited 0 instead of exit 4 (`READONLY_BLOCKED`). Dry-run never contacts Asana so there was no live exposure, but the preview gave a false positive. The allowlist is now enforced identically in dry-run and live modes. Affected version: v0.1.3.

## [0.1.3] - 2026-08-18

### Fixed

- **SEC-4 regression (High):** The webhook target-origin allowlist was inert in the default all-writable configuration because the check was nested inside the read-only workspace branch. It is now evaluated unconditionally for every `POST /webhooks` request regardless of workspace configuration. Users on v0.1.2 should upgrade immediately — the advertised webhook safety boundary was a no-op in the default config.
- **--field GID coercion (Medium):** `--field key=<gid>` no longer coerces 16-digit Asana GIDs to JSON numbers (which Asana rejects). All-digit values now stay as JSON strings. Comma-separated non-JSON values for array-typed fields (e.g. `--field projects=<gid1>,<gid2>`) now serialize as JSON arrays of GID-safe strings. The README's documented `create-task` example now works as written.

## [0.1.2] - 2026-08-18

### Fixed

- Fixed VER-1 option shadowing: all nine hard-broken commands are invocable again, and roughly 203 commands no longer silently drop generated API options.
- Closed [SEC-1](SECURITY-AUDIT.md#sec-1--read-only-workspace-ownership-verification) by deriving mutation ownership from authoritative Asana resources and failing closed across collection creates, resource mutations, attachments, and polymorphic parent paths.
- Closed [SEC-2](SECURITY-AUDIT.md#sec-2--local-file-access-and-credential-redaction) by restricting sensitive and outside-CWD file reads and redacting all known PAT sources.
- Closed [SEC-3](SECURITY-AUDIT.md#sec-3--attachment-download-hardening) with destination confinement, redirect and public-target validation, safe replacement semantics, and bounded downloads.
- Closed [SEC-4](SECURITY-AUDIT.md#sec-4--batch-and-webhook-guard-coverage) with recursive batch enforcement, webhook ownership resolution, and target-origin allowlisting.
- Closed [SEC-5](SECURITY-AUDIT.md#sec-5--configuration-and-diagnostics-hardening) with private config/cache permissions, fail-closed runtime validation, complete token redaction, and removal of the unused verbose flag.

### Added

- Added a self-contained [origin story](docs/story.html) describing the church multi-workspace problem, the spec-coded agent team, and the lessons learned for agentic development training.
- Added a public security audit remediation summary with independent re-audit evidence.

## [0.1.1] - 2026-08-18

### Fixed

- Release artifact installation now uses an explicit local package path.

## [0.1.0] - 2026-08-18

### Added

- Agent-first TypeScript CLI foundation with PAT auth, workspace discovery, read-only guards, stable JSON output, and retry-aware transport.
- Claude Code marketplace/plugin packaging and portable Agent Skills.
- CI, secret scanning, scheduled OpenAPI drift checks, and attested release artifacts.
