# claude-usage-band

Claude Code 的用量 mod，在输入框上方显示一行，桌面 app 和终端都能用：

<img src="docs/screenshot.png" width="795" alt="输入框上方显示 speed 137 t/s、cost $0.74、cache 59m">

| 项目 | 含义 |
| --- | --- |
| `speed` | 主会话上一次回复的输出速度（token/秒） |
| `cost` | 当前会话的累计费用，与 `/cost` 一致 |
| `cache` | prompt 缓存还有多久过期；少于 10 分钟时变色。会话空闲时后面还会显示多久后自动压缩 |

## 包含两个 mod

- **usage-band**：上面这一行显示。
- **idle-compact**：usage-band 依赖它，会一起安装。

> **注意：idle-compact 会自动压缩你的会话。**
> 会话空闲到缓存过期前 5 分钟（默认是最后一次请求后 55 分钟），且上下文超过 40,000 token 时，它会执行一次 `/compact`。
> 压缩本身会消耗一次请求的用量。不想要的话见下面的“配置”。

## 安装

在**终端**里启动 `claude`，输入：

```
/plugin install usage-band --marketplace PenK1nG/claude-usage-band
```

按提示输入 `y` 添加 marketplace，安装范围选 **user**。

或者直接在 shell 里执行：

```bash
claude plugin install usage-band --marketplace PenK1nG/claude-usage-band
```

用 user 范围装好后，桌面 app 的本地 Code 会话也会加载（新开一个会话即可）。
也可以只用桌面 app 安装：输入框旁的 **+** → Plugins → 添加 marketplace `PenK1nG/claude-usage-band` → Add plugin。

需要支持 mod（function hooks）的较新版本 Claude Code（在 2.1.341 上验证过）。

## 配置

idle-compact 的选项，可以在 Claude Code 的配置菜单里改：

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| `ttlMinutes` | 60 | prompt 缓存时长。5 分钟缓存填 5 |
| `marginMinutes` | 5 | 过期前多少分钟压缩 |
| `minContextTokens` | 40000 | 上下文小于这个值就不压缩 |
| `instructions` | 空 | 相当于 `/compact` 后面跟的说明 |

- **关闭自动压缩、只保留显示**：把 `marginMinutes` 设成和 `ttlMinutes` 一样（默认配置下填 60）。
- **用 5 分钟缓存时**：`ttlMinutes` 填 5 的同时，`marginMinutes` 要小于 5（例如 1），否则不会压缩。

## 开发

```bash
claude plugin validate ./usage-band
```

```bash
claude plugin test ./usage-band
```

```bash
claude plugin test ./idle-compact
```
