# YCore Word MCP

独立运行的 Windows Microsoft Word MCP。读取和修改桌面 Word 中已经打开的文档，包括未命名、未保存内容。无需运行 YCore Web 或 pi，也无需模型密钥。

## 安装与启动

需要 Windows、桌面 Microsoft Word、Python 3.11 或更新版本。

```powershell
python -m pip install ./python/word-mcp
python -m ycore_word_mcp
```

入口使用 stdio MCP 协议，直接运行时等待客户端输入属于正常情况。请在支持 stdio MCP 的客户端中配置可执行程序与参数，例如：

```json
{
  "mcpServers": {
    "word": {
      "command": "C:\\path\\to\\python.exe",
      "args": ["-m", "ycore_word_mcp"]
    }
  }
}
```

不同客户端的配置文件位置与外层结构不同；上例说明启动参数，不代表所有客户端采用同一配置格式。

## 当前工具

- 文档与正文：`word_list_documents`、`word_get_document_info`、`word_get_selection`、`word_read_content`、`word_find_text`
- 文本：`word_replace_text`、`word_insert_text`、`word_delete_range`
- 格式：`word_list_styles`、`word_apply_style`、`word_set_format`
- 表格：`word_read_table`、`word_insert_table`、`word_update_table_cells`
- 审阅：`word_list_comments`、`word_add_comment`、`word_list_revisions`、`word_review_revisions`
- 检查交付：`word_check_document`、`word_save_document`、`word_export_pdf`

文档检查目前明确覆盖正文标题层级跳级及批注/修订计数，不代表视觉版式、引文或科研内容审查。单元格批量更新会在写入前检查全部目标；执行期间的 COM 故障仍可能导致部分修改。

## 调用约定

1. 先列出文档，再使用返回的 `document_id`。文档 ID 和范围引用在 MCP 重启后失效。
2. 通过读取、选区或搜索获得 `target_ref` 与原文；修改时传入 `expected_text`。
3. 每次新操作使用唯一 `request_id`。重复请求检查持久化执行记录，不自动重放结果未知的写操作。
4. 读取坐标使用 Word 字符位置，不是 Python 或 JavaScript 字符串下标。正文分页不包含页眉、页脚和脚注。
5. 编辑默认保留修订，不自动保存。保存与导出须显式调用。撤销组不提供事务回滚保证。
6. `EXECUTION_STATE_UNKNOWN` 或 `PARTIAL_APPLY` 表示可能已产生效果，先检查 Word，不能盲目重新执行。

操作记录默认保存在当前用户 `%LOCALAPPDATA%/YCore/word-mcp/operations.sqlite3`，不保存正文和操作参数，仅记录参数摘要和执行回执。可用 `YCORE_WORD_DATA_DIR` 指定目录；需要共享去重记录的客户端应使用同一目录。

## 开发验证

```powershell
python -m pip install -e './python/word-mcp[test]'
python -m pytest -p no:faulthandler -c python/word-mcp/pyproject.toml python/word-mcp/tests
$env:YCORE_TEST_WORD='1'
python -m pytest -p no:faulthandler -c python/word-mcp/pyproject.toml python/word-mcp/tests
```

真实 Word 测试创建自己的临时 Word 实例，验证后只关闭该实例。其余测试不要求运行 Word。若当前 shell 的 USERNAME 环境变量与实际账户不一致，请先修正该变量，以免 pytest 使用其他账户所属的临时目录。
