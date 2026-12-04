'use strict';
const $=id=>document.getElementById(id);let csrf='',registerMode=false,currentUser=null,patients=[],selectedPatient=null,metadata=null,sample=null,lastPrediction=null;
function notify(message){$('notice').textContent=message;$('notice').classList.remove('hidden');setTimeout(()=>$('notice').classList.add('hidden'),5500)}
function csrfCookie(){const m=document.cookie.match(/(?:^|; )healthcare_csrf=([^;]+)/);return m?decodeURIComponent(m[1]):csrf}
async function api(url,method='GET',body){const headers={'Content-Type':'application/json'};if(!['GET','HEAD','OPTIONS'].includes(method))headers['X-CSRF-Token']=csrfCookie();const r=await fetch(url,{method,credentials:'same-origin',headers,...(body!==undefined?{body:JSON.stringify(body)}:{})});let data;try{data=await r.json()}catch{throw Error('Máy chủ trả về dữ liệu không hợp lệ.')}if(!r.ok)throw Error(typeof data.detail==='string'?data.detail:JSON.stringify(data.detail||data));return data}
function showAuth(){$('sidebar-toggle').classList.add('hidden');currentUser=null;csrf='';renderServerStatus();$('auth-screen').classList.remove('hidden');$('app-screen').classList.add('hidden');$('header-user-actions').classList.add('hidden')}
function showApp(user){$('sidebar-toggle').classList.remove('hidden');currentUser=user;renderServerStatus();$('auth-screen').classList.add('hidden');$('app-screen').classList.remove('hidden');$('header-user-actions').classList.remove('hidden');$('account-badge').textContent=user.username+' · '+user.role;$('role-badge').textContent='Vai trò: '+user.role;$('nav-staff').classList.toggle('hidden',user.role!=='admin');$('nav-batch').classList.toggle('hidden',!['admin','staff'].includes(user.role));$('nav-admin').classList.toggle('hidden',!(user.role==='admin'||user.idp_is_admin));$('add-patient').classList.toggle('hidden',!['admin','staff'].includes(user.role));$('my-username').textContent=user.username;$('my-name').textContent=user.name;$('my-role').textContent=user.role;$('my-id').textContent=user.id;}
async function loadDashboard(){const d=await api('/api/dashboard/summary');$('stat-patients').textContent=d.patients;$('stat-staff').textContent=d.staff;$('stat-predictions').textContent=d.predictions;$('stat-users').textContent=d.users}
function navigate(page){document.querySelectorAll('[data-page]').forEach(button=>{const active=button.dataset.page===page;button.classList.toggle('active',active);if(active)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current')});['dashboard','patients','predict','history','analytics','batch','staff','admin','profile'].forEach(p=>$('page-'+p).classList.toggle('hidden',p!==page));if(page==='analytics')loadAnalytics().then(drawDecisionSlice).catch(e=>notify(e.message));if(page==='dashboard')loadDashboard().catch(e=>notify(e.message));if(page==='patients')loadPatients().catch(e=>notify(e.message));if(page==='history')loadHistory().catch(e=>notify(e.message));if(page==='staff')loadStaff().catch(e=>notify(e.message));if(page==='admin')loadAdmin().catch(e=>notify(e.message));if(page==='predict')loadPredictionPage().catch(e=>notify(e.message));}
const sidebarToggle = $("sidebar-toggle");
const sidebar = $("app-sidebar");
const smallScreen = matchMedia("(max-width: 800px)");
let sidebarExpanded = !smallScreen.matches;

function setSidebarExpanded(expanded) {
 sidebarExpanded = expanded;
 $("app-screen").classList.toggle("sidebar-collapsed", !expanded);
 sidebarToggle.setAttribute("aria-expanded", String(expanded));
 sidebarToggle.setAttribute("aria-label", expanded ? "Thu gọn thanh điều hướng" : "Mở thanh điều hướng");
}

sidebarToggle.onclick = () => setSidebarExpanded(!sidebarExpanded);
$("home-brand").onclick = () => {
 if (currentUser) {
  navigate("dashboard");
  if (smallScreen.matches) setSidebarExpanded(false);
  window.scrollTo({top: 0, behavior: "instant"});
 } else {
  $("username").focus();
 }
};
smallScreen.addEventListener("change", event => setSidebarExpanded(!event.matches));
document.addEventListener("keydown", event => {
 if (event.key === "Escape" && smallScreen.matches && sidebarExpanded &&
     (event.target === sidebarToggle || sidebar.contains(event.target))) {
  setSidebarExpanded(false);
  sidebarToggle.focus();
 }
});
setSidebarExpanded(sidebarExpanded);

document.querySelectorAll("[data-page]").forEach(button => {
 button.onclick = () => {
  navigate(button.dataset.page);
  window.scrollTo({top: 0, behavior: "instant"});
  if (smallScreen.matches) {
   setSidebarExpanded(false);
   const heading = $("page-" + button.dataset.page).querySelector("h1");
   if (heading) {
    heading.tabIndex = -1;
    heading.focus();
   }
  }
 };
});
$('auth-toggle').onclick=()=>{registerMode=!registerMode;$('register-fields').classList.toggle('hidden',!registerMode);$('central-login-note').classList.toggle('hidden',registerMode);$('name-field').classList.toggle('hidden',!registerMode);$('display-name').required=registerMode;$('username').required=registerMode;$('password').required=registerMode;$('auth-submit').textContent=registerMode?'Tạo tài khoản bệnh nhân':'Đăng nhập bằng Shared Auth';$('auth-toggle').textContent=registerMode?'Quay lại đăng nhập':'Tạo tài khoản bệnh nhân';$('password').autocomplete=registerMode?'new-password':'current-password'};
$('auth-form').onsubmit=async e=>{e.preventDefault();if(!registerMode){window.location.assign('/oauth/login');return}$('auth-submit').disabled=true;try{const body={username:$('username').value.trim(),password:$('password').value,name:$('display-name').value.trim()};await api('/api/register','POST',body);$('password').value='';notify('Tạo tài khoản thành công. Tiếp tục đăng nhập qua Shared Auth.');window.location.assign('/oauth/login')}catch(err){notify(err.message)}finally{$('auth-submit').disabled=false}};
$('logout').onclick=async()=>{let message='Đã đăng xuất.';try{const result=await api('/api/logout','POST');message=result.message||message}catch(e){message='Không thể xác nhận đăng xuất tập trung: '+e.message}showAuth();notify(message)};
async function loadPatients(){const d=await api('/api/patients');patients=d.items||[];renderPatients();const sel=$('prediction-patient');sel.replaceChildren(new Option('-- Chọn bệnh nhân --',''));patients.forEach(p=>sel.add(new Option(p.patient_code+' · '+p.full_name,p.id)));const as=$('assign-patient');if(as){as.replaceChildren();patients.forEach(p=>as.add(new Option(p.patient_code+' · '+p.full_name,p.id)))}}
function renderPatients(){const body=$('patient-rows');body.replaceChildren();const q=$('patient-search').value.toLowerCase();const rows=patients.filter(p=>(p.full_name+' '+p.patient_code).toLowerCase().includes(q));$('patient-empty').classList.toggle('hidden',rows.length>0);rows.forEach(p=>{const tr=document.createElement('tr');[p.patient_code,p.full_name,p.birth_date||'',p.phone||''].forEach(v=>{const td=document.createElement('td');td.textContent=v;tr.append(td)});const td=document.createElement('td');const b=document.createElement('button');b.className='secondary';b.textContent='Mở hồ sơ';b.onclick=()=>openPatient(p.id);td.append(b);tr.append(td);body.append(tr)})}
$('patient-search').oninput=renderPatients;$('reload-patients').onclick=()=>loadPatients().catch(e=>notify(e.message));$('add-patient').onclick=()=>{if(!['admin','staff'].includes(currentUser?.role))return;selectedPatient=null;$('patient-detail').classList.remove('hidden');$('patient-title').textContent='Tạo hồ sơ bệnh nhân';$('patient-code').textContent='Mã sẽ được tự tạo';$('patient-form').reset();['p-full-name','p-birth-date','p-gender','p-notes'].forEach(id=>$(id).disabled=false);$('p-notes-wrap').classList.remove('hidden');$('go-predict').classList.add('hidden');$('save-patient').classList.remove('hidden');$('save-patient').textContent='Tạo hồ sơ'};$('close-patient').onclick=()=>$('patient-detail').classList.add('hidden');
async function openPatient(id){const p=await api('/api/patients/'+id);selectedPatient=p;$('patient-detail').classList.remove('hidden');$('patient-title').textContent=p.full_name;$('patient-code').textContent=p.patient_code;[['p-full-name','full_name'],['p-birth-date','birth_date'],['p-gender','gender'],['p-phone','phone'],['p-email','email'],['p-address','address'],['p-notes','notes']].forEach(([el,key])=>$(el).value=p[key]||'');const isPatient=currentUser.role==='patient';['p-full-name','p-birth-date','p-gender','p-notes'].forEach(id=>$(id).disabled=isPatient);$('p-notes-wrap').classList.toggle('hidden',isPatient);$('save-patient').classList.toggle('hidden',false);$('go-predict').classList.toggle('hidden',isPatient);}
$('patient-form').onsubmit=async e=>{e.preventDefault();let body={full_name:$('p-full-name').value,birth_date:$('p-birth-date').value||null,gender:$('p-gender').value,phone:$('p-phone').value,email:$('p-email').value,address:$('p-address').value,notes:$('p-notes').value};if(currentUser.role==='patient')body={phone:$('p-phone').value,email:$('p-email').value,address:$('p-address').value};try{if(selectedPatient){await api('/api/patients/'+selectedPatient.id,'PUT',body);notify('Đã cập nhật hồ sơ.')}else{const p=await api('/api/patients','POST',body);selectedPatient=p;notify('Đã tạo hồ sơ '+p.patient_code)}await loadPatients();if(selectedPatient)await openPatient(selectedPatient.id)}catch(err){notify(err.message)}};
$('go-predict').onclick=()=>{if(selectedPatient){navigate('predict');$('prediction-patient').value=selectedPatient.id}};$('view-patient-history').onclick=()=>navigate('history');
function fillModelSelectors(){const selects=[$('analytics-model'),$('batch-model')].filter(Boolean);selects.forEach(sel=>{const current=sel.value||metadata.default_model;sel.replaceChildren();metadata.models.forEach(m=>sel.add(new Option(m.model_name+' · '+m.kernel,m.model_key)));sel.value=metadata.models.some(x=>x.model_key===current)?current:metadata.default_model});const root=$('prediction-model-options');if(root){root.replaceChildren();metadata.models.forEach(m=>{const label=document.createElement('label');label.className='model-choice';const cb=document.createElement('input');cb.type='checkbox';cb.name='prediction-model';cb.value=m.model_key;cb.checked=m.model_key===metadata.default_model;const span=document.createElement('span');span.textContent=m.model_name+' · '+m.kernel;label.append(cb,span);root.append(label)})}$('model-version').textContent='4 mô hình · mặc định '+(metadata.models.find(m=>m.model_key===metadata.default_model)?.model_name||metadata.default_model)}
function selectedPredictionModels(){return [...document.querySelectorAll('input[name="prediction-model"]:checked')].map(x=>x.value)}
async function loadPredictionPage(){if(!metadata){metadata=await api('/api/models');fillModelSelectors()}if(!sample)sample=await api('/api/sample');if(!$('feature-fields').children.length)buildFeatureFields();if(currentUser.role==='patient'){$('predict-form').classList.add('hidden');notify('Tài khoản bệnh nhân chỉ xem hồ sơ và lịch sử.')}else{$('predict-form').classList.remove('hidden');if(!patients.length)await loadPatients()}}
function buildFeatureFields(){const root=$('feature-fields');root.replaceChildren();const names=metadata.feature_names;[['Mean · Trung bình',0],['Error · Sai số chuẩn',10],['Worst · Giá trị lớn nhất',20]].forEach(([title,start])=>{const box=document.createElement('div');box.className='feature-group';const h=document.createElement('h3');h.textContent=title;box.append(h);names.slice(start,start+10).forEach((name,i)=>{const label=document.createElement('label');label.textContent=name;const input=document.createElement('input');input.type='number';input.min='0';input.step='any';input.required=true;input.dataset.feature=name;box.append(label,input)});root.append(box)})}
function fillFeatures(obj){document.querySelectorAll('[data-feature]').forEach(input=>{input.value=obj[input.dataset.feature]??''})}
let exampleSamples=null;
async function loadExampleSamples(){if(!exampleSamples)exampleSamples=await api('/api/samples');return exampleSamples.items}
$('example-malignant').onclick=async()=>{try{const items=await loadExampleSamples();fillFeatures(items[0].features);$('prediction-result').classList.add('hidden');notify('Đã điền Ví dụ 1 · Nhãn gốc WDBC: Ác tính.')}catch(e){notify(e.message)}};
$('example-benign').onclick=async()=>{try{const items=await loadExampleSamples();fillFeatures(items[1].features);$('prediction-result').classList.add('hidden');notify('Đã điền Ví dụ 2 · Nhãn gốc WDBC: Lành tính.')}catch(e){notify(e.message)}};
$('random-features').onclick=async()=>{try{const item=await api('/api/sample/random');fillFeatures(item.features);$('prediction-result').classList.add('hidden');notify('Đã điền ngẫu nhiên từ WDBC. Nhãn gốc: '+(item.dataset_label==='malignant'?'Ác tính':'Lành tính')+'.')}catch(e){notify(e.message)}};
$('fill-sample').onclick=()=>fillFeatures(sample.features);$('clear-features').onclick=()=>$('predict-form').reset();$('download-sample').onclick=()=>{const blob=new Blob([JSON.stringify(sample,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='sample_wdbc.json';a.click();URL.revokeObjectURL(a.href)};
$('import-json').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const d=JSON.parse(await f.text());fillFeatures(d.features)}catch(err){notify('File JSON không hợp lệ: '+err.message)}};
$('predict-form').onsubmit=async e=>{e.preventDefault();const patientId=$('prediction-patient').value;if(!patientId){notify('Hãy chọn hồ sơ bệnh nhân.');return}const modelKeys=selectedPredictionModels();if(!modelKeys.length){notify('Hãy chọn ít nhất một mô hình SVM.');return}const features={};document.querySelectorAll('[data-feature]').forEach(i=>features[i.dataset.feature]=Number(i.value));$('predict-submit').disabled=true;const results=[];try{for(const model_key of modelKeys){const d=await api('/api/patients/'+patientId+'/predict','POST',{features,model_key});results.push(d)}lastPrediction={patient_id:patientId,features,results,created_at:new Date().toISOString()};renderPredictionResults(results);notify('Đã hoàn tất '+results.length+' mô hình và lưu lịch sử.')}catch(err){if(results.length){lastPrediction={patient_id:patientId,features,results,created_at:new Date().toISOString()};renderPredictionResults(results);notify('Một số mô hình chưa chạy được: '+err.message+' Các kết quả đã hoàn thành vẫn được lưu.')}else notify(err.message)}finally{$('predict-submit').disabled=false}};
function renderPredictionResults(results){const body=$('prediction-result-rows');body.replaceChildren();results.forEach(d=>{const tr=document.createElement('tr');[d.model_name,d.predicted_label==='malignant'?'Ác tính (malignant)':'Lành tính (benign)',(d.probability_malignant*100).toFixed(2)+'%',(d.probability_benign*100).toFixed(2)+'%',d.model_version].forEach(v=>{const td=document.createElement('td');td.textContent=v;tr.append(td)});body.append(tr)});$('prediction-result').classList.remove('hidden');$('prediction-warning').textContent=(results[0]?.warning||'')+' Đã chạy '+results.length+' mô hình; mỗi kết quả được lưu riêng vào lịch sử dự đoán.'}
let historyOffset=0,historyLimit=25,historyTotal=0;
function historyParams(){const p=new URLSearchParams({limit:String(historyLimit),offset:String(historyOffset),patient:$('history-patient').value.trim(),label:$('history-label').value,start_date:$('history-start').value,end_date:$('history-end').value});return p.toString()}
async function loadHistory(){
 const d=await api('/api/history?'+historyParams());historyTotal=d.total||0;
 const root=$('history-rows');root.replaceChildren();$('history-empty').classList.toggle('hidden',(d.items||[]).length>0);
 $('bulk-delete-history').classList.toggle('hidden',currentUser.role!=='admin');
 (d.items||[]).forEach(r=>{
  const tr=document.createElement('tr');
  const pick=document.createElement('td');const cb=document.createElement('input');cb.type='checkbox';cb.className='history-pick';cb.value=r.id;cb.style.width='auto';pick.append(cb);tr.append(pick);
  [r.created_at?.replace('T',' ').slice(0,19),r.patient_code,r.patient_name,r.model_name||'SVM RBF',r.predicted_label,(r.probability_malignant*100).toFixed(2)+'%',(r.probability_benign*100).toFixed(2)+'%'].forEach(v=>{const td=document.createElement('td');td.textContent=v??'';tr.append(td)});
  const action=document.createElement('td');const b=document.createElement('button');b.className='secondary';b.textContent='Xem';b.onclick=async()=>{try{const detail=await api('/api/history/'+r.id);$('history-detail-json').textContent=JSON.stringify(detail,null,2);$('history-detail').classList.remove('hidden')}catch(e){notify(e.message)}};action.append(b);tr.append(action);root.append(tr)
 });
 $('history-page-info').textContent='Hiển thị '+(historyTotal?historyOffset+1:0)+'–'+Math.min(historyOffset+(d.items||[]).length,historyTotal)+' / '+historyTotal;
 $('history-prev').disabled=historyOffset===0;$('history-next').disabled=historyOffset+historyLimit>=historyTotal;
}
$('download-current-result').onclick=()=>{
 if(!lastPrediction){notify('Chưa có kết quả dự đoán để tải.');return}
 const blob=new Blob([JSON.stringify(lastPrediction,null,2)],{type:'application/json'});
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='wdbc_prediction_result.json';a.click();URL.revokeObjectURL(a.href);
};
$('reload-history').onclick=()=>loadHistory().catch(e=>notify(e.message));
$('apply-history').onclick=()=>{historyOffset=0;loadHistory().catch(e=>notify(e.message))};
$('history-prev').onclick=()=>{historyOffset=Math.max(0,historyOffset-historyLimit);loadHistory().catch(e=>notify(e.message))};
$('history-next').onclick=()=>{historyOffset+=historyLimit;loadHistory().catch(e=>notify(e.message))};
$('bulk-delete-history').onclick=async()=>{const ids=[...document.querySelectorAll('.history-pick:checked')].map(x=>x.value);if(!ids.length){notify('Chọn ít nhất một bản ghi.');return}if(!confirm('Xóa '+ids.length+' bản ghi đã chọn?'))return;try{const d=await api('/api/history/bulk-delete','POST',{ids});notify('Đã xóa '+d.deleted+' bản ghi.');loadHistory()}catch(e){notify(e.message)}};
$('export-filtered').onclick=()=>{const p=new URLSearchParams({patient:$('history-patient').value.trim(),label:$('history-label').value,start_date:$('history-start').value,end_date:$('history-end').value});window.location.href='/api/export?'+p.toString()};

async function loadStaff(){const d=await api('/api/admin/staff');const root=$('staff-rows');root.replaceChildren();(d.items||[]).forEach(s=>{const tr=document.createElement('tr');[s.full_name,s.username,s.department,s.position,s.phone].forEach(v=>{const td=document.createElement('td');td.textContent=v||'';tr.append(td)});root.append(tr)})}
let auditLogs=[],auditUsers={},auditPage=1;const AUDIT_PAGE_SIZE=10;
function auditActionName(v){const names={login:'Đăng nhập',logout:'Đăng xuất',user_role_changed:'Thay đổi vai trò',staff_profile_updated:'Cập nhật nhân viên',patient_assigned:'Phân công bệnh nhân',assignment_deactivated:'Ngừng phân công',patient_account_linked:'Liên kết tài khoản bệnh nhân',prediction_deleted:'Xóa lịch sử dự đoán',prediction_bulk_deleted:'Xóa nhiều lịch sử dự đoán',bootstrap_admin:'Khởi tạo Admin Healthcare',audit_logs_deleted:'Xóa nhiều mục lịch sử hoạt động'};return names[v]||String(v||'Hoạt động').replaceAll('_',' ')}
function renderAuditHistory(){const q=($('audit-search')?.value||'').trim().toLowerCase(),action=$('audit-action-filter')?.value||'',start=$('audit-start')?.value||'',end=$('audit-end')?.value||'';const filtered=auditLogs.filter(x=>{const actor=auditUsers[x.actor_id]||x.actor_id||'Hệ thống',hay=[actor,x.action,x.resource_type,x.resource_id,JSON.stringify(x.metadata||{})].join(' ').toLowerCase(),day=String(x.created_at||'').slice(0,10);return(!q||hay.includes(q))&&(!action||x.action===action)&&(!start||day>=start)&&(!end||day<=end)});const totalPages=Math.max(1,Math.ceil(filtered.length/AUDIT_PAGE_SIZE));auditPage=Math.min(auditPage,totalPages);const pageRows=filtered.slice((auditPage-1)*AUDIT_PAGE_SIZE,auditPage*AUDIT_PAGE_SIZE),body=$('audit-rows');body.replaceChildren();pageRows.forEach(x=>{const tr=document.createElement('tr'),checkCell=document.createElement('td'),check=document.createElement('input');check.type='checkbox';check.className='audit-row-check';check.value=x.id;check.style.width='auto';checkCell.append(check);tr.append(checkCell);const actor=auditUsers[x.actor_id]||x.actor_id||'Hệ thống';const vals=[String(x.created_at||'').replace('T',' ').slice(0,19),actor,auditActionName(x.action),[x.resource_type,x.resource_id].filter(Boolean).join(' · ')||'—'];vals.forEach(v=>{const td=document.createElement('td');td.textContent=v;tr.append(td)});const td=document.createElement('td'),b=document.createElement('button');b.className='secondary';b.textContent='Xem';b.onclick=()=>{const detail=$('audit-detail');detail.textContent=JSON.stringify({nguoi_thuc_hien:actor,hanh_dong:auditActionName(x.action),doi_tuong:x.resource_type,ma_doi_tuong:x.resource_id,thoi_gian:x.created_at,chi_tiet:x.metadata||{}},null,2);detail.classList.remove('hidden')};td.append(b);tr.append(td);body.append(tr)});$('audit-empty').classList.toggle('hidden',filtered.length>0);$('audit-page-info').textContent='Trang '+auditPage+' / '+totalPages+' · '+filtered.length+' hoạt động';$('audit-prev').disabled=auditPage<=1;$('audit-next').disabled=auditPage>=totalPages;$('audit-select-all').checked=false;updateAuditDeleteButton();const sel=$('audit-action-filter');if(sel&&!sel.dataset.ready){[...new Set(auditLogs.map(x=>x.action).filter(Boolean))].sort().forEach(v=>sel.add(new Option(auditActionName(v),v)));sel.dataset.ready='1'}}
function updateAuditDeleteButton(){const n=document.querySelectorAll('.audit-row-check:checked').length;$('delete-selected-audit').disabled=n===0;$('delete-selected-audit').textContent=n?'Xóa '+n+' mục đã chọn':'Xóa mục đã chọn'}
$('audit-select-all').onchange=()=>{document.querySelectorAll('.audit-row-check').forEach(c=>c.checked=$('audit-select-all').checked);updateAuditDeleteButton()};
$('audit-rows').addEventListener('change',e=>{if(e.target.classList.contains('audit-row-check')){const checks=[...document.querySelectorAll('.audit-row-check')];$('audit-select-all').checked=checks.length>0&&checks.every(c=>c.checked);updateAuditDeleteButton()}});
$('delete-selected-audit').onclick=async()=>{const ids=[...document.querySelectorAll('.audit-row-check:checked')].map(c=>c.value);if(!ids.length)return;if(!confirm('Bạn có chắc muốn xóa '+ids.length+' mục lịch sử đã chọn? Thao tác này không thể hoàn tác.'))return;const b=$('delete-selected-audit');b.disabled=true;try{const result=await api('/api/admin/audit-logs','DELETE',{ids});notify(result.message||'Đã xóa lịch sử.');$('audit-detail').classList.add('hidden');const logs=await api('/api/admin/audit-logs?limit=500');auditLogs=logs.items||[];auditPage=1;renderAuditHistory()}catch(e){notify(e.message);updateAuditDeleteButton()}};
['audit-search','audit-action-filter','audit-start','audit-end'].forEach(id=>{const el=$(id);if(el)el.addEventListener(id==='audit-search'?'input':'change',()=>{auditPage=1;renderAuditHistory()})});
$('apply-audit-filter').onclick=()=>{auditPage=1;renderAuditHistory()};$('reset-audit-filter').onclick=()=>{['audit-search','audit-start','audit-end'].forEach(id=>$(id).value='');$('audit-action-filter').value='';auditPage=1;renderAuditHistory();$('audit-detail').classList.add('hidden')};$('audit-prev').onclick=()=>{auditPage=Math.max(1,auditPage-1);renderAuditHistory()};$('audit-next').onclick=()=>{auditPage++;renderAuditHistory()};$('export-audit-history').onclick=()=>{const q=($('audit-search').value||'').trim().toLowerCase(),action=$('audit-action-filter').value,start=$('audit-start').value,end=$('audit-end').value;const rows=auditLogs.filter(x=>{const actor=auditUsers[x.actor_id]||x.actor_id||'Hệ thống',hay=[actor,x.action,x.resource_type,x.resource_id,JSON.stringify(x.metadata||{})].join(' ').toLowerCase(),day=String(x.created_at||'').slice(0,10);return(!q||hay.includes(q))&&(!action||x.action===action)&&(!start||day>=start)&&(!end||day<=end)});const cols=['created_at','actor','action','resource_type','resource_id','metadata'];const quote=v=>'"'+String(v??'').replace(/"/g,'""')+'"';const lines=[cols.join(','),...rows.map(x=>[x.created_at,auditUsers[x.actor_id]||x.actor_id,auditActionName(x.action),x.resource_type,x.resource_id,JSON.stringify(x.metadata||{})].map(quote).join(','))];const blob=new Blob(['\\ufeff'+lines.join('\\n')],{type:'text/csv;charset=utf-8'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='lich_su_hoat_dong.csv';a.click();URL.revokeObjectURL(a.href)};
async function loadAdmin(){if(currentUser.idp_is_admin&&currentUser.role==='patient'){$('bootstrap-box').classList.remove('hidden');return}else $('bootstrap-box').classList.add('hidden');const [u,a,p,s]=await Promise.all([api('/api/admin/users'),api('/api/admin/assignments'),api('/api/patients'),api('/api/admin/staff')]);const users=$('user-rows');users.replaceChildren();(u.items||[]).forEach(x=>{const tr=document.createElement('tr');[x.username,x.display_name,x.role,x.status].forEach(v=>{const td=document.createElement('td');td.textContent=v;tr.append(td)});const td=document.createElement('td');const sel=document.createElement('select');['patient','staff','admin'].forEach(r=>sel.add(new Option(r,r)));sel.value=x.role;const b=document.createElement('button');b.textContent='Lưu';b.className='secondary';b.onclick=async()=>{try{await api('/api/admin/users/'+x.id+'/role','PATCH',{role:sel.value});notify('Đã cập nhật vai trò.');await loadAdmin()}catch(e){notify(e.message)}};td.append(sel,b);tr.append(td);users.append(tr)});const staffSel=$('assign-staff');staffSel.replaceChildren();(s.items||[]).forEach(x=>staffSel.add(new Option(x.full_name+' · '+x.username,x.user_id)));const patSel=$('assign-patient');patSel.replaceChildren();(p.items||[]).forEach(x=>patSel.add(new Option(x.patient_code+' · '+x.full_name,x.id)));const ar=$('assignment-rows');ar.replaceChildren();(a.items||[]).forEach(x=>{const tr=document.createElement('tr');[x.staff_name,x.patient_code,x.patient_name,x.status].forEach(v=>{const td=document.createElement('td');td.textContent=v;tr.append(td)});const td=document.createElement('td');if(x.status==='active'){const b=document.createElement('button');b.className='danger';b.textContent='Ngừng';b.onclick=async()=>{try{await api('/api/admin/assignments/'+x.id,'DELETE');await loadAdmin()}catch(e){notify(e.message)}};td.append(b)}tr.append(td);ar.append(tr)});const logs=await api('/api/admin/audit-logs?limit=500');auditLogs=logs.items||[];auditUsers=Object.fromEntries((u.items||[]).map(x=>[x.id,x.username]));renderAuditHistory()}
$('create-assignment').onclick=async()=>{try{await api('/api/admin/assignments','POST',{staff_user_id:$('assign-staff').value,patient_id:$('assign-patient').value});notify('Đã phân công.');await loadAdmin()}catch(e){notify(e.message)}};
$('bootstrap-admin').onclick=async()=>{try{await api('/api/admin/bootstrap','POST',{});notify('Đã khởi tạo Admin Healthcare. Đăng xuất rồi đăng nhập lại.')}catch(e){notify(e.message)}};
$('bootstrap-admin').disabled=false;
$('patient-search').value='';

let batchOutput=[];
function csvCell(v){const s=String(v??'');return /[",\\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s}

async function drawDecisionSlice(){
 const x=$('slice-x').value,y=$('slice-y').value;if(!x||!y||x===y){notify('Chọn hai đặc trưng khác nhau.');return}
 try{
  const d=await api('/api/analytics/decision-slice?'+new URLSearchParams({x_feature:x,y_feature:y,model_key:$('analytics-model').value}));
  const canvas=$('decision-canvas'),ctx=canvas.getContext('2d'),W=canvas.width,H=canvas.height,pad=55;
  ctx.clearRect(0,0,W,H);const nx=d.x.length,ny=d.y.length;
  const x0=d.x[0],x1=d.x[nx-1],y0=d.y[0],y1=d.y[ny-1];
  const px=v=>pad+(v-x0)/(x1-x0)*(W-pad*1.5),py=v=>H-pad-(v-y0)/(y1-y0)*(H-pad*1.5);
  const cw=(W-pad*1.5)/nx,ch=(H-pad*1.5)/ny;
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
   const z=d.decision[j][i];ctx.fillStyle=z>=0?'rgba(31,142,112,.20)':'rgba(190,75,85,.20)';
   ctx.fillRect(pad+i*cw,H-pad-(j+1)*ch,cw+1,ch+1);
  }
  d.points.forEach(p=>{ctx.beginPath();ctx.arc(px(p.x),py(p.y),3,0,Math.PI*2);ctx.fillStyle=p.label===0?'#b43c4a':'#147f9a';ctx.fill();});
  ctx.strokeStyle='#789098';ctx.lineWidth=1;ctx.strokeRect(pad,pad,W-pad*1.5,H-pad*1.5);
  ctx.fillStyle=getComputedStyle(document.body).color;ctx.font='13px sans-serif';ctx.fillText(x,pad,H-12);ctx.save();ctx.translate(15,H/2);ctx.rotate(-Math.PI/2);ctx.fillText(y,0,0);ctx.restore();
  $('slice-warning').textContent=d.fixed_features+' '+d.warning+' Điểm đỏ: ác tính; điểm xanh: lành tính.';
 }catch(e){notify(e.message)}
}

async function loadAnalytics(){
 const [ds,mi]=await Promise.all([api('/api/analytics/dataset'),api('/api/models')]);metadata=mi;fillModelSelectors();const selected=$('analytics-model').value;const ev=await api('/api/analytics/evaluation?model_key='+encodeURIComponent(selected));
 const sx=$('slice-x'),sy=$('slice-y');if(!sx.options.length){mi.feature_names.forEach(n=>{sx.add(new Option(n,n));sy.add(new Option(n,n))});sy.selectedIndex=1}

 const selectedMeta=mi.models.find(x=>x.model_key===selected);$('model-metrics-caption').textContent=(selectedMeta?.model_name||selected)+' · Tham số tốt nhất: '+JSON.stringify(selectedMeta?.best_params||{});renderModelComparison(mi.models,selected);const m=ev.metrics||{}, cards=[['Accuracy',m.accuracy],['Recall lớp ác tính',m.sensitivity_malignant],['Specificity lành tính',m.specificity_benign],['ROC-AUC',m.roc_auc_malignant],['Precision ác tính',m.precision_malignant],['F1 ác tính',m.f1_malignant]];
 $('metric-cards').replaceChildren();
 cards.forEach(([name,val])=>{const box=document.createElement('div');box.className='stat';const n=document.createElement('div');n.textContent=name;const v=document.createElement('strong');v.textContent=formatModelMetric(val);box.append(n,v);$('metric-cards').append(box)});
 const cm=ev.confusion_matrix||[];const labels=['Ác tính','Lành tính'];let html='<table><thead><tr><th>Thực tế / Dự đoán</th><th>Ác tính</th><th>Lành tính</th></tr></thead><tbody>';
 cm.forEach((row,i)=>{html+='<tr><th>'+labels[i]+'</th><td>'+row[0]+'</td><td>'+row[1]+'</td></tr>'});$('confusion-view').innerHTML=html+'</tbody></table>';
 $('dataset-summary').innerHTML='<div class="stat">Số mẫu<strong>'+ds.samples+'</strong></div><div class="stat">Số đặc trưng<strong>'+ds.features+'</strong></div><div class="stat">Mẫu ác tính<strong>'+ds.class_counts.malignant+'</strong></div><div class="stat">Mẫu lành tính<strong>'+ds.class_counts.benign+'</strong></div>';
 const body=$('feature-stat-rows');body.replaceChildren();
 (ds.statistics||[]).forEach(r=>{const tr=document.createElement('tr');[r.feature,r.mean,r.std,r.min,r['50%'],r.max].forEach(v=>{const td=document.createElement('td');td.textContent=typeof v==='number'?v.toFixed(4):v;tr.append(td)});body.append(tr)});
 $('model-info').textContent=(selectedMeta?.model_name||mi.model_name)+' · Phiên bản '+(selectedMeta?.model_version||mi.model_version)+' · '+mi.dataset+' · '+mi.feature_count+' đặc trưng. '+mi.warning;
}
function renderModelComparison(models, selected) {
 const root = $('model-comparison');
 if (!root) return;
 const rows = models.map(model => {
  const metrics = model.metrics || {};
  return '<tr class="' + (model.model_key === selected ? 'selected' : '') + '">' +
   '<td><strong>' + model.model_name + '</strong><br><small>' + model.kernel +
   ' · Phiên bản ' + model.model_version + '</small></td>' +
   [metrics.accuracy, metrics.sensitivity_malignant, metrics.specificity_benign,
    metrics.roc_auc_malignant, metrics.cv_recall_macro]
    .map(value => '<td>' + formatModelMetric(value) + '</td>').join('') + '</tr>';
 }).join('');
 root.innerHTML = '<table><thead><tr><th>Mô hình</th><th>Accuracy</th>' +
  '<th>Recall lớp ác tính</th><th>Specificity lành tính</th><th>ROC-AUC</th>' +
  '<th>CV Recall Macro</th></tr></thead><tbody>' + rows + '</tbody></table>';
}

function formatModelMetric(value) {
 return Number.isFinite(value) ? (value * 100).toFixed(2) + '%' : '—';
}
$('analytics-model').onchange=()=>loadAnalytics().then(drawDecisionSlice).catch(e=>notify(e.message));
$('reload-analytics').onclick=()=>loadAnalytics().catch(e=>notify(e.message));
$('draw-slice').onclick=drawDecisionSlice;
$('run-batch').onclick=async()=>{
 const file=$('batch-file').files[0];if(!file){notify('Hãy chọn tệp CSV.');return}
 if(file.size>2*1024*1024){notify('Tệp vượt quá 2 MB.');return}
 $('run-batch').disabled=true;
 try{
  const csv=await file.text();const data=await api('/api/predict/batch-csv','POST',{csv,model_key:$('batch-model').value});batchOutput=data.items||[];
  const root=$('batch-results');root.replaceChildren();
  batchOutput.forEach(r=>{const tr=document.createElement('tr');[r.row,r.predicted_label||'—',r.probability_malignant==null?'—':(r.probability_malignant*100).toFixed(2)+'%',r.probability_benign==null?'—':(r.probability_benign*100).toFixed(2)+'%',r.error||'Thành công'].forEach(v=>{const td=document.createElement('td');td.textContent=v;tr.append(td)});root.append(tr)});
  $('batch-status').textContent='Đã xử lý '+data.count+' dòng. '+data.warning;
  $('download-batch').disabled=!batchOutput.length;
 }catch(e){notify(e.message)}finally{$('run-batch').disabled=false}
};
$('download-batch').onclick=()=>{
 const header=['row','predicted_label','probability_malignant','probability_benign','error'];
 const lines=[header.join(',')].concat(batchOutput.map(r=>header.map(k=>csvCell(r[k])).join(',')));
 const blob=new Blob(['\ufeff'+lines.join('\n')],{type:'text/csv;charset=utf-8'});
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='wdbc_batch_predictions.csv';a.click();URL.revokeObjectURL(a.href);
};
function applyTheme(dark){
 document.body.classList.toggle('dark',dark);
 document.documentElement.style.colorScheme=dark?'dark':'light';
 $('theme-toggle').innerHTML=dark?'☀ <span>Giao diện sáng</span>':'☾ <span>Giao diện tối</span>';
 try{localStorage.setItem('healthcare-theme',dark?'dark':'light')}catch(e){}
}
$('theme-toggle').onclick=()=>applyTheme(!document.body.classList.contains('dark'));
$('account-profile').onclick=()=>navigate('profile');
try{applyTheme(localStorage.getItem('healthcare-theme')==='dark')}catch(e){applyTheme(false)}

let serverStatus = 'Đang kết nối…';

function renderServerStatus() {
  const sessionStatus = currentUser ? 'Đã đăng nhập' : 'Chưa đăng nhập';
  $('server-status').textContent = serverStatus + ' · ' + sessionStatus;
}

async function refreshServerStatus() {
  try {
    const response = await fetch('/health');
    const health = await response.json();
    serverStatus = response.ok && health.status === 'ok'
      ? '● API & mô hình sẵn sàng'
      : 'API chưa sẵn sàng';
  } catch {
    serverStatus = 'Chưa kiểm tra được trạng thái API';
  }
  renderServerStatus();
}

async function init() {
  void refreshServerStatus();
  try {
    const session = await api('/api/me');
    csrf = session.csrf;
    showApp(session.user);
    navigate('dashboard');
  } catch {
    showAuth();
  }
}
init();
