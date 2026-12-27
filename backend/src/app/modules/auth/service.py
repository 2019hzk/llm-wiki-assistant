import base64
import hashlib
import hmac
import json
import time

from app.core.config import get_settings
from app.core.exceptions import UnauthorizedError
from app.modules.auth.schemas import AuthUserResponse

SESSION_COOKIE_NAME = "llm_wiki_session"
_REMEMBER_TTL_SECONDS = 30 * 24 * 3600


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    pad = "=" * (-len(encoded) % 4)
    return base64.urlsafe_b64decode(encoded + pad)


def _derive_signing_key() -> bytes:
    settings = get_settings()
    explicit = settings.auth_secret_key.get_secret_value().strip()
    if explicit:
        return hashlib.sha256(explicit.encode("utf-8")).digest()
    seed = (
        f"llm-wiki-session:{settings.auth_username}:"
        f"{settings.auth_password.get_secret_value()}:{settings.pg_db}"
    )
    return hashlib.sha256(seed.encode("utf-8")).digest()


class AuthService:
    """Stateless HMAC-signed session service with zero FastAPI HTTP dependencies."""

    def issue_token(self, *, username: str, ttl_seconds: int) -> str:
        payload = {"sub": username, "exp": int(time.time()) + max(60, ttl_seconds)}
        body = _b64url_encode(
            json.dumps(payload, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
        )
        sig = hmac.new(_derive_signing_key(), body.encode("ascii"), hashlib.sha256).digest()
        return f"{body}.{_b64url_encode(sig)}"

    def authenticate(
        self,
        *,
        username: str,
        password: str,
        remember: bool = True,
    ) -> tuple[AuthUserResponse, str, int]:
        settings = get_settings()
        expected_user = settings.auth_username
        expected_pass = settings.auth_password.get_secret_value()
        user_ok = hmac.compare_digest(username.strip(), expected_user)
        pass_ok = hmac.compare_digest(password, expected_pass)
        if not (user_ok and pass_ok):
            raise UnauthorizedError("账号或密码错误，请重新输入")
        default_ttl = max(3600, settings.auth_session_ttl_hours * 3600)
        ttl_seconds = _REMEMBER_TTL_SECONDS if remember else default_ttl
        token = self.issue_token(username=expected_user, ttl_seconds=ttl_seconds)
        return AuthUserResponse(username=expected_user), token, ttl_seconds

    def verify_token(self, token: str | None) -> AuthUserResponse:
        if not token or "." not in token:
            raise UnauthorizedError("请先登录工作台")
        body, _, provided_sig = token.partition(".")
        expected_sig = _b64url_encode(
            hmac.new(_derive_signing_key(), body.encode("ascii"), hashlib.sha256).digest()
        )
        if not hmac.compare_digest(provided_sig, expected_sig):
            raise UnauthorizedError("登录状态无效，请重新登录")
        return self._decode_and_validate_payload(body)

    def _decode_and_validate_payload(self, body: str) -> AuthUserResponse:
        try:
            payload = json.loads(_b64url_decode(body).decode("utf-8"))
        except (ValueError, UnicodeDecodeError) as exc:
            raise UnauthorizedError("登录凭证损坏，请重新登录") from exc
        sub = str(payload.get("sub") or "")
        exp = int(payload.get("exp") or 0)
        if not sub or exp <= int(time.time()):
            raise UnauthorizedError("登录已过期，请重新登录")
        if not hmac.compare_digest(sub, get_settings().auth_username):
            raise UnauthorizedError("账号已失效，请重新登录")
        return AuthUserResponse(username=sub)
