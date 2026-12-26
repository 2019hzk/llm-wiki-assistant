import asyncio
import hashlib
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

import yaml

from app.core.exceptions import NotFoundError, ValidationDomainError
from app.core.git_ops import GitManager

VaultBase = Literal["wiki", "raw", "root"]

DEFAULT_SCHEMA_MD = """# LLM Wiki 知识沉淀规范 (schema.md)

## 1. 目录分类
- `concepts/`：核心概念、方法论、原理机制（例如 `concepts/llm-wiki.md`）
- `topics/`：主题综述、跨领域对比、体系化总结（例如 `topics/pkm-architecture.md`）
- `entities/`：具体工具、框架、人物、论文或项目（例如 `entities/obsidian.md`）

## 2. 写作原则
- **原子化与增量融合**：优先更新已有页面，避免碎片化重复建页。
- **强制溯源**：每条新增核心观点或数据都应保留 `raw/` 来源引用，严禁编造。
- **双链互联**：提及已有页面概念时，统一使用 `[[category/slug|显示名称]]` 语法。
- **保留历史与显式标注分歧**：遇到新旧资料观点冲突时，显式列出双方观点与来源，不静默覆盖。
"""

DEFAULT_INDEX_MD = """# Wiki Index

> 本文件由 LLM Wiki 助手自动维护，作为全库导航目录与一句话摘要索引。

## concepts
*(暂无页面)*

## topics
*(暂无页面)*

## entities
*(暂无页面)*
"""

DEFAULT_LOG_MD = """# Wiki Log

> 追加式操作审计日志，记录每次 Ingest、人工编辑与回滚操作。

"""

WIKILINK_RE = re.compile(r"\[\[([^\]|]+?)(?:\|[^\]]+?)?\]\]")
FRONTMATTER_RE = re.compile(r"^---\s*\n(.*?)\n---\s*\n?", re.DOTALL)


def slugify(text: str, *, max_len: int = 48) -> str:
    cleaned = re.sub(r"[^\w\u4e00-\u9fff-]+", "-", text.strip().lower())
    cleaned = re.sub(r"-{2,}", "-", cleaned).strip("-")
    return (cleaned[:max_len].strip("-") or "untitled") if cleaned else "untitled"


def parse_markdown(content: str) -> tuple[dict[str, Any], str]:
    match = FRONTMATTER_RE.match(content)
    if not match:
        return {}, content
    body = content[match.end() :]
    try:
        loaded = yaml.safe_load(match.group(1))
    except yaml.YAMLError:
        return {}, body
    return (loaded if isinstance(loaded, dict) else {}), body


def render_markdown(meta: dict[str, Any], body: str) -> str:
    yaml_str = yaml.safe_dump(meta, allow_unicode=True, sort_keys=False).strip()
    body_clean = body.lstrip("\n")
    return f"---\n{yaml_str}\n---\n\n{body_clean}"


def extract_wikilinks(body: str) -> list[str]:
    links: list[str] = []
    for raw_target in WIKILINK_RE.findall(body):
        target = _normalize_wikilink_target(raw_target)
        if target and target not in links:
            links.append(target)
    return links


def _normalize_wikilink_target(raw_target: str) -> str:
    target = raw_target.strip().replace("\\", "/")
    if not target:
        return ""
    if not target.endswith(".md"):
        target = f"{target}.md"
    return target[5:] if target.startswith("wiki/") else target


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


class VaultManager:
    """File-first Markdown vault manager with traversal guard and Git backing."""

    def __init__(self, vault_path: str | Path) -> None:
        self.root = Path(vault_path).resolve()
        self.raw_dir = self.root / "raw"
        self.wiki_dir = self.root / "wiki"
        self.index_file = self.wiki_dir / "index.md"
        self.log_file = self.wiki_dir / "log.md"
        self.schema_file = self.root / "schema.md"
        self.git = GitManager(self.root)

    def ensure_initialized(self) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        self.raw_dir.mkdir(parents=True, exist_ok=True)
        for category in ("concepts", "topics", "entities"):
            (self.wiki_dir / category).mkdir(parents=True, exist_ok=True)
        self._ensure_default_files()
        self.git.ensure_repo()
        self.git.commit_all("chore: initialize LLM Wiki vault structure")

    def _ensure_default_files(self) -> None:
        defaults: tuple[tuple[Path, str], ...] = (
            (self.root / ".gitignore", ".llmwikidb/\n*.tmp\n.DS_Store\n"),
            (self.schema_file, DEFAULT_SCHEMA_MD),
            (self.index_file, DEFAULT_INDEX_MD),
            (self.log_file, DEFAULT_LOG_MD),
        )
        for path, content in defaults:
            if not path.exists():
                path.write_text(content, encoding="utf-8")

    def resolve_safe_path(self, rel_path: str, *, base: VaultBase = "wiki") -> Path:
        norm = rel_path.replace("\\", "/").lstrip("/")
        if base == "wiki" and norm.startswith("wiki/"):
            norm = norm[5:]
        elif base == "raw" and norm.startswith("raw/"):
            norm = norm[4:]

        base_map = {"wiki": self.wiki_dir, "raw": self.raw_dir, "root": self.root}
        base_dir = base_map[base].resolve()
        target = (base_dir / norm).resolve()
        try:
            target.relative_to(base_dir)
        except ValueError as exc:
            raise ValidationDomainError(f"检测到非法路径穿越: {rel_path}") from exc
        return target

    def read_text(self, rel_path: str, *, base: VaultBase = "wiki") -> str:
        target = self.resolve_safe_path(rel_path, base=base)
        if not target.exists():
            raise NotFoundError(f"知识库文件不存在: {rel_path}")
        return target.read_text(encoding="utf-8")

    def write_text(self, rel_path: str, content: str, *, base: VaultBase = "wiki") -> Path:
        target = self.resolve_safe_path(rel_path, base=base)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        return target

    def append_log(self, entry: str) -> None:
        now_str = datetime.now(UTC).astimezone().strftime("%Y-%m-%d %H:%M:%S")
        line = f"- **{now_str}** — {entry}\n"
        if not self.log_file.exists():
            self.log_file.write_text(DEFAULT_LOG_MD + line, encoding="utf-8")
            return
        with self.log_file.open("a", encoding="utf-8") as handle:
            handle.write(line)

    def list_wiki_files(self) -> list[Path]:
        if not self.wiki_dir.exists():
            return []
        return [
            p
            for p in sorted(self.wiki_dir.rglob("*.md"))
            if not (p.parent == self.wiki_dir and p.name in ("index.md", "log.md"))
        ]

    def list_raw_files(self) -> list[dict[str, Any]]:
        if not self.raw_dir.exists():
            return []
        files = sorted(self.raw_dir.rglob("*.md"), reverse=True)
        return [self._read_raw_metadata(p) for p in files]

    def _read_raw_metadata(self, path: Path) -> dict[str, Any]:
        rel = path.relative_to(self.root).as_posix()
        meta, _ = parse_markdown(path.read_text(encoding="utf-8", errors="replace"))
        return {
            "path": rel,
            "title": str(meta.get("title") or path.stem),
            "source_type": str(meta.get("source_type") or "note"),
            "source_url": meta.get("source_url"),
            "captured_at": str(meta.get("captured_at") or ""),
            "status": str(meta.get("status") or "unknown"),
        }

    def update_raw_status(self, raw_rel_path: str, status: str) -> None:
        path = self.resolve_safe_path(raw_rel_path, base="root")
        if not path.exists():
            return
        meta, body = parse_markdown(path.read_text(encoding="utf-8"))
        meta["status"] = status
        path.write_text(render_markdown(meta, body), encoding="utf-8")

    async def ensure_initialized_async(self) -> None:
        await asyncio.to_thread(self.ensure_initialized)

    async def read_text_async(self, rel_path: str, *, base: VaultBase = "wiki") -> str:
        return await asyncio.to_thread(self.read_text, rel_path, base=base)

    async def write_text_async(
        self, rel_path: str, content: str, *, base: VaultBase = "wiki"
    ) -> Path:
        return await asyncio.to_thread(self.write_text, rel_path, content, base=base)
