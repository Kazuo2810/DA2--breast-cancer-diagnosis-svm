import uuid

import httpx
from datetime import date, datetime, time, timedelta, timezone
from typing import Annotated

from pydantic import BaseModel, BeforeValidator, ConfigDict, StrictBool
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select, insert, update, and_, func, or_
from ..database import engine, app_users, staff_profiles, patient_profiles, staff_patient_assignments, patient_records, prediction_history, audit_logs
from ..schemas import RoleUpdate, AssignmentCreate, StaffUpdate
from ..security import ACCESS_COOKIE, require_admin
from ..idp import AUTH_SERVICE_URL, client_headers
from ..audit import record
from .history import _delete_model_history_rows

AdminDate = Annotated[date | None, BeforeValidator(lambda value: None if value == '' else value)]

router = APIRouter(prefix="/api/admin", tags=["Quản trị"])


@router.get("/users")
def list_users(user=Depends(require_admin)):
    with engine.connect() as con:
        rows = con.execute(select(app_users).order_by(app_users.c.created_at.desc())).mappings().all()
    return {"items": [dict(r) for r in rows]}


@router.get("/directory")
async def shared_user_directory(request: Request, search: str = Query("", max_length=80),
                                page: int = Query(1, ge=1),
                                size: int = Query(20, ge=1, le=100),
                                user=Depends(require_admin)):
    if user.get("idp_is_admin") is not True:
        raise HTTPException(403, "Cần quyền quản trị Shared Auth để xem danh bạ tập trung.")
    headers = {**client_headers(), "X-Session-Token": request.cookies[ACCESS_COOKIE]}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=4.0)) as client:
            response = await client.get(AUTH_SERVICE_URL + "/api/admin/users", headers=headers,
                                        params={"search": search.strip(), "page": page, "size": size})
        if response.status_code in (401, 403):
            raise HTTPException(response.status_code, "Shared Auth từ chối truy cập danh bạ.")
        if not response.is_success:
            raise HTTPException(502, "Shared Auth chưa trả về danh bạ.")
        payload = response.json()
        if not isinstance(payload, dict) or not isinstance(payload.get("items"), list):
            raise ValueError("Invalid directory response")
        allowed = ("id", "username", "name", "created_at", "is_admin")
        items = [{key: item[key] for key in allowed if key in item}
                 for item in payload["items"] if isinstance(item, dict)]
        return {"items": items, "total": int(payload.get("total", len(items))), "page": page, "size": size}
    except (ValueError, TypeError, httpx.RequestError):
        raise HTTPException(502, "Không thể đọc danh bạ Shared Auth.") from None


@router.patch("/users/{target_user_id}/role")
def update_user_role(target_user_id: str, payload: RoleUpdate, user=Depends(require_admin)):
    with engine.begin() as con:
        target = con.execute(select(app_users).where(app_users.c.id == target_user_id)).mappings().first()
        if not target:
            raise HTTPException(404, "Không tìm thấy tài khoản trong Healthcare. Người dùng cần đăng nhập ít nhất một lần.")
        if target_user_id == user["id"] and payload.role != "admin":
            raise HTTPException(409, "Không thể tự hạ quyền Admin đang đăng nhập.")
        con.execute(update(app_users).where(app_users.c.id == target_user_id).values(role=payload.role))
        if payload.role == "staff":
            exists = con.execute(select(staff_profiles.c.id).where(staff_profiles.c.user_id == target_user_id)).first()
            if not exists:
                con.execute(insert(staff_profiles).values(
                    id=str(uuid.uuid4()), user_id=target_user_id,
                    full_name=target["display_name"], department="", position="", phone="",
                    created_at=datetime.now(timezone.utc)))
        elif payload.role == "patient":
            exists = con.execute(select(patient_profiles.c.id).where(patient_profiles.c.user_id == target_user_id)).first()
            if not exists:
                con.execute(insert(patient_profiles).values(
                    id=str(uuid.uuid4()), user_id=target_user_id,
                    patient_code="P-" + uuid.uuid4().hex[:8].upper(),
                    full_name=target["display_name"], gender="", phone="", email="", address="", notes="",
                    created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc)))
    record(user["id"], "user_role_changed", "app_user", target_user_id, {"role": payload.role})
    return {"message": "Đã cập nhật vai trò.", "user_id": target_user_id, "role": payload.role}


@router.get("/staff")
def list_staff(user=Depends(require_admin)):
    with engine.connect() as con:
        rows = con.execute(select(staff_profiles, app_users.c.username, app_users.c.status)
            .join(app_users, app_users.c.id == staff_profiles.c.user_id)
            .order_by(staff_profiles.c.full_name)).mappings().all()
    return {"items": [dict(r) for r in rows]}


@router.put("/staff/{staff_id}")
def update_staff(staff_id: str, payload: StaffUpdate, user=Depends(require_admin)):
    with engine.begin() as con:
        result = con.execute(update(staff_profiles).where(staff_profiles.c.id == staff_id).values(**payload.model_dump()))
        if not result.rowcount:
            raise HTTPException(404, "Không tìm thấy hồ sơ nhân viên.")
    record(user["id"], "staff_profile_updated", "staff", staff_id)
    return {"message": "Đã cập nhật hồ sơ nhân viên."}


@router.get("/assignments")
def list_assignments(user=Depends(require_admin)):
    q = select(
        staff_patient_assignments,
        staff_profiles.c.full_name.label("staff_name"),
        patient_profiles.c.patient_code,
        patient_profiles.c.full_name.label("patient_name"),
    ).join(staff_profiles, staff_profiles.c.id == staff_patient_assignments.c.staff_id)
    q = q.join(patient_profiles, patient_profiles.c.id == staff_patient_assignments.c.patient_id)
    with engine.connect() as con:
        rows = con.execute(q.order_by(staff_patient_assignments.c.assigned_at.desc())).mappings().all()
    return {"items": [dict(r) for r in rows]}


@router.post("/assignments", status_code=201)
def create_assignment(payload: AssignmentCreate, user=Depends(require_admin)):
    with engine.begin() as con:
        staff_id = con.execute(select(staff_profiles.c.id).where(staff_profiles.c.user_id == payload.staff_user_id)).scalar_one_or_none()
        patient = con.execute(select(patient_profiles.c.id).where(patient_profiles.c.id == payload.patient_id)).first()
        if not staff_id or not patient:
            raise HTTPException(404, "Không tìm thấy nhân viên hoặc bệnh nhân.")
        existing = con.execute(select(staff_patient_assignments).where(
            staff_patient_assignments.c.staff_id == staff_id,
            staff_patient_assignments.c.patient_id == payload.patient_id)).mappings().first()
        if existing:
            con.execute(update(staff_patient_assignments).where(staff_patient_assignments.c.id == existing["id"]).values(status="active", assigned_by=user["id"], assigned_at=datetime.now(timezone.utc)))
            assignment_id = existing["id"]
        else:
            assignment_id = str(uuid.uuid4())
            con.execute(insert(staff_patient_assignments).values(
                id=assignment_id, staff_id=staff_id, patient_id=payload.patient_id,
                assigned_by=user["id"], assigned_at=datetime.now(timezone.utc), status="active"))
    record(user["id"], "patient_assigned", "assignment", assignment_id, {"staff_user_id": payload.staff_user_id, "patient_id": payload.patient_id})
    return {"id": assignment_id, "message": "Đã phân công bệnh nhân cho nhân viên."}


@router.delete("/assignments/{assignment_id}")
def deactivate_assignment(assignment_id: str, user=Depends(require_admin)):
    with engine.begin() as con:
        result = con.execute(update(staff_patient_assignments).where(
            staff_patient_assignments.c.id == assignment_id).values(status="inactive"))
        if not result.rowcount:
            raise HTTPException(404, "Không tìm thấy phân công.")
    record(user["id"], "assignment_deactivated", "assignment", assignment_id)
    return {"message": "Đã ngừng phân công."}


@router.get("/predictions")
def list_account_predictions(
    account: str = Query("", max_length=100),
    start: AdminDate = None,
    end: AdminDate = None,
    page: int = Query(1, ge=1, le=100000),
    size: int = Query(20, ge=1, le=100),
    user=Depends(require_admin),
):
    if start and end and start > end:
        raise HTTPException(422, "Từ ngày phải trước hoặc bằng đến ngày.")
    history = prediction_history.c
    accounts = app_users.c
    query = (
        select(history.id, history.created_at, history.created_by, accounts.username,
               patient_profiles.c.patient_code, history.model_name, history.predicted_label)
        .join(app_users, accounts.id == history.created_by)
        .join(patient_profiles, patient_profiles.c.id == history.patient_id)
    )
    if term := account.strip():
        query = query.where(or_(accounts.id == term, accounts.username.icontains(term, autoescape=True),
                                accounts.display_name.icontains(term, autoescape=True)))
    vietnam = timezone(timedelta(hours=7))
    if start:
        query = query.where(history.created_at >= datetime.combine(start, time.min, vietnam).astimezone(timezone.utc))
    if end:
        query = query.where(history.created_at <= datetime.combine(end, time.max, vietnam).astimezone(timezone.utc))
    with engine.connect() as con:
        total = con.execute(select(func.count()).select_from(query.subquery())).scalar_one()
        rows = con.execute(query.order_by(history.created_at.desc(), history.id.desc())
                           .limit(size).offset((page - 1) * size)).mappings()
        return {"items": [dict(row) for row in rows], "total": total, "page": page, "size": size}


@router.get("/audit-logs")
def list_audit_logs(limit: int = 100, user=Depends(require_admin)):
    limit = max(1, min(limit, 500))
    with engine.connect() as con:
        rows = con.execute(select(audit_logs).order_by(audit_logs.c.created_at.desc()).limit(limit)).mappings().all()
    return {"items": [dict(r) for r in rows]}

@router.delete("/audit-logs")
def delete_audit_logs(payload: dict, user=Depends(require_admin)):
    ids = list(dict.fromkeys(str(x) for x in (payload.get("ids") or []) if str(x).strip()))
    if not ids:
        raise HTTPException(422, "Hãy chọn ít nhất một mục lịch sử cần xóa.")
    if len(ids) > 100:
        raise HTTPException(422, "Mỗi lần chỉ được xóa tối đa 100 mục.")
    with engine.begin() as con:
        result = con.execute(audit_logs.delete().where(audit_logs.c.id.in_(ids)))
        deleted_count = result.rowcount or 0
    record(user["id"], "audit_logs_deleted", "audit_logs", "", {"deleted_count": deleted_count})
    return {"message": f"Đã xóa {deleted_count} mục lịch sử.", "deleted_count": deleted_count}

@router.post("/patients/{patient_id}/link-account")
def link_patient_account(patient_id: str, payload: dict, user=Depends(require_admin)):
    target_user_id = str(payload.get("user_id", "")).strip()
    if not target_user_id:
        raise HTTPException(422, "Thiếu user_id.")
    with engine.begin() as con:
        account = con.execute(select(app_users).where(app_users.c.id == target_user_id)).mappings().first()
        patient = con.execute(select(patient_profiles).where(patient_profiles.c.id == patient_id)).mappings().first()
        if not account or account["role"] != "patient" or not patient:
            raise HTTPException(404, "Không tìm thấy tài khoản bệnh nhân hoặc hồ sơ.")
        linked = con.execute(select(patient_profiles.c.id).where(
            patient_profiles.c.user_id == target_user_id,
            patient_profiles.c.id != patient_id)).scalar_one_or_none()
        if linked:
            has_records = con.execute(select(patient_records.c.id).where(patient_records.c.patient_id == linked).limit(1)).first()
            has_predictions = con.execute(select(prediction_history.c.id).where(prediction_history.c.patient_id == linked).limit(1)).first()
            if has_records or has_predictions:
                raise HTTPException(409, "Tài khoản đã có hồ sơ phát sinh dữ liệu; không thể tự động gộp hồ sơ.")
            con.execute(patient_profiles.delete().where(patient_profiles.c.id == linked))
        con.execute(update(patient_profiles).where(patient_profiles.c.id == patient_id).values(
            user_id=target_user_id, updated_at=datetime.now(timezone.utc)))
    record(user["id"], "patient_account_linked", "patient", patient_id, {"user_id": target_user_id})
    return {"message": "Đã liên kết tài khoản bệnh nhân với hồ sơ."}


class DeleteAllHistory(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm: StrictBool


@router.delete("/predictions/all")
def delete_all_history(data: DeleteAllHistory, user=Depends(require_admin)):
    if not data.confirm:
        raise HTTPException(400, "Cần xác nhận xóa toàn bộ lịch sử.")
    with engine.begin() as con:
        account_ids = select(app_users.c.id)
        ids = con.execute(prediction_history.delete()
                          .where(prediction_history.c.created_by.in_(account_ids))
                          .returning(prediction_history.c.id)).scalars().all()
        for offset in range(0, len(ids), 500):
            _delete_model_history_rows(con, ids[offset:offset + 500])
    record(user["id"], "prediction_bulk_deleted", "prediction_history", "",
           {"scope": "all_accounts", "deleted": len(ids)})
    return {"deleted": len(ids)}
