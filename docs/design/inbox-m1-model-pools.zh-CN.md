# Inbox M1：模型池设置

[English](inbox-m1-model-pools.md) | [简体中文](inbox-m1-model-pools.zh-CN.md)

## 问题与范围

模型池可能引用设置视图未授权的模型。SDK 原先接受这种不一致的响应，生成的设置 schema 也缺少模型池。M1 对齐配置与响应契约，不涉及 UI、执行或回退选择。

## 契约

- Settings（`serve-inbox-agent-schema.ts`）允许省略 `modelPools`，无需迁移。除 `off` 外，所有模式仍要求 `modelServiceId`。提供列表时必须非空且池 ID 唯一。每个池严格保留 `id`、`name`、`purpose`、`costTier`（`flash` 或 `high`）和有序的 `members`。
- 成员必须有非 `inbox-http:` 的 `modelServiceId` 和布尔值 `enabled`（Inbox 专用 HTTP 决策路由不能作为模型池执行成员）。至少启用一名成员。同池拒绝重复组合，即使启用状态不同。省略 `reasoningEffort` 与显式指定任一 Core 档位（`low`、`medium`、`high`、`xhigh`、`max`）均不同。写入保留组合和数组顺序，不排序或自动去重。生成的 JSON Schema 描述结构，运行时校验字段间关系。
- Serve（`agent-settings.ts`）在写入时按当前作用域精确检查主模型、执行模型和全部成员 ID（包括禁用项），不去空格或折叠大小写，未授权写入在落盘前拒绝（400）。读取时与 #22576 保持一致，原样保留已保存的 `modelPools` 返回 200，避免锁死设置页并让 UI 标出不可用成员供用户修复。主决策模型不再授权时清空它并返回 `mode: 'off'`，保证 SDK 仍能接受用于修复的视图。禁用成员不能绕过授权。
- 独立 SDK（`inbox-scheduler.ts`）不导入 Core，镜像档位与 `inbox-http:` 排除规则，对照 `modelServiceIds` 检查主模型与执行模型，并允许 GET 视图返回暂时下线的池成员以配合 UI 修复。这能发现响应不一致，不能替代服务端授权。

## 验收

通过 GET/PATCH 往返旧设置与有序组合。拒绝空列表、重复 ID 或组合、非法档位、`inbox-http:` 池成员、缺失开关、全部禁用及非 `off` 缺主模型。验证大小写和空格不一致、授权撤销（GET 可读供修复、PATCH 400 拒绝）及拒绝后存储不变。无待定契约问题。
