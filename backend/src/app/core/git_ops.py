import asyncio
import subprocess
from dataclasses import dataclass
from pathlib import Path

from app.core.exceptions import ConflictError, NotFoundError


@dataclass(slots=True, frozen=True)
class CommitInfo:
    hash: str
    short_hash: str
    message: str
    author: str
    date: str
    files_changed: list[str]


@dataclass(slots=True, frozen=True)
class CommitFileChange:
    status: str
    path: str


@dataclass(slots=True, frozen=True)
class CommitDiffDetail:
    hash: str
    short_hash: str
    message: str
    author: str
    date: str
    files: list[CommitFileChange]
    diff: str


class GitManager:
    """Git history and rollback manager for the local knowledge vault."""

    def __init__(self, repo_path: Path) -> None:
        self.repo_path = repo_path

    def _run(self, *args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            ["git", *args],
            cwd=str(self.repo_path),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=check,
        )

    def ensure_repo(self) -> None:
        if (self.repo_path / ".git").exists():
            return
        self._run("init")
        self._run("config", "user.name", "LLM Wiki Assistant")
        self._run("config", "user.email", "assistant@llm-wiki.local")
        self._run("config", "core.quotepath", "false")

    def commit_all(self, message: str) -> str | None:
        self.ensure_repo()
        status = self._run("status", "--porcelain")
        if not status.stdout.strip():
            return None
        self._run("add", "-A")
        self._run("commit", "-m", message)
        return self._run("rev-parse", "HEAD").stdout.strip()

    def list_commits(self, *, limit: int = 40) -> list[CommitInfo]:
        self.ensure_repo()
        res = self._run(
            "log",
            f"-n{limit}",
            "--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%aI",
            check=False,
        )
        if res.returncode != 0 or not res.stdout.strip():
            return []
        return [
            self._build_commit_info(line)
            for line in res.stdout.strip().splitlines()
            if len(line.split("\x1f")) == 5
        ]

    def _build_commit_info(self, raw_line: str) -> CommitInfo:
        full_hash, short_hash, subject, author, date_str = raw_line.split("\x1f")
        files_res = self._run(
            "diff-tree", "--no-commit-id", "--name-only", "-r", "--root", full_hash, check=False
        )
        files = [f.strip() for f in files_res.stdout.splitlines() if f.strip()]
        return CommitInfo(
            hash=full_hash,
            short_hash=short_hash,
            message=subject,
            author=author,
            date=date_str,
            files_changed=files,
        )

    def get_commit_diff(self, commit_hash: str) -> CommitDiffDetail:
        self.ensure_repo()
        meta = self._run(
            "show", "-s", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%aI", commit_hash, check=False
        )
        if meta.returncode != 0 or not meta.stdout.strip():
            raise NotFoundError(f"提交记录不存在: {commit_hash}")
        full_hash, short_hash, subject, author, date_str = meta.stdout.strip().split("\x1f")
        diff_res = self._run("show", "--format=", "--patch", "--root", commit_hash, check=False)
        files = self._parse_commit_files(commit_hash)
        return CommitDiffDetail(
            hash=full_hash,
            short_hash=short_hash,
            message=subject,
            author=author,
            date=date_str,
            files=files,
            diff=diff_res.stdout,
        )

    def _parse_commit_files(self, commit_hash: str) -> list[CommitFileChange]:
        res = self._run(
            "diff-tree", "--no-commit-id", "--name-status", "-r", "--root", commit_hash, check=False
        )
        entries: list[CommitFileChange] = []
        for line in res.stdout.splitlines():
            parts = line.split("\t", 1)
            if len(parts) == 2:
                entries.append(CommitFileChange(status=parts[0].strip(), path=parts[1].strip()))
        return entries

    def revert_commit(self, commit_hash: str) -> str:
        self.ensure_repo()
        res = self._run("revert", "--no-edit", commit_hash, check=False)
        if res.returncode != 0:
            self._run("revert", "--abort", check=False)
            raise ConflictError(f"Git 回滚失败（可能存在冲突）: {res.stderr.strip()}")
        return self._run("rev-parse", "HEAD").stdout.strip()

    async def commit_all_async(self, message: str) -> str | None:
        return await asyncio.to_thread(self.commit_all, message)

    async def list_commits_async(self, *, limit: int = 40) -> list[CommitInfo]:
        return await asyncio.to_thread(self.list_commits, limit=limit)

    async def get_commit_diff_async(self, commit_hash: str) -> CommitDiffDetail:
        return await asyncio.to_thread(self.get_commit_diff, commit_hash)

    async def revert_commit_async(self, commit_hash: str) -> str:
        return await asyncio.to_thread(self.revert_commit, commit_hash)
