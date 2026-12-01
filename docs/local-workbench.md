# 本地文档工作台

Windows 本地运行的 React Web + pi SDK 后端 + 独立 Word MCP。编辑对象为桌面 Microsoft Word 中打开的文档，浏览器负责会话、文档绑定、指令和修改确认。

## 安装

需要 Node.js 22.19 或更新版本、Python 3.11 或更新版本和桌面 Microsoft Word。首次安装需要网络下载依赖。

在项目根目录运行：

```powershell
./scripts/install-local.ps1
./scripts/start-local.ps1
```

打开 `http://127.0.0.1:3210`。也可执行 `./scripts/start-local.ps1 -Port 3211` 使用其他端口。服务只监听本机，按 Ctrl+C 关闭；不会关闭用户的 Word。

## 使用

1. 在 Word 中打开文档，未命名、未保存的文档也可使用。
2. 打开模型设置，填写提供方、模型 ID 和 API Key。内置目录没有的 OpenAI 兼容模型可以填写兼容接口地址。
3. 创建会话，选择对应的 Word 文档。
4. 提出读取、检查或编辑要求。选区操作需要先在目标 Word 文档中选中内容。
5. 对修改请求检查原文、新内容和目标文档，再允许或拒绝。编辑默认不保存，保存/导出需要另外提出要求。

模型调用会把任务所需的文档内容发送给所配置的模型提供方。“本地运行”指应用和 Word MCP 在本机执行，不意味着云模型离线运行。

## 状态与恢复

- `.ycore-web` 保存工作台设置、会话索引、pi 对话记录和加密凭据。不要将该目录提交到 Git。
- API Key 使用当前 Windows 账户的 DPAPI 加密；复制密文到另一账户不能直接使用。
- 重启后可恢复对话；Word MCP 的临时文档 ID 和范围引用失效，需要重新选择文档、读取目标。
- 点击停止会阻止后续调用并取消等待中的确认。已经交给 Word 的修改不能保证中途取消，应用会等待结果或报告结果未知。
- 多个客户端可以各自运行 Word MCP；MCP 写操作使用跨进程锁和持久化请求记录协调。用户仍可直接编辑 Word，操作前的冲突检查不能提供整个 Word 应用的事务隔离。

## 开发检查

```powershell
npm test
npm run build
$env:YCORE_TEST_WORD='1'
.venv/Scripts/python.exe -m pytest -p no:faulthandler -c python/word-mcp/pyproject.toml python/word-mcp/tests
```

真实 Word 测试只创建和关闭自己的测试实例。独立 MCP 的安装和客户端配置见 `python/word-mcp/README.md`。

重构状态和未完成项目见 `docs/rebuild-progress.md`；根 README 已切换到新工作台，旧 Python Agent/CLI 已移除。
