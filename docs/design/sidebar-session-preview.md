# Sidebar session preview

[English](sidebar-session-preview.md) | [简体中文](sidebar-session-preview.zh-CN.md)

## Problem and scope

Similar titles hide which task needs attention. Status follows potentially long PR lists, and hovering a row has no keyboard equivalent. Improve the shared details popover and touch sheet without changing navigation, search or list ownership.

## Design and limits

In `SessionDetailsTooltip.tsx`, put status before task progress and links. Prefer a continuation hint over idle when no background turn is present, and omit unknown client counts. Reuse `SessionProgress` for visible goals and latest turn start, and `chatHeader.openArtifacts` for a positive, settled catalog artifact count. Keep progress and counts off read-only surfaces. Preserve workspace, branch and lineage. `DaemonSessionSummary` has no last answer or recap; a session-wide count is not a last-turn result. Never inspect messages, errors or interaction payloads, generate summaries, fetch, resume or mark read for preview.

Reuse the 300 ms hover delay for visible keyboard focus on the anchor itself. Cancel on blur or Escape without activating the row. Keep touch on explicit details and preserve click-triggered dialogs. Avoid opening on child controls or during hover suppression.

## Acceptance and open questions

Exercise both variants with synthetic same-title sessions, missing or pending counts and restricted data. Check focus, dismissal, hover and no activation in `SessionDetailsTooltip.preview.test.tsx`; verify narrow/light/dark layouts in the combined browser pass. A future textual result needs an authorized list projection; none is assumed here.
