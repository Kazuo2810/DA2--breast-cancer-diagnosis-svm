"""Shared Auth OAuth 2.0 Authorization Code + PKCE for Healthcare DA2."""
import base64
import hashlib
import hmac
import os
import secrets
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse

from .auth import _ensure_local_user
from ..audit import record
from ..idp import AUTH_SERVICE_URL, OAUTH_CLIENT_ID, OAUTH_CLIENT_SECRET
from ..security import ACCESS_COOKIE, CSRF_COOKIE

router = APIRouter()
IDP_URL = AUTH_SERVICE_URL.rstrip("/")
CLIENT_ID = OAUTH_CLIENT_ID
CLIENT_SECRET = OAUTH_CLIENT_SECRET
REQUIRED_SCOPE = os.getenv("OAUTH_REQUIRED_SCOPE", "healthcare:access")
PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL", "https://healthcare-wdbc-app.onrender.com").rstrip("/")
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "1" if os.getenv("RENDER") else "0").strip().lower() in {"1", "true", "yes"}
STATE_COOKIE = "healthcare_oauth_state"
VERIFIER_COOKIE = "healthcare_oauth_verifier"
LOGOUT_STATE_COOKIE = "healthcare_logout_state"


def _check_config():
    if not all((IDP_URL, CLIENT_ID, CLIENT_SECRET, REQUIRED_SCOPE, PUBLIC_BASE_URL)):
        raise HTTPException(503, "Healthcare chưa được cấu hình Shared Auth đầy đủ.")


def _cookie_options():
    return {"httponly": True, "secure": COOKIE_SECURE, "samesite": "lax", "path": "/"}


@router.get("/login")
def login():
    return RedirectResponse("/oauth/login", status_code=303, headers={"Cache-Control": "no-store"})


@router.get("/oauth/login")
def oauth_login(sso: bool = False):
    _check_config()
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode("ascii")
    params = {
        "response_type": "code",
        "client_id": CLIENT_ID,
        "redirect_uri": PUBLIC_BASE_URL + "/oauth/callback",
        "scope": REQUIRED_SCOPE,
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    if sso:
        params["prompt"] = "none"
    response = RedirectResponse(IDP_URL + "/oauth/authorize?" + urlencode(params), status_code=303)
    response.headers["Cache-Control"] = "no-store"
    if sso:
        response.set_cookie("admin_sso_probe", "1", max_age=45, secure=COOKIE_SECURE, samesite="lax", path="/")
    response.headers["Cache-Control"] = "no-store"
    response.set_cookie(STATE_COOKIE, state, max_age=300, **_cookie_options())
    response.set_cookie(VERIFIER_COOKIE, verifier, max_age=300, **_cookie_options())
    return response


@router.get("/oauth/callback")
async def oauth_callback(request: Request):
    _check_config()
    code = request.query_params.get("code", "")
    state = request.query_params.get("state", "")
    expected_probe = request.cookies.get(STATE_COOKIE, "")
    if (request.query_params.get("error") == "login_required" and request.cookies.get("admin_sso_probe")
            and state and expected_probe and hmac.compare_digest(state, expected_probe)):
        response = RedirectResponse("/", status_code=303, headers={"Cache-Control": "no-store"})
        for cookie in (STATE_COOKIE, VERIFIER_COOKIE):
            response.delete_cookie(cookie, path="/")
        return response
    if not code and request.cookies.get(LOGOUT_STATE_COOKIE):
        expected = request.cookies.get(LOGOUT_STATE_COOKIE, "")
        if not state or not hmac.compare_digest(state, expected):
            raise HTTPException(400, "Logout state không hợp lệ.")
        response = RedirectResponse("/", status_code=303)
        response.delete_cookie(LOGOUT_STATE_COOKIE, path="/", secure=COOKIE_SECURE, httponly=True, samesite="lax")
        response.delete_cookie(ACCESS_COOKIE, path="/", secure=COOKIE_SECURE, httponly=True, samesite="lax")
        response.delete_cookie(CSRF_COOKIE, path="/", secure=COOKIE_SECURE, httponly=False, samesite="lax")
        return response

    expected = request.cookies.get(STATE_COOKIE, "")
    verifier = request.cookies.get(VERIFIER_COOKIE, "")
    if not code or not state or not expected or not verifier or not hmac.compare_digest(state, expected):
        raise HTTPException(400, "OAuth callback thiếu code hoặc state không hợp lệ.")

    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(12, connect=4)) as client:
            token_response = await client.post(
                IDP_URL + "/oauth/token",
                data={
                    "grant_type": "authorization_code",
                    "code": code,
                    "redirect_uri": PUBLIC_BASE_URL + "/oauth/callback",
                    "code_verifier": verifier,
                },
                auth=(CLIENT_ID, CLIENT_SECRET),
            )
    except httpx.RequestError:
        raise HTTPException(503, "Không thể kết nối Shared Auth để đổi authorization code.") from None
    if not token_response.is_success:
        raise HTTPException(401 if token_response.status_code == 400 else 502, "Shared Auth từ chối authorization code.")
    try:
        token_data = token_response.json()
        access_token = token_data["access_token"]
        expires_in = max(60, min(int(token_data.get("expires_in", 3600)), 86400))
    except (ValueError, KeyError, TypeError):
        raise HTTPException(502, "Shared Auth trả về token response không hợp lệ.") from None

    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(8, connect=3)) as client:
            introspection = await client.post(
                IDP_URL + "/api/auth/introspect",
                json={"token": access_token},
                headers={"X-Client-ID": CLIENT_ID, "X-Client-Secret": CLIENT_SECRET},
            )
    except httpx.RequestError:
        raise HTTPException(503, "Không thể xác minh phiên với Shared Auth.") from None
    if not introspection.is_success:
        raise HTTPException(502, "Shared Auth không xác minh được phiên vừa đăng nhập.")
    try:
        claims = introspection.json()
    except ValueError:
        raise HTTPException(502, "Shared Auth trả về dữ liệu phiên không hợp lệ.") from None
    scopes = claims.get("scope", [])
    if isinstance(scopes, str):
        scopes = scopes.split()
    if (claims.get("active") is not True or claims.get("client_id") != CLIENT_ID
            or not isinstance(scopes, list) or REQUIRED_SCOPE not in scopes
            or not claims.get("sub") or not claims.get("username")):
        raise HTTPException(403, "Phiên đăng nhập không có danh tính hoặc quyền Healthcare hợp lệ.")

    user = _ensure_local_user({
        "id": claims["sub"], "username": claims["username"],
        "name": claims.get("name") or claims["username"],
        "is_admin": claims.get("is_admin") is True,
    })
    if user["status"] != "active":
        raise HTTPException(403, "Tài khoản Healthcare đã bị vô hiệu hóa.")
    csrf = secrets.token_urlsafe(32)
    response = RedirectResponse("/", status_code=303, headers={"Cache-Control": "no-store"})
    response.set_cookie(ACCESS_COOKIE, access_token, max_age=expires_in, **_cookie_options())
    response.set_cookie(CSRF_COOKIE, csrf, max_age=expires_in,
                        httponly=False, secure=COOKIE_SECURE, samesite="lax", path="/")
    response.delete_cookie(STATE_COOKIE, path="/", secure=COOKIE_SECURE, httponly=True, samesite="lax")
    response.delete_cookie(VERIFIER_COOKIE, path="/", secure=COOKIE_SECURE, httponly=True, samesite="lax")
    record(user["id"], "login", "app_user", user["id"], {"provider": "shared-auth", "flow": "oauth_pkce"})
    return response


@router.get("/oauth/logout")
def oauth_logout(request: Request):
    _check_config()
    if not request.cookies.get(ACCESS_COOKIE):
        return RedirectResponse("/login", status_code=303)
    state = secrets.token_urlsafe(32)
    params = {
        "client_id": CLIENT_ID,
        "post_logout_redirect_uri": PUBLIC_BASE_URL + "/oauth/callback",
        "state": state,
    }
    response = RedirectResponse(IDP_URL + "/oauth/logout?" + urlencode(params), status_code=303)
    response.set_cookie(LOGOUT_STATE_COOKIE, state, max_age=300, **_cookie_options())
    response.delete_cookie(ACCESS_COOKIE, path="/", secure=COOKIE_SECURE, httponly=True, samesite="lax")
    response.delete_cookie(CSRF_COOKIE, path="/", secure=COOKIE_SECURE, httponly=False, samesite="lax")
    response.headers["Cache-Control"] = "no-store"
    return response
