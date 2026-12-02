"""Forward inference to the configured WDBC service."""
import os

import httpx
from fastapi import HTTPException

from .wdbc import run_prediction


def request_model(path, payload):
    url = os.getenv("WDBC_MODEL_API_URL", "").strip().rstrip("/")
    if not url:
        return None

    try:
        response = httpx.post(url + path, json=payload, timeout=70)
    except httpx.RequestError as exc:
        raise HTTPException(503, "API mô hình WDBC chưa phản hồi.") from exc
    if response.status_code == 422:
        raise HTTPException(422, response.json().get("detail"))
    if not response.is_success:
        raise HTTPException(502, "API mô hình WDBC không xử lý được yêu cầu.")
    return response.json()


def predict(payload, model, metadata):
    result = request_model("/predict", {
        "features": payload.features, "model_key": metadata["model_key"],
    })
    if result is None:
        return run_prediction(payload, model, metadata)
    return result
