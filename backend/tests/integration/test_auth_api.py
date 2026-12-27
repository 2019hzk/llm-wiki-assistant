"""Integration tests for single-user login, HttpOnly session cookies, logout, and route guards."""

import httpx

from app.modules.auth.service import SESSION_COOKIE_NAME


async def test_auth_login_cookie_guard_and_logout(api_client: httpx.AsyncClient) -> None:
    # Start as an unauthenticated browser
    api_client.cookies.clear()

    # Health endpoints stay publicly reachable
    live = await api_client.get("/health/live")
    assert live.status_code == 200

    # Protected endpoints return unified 401 UNAUTHORIZED envelope
    for path in ("/api/v1/auth/me", "/api/v1/settings", "/api/v1/videos"):
        resp = await api_client.get(path)
        assert resp.status_code == 401, f"expected 401 on {path}, got {resp.status_code}"
        body = resp.json()
        assert body["code"] == "UNAUTHORIZED"
        assert body["message"]

    # Wrong password -> 401 UNAUTHORIZED
    bad_login = await api_client.post(
        "/api/v1/auth/login",
        json={"username": "huzhongkui", "password": "wrong-password", "remember": True},
    )
    assert bad_login.status_code == 401
    assert bad_login.json()["code"] == "UNAUTHORIZED"

    # Correct built-in credentials -> 200 + HttpOnly session cookie
    ok_login = await api_client.post(
        "/api/v1/auth/login",
        json={"username": "huzhongkui", "password": "huzhongkui686868", "remember": True},
    )
    assert ok_login.status_code == 200, ok_login.text
    assert ok_login.json() == {"username": "huzhongkui", "authenticated": True}
    set_cookie_hdr = ok_login.headers.get("set-cookie", "").lower()
    assert SESSION_COOKIE_NAME in set_cookie_hdr
    assert "httponly" in set_cookie_hdr

    # Authenticated session accesses /auth/me and protected domain endpoints
    me_resp = await api_client.get("/api/v1/auth/me")
    assert me_resp.status_code == 200
    assert me_resp.json()["username"] == "huzhongkui"

    settings_resp = await api_client.get("/api/v1/settings")
    assert settings_resp.status_code == 200

    # Tampered cookie is rejected with 401
    tampered = await api_client.get(
        "/api/v1/auth/me",
        cookies={SESSION_COOKIE_NAME: "tampered.signature"},
    )
    assert tampered.status_code == 401

    # Logout clears session cookie
    logout_resp = await api_client.post("/api/v1/auth/logout")
    assert logout_resp.status_code == 200
    assert logout_resp.json()["status"] == "logged_out"

    after_logout = await api_client.get("/api/v1/auth/me")
    assert after_logout.status_code == 401
