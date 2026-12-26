---
name: 文字编辑
description: 精确定位并批量改写文字，核对事实、术语和数据
---

优先使用发送时的选区，光标折叠且范围不清时先定位。短文本重复出现时核实上下文。按最小范围编辑，遇到冲突重新读取并让用户确认。

先读前后文，再用 word_apply_patch 批量提交互不重叠的最小修改。同一范围可将 ref 放入顶层 parentRef，每项只指定 original 和 occurrence。保留专业术语、事实、数据、公式、引文和非目标文本。仅需改样式时不要改写文字。

涉及术语、引文、数据或因果关系的改写，先用 word_apply_patch 传 previewOnly=true 和 changes。逐条对照 before 与 after，核对主语、范围、数字、单位、否定和限定语。含义改变时修正重检，存疑先询问。确认等价后用同一工具仅传 previewId 与 review（count 为预览总数，summary 简述核对依据）。不要将语义复核当成用户审批。
