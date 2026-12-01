# 本地工作台架构

## 模块边界

Web 通过同源 HTTP/SSE 访问本地 Fastify 服务。服务监听 127.0.0.1，校验 Host/Origin，提供会话、绑定、模型配置、预览、任务和审批接口。

pi SDK 负责模型调用和 Agent 会话。适配层只注册 Word MCP 工具，不启用默认 shell 或任意文件写入。文档业务指令位于 workflows/document-workbench.md。

Word MCP 是可独立安装的 Python 包，通过 stdio 提供 21 个工具。各宿主可分别启动；COM 调用由专用 STA 线程串行执行，跨进程写入使用 Windows 命名互斥锁。

## 数据与生命周期

- .ycore-web/sessions.json 保存界面会话、文档元数据和任务状态。
- .ycore-web/pi-sessions 保存 pi 管理的模型上下文。
- .ycore-web/credentials.json 保存 Windows DPAPI 密文。
- MCP 操作数据库只保存参数摘要与回执，不保存正文与操作参数。

文档 ID 和范围引用在 MCP 重启后失效。服务重启清除绑定，保留文档名称供用户重新选择，未结束任务标记中断。不会凭历史文件名猜测目标。

写工具检查目标与原文，再持久化开始记录，执行 COM，保存回执。批量表格修改在写入前检查全部目标，但执行期间仍可能部分失败；撤销组不是事务。

交互审批属于宿主，MCP 始终检查目标和冲突。停止取消后续动作及待确认请求，已发出写操作需要等待结果或报告未知。绑定和配置更新与任务启动互斥。

SSE 用事件编号支持重连；事件流失效时 Web 查询持久化会话状态。会话聊天由工作台展示，模型权威上下文由 pi SessionManager 维护。

## 验证边界

后端测试覆盖存储、接口、凭据、审批、恢复与预览；Python 测试覆盖协议、STA、超时、回执与真实 Word 读写。浏览器和实际模型验证记录在 rebuild-progress.md，未完成验收不能由单元测试替代。
