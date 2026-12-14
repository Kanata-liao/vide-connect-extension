// ---- 標案：匯入 AI 整理好的需求表，逐條對照模型圖層與排程 ----
// 標書的搜尋與判讀在使用者自己的 AI 完成；這裡只接收結果表（手動匯入），模型比對用關鍵字規則。
const BID_DEMO_FILE = "demo/demo_ai_result.csv";
const BID_PROMPT = `請閱讀我附上的招標需求文件（或從政府採購公開資訊找到該案的公告與需求說明），逐條列出需求並對照我方能力。
只輸出一個 CSV 表格，欄位依序為：編號,頁,需求,判定,說明
規則：
1. 一個可驗收的要求寫一列，保留原文的構件名稱、數量與日期。
2. 判定只能填：符合、部分、缺口、待確認。沒有根據就填待確認，不可編造。
3. 說明寫依據或要追問的事；含逗號的欄位用雙引號包起來。
4. 附上案名、案號與資料來源網址（寫在表格之後）。
我方能力如下：
（在這裡貼上公司能力與實績）`;
// 示範排程：屋頂故意排到期限之後
const BID_DEMO_SCHEDULE = [
  ["順序", "工項名稱", "預定開工", "預定完工"],
  [1, "基地與街道", "2027-01-04", "2027-01-08"], [2, "基礎", "2027-01-11", "2027-01-29"],
  [3, "柱", "2027-02-01", "2027-02-12"], [4, "樓板", "2027-02-15", "2027-02-26"],
  [5, "牆", "2027-03-01", "2027-03-12"], [6, "屋架與樑", "2027-03-15", "2027-03-26"],
  [7, "屋頂", "2027-03-29", "2027-04-09"], [8, "門窗", "2027-04-12", "2027-04-23"],
  [9, "室內裝修與家具", "2027-04-26", "2027-05-07"], [10, "欄杆與植栽", "2027-05-10", "2027-05-21"]
].map(r => r.join("\t")).join("\n");

// [名稱, 需求文字要出現的詞, 圖層名稱要符合的詞（工序以外的類別）]
const BID_ELEMENTS = [
  ["基地與街道", /基地|街道|鋪面|道路/],
  ["基礎", /基礎|地梁/],
  ["柱", /(?<!支)柱/],
  ["樓板", /樓板|樓地板|地坪/],
  ["屋架與樑", /屋架|樑|(?<!橋)梁/],
  ["屋頂", /屋頂|屋面/],
  ["牆", /牆/],
  ["門窗", /門窗|大門|鋼門|木門|窗/],
  ["欄杆與植栽", /欄杆|扶手|植栽|綠化/],
  ["室內裝修與家具", /裝修|家具|傢俱|燈具/],
  ["機電", /機電|電氣|配電/, /mep|electric|機電|電氣/i],
  ["給排水", /給排水|給水|排水/, /plumb|pipe|drain|給排水|管線/i],
  ["消防", /消防|灑水|火警/, /fire|sprinkler|消防/i],
  ["空調", /空調|通風/, /hvac|duct|空調/i],
  ["無障礙與電梯", /無障礙|電梯|昇降|坡道/, /elevator|lift|ramp|無障礙|電梯|坡道/i]
];
const BID_DOC = /保固|保險|計畫書|報告|會議|手冊|教育訓練|資安|價金|預算|投標|資格/;
const BID_STATES = [["缺模型", "#c0392b"], ["進度衝突", "#d35400"], ["未排程", "#8e6b00"], ["人工確認", "#5b6b7f"], ["文件項目", "#5b6b7f"], ["符合進度", "#1e7e34"], ["模型有對應", "#1e7e34"]];
let bid = { items: [], filter: "", name: "" };

// 接受 TenderFit 的 items.json，或 CSV／Excel 儲存格／Markdown 表格（需有「需求」欄）
function bidParse(text) {
  text = text.replace(/^\uFEFF/, "").replace(/^```\w*$/gm, "").trim();
  if (text.startsWith("{")) {
    const data = JSON.parse(text);
    return (data.items || []).map(i => ({ page: i.page || "", text: String(i.requirement || ""), ai: i.verdict || "",
      memo: [i.plan, i.confirm].filter(Boolean).join("；") })).filter(i => i.text);
  }
  const lines = text.split("\n").map(l => l.trim());
  const md = lines.filter(l => l.startsWith("|"));
  const rows = md.length > 1
    ? md.filter(l => !/^[|\s:-]+$/.test(l)).map(l => l.replace(/^\||\|$/g, "").split("|").map(c => c.trim()))
    : schParse(text);
  const at = rows.findIndex(r => r.some(c => c.trim() === "需求"));
  if (at < 0) throw new Error("找不到「需求」欄標題");
  const headRow = rows[at].map(c => c.trim()), col = k => headRow.indexOf(k);
  return rows.slice(at + 1).filter(r => r.length === headRow.length || r.length > col("需求") + 1).map(r => {
    const get = k => col(k) < 0 ? "" : String(r[col(k)] || "").trim();
    return { page: get("頁"), text: get("需求"), ai: get("判定"), memo: get("說明") };
  }).filter(i => i.text);
}

function bidLayers(label, layerRe) {
  // 街道圖層（例如 S_Fire Hydrants）是周邊環境，不算建築本體的設備
  const site = n => /^s_|street/i.test(n);
  if (layerRe) return seq.layers.filter(x => layerRe.test(x.name) && !site(x.name)).map(x => x.name);
  const mapped = seq.layers.filter(x => seq.map[x.name] === label);
  const phase = SEQ_PHASES.find(p => p[0] === label);
  const list = mapped.length || !phase ? mapped : seq.layers.filter(x => phase[1].test(x.name) && !site(x.name));
  return list.map(x => x.name);
}

function bidJudge(req) {
  const hits = BID_DOC.test(req.text) ? [] : BID_ELEMENTS.filter(e => e[1].test(req.text));
  if (!hits.length) {
    const doc = BID_DOC.test(req.text);
    return { state: doc ? "文件項目" : "人工確認", note: doc ? "模型看不出來，列入文件清單" : "沒有對應的構件類別", layers: [] };
  }
  const found = hits.map(e => ({ label: e[0], layers: bidLayers(e[0], e[2]) }));
  const layers = [...new Set(found.flatMap(f => f.layers))];
  const missing = found.filter(f => !f.layers.length).map(f => f.label);
  if (missing.length) return { state: "缺模型", note: `模型裡沒有：${missing.join("、")}`, layers };
  const quantity = /\d+\s*(件|座|樘|支|處|公尺|平方|m²|㎡)/.test(req.text) ? "；數量需人工核對" : "";
  const m = /(\d{3,4})\s*[-\/.年]\s*(\d{1,2})\s*[-\/.月]\s*(\d{1,2})/.exec(req.text);
  const due = m ? schDate(`${m[1]}/${m[2]}/${m[3]}`) : null;
  if (due) {
    const sch = schSaved();
    const unplanned = found.filter(f => !(sch[f.label] && sch[f.label].end)).map(f => f.label);
    const late = found.filter(f => sch[f.label] && sch[f.label].end > due).map(f => `${f.label}排到 ${sch[f.label].end}`);
    if (late.length) return { state: "進度衝突", note: `期限 ${due}，${late.join("、")}`, layers };
    if (unplanned.length) return { state: "未排程", note: `期限 ${due}，${unplanned.join("、")}沒有完工日`, layers };
    return { state: "符合進度", note: `期限 ${due}`, layers };
  }
  return { state: "模型有對應", note: `${hits.map(e => e[0]).join("、")}（${layers.length} 圖層）${quantity}`, layers };
}

function bidRender() {
  const count = s => bid.items.filter(i => i.state === s).length;
  $("bidSum").innerHTML = bid.items.length ? `<b>${esc(bid.name)}</b>：${bid.items.length} 條　` + BID_STATES.filter(([s]) => count(s))
    .map(([s, c]) => `<a href="#" data-s="${s}" style="color:${c};margin-right:8px;${bid.filter === s ? "font-weight:700" : ""}">${s} ${count(s)}</a>`).join("") : "";
  $("bidSum").querySelectorAll("a").forEach(a => a.onclick = ev => { ev.preventDefault(); bid.filter = bid.filter === a.dataset.s ? "" : a.dataset.s; bidRender(); });
  const color = Object.fromEntries(BID_STATES);
  $("bidList").innerHTML = bid.items.map((it, i) => ({ it, i })).filter(x => !bid.filter || x.it.state === bid.filter).map(({ it, i }) =>
    `<div data-i="${i}" style="padding:5px 2px;border-bottom:1px solid var(--line);${it.layers.length ? "cursor:pointer" : ""}">
      <span style="color:${color[it.state]};font-weight:600">${it.state}</span> <span class="muted">R${String(i + 1).padStart(2, "0")}${it.page ? ` · 第 ${it.page} 頁` : ""}</span><br>${esc(it.text)}<br><span class="muted">模型：${esc(it.note)}</span>${it.ai ? `<br><span class="muted">AI 判定：${esc(it.ai)}${it.memo ? "｜" + esc(it.memo) : ""}</span>` : ""}</div>`).join("") || "尚未匯入。";
  $("bidList").querySelectorAll("[data-i]").forEach(d => d.onclick = guard(async () => {
    const it = bid.items[+d.dataset.i];
    if (!it.layers.length) return;
    seqStop();
    await seqApply(x => it.layers.includes(x.name));
    $("bidMsg").textContent = `模型只顯示 R${String(+d.dataset.i + 1).padStart(2, "0")} 對應的 ${it.layers.length} 個圖層。`;
  }));
}

async function bidAnalyze(name, text) {
  $("bidMsg").textContent = "讀取中…";
  await seqLoad();
  if (!seq.layers.length) { $("bidMsg").textContent = "請先載入模型。"; return; }
  const reqs = bidParse(text);
  bid = { name, filter: "", items: reqs.map(r => Object.assign({}, r, bidJudge(r))) };
  bidRender();
  $("bidMsg").textContent = reqs.length ? "點一條需求，模型會只顯示對應構件。" : "表格裡沒有需求列。";
}

$("btnBidFile").onclick = () => { $("bidFile").value = ""; $("bidFile").click(); };
$("bidFile").onchange = guard(async () => {
  const f = $("bidFile").files[0];
  if (!f) return;
  const buf = await f.arrayBuffer();
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
  catch (e) { text = new TextDecoder("big5").decode(buf); }
  await bidAnalyze(f.name, text);
});
$("btnBidPaste").onclick = guard(async () => {
  try { await bidAnalyze("貼上的表格", $("bidIn").value); }
  catch (e) { $("bidMsg").textContent = e.message; }
});
$("btnBidPrompt").onclick = () => {
  $("bidIn").value = BID_PROMPT;
  $("bidIn").select();
  $("bidMsg").textContent = "提示詞已選取，按 Ctrl+C 後貼到你的 AI，並附上標書。";
};
$("btnBidDemo").onclick = guard(async () => {
  const res = await fetch(BID_DEMO_FILE);
  if (!res.ok) throw new Error("讀不到示範資料");
  await seqLoad();
  if (!Object.keys(schSaved()).length) await schApply(BID_DEMO_SCHEDULE);
  await bidAnalyze("示範（虛構案例）", await res.text());
});
$("btnBidAll").onclick = guard(async () => {
  if (!seq.layers.length) await seqLoad();
  await seqApply(() => true);
  $("bidMsg").textContent = "已顯示全部圖層。";
});
$("btnBidOut").onclick = () => {
  const rows = [["編號", "頁", "需求", "判定", "說明", "模型比對", "比對說明"]]
    .concat(bid.items.map((it, i) => [`R${String(i + 1).padStart(2, "0")}`, it.page, it.text, it.ai, it.memo, it.state, it.note]));
  $("bidIn").value = rows.map(r => r.map(schSafe).join("\t")).join("\n");
  $("bidIn").select();
  $("bidMsg").textContent = "結果已選取，按 Ctrl+C 後貼到 Excel。";
};
