from fastapi import APIRouter, Request, Response

from app.api.deps import CurrentUser
from app.modules.auth.schemas import AuthUserResponse, LoginRequest, LogoutResponse
from app.modules.auth.service import SESSION_COOKIE_NAME, AuthService

router = APIRouter(tags=["auth"])
_service = AuthService()


@router.post("/auth/login", response_model=AuthUserResponse)
async def login(req: LoginRequest, request: Request, response: Response) -> AuthUserResponse:
    user, token, ttl_seconds = _service.authenticate(
        username=req.username,
        password=req.password,
        remember=req.remember,
    )
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=ttl_seconds,
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https",
        path="/",
    )
    return user


@router.post("/auth/logout", response_model=LogoutResponse)
async def logout(response: Response) -> LogoutResponse:
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/", samesite="lax")
    return LogoutResponse()


@router.get("/auth/me", response_model=AuthUserResponse)
async def get_current_user(user: CurrentUser) -> AuthUserResponse:
    return user
