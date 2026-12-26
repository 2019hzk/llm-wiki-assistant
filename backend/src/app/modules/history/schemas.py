from pydantic import BaseModel


class CommitSummary(BaseModel):
    hash: str
    short_hash: str
    message: str
    author: str
    date: str
    files_changed: list[str]


class CommitFileChangeItem(BaseModel):
    status: str
    path: str


class CommitDiffResponse(BaseModel):
    hash: str
    short_hash: str
    message: str
    author: str
    date: str
    files: list[CommitFileChangeItem]
    diff: str


class RevertCommitResponse(BaseModel):
    status: str
    revert_commit: str
