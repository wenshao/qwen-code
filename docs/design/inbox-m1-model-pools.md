# Inbox M1: model pool settings

[English](inbox-m1-model-pools.md) | [简体中文](inbox-m1-model-pools.zh-CN.md)

## Problem and scope

A pool can contain a model the settings view does not authorize. The SDK accepted that inconsistent response, and the generated settings schema omitted pools. M1 aligns the configuration and response contracts, not UI, execution or fallback selection.

## Contract

- Settings (`serve-inbox-agent-schema.ts`) accepts omitted `modelPools` without migration. Every mode except `off` still requires `modelServiceId`. A supplied list is nonempty with unique pool IDs. Each strict pool keeps `id`, `name`, `purpose`, `costTier` (`flash` or `high`) and ordered `members`.
- A member requires `modelServiceId` and boolean `enabled`. At least one member is enabled. Within a pool, reject duplicate pairs even across enabled states. Omitted `reasoningEffort` is distinct from each explicit Core tier (`low`, `medium`, `high`, `xhigh`, `max`). Preserve the pair and array order rather than sorting or deduplicating on write. Generated JSON Schema describes shape; runtime validation enforces relationships.
- Serve (`agent-settings.ts`) checks primary, execution and all member IDs, even disabled ones, against the current scope without trimming or case folding. Reject unauthorized writes before persistence (400) and unavailable saved models on read (503). Disabling a member does not grant access.
- The standalone SDK (`inbox-scheduler.ts`) mirrors the tiers without importing Core and checks returned settings against `modelServiceIds`. This detects inconsistent responses, not a substitute for server authorization.

## Acceptance

Round-trip legacy settings and ordered pairs through GET/PATCH. Reject empty lists, duplicate IDs or pairs, invalid tiers, missing flags, all-disabled pools and missing primary models outside `off`. Verify case and whitespace mismatches, revocation and unchanged storage after rejection. No open contract decisions.
