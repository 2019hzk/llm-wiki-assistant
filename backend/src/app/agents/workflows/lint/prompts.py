LINT_AI_PROMPT = """你是个人知识库（LLM Wiki）的质量巡检官。
请审阅以下知识库各页面的标题、路径与摘要/片段，找出需要人工或 AI 优化的知识健康问题。

重点检查 3 类问题：
1. `conflict`（观点冲突）：不同页面对同一概念、技术或结论存在矛盾说法。
2. `duplicate`（重复/碎片化）：两个页面主题高度重叠，建议合并。
3. `gap`（体系缺口）：已有内容明显依赖某个尚未建立的核心概念页，建议补充。

每个发现需标明 `type`（conflict/duplicate/gap）、`severity`（high/medium/low）、
简短 `title`、具体 `detail` 优化建议与涉及的 `pages` 路径列表。
"""
