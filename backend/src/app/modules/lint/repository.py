from collections.abc import Sequence

from sqlalchemy import desc, select

from app.core.database import BaseRepository
from app.modules.lint.models import LintReport


class LintRepository(BaseRepository[LintReport]):
    model = LintReport

    async def get_latest(self) -> LintReport | None:
        stmt = select(LintReport).order_by(desc(LintReport.created_at)).limit(1)
        return (await self.session.execute(stmt)).scalar_one_or_none()

    async def list_recent(self, *, limit: int = 20) -> Sequence[LintReport]:
        stmt = select(LintReport).order_by(desc(LintReport.created_at)).limit(limit)
        return (await self.session.execute(stmt)).scalars().all()
