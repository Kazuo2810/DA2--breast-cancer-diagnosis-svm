"""Work assignment views and lifecycle for Healthcare staff and admins."""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, select, update

from ..audit import record
from ..database import engine, patient_profiles, staff_patient_assignments, staff_profiles
from ..security import require_admin, require_roles

router = APIRouter(prefix="/api/assignments", tags=["Phân công"])

assignment_access = require_roles("admin", "staff")


def list_visible_assignments(user):
    assignments = staff_patient_assignments
    query = (
        select(assignments, staff_profiles.c.full_name.label("staff_name"),
               patient_profiles.c.patient_code, patient_profiles.c.full_name.label("patient_name"))
        .join(staff_profiles, staff_profiles.c.id == assignments.c.staff_id)
        .join(patient_profiles, patient_profiles.c.id == assignments.c.patient_id)
        .order_by(assignments.c.assigned_at.desc(), assignments.c.id)
    )
    if user["role"] == "staff":
        query = query.where(staff_profiles.c.user_id == user["id"])
    with engine.connect() as con:
        return {"items": [
            {**row, "status": "completed" if row["completed_at"] else row["status"]}
            for row in con.execute(query).mappings()
        ]}


@router.get("")
def list_assignments(user=Depends(assignment_access)):
    return list_visible_assignments(user)


@router.patch("/{assignment_id}/complete")
def complete_assignment(assignment_id: str, user=Depends(assignment_access)):
    assignments = staff_patient_assignments
    scope = assignments.c.id == assignment_id
    if user["role"] == "staff":
        scope = scope & assignments.c.staff_id.in_(
            select(staff_profiles.c.id).where(staff_profiles.c.user_id == user["id"])
        )
    with engine.begin() as con:
        result = con.execute(update(assignments).where(scope, assignments.c.status == "active")
                             .values(status="inactive", completed_at=datetime.now(timezone.utc)))
        if not result.rowcount:
            existing = con.execute(select(assignments.c.completed_at).where(scope)).first()
            if existing is None:
                raise HTTPException(404, "Không tìm thấy phân công.")
            if not existing.completed_at:
                raise HTTPException(409, "Phân công đã ngừng. Hãy phân công lại trước khi hoàn thành.")
            return {"message": "Phân công đã hoàn thành."}
    record(user["id"], "assignment_completed", "assignment", assignment_id)
    return {"message": "Đã đánh dấu hoàn thành."}


@router.delete("/{assignment_id}")
def delete_assignment(assignment_id: str, user=Depends(require_admin)):
    with engine.begin() as con:
        result = con.execute(delete(staff_patient_assignments)
                             .where(staff_patient_assignments.c.id == assignment_id))
        if not result.rowcount:
            raise HTTPException(404, "Không tìm thấy phân công.")
    record(user["id"], "assignment_deleted", "assignment", assignment_id)
    return {"message": "Đã xóa phân công."}
