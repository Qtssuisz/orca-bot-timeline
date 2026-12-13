# Bot Timeline (Orca plugin)

[中文说明](#中文说明)

An [Orca](https://github.com/stablyai/orca) plugin. It records when each bot and the workers it started were busy, and when they were waiting on you, and draws that as a horizontal timeline. It also shows which model ran and how many tokens it used. It covers this computer and the Orca servers it is paired with.

![Timeline, dark theme (demo data)](docs/screenshots/timeline-dark.png)

## What you get

| Where | What |
| --- | --- |
| Editor tab **Bot Timeline** | <ul><li>One line per bot, with its workers in smaller rows beneath, grouped by host. Green means working; amber means waiting for approval or for a person.</li><li>Each row starts with the model provider's mark. The two columns on the right are the bot's busy time and its new tokens. Busy time is counted once when the bot and its workers overlap.</li><li>The view opens on the stretch that has data, zoomed so that a 5-minute block is at least 15 px wide. Time the plugin did not record is left blank, with a faint band along the time axis.</li><li>Blocks too close together to tell apart are drawn as one block marked ×N; click it to see each one.</li><li>Bots with no activity fold into one line.</li></ul> |
| Status bar (left) | For example `3 working · 1 waiting`. It turns to the warning colour when something waits on you. Hover for the list; click to open the timeline. |
| Right sidebar **Bots** | Who is busy and who waits on you right now, grouped by bot. Each row shows how long it has been at it and what it is doing: the agent's last reply, else the task title, without task set-up lines or file paths. A bot's own line is called **Home**. Rows waiting on you come first and are highlighted. |
| Command palette | `Bot Timeline: Open`, shortcut `⌘⌥⇧L` (`Ctrl+Alt+Shift+L`). |

The status bar, the sidebar button, the command and the shortcut all open the timeline directly.

**Language:** Settings › Bot Timeline › Language: *Auto* (the default, follows Orca's language), *English* or *中文*.

Timeline controls:

- **Zoom:** the `−` / `+` buttons, `⌥` + wheel, a trackpad pinch, or the `-` / `+` keys once the timeline has focus. A faint hint beside the buttons says so. `⌘` + `=` / `⌘` + `-` zoom Orca's whole window instead, because Orca takes those keys first.
- **Pan:** drag, or use `←` / `→`.
- **Jump to now:** `T`.
- **Change day:** `[` / `]`.
- **Details:** hover a block to see the task, the agent's last words, the model, and the tokens split into input, cache write, output and cache read. Click to pin the details; `Esc` unpins them.
- **Open a workspace:** double-click a name to open that workspace on this computer.

![Block details (demo data)](docs/screenshots/timeline-detail.png)

## Install

Install from Git with the Orca CLI:

```sh
orca plugin install https://github.com/Qtssuisz/orca-bot-timeline
```

Orca shows what the plugin asks for, below, and asks you to approve it.

## Permissions

| Asked for | Used for |
| --- | --- |
| `trusted-worker` | <ul><li>Runs the `orca` CLI: `orca worktree ps` every 30 s, `orca environment list`, `orca plugin list` and `orca plugin open`.</li><li>Reads the Claude Code and Codex session logs on this computer, read-only: only timestamps, model ids and token counts, never conversation text.</li><li>Creates one empty file, `~/.orca/bot-timeline/Bot Timeline` (or `Bot 时间轴`), that the timeline opens in.</li></ul> |
| `agent:read` | Hears agent status changes, so a change is re-read within seconds. |
| `workspace:read` | Matches paths to workspaces, and finds the timeline's folder project. |
| `workspace:write` | `workspace.open` (to show a workspace you double-click) and `project.setHidden` (to keep the timeline's folder out of the sidebar). |
| `storage:own` | The plugin's own store, which keeps 35 days of history. |
| `settings:own` | The plugin's one setting, Language. |

Why a file outside your repositories? Orca's plugin API opens editor tabs only for files inside a workspace. To keep your repositories untouched, the plugin keeps its file in `~/.orca/bot-timeline/` and opens it with `orca plugin open --editor`. Orca adds that folder as a folder project, and the plugin then hides the project from the sidebar. If opening ever fails while the project is hidden, the plugin shows the project again and stops hiding it.

## Where the data comes from

- **Busy and waiting:** `orca worktree ps --json` reports each workspace's bot and its agents' states. A row counts as waiting when an agent is `blocked`, `waiting` or `permission`. It counts as working when the workspace or an agent is `working`. Anything else is idle and is not stored.
- **Paired Orca servers:** the same call covers the servers this Orca is paired with. A server the call leaves out gets its own `--environment` read.
- **Model and tokens:** read from the Claude Code logs in `~/.claude/projects/` and the Codex logs in `~/.codex/sessions/` on this computer. Only new bytes are read on each pass.
- **New tokens:** input + cache write + output. Cache reads are shown apart and not counted, because they re-read context the model already has.

## Known limits

- **Paired servers show status only.** Remote hosts show busy and waiting but no model name or tokens, because their session logs are on the other machine and the CLI does not report them. The plugin shows "no data" and never 0.
- **Claude sub-agent logs** (`subagents/*.jsonl`) and Claude accounts under another `CLAUDE_CONFIG_DIR` are not read, so tokens on this computer run a little low.
- **Tokens are bucketed per minute,** so a block's edge can be off by up to a minute.
- **The sidebar shows the provider as one text glyph** (✳ Anthropic, ֎ OpenAI, otherwise the initial), because Orca's components panels cannot draw images yet.
- **Orca cannot translate manifest titles,** so the command, panel, setting and status-bar placeholder titles are in English. Everything the plugin draws follows the Language setting.
- **Only while Orca runs:** the plugin records only while Orca is running. Time when it was closed is left blank, not counted as idle.

## Development

```sh
orca plugin dev load . --json        # first load returns approval_required with the fingerprint
orca plugin test . --json            # unit tests (recording, log parsing, token attribution, worker)
npx -p typescript@5.6 tsc -p .       # type check (src/node.d.ts has the few Node types used)
orca plugin check . --json           # renders the sidebar scenarios, checks the editor
orca plugin shot . --editor dev/demo-many.bottimeline --width 1400 --height 820
```

Open a file whose text is `{"demo":"many"}`, `{"demo":"few"}` or `{"demo":"empty"}` to see demo data; see `dev/`. The screenshots here use demo data only.

## Credits

Provider marks come from [Lobe Icons](https://github.com/lobehub/lobe-icons) (npm `@lobehub/icons-static-svg` 1.107.0), under the MIT licence; see `editor/icons.ts`. The marks are trademarks of their owners.

## License

MIT, see [LICENSE](LICENSE).

---

## 中文说明

一个 [Orca](https://github.com/stablyai/orca) 插件。它记录每个 bot 和它开的 worker 什么时候在干活、什么时候在等你，画成一条横向时间轴，并标出用的是哪个模型、用了多少 token。本机和配对的 Orca 服务器都会记录。

![时间轴，浅色（演示数据）](docs/screenshots/timeline-light-zh.png)

### 有什么

| 位置 | 内容 |
| --- | --- |
| 编辑区标签页「Bot 时间轴」 | <ul><li>每个 bot 一条主线，它开的 worker 是下面的小行，按主机分组。绿色是在干活，琥珀色是等批准或等人。</li><li>每行前面是模型供应商的图标。右边两列是这个 bot 的干活时长和新 token。干活时长按 bot 去重：bot 和它的 worker 同时在干活只算一次。</li><li>打开时自动对准有数据的时段，缩放到 5 分钟的块至少 15 像素宽。没记录的时间留白，只在时间轴顶部画一条很淡的细带。</li><li>挨得太近分不清的几段，合成一块并标 ×N，点开能看每一段。</li><li>没有活动的 bot 折叠成一行。</li></ul> |
| 底部状态栏左侧 | 例如 `3 在干活 · 1 等你`。有人等你时变成警告色。悬停能看到列表，点一下打开时间轴。 |
| 右侧边栏「Bots」 | 现在谁在干活、谁在等你，按 bot 分组。每条右边是已经干了多久，下面一行是它在做什么：优先用 agent 最后一句回复，没有就用任务标题，去掉派单套话和文件路径。bot 自己那条叫「主线」。等你的排在最前面并高亮。 |
| 命令面板 | `Bot Timeline: Open`，快捷键 `⌘⌥⇧L`。 |

状态栏、侧栏按钮、命令和快捷键都会直接打开时间轴。

**语言：** 设置 › Bot Timeline › Language：*自动*（默认，跟随 Orca 的语言）、*English* 或 *中文*。

时间轴操作：

- **缩放：** 顶部 `−` / `+` 按钮、`⌥` + 滚轮、触控板双指捏合，或者点一下时间轴后按 `-` / `+`。按钮旁边有一行很淡的提示。`⌘` + `=` / `⌘` + `-` 会缩放整个 Orca 窗口，因为 Orca 先拿走了这两个键。
- **平移：** 拖动，或者按 `←` / `→`。
- **回到现在：** `T`。
- **换一天：** `[` / `]`。
- **详情：** 鼠标停在块上看任务、agent 最后说的话、模型和 token；点一下固定，`Esc` 取消。
- **打开工作区：** 双击名字，在本机打开那个工作区。

### 安装

用 Orca 命令行从 Git 安装：

```sh
orca plugin install https://github.com/Qtssuisz/orca-bot-timeline
```

Orca 会列出插件要的权限，请你确认。

### 权限

| 权限 | 用来做什么 |
| --- | --- |
| `trusted-worker` | <ul><li>调 `orca` 命令行：每 30 秒一次 `worktree ps`，以及 `environment list`、`plugin list` 和 `plugin open`。</li><li>只读本机 Claude Code 和 Codex 的会话记录，只取时间、模型 id 和 token 数，不读对话内容。</li><li>建一个空文件 `~/.orca/bot-timeline/Bot 时间轴`，时间轴就开在这个文件上。</li></ul> |
| `agent:read` | 收 agent 状态变化，几秒内补读一次。 |
| `workspace:read` | 把路径对到工作区，并找到时间轴文件所在的文件夹项目。 |
| `workspace:write` | `workspace.open`：双击名字时打开那个工作区。`project.setHidden`：把时间轴的文件夹从左栏隐藏。 |
| `storage:own` | 插件自己的存储，保留 35 天。 |
| `settings:own` | 插件唯一的设置项「语言」。 |

为什么文件放在仓库外面？Orca 的插件接口只能打开工作区里面的文件。为了不碰你的仓库，插件把文件放在 `~/.orca/bot-timeline/`，用 `orca plugin open --editor` 打开。Orca 会把这个文件夹加成一个文件夹项目，插件再把它从左栏隐藏。如果隐藏后打不开，插件会把它重新显示出来，并且以后不再隐藏。

### 已知限制

- **配对服务器只显示状态。** 远程主机只有干活和等人，没有模型名和 token：它们的会话记录在那台机器上，命令行也不提供这些数据。插件显示「无数据」，不画成 0。
- **部分会话记录没读。** Claude 子 agent 的记录（`subagents/*.jsonl`）和用别的 `CLAUDE_CONFIG_DIR` 登录的账号都没读，所以本机 token 会偏少一点。
- **token 按分钟归到块上。** 块的边界附近可能有一分钟以内的误差。
- **侧栏的供应商标记是文字符号**（✳ Anthropic、֎ OpenAI，其余用首字母）。Orca 的组件面板暂时不能显示图片。
- **manifest 里的标题没法翻译。** 所以命令、面板标题、设置项名和状态栏的占位文字是英文。插件自己画的界面都按「语言」设置显示。
- **只在 Orca 开着时记录。** Orca 关着的时段留白，不算成空闲。

### 图标来源

供应商图标来自 [Lobe Icons](https://github.com/lobehub/lobe-icons)（npm `@lobehub/icons-static-svg` 1.107.0），使用 MIT 许可，见 `editor/icons.ts`。这些图标是各自所有者的商标。

### 许可

MIT，见 [LICENSE](LICENSE)。
