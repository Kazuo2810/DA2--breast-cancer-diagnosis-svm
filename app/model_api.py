"""Standalone WDBC API. Requests contain numbers and a kernel, never patient IDs."""
from contextlib import asynccontextmanager
import hmac
import os

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from .schemas import PredictionRequest
from .wdbc import load_models, run_prediction, select_model


@asynccontextmanager
async def lifespan(app: FastAPI):
    load_models(app.state)
    yield


def require_service_auth(x_model_api_key: str = Header(default="", alias="X-Model-API-Key")):
    expected = os.getenv("MODEL_API_TOKEN", "").strip()
    if not expected:
        raise HTTPException(503, "Model API chưa được cấu hình service authentication.")
    if not x_model_api_key or not hmac.compare_digest(x_model_api_key, expected):
        raise HTTPException(401, "Model API service credential không hợp lệ.")


app = FastAPI(title="DA2 WDBC Model API", lifespan=lifespan)


class BatchRequest(BaseModel):
    rows: list[PredictionRequest] = Field(min_length=1, max_length=500)


@app.get("/health")
def health():
    return {"status": "ok", "model_loaded": True, "model_count": len(app.state.models)}


@app.post("/predict", dependencies=[Depends(require_service_auth)])
def predict(payload: PredictionRequest):
    _, model, metadata = select_model(app.state, payload.model_key)
    return run_prediction(payload, model, metadata)


@app.post("/predict/batch", dependencies=[Depends(require_service_auth)])
def batch(payload: BatchRequest):
    return {"items": [predict(row) for row in payload.rows]}
