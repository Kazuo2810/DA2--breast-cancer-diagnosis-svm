"""Standalone WDBC API. Requests contain numbers and a kernel, never patient IDs."""
from contextlib import asynccontextmanager

from fastapi import FastAPI
from pydantic import BaseModel, Field

from .schemas import PredictionRequest
from .wdbc import load_models, run_prediction, select_model


@asynccontextmanager
async def lifespan(app: FastAPI):
    load_models(app.state)
    yield


app = FastAPI(title="DA2 WDBC Model API", lifespan=lifespan)


class BatchRequest(BaseModel):
    rows: list[PredictionRequest] = Field(min_length=1, max_length=500)


@app.get("/health")
def health():
    return {"status": "ok", "model_loaded": True, "model_count": len(app.state.models)}


@app.post("/predict")
def predict(payload: PredictionRequest):
    _, model, metadata = select_model(app.state, payload.model_key)
    return run_prediction(payload, model, metadata)


@app.post("/predict/batch")
def batch(payload: BatchRequest):
    return {"items": [predict(row) for row in payload.rows]}
