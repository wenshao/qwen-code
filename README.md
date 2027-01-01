# Managed task tree P11a screenshots

These screenshots are UI evidence for QwenLM/qwen-code PR #23633, captured from the production preview in the P11a verification run at commit `3adcad01121bb72daa60c7aa4c2bbd7f0cb1be65`.

- `a6-tree-*`: narrow and desktop task-tree views with two turns in one destination session.
- `a6-detail-*`: selected delegation detail view.
- `a6-target-*`: destination-session view after following the task link.
- `a6-revoked-*`: revoked-context state after refresh.
- `390`: narrow viewport; `1280`: desktop viewport.

The fixture values are synthetic (`ws-a`, `review-session`, `feature/review`, and placeholder commit text). No production workspace, user content, credential, or service endpoint is included.

Source verification notes: `.qwen/e2e-tests/p11a.md` in the product worktree records 4/4 production-preview delegation cases, 6/6 workspace-tool cases, and the related focused test passes. The product branch contains no screenshot files; this branch is hosted separately on the author's public fork only for PR evidence.
