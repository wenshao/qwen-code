# Sidebar workspace fold

[English](sidebar-workspace-fold.md) | [简体中文](sidebar-workspace-fold.zh-CN.md)

## Problem and scope

Collapsing individual projects still leaves a long list of headers. S9 changes only the current host's project display in `WebShellSidebar.tsx`, its workspace selector, tests and translations. No new requests, persisted preferences, navigation, MRU or preview changes.

## Decisions

- After filtering and ordering, keep the first three as a small working set. There is no workspace pin flag or visit counter. Keep projects with pinned sessions or activity in the last seven days as additional proxies for frequent use. Always keep the primary, selected and connected projects, pending creations, unread, active and actionable work.
- Match secondary snapshots to their own queries by index, then to projects by cwd. Only a complete, fresh page with known old session activity or a confirmed empty page qualifies. Missing, stale, failed, partial and uncertain data stays visible. This may save less space on older hosts.
- Keep rows mounted for updates. A localized **Other workspaces** disclosure shows the count and restores rows in their original slots, not a second sorted list. Expand all reveals them. Search, explicit filtering, channel/date views, multi-select and workspace drag bypass folding; dragging a session into the list reveals targets.

## Acceptance

Use synthetic catalogs to check eligibility, order, visibility changes and interactions without writing the order. In joint browser verification check keyboard and touch disclosure, drag targets and contrast on desktop and mobile in both themes. No open questions.
