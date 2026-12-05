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
    for role in ("bootstrap", "admin"):
        client.cookies.set("test-role", role)
        response = client.get("/admin")
        assert response.status_code == 200
        assert "no-store" in response.headers["cache-control"]
        assert 'id="bootstrap-admin"' in response.text
        assert 'id="admin-workspace" hidden' in response.text
    assert 'id="page-admin"' not in client.get("/").text
