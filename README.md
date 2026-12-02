# YCore 文档工作台

Windows 本地启动、浏览器访问的 Word 文档工作台：pi TypeScript SDK 后端、React Web 前端、独立 Python Word MCP。

```text
浏览器 → 本地后端 → pi SDK → Word MCP → 正在打开的 Microsoft Word
                            ↑
                   其他 MCP 客户端也可独立接入
```

读写以 Word 内存中的文档为准，包括未命名和未保存内容。浏览器提供会话、文档预览、指令、修改确认和执行结果；原文编辑发生在 Microsoft Word。

## 安装启动

需要 Windows、桌面 Microsoft Word、Node.js 22.19+ 和 Python 3.11+。

```powershell
./scripts/install-local.ps1
./scripts/start-local.ps1
```

访问 `http://127.0.0.1:3210`，配置模型、创建会话并选择文档。首次安装下载依赖。凭据以 Windows DPAPI 加密保存在本机；云模型会接收任务所需的文档内容。

## 功能

- 实时正文与选区、文档状态、搜索定位。
- 文本替换、插入、删除，样式和字体段落格式。
- 表格读取、插入、单元格批量更新、规则表格行列增删和矩形单元格合并。
- 分节页边距、段落行距和段间距、纯文字页眉页脚、本地行内图片插入、现有自动目录更新。
- 批注、修订查询及指定修订接受或拒绝。
- 标题层级规则检查、显式保存 DOCX 和导出 PDF。
- pi 会话持久化、流式输出、修改确认、停止及中断恢复。
- ChatGPT OAuth、自定义第三方兼容接口、模型目录获取和连接测试。

修改前检查原文，操作请求记录持久化回执，多个 MCP 进程协调写入。编辑不自动保存。撤销组不是事务，结果未知时应检查 Word，不能盲目重试。

## 独立 MCP

不需要 Web、pi 或模型密钥：

```powershell
python -m pip install ./python/word-mcp
python -m ycore_word_mcp
```

入口使用 stdio 协议，由 MCP 客户端启动。见 [独立包说明](python/word-mcp/README.md) 和 [外部客户端接入](docs/architecture.md#外部客户端接入)。

## 开发验证

```powershell
npm test
npm run build
$env:YCORE_TEST_WORD='1'
.venv/Scripts/python.exe -m pytest -p no:faulthandler -c python/word-mcp/pyproject.toml python/word-mcp/tests
```

真实 Word 测试只操作自建临时实例。旧 Python Agent/CLI、旧配置和旧运行时测试已移除，不兼容旧会话。用户本地 `.env`、`.ycore`、`outputs` 不在代码清理范围。

| 目录 | 职责 |
| --- | --- |
| apps/web | React 界面 |
| apps/agent-server | pi 适配、API、会话、审批、凭据、MCP 客户端 |
| python/word-mcp | 独立 MCP 和 COM 执行层 |
| workflows | 文档业务规则 |
| scripts | 安装、启动与验证 |

[使用与恢复](docs/architecture.md#使用与恢复) · [项目架构](docs/architecture.md) · [验证与能力边界](docs/architecture.md#验证与能力边界)

长文档上下文改造新增统计、结构读取、批量格式、按需检索及正文覆盖台账。阶段开关、存储位置和接口见 [长上下文管理](docs/architecture.md#长上下文管理)。

当前不包含 Web 内嵌 Office、Linux 云端多用户、旧不可变版本库或逐页视觉发布门。正文读取不包含页眉脚注和全部嵌入对象。测试覆盖与兼容性限制见 [验证与能力边界](docs/architecture.md#验证与能力边界)。
