# Sidebar quick switching (S6)

[English](sidebar-switcher.md) | [简体中文](sidebar-switcher.zh-CN.md)

## Problem and scope

`useSessionSearch` already finds titles, IDs, Git metadata and transcript hits, but a newer substring or transcript can outrank the intended session. Reuse `SessionSearchDialog` and the existing Ctrl/Cmd+K palette where enabled. Do not register another shortcut, change command/settings precedence, navigation, history or server requests.

## Design

After existing scope and visibility checks, stably promote exact matches within each session group. In `sessionSearch.ts`, compare trimmed titles, bound PR numbers (42 or #42), branch names, worktree branches and slugs, and ID prefixes. Ignore case. Do not promote linked issues as PRs. Show matching Git or ID context alongside existing snippets. Managed candidates expose only title and ID for this ranking; use their existing case folding. Keep workspace-qualified identity, selection anchors, tie order and empty-query behavior. A short ID prefix can match many sessions; never auto-open one.

## Acceptance

Use synthetic fixtures in the adjacent tests. Older exact hits precede newer partial and content hits without losing snippets. Verify duplicate IDs across workspaces, current scope, keyboard selection and asynchronous updates. Check desktop and narrow layouts in both themes during integration. No open decisions.
