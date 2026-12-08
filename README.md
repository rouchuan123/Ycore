<div align="center">

# YCore · 文档工作台

**与桌面 Microsoft Word 内存态实时协同的本地 AI 文档工作台，内置可独立接入的 Word MCP Server**

[![Platform](https://img.shields.io/badge/Platform-Windows-0078D4?style=flat-square&logo=windows)](https://github.com/rouchuan123/Ycore)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.19-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Python](https://img.shields.io/badge/Python-%E2%89%A53.11-3776AB?style=flat-square&logo=python&logoColor=white)](https://www.python.org/)
[![MCP](https://img.shields.io/badge/MCP-Stdio_Server-1D1D1F?style=flat-square)](python/word-mcp/README.md)
[![Security](https://img.shields.io/badge/Credentials-Windows_DPAPI-28CD41?style=flat-square)](docs/architecture.md)
[![GitHub Stars](https://img.shields.io/github/stars/rouchuan123/Ycore?style=flat-square&color=F59E0B)](https://github.com/rouchuan123/Ycore/stargazers)

[核心亮点](#-核心亮点) · [快速开始](#-快速开始) · [双轨编辑与规范排版](#-双轨编辑与规范排版) · [系统架构](#-系统架构) · [独立接入 MCP](#-独立接入-word-mcp) · [开发验证](#-开发与验证) · [能力边界](#-安全机制与能力边界)

<br/>

<img src="docs/images/workbench-preview.png" alt="YCore 文档工作台界面预览" width="96%" />

</div>

---

## ✨ 核心亮点

传统 AI 处理 Word 文档往往陷入 **「导出文字 → 丢失版式 → 手工粘贴回填」** 的割裂循环。**YCore** 直接连接本机正在运行的桌面 Microsoft Word，在保留真实排版、域对象与未保存草稿的前提下完成审阅、润色与规范化排版：

| 核心能力 | 设计细节 |
| :--- | :--- |
| **⚡ Word 内存态实时读写** | 直接操作桌面已打开的 Word 文档（含未命名、未保存内容）。浏览器负责对话、实时检视、Diff 确认与结果交付，真实改动发生在 Microsoft Word。 |
| **🛡️ 修订 / 副本双轨隔离** | **开启修订模式**在原文档留下原生 Word 修订（Track Changes）；**关闭修订模式**自动在完整实时快照副本上修改并生成 `.docx` 下载，原件保持未改动状态。 |
| **📐 一轮扫描级规范排版** | 上传 `.docx` / `.txt` / `.md` 排版要求，一次扫描审查多组段落与分节属性并组合应用回读，实测本地工具阶段中位耗时缩短 **90.6%**（`37.67s` → `3.53s`）。 |
| **🔒 写前快照校验与审批门控** | 修改前比对服务端原文与结构指纹快照，持久化操作回执；支持逐次红绿 Diff 审批或开启「完全访问权限」，多进程写入通过 Windows 命名互斥锁协调。 |
| **📚 长文档预算与覆盖台账** | 内置本地中文二元组 BM25 检索、分页大纲结构读取、上下文 `70% → 55%` 证据归档投影及全文分块覆盖校验，杜绝漏读章节却宣称“全文审阅完成”。 |
| **🧩 独立解耦 Word MCP** | `ycore-word-mcp` 不依赖 Web 或 `pi` 运行时，无需工作台模型密钥，可通过标准 `stdio` 协议直接接入 Claude Desktop、Cursor 等任意 MCP 客户端。 |

---

## 🚀 快速开始

### 环境要求

- **操作系统**：Windows（需与桌面 Microsoft Word 处于同一用户桌面会话）
- **办公软件**：桌面版 Microsoft Word
- **运行环境**：Node.js `22.19+`、Python `3.11+`

### 一键安装与启动

在 PowerShell 中执行：

```powershell
# 1. 创建本地虚拟环境、安装 Word MCP 与前后端依赖并完成构建
./scripts/install-local.ps1

# 2. 启动本地服务并自动打开浏览器（默认监听 http://127.0.0.1:3210）
./scripts/start-local.ps1 -OpenBrowser
```

> [!TIP]
> 如需更换端口，可传入 `-Port` 参数：`./scripts/start-local.ps1 -Port 3211 -OpenBrowser`。

### 三步上手工作流

1. **配置模型连接**：点击左下角 **「设置」** 并选择 **「模型」**（也可使用快捷键 `Ctrl + ,`），支持 **ChatGPT OAuth 登录** 及多个具名 **第三方兼容接口**（OpenAI Chat Completions / Responses、Anthropic Messages）。凭据通过 Windows DPAPI 加密存储在本机。
2. **绑定实时文档**：在桌面 Word 中打开目标文档，在工作台顶部工具栏选择该文档（支持一键检视 **当前选区**、**正文预览** 与 **标题层级检查**）。
3. **对话或上传规范排版**：输入修改指令，或直接将排版要求文件拖拽至输入框上传并点击 **「按规范检查并修改」**。

**常用快捷键**：`⌘K` / `Ctrl+K` 打开全局快捷指令面板 · `⌘B` / `Ctrl+B` 折叠侧栏 · `⌘Enter` / `Ctrl+Enter` 快捷允许当前修改审批。

---

## 🔀 双轨编辑与规范排版

工作台支持上传 **DOCX、UTF-8 TXT 或 Markdown** 格式的排版规范文件（单文件上限 `4 MB`，可提取文字上限 `6 万字符`）。上传文本仅作为排版规则数据，由输入框底部的 **「修订模式」** 开关决定交付方式：

| 维度 | 修订模式（默认开启） | 副本交付模式（关闭修订模式） |
| :--- | :--- | :--- |
| **操作目标** | 当前绑定的打开原文档 | 从实时内存文档（含未保存内容）创建的独立工作副本 |
| **修改痕迹** | 保留受支持的 Word 原生修订，可在 Word「审阅」中逐条接受/拒绝 | 直接应用目标修改，不新增修订，原文档已有修订予以保留 |
| **页面/页码等非修订项** | 不直接改写原件，在回答中逐项列出实际值、要求值与位置供人工决定 | 在工作副本中直接应用分节页边距、页码等受支持排版变更 |
| **保存与交付** | **不自动保存**原文档，交由用户在 Word 中确认后保存 | 任务完成后自动关闭副本并在回答末尾提供独立 **DOCX 下载卡片** |

---

## 🏗️ 系统架构

```mermaid
flowchart LR
  UI["React 19 Web 工作台<br/>(Apple 极简交互 / SSE)"]
  API["Fastify 本地服务<br/>(127.0.0.1 / DPAPI 凭据)"]
  PI["pi Agent SDK<br/>(长上下文预算 / 审批门控)"]
  MCP["ycore-word-mcp<br/>(Python Stdio / STA 队列)"]
  EXT["外部 MCP 客户端<br/>(Claude / Cursor 等)"]
  WORD["桌面 Microsoft Word<br/>(内存实时文档 / COM)"]

  UI <-->|"同源 HTTP + SSE"| API
  API <--> PI
  PI <-->|"stdio"| MCP
  EXT -.->|"独立 stdio 接入"| MCP
  MCP <-->|"专用 STA 线程 + 命名互斥锁"| WORD
```

| 目录 | 模块职责 |
| :--- | :--- |
| [`apps/web`](apps/web) | React 19 前端工作台（Apple HIG 极简设计体系、`⌘K` 命令面板、实时文档检视抽屉、Diff 审批流） |
| [`apps/agent-server`](apps/agent-server) | Fastify 本地服务、`pi` SDK 适配、会话持久化、审批门控、DPAPI 凭据存储与长上下文管理 |
| [`python/word-mcp`](python/word-mcp) | 独立 Python Word MCP Server、COM 单线程单元（STA）执行器、批量排版审查与 SQLite 操作回执 |
| [`workflows`](workflows) | 文档审阅、学术润色、结构化排版与长文档覆盖业务规则（[`document-workbench.md`](workflows/document-workbench.md)） |
| [`scripts`](scripts) | 本地安装、启动、测试验收与排版性能基准脚本 |

完整协议细节与上下文策略开关见 **[架构说明文档](docs/architecture.md)**（含 [使用与恢复](docs/architecture.md#使用与恢复) · [长上下文管理](docs/architecture.md#长上下文管理) · [排版性能复测](docs/architecture.md#排版性能复测)）。

---

## 🧰 功能全景

- **实时感知与检索**：读取实时正文、当前选区、文档保存状态、大纲结构映射，支持本地中文二元组 BM25 与精确匹配检索定位。
- **正文与样式编辑**：精确范围文本替换、插入、删除，复用本地化既有样式，批量或单段设置中西文字体、字号、对齐、行距与段前段后间距。
- **表格读取与结构操作**：按序号读取正文表格与合并坐标、单元格批量校验更新、规则表格行列增删及矩形区域合并。
- **页面版式与对象**：按节读取与设置厘米级页边距、普通/首页/偶数页纯文字页眉页脚、页脚页码样式与起始编号、本地图片行内嵌入、现有自动目录更新。
- **审阅与交付**：批注读取与锚定写入、修订列表查询与指定修订接受/拒绝、正文标题层级跳级检查、显式保存 DOCX 与导出 PDF。
- **会话与模型管理**：`pi` 会话持久化、SSE 游标断线重连与中断恢复、ChatGPT OAuth 与多组自定义第三方连接目录切换。

---

## 🔌 独立接入 Word MCP

`ycore-word-mcp` 可脱离 Web 前端与 `pi` 后端独立运行，无需配置工作台模型密钥：

```powershell
python -m pip install ./python/word-mcp
python -m ycore_word_mcp
```

在支持 `stdio` MCP 协议的客户端配置文件中添加：

```json
{
  "mcpServers": {
    "ycore-word": {
      "command": "C:\\path\\to\\python.exe",
      "args": ["-m", "ycore_word_mcp"]
    }
  }
}
```

> 详细工具列表与调用约定请参阅 **[YCore Word MCP 独立包文档](python/word-mcp/README.md)** 与 **[外部客户端接入指南](docs/architecture.md#外部客户端接入)**。

---

## 🧪 开发与验证

```powershell
# 运行后端单元与集成测试（含存储、凭据、审批门控、上下文投影与 Markdown 安全渲染）
npm test

# 构建前端静态资源与后端 TypeScript
npm run build

# 运行 Python Word MCP 测试（设置 YCORE_TEST_WORD=1 启用真实临时 Word 实例测试）
$env:YCORE_TEST_WORD = '1'
.venv/Scripts/python.exe -m pytest -p no:faulthandler -c python/word-mcp/pyproject.toml python/word-mcp/tests
```

真实 Word 测试仅创建并关闭自建临时实例，不会触碰用户已打开的文档；本地 `.env`、`.ycore-web`、`.ycore` 与 `outputs` 数据目录不在代码清理范围内。

---

## ⚠️ 安全机制与能力边界

- **本地执行与隐私边界**：服务仅监听 `127.0.0.1` 并校验 `Host` / `Origin`；“本地运行”指工作台与 Word MCP 在本机执行，执行任务所需的文档片段仍会发送至你所配置的云端或本地模型提供方。
- **非事务性与异常恢复**：Word 撤销组（Undo Group）不等同于数据库事务。点击「停止」会取消后续动作与待确认审批，但已进入 COM 的写操作需等待回执；当出现超时或状态未知（`EXECUTION_STATE_UNKNOWN` / `PARTIAL_APPLY`）时，应先检查桌面 Word 实际状态，切勿盲目自动重试。
- **当前覆盖范围**：正文读取与全文覆盖台账针对主文档正文，不包含页眉、页脚、脚注、文本框及全部嵌入对象；当前不包含 Web 内嵌 Office、Linux 云端多用户或逐页视觉渲染验收门。详见 **[验证与能力边界](docs/architecture.md#验证与能力边界)**。

---

## 许可证

YCore 项目采用 [MIT 许可证](LICENSE)。
