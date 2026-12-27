from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)
    remember: bool = True


class AuthUserResponse(BaseModel):
    username: str
    authenticated: bool = True


class LogoutResponse(BaseModel):
    status: str = "logged_out"
