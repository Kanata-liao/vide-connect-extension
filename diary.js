// ---- 施工日誌（每天一筆，依模型組合記在這台電腦）----
let diary = { key: null, list: [], view: null, del: "" };
const diaryMsg = t => { $("dyMsg").textContent = t; };

async function diaryInit() {
  const key = "vide.diary." + (await loadedModels()).map(m => m.id).sort().join(",");
  if (diary.key === key) return;
  diary.key = key;
  try { diary.list = JSON.parse(localStorage.getItem(key) || "[]"); } catch (e) { diary.list = []; }
  diaryOpen($("dyDate").value || todayIso());
}
const diaryStore = () => localStorage.setItem(diary.key, JSON.stringify(diary.list));
// 「模板 6」「鋼筋工 4 人」：每行最後一個數字當人數
const diaryHeads = text => String(text || "").split("\n").reduce((t, l) => { const m = /(\d+)\s*人?\s*$/.exec(l.trim()); return t + (m ? +m[1] : 0); }, 0);

function diaryOpen(date) {
  const e = diary.list.find(x => x.date === date) || {};
  $("dyDate").value = date;
  $("dyWeather").value = e.weather || "晴";
  $("dyMan").value = e.man || "";
  $("dyMat").value = e.mat || "";
  $("dyWork").value = e.work || "";
  $("dyNote").value = e.note || "";
  if (e.who !== undefined) $("dyWho").value = e.who;
  diary.view = e.view || null;
  diaryState();
  diaryRender();
}
function diaryState() {
  const n = diaryHeads($("dyMan").value);
  $("dySum").textContent = `出工合計 ${n} 人；3D 視角：${diary.view ? "已記下" : "未記"}`;
  $("btnDyGo").style.display = diary.view ? "" : "none";
}

function diaryRender() {
  $("dyList").innerHTML = diary.list.map(e =>
    `<div class="issue"><a data-d="${e.date}">${e.date}</a> <span class="tag">${esc(e.weather)}</span><span class="muted">${diaryHeads(e.man)} 人${e.who ? "｜" + esc(e.who) : ""}${e.view ? "｜有視角" : ""}</span>
      <div style="white-space:pre-wrap">${esc(e.work || "（未填完成項目）")}</div>
      <div class="stbtns muted"><a data-x="${e.date}">${diary.del === e.date ? "再按一次刪除" : "刪除"}</a></div></div>`).join("") || "還沒有日誌。";
  $("dyList").querySelectorAll("[data-d]").forEach(a => a.onclick = () => { diaryOpen(a.dataset.d); diaryMsg(`已開啟 ${a.dataset.d}，修改後按「儲存」。`); });
  $("dyList").querySelectorAll("[data-x]").forEach(a => a.onclick = () => {
    const d = a.dataset.x;
    if (diary.del !== d) { diary.del = d; diaryRender(); return; }
    diary.del = ""; diary.list = diary.list.filter(x => x.date !== d); diaryStore();
    if ($("dyDate").value === d) diaryOpen(d); else diaryRender();
    diaryMsg(`已刪除 ${d}。`);
  });
}

// 依排程找出當天該進行或實際進行中的工項
async function diaryFill() {
  if (!seq.layers.length) await seqLoad();
  const date = $("dyDate").value || todayIso(), sch = schSaved();
  const lines = seq.steps.map(n => [n, actEval(n, date), sch[n] || {}])
    .filter(([, a, p]) => (p.start && p.end && p.start <= date && date <= p.end) || (a.started && !a.done))
    .map(([n, a]) => `${n}：累計 ${a.pct}%（${a.st}）`);
  if (!lines.length) { diaryMsg("這一天沒有排定或進行中的工項（要先在「工序」分頁匯入排程）。"); return; }
  const old = $("dyWork").value.trim();
  $("dyWork").value = (old ? old + "\n" : "") + lines.join("\n");
  diaryMsg(`帶入 ${lines.length} 個工項，百分比取自「計畫對實際」目前的數值。`);
}

async function diarySave() {
  await diaryInit();
  const date = actOkDate($("dyDate").value);
  if (!date) { diaryMsg("請先選日期。"); return; }
  const e = { date, weather: $("dyWeather").value, who: $("dyWho").value.trim(), man: $("dyMan").value.trim(), mat: $("dyMat").value.trim(), work: $("dyWork").value.trim(), note: $("dyNote").value.trim(), view: diary.view, t: Date.now() };
  diary.list = diary.list.filter(x => x.date !== date).concat(e).sort((a, b) => b.date.localeCompare(a.date));
  diaryStore(); diaryRender();
  diaryMsg(`已儲存 ${date}。`);
}

// 週報用：期間內的日誌摘要（直接讀本機資料）
async function diarySection(from, to) {
  diary.key = null; await diaryInit();
  const list = diary.list.filter(e => e.date >= from && e.date <= to).slice().reverse();
  const lines = [];
  if (!list.length) lines.push("這段期間沒有施工日誌。");
  else lines.push(`記錄 ${list.length} 天，出工合計 ${list.reduce((t, e) => t + diaryHeads(e.man), 0)} 人次。`);
  const one = s => s.split("\n").map(x => x.trim()).filter(Boolean).join("；");
  list.forEach(e => {
    lines.push(`${e.date} ${e.weather}，出工 ${diaryHeads(e.man)} 人`);
    if (e.work) lines.push("　完成：" + one(e.work));
    if (e.mat) lines.push("　進場：" + one(e.mat));
    if (e.note) lines.push("　備註：" + one(e.note));
  });
  return { h: "四、施工日誌", lines };
}

const diaryCell = v => { const s = String(v == null ? "" : v).replace(/\t/g, " "); const t = /^[=+\-@]/.test(s) ? "'" + s : s; return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const diaryCsv = () => [["日期", "天氣", "記錄人", "出工人數", "人力", "機具材料進場", "完成項目", "備註"]]
  .concat(diary.list.slice().reverse().map(e => [e.date, e.weather, e.who, diaryHeads(e.man), e.man, e.mat, e.work, e.note]))
  .map(r => r.map(diaryCell).join(",")).join("\r\n");

document.querySelector('.subnav button[data-s="diary"]').addEventListener("click", guard(diaryInit));
$("dyDate").onchange = () => { if (actOkDate($("dyDate").value)) { diaryOpen($("dyDate").value); diaryMsg(""); } };
$("dyMan").oninput = diaryState;
$("btnDyFill").onclick = guard(async () => { await diaryInit(); await diaryFill(); });
$("btnDySave").onclick = guard(diarySave);
$("btnDyView").onclick = guard(async () => { diary.view = await inspSnapshot(); diaryState(); diaryMsg("已記下目前的鏡頭與圖層，按「儲存」才會寫入。"); });
$("btnDyGo").onclick = guard(async () => { if (diary.view) await inspGo(diary.view); });
$("btnDyCsv").onclick = guard(async () => {
  await diaryInit();
  if (!diary.list.length) { diaryMsg("還沒有日誌可匯出。"); return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + diaryCsv()], { type: "text/csv;charset=utf-8" }));
  a.download = `施工日誌_${todayIso()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  $("dyText").value = diaryCsv(); $("dyText").style.display = "";
  diaryMsg("已匯出 CSV。若沒有下載，請複製下方文字。");
});
$("dyDate").value = todayIso();
