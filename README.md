# Sail Research for Magpie

从 GitHub 安装 v1.0.0，然后用 Sail API Key 登录。

```sh
magpie plugin add 'github:Toby-Shi-cloud/magpie-sail-research#v1.0.0'
magpie plugin login sail-research
```

如果已经克隆仓库，也可以在仓库根目录安装。

```sh
magpie plugin add "$PWD"
magpie plugin login sail-research
```

从旧版 `sail-managed` 升级时，用已有的 Sail Key 登录新供应商，并将路由组里的旧模型引用改为 `sail-research/…`。

## 服务档位

供应商设置页可选 Flex（初始默认值）、Balanced 或 ASAP。普通模型按请求的 `service_tier` 选档，省略或传 `auto` 时使用插件设置。`default` 对应 Sail 的 ASAP。Qwen3.6-35B-A3B 仅提供 Flex。

插件通过 Magpie 的模型字段 `serviceTiers` 声明可用档位。在 Magpie 0.1.5519 上，网关的 `/v1/models` 会列出固定档位的模型 ID，普通模型的条目可能省略 `service_tiers`。

在 Magpie 路由组模型选择器中，可将同一个模型的不同档位作为独立成员添加。例如：

```sh
magpie group add sail-mix models=sail-research/moonshotai/Kimi-K3.1-Pro:flex,sail-research/moonshotai/Kimi-K3.1-Pro:balanced
```

带后缀的模型固定使用该档位，优先于请求参数和设置。插件发送时会还原 Sail 模型 ID。

普通模型通过 Responses 接入，Magpie 将 Chat Completions 和 Messages 请求转换为 Responses。固定 ASAP 和 Balanced 的模型另支持两个协议的原生转发。Flex 逐条提交后台 Responses 请求并轮询，流式客户端在完成后收到回放。Flex 固定发送 `background: true` 和 `store: true`，覆盖客户端传入或 Magpie 协议转换生成的 `store: false`，以便轮询已保存的响应。ASAP 和 Balanced 会将 `store: false` 传给 Sail。Sail 接受该兼容参数，处理请求时仍可能临时保存数据。

余额卡使用 Magpie 的余额历史记录，至少两次有效采样后显示走势。旧版自动组批实现保存在 `codex/batch` 分支。

[官方模型和档位](https://docs.sailresearch.com/pricing.md)
