---
name: 公式处理
description: 识别伪代码、变量和等式，批量转原生公式并复核数学含义
---

由你阅读原文并判断公式的含义和边界。只要求扫描时只读，报告原文、位置和类别。已有 Word 原生公式用 word_objects 检查，不能把其数量当作文本公式总数。

1. 按用户指定范围用 word_read 或 word_selection 读原文。长文按 end 分页，覆盖所需的正文、表格、行内变量、独立式和符号说明。只要求编号公式时排除其他类型。
2. 根据上下文区分数学符号、程序标识符、文件名、引用与普通文字。保留说明词、序号、句末标点、公式编号、段落和单元格结束符。只处理文本，不覆盖已有原生公式。不要直接改写整段或在光标处重复插入。
3. 将原文和等价表达式逐项放入 word_convert_text_equations.targets。每项给出本轮读取的 ref、精确 original 和 expression。重复原文用 occurrence 指定在该引用内从 1 开始的第几处。可在同一 ref 内指定多个互不重叠的片段。word_scan_math 仅预检给定目标和语法。
4. 示例：若上下文明确 Return x0_hat. 中的变量是 x 零的估计值，仅提交 original 为 x0_hat，expression 为 \hat{x}_0。若 eps_theta 表示由 θ 参数化的噪声估计器，可写 \epsilon_{\theta}。完整等式整体转换，保留 G_{\mathrm{ASC}} 中的多字符下标。不要仅凭变量名猜测含义，歧义需要说明或询问。
5. 支持部分 LaTeX 和 UnicodeMath，例如 \frac{a}{b}、\sqrt{x}、\bar{\alpha}_{t-1}、\mathrm{null}。独立分号列表按列向量处理，函数参数保留分号。不支持的语法保留原文并报告，不擅自简化数学含义。
6. 同一已读范围内最多 50 项合为一批，顶层只写一次 parentRef，省略各项 ref，通过 original 和 occurrence 定位，无需逐个调用 word_range。仅范围、上下文或容量需要时分批，从文末向前。写后旧引用失效，重新读取剩余原文。复核 verified、converted、rejected、skipped、unselected 和未处理区域。不要重做未勾选项。回执不明时停止写入，结构验证不等于数学含义正确。

7. 带次数根式写成 \sqrt[3]{x}。矩阵可用 \begin{bmatrix}a&b\\c&d\end{bmatrix}，也支持 matrix、pmatrix、vmatrix 和 cases。各行列数要相同。转换前先预检不确定的表达式，遇到明确未写入的语法错误时，核对原文并以等价形式修正。插入和替换原生公式可用 word_compose，禁止用它代替普通文本转换。

8. 复杂公式用 word_scan_math 一次预检整批。对照原文逐项核对变量定义、上下标归属、括号、正负号、分子分母、根号和运算顺序。不能根据结构通过就认定含义正确。若发现问题，改正后重新预检。符号有歧义且上下文无法消除时，保留并说明或询问。
9. 复核通过后用 word_convert_text_equations 提交 previewId 与 review（count 为预览总项数，summary 为核验依据和重要假设），无需重发 targets。回执中的 appliedItems 按预览顺序从 1 起。仅对存疑位置补读。若排版同时要求公式转换，排版后读取最新正文再处理。
