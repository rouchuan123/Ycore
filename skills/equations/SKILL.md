---
name: 公式处理
description: 公式、LaTeX、方程
---

先根据用户目标确定处理范围。已有原生公式用 word_objects 检查；原生数量为 0 不影响处理文本公式。用户要求整篇转换（含按附件整理文本公式）时，用 word_scan_math 的 all 范围检查，理解上下标和分组，再用 word_convert_text_equations 的 all 范围处理独立公式、符号表和行内数学变量。按要求只处理编号公式时使用 numbered。局部定位用 word_find 返回的精确 ref 传入 targets。不要把自然语言、普通数字、标题编号或引用转为公式。不得用整段替换或在光标处重复插入。

支持部分 LaTeX 和 UnicodeMath。独立分号列表按列向量处理，函数参数保留分号。limitReached 时继续下一批。回读 verified、converted、skipped 和未选数量，报告未处理范围。结果不明时不重复写入，结构匹配不保证数学含义正确。
