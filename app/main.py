"""Healthcare/WDBC app: Shared IdP, isolated healthcare schema, role-based patient access."""
from contextlib import asynccontextmanager
import json
from pathlib import Path
from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from .database import init_db
from .wdbc import load_models
from .routers import auth, oauth, admin, patients, predictions, history, models, exports, dashboard, analytics

ROOT = Path(__file__).resolve().parents[1]

@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    load_models(app.state)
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

app.mount("/static", StaticFiles(directory=ROOT / "web/static"), name="static")
