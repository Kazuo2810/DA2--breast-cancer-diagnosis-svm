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

const predictions = {page: 1, request: 0, items: [], params: new URLSearchParams()};
let deletingPredictions = false;
let exportingPredictions = false;
let predictionsReady = false;
const predictionChecks = () => [...$("prediction-rows").querySelectorAll("input[type=checkbox]")];
const vietnamTime = new Intl.DateTimeFormat("vi-VN", {dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh"});

function predictionCells(item) {
  const time = item.created_at;
  const date = time ? new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(time) ? time : time + "Z") : null;
  const labels = {benign: "Lành tính", malignant: "Ác tính"};
  return [date && Number.isFinite(+date) ? vietnamTime.format(date) : "—",
          item.username, item.patient_code, item.model_name,
          labels[item.predicted_label] || item.predicted_label];
}

function syncPredictionSelection() {
  const checks = predictionChecks();
  const count = checks.filter(check => check.checked).length;
  const all = $("prediction-select-all");
  all.checked = checks.length > 0 && count === checks.length;
  all.indeterminate = count > 0 && count < checks.length;
  all.disabled = deletingPredictions || exportingPredictions || !checks.length;
  $("delete-predictions").disabled = deletingPredictions || exportingPredictions || !count;
  $("export-predictions").disabled = exportingPredictions || deletingPredictions || !predictions.items.length;
  $("delete-all-predictions").disabled = exportingPredictions || deletingPredictions || !predictionsReady;
  for (const check of checks) check.disabled = deletingPredictions;
}

async function loadPredictions(page = 1) {
  const revision = ++predictions.request;
  const params = new URLSearchParams(predictions.params);
  params.set("page", page);
  predictions.items = [];
  predictionsReady = false;
  const body = $("prediction-rows");
  body.replaceChildren();
  $("prediction-status").textContent = "Đang tải dự đoán…";
  $("prediction-page").textContent = "";
  $("prediction-prev").disabled = true;
  $("prediction-next").disabled = true;
  syncPredictionSelection();
  try {
    const data = await api("/api/admin/predictions?" + params);
    if (revision !== predictions.request) return;
    const pages = Math.max(1, Math.ceil(data.total / data.size));
    if (page > pages) return loadPredictions(pages);
    predictions.page = page;
    predictions.items = data.items;
    predictionsReady = true;
    for (const item of data.items) {
      const row = body.insertRow();
      const check = document.createElement("input");
      check.type = "checkbox";
      check.value = item.id;
      check.setAttribute("aria-label", "Chọn dự đoán " + item.id);
      row.insertCell().append(check);
      for (const value of predictionCells(item)) row.insertCell().textContent = value ?? "—";
    }
    $("prediction-status").textContent = data.total ? data.total + " lượt dự đoán" : "Chưa có dự đoán phù hợp.";
    $("prediction-page").textContent = "Trang " + page + " / " + pages;
    $("prediction-prev").disabled = page <= 1;
    $("prediction-next").disabled = page >= pages;
    syncPredictionSelection();
  } catch (error) {
    if (revision === predictions.request) $("prediction-status").textContent = error.message;
  }
}

$("prediction-filters").onsubmit = event => {
  event.preventDefault();
  predictions.params = new URLSearchParams(
    [...new FormData(event.currentTarget)].filter(([, value]) => value.trim() !== "")
  );
  loadPredictions();
};
$("prediction-prev").onclick = () => loadPredictions(predictions.page - 1);
$("prediction-next").onclick = () => loadPredictions(predictions.page + 1);
$("prediction-rows").onchange = syncPredictionSelection;
$("prediction-select-all").onchange = event => {
  for (const check of predictionChecks()) check.checked = event.currentTarget.checked;
  syncPredictionSelection();
};

$("delete-predictions").onclick = async () => {
  const ids = predictionChecks().filter(check => check.checked).map(check => check.value);
  if (deletingPredictions || !ids.length || !confirm("Xóa " + ids.length + " lượt dự đoán đã chọn? Thao tác này không thể hoàn tác.")) return;
  deletingPredictions = true;
  syncPredictionSelection();
  try {
    const result = await api("/api/history/bulk-delete", "POST", {ids});
    notify("Đã xóa " + result.deleted + " lượt dự đoán.");
    await loadPredictions(predictions.page);
  } catch (error) {
    notify(error.message);
  } finally {
    deletingPredictions = false;
    syncPredictionSelection();
  }
};


function downloadHistoryCsv(filename, rows) {
 const csvCell = value => {
  const text = String(value ?? "");
  const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
 };
 const blob = new Blob(["\uFEFF", rows.map(row => row.map(csvCell).join(",")).join("\r\n")],
                       {type: "text/csv;charset=utf-8"});
 const link = document.createElement("a");
 link.href = URL.createObjectURL(blob);
 link.download = filename;
 link.click();
 setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

$("export-predictions").onclick = async () => {
 if (exportingPredictions || deletingPredictions || !predictions.items.length ||
     !confirm("Tải CSV chứa tất cả lượt dự đoán khớp bộ lọc hiện tại?")) return;
 const params = new URLSearchParams(predictions.params);
 params.set("size", "100");
 const rows = [["Thời gian (VN)", "Tài khoản", "Mã hồ sơ", "Mô hình", "Kết quả"]];
 exportingPredictions = true;
 syncPredictionSelection();
 try {
  for (let page = 1, pages = 1; page <= pages; page++) {
   params.set("page", page);
   const result = await api("/api/admin/predictions?" + params);
   if (page === 1) pages = Math.ceil(result.total / result.size);
   rows.push(...result.items.map(predictionCells));
  }
  if (rows.length > 1) downloadHistoryCsv("da2-lich-su-du-doan.csv", rows);
  else notify("Không còn lượt dự đoán khớp bộ lọc.");
 } catch (error) {
  notify(error.message);
 } finally {
  exportingPredictions = false;
  syncPredictionSelection();
 }
};

$("delete-all-predictions").onclick = async () => {
 if (deletingPredictions || exportingPredictions || !predictionsReady ||
     !confirm("Xóa toàn bộ lịch sử dự đoán của mọi tài khoản DA2, kể cả ngoài bộ lọc hiện tại? Thao tác này không thể hoàn tác.")) return;
 deletingPredictions = true;
 syncPredictionSelection();
 try {
  const result = await api("/api/admin/predictions/all", "DELETE", {confirm: true});
  notify("Đã xóa " + result.deleted + " lượt dự đoán.");
  await loadPredictions();
 } catch (error) {
  notify(error.message);
 } finally {
  deletingPredictions = false;
  syncPredictionSelection();
 }
};

let directoryRevision = 0;
let directoryPage = 1;
let healthcareRoles = new Map();

async function loadDirectory(page = 1) {
  if (currentUser.idp_is_admin !== true) {
    $("directory-status").textContent = "Cần quyền quản trị Shared Auth để xem danh bạ tập trung.";
    return;
  }
  const revision = ++directoryRevision;
  $("directory-form").hidden = false;
  $("directory-prev").disabled = true;
  $("directory-next").disabled = true;
  $("directory-status").textContent = "Đang tải danh bạ…";
  const params = new URLSearchParams({page, search: $("directory-form").elements.search.value});
  try {
    const data = await api("/api/admin/directory?" + params);
    if (revision !== directoryRevision) return;
    const body = $("directory-rows");
    body.replaceChildren();
    for (const account of data.items) {
      const row = body.insertRow();
      row.insertCell().textContent = account.username ?? "—";
      row.insertCell().textContent = account.name ?? "—";
      const role = healthcareRoles.get(account.id);
      row.insertCell().textContent = ({admin: "Quản trị", staff: "Nhân viên", patient: "Bệnh nhân"})[role]
        || "Chưa đăng nhập DA2";
    }
    $("directory-table").hidden = false;
    $("directory-pagination").hidden = false;
    directoryPage = data.page;
    const pages = Math.max(1, Math.ceil(data.total / data.size));
    $("directory-page").textContent = "Trang " + directoryPage + " / " + pages;
    $("directory-prev").disabled = directoryPage <= 1;
    $("directory-next").disabled = directoryPage >= pages;
    $("directory-status").textContent = data.total + " tài khoản Shared Auth";
  } catch (error) {
    if (revision === directoryRevision) $("directory-status").textContent = error.message;
  }
}

$("directory-form").onsubmit = event => {
  event.preventDefault();
  loadDirectory();
};
$("directory-prev").onclick = () => loadDirectory(directoryPage - 1);
$("directory-next").onclick = () => loadDirectory(directoryPage + 1);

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
  const accounts = u.items || [];
  healthcareRoles = new Map(accounts.map(account => [account.id, account.role]));
  void loadDirectory(directoryPage);
  const admins = accounts.filter(account => account.role === "admin").length;
  window.dispatchEvent(new CustomEvent("admin:accounts", {
    detail: {total: accounts.length, admins, members: accounts.length - admins},
  }));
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
    if (currentUser.role === "admin") void loadPredictions();
    await loadAdmin();
  } catch (error) {
    notify(error.message);
  }
}
initAdmin();
