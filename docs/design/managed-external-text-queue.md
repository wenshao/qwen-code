# EXTERNAL text holding queue (A2)

[English](managed-external-text-queue.md) | [简体中文](managed-external-text-queue.zh-CN.md)

## Boundary

[A1](managed-external-text-snapshot.md) freezes one reference only in memory. `claim` takes all queued inputs and `startNext` interprets non-text as ordinary attachments. Neither understands this format. Reserve a sequence in `ma_user_message` with state `external_held`, never `queued`. This is storage only, not an executable FIFO barrier. No ordinary input, public receipt, preview, Hosted, UI or wake-up changes for callers. A3 must define ordering and authorized structured consumption before activation.

## Admission and recovery

`JdbcManagedUserMessageStore` shares the session lock, 32-item bound and command namespace. Digest the closed reference and trusted identities, not live bytes. Reserve the key with an opaque owner token before A1 reads outside SQL. Concurrent callers cannot read through a reservation. Under lock, recheck submission, model and private EXTERNAL authority. A fresh admission also requires the reference's current scope revision. Commit the explicit snapshot, sequence, revision and replacement receipt together. Close retires held rows.

Replay of a committed hold checks current authority and ownership and verifies persisted identity and bytes without file I/O. It does not require the live scope revision to equal the original reference, so a committed snapshot survives a context or scope-revision change while the private EXTERNAL binding remains inspectable; during mount maintenance or a non-inspectable binding, replay fails closed. A3 must revalidate the current scope before consumption. A replay requires the original closed reference; re-previewing produces a new reference and is a different request (idempotency conflict), not a replay. A changed or malformed held row or receipt fails closed as a typed conflict and is not a new submission. A missing command receipt is indistinguishable from a new key; losing that row requires operator reconciliation. A held insert advances the queue revision but never makes the session ready or claimable. Held rows share the 32-item bound and have no public receipt or withdraw, so a full held set backpressures ordinary submits until close, archive or A3 consumption. `message_id` values beginning with `ext:` are a storage invariant for held snapshots: receipts and side-query admission exclude that prefix, while ordinary producers use the `umsg_` namespace. Replay also reuses A1's 24 KiB and `text/plain` text contract; if that contract changes, live reads and persisted restore must change together.

Clean up only our own reservation on known failure. An interrupted resolver may leave a command fence without a message: fail closed pending operator reconciliation, never expire or resend automatically. A lost commit reply cannot delete a completed receipt.

## Acceptance

Run `ExternalTextQueueMySqlIT` against isolated MySQL 8.4 with simulated transport. Check concurrent keys, fresh-store replay after mutation, replay after a context change, stale fresh references, denial, rollback, malformed rows and receipts including trailing JSON tokens and duplicate keys, retirement and exclusion from claims. A fresh store tests SQL persistence, not a JVM crash or real Worker.
