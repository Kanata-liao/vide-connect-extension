// ---- 標案：匯入需求文件，逐條對照模型圖層與排程 ----
// 以關鍵字規則判斷，不是 AI。文件只在瀏覽器內讀取，不會上傳。
const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/";
const BID_DEMO_FILE = "demo/demo_requirement.pdf";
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
const BID_DOC = /保固|保險|計畫書|報告|會議|手冊|教育訓練|圖說|資安|價金|預算|投標|資格/;
const BID_STATES = [["缺模型", "#c0392b"], ["進度衝突", "#d35400"], ["未排程", "#8e6b00"], ["人工確認", "#5b6b7f"], ["文件項目", "#5b6b7f"], ["符合進度", "#1e7e34"], ["模型有對應", "#1e7e34"]];
let bid = { items: [], filter: "", name: "" };

async function bidUnzip(buf) {
  const v = new DataView(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("不是有效的 DOCX");
  let at = v.getUint32(end + 16, true);
  for (let i = 0; i < v.getUint16(end + 10, true); i++) {
    const method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true);
    const nameLen = v.getUint16(at + 28, true), skip = nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    const local = v.getUint32(at + 42, true);
    if (new TextDecoder().decode(new Uint8Array(buf, at + 46, nameLen)) === "word/document.xml") {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const blob = new Blob([new Uint8Array(buf, start, size)]);
      if (method === 0) return blob.text();
      return new Response(blob.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    }
    at += 46 + skip;
  }
  throw new Error("DOCX 裡找不到內文");
}

// 回傳 [{page, lines}]
async function bidRead(name, buf) {
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "pdf") {
    const pdfjs = await import(PDFJS + "pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.mjs";
    const doc = await pdfjs.getDocument({
      data: new Uint8Array(buf), isEvalSupported: false,
      cMapUrl: "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/", cMapPacked: true
    }).promise;
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      let text = "";
      content.items.forEach(i => { text += i.str + (i.hasEOL ? "\n" : ""); });
      pages.push({ page: p, lines: text.split("\n") });
    }
    return pages;
  }
  if (ext === "docx") {
    const xml = new DOMParser().parseFromString(await bidUnzip(buf), "application/xml");
    const lines = [...xml.getElementsByTagName("w:p")].map(p => [...p.getElementsByTagName("w:t")].map(t => t.textContent).join(""));
    return [{ page: "", lines }];
  }
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
  catch (e) { text = new TextDecoder("big5").decode(buf); }
  return [{ page: "", lines: text.split(/\r?\n/) }];
}

// 依條號合併斷行，再切成句子，只留有要求語氣的句子
function bidRequirements(pages) {
  const START = /^(第.{1,4}條|[一二三四五六七八九十]+、|[（(][一二三四五六七八九十\d]+[）)]|\d{1,2}[.、)）](?!\d)|[•●■])/;
  const blocks = [];
  pages.forEach(({ page, lines }) => lines.forEach(raw => {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line || /^第?\s*\d+\s*頁/.test(line)) return;
    const last = blocks[blocks.length - 1];
    if (last && !START.test(line) && !/[。：:；]$/.test(last.text)) last.text += line;
    else blocks.push({ page, text: line });
  }));
  const out = [];
  blocks.forEach(b => b.text.replace(START, "").split(/[。；]/).forEach(s => {
    const text = s.trim();
    if (text.length > 6 && /應|須|不得|需|至少|以前|完成|包含/.test(text)) out.push({ page: b.page, text });
  }));
  return out;
}

function bidLayers(label, layerRe) {
  const phase = SEQ_PHASES.find(p => p[0] === label);
  return seq.layers.filter(x => seq.map[x.name] === label || (layerRe ? layerRe.test(x.name) : phase && phase[1].test(x.name))).map(x => x.name);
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
      <span style="color:${color[it.state]};font-weight:600">${it.state}</span> <span class="muted">R${String(i + 1).padStart(2, "0")}${it.page ? ` · 第 ${it.page} 頁` : ""}</span><br>${esc(it.text)}<br><span class="muted">${esc(it.note)}</span></div>`).join("") || "尚未匯入。";
  $("bidList").querySelectorAll("[data-i]").forEach(d => d.onclick = guard(async () => {
    const it = bid.items[+d.dataset.i];
    if (!it.layers.length) return;
    seqStop();
    await seqApply(x => it.layers.includes(x.name));
    $("bidMsg").textContent = `模型只顯示 R${String(+d.dataset.i + 1).padStart(2, "0")} 對應的 ${it.layers.length} 個圖層。`;
  }));
}

async function bidAnalyze(name, buf) {
  $("bidMsg").textContent = "讀取中…";
  await seqLoad();
  if (!seq.layers.length) { $("bidMsg").textContent = "請先載入模型。"; return; }
  const reqs = bidRequirements(await bidRead(name, buf));
  bid = { name, filter: "", items: reqs.map(r => Object.assign({}, r, bidJudge(r))) };
  bidRender();
  $("bidMsg").textContent = reqs.length ? "點一條需求，模型會只顯示對應構件。" : "讀不到需求條文（掃描影像的 PDF 沒有文字層）。";
}

$("btnBidFile").onclick = () => { $("bidFile").value = ""; $("bidFile").click(); };
$("bidFile").onchange = guard(async () => {
  const f = $("bidFile").files[0];
  if (f) await bidAnalyze(f.name, await f.arrayBuffer());
});
$("btnBidDemo").onclick = guard(async () => {
  const res = await fetch(BID_DEMO_FILE);
  if (!res.ok) throw new Error("讀不到示範文件");
  await seqLoad();
  if (!Object.keys(schSaved()).length) await schApply(BID_DEMO_SCHEDULE);
  await bidAnalyze("示範需求說明書.pdf", await res.arrayBuffer());
});
$("btnBidAll").onclick = guard(async () => {
  if (!seq.layers.length) await seqLoad();
  await seqApply(() => true);
  $("bidMsg").textContent = "已顯示全部圖層。";
});
$("btnBidOut").onclick = () => {
  const rows = [["編號", "頁", "判定", "需求", "說明"]].concat(bid.items.map((it, i) => [`R${String(i + 1).padStart(2, "0")}`, it.page, it.state, it.text, it.note]));
  $("bidText").style.display = "";
  $("bidText").value = rows.map(r => r.map(schSafe).join("\t")).join("\n");
  $("bidText").select();
  $("bidMsg").textContent = "已選取結果，按 Ctrl+C 後貼到 Excel。";
};
