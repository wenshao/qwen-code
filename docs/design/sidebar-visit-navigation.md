# Sidebar session back and forward

[English](sidebar-visit-navigation.md) | [简体中文](sidebar-visit-navigation.zh-CN.md)

## Problem and scope

Resume ranks distinct sessions; it cannot retrace A → B → A. S7 adds page-local navigation, not browser history traversal. No persistence, new requests for history, shortcuts, search or filter changes.

## Design

- `use-visit-navigation.ts` keeps up to 50 visits and a cursor per mounted sidebar. Changing daemon client clears the stack. Record only visible, active, settled connections. Identity is session ID plus trusted workspace cwd, or explicitly standalone. Ignore consecutive duplicates and live contexts.
- `WebShellSidebar.tsx` dispatches through existing workspace and standalone loaders. A traversal waits for the target connection rather than pushing a visit on click. Failure leaves the cursor intact; skip known deletions, permanently missing targets and inaccessible scopes. A partial catalog cannot prove absence.
- `VisitNavigation.tsx` uses localized, keyboard-accessible ghost buttons above Resume, disabled at boundaries and during transitions. The host still owns URL updates. No browser history calls.

## Acceptance and risks

Test A → B → C, back to B, forward to C, back to B then D (no forward); background churn, errors, repeated clicks, deletion, same IDs across scopes and daemon replacement. Check narrow and desktop layouts, both themes and keyboard focus with a mock daemon. A remote deletion not yet reported may fail once before being skipped. Reload clears visits. No open questions.
