from fastapi import APIRouter, Depends, HTTPException, Query
from datetime import date, datetime, time, timedelta
from sqlalchemy import or_, func, MetaData, Table, select
from ..database import engine, prediction_history, patient_profiles, staff_profiles, staff_patient_assignments, SCHEMA
from ..security import current_user, can_access_patient
from ..audit import record

router = APIRouter(prefix="/api/history", tags=["Lịch sử"])

# ID của mỗi dự đoán được dùng chung giữa bảng tổng hợp và bảng riêng theo mô hình.
MODEL_HISTORY_TABLES = (
    "logs_svm_linear",
    "logs_svm_rbf",
    "logs_svm_poly",
    "logs_svm_sigmoid",
)


def _delete_model_history_rows(con, ids):
    """Xóa bản sao theo ID trong mọi bảng mô hình, cùng transaction với bảng tổng."""
    metadata = MetaData()
    deleted_by_table = {}
    for table_name in MODEL_HISTORY_TABLES:
        table = Table(table_name, metadata, schema=SCHEMA, autoload_with=con)
        result = con.execute(table.delete().where(table.c.id.in_(ids)))
        deleted_by_table[table_name] = result.rowcount or 0
    return deleted_by_table


def _history_query(user):
    q = select(prediction_history, patient_profiles.c.patient_code, patient_profiles.c.full_name.label("patient_name"))
    q = q.join(patient_profiles, patient_profiles.c.id == prediction_history.c.patient_id)
    if user["role"] == "patient":
        q = q.where(patient_profiles.c.user_id == user["id"])
    elif user["role"] == "staff":
        with engine.connect() as con:
            staff_id = con.execute(select(staff_profiles.c.id).where(staff_profiles.c.user_id == user["id"])).scalar_one_or_none()
        if not staff_id:
            return q.where(prediction_history.c.id == "__none__")
        q = q.join(staff_patient_assignments, staff_patient_assignments.c.patient_id == patient_profiles.c.id).where(
            staff_patient_assignments.c.staff_id == staff_id,
            staff_patient_assignments.c.status == "active")
    return q.order_by(prediction_history.c.created_at.desc())


@router.get("")
def list_history(
    limit: int = Query(25, ge=1, le=100),
    offset: int = Query(0, ge=0),
    label: str = Query("", max_length=30),
    patient: str = Query("", max_length=100),
    start_date: str = Query("", max_length=10),
    end_date: str = Query("", max_length=10),
    user=Depends(current_user)
):
    q = _history_query(user)
    if label in ("malignant", "benign"):
        q = q.where(prediction_history.c.predicted_label == label)
    if patient.strip():
        term = "%" + patient.strip() + "%"
        q = q.where(or_(patient_profiles.c.patient_code.ilike(term),
                        patient_profiles.c.full_name.ilike(term)))
    try:
        if start_date:
            q = q.where(prediction_history.c.created_at >= datetime.combine(date.fromisoformat(start_date), time.min))
        if end_date:
            q = q.where(prediction_history.c.created_at < datetime.combine(date.fromisoformat(end_date) + timedelta(days=1), time.min))
    except ValueError:
        raise HTTPException(422, "Ngày lọc phải theo định dạng YYYY-MM-DD.")
    with engine.connect() as con:
        total = con.execute(select(func.count()).select_from(q.order_by(None).subquery())).scalar_one()
        rows = con.execute(q.limit(limit).offset(offset)).mappings().all()
    return {"items": [dict(r) for r in rows], "count": len(rows),
            "total": total, "limit": limit, "offset": offset}


@router.post("/bulk-delete")
def bulk_delete(payload: dict, user=Depends(current_user)):
    if user["role"] != "admin":
        raise HTTPException(403, "Chỉ Admin được xóa lịch sử dự đoán.")
    raw_ids = payload.get("ids")
    if not isinstance(raw_ids, list) or not raw_ids or len(raw_ids) > 200 or not all(isinstance(x, str) and x.strip() for x in raw_ids):
        raise HTTPException(422, "Chọn từ 1 đến 200 mã lịch sử hợp lệ.")
    ids = list(dict.fromkeys(x.strip() for x in raw_ids))
    with engine.begin() as con:
        result = con.execute(prediction_history.delete().where(prediction_history.c.id.in_(ids)))
        deleted = result.rowcount or 0
        _delete_model_history_rows(con, ids)
    record(user["id"], "prediction_bulk_deleted", "prediction_history", "", {"requested": len(ids), "deleted": deleted})
    return {"deleted": deleted}


@router.get("/{record_id}")
def get_history(record_id: str, user=Depends(current_user)):
    with engine.connect() as con:
        row = con.execute(select(prediction_history).where(prediction_history.c.id == record_id)).mappings().first()
    if not row or not can_access_patient(user, row["patient_id"]):
        raise HTTPException(404, "Không tìm thấy lịch sử hoặc bạn không được phân quyền.")
    return dict(row)


@router.delete("/{record_id}")
def delete_history(record_id: str, user=Depends(current_user)):
    if user["role"] != "admin":
        raise HTTPException(403, "Chỉ Admin được xóa lịch sử dự đoán.")
    with engine.begin() as con:
        row = con.execute(select(prediction_history).where(prediction_history.c.id == record_id)).mappings().first()
        if not row:
            raise HTTPException(404, "Không tìm thấy bản ghi.")
        con.execute(prediction_history.delete().where(prediction_history.c.id == record_id))
        _delete_model_history_rows(con, [record_id])
    record(user["id"], "prediction_deleted", "prediction", record_id)
    return {"message": "Đã xóa bản ghi."}
