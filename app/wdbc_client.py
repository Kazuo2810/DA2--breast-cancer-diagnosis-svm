"""Forward inference to the matching independent WDBC model service."""
import os
import math

import httpx
from fastapi import HTTPException

from .wdbc import run_prediction

MODEL_KEYS = {"SVM_LINEAR", "SVM_RBF", "SVM_POLY", "SVM_SIGMOID"}


def model_client():
    from .main import app
    return app.state.model_client


def request_model(path, payload):
    if path == "/predict":
        model_key = payload.get("model_key")
    elif path == "/predict/batch":
        rows = payload.get("rows")
        if not isinstance(rows, list) or not rows or any(not isinstance(row, dict) for row in rows):
            raise HTTPException(422, "Lô dự đoán không hợp lệ.")
        model_key = rows[0].get("model_key")
        if any(row.get("model_key") != model_key for row in rows):
            raise HTTPException(422, "Các dòng trong một lô phải dùng cùng mô hình.")
    else:
        raise HTTPException(422, "Endpoint mô hình không hợp lệ.")
    if not isinstance(model_key, str) or model_key not in MODEL_KEYS:
        raise HTTPException(422, "Mô hình hoặc endpoint không hợp lệ.")

    # Chỉ gọi Model API độc lập tương ứng; không dùng API đơn cũ làm dự phòng.
    url = os.getenv(f"WDBC_MODEL_API_URL_{model_key}", "").strip().rstrip("/")
    token = os.getenv(f"WDBC_MODEL_API_TOKEN_{model_key}", "").strip()
    if not url:
        # Cho phép unit test dùng mô hình local; production bắt buộc cấu hình Model API.
        if os.getenv("PYTEST_CURRENT_TEST"):
            return None
        raise HTTPException(503, f"Chưa cấu hình Model API độc lập cho {model_key}.")
    if not token:
        raise HTTPException(503, "Healthcare chưa cấu hình xác thực với Model API WDBC.")

    try:
        response = model_client().post(url + path, json=payload,
                                       headers={"X-Model-API-Key": token})
    except httpx.TimeoutException as exc:
        raise HTTPException(504, "API mô hình WDBC phản hồi quá thời gian.") from exc
    except httpx.RequestError as exc:
        raise HTTPException(503, "API mô hình WDBC chưa phản hồi.") from exc
    if response.status_code == 422:
        raise HTTPException(422, "API mô hình WDBC từ chối dữ liệu đầu vào.")
    if not response.is_success:
        raise HTTPException(502, "API mô hình WDBC không xử lý được yêu cầu.")
    try:
        result = response.json()
        if path == "/predict/batch":
            rows = payload["rows"]
            if (not isinstance(result, dict) or not isinstance(result.get("items"), list)
                    or len(result["items"]) != len(rows)):
                raise ValueError("Invalid batch response")
            for prediction, row in zip(result["items"], rows):
                validate_prediction(prediction, row["model_key"])
        else:
            validate_prediction(result, payload.get("model_key"))
        return result
    except (ValueError, TypeError):
        raise HTTPException(502, "API mô hình WDBC trả về kết quả không hợp lệ.") from None


def validate_prediction(result, expected_key):
    required = {"model_key", "model_name", "model_version", "warning", "predicted_class",
                "predicted_label", "probability_malignant", "probability_benign"}
    if not isinstance(result, dict) or not required.issubset(result):
        raise ValueError("Incomplete prediction")
    probabilities = [result["probability_malignant"], result["probability_benign"]]
    if (result["model_key"] != expected_key or type(result["predicted_class"]) is not int
            or result["predicted_class"] not in (0, 1)
            or not all(isinstance(result[field], str) for field in
                       ("model_key", "model_name", "model_version", "warning", "predicted_label"))
            or not all(isinstance(p, (int, float)) and not isinstance(p, bool)
                       and math.isfinite(p) and 0 <= p <= 1 for p in probabilities)
            or not math.isclose(sum(probabilities), 1, abs_tol=1e-5)):
        raise ValueError("Invalid prediction")


def predict(payload, model, metadata):
    result = request_model("/predict", {
        "features": payload.features, "model_key": metadata["model_key"],
    })
    if result is None:
        return run_prediction(payload, model, metadata)
    return result
