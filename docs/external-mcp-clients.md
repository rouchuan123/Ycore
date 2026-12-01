# 外部 Agent 使用 Word MCP

先按照 `python/word-mcp/README.md` 安装独立包。外部客户端不需要启动 YCore Web，不需要 pi 或工作台模型密钥。建议为文档操作使用专用 MCP 配置并先验证只读工具。

## 通用 stdio 参数

- command：安装了 `ycore-word-mcp` 的 Python 可执行文件绝对路径。
- args：`["-m", "ycore_word_mcp"]`。
- Word 与客户端运行在同一 Windows 用户桌面会话。

也可以使用安装环境中的 `ycore-word-mcp.exe` 入口，无需传入 `-m`。

## Codex

本机 CLI 的 `codex mcp --help` 支持 add/get/list 等配置命令。示例：

```powershell
codex mcp add word -- C:/path/to/python.exe -m ycore_word_mcp
codex mcp get word --json
```

也可在 Codex 的 MCP 配置中使用：

```toml
[mcp_servers.word]
command = 'C:\path\to\python.exe'
args = ['-m', 'ycore_word_mcp']
```

验证证据：本机 Codex CLI 通过单次 `-c` 配置独立 stdio 服务，实际调用一次 `word_get_document_info`，对测试用无效 ID 收到预期 `DOCUMENT_NOT_FOUND`。未修改常用配置。该测试验证客户端调用链路，不覆盖 Codex 模型驱动的写操作。

## Claude Code

本机 CLI 的 `claude mcp add --help` 支持 stdio 和配置作用域。示例：

```powershell
claude mcp add --scope user word -- C:/path/to/python.exe -m ycore_word_mcp
claude mcp get word
```

若 PowerShell 中的 `claude.ps1` 包装器报告 `unknown option '-m'`，可改用 Python 环境中的 `ycore-word-mcp.exe` 作为无参数 command，或者直接调用 Claude 安装目录中的 `claude.exe`，使 `--` 和后续参数正确传递。

验证证据：在独立 `CLAUDE_CONFIG_DIR` 中注册测试服务器，`claude mcp get` 返回 `Status: Connected`。测试未覆盖模型驱动的 Claude 写操作。

## 建议的验收顺序

1. 打开测试 Word 文档，写入一段未保存的文字。
2. 让客户端调用 `word_list_documents`，选择正确文档。
3. 调用 `word_read_content`、`word_get_selection`，检查未保存内容可见。
4. 需要编辑时，让宿主展示具体修改并按其权限机制确认。
5. 检查修订、撤销和保存状态。不要对结果未知的写入自动重试。

MCP 工具层始终校验文档身份、范围和原文；交互审批由各宿主负责，YCore Web 的确认弹窗不会出现在其他客户端中。
