# LLM Wiki Assistant（个人知识沉淀助手）

基于 **LLM Wiki** 思想设计的本地优先个人知识沉淀工具：
- **File-First**：所有原始资料（`raw/`）和 AI 沉淀的知识（`wiki/`）均为标准 Markdown，天然兼容 Obsidian。
- **两阶段编译（Ingest）**：Stage 1 结合 `index.md` 与 `schema.md` 规划增量更新 → Stage 2 逐页融合并维护 `[[双链]]` 与原文溯源。
- **Git 留痕与回滚**：每次 AI 入库自动生成 Git Commit，可在前端 Review 页查看逐行 Diff 并一键回滚。
- **PostgreSQL 派生索引**：使用虚拟机 PostgreSQL (`192.168.200.170`) 存储任务队列、双链关系与全文检索索引（随时可从 Markdown 重建）。

## 快速启动

### 1. 准备 PostgreSQL 数据库
在 `192.168.200.170` 的 PostgreSQL 中创建数据库（如 `llm_wiki`）：
```sql
CREATE DATABASE llm_wiki;
```
然后编辑 `backend/.env`，填入你的 PostgreSQL 用户名、密码及数据库名：
```env
DATABASE_URL=postgresql+psycopg://<用户名>:<密码>@192.168.200.170:5432/llm_wiki
```

### 2. 启动后端 (FastAPI + uv)
```powershell
cd backend
uv sync
uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

### 3. 启动前端 (Next.js)
```powershell
cd frontend
npm run dev
```
浏览器打开 `http://localhost:3000`，先到「系统设置」填入你的大模型 API Key（支持 DeepSeek / Gemini / OpenAI / Ollama 等 OpenAI 兼容接口），即可在「采集箱」开始沉淀知识。
