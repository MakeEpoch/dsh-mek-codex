# Codex 会话操作服务

`mekCodexBridge` v1 是 MEK Codex 在 DSH Host 发布的 Cordis 服务。装在同一 profile 的可信插件可以通过可选注入调用。MEK Bot 在主 Bot 当前私聊中提供相应工具。可以直接请主 Bot 按标题查找已有会话，或者在指定目录新建会话。两种操作都使用 MEK Codex 的持久会话。

| 方法 | 参数和行为 |
| --- | --- |
| `list` | `{searchTerm?, cursor?, cwd?, archived?}`，查询会话 |
| `create` | `{cwd}`，在指定绝对路径创建持久会话 |
| `status` | `{threadId, requestId?}`，查询会话、当前轮次和发送回执 |
| `attach` | `{threadId}`，接入现有会话，返回本 Host 是否持有写入 |
| `follow` | `({threadId}, listener)`，按会话跟进状态和可见进度，返回退订函数。额外账号启动并核验后异步返回，可统一用 `await` 获取 |
| `send` | `{threadId, requestId, text}`，在指定会话开始新轮次 |
| `queue` | `{threadId, requestId, text}`，在已接入的会话加入待发消息 |
| `steer` | `{threadId, turnId, text}`，向指定运行中轮次追加指令 |
| `interrupt` | `{threadId, turnId}`，停止指定运行中轮次 |
| `history` | `{threadId, cursor?}`，分页读取轮次和 Codex 回复 |
| `readTurn` | `{threadId, turnId}`，读取指定轮次状态和回复 |
| `subscribe` | `(listener)`，收到变化信号后重读所需状态，返回清理函数 |

查询包含本机默认账号和已登录的额外账号。额外账号的会话 ID 形如 `cx:<账号ID>:<会话ID>`。调用方应原样传递这个 ID，状态与跟进通知也返回完整 ID。已退出的账号需要重新登录后才能访问其会话。Bot 新建会话仍使用本机默认账号。

Bot 新建会话时，如果工作目录精确匹配唯一已登记的原生项目根目录，Codex 会在创建时保存该项目的归属。目录未登记、只匹配项目的子目录，或有多个项目登记同一个根目录时，会话按原流程创建。已有会话的归属保持原样。已打开的网页通过现有事件主题刷新列表，并保留已加载的历史页。

网页和服务共用运行时及会话写入互斥。原客户端仍占用会话时，调用方可以查状态，写入须等原客户端释放。操作运行中轮次时校验实际轮次 ID。审批在 Codex 面板处理。网页实时更新沿用公共 MEK SSE。

同一会话重复提交相同的 `requestId` 与文本时，`send` 返回已保存的回执。提交后未取得轮次 ID 时保留「发送待核实」状态。`queue` 返回排队结果，轮次开始后才能查询到 `turnId`。

主 Bot 可以为选定的会话开启主动跟进，并在同一主 Bot 私聊中汇报阶段进度、待审批、阻塞、恢复和结果。`follow` 按轮次过滤相同运行状态和相同进度。已核实的阻塞使用 `state: 'blocked'`，`reason` 为 `waiting-input` 或 `system-error`。暂时读取不到快照时，恢复观察同一轮次的相同进度不会再次触发汇报。释放跟进会移除该会话的订阅，正在运行的 Codex 轮次继续执行。独立桌面或 SSH 客户端仍持有写入时，跟进可继续观察，写入由持有方控制。
