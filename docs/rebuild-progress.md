# Local Web + Pi + independent Word MCP migration

Scope: local Windows Web workbench, Pi SDK backend, separately installable Word MCP; no legacy session/config migration.

## Required milestones

- [x] Pin dependencies and validate Pi/MCP boundary.
- [x] Independent Word MCP: dedicated COM STA, document identity, live reads and selection.
- [x] Pi backend: models/credentials, persistent sessions, MCP lifecycle, document binding, streamed events.
- [x] Web: session/document navigation, chat, progress, stop and approvals.
- [x] Word edits: validated targets, text edits, revisions, undo groups and interprocess coordination.
- [x] Formatting, tables, comments, revision review, checks, explicit save and PDF export.
- [x] Robust cancellation/timeouts, local HTTP boundaries and recoverable errors.
- [x] Unit, protocol, real Word, browser and independent-client verification.
- [x] Installation/startup instructions, clean legacy runtime, release build.

Do not treat a scaffold or mock-only test as completion. Preserve local untracked user data and credentials during migration.

## Final status

All first-release milestones are complete. See acceptance.md for evidence and explicit limits. Entries below are chronological history, and their pending statements are superseded by later verification. Codex invoked the independent MCP successfully; final narrow-screen modal layout was visually checked after fixing clipping. Test services were stopped and the owned Word fixture received its shutdown sentinel.

## Implementation evidence (2026-11-30)

- Added local Fastify API, SSE task history, approvals and stop lifecycle, plus a Pi SDK adapter and launcher. Pi adapter is not yet compiled or validated against a live model; npm install session 40670 remains active downloading dependencies.
- Serialized session read/modify/write to prevent concurrent sessions from overwriting each other. Thirty concurrent sessions survive rereading in the regression test.
- HTTP integration test verifies document binding, no modification before approval, completion event and persisted conversation, and cross-origin/host rejection. Uses a fake Agent; does not prove Pi integration.
- Windows DPAPI credential roundtrip passes, including Unicode and ciphertext-only file storage. Explicit Windows PowerShell module path avoids inherited PowerShell 7 module incompatibility.
- Independent Python stdio client verified real unsaved Word selection, replacement and one-action undo. Tests create and close only their own Word instance.
- Word now exposes 20 tools including styles/format edits, table insertion, comments, revision review, explicit save and PDF export. Table cell batch updates remain outstanding.
- Hardened Word cleanup to attempt state restoration and end undo records while releasing the cross-process mutex even on cleanup errors. Regression test covers tracking restoration failure.
- Removed remote font dependency; guarded Web SSE replay against duplicate text. Web typecheck passes; browser behavior not yet verified.
- Legacy code remains intact. Full migration, packaging, broader workflow migration and release verification are not complete.

## Subsequent verified progress

- npm install completed (294 packages); full `npm run build` passes, including Pi adapter compilation and Web production build.
- Real browser + real DeepSeek + Pi + stdio MCP + temporary Word document roundtrip passed: assistant read unsaved body and correctly compared 5% versus 2%.
- Same browser session performed a text replacement only after approval. Direct Word inspection confirmed replacement text, two tracked revisions, and no save.
- Browser reload restored the conversation. Model settings show provider/model/compatible endpoint and keep API key empty. Existing local DeepSeek credential was read without printing it and stored through Windows DPAPI.
- Added optional OpenAI-compatible endpoint configuration for models absent from Pi's bundled catalog.
- Eight Python tests pass, including actual formatting, comment insertion, table insertion/undo, revision rejection, DOCX save and PDF export without saving source.
- Added SQLite operation receipts, persistent across MCP restart, with cross-connection duplicate-start rejection. Receipts omit document text and arguments.
- Independent MCP installation and calling conventions documented in `python/word-mcp/README.md`.
- Current local server exec session: 72803. Temporary Word QA fixture exec session: 69452, exits after 20 minutes or when `.ycore-web/browser-qa/stop-word` exists. It owns Word PID 229444; do not close other Word instances.
- Remaining: batch table updates; lifecycle/concurrency review; stronger stop/reconnect/rebind and approval tests; polish Markdown/results and document context UI; workflow migration; full packaging/install and external-client validation; remove obsolete runtime only after migration evidence is complete.

## Table updates and packaging verification

- MCP now provides all 21 planned first-release tool names, including `word_update_table_cells`. Real Word test verifies two-cell update, single undo, and whole-batch refusal when one target changes; other cells remain untouched.
- Binding changes hold a per-session lock through persistence. Model configuration excludes task starts. Shutdown signals pending approvals in preClose, before Fastify waits for open event streams.
- Six backend tests pass, including concurrent binding/message refusal and shutdown of a task waiting for approval. Full build passes.
- Eight Python tests pass with actual Word enabled. A stale cell may retain text while its Word range boundary changes; both original-text and complete-cell-boundary checks are required.
- Added `scripts/install-local.ps1`, `scripts/start-local.ps1`, and `docs/local-workbench.md`. Both PowerShell scripts parse successfully; a fresh full workstation installation has not been verified.
- Built independent wheel and installed it into an isolated target folder. Official MCP client initialized the installed package over stdio from that folder and discovered all 21 tools. This does not yet prove actual Codex/Claude configuration.
- Remaining items from the prior entry still apply except table updates; lifecycle validation remains ongoing. No legacy removal yet.

## Workflow and document context

- Added `workflows/document-workbench.md` and loaded it into Pi's system instructions. Migrated source/claim boundaries, local revision, style reuse, outline confirmation for large rewrites, and truthful check/delivery rules. Old immutable file-version and visual-release-gate capabilities are explicitly not represented as live Word capabilities.
- Added direct read-only context endpoints and Web controls for selection, body preview and heading checks, without starting an Agent. Scope and truncation are shown in the UI.
- Eight backend tests pass. Context test checks bound-document routing and rejects unsupported views. Workflow resource loads from both source and built application modules.
- Production Web/backend build passes. New context UI still needs browser validation. Legacy removal, final documentation replacement and release checks remain outstanding.

## Recovery and external client evidence

- Restart invalidates process-local Word bindings while preserving conversation and Pi session path. Persisted running tasks become interrupted with an explicit check-Word message. New recovery regression test passes (9 backend tests total).
- Agent tracks outstanding write promises and waits for their result during cleanup; a failed write disables subsequent writes in that run. This still needs direct stop-during-COM integration testing.
- Claude Code, configured in isolated `.ycore-web/claude-integration-check`, reports the independent Word MCP Connected. No ordinary user config changed. PowerShell wrapper dropped `--`; direct installed claude.exe correctly preserved Python `-m` arguments.
- Codex CLI parsed and returned enabled stdio MCP configuration via temporary command-line overrides. Actual Codex tool invocation remains unverified.
- Added `docs/external-mcp-clients.md` with supported startup parameters, client setup and verification limits.

## Browser recovery and stop validation

- Web now checks persisted session status when SSE reconnect fails, instead of remaining permanently running after backend restart. Added explicit stopping state and a synchronous send guard.
- Browser verified restart requires rebinding, direct body preview displays live unsaved content, and heading-check panel states its exact scope.
- Real Pi/model task reached write approval; stopping from browser dismissed approval and returned to idle. Direct COM inspection of the owned fixture confirmed original text remained, replacement was absent and revisions count stayed zero.
- Rebinding while retaining Pi history exposed obsolete document IDs in model calls. Added a current-binding reminder to every user turn; binding validation already rejected wrong-document calls. Reminder change still needs follow-up live validation.
- New current local server session 12121; new fixture session 44299 owns Word PID 232948. Previous fixture PID 229444 may still be alive; both are agent-owned and use the existing stop sentinel. Browser task space 2 was finished and closed.

## Legacy runtime removal

- Removed 277 explicitly enumerated tracked legacy files: Python Agent/CLI, old model/runtime configuration, old tests/eval/skills, old demo scripts and reports. Git history retains prior implementations. No recursive directory removal; untracked user data, `.env`, `.ycore`, outputs and `.ycore-web` were untouched.
- Replaced root README, project instructions and architecture document with the local Web + Pi + independent Word MCP architecture. Updated `scripts/test.ps1` to run backend tests, production build and independent MCP tests, with an opt-in real Word flag.
- Search of new application, Python MCP, workflows, scripts and maintained docs found no references to the old `yc_agents`, `ycore.json` or `main.py` runtime.
- Unified validation after cleanup: 9 backend tests and production build passed; real Word suite reached 8 tests (see execution output for final timing).
- Remaining release audit: fresh complete installer run; actual Codex tool invocation; browser recovery after abrupt restart; stop during an already-started Word write; model binding reminder follow-up; UI Markdown rendering and responsiveness review. Full completion remains unproven.

## Markdown and clean-install check

- Added Marked as an explicit Web dependency and React-based rendering of headings, tables, lists, quotations and code. No raw HTML insertion or automatic remote image requests; links permit HTTP(S)/mailto only.
- Markdown regression test verifies table cells/headings and blocks script elements, image loads and javascript links. Backend/test command now passes 10 tests. Production build passes.
- SSE test reader now waits for a complete line before JSON parsing, avoiding assumptions about HTTP chunk boundaries.
- Started full installer from source-only copy `.ycore-web/fresh-install-check` with a new Python venv and separate node_modules. Live exec session 55849 is installing dependencies; do not restart while active. Source copy predates the last test-only changes but includes Markdown UI and current lockfile.
- Installer completion and isolated startup still need observation. Browser Markdown visual QA and other previously listed release audit items remain outstanding.

## Clean installation result

- Source-only fresh installation completed successfully through the actual PowerShell installer: new Python environment, pip installation, npm ci, Web build and server compilation.
- Actual start-local.ps1 from that independent directory started on port 3211 (exec session 12989). HTTP status reported ready, root page returned 200 with application mount, and `/api/documents` connected through the new environment's MCP and returned live Word documents.
- Added executor cancellation regression: cancelling an already-running write does not roll it back; a subsequent read remains queued and sees the write after it finishes. Three executor tests pass. This is deterministic executor coverage, not proof of interrupting a real COM call mid-execution.
- Independent installation real Word test run is in progress; retain its handle rather than rerunning.

- Independent installation real Word suite finished: 8 passed in 14.84s, using freshly resolved dependencies. Original workspace additionally has the new executor cancellation test.
- Browser verified Markdown table headers/cells and no horizontal overflow at desktop and 390px width; screenshots inspected. Fixed narrow-screen navigation so users can reopen sidebar and access model settings, verified in browser. Added modal stacking above mobile drawer; final stacking CSS still needs rebuild/visual check.
- Rendering browser space 3 finished. Independent install service remains session 12989 on port 3211. Remaining audit includes actual Codex call, abrupt restart browser recovery, real COM in-flight cancellation behavior and latest binding reminder live check.

## Abrupt restart browser evidence

- Actual model run on owned test document reached approval using latest current-binding reminder. No approval granted.
- Killed only verified task-owned port-3210 Node process, restarted backend, observed browser automatically clear running/approval state and require document rebinding without manual reload.
- Found document refresh cleared the interrupted-task alert. Removed that clearing behavior; browser reload verified the persisted interruption warning remains visible with rebind prompt.
- Browser space 4 finished. Current main server exec session 74931. Latest production build includes modal stacking fix and interruption alert fix.
- Completion remains unproven pending remaining audit; no write was approved in this crash scenario.

## Enforced write policy

- Extracted per-turn WritePolicy, used by the actual Pi tool adapter. User rejection disables all further write approvals for that turn, preventing bypass by changing tool or parameters. Reads remain available.
- Write transport failure or MCP write error disables later writes in the same turn. A new explicit user message starts a new policy instance.
- Deterministic tests verify rejection bypass prevention, transport failure lockout, and waiting for an already-started write after stop. Thirteen TypeScript tests pass.
- This closes the host-side stop-wait invariant with direct adapter-policy tests; real Word/stdio edit and cancellation/STA tests provide separate evidence. No claim of COM rollback is made.

## Requirement-level audit

- Added `docs/acceptance.md` mapping requirements to concrete evidence and remaining gaps.
- Expanded real Word coverage: insert/delete, apply localized heading style, detect a real heading-level gap, accept revision. Full Python suite passes 9 tests in 16.89s.
- Codex ephemeral integration check session 67949 launched with only word_get_document_info exposed and an intentionally invalid ID (no document content requested). Model requests timed out before tool invocation; remains live/retrying as last observed. Do not call this verified client execution.
