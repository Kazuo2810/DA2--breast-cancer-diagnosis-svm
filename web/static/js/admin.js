"use strict";
const $ = (id) => document.getElementById(id);
let currentUser;
let csrf = "";

function notify(message) {
  $("notice").textContent = message;
}

async function api(url, method = "GET", body) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") headers["X-CSRF-Token"] = csrf;
  const response = await fetch(url, {
    method,
    headers,
    credentials: "same-origin",
    cache: "no-store",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 401) window.location.assign("/login");
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      typeof data.detail === "string"
        ? data.detail
        : "Máy chủ chưa xử lý được yêu cầu.",
    );
  }
  return data;
}

let auditLogs = [],
  auditUsers = {},
  auditPage = 1;
const AUDIT_PAGE_SIZE = 10;
function auditActionName(v) {
  const names = {
    login: "Đăng nhập",
    logout: "Đăng xuất",
    user_role_changed: "Thay đổi vai trò",
    staff_profile_updated: "Cập nhật nhân viên",
    patient_assigned: "Phân công bệnh nhân",
    assignment_deactivated: "Ngừng phân công",
    patient_account_linked: "Liên kết tài khoản bệnh nhân",
    prediction_deleted: "Xóa lịch sử dự đoán",
    prediction_bulk_deleted: "Xóa nhiều lịch sử dự đoán",
    bootstrap_admin: "Khởi tạo Admin Healthcare",
    audit_logs_deleted: "Xóa nhiều mục lịch sử hoạt động",
  };
  return names[v] || String(v || "Hoạt động").replaceAll("_", " ");
}
function renderAuditHistory() {
  const q = ($("audit-search")?.value || "").trim().toLowerCase(),
    action = $("audit-action-filter")?.value || "",
    start = $("audit-start")?.value || "",
    end = $("audit-end")?.value || "";
  const filtered = auditLogs.filter((x) => {
    const actor = auditUsers[x.actor_id] || x.actor_id || "Hệ thống",
      hay = [
        actor,
        x.action,
        x.resource_type,
        x.resource_id,
        JSON.stringify(x.metadata || {}),
      ]
        .join(" ")
        .toLowerCase(),
      day = String(x.created_at || "").slice(0, 10);
    return (
      (!q || hay.includes(q)) &&
      (!action || x.action === action) &&
      (!start || day >= start) &&
      (!end || day <= end)
    );
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / AUDIT_PAGE_SIZE));
  auditPage = Math.min(auditPage, totalPages);
  const pageRows = filtered.slice(
      (auditPage - 1) * AUDIT_PAGE_SIZE,
      auditPage * AUDIT_PAGE_SIZE,
    ),
    body = $("audit-rows");
  body.replaceChildren();
  pageRows.forEach((x) => {
    const tr = document.createElement("tr"),
      checkCell = document.createElement("td"),
      check = document.createElement("input");
    check.type = "checkbox";
    check.className = "audit-row-check";
    check.value = x.id;
    check.style.width = "auto";
    checkCell.append(check);
    tr.append(checkCell);
    const actor = auditUsers[x.actor_id] || x.actor_id || "Hệ thống";
    const vals = [
      String(x.created_at || "")
        .replace("T", " ")
        .slice(0, 19),
      actor,
      auditActionName(x.action),
      [x.resource_type, x.resource_id].filter(Boolean).join(" · ") || "—",
    ];
    vals.forEach((v) => {
      const td = document.createElement("td");
      td.textContent = v;
      tr.append(td);
    });
    const td = document.createElement("td"),
      b = document.createElement("button");
    b.className = "secondary";
    b.textContent = "Xem";
    b.onclick = () => {
      const detail = $("audit-detail");
      detail.textContent = JSON.stringify(
        {
          nguoi_thuc_hien: actor,
          hanh_dong: auditActionName(x.action),
          doi_tuong: x.resource_type,
          ma_doi_tuong: x.resource_id,
          thoi_gian: x.created_at,
          chi_tiet: x.metadata || {},
        },
        null,
        2,
      );
      detail.classList.remove("hidden");
    };
    td.append(b);
    tr.append(td);
    body.append(tr);
  });
  $("audit-empty").classList.toggle("hidden", filtered.length > 0);
  $("audit-page-info").textContent =
    "Trang " +
    auditPage +
    " / " +
    totalPages +
    " · " +
    filtered.length +
    " hoạt động";
  $("audit-prev").disabled = auditPage <= 1;
  $("audit-next").disabled = auditPage >= totalPages;
  $("audit-select-all").checked = false;
  updateAuditDeleteButton();
  const sel = $("audit-action-filter");
  if (sel && !sel.dataset.ready) {
    [...new Set(auditLogs.map((x) => x.action).filter(Boolean))]
      .sort()
      .forEach((v) => sel.add(new Option(auditActionName(v), v)));
    sel.dataset.ready = "1";
  }
}
function updateAuditDeleteButton() {
  const n = document.querySelectorAll(".audit-row-check:checked").length;
  $("delete-selected-audit").disabled = n === 0;
  $("delete-selected-audit").textContent = n
    ? "Xóa " + n + " mục đã chọn"
    : "Xóa mục đã chọn";
}
$("audit-select-all").onchange = () => {
  document
    .querySelectorAll(".audit-row-check")
    .forEach((c) => (c.checked = $("audit-select-all").checked));
  updateAuditDeleteButton();
};
$("audit-rows").addEventListener("change", (e) => {
  if (e.target.classList.contains("audit-row-check")) {
    const checks = [...document.querySelectorAll(".audit-row-check")];
    $("audit-select-all").checked =
      checks.length > 0 && checks.every((c) => c.checked);
    updateAuditDeleteButton();
  }
});
$("delete-selected-audit").onclick = async () => {
  const ids = [...document.querySelectorAll(".audit-row-check:checked")].map(
    (c) => c.value,
  );
  if (!ids.length) return;
  if (
    !confirm(
      "Bạn có chắc muốn xóa " +
        ids.length +
        " mục lịch sử đã chọn? Thao tác này không thể hoàn tác.",
    )
  )
    return;
  const b = $("delete-selected-audit");
  b.disabled = true;
  try {
    const result = await api("/api/admin/audit-logs", "DELETE", { ids });
    notify(result.message || "Đã xóa lịch sử.");
    $("audit-detail").classList.add("hidden");
    const logs = await api("/api/admin/audit-logs?limit=500");
    auditLogs = logs.items || [];
    auditPage = 1;
    renderAuditHistory();
  } catch (e) {
    notify(e.message);
    updateAuditDeleteButton();
  }
};
["audit-search", "audit-action-filter", "audit-start", "audit-end"].forEach(
  (id) => {
    const el = $(id);
    if (el)
      el.addEventListener(id === "audit-search" ? "input" : "change", () => {
        auditPage = 1;
        renderAuditHistory();
      });
  },
);
$("apply-audit-filter").onclick = () => {
  auditPage = 1;
  renderAuditHistory();
};
$("reset-audit-filter").onclick = () => {
  ["audit-search", "audit-start", "audit-end"].forEach(
    (id) => ($(id).value = ""),
  );
  $("audit-action-filter").value = "";
  auditPage = 1;
  renderAuditHistory();
  $("audit-detail").classList.add("hidden");
};
$("audit-prev").onclick = () => {
  auditPage = Math.max(1, auditPage - 1);
  renderAuditHistory();
};
$("audit-next").onclick = () => {
  auditPage++;
  renderAuditHistory();
};
$("export-audit-history").onclick = () => {
  const q = ($("audit-search").value || "").trim().toLowerCase(),
    action = $("audit-action-filter").value,
    start = $("audit-start").value,
    end = $("audit-end").value;
  const rows = auditLogs.filter((x) => {
    const actor = auditUsers[x.actor_id] || x.actor_id || "Hệ thống",
      hay = [
        actor,
        x.action,
        x.resource_type,
        x.resource_id,
        JSON.stringify(x.metadata || {}),
      ]
        .join(" ")
        .toLowerCase(),
      day = String(x.created_at || "").slice(0, 10);
    return (
      (!q || hay.includes(q)) &&
      (!action || x.action === action) &&
      (!start || day >= start) &&
      (!end || day <= end)
    );
  });
  const cols = [
    "created_at",
    "actor",
    "action",
    "resource_type",
    "resource_id",
    "metadata",
  ];
  const quote = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  const lines = [
    cols.join(","),
    ...rows.map((x) =>
      [
        x.created_at,
        auditUsers[x.actor_id] || x.actor_id,
        auditActionName(x.action),
        x.resource_type,
        x.resource_id,
        JSON.stringify(x.metadata || {}),
      ]
        .map(quote)
        .join(","),
    ),
  ];
  const blob = new Blob(["\\ufeff" + lines.join("\\n")], {
      type: "text/csv;charset=utf-8",
    }),
    a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "lich_su_hoat_dong.csv";
  a.click();
  URL.revokeObjectURL(a.href);
};
async function loadAdmin() {
  if (currentUser.idp_is_admin && currentUser.role !== "admin") {
    $("bootstrap-box").classList.remove("hidden");
    return;
  } else $("bootstrap-box").classList.add("hidden");
  const [u, a, p, s] = await Promise.all([
    api("/api/admin/users"),
    api("/api/admin/assignments"),
    api("/api/patients"),
    api("/api/admin/staff"),
  ]);
  const users = $("user-rows");
  users.replaceChildren();
  (u.items || []).forEach((x) => {
    const tr = document.createElement("tr");
    [x.username, x.display_name, x.role, x.status].forEach((v) => {
      const td = document.createElement("td");
      td.textContent = v;
      tr.append(td);
    });
    const td = document.createElement("td");
    const sel = document.createElement("select");
    ["patient", "staff", "admin"].forEach((r) => sel.add(new Option(r, r)));
    sel.value = x.role;
    const b = document.createElement("button");
    b.textContent = "Lưu";
    b.className = "secondary";
    b.onclick = async () => {
      try {
        await api("/api/admin/users/" + x.id + "/role", "PATCH", {
          role: sel.value,
        });
        notify("Đã cập nhật vai trò.");
        await loadAdmin();
      } catch (e) {
        notify(e.message);
      }
    };
    td.append(sel, b);
    tr.append(td);
    users.append(tr);
  });
  const staffSel = $("assign-staff");
  staffSel.replaceChildren();
  (s.items || []).forEach((x) =>
    staffSel.add(new Option(x.full_name + " · " + x.username, x.user_id)),
  );
  const patSel = $("assign-patient");
  patSel.replaceChildren();
  (p.items || []).forEach((x) =>
    patSel.add(new Option(x.patient_code + " · " + x.full_name, x.id)),
  );
  const ar = $("assignment-rows");
  ar.replaceChildren();
  (a.items || []).forEach((x) => {
    const tr = document.createElement("tr");
    [x.staff_name, x.patient_code, x.patient_name, x.status].forEach((v) => {
      const td = document.createElement("td");
      td.textContent = v;
      tr.append(td);
    });
    const td = document.createElement("td");
    if (x.status === "active") {
      const b = document.createElement("button");
      b.className = "danger";
      b.textContent = "Ngừng";
      b.onclick = async () => {
        try {
          await api("/api/admin/assignments/" + x.id, "DELETE");
          await loadAdmin();
        } catch (e) {
          notify(e.message);
        }
      };
      td.append(b);
    }
    tr.append(td);
    ar.append(tr);
  });
  const logs = await api("/api/admin/audit-logs?limit=500");
  auditLogs = logs.items || [];
  auditUsers = Object.fromEntries(
    (u.items || []).map((x) => [x.id, x.username]),
  );
  renderAuditHistory();
}
$("create-assignment").onclick = async () => {
  try {
    await api("/api/admin/assignments", "POST", {
      staff_user_id: $("assign-staff").value,
      patient_id: $("assign-patient").value,
    });
    notify("Đã phân công.");
    await loadAdmin();
  } catch (e) {
    notify(e.message);
  }
};
$("bootstrap-admin").onclick = async () => {
  try {
    await api("/api/admin/bootstrap", "POST", {});
    notify("Đã khởi tạo Admin Healthcare. Đăng xuất rồi đăng nhập lại.");
  } catch (e) {
    notify(e.message);
  }
};
$("bootstrap-admin").disabled = false;

async function initAdmin() {
  try {
    const session = await api("/api/me");
    currentUser = session.user;
    csrf = session.csrf;
    $("admin-workspace").hidden = currentUser.role !== "admin";
    await loadAdmin();
  } catch (error) {
    notify(error.message);
  }
}
initAdmin();
