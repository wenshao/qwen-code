# Sidebar session restore

[English](sidebar-session-restore.md) | [简体中文](sidebar-session-restore.zh-CN.md)

## Problem and scope

Reload loses the six foreground visits and the transcript reading point. The composer already flushes on page exit, but session IDs alone can collide. Restore work in this tab without navigating or sending. Navigation history, sidebar scroll anchoring and managed chat are unchanged.

## Design

- `session-visits.ts` uses the sidebar daemon runtime to namespace `sessionStorage` by a SHA-256 digest of endpoint and credential context. Keep up to six ordered digests of workspace (or standalone) and session, never paths, raw IDs, credentials or content. `RecentSessions` resolves them against the current trusted, non-deleted catalog only. Missing pages may omit shortcuts; no extra fetches.
- `session-reading.ts` and `useRecentSession` keep previews and folds in memory. Save only bounded record identity digests and geometry on pagehide or departure. Match against live history under the existing pagination limit; fall back to live content on a miss.
- Scope daemon session drafts by runtime, workspace and session in `useComposerCore`. Reuse the composer storage and attachment lifecycle. Never import ambiguous legacy session drafts. Digests are identifiers, not encryption. A credential change starts a new scope.

## Acceptance and limitations

Reload after visiting two workspaces sharing an ID. Verify order, reading offset, separate unsent drafts and no submission. Switch daemon, revoke trust, delete a session and block or corrupt tab storage: no fabricated rows or cross-scope restores. Storage failure may limit recovery to memory. No open decisions.
