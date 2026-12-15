"""Healthcare/WDBC app: Shared IdP, isolated healthcare schema, role-based patient access."""
from contextlib import asynccontextmanager
import json

import httpx
from pathlib import Path
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from .database import init_db
from .security import current_user, require_admin
from .wdbc import load_models
from .routers import auth, oauth, admin, patients, predictions, history, models, exports, dashboard, analytics, assignments

ROOT = Path(__file__).resolve().parents[1]

@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    load_models(app.state)
    with httpx.Client(timeout=70) as client:
        app.state.model_client = client
        yield

app = FastAPI(
    title="Healthcare – Hồ sơ bệnh nhân & 4 mô hình SVM WDBC",
    version="3.0.0",
    description="Ứng dụng học tập; kết quả WDBC không phải chẩn đoán y tế.",
    lifespan=lifespan,
    # Avoid FastAPI native OpenTelemetry logger signature mismatch on Render.
    telemetry={"logs": False, "tracing": False, "metrics": False},
    openapi_tags=[{"name": n} for n in ["Xác thực", "Tổng quan", "Hồ sơ bệnh nhân", "Quản trị", "Dự đoán", "Lịch sử", "Mô hình và dữ liệu", "Xuất báo cáo"]],
)
app.include_router(oauth.router)
app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(analytics.router)
app.include_router(patients.router)
app.include_router(admin.router)
app.include_router(assignments.router)
app.include_router(predictions.router)
app.include_router(history.router)
app.include_router(models.router)
app.include_router(exports.router)

@app.get("/health")
def health():
    return {"status": "ok", "model_loaded": len(app.state.models) == 4,
            "model_count": len(app.state.models), "default_model": app.state.default_model,
            "database_schema": "healthcare"}

@app.get("/metadata")
def metadata():
    return app.state.metadata

@app.get("/api/sample")
def sample():
    return json.loads((ROOT / "sample_request.json").read_text(encoding="utf-8"))

@app.get("/", include_in_schema=False)
def website():
    return FileResponse(ROOT / "web/index.html", headers={"Cache-Control": "no-cache"})

@app.get("/guest", include_in_schema=False)
def guest_page():
    return FileResponse(ROOT / "web/guest.html")


@app.get("/admin", include_in_schema=False)
def admin_page(request: Request):
    headers = {"Cache-Control": "private, no-store"}
    try:
        user = current_user(request)
    except HTTPException as exc:
        if exc.status_code == 401:
            return RedirectResponse("/login", status_code=303, headers=headers)
        raise
    if not user["idp_is_admin"]:
        try:
            require_admin(user)
        except HTTPException as exc:
            if exc.status_code != 403 or "text/html" not in request.headers.get("accept", ""):
                raise
            return HTMLResponse(
                '<!doctype html><html lang="vi"><meta charset="utf-8">'
                '<meta name="viewport" content="width=device-width,initial-scale=1">'
                '<title>Quyền truy cập · Healthcare</title><main>'
                '<h1>Bạn chưa có quyền quản trị Healthcare</h1>'
                '<p>Trang này yêu cầu vai trò Admin trong dự án Healthcare.</p>'
                '<p><a href="/">Về trang chính</a></p></main></html>',
                status_code=403,
                headers=headers,
            )
    return FileResponse(ROOT / "web/admin.html", headers=headers)


app.mount("/static", StaticFiles(directory=ROOT / "web/static"), name="static")
