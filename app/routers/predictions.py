import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import insert
from ..schemas import PredictionRequest
from ..security import require_roles, can_access_patient
from ..database import engine, prediction_history, MODEL_HISTORY_TABLES as DB_MODEL_HISTORY_TABLES
from ..audit import record
from ..wdbc import build_vector, run_prediction
from ..wdbc_client import predict

router = APIRouter(tags=["Dự đoán"])

# Mỗi mô hình ghi thêm một bản sao vào bảng lịch sử riêng tương ứng.
MODEL_HISTORY_TABLES = {
    "SVM_LINEAR": DB_MODEL_HISTORY_TABLES["logs_svm_linear"],
    "SVM_RBF": DB_MODEL_HISTORY_TABLES["logs_svm_rbf"],
    "SVM_POLY": DB_MODEL_HISTORY_TABLES["logs_svm_poly"],
    "SVM_SIGMOID": DB_MODEL_HISTORY_TABLES["logs_svm_sigmoid"],
}


def selected_model(model_key=None):
    from ..main import app
    from ..wdbc import select_model
    return select_model(app.state, model_key)


@router.post("/predict")
def public_predict(payload: PredictionRequest):
    """API minh họa không nhận dữ liệu định danh và không lưu lịch sử."""
    _, model, meta = selected_model(payload.model_key)
    return predict(payload, model, meta)


@router.post("/api/patients/{patient_id}/predict")
def predict_for_patient(patient_id: str, payload: PredictionRequest, user=Depends(require_roles("admin", "staff"))):
    if not can_access_patient(user, patient_id, allow_patient=False):
        raise HTTPException(404, "Không tìm thấy hồ sơ hoặc bạn không được phân quyền.")
    key, model, meta = selected_model(payload.model_key)
    result = predict(payload, model, meta)

    now = datetime.now(timezone.utc)
    history_values = {
        "id": str(uuid.uuid4()),
        "patient_id": patient_id,
        "created_by": user["id"],
        "model_name": result["model_name"],
        "model_version": result["model_version"],
        "features": payload.features,
        "predicted_class": str(result["predicted_class"]),
        "predicted_label": result["predicted_label"],
        "probability_malignant": result["probability_malignant"],
        "probability_benign": result["probability_benign"],
        "created_at": now,
    }

    table_name = MODEL_HISTORY_TABLES.get(str(key).upper())
    if table_name is None:
        raise HTTPException(500, f"Chưa cấu hình bảng lịch sử cho mô hình {key}.")

    # Ghi bảng tổng hợp và bảng riêng trong cùng transaction:
    # nếu một thao tác thất bại, cả hai thao tác đều rollback.
    with engine.begin() as con:
        con.execute(insert(prediction_history).values(**history_values))
        log_table = table_name
        con.execute(insert(log_table).values(**history_values))

    record(user["id"], "prediction_created", "patient", patient_id,
           {"model_key": key, "model_version": result["model_version"]})
    return result
