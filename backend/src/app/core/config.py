from functools import lru_cache
from pathlib import Path
from urllib.parse import quote_plus

from pydantic import SecretStr, computed_field
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[4]


class Settings(BaseSettings):
    """Single source of truth for deployment-level infrastructure settings."""

    model_config = SettingsConfigDict(
        env_file=PROJECT_ROOT / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # PostgreSQL atomic configuration
    pg_host: str = "127.0.0.1"
    pg_port: int = 5432
    pg_user: str = "postgres"
    pg_password: SecretStr = SecretStr("")
    pg_db: str = "llm_wiki"
    pg_pool_size: int = 5
    pg_max_overflow: int = 10

    # Local storage roots
    vault_path: Path = PROJECT_ROOT / "vault"
    media_path: Path = PROJECT_ROOT / "media"

    # LLM gateway / OpenAI-compatible defaults
    llm_base_url: str = "https://api.deepseek.com/v1"
    llm_api_key: SecretStr = SecretStr("")
    llm_router_model: str = "deepseek-chat"
    llm_planner_model: str = "deepseek-chat"
    llm_worker_model: str = "deepseek-chat"

    # Embedding defaults (optional; enables pgvector hybrid retrieval)
    embedding_base_url: str = ""
    embedding_api_key: SecretStr = SecretStr("")
    embedding_model: str = ""
    embedding_dimensions: int = 1536

    # ASR defaults
    asr_provider: str = "dashscope"
    asr_api_key: SecretStr = SecretStr("")
    asr_base_url: str = ""
    asr_model: str = "paraformer-realtime-v2"

    # Runtime & HTTP
    debug: bool = True
    log_level: str = "INFO"
    backend_host: str = "127.0.0.1"
    backend_port: int = 8000
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    # Built-in single-user authentication
    auth_username: str = "huzhongkui"
    auth_password: SecretStr = SecretStr("huzhongkui686868")
    auth_secret_key: SecretStr = SecretStr("")
    auth_session_ttl_hours: int = 168

    @computed_field  # type: ignore[prop-decorator]
    @property
    def sqlalchemy_database_uri(self) -> str:
        user = quote_plus(self.pg_user)
        password = quote_plus(self.pg_password.get_secret_value())
        return f"postgresql+asyncpg://{user}:{password}@{self.pg_host}:{self.pg_port}/{self.pg_db}"

    @computed_field  # type: ignore[prop-decorator]
    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    def resolve_path(self, path: Path) -> Path:
        if path.is_absolute():
            return path.resolve()
        return (PROJECT_ROOT / path).resolve()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
