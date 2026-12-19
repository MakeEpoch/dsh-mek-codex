# MEK Agents 0.3

DSH 侧栏选择 **MEK Agents**。包名、面板 ID、已安装的配置、Codex 原生数据和旧 Bot 服务保持兼容。升级前等运行任务和待审批项处理完。新版需要 Node.js 22.19+（含内置 node:sqlite），DSH 同一 Web profile 安装 dsh-mek-events。无需同时安装所有 CLI。

## MEK 项目

- 0.3.1 起，**添加项目 · 新建 / 导入** 可手动创建，或先选择一个 Agent，再选择项目、修改名称和目录后导入。多个项目可搜索后批量导入，若项目重复或目录不存在，整批不写入。Codex 使用原生项目，Claude 使用其项目记录，ACP 按会话目录列出，并合并已知的同引擎会话目录。
- 首次升级不会自动复制旧项目，之前的聊天仍在「最近」或置顶。导入复制名称与根目录，不复制对话正文，不继续跟踪或改动来源。可在侧栏的「原生会话」中按 Agent 跨目录查找聊天，或在项目里按目录接入。
- 不同项目可以共享部分或全部目录。名称与完整目录集合均相同才算重复，目录顺序不影响判重。聊天默认按最长匹配目录归属；若多个项目并列，未指定项目的聊天留在「最近」，不参与任何项目的批量归档。聊天旁的文件夹按钮可指定项目、移回最近或恢复自动归类；指定项目优先于目录，包括独立工作树。移除项目不删文件和对话。**归档聊天** 是另一项操作，会实际归档项目下各引擎的聊天。
- **项目菜单 → 合并到…**：选择保留的 MEK 项目，核对预览后确认。目标项目的 ID、名称、默认目录、置顶和分区不变，追加来源的非重复目录（合计最多 64 个）；已指定给来源的聊天转入目标，手动移回最近的聊天不变，其他聊天按新目录自动归类。仅移除来源的 MEK 分组，不改文件或原生项目。若预览后项目或归属有变化，需重新确认。
- 项目、分区、置顶和手动归属保存在 stateDir 下的 projects.sqlite，无需 Codex 在线。多标签页通过 agents.projects 共享快照。

## 设置与安装

齿轮 → **Agent 管理**：使用已有 CLI；未安装时显示来源和二次确认。Linux 宿主通过 npm 安装固定清单中的 CLI（Pi 包含 pi-acp），agy 使用 Google 发布清单、curl 和 tar，核对 SHA-512。仅写入 stateDir/cli 下各自的目录，不覆盖全局命令。可在 Host 配置设置 `allowAgentInstall: false` 关闭面板安装。**在 Agent 中登录** 提供宿主命令；不在 MEK 输入账号。Antigravity 桌面端可用不代表 CLI 已登录，请以 DSH 用户执行 `agy login`。

**Grok** 使用宿主已安装的 Grok Build CLI，依次查找 PATH、`~/.local/bin/grok` 和 `~/.grok/bin/grok`，也可指定 `agents.grok.command`。以 DSH 用户运行 `grok login`，在新聊天中选择 Grok。通过 `grok agent --no-leader stdio` 连接 ACP，按原生权限请求审批。侧栏显示该登录会话的周额度或月额度。已有同名自定义 ACP 配置时继续使用原配置。

侧栏默认展开已安装 Agent 的**剩余额度**。打开侧栏时查询，可手动刷新，15 秒内复用结果。Codex 使用 app-server，agy 使用 usage --json，Claude Code 与 Gemini CLI 使用已有 OAuth 授权，OpenCode 支持 Go API 配置。Grok 只读本机 CLI 的 `auth.json`（可用 `GROK_HOME`），向 `cli-chat-proxy.grok.com` 的 billing 接口查询周额度；统一计费账号改读月额度。Cursor 签发的登录改为执行 `grok usage --json`。该命令不可用时，侧栏仍提示在 Grok 终端运行 `/usage`。仅向对应的固定官方服务请求，不刷新或保存令牌。API 代理、Pi 和其他多供应商引擎未必有统一额度；不将 token 消耗量换算成剩余额度。**偏好设置** 可设置默认 Agent、按项目记忆及默认独立 Worktree。

## 会话输入区

按当前会话的能力显示，不把一个引擎的配置套到另一个引擎。切换模型后以 Agent 返回的选项和当前值为准。ACP 选项直接下发；Claude 按会话保存选项，在下一轮启动时传入。已断开时先点「继续此聊天」。

| Agent | 模型与模式 | 其他能力 |
| --- | --- | --- |
| Codex | 模型、推理档、模型提供的服务档位；「+」菜单进入或退出计划模式 | 独立审批方式、插话、原生排队 |
| Antigravity（agy） | 模型、思考强度、默认 / 接受编辑 / 自动 / 计划 | 原生命令、上下文占用、计划、工具状态 |
| Claude Code | 模型、effort、默认 / 接受编辑 / 计划 | 首轮初始化后读取命令；实际档位受模型版本限制 |
| OpenCode | 模型、effort、Build / Plan 等原生模式 | 动态命令、工具状态 |
| Gemini CLI | 模型、默认 / 自动编辑 / 计划 | 兼容旧版 ACP 模式与命令 |
| Pi | 模型、模型支持的思考档位 | 上下文占用、命令、工具状态 |
| Grok | 模型、推理强度 | 原生命令、工具状态 |

- 非 Codex 会话在 Agent 公布命令后可输入 `/` 或点击斜杠筛选，方向键选择、回车填入、再次回车发送。上下文百分比是窗口占用，不是账号剩余额度。计划和工具详情仅展示引擎上报的内容。
- Claude 和声明支持图片的 ACP 可添加、粘贴或拖入图片（最多 4 张，每张 4 MiB；PNG、JPEG、GIF、WebP），支持只发图片和查看历史缩略图。语音使用 DSH 转写到草稿，需配置语音服务。
- 非 Codex 运行中点击「排队发送」可追加最多 10 条，支持撤回。仅当前一轮明确成功时顺序发送；中断、失败或服务重启后暂停，核实后手动继续。不会把排队消息当作运行中插话。
- 模式可能改变编辑和命令的自动批准范围。不会主动开启跳过全部审批的模式。引擎回报的选项和功能随版本、模型及账号变化。

## 使用

- 左上角 **MEK Agents ▾** 查看命令检测结果、设置默认引擎、管理独立工作空间。默认值及按项目的最近选择保存在这个浏览器。命令存在不等于账号已登录。用运行 DSH 的用户完成各 CLI 的登录；服务进程的 PATH 可能与终端不同。
- 在「项目」右侧点 + 新建或导入项目。点击具体项目名称右侧的 + **新建聊天**，选择 Agent 和绝对目录。所有 Agent 均使用同一套 MEK 项目。侧栏按引擎筛选，或看正在运行的会话。切换对话不停止工作。模型选项在进入会话后显示，权限使用各 CLI 原生配置。不同 CLI 可能自行执行工具，面板不是沙箱；只有引擎发起的审批会在此显示。额外引擎只提供单次审批，五分钟未处理则取消。运行中插话和额度重置卡仍为 Codex 专有功能。
- 在侧栏打开 **原生会话**，选择 Agent，按标题或目录搜索已加载的记录。有下一页时可加载更多。也可在新聊天里按目录查找。只在接入时保存一次文字快照，重复接入会打开已有聊天。接入和浏览不会发送提示词。接入前请先停止外部任务，非 Codex 引擎没有通用的外部占用检测。
- agy 默认合并 CLI 与 Antigravity 两个数据目录的 ACP 列表，按原来的来源恢复会话。宿主显式指定了 `--app-data-dir` 时只使用指定来源。原目录缺失时，成功回放的历史可只读查看，点「接力」另选有效工作目录。
- Claude Code 从本机项目的 JSONL 读取用户和助手正文。Gemini CLI 通过本机项目索引读取 JSON 或 JSONL。Grok、OpenCode、Pi 和自定义 ACP 需要引擎提供 `session/list` 和 `session/load`。OpenCode v2 原目录缺失时优先从本机历史库读取匹配会话的正文。原生引擎未列出的记录不会自动补建。
- 会话菜单 **交给其他 Agent**：选择最近文字或单条消息，编辑后创建新会话，内容保留在草稿，确认后才发送。工具输出、附件、密钥配置不自动移交。聊天里的敏感文字需自行检查。
- 同目录运行多个任务时注意写入冲突。新聊天可选择 **独立 Worktree**（Git 仓库根目录、非 detached，基于已提交 HEAD，不复制本地修改）。完成后先提交改动、释放该工作空间的运行时，在 **工作空间** 查看差异和文件状态，再确认快进合并及清理。存在工作区修改、临时目录含忽略文件、活动任务、预览过期或分叉时不强制删除。分叉需在 Git 中审查合并后再清理。清理后历史仍可读，接力时请选择仍存在的目录。
- 配套 MEK Bot 主 Bot 当前私聊支持按引擎查找、创建、派工、查回执、跟进和停止；不代替人审批。旧 mekCodexBridge v1 仍只服务 Codex。

## 配置

在现有 codex-panel 行的 config 中设置，以下为可选示例，不要原样填入不存在的路径。命令和环境只从可信 Host 配置读取，不接受浏览器提交任意启动命令。自定义 id 用小写字母开头，后接小写字母、数字或短横线；每个账号/环境用独立且稳定的 id，不要把已有 id 改指另一个账号。

```yaml
- id: codex-panel
  config:
    codexBin: /opt/node/bin/codex
    agents:
      claude:
        command: /opt/node/bin/claude
        models: [sonnet, opus, haiku]
      opencode:
        command: /opt/opencode/bin/opencode
    acpAgents:
      - id: project-acp
        name: Project ACP
        command: /opt/tools/project-agent
        args: [acp]
```

默认命令：OpenAI codex app-server、claude（结构化 stream-json）、agy acp、opencode acp、gemini --acp、pi-acp（需另装适配器和 pi）。扩展使用 stdio ACP v1；模型、历史、恢复、工具与取消取决于对端支持。未声称提供客户端文件读写或终端服务。不支持恢复的引擎断开后只能预览或接力。

非 Codex 的会话索引、文字快照、运行回执在配置的 stateDir 下 agents.sqlite，文件权限 0600；受管工作树位于 workspaces 下。归档不是删除。不要把状态目录加入版本控制。首次订阅和重连走共享 agents.sessions 元数据快照，活动更新只发单条元数据，打开的会话再按需读取。执行未确认不会自动重发，核对原客户端后才可手动继续。

## 验收

- npm test、npm run build、npm run check、npm run test:client。测试覆盖真实子进程协议夹具、审批隔离、异常退出、持久化、回执、临时 Git 仓库。
- 在仅有测试命令的环境中运行 node scripts/agent-smoke.mjs claude opencode pi gemini。使用隔离 HOME 和本地模拟模型，CLI 需要在 PATH 中；可通过 CLAUDE_BIN 指定程序。不要在继承个人认证和自定义模型配置的环境中运行。真实 CLI 测试不代表线上账号额度或模型质量验收。
