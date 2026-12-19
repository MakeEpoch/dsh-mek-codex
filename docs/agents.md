# MEK Agents 0.3

DSH 侧栏选择 **MEK Agents**。包名、面板 ID、已安装的配置、Codex 原生数据和旧 Bot 服务保持兼容。升级前等运行任务和待审批项处理完。新版需要 Node.js 22.19+（含内置 node:sqlite），DSH 同一 Web profile 安装 dsh-mek-events。无需同时安装所有 CLI。

## 使用

- 左上角 **MEK Agents ▾** 查看命令检测结果、设置默认引擎、管理独立工作空间。默认值及按项目的最近选择保存在这个浏览器。命令存在不等于账号已登录。用运行 DSH 的用户完成各 CLI 的登录；服务进程的 PATH 可能与终端不同。
- **新聊天** 选 Agent 和绝对目录。Codex 继续使用原生项目；其他 Agent 可以选同一项目，或按新目录分组。侧栏按引擎筛选，或看正在运行的会话。切换对话不停止工作。模型选项在进入会话后显示，权限使用各 CLI 原生配置。不同 CLI 可能自行执行工具，面板不是沙箱；只有引擎发起的审批会在此显示。额外引擎只提供单次审批，五分钟未处理则取消。图片、排队、插话、语音、额度等深度集成仍是 Codex 专有功能。
- 其他引擎在新聊天里填好目录后可 **查找此目录的原生会话**。Claude Code 按精确 cwd 读取标准本机项目记录；ACP 要求 session/list 和 session/load。选择记录会读取历史，ACP 需要临时启动进程；不会发送提示词。导入为一次性文本快照，不持续跟踪外部客户端。已有会话自动去重。再次发送前先确保外部客户端已停止写入，非 Codex 引擎不提供通用外部占用检测。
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

默认命令：OpenAI codex app-server、claude（结构化 stream-json）、opencode acp、gemini --acp、pi-acp（需另装适配器和 pi）。扩展使用 stdio ACP v1；模型、历史、恢复、工具与取消取决于对端支持。未声称提供客户端文件读写或终端服务。不支持恢复的引擎断开后只能预览或接力。

非 Codex 的会话索引、文字快照、运行回执在配置的 stateDir 下 agents.sqlite，文件权限 0600；受管工作树位于 workspaces 下。归档不是删除。不要把状态目录加入版本控制。首次订阅和重连走共享 agents.sessions 元数据快照，活动更新只发单条元数据，打开的会话再按需读取。执行未确认不会自动重发，核对原客户端后才可手动继续。

## 验收

- npm test、npm run build、npm run check、npm run test:client。测试覆盖真实子进程协议夹具、审批隔离、异常退出、持久化、回执、临时 Git 仓库。
- 在仅有测试命令的环境中运行 node scripts/agent-smoke.mjs claude opencode pi gemini。使用隔离 HOME 和本地模拟模型，CLI 需要在 PATH 中；可通过 CLAUDE_BIN 指定程序。不要在继承个人认证和自定义模型配置的环境中运行。真实 CLI 测试不代表线上账号额度或模型质量验收。
