<div align="center">

# YCore for Word

**在 Word 右侧与 AI 对话，直接润色选区、检查论文逻辑、转换公式、按模板排版。**

[![Version](https://img.shields.io/badge/YCore-v0.3.0-185ABD?style=flat-square)](#quick-start)
![Platform](https://img.shields.io/badge/Windows-x64-0078D4?style=flat-square)
![Host](https://img.shields.io/badge/Microsoft_Word-x64-2B579A?style=flat-square)
[![Agent](https://img.shields.io/badge/Agent-pi_SDK-6941C6?style=flat-square)](#architecture)
[![License](https://img.shields.io/badge/License-MIT-238636?style=flat-square)](LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/rouchuan123/Ycore?style=flat-square&color=F59E0B)](https://github.com/rouchuan123/Ycore/stargazers)

[核心亮点](#features) · [快速开始](#quick-start) · [对话示例](#examples) · [编辑权限](#permissions) · [系统架构](#architecture) · [开发与验证](#development)

</div>

---

<a id="features"></a>
## ✨ 核心亮点

打开正在写的文档，在 Word 的 **「开始」→「YCore」** 打开右侧面板。选中一段话就能开始润色，也可以附上学校的排版要求，让 AI 检查整篇论文。

| 能力 | 在 Word 中可以做什么 |
| :--- | :--- |
| **✍️ 写作与翻译** | 读取选区、当前章节或正文，结合上下文改写、缩写、中英互译，继续追问同一份文档。 |
| **🔍 论文审阅** | 分段检查论证逻辑、术语和数据一致性，定位原文并给出修改建议。 |
| **∑ 原生公式** | 识别行内与独立成段的文本公式，转换为可在 Word 中继续编辑的公式，核对数学结构与编号。 |
| **📐 规范排版** | 根据附件或已保存的模板检查标题层级、中西文字体、行距、页边距及页眉页码，应用后回读结果。 |
| **🧩 技能与模型** | 按任务组合[内置技能](skills)，通过 ChatGPT 登录或接入自定义模型，在输入框下方切换模型和可用的思考强度。 |

<a id="quick-start"></a>
## 🚀 快速开始

**适用环境**　Windows x64 和已激活的 Microsoft Word 桌面版 x64。当前版本已在 Word 2024 x64 上验证，暂未支持 WPS 文字和 Word 网页版。

1. **安装加载项**　保存文档并退出所有 Word 窗口，运行 `YCore-Setup-v0.3.0.exe`，选择可写的本地专用目录。安装程序会检测并按需安装 .NET Framework 4.8、VSTO Runtime 和 WebView2。
2. **连接模型**　打开 Word，点击 **「开始」→「YCore」→「设置」→「模型与外观」**。登录 ChatGPT 或添加自定义接口，选择支持工具调用的模型。
3. **试一次修改**　选中一段文字，发送「润色这段话，保留专业术语、数据和引用编号」。首次安装默认使用「请求批准」，查看差异后再应用。

> [!TIP]
> 安装包已内置 Node.js，使用时无需安装开发工具。源码仓库不包含 EXE，可按[构建与打包](#development)生成。当前安装包未做公开发行签名，请核对来源和随包提供的 SHA-256 校验值。

<details>
<summary><strong>更新、迁移和修复</strong></summary>

关闭 Word，重新运行安装包。请选择安装根目录，例如 `E:\YCore`。

| 操作 | 适用场景 |
| :--- | :--- |
| **覆盖更新** | 沿用原目录，更新程序并保留模型配置、聊天记录和界面设置。 |
| **迁移并安装** | 选择另一块本地 NTFS 磁盘上的空目录。迁移成功后，原数据仍保留作备份。 |
| **一键修复** | 加载项消失或程序文件损坏时，重新部署并验证 Word 加载状态。 |

卸载会保留用户数据。重新安装时选择原根目录。更换电脑或 Windows 账户后，可能需要重新登录模型供应商。

</details>

<a id="examples"></a>
## 💬 对话示例

用 `@` 指定上下文，或点击输入框旁的 **「＋」** 选择技能、附加文件。支持 `.md`、`.txt` 和 `.docx`，单个文件最大 **4 MB**。

| 场景 | 可以直接发送的指令 |
| :--- | :--- |
| 只检查，不改写 | 检查本章研究目标与实验设计是否对应。引用原句说明问题，暂时不要修改。 |
| 学术翻译 | 把选中的摘要译成英文。沿用正文中的缩写，保留所有数值、单位和不确定性表述。 |
| 公式转换 | 把第二章的文本公式转换为 Word 原生公式。保留编号和原有段落格式，列出无法确认的符号。 |
| 按规范排版 | 按附件中的要求设置正文和三级标题，统一黑色字体。完成后分别列出已验证、仍有差异和无法检查的项目。 |

> [!NOTE]
> **v0.2.0 实测**　使用一份 177 段的完整开题报告和配套排版要求，Agent 转换了 **10 个编号公式**和 **35 个行内公式**，调整了 **13 处标题间距**。保存并重新打开后，逐段比对了正文和公式编号。该结果仅对应这份测试样本。

<a id="permissions"></a>
## 🛡️ 编辑权限与数据

两种模式都可以读取当前文档，包括尚未保存的内容。可在右上角的设置菜单中切换权限。

| 模式 | 写入前的行为 | 适合场景 |
| :--- | :--- | :--- |
| **请求批准**（默认） | 每组修改先展示预览，确认后写入。 | 审阅论文、逐段润色、核对重要修改 |
| **完全访问权限** | 允许 Agent 直接修改当前文档。 | 在副本上批量排版、转换公式 |

**停止与撤销**　点击「停止」会取消后续动作。已写入的内容需要在 Word 中撤销。若执行超时或状态不明，请先检查文档和撤销列表，再决定是否重试。

**数据存放**　安装目录下的 `Word/` 保存模型配置和聊天记录，`WebView/` 保存面板数据。模型凭据通过 Windows DPAPI 加密。分享程序时只需提供安装包和校验文件，请勿打包整个安装目录。

> [!IMPORTANT]
> 文档操作在本机执行。处理任务所需的文档片段、附件内容和对话上下文可能发送给所选模型供应商。处理未发表论文或敏感材料前，请确认有权向该供应商提供相关内容。

---

<a id="architecture"></a>
## 🏗️ 系统架构

```mermaid
flowchart LR
  subgraph Word["Microsoft Word"]
    UI["React 聊天面板<br/>WebView2"]
    Host["C# 加载项<br/>VSTO"]
    Doc["当前文档"]
    UI <-->|消息桥| Host
    Host <-->|Word COM| Doc
  end
  subgraph Runtime["本地运行时"]
    Agent["Node.js · pi SDK"]
    Skills["写作与排版技能"]
    Store["SQLite 会话与本地配置"]
    Skills --> Agent
    Agent <--> Store
  end
  Host <-->|命名管道| Agent
  Agent <-->|模型请求| Model["ChatGPT 或自定义接口"]
```

| 目录 | 职责 |
| :--- | :--- |
| [`apps/word-panel`](apps/word-panel) | 聊天面板、模型设置、历史记录与修改预览 |
| [`apps/word-addin`](apps/word-addin) | Word 功能区、窗口绑定、文档读写和原生公式操作 |
| [`apps/agent-server`](apps/agent-server) | 模型认证、会话管理、上下文、工具调用与审批 |
| [`skills`](skills) | 写作、审阅、公式、参考文献与排版等任务指引 |
| [`installer`](installer) · [`scripts`](scripts) | 安装、迁移、修复、构建与自动化验收 |

文档操作通过 [DocumentHost](apps/agent-server/src/document-host.ts) 接口交给宿主执行。后续 WPS 文字适配计划见[架构说明](docs/architecture.md)。

<a id="development"></a>
## 🧪 开发与验证

### 构建与打包

在 Windows x64 上准备桌面版 Word x64、PowerShell 7、Node.js **24.15.0 x64**、Python 3 和 .NET Framework 4.8 开发环境。从项目根目录执行以下命令。首次构建会下载并校验 VSTO BuildTools 与 WebView2 SDK。

```powershell
# 安装开发依赖
npm.cmd ci
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r scripts/requirements-test.txt

# 编译并运行单元测试、模拟供应商及本地通信测试
./scripts/test.ps1

# 生成安装包和 SHA-256 校验文件
npm.cmd run package
```

构建产物位于 `outputs/Word/`。发布前可单独检查 EXE 中的运行时，再使用临时目录和独立注册项验证安装、升级、修复及 Word 启动。

```powershell
python scripts/word-payload-test.py outputs/Word/YCore-Setup-v0.3.0.exe
./scripts/word-installer-tests.ps1 -Full -WordProbe
```

<details>
<summary><strong>使用真实 Word 和固定开题报告进行回归测试</strong></summary>

测试样本和模型配置不随仓库分发。以下路径仅作示例，请替换为本机路径。验收脚本针对包含 177 段、10 个编号公式的固定报告编写，其他文档需要调整断言。

```powershell
$report = 'D:\YCoreTests\开题报告副本.docx'

# 在临时副本上检查公式转换、格式保持、撤销和重做
./scripts/test.ps1 -Report $report

# 使用已配置的自定义模型读取同目录下的「格式要求.md」
$env:YCORE_LIVE_CONFIG = 'E:\YCore\Word'
./scripts/test.ps1 -LiveWord -Report $report
```

`-LiveWord` 会向所选模型发送测试材料。请仅使用已获授权的文档。脚本会保存处理结果，重新打开并检查公式、编号和排版。

</details>

---

<div align="center">

YCore for Word · [MIT License](LICENSE)

</div>
