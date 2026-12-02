"""Single-model WDBC API for independently deployable Render services."""
from contextlib import asynccontextmanager
import hmac
import os

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from .schemas import PredictionRequest
from .wdbc import load_model_for_key, run_prediction


@asynccontextmanager
async def lifespan(app: FastAPI):
    model_key = os.getenv("MODEL_KEY", "").strip()
    if model_key not in ("SVM_LINEAR", "SVM_RBF", "SVM_POLY", "SVM_SIGMOID"):
        raise RuntimeError("MODEL_KEY chưa được cấu hình hợp lệ.")
    load_model_for_key(app.state, model_key)
    app.state.model_key = model_key
    yield


def require_service_auth(x_model_api_key: str = Header(default="", alias="X-Model-API-Key")):
    expected = os.getenv("MODEL_API_TOKEN", "").strip()
    if not expected:
        raise HTTPException(503, "Model API chưa được cấu hình service authentication.")
    if not x_model_api_key or not hmac.compare_digest(x_model_api_key, expected):
        raise HTTPException(401, "Model API service credential không hợp lệ.")


app = FastAPI(title="DA2 WDBC Single Model API", lifespan=lifespan)


class BatchRequest(BaseModel):
    rows: list[PredictionRequest] = Field(min_length=1, max_length=500)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "model_loaded": len(app.state.models) == 1,
        "model_count": len(app.state.models),
        "model_key": app.state.model_key,
        "model_version": app.state.model_metadata[app.state.model_key]["model_version"],
    }


@app.post("/predict", dependencies=[Depends(require_service_auth)])
def predict(payload: PredictionRequest):
    if payload.model_key != app.state.model_key:
        raise HTTPException(422, "Yêu cầu không khớp mô hình được triển khai tại API này.")
    model = app.state.models[app.state.model_key]
    metadata = app.state.model_metadata[app.state.model_key]
    return run_prediction(payload, model, metadata)


@app.post("/predict/batch", dependencies=[Depends(require_service_auth)])
def batch(payload: BatchRequest):
    return {"items": [predict(row) for row in payload.rows]}
