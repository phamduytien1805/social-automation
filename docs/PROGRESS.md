# Progress Log

> **New session? Read this file first, then `docs/architecture.md` (source of truth) and `docs/PRD.md`.**
> Update this file at the end of every work chunk.

## Decisions (confirmed by user)
- 2026-12-10: Personal, non-commercial use → n8n SUL OK; Meta app in Development mode, users added as Testers (no App Review).
- 2026-12-10: Keep one n8n workflow per user (future per-user config). Provisioning = declarative reconcile, triggered on account connect/disconnect/config change — never on login.
- 2026-12-10: Self-host n8n via Docker Compose (n8n + postgres + caddy).
- 2026-12-10: Implementation subagents use Sonnet 5.5.

## Phase status
| Phase | Status |
|---|---|
| 1. Foundation | in progress |
| 2. Walking skeleton (FB text via hand-built workflow) | not started |
| 3. Provisioning (reconcile) | not started |
| 4. Instagram + Threads | not started |
| 5. Composer + media + Publish Now | not started |
| 6. Scheduling | not started |
| 7. Hardening | not started |

## Log
- 2026-12-10: Architecture review done (docs/architecture.md). Repo initialized. Phase 1 started.

## Next steps
- See Phase 1 section once written.

## Blockers / needs from user
- (none yet)
