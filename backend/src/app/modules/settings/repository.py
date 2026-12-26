from typing import Any

from sqlalchemy.orm.attributes import flag_modified

from app.core.database import BaseRepository
from app.modules.settings.models import RuntimePreference


class SettingsRepository(BaseRepository[RuntimePreference]):
    model = RuntimePreference

    async def get_by_key(self, key: str) -> RuntimePreference | None:
        return await self.get(key)

    async def upsert(self, key: str, value_json: dict[str, Any]) -> RuntimePreference:
        row = await self.get(key)
        if row is None:
            row = RuntimePreference(key=key, value_json=dict(value_json))
            return await self.add(row)
        row.value_json = dict(value_json)
        flag_modified(row, "value_json")
        await self.session.flush()
        return row
