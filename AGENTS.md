# LLM Wiki Assistant 项目级常驻工程规范

本仓库采用 **Python 3.12+ (FastAPI + SQLAlchemy 2.0 Async + asyncpg + pgvector + Alembic)** + **无框架原生智能体（`AsyncOpenAI` + Pydantic）** + **Next.js 15 / React 19 / TypeScript** 技术栈。所有代码修改必须严格遵守以下约束：

## 1. 数据职责与单一数据源（SSOT）
- **知识正文真源**：`vault/raw/`、`vault/wiki/` 与 `vault/schema.md` 是唯一事实源，`raw/` 只读不可修改；PostgreSQL 中的 `pages`、`page_links` 与向量列为派生索引，随时可重建。
- **配置源分离**：部署级基础设施配置仅存在根目录 `.env` 与唯一 `Settings(BaseSettings)`；用户界面动态调整的参数存入 `runtime_preferences` 表；业务报告与对话分别落入独立业务表，禁止混塞配置表。
- **前后端契约单一源**：前端类型唯一来源于后端 `/openapi.json` 自动生成的 `frontend/src/api/schema.d.ts`，严禁手工维护重复接口类型；服务端数据由 `TanStack Query` 唯一缓存。

## 2. 后端分层与依赖边界
- **纵向单向依赖**：`api -> (modules/*/service | agents) -> repository -> models & core`。路由层禁止直接操作 ORM 或调用 `db.commit()`；`Service` 禁止依赖 FastAPI HTTP 对象。
- **横向表写权限私有**：每个 `Repository` 仅修改本模块所属 ORM 表（只 `flush` 不 `commit`）；跨模块写操作必须调用目标模块 `Service` 并共享当前短事务 `AsyncSession`，避免循环导入。
- **现代异步 ORM 约束**：统一使用 SQLAlchemy 2.0 `Mapped[T]`、`mapped_column`、命名约束 `NAMING_CONVENTION`、带时区 `UTC` 时间戳；关联 `relationship` 一律设置 `lazy="raise"`，禁止隐式懒加载。
- **同构边界与异常处理**：统一使用 `Annotated` 依赖别名；所有 `DomainError`、`RequestValidationError` (422) 与 `HTTPException` 均收敛为 `{"code", "message", "detail"}` JSON 格式。

## 3. 短事务、并发安全与代码工艺
- **严禁持库等待外部网络**：在持有 `AsyncSession` 期间严禁 `await` 大模型、网页抓取、FFmpeg 或 ASR 外部耗时调用；必须遵循「短事务查库并释放连接 -> 执行耗时外部调用 -> 新开短事务落库」。
- **本地仓库写入串行化**：任何修改 `vault/` 文件与执行 Git 提交的操作必须获取全局 `VaultWriteLock`，阻塞 IO 与子进程通过 `asyncio.to_thread` 执行。
- **代码体量与传参**：单个方法控制在 40 行以内、嵌套缩进不超过 2 层；超过 3 个参数或含布尔开关时使用 `*` 强制关键字传参。

## 4. 无框架原生智能体约束
- 禁止引入 `langchain` 或 `langgraph` 依赖；所有模型请求统一经由 `agents/shared/llm_client.py` 按 `ModelTier` 语义档位路由。
- 结构化输出使用 Pydantic 强校验（不兼容原生 `strict` 的网关自动降级为强制单工具参数提取 + `ValidationError` 错误回喂重试），严禁散落手写正则截取 JSON。
- 流式问答统一输出标准 POST SSE 事件信封（`text.delta` / `agent.step` / `tool.start` / `tool.end` / `run.done` / `run.cancelled` / `run.error`），监听客户端断连立即级联取消。

## 5. 测试与零源码污染
- 测试连接真实 PostgreSQL 独立 `*_test` 测试库（不使用 SQLite），串行用例使用 `join_transaction_mode="create_savepoint"` 毫秒级回滚。
- 严禁为了测试修改 `src/` 业务函数签名、暴露私有方法或注入测试替身参数；统一通过 `monkeypatch`、`respx`、`time-machine` 与 `app.dependency_overrides` 从外围接管。
