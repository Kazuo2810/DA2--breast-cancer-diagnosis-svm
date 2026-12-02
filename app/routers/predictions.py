import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import insert
from ..schemas import PredictionRequest
from ..security import require_roles, can_access_patient
from ..database import engine, prediction_history
from ..audit import record
from ..wdbc import build_vector, run_prediction
from ..wdbc_client import predict

router = APIRouter(tags=["Dự đoán"])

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
    with engine.begin() as con:
        con.execute(insert(prediction_history).values(
            id=str(uuid.uuid4()), patient_id=patient_id, created_by=user["id"],
            model_name=result["model_name"], model_version=result["model_version"],
            features=payload.features, predicted_class=str(result["predicted_class"]),
            predicted_label=result["predicted_label"],
            probability_malignant=result["probability_malignant"],
            probability_benign=result["probability_benign"], created_at=datetime.now(timezone.utc)))
    record(user["id"], "prediction_created", "patient", patient_id,
           {"model_key": key, "model_version": result["model_version"]})
    return result
