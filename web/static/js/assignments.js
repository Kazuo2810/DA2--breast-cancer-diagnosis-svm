"use strict";

function renderAssignments(tbody, items, {role, api, reload, notify, canDeactivate = false}) {
  const labels = {active: "Đang thực hiện", completed: "Đã hoàn thành", inactive: "Đã ngừng"};
  tbody.replaceChildren();

  if (!items.length) {
    const cell = tbody.insertRow().insertCell();
    cell.colSpan = 5;
    cell.textContent = "Chưa có phân công.";
    return;
  }

  for (const assignment of items) {
    const row = tbody.insertRow();
    for (const value of [assignment.staff_name, assignment.patient_code,
                         assignment.patient_name, labels[assignment.status]]) {
      row.insertCell().textContent = value ?? "—";
    }
    const actions = row.insertCell();
    const resource = "/api/assignments/" + encodeURIComponent(assignment.id);

    function addAction(label, className, confirmation, path, method) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = className;
      button.textContent = label;
      button.onclick = async () => {
        if (!window.confirm(confirmation)) return;
        const buttons = Array.from(actions.querySelectorAll("button"));
        buttons.forEach(item => { item.disabled = true; });
        try {
          const result = await api(path, method);
          notify(result.message);
          await reload();
        } catch (error) {
          notify(error.message);
        } finally {
          buttons.forEach(item => { item.disabled = false; });
        }
      };
      if (actions.childNodes.length) actions.append(" ");
      actions.append(button);
    }

    if (assignment.status === "active") {
      addAction("Đánh dấu hoàn thành", "secondary",
        "Đánh dấu phân công này đã hoàn thành? Nhân viên sẽ hết quyền truy cập hồ sơ qua phân công này.",
        resource + "/complete", "PATCH");
      if (canDeactivate) {
        addAction("Ngừng", "secondary", "Ngừng phân công này?",
          "/api/admin/assignments/" + encodeURIComponent(assignment.id), "DELETE");
      }
    }
    if (role === "admin") {
      addAction("Xóa", "danger", "Bạn có muốn xóa phân công này? Không thể hoàn tác.",
        resource, "DELETE");
    }
  }
}
