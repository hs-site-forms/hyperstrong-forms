/* HyperStrong Field Forms – read a serial number from the SN plate photo (offline OCR).
   Hooks into the existing "SN photo" buttons: after the photo is added, the text on the
   label is read on the phone and the technician confirms the number before it is filled in. */
(function(){
  "use strict";
  const BASE = new URL("lib/ocr/", document.baseURI).href;
  const OPT_KEY = "hs-sn-ocr";               // "off" = don't read SN photos
  const HE = () => (window.I18N && I18N.lang === "he");
  const t = (en, he) => HE() ? he : en;
  const enabled = () => { try { return localStorage.getItem(OPT_KEY) !== "off"; } catch(e){ return true; } };
  const setEnabled = on => { try { on ? localStorage.removeItem(OPT_KEY) : localStorage.setItem(OPT_KEY, "off"); } catch(e){} };

  /* ---------- load the OCR engine on demand ---------- */
  let libP = null, workerP = null;
  function loadLib(){
    if (window.Tesseract) return Promise.resolve();
    return libP || (libP = new Promise((ok, bad) => { const s = document.createElement("script"); s.src = BASE + "tesseract.min.js"; s.onload = ok; s.onerror = () => { libP = null; bad(new Error("lib")); }; document.head.appendChild(s); }));
  }
  function getWorker(){
    return workerP || (workerP = loadLib().then(async () => {
      const w = await Tesseract.createWorker("eng", 1 /* LSTM only */, {
        workerPath: BASE + "worker.min.js", corePath: BASE, langPath: BASE, gzip: true,
        workerBlobURL: false, cacheMethod: "write"
      });
      await w.setParameters({ tessedit_pageseg_mode: "11", preserve_interword_spaces: "1" });
      return w;
    }).catch(e => { workerP = null; throw e; }));
  }

  /* ---------- image prep: upright, max 1800 px, grayscale + contrast stretch ---------- */
  async function prep(file){
    let bmp; try { bmp = await createImageBitmap(file, {imageOrientation: "from-image"}); } catch(e){ bmp = await createImageBitmap(file); }
    const sc = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * sc), h = Math.round(bmp.height * sc);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d", {willReadFrequently: true}); x.drawImage(bmp, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h), a = d.data, hist = new Uint32Array(256);
    for (let i = 0; i < a.length; i += 4){ const g = (a[i]*299 + a[i+1]*587 + a[i+2]*114) / 1000 | 0; a[i] = g; hist[g]++; }
    let lo = 0, hi = 255, n = 0, cut = (w*h) * 0.01; while (lo < 255 && (n += hist[lo]) < cut) lo++; n = 0; while (hi > 0 && (n += hist[hi]) < cut) hi--;
    const k = hi > lo ? 255 / (hi - lo) : 1;
    for (let i = 0; i < a.length; i += 4){ const g = Math.max(0, Math.min(255, (a[i] - lo) * k)); a[i] = a[i+1] = a[i+2] = g; }
    x.putImageData(d, 0, 0); return c;
  }

  /* ---------- pick serial-number candidates out of the label text ---------- */
  const KEY = /\b(S\s*\/\s*N|SN|SER(IAL)?\.?\s*(NO|NUMBER|N[O0])?\.?|PRODUCT\s*(NO|SN|CODE)|EQUIP(MENT)?\s*NO)\b\s*[:.#]?\s*/i;
  function clean(s){ return s.replace(/[|\[\]{}()"'`~,;]/g, "").replace(/^[-.:#/]+|[-.:#/]+$/g, "").toUpperCase(); }
  function looksSN(s){ return s.length >= 5 && s.length <= 32 && /^[A-Z0-9][A-Z0-9\-\/.]*$/.test(s) && (s.match(/\d/g) || []).length >= 3; }
  function candidates(text){
    const out = new Map(); const add = (s, score) => { s = clean(s); if (!looksSN(s)) return; out.set(s, Math.max(out.get(s) || 0, score)); };
    const lines = text.split(/\n+/).map(l => l.trim()).filter(Boolean);
    lines.forEach((l, i) => {
      const m = l.match(KEY);
      if (m){ const rest = l.slice(m.index + m[0].length).trim();
        if (rest){ add(rest.replace(/\s+/g, ""), 100); add(rest.split(/\s+/)[0], 95); }
        else if (lines[i+1]) add(lines[i+1].split(/\s+/)[0], 90); }
      l.split(/\s{2,}|\s/).forEach(tok => { const s = clean(tok); const dig = (s.match(/\d/g) || []).length; add(s, 10 + Math.min(s.length, 20) + dig * 2); });
    });
    return [...out.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]).slice(0, 6);
  }

  /* ---------- confirm sheet ---------- */
  const css = `.snocr-bg{position:fixed;inset:0;background:rgba(10,15,25,.55);z-index:9999;display:flex;align-items:flex-end;justify-content:center}
  .snocr{background:var(--surface,#fff);color:var(--fg,#141b2a);width:100%;max-width:520px;border-radius:14px 14px 0 0;padding:16px 16px calc(16px + env(safe-area-inset-bottom));box-shadow:0 -6px 24px rgba(0,0,0,.25);font:15px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;max-height:92vh;overflow:auto}
  .snocr h3{margin:0 0 4px;font-size:17px}.snocr .sub{margin:0 0 10px;opacity:.75;font-size:13px}
  .snocr img{display:block;width:100%;max-height:200px;object-fit:contain;background:#000;border-radius:8px;margin-bottom:10px}
  .snocr .chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}
  .snocr .chip{border:1px solid var(--line,#d7dce5);background:transparent;color:inherit;border-radius:999px;padding:7px 12px;font:600 14px ui-monospace,Menlo,Consolas,monospace;cursor:pointer}
  .snocr .chip.on{border-color:var(--brand,#002e77);background:var(--brand,#002e77);color:#fff}
  .snocr input[type=text]{width:100%;box-sizing:border-box;font:600 18px ui-monospace,Menlo,Consolas,monospace;padding:10px 12px;border:2px solid var(--focus,#2f6fe0);border-radius:8px;background:var(--surface,#fff);color:inherit;letter-spacing:.5px}
  .snocr .warn{font-size:13px;margin:8px 0 12px;opacity:.85}
  .snocr .acts{display:flex;gap:8px}.snocr .acts button{flex:1;padding:12px;border-radius:8px;font:600 15px system-ui,sans-serif;cursor:pointer;border:1px solid var(--line,#d7dce5);background:transparent;color:inherit}
  .snocr .acts .ok{background:var(--brand,#002e77);border-color:var(--brand,#002e77);color:#fff}
  .snocr .opt{display:flex;align-items:center;gap:8px;margin-top:12px;font-size:13px;opacity:.8}
  .snocr .spin{display:inline-block;width:16px;height:16px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:snspin .8s linear infinite;vertical-align:-3px;margin-inline-end:8px}
  @keyframes snspin{to{transform:rotate(360deg)}}`;
  function ensureCss(){ if (!document.getElementById("snocr-css")){ const s = document.createElement("style"); s.id = "snocr-css"; s.textContent = css; document.head.appendChild(s); } }

  function sheet(file, label){
    ensureCss();
    const bg = document.createElement("div"); bg.className = "snocr-bg notr"; bg.setAttribute("translate", "no");
    const url = URL.createObjectURL(file);
    bg.innerHTML = `<div class="snocr" role="dialog" aria-modal="true" dir="${HE() ? "rtl" : "ltr"}">
      <h3>${t("Read serial number", "קריאת מספר סידורי")}</h3><p class="sub"></p>
      <img alt=""><div class="body"><p><span class="spin"></span>${t("Reading the label…", "קורא את התווית…")}</p></div>
      <div class="acts"><button class="cancel">${t("Cancel", "ביטול")}</button></div>
      <label class="opt"><input type="checkbox" class="auto"> ${t("Read SN photos automatically", "קרא תמונות מספר סידורי אוטומטית")}</label></div>`;
    bg.querySelector(".sub").textContent = label || "";
    bg.querySelector("img").src = url;
    bg.querySelector(".auto").checked = enabled();
    bg.querySelector(".auto").onchange = e => setEnabled(e.target.checked);
    document.body.appendChild(bg);
    let closed = false; const close = () => { if (closed) return; closed = true; URL.revokeObjectURL(url); bg.remove(); };
    bg.addEventListener("click", e => { if (e.target === bg) close(); });
    bg.querySelector(".cancel").onclick = close;
    return {bg, close, get closed(){ return closed; }};
  }

  function showResult(sh, list, current, onFill){
    const body = sh.bg.querySelector(".body"), acts = sh.bg.querySelector(".acts");
    const first = list[0] || "";
    body.innerHTML = `${list.length ? `<p class="sub">${t("Tap the number on the label, then check every character:", "בחר את המספר מהתווית ובדוק כל תו:")}</p><div class="chips"></div>`
      : `<p class="sub">${t("No serial number was found. Type it, or retake the photo closer and straight on.", "לא נמצא מספר סידורי. הקלד אותו, או צלם שוב מקרוב ובזווית ישרה.")}</p>`}
      <input type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" dir="ltr">
      <p class="warn">⚠ ${t("Check these before saving:", "בדוק לפני השמירה:")} <bdi dir="ltr">0/O · 1/I · 5/S · 8/B</bdi>.${current ? " " + t("This replaces the current value.", "יחליף את הערך הנוכחי.") : ""}</p>`;
    const inp = body.querySelector("input"); inp.value = first;
    const chips = body.querySelector(".chips");
    if (chips) list.forEach((s, i) => { const b = document.createElement("button"); b.className = "chip" + (i ? "" : " on"); b.type = "button"; b.textContent = s;
      b.onclick = () => { chips.querySelectorAll(".chip").forEach(c => c.classList.remove("on")); b.classList.add("on"); inp.value = s; inp.focus(); }; chips.appendChild(b); });
    const ok = document.createElement("button"); ok.className = "ok"; ok.textContent = t("Fill in", "מלא");
    ok.onclick = () => { const v = inp.value.trim().toUpperCase(); if (v) onFill(v); sh.close(); };
    inp.addEventListener("keydown", e => { if (e.key === "Enter") ok.click(); });
    acts.appendChild(ok);
  }

  /* ---------- which SN box a photo button belongs to ---------- */
  let pending = null, pendingAt = 0;
  document.addEventListener("click", e => {
    const any = e.target.closest && e.target.closest(".addph,[data-fph],[data-tph]"); if (!any) return;
    pending = null; const b = any.matches("[data-fph],[data-tph]") ? any : null; if (!b) return;
    if (b.dataset.fph && /Photo$/.test(b.dataset.fph)){
      const path = b.dataset.fph.replace(/Photo$/, ""); const el = document.querySelector(`[data-f="${CSS.escape(path)}"]`);
      if (el) pending = {sel: `[data-f="${CSS.escape(path)}"]`, label: el.closest(".field")?.querySelector("label")?.textContent || ""};
    } else if (b.dataset.tph && /^sn/i.test(b.dataset.col || "") && /photo$/i.test(b.dataset.col || "")){
      const col = b.dataset.col.replace(/Photo$/i, "");
      const sel = `input[data-tbl="${CSS.escape(b.dataset.tph)}"][data-row="${b.dataset.row}"][data-col="${CSS.escape(col)}"]`;
      const el = document.querySelector(sel); if (el){ const row = el.closest("tr"); const name = row?.querySelector('input[data-col="name"]')?.value || "";
        pending = {sel, label: (name ? name + " · " : "") + t("Serial number (SN)", "מספר סידורי (SN)")}; }
    }
    pendingAt = Date.now();
  }, true);

  function fill(sel, v){
    const el = document.querySelector(sel); if (!el) return;
    el.value = v; el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true}));
    el.classList.add("snocr-filled"); el.style.transition = "box-shadow .3s"; el.style.boxShadow = "0 0 0 3px var(--pass,#16794a)"; setTimeout(() => { el.style.boxShadow = ""; }, 1600);
  }

  async function run(file, target){
    const sh = sheet(file, target.label);
    try {
      const [w, canvas] = await Promise.all([getWorker(), prep(file)]);
      if (sh.closed) return;
      const {data} = await w.recognize(canvas);
      if (sh.closed) return;
      const cur = document.querySelector(target.sel)?.value || "";
      showResult(sh, candidates(data.text || ""), cur, v => fill(target.sel, v));
    } catch(err){
      if (sh.closed) return;
      sh.bg.querySelector(".body").innerHTML = `<p>${navigator.onLine === false
        ? t("The SN reader isn't on this phone yet. Open the app once with internet, then it works offline.", "קורא המספרים עדיין לא הותקן בטלפון. פתח את האפליקציה פעם אחת עם אינטרנט, ואז הוא יעבוד גם בלי רשת.")
        : t("Couldn't read the label. Type the number instead.", "לא ניתן לקרוא את התווית. הקלד את המספר ידנית.")}</p>`;
    }
  }

  function hook(){
    const inp = document.getElementById("photoInput"); if (!inp || inp.dataset.snocr) return; inp.dataset.snocr = "1";
    inp.addEventListener("change", e => {
      const f = e.target.files && e.target.files[0]; const tgt = pending; pending = null;
      if (!f || !tgt || Date.now() - pendingAt > 10 * 60 * 1000 || !enabled()) return;
      setTimeout(() => run(f, tgt), 50);   // let the form save the photo first
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hook); else hook();

  /* ---------- keep the reader on the phone for offline use ---------- */
  function prefetch(){
    if (!navigator.onLine || !("caches" in window) || !enabled()) return;
    const conn = navigator.connection; if (conn && (conn.saveData || /2g/.test(conn.effectiveType || ""))) return;
    const simd = (() => { try { return WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11])); } catch(e){ return false; } })();
    const files = ["tesseract.min.js", "worker.min.js", simd ? "tesseract-core-simd-lstm.wasm.js" : "tesseract-core-lstm.wasm.js", "eng.traineddata.gz"].map(f => BASE + f);
    caches.match(files[3]).then(hit => { if (!hit) files.forEach(u => fetch(u).catch(() => {})); });
  }
  window.addEventListener("load", () => setTimeout(() => (window.requestIdleCallback || setTimeout)(prefetch), 4000));

  window.HS_SNOCR = { candidates, run: (file, sel, label) => run(file, {sel, label}) };
})();
