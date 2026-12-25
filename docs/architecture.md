# YCore 加载项架构

- apps/word-panel 提供唯一的聊天入口。React 面板在 WebView2 本地加载，wordBridge 传递命令和流式事件。
- apps/word-addin 管理 VSTO 生命周期、文档窗口身份、命名管道和 Word COM。只有宿主执行文档操作。
- apps/agent-server 的入口为 src/word-runtime.ts。它处理 SQLite 历史、审批和模型命令。model-service.ts 负责参数与并发校验，model-config.ts 封装 pi 模型配置和登录。没有工作台 HTTP 监听或自建 MCP 进程。
- word-turn.ts 组装 Agent、Skills、工具和写入策略。请求批准与完全访问权限共用文档身份检查、写入回读和失败保护。
- installer 与 scripts/package-word.* 负责按当前入口打包、安装、覆盖更新和修复。仅打包本次 TypeScript 编译产生的模块。安装目录下的 Word 和 WebView 数据由安装程序独立保留。

## 后续接入 WPS 文字

v0.2.1 仅注册 Microsoft Word。保留独立的面板消息接口和 document-host.ts 操作契约。新宿主需要实现加载入口、窗口绑定、消息传输和文档操作适配。WPS 的安装检测与注册应独立于 Word VSTO。面板中与 WebView2 相关的消息发送和事件订阅集中在 wordBridge.ts。

接入前需按实际 WPS 版本验证选区、未保存文档、另存为、多窗口、修订、原生公式、样式、节和页眉页脚、撤销与停止。未支持的操作应明确报告并从模型工具中排除。聊天记录按宿主及文档隔离，兼容现有 Word 数据键。原工作台长上下文和 WPS 验收记录仅供历史对照。
