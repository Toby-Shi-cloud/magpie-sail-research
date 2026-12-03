# Sail Research

Magpie 供应商插件 `sail-research-managed` 接入 Sail Research，并提供实时服务档位、Flex 和自动 Batch。插件同时保留 Sail 对响应存储和缓存参数的要求。

## 安装和登录

在插件目录执行：

```sh
magpie plugin add "$PWD"
magpie plugin login sail-managed
```

登录后，在 Magpie 的供应商列表中选择 **Sail Research**。插件声明的模型包括 DeepSeek、Kimi、GLM、Gemma、NVIDIA Gemma 和 Qwen 变体，具体以 Sail 当前可用模型为准。

## 设置

设置页位于 **供应商 → Sail Research → Sail 服务档位**。默认配置如下：

```json
{
  "mode": "asap",
  "size": 16,
  "waitMs": 1500
}
```

也可以使用命令行：

```sh
magpie plugin options sail-research-managed '{
  "mode": "asap",
  "size": 16,
  "waitMs": 1500
}'
```

`size` 是批次达到后立即提交的最大请求数，范围是 1 至 100000。`waitMs` 是攒批窗口，单位为毫秒。

## 服务档位

| 模式 | 行为 |
| --- | --- |
| `asap` | 实时发送，使用 Sail 的 ASAP 服务档位。 |
| `balanced` | 实时发送，使用 Sail 的 Balanced 服务档位。 |
| `adaptive` | 先观察短时间流量，达到阈值后自动进入 Batch。 |
| `flex` | 使用 Responses API 的 Flex 后台请求并轮询结果。 |
| `batch` | 使用 Sail 原生 Batch。 |

`asap` 和 `balanced` 支持 Chat Completions、Anthropic Messages 和 Responses。其他模式使用 Responses API。流式请求在后台模式下会等待结果，并通过重放返回流式事件。

## 自动 Batch

`adaptive` 模式以账号和请求流量为依据。当短窗口内请求数超过阈值后，后续请求按模型、账号和窗口合并为 Batch。达到 `size` 立即提交，未达到时在 `waitMs` 到期后提交。

请求取消时会从尚未提交的批次移除。批次提交后，插件轮询状态并按 `custom_id` 将结果交回原请求。批次过大时会拆分，并让受影响的请求回到 Flex 路径。

## 存储和隐私参数

Sail 的后台服务会保存响应。插件会处理 Magpie 传入的存储标记：

- 实时模式保留调用方的 `store` 和缓存设置。
- 后台模式拒绝显式 `store: false`，除非请求经过插件的存储标记转换。
- 插件使用保留工具名和 `prompt_cache_key` 标记在 Magpie 网关与 Sail API 之间传递存储意图，发送到 Sail 前会移除这些标记。

如果请求要求 Sail 不保存响应，插件会返回错误，不会静默改变该要求。

## 支持的接口

插件只接受 POST 请求。实时模式支持：

```text
/v1/chat/completions
/v1/messages
/v1/responses
```

后台和 Batch 模式只接受 `/v1/responses`。不支持的接口、服务档位或存储约束会返回 `sail_error`。
