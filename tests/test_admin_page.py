from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import main


def test_standalone_admin_page_preserves_healthcare_roles(monkeypatch):
    client = TestClient(main.app)

    def user(request):
        role = request.cookies.get("test-role")
        if role is None:
            raise HTTPException(401)
        return {"role": "patient" if role == "bootstrap" else role,
                "idp_is_admin": role == "bootstrap"}

    monkeypatch.setattr(main, "current_user", user)
    assert client.get("/admin", follow_redirects=False).headers["location"] == "/login"
    client.cookies.set("test-role", "staff")
    assert client.get("/admin").status_code == 403
    denied = client.get("/admin", headers={"Accept": "text/html"})
    assert denied.status_code == 403
    assert "text/html" in denied.headers["content-type"]
    assert "Về trang chính" in denied.text
    assert "no-store" in denied.headers["cache-control"]
    for role in ("bootstrap", "admin"):
        client.cookies.set("test-role", role)
        response = client.get("/admin")
        assert response.status_code == 200
        assert "no-store" in response.headers["cache-control"]
        assert 'id="bootstrap-admin"' in response.text
        assert 'id="admin-workspace" hidden' in response.text
    assert 'id="page-admin"' not in client.get("/").text


def test_shared_directory_preserves_healthcare_roles(monkeypatch):
    import httpx
    from app.routers import admin

    client_type = httpx.AsyncClient
    def upstream(request):
        assert request.headers["X-Session-Token"] == "test-access-cookie"
        assert request.url.path == "/api/admin/users"
        return httpx.Response(200, json={
            "total": 5,
            "items": [{"id": "central-only", "username": "central", "name": "Central",
                       "password_hash": "should-not-be-returned"}],
        })

    monkeypatch.setattr(admin.httpx, "AsyncClient", lambda **kwargs: client_type(
        transport=httpx.MockTransport(upstream), **kwargs))
    monkeypatch.setattr(admin, "client_headers", lambda: {"X-Client-ID": "test", "X-Client-Secret": "test"})
    main.app.dependency_overrides[admin.require_admin] = lambda: {"role": "admin", "idp_is_admin": True}
    try:
        client = TestClient(main.app)
        client.cookies.set(admin.ACCESS_COOKIE, "test-access-cookie")
        response = client.get("/api/admin/directory")
        assert response.status_code == 200
        assert response.json()["total"] == 5
        assert response.json()["items"] == [{"id": "central-only", "username": "central", "name": "Central"}]
    finally:
        main.app.dependency_overrides.pop(admin.require_admin)
