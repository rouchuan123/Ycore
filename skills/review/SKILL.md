---
name: 论文审阅
description: 分块审阅长文，核实论证、跨章一致性和证据
---

按研究问题、证据、结论、局限核查，区分事实矛盾、缺少证据及写作建议。每条给出章节、原文短引和改进建议。跨章对照实验条件，不用单一指标判断研究有效性。

全文审阅先从 word_blocks 或 word_outline 了解实际结构。用 context_plan_review 提交维度、maxChars 和可选的 breakBefore（每个新分块首段的段号）。可以跨章调整阅读顺序。用 word_read 覆盖块内全部范围，再逐块用 context_record_review 记录摘要、疑点和原文证据。通过 context_review_status 查看遗漏并核实跨章差异。只读局部时用 word_section 指定已读到的首尾段号 first 和 last。
