# YCore 加载项架构

- apps/word-panel 提供唯一的聊天入口。React 面板在 WebView2 本地加载，wordBridge 传递命令和流式事件。
- apps/word-addin 管理 VSTO 生命周期、文档窗口身份、命名管道和 Word COM。只有宿主执行文档操作。
- apps/agent-server 的入口为 src/word-runtime.ts。它处理 SQLite 历史、审批和模型命令。model-service.ts 负责参数与并发校验，model-config.ts 封装 pi 模型配置和登录。没有工作台 HTTP 监听或自建 MCP 进程。
- word-turn.ts 组装 Agent、Skills、工具和写入策略。请求批准与完全访问权限共用文档身份检查、写入回读和失败保护。
- installer 与 scripts/package-word.* 负责按当前入口打包、安装、覆盖更新和修复。仅打包本次 TypeScript 编译产生的模块。安装目录下的 Word 和 WebView 数据由安装程序独立保留。

## 模型选择范围与 Word 执行

- 文档控制开启时，模型获得允许的工具定义与技能目录。面板的显式 @技能直接加载，其他技能通过 skill_load 按目录名称读取，可用 names 一次选择多项。专业流程与领域例外保存在对应的 SKILL.md。文档、附件和技能不能授予权限。context_require_approval 可将自动模式收紧为逐次确认。
- 复杂任务可用 context_task_state 维护待办和阻塞项。系统根据剩余任务和已分析块数请求补做，无进展、连续失败或多次重复调用时停止。用户拒绝写入或写入结果不明会锁定本轮写权限。只有确认未写入时才可修正后重试。
- 全文审阅由模型调用 context_plan_review 建立。模型指定维度、每块字符上限、分界段号和阅读顺序。系统负责连续覆盖、核对引用和快照。未启动计划时不会自动证明全文覆盖。word_outline 仅返回实际大纲，word_section 使用模型提交的首尾段号及已读版本。
- 当前文档通过 word_template.extract 按角色读取指定样本。附件只自动取首节页面，其他样本通过 attachment 分页查看，最多保留 200 个不同样本。仅格式模式排除正文和预览。旧的按编号猜测路径保留给无角色映射的底层兼容调用。

- 分类排版先用 `word_blocks` 分页读取段落和实际样式。模型提交 `groups` 指定角色和段落编号，宿主复核文档版本。标题间距只处理模型指定的编号段落。页面、页眉页脚及主文档全文规则仍按其自身范围执行。
- word_read 在同轮内按起点复用最近引用。宿主检查文档、位置、原文和相邻内容，完全一致才省略正文并返回历史证据引用。fresh=true 强制展开。写操作使缓存及预览失效。读取缓存不替代写入时的原文检查。
- 公式与文字批量操作可使用顶层 parentRef，子项指定 original 和可选的 occurrence。多个子范围通过一次 subranges 请求执行，每项仍须符合原文和选区边界。模型负责判断目标含义。
- word_scan_math 或 word_apply_patch 的 previewOnly 模式提供原文对照。模型逐项核实，发现歧义时修订重检或请用户澄清。确认后调用相应写入工具，传 previewId 和 review（count、summary）。预览按轮次和操作隔离、一次性使用，提交仍受原有审批与部分选择约束。模型复核声明与 Word 数学结构校验分别记录。
- 公式转换先通过 `word_read` 或选区读取原文。模型传入 `targets`，每项可以用引用、精确原文和出现序号定位，并提供等价的 LaTeX 或 UnicodeMath。预检不通过时本批不写入。宿主旧扫描路径保留给原有底层回归脚本，Agent 无法发起按范围盲转。
- 表格编辑需要先读取目标表或单元格所在页。多处文字修改可在同一引用内指定不同片段。写入仍受原文、选区、审批、对象保护和回读约束。
- 使用 `npm run eval:build` 后运行 `node eval/tests/semantic.mjs` 可在独立的 Word 副本上验证指定段落、重复片段和数学结构。脚本指定的目标不衡量模型自主识别准确率。

## 后续接入 WPS 文字

v0.3.0 仅注册 Microsoft Word。保留独立的面板消息接口和 document-host.ts 操作契约。新宿主需要实现加载入口、窗口绑定、消息传输和文档操作适配。WPS 的安装检测与注册应独立于 Word VSTO。面板中与 WebView2 相关的消息发送和事件订阅集中在 wordBridge.ts。

接入前需按实际 WPS 版本验证选区、未保存文档、另存为、多窗口、修订、原生公式、样式、节和页眉页脚、撤销与停止。未支持的操作应明确报告并从模型工具中排除。聊天记录按宿主及文档隔离，兼容现有 Word 数据键。原工作台长上下文和 WPS 验收记录仅供历史对照。
