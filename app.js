/* PST Monitor — phone view of the PST Project Manager data (read only).
 * Reads an ENCRYPTED copy of pst_projects.json that the PC app uploads to GitHub (secret gist),
 * keeps the last copy on the phone so it works offline, signs in with the PST app users.
 */
"use strict";
const $ = s => document.querySelector(s);
const E = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
};
const OPEN = ["Enquiry", "RFQ", "Quotation", "PO Received", "Design", "Procurement", "Fabrication", "Testing", "Handover"];

// ---------------------------------------------------------------- task logic (same as the PC app)
const STATUSES = {
  "": ["⚪", "Not started", "#AEB8C2", false],
  scheduled: ["🗓", "Scheduled", "#9AA9BA", false],
  progress: ["🔵", "In progress", "#3B7DD8", false],
  workshop: ["🔧", "Workshop doing", "#3E9E5A", false],
  w_supplier: ["⏸", "Waiting supplier reply", "#8E6CC8", true],
  w_customer: ["⏸", "Waiting customer reply", "#2A8F9D", true],
  w_material: ["📦", "Waiting material / order", "#B07D3A", true],
  w_resource: ["🧰", "Resource not available", "#C0605A", true],
  waiting: ["⏸", "Waiting on (other)", "#7A6FA0", true],
};
const SHORT = {w_supplier: "Supplier", w_customer: "Customer", w_material: "Material", w_resource: "No resource", waiting: "Waiting", workshop: "Workshop"};
const D = s => { if (!s) return null; const m = String(s).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const TODAY = () => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate()); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const diff = (a, b) => Math.round((a - b) / 86400000);
const iso = d => d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : "";
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = d => d ? `${WD[d.getDay()]} ${String(d.getDate()).padStart(2, "0")} ${MO[d.getMonth()]}` : "—";
function loadStatuses() {      // v2.10: task statuses are editable in the PC app
  const l = DATA && DATA.settings && DATA.settings.lists && DATA.settings.lists.taskStatuses;
  if (!Array.isArray(l)) return;
  l.forEach(r => { STATUSES[r.key || ""] = [r.icon || "⚪", r.label || "", r.color || "#AEB8C2", !!r.waiting]; });
}
const st = k => STATUSES[k.status || ""] || STATUSES[""];

function span(k) {
  const due = D(k.due); if (!due) return [null, null];
  let s = D(k.start);
  if (!s) s = addDays(due, -(Math.max(1, +k.days || 1) - 1));
  return [s < due ? s : due, due];
}
const isWaiting = k => !k.done && st(k)[3];
const waitDays = k => { const s = D(k.since); return s && isWaiting(k) ? diff(TODAY(), s) : null; };
const followDue = k => { const f = D(k.followUp); return !!f && isWaiting(k) && f <= TODAY(); };
const shouldStart = k => { const [s, d] = span(k); return !!s && !k.done && !k.status && s <= TODAY() && s < d; };
const isLate = k => { const d = span(k)[1]; return !!d && !k.done && d < TODAY(); };
function sIcon(k) { if (k.done) return "✓"; if (k.status === "progress" && k.pct) return `🔵${k.pct}%`; return st(k)[0]; }
function sText(k, short) {
  if (k.done) return "Done";
  let t = short && SHORT[k.status || ""] ? SHORT[k.status] : st(k)[1];
  if (k.status === "progress" && k.pct) t += ` ${k.pct}%`;
  if (st(k)[3] || k.status === "workshop") {
    if (k.waitingOn) t += short ? ` · ${k.waitingOn}` : ` (${k.waitingOn})`;
    const w = waitDays(k); if (w != null) t += ` · ${w}d`;
  }
  return t;
}

// ---------------------------------------------------------------- state
let DATA = LS.get("pst.data", null), SYNCED = LS.get("pst.synced", ""), USER = null;
loadStatuses();
let CFG = LS.get("pst.cfg", {gist: ""});
(() => { const m = location.hash.match(/g=([0-9a-f]{20,})/i); if (m && m[1] !== CFG.gist) { CFG = {gist: m[1]}; LS.set("pst.cfg", CFG); } if (m) history.replaceState(null, "", location.pathname); })();
let VIEW = "today", ERR = "";
const UI = LS.get("pst.ui", {scope: "me", people: [], range: 14, group: "person", tfilter: "open"});
const saveUI = () => LS.set("pst.ui", UI);

const tasks = () => (DATA?.tasks || []);
const projects = () => (DATA?.projects || []);
const proj = c => projects().find(p => p.code === c);
const custName = no => (DATA?.customers || []).find(c => String(c.no) === String(no))?.name || "";
const people = () => {
  const l = [...(DATA?.settings?.lists?.people || [])];
  tasks().forEach(k => { if (k.person && !l.includes(k.person)) l.push(k.person); });
  return l;
};
const role = () => USER?.role || "";
const seeAll = () => ["Admin", "Engineer", "Purchasing"].includes(role());
const seeCost = () => ["Admin", "Engineer"].includes(role());
const me = () => USER?.person || "";
function visibleTasks() {
  return tasks().filter(k => seeAll() || (k.person || "") === me());
}

// ---------------------------------------------------------------- data: encrypted copy on GitHub (uploaded by the PC app)
async function decryptBlob(blob, password) {
  const o = JSON.parse(blob);
  const key0 = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({name: "PBKDF2", hash: "SHA-256", salt: unhex(o.salt), iterations: o.iter},
    key0, {name: "AES-GCM", length: 256}, false, ["decrypt"]);
  const ct = Uint8Array.from(atob(o.ct), c => c.charCodeAt(0));
  let gz;
  try { gz = await crypto.subtle.decrypt({name: "AES-GCM", iv: unhex(o.iv)}, key, ct); }
  catch (e) { throw new Error("WRONGPW"); }
  const txt = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  return {txt, updated: o.updated};
}
async function sync(manual) {
  if (!CFG.gist) { render(); return; }
  if (!navigator.onLine) { ERR = "Offline — showing the copy from " + (SYNCED ? new Date(SYNCED).toLocaleString() : "—"); render(); return; }
  const pw = LS.get("pst.dpw", "");
  if (!pw) { render(); return; }
  $("#bsync").textContent = "…";
  try {
    let blob;
    const r = await fetch(`https://api.github.com/gists/${CFG.gist}?t=${Date.now()}`, {cache: "no-store", headers: {Accept: "application/vnd.github+json"}});
    if (r.ok) {
      const g = await r.json();
      const f = g.files && g.files["pst_data.json"];
      if (!f) throw new Error("data file missing on GitHub — press ⟳ Upload data now in the PC app");
      blob = f.truncated ? await (await fetch(f.raw_url, {cache: "no-store"})).text() : f.content;
    } else if (r.status === 404) {
      throw new Error("link not found — scan the QR code from the PC app again");
    } else if (r.status === 403 || r.status === 429) {
      throw new Error("GitHub is busy (too many refreshes) — try again in a few minutes");
    } else throw new Error("GitHub " + r.status);
    const {txt, updated} = await decryptBlob(blob, pw);
    DATA = JSON.parse(txt); loadStatuses();
    SYNCED = updated || new Date().toISOString();
    try { localStorage.setItem("pst.data", txt); } catch (e) {}
    LS.set("pst.synced", SYNCED);
    ERR = "";
    checkUser();
  } catch (e) {
    if (e.message === "WRONGPW") { LS.del("pst.dpw"); ERR = "Wrong data password"; }
    else ERR = (manual ? "" : "Could not refresh — ") + e.message;
  }
  $("#bsync").textContent = "⟳";
  render();
}

// ---------------------------------------------------------------- PST app sign-in (same users / roles as the PC app)
function hex(buf) { return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join(""); }
function unhex(h) { return new Uint8Array(h.match(/../g).map(x => parseInt(x, 16))); }
async function checkPw(pw, stored) {
  try {
    const [, it, salt, h] = stored.split("$");
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({name: "PBKDF2", hash: "SHA-256", salt: unhex(salt), iterations: +it}, key, 256);
    return hex(bits) === h;
  } catch (e) { return false; }
}
function checkUser() {
  const rem = LS.get("pst.user", null);
  const users = (DATA?.users || []).filter(u => u.active !== false);
  if (!users.length) { USER = {name: "", role: "Admin", person: ""}; return; }   // no sign-in set up on the PC yet
  const u = rem && users.find(x => x.login === rem.login && x.pw === rem.pw);
  USER = u || null;
}

// ---------------------------------------------------------------- rendering
function render() {
  $("#hsub").textContent = (USER?.name ? USER.name + " · " : "") + (SYNCED ? "updated " + new Date(SYNCED).toLocaleString([], {day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit"}) : "not synced yet");
  document.querySelectorAll("nav button").forEach(b => b.classList.toggle("on", b.dataset.v === VIEW));
  const m = $("#main");
  if (!CFG.gist) { m.innerHTML = setupHtml(true); bindSetup(); return; }
  if (!LS.get("pst.dpw", "") && !DATA) {
    m.innerHTML = (ERR ? `<div class="banner err">${E(ERR)}</div>` : "") +
      `<div class="card"><b>Data password</b><p class="muted">The password you chose in the PC app (📱 Phone app). You type it only once on this phone.</p>
       <input id="dpw" type="password" placeholder="data password"><button class="btn" id="bdpw">Open data</button></div>`;
    const go = () => { LS.set("pst.dpw", $("#dpw").value); ERR = ""; sync(true); };
    $("#bdpw").onclick = go; $("#dpw").onkeydown = e => { if (e.key === "Enter") go(); };
    return;
  }
  if (!DATA) {
    m.innerHTML = (ERR ? `<div class="banner err">${E(ERR)}</div>` : "") + `<div class="card">Loading… <button class="btn" id="bretry">Try again</button></div>`;
    $("#bretry").onclick = () => sync(true);
    return;
  }
  if (!USER) { m.innerHTML = loginHtml(); bindLogin(); return; }
  const banner = ERR ? `<div class="banner ${navigator.onLine ? "err" : ""}">${E(ERR)}</div>` : "";
  m.innerHTML = banner + ({today: todayHtml, gantt: ganttHtml, tasks: tasksHtml, projects: projectsHtml, ask: askHtml, settings: () => setupHtml(false)}[VIEW] || todayHtml)();
  bindCommon();
  if (VIEW === "gantt") scrollGanttToToday();
  if (VIEW === "settings") bindSetup();
  if (VIEW === "ask") bindAsk();
}

function taskRow(k, extra) {
  const p = k.project ? `<span class="pill">PST-${E(k.project)}</span>` : "";
  const late = isLate(k), ss = shouldStart(k);
  const cls = late ? "late" : (ss ? "orange" : "");
  const [s, d] = span(k);
  let when = d ? (late ? `${diff(TODAY(), d)}d late · ${fmt(d)}` : `deadline ${fmt(d)}`) : "no date";
  if (s && d && s < d) when += ` · from ${fmt(s)}`;
  return `<div class="row" data-k="${E(k.id)}"><div class="ic">${followDue(k) ? "🔔" : E(sIcon(k))}</div><div class="m">
    <div class="x ${cls}">${p}${E(k.text)}</div>
    <div class="s">${E(k.person || "—")} · <span style="color:${st(k)[2]}">${E(sText(k, true))}</span> · ${E(when)}${extra ? " · " + extra : ""}${ss ? ' · <b class="orange">should have started</b>' : ""}</div></div></div>`;
}
function section(title, list, cls, extra) {
  if (!list.length) return "";
  return `<h3 class="${cls || ""}">${title} (${list.length})</h3><div class="card">${list.map(k => taskRow(k, extra && extra(k))).join("")}</div>`;
}

// v2.23: today's plan (picked tasks with hours + meetings), 🅿 when-free tasks kept out of the daily lists
const ISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const isMeeting = k => k.jobType === "Meeting" || !!k.time;
const freeProj = () => new Set(projects().filter(p => p.flow && p.flow.whenFree).map(p => p.code));
const isFree = (k, fp) => !k.done && !k.pulled && (k.whenFree || (fp || freeProj()).has(k.project));
const onToday = k => { const td = ISO(TODAY()); if (k.done) return false; if (isMeeting(k)) return k.due === td; return !!k.today && k.today <= td; };
const peopleOf = k => [k.person || "—", ...(k.team || [])];
function planHtml(ts, mine) {
  const all = visibleTasks().filter(onToday);
  const list = all.filter(k => !mine || peopleOf(k).includes(me()) );
  if (!list.length) return "";
  const load = {};
  all.forEach(k => (isMeeting(k) ? peopleOf(k) : [k.person || "—"]).forEach(p => load[p] = (load[p] || 0) + (+k.hrs || 0)));
  const chips = Object.entries(load).filter(([p]) => !mine || p === me()).sort((a, b) => b[1] - a[1])
    .map(([p, h]) => `<span class="pill" style="background:${h > 8 ? "#FDECEC" : "#EEF2F8"};color:${h > 8 ? "#C00000" : "#1F3864"}">${E(p)} ${h}/8 h</span>`).join(" ");
  list.sort((a, b) => (a.time ? 0 : 1) - (b.time ? 0 : 1) || String(a.time || "").localeCompare(String(b.time || "")));
  return `<h3>📌 Today's plan (${list.length})</h3><div class="card"><div style="padding:6px 4px">🕗 ${chips}</div>` +
    list.map(k => taskRow(k, (k.time ? `🕙 ${E(k.time)}${k.endTime ? "–" + E(k.endTime) : ""}` + (k.where ? " · " + E(k.where) : "") : "") +
      (!k.time && k.hrs ? `${k.hrs} h` : "") + (!k.time && k.today && k.today < ISO(TODAY()) ? " · ↩ left over" : ""))).join("") + `</div>`;
}

function todayHtml() {
  const t = TODAY();
  const mine = UI.scope === "me" || !seeAll();
  const fp = freeProj();
  const allOpen = visibleTasks().filter(k => !k.done && (!mine || (k.person || "") === me()));
  const freeList = allOpen.filter(k => isFree(k, fp));
  const ts = allOpen.filter(k => !isFree(k, fp) && !onToday(k) && !(isMeeting(k) && k.due < ISO(t)));
  const by = (a, b) => (span(a)[1] || 9e15) - (span(b)[1] || 9e15);
  const chase = ts.filter(followDue);
  const late = ts.filter(isLate).sort(by);
  const today = ts.filter(k => +span(k)[1] === +t);
  const work = ts.filter(k => { const [s, d] = span(k); return s && s <= t && t < d; }).sort(by);
  const soon = ts.filter(k => { const d = span(k)[1]; return d && d > t && d <= addDays(t, 14); }).sort(by);
  const waiting = ts.filter(isWaiting);
  const deliveries = projects().filter(p => OPEN.includes(p.status)).map(p => [D(p.plannedDelivery), p]).filter(([d]) => d && d >= addDays(t, -7) && d <= addDays(t, 30)).sort((a, b) => a[0] - b[0]);
  let h = `<div class="card" style="display:flex;justify-content:space-between;align-items:center"><div><b style="font-size:17px">${fmt(t)} ${t.getFullYear()}</b><div class="muted">${ts.length} open · ${late.length} late · ${waiting.length} waiting</div></div>`;
  if (seeAll()) h += `<div class="chips" style="padding:0"><button class="chip ${mine ? "on" : ""}" data-scope="me">Mine</button><button class="chip ${mine ? "" : "on"}" data-scope="all">Everyone</button></div>`;
  h += `</div>`;
  h += planHtml(ts, mine);
  h += section("🔔 Chase today", chase, "", k => k.ref ? "ref " + E(k.ref) : "");
  h += section("⚠ Late", late, "late");
  h += section("📌 Deadline today", today, "orange");
  h += section("▶ Big tasks to work on now", work, "", k => { const [s, d] = span(k); return `day ${diff(t, s) + 1}/${diff(d, s) + 1}`; });
  h += section("⏳ Coming up — 14 days", soon);
  h += section("⏸ Waiting / blocked", waiting.filter(k => !followDue(k)));
  h += section("🅿 When free", freeList);
  if (deliveries.length && seeAll()) {
    h += `<h3>🚚 Planned deliveries (30 days)</h3><div class="card">` + deliveries.map(([d, p]) =>
      `<div class="row" data-p="${E(p.code)}"><div class="ic">🚚</div><div class="m"><div class="x ${d < t ? "late" : ""}">PST-${E(p.code)} ${E(p.name)}</div><div class="s">${E(custName(p.customerNo))} · ${fmt(d)} · ${E(p.status)}</div></div></div>`).join("") + `</div>`;
  }
  if (!ts.length && !freeList.length) h += `<div class="card muted">Nothing open 🎉</div>`;
  return h;
}

function ganttHtml() {
  const t = TODAY();
  const n = UI.range;
  const start = addDays(t, -((t.getDay() + 6) % 7) - (n >= 28 ? 7 : 0));
  const days = Array.from({length: n}, (_, i) => addDays(start, i));
  const end = days[days.length - 1];
  const DW = n <= 7 ? 46 : (n <= 14 ? 34 : 24), LW = 132;
  let ts = visibleTasks().filter(k => {
    if (UI.people.length && !UI.people.includes(k.person || "(none)")) return false;
    const [s, d] = span(k);
    if (!d) return !k.done;
    if (k.done) return d >= start && s <= end;
    return s <= end || d <= end;
  });
  ts.sort((a, b) => (span(a)[0] || 9e15) - (span(b)[0] || 9e15));
  const groups = new Map();
  ts.forEach(k => { const g = UI.group === "project" ? (k.project || "") : (k.person || "(none)"); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(k); });
  const W = LW + n * DW;
  const x = d => LW + diff(d, start) * DW;
  let h = `<div class="chips">` + [7, 14, 28, 56].map(r => `<button class="chip ${UI.range === r ? "on" : ""}" data-range="${r}">${{7: "Week", 14: "2 weeks", 28: "Month", 56: "2 months"}[r]}</button>`).join("") +
    `<button class="chip ${UI.group === "person" ? "on" : ""}" data-group="person">By person</button><button class="chip ${UI.group === "project" ? "on" : ""}" data-group="project">By project</button></div>`;
  if (seeAll()) h += `<div class="chips"><button class="chip ${UI.people.length ? "" : "on"}" data-person="__all">Everybody</button>` +
    [me(), ...people().filter(p => p !== me())].filter(Boolean).map(p => `<button class="chip ${UI.people.includes(p) ? "on" : ""}" data-person="${E(p)}">${p === me() ? "🙋 " : ""}${E(p)}</button>`).join("") + `</div>`;
  h += `<div class="gwrap" id="gwrap"><div class="gin" style="width:${W}px">`;
  h += `<div class="ghead"><div class="gcorner" style="width:${LW}px">${MO[start.getMonth()]} ${start.getFullYear()}</div>` +
    days.map(d => `<div class="gday ${+d === +t ? "td" : (d.getDay() % 6 === 0 ? "we" : "")}" style="width:${DW}px">${DW >= 34 ? WD[d.getDay()].slice(0, 2) : WD[d.getDay()][0]}<br>${d.getDate() === 1 ? MO[d.getMonth()] : d.getDate()}</div>`).join("") + `</div>`;
  // shading for weekends / today (full height)
  let bg = "";
  days.forEach(d => { if (d.getDay() % 6 === 0 || +d === +t) bg += `<div class="gbg" style="left:${x(d)}px;width:${DW}px;background:${+d === +t ? "#fff4e3" : "#f5f7f9"}"></div>`; });
  let rows = "";
  // project dates row
  if (seeAll()) {
    const ev = projects().filter(p => OPEN.includes(p.status)).flatMap(p => [["🚚", D(p.plannedDelivery), p], ["📌", D(p.requiredDate), p]]).filter(([, d]) => d && d >= start && d <= end);
    if (ev.length) rows += `<div class="grow"><div class="glab" style="width:${LW}px"><div class="a" style="color:#a35400;font-weight:600">🚚📌 Project dates</div></div>` +
      ev.map(([i, d, p]) => `<div class="ev" data-p="${E(p.code)}" style="left:${x(d) + DW / 2 - 8}px">${i}</div>`).join("") + `</div>`;
  }
  for (const [g, ks] of groups) {
    const lab = UI.group === "project" ? (g ? `PST-${g} ${proj(g)?.name || ""}` : "No project") : g;
    const late = ks.filter(isLate).length, wait = ks.filter(isWaiting).length;
    rows += `<div class="grow grp"><div class="glab" style="width:${LW}px;display:block"><div class="a">${E(lab)}</div><div class="b" style="font-weight:400">${ks.filter(k => !k.done).length} open${late ? ` · <b class="late">${late} late</b>` : ""}${wait ? ` · ${wait} waiting` : ""}</div></div></div>`;
    for (const k of ks) {
      const [s, d] = span(k);
      const sub = UI.group === "project" ? (k.person || "—") : (k.project ? "PST-" + k.project : "");
      rows += `<div class="grow" data-k="${E(k.id)}"><div class="glab" style="width:${LW}px"><div class="a ${isLate(k) ? "late" : ""}">${followDue(k) ? "🔔" : E(sIcon(k))} ${E(k.text)}</div><div class="b">${E(sub)} · ${E(sText(k, true))}</div></div>`;
      if (!d) { rows += `<div style="padding:10px 8px;font-size:11px;color:#9aa3a9">no deadline</div></div>`; continue; }
      const a = s < start ? start : s, b = d > end ? end : d;
      if (isLate(k)) {
        const ta = addDays(d, 1) < start ? start : addDays(d, 1), tb = t > end ? end : t;
        if (ta <= tb) rows += `<div class="tail" style="left:${x(ta)}px;width:${(diff(tb, ta) + 1) * DW}px"></div><div class="tailt" style="left:${x(tb) + DW + 3}px">${diff(t, d)}d late</div>`;
      }
      if (b >= start && a <= end && a <= b) {
        const cls = ["bar", isWaiting(k) ? "str" : "", k.done ? "done" : "", shouldStart(k) ? "ol" : ""].join(" ");
        const col = st(k)[2];
        const label = isWaiting(k) || k.status === "workshop" ? sText(k, true) : (k.status === "progress" && k.pct ? `${k.pct}% ` : "") + k.text;
        rows += `<div class="${cls}" style="left:${x(a) + 1}px;width:${Math.max(6, (diff(b, a) + 1) * DW - 2)}px;background-color:${isWaiting(k) ? col + "88" : col}">${E(label)}</div>`;
        if (d <= end) rows += `<div class="flag" style="left:${x(d) + DW - 2}px;background:${isLate(k) ? "#C0392B" : "#1e2a33"}"></div>`;
      } else if (d < start && !isLate(k)) {
        rows += `<div style="padding:10px 8px;font-size:11px;color:#9aa3a9">◀ ${fmt(d)}</div>`;
      } else if (s > end) {
        rows += `<div style="position:absolute;right:6px;top:10px;font-size:11px;color:#9aa3a9">starts ${fmt(s)} ▶</div>`;
      }
      rows += `</div>`;
    }
  }
  if (!ts.length) rows += `<div class="grow"><div class="glab" style="width:${W}px;color:#9aa3a9">Nothing to show</div></div>`;
  const tl = (+t >= +start && +t <= +end) ? `<div class="today" style="left:${x(t) + DW / 2}px"></div>` : "";
  h += `<div style="position:relative">${bg}${rows}${tl}</div></div></div>`;
  h += `<p class="muted">Tap a bar for details · striped = waiting · red tail = late · orange outline = should have started · 🔔 = chase</p>`;
  return h;
}
function scrollGanttToToday() {
  const w = $("#gwrap"); if (!w) return;
  const n = UI.range, DW = n <= 7 ? 46 : (n <= 14 ? 34 : 24);
  const t = TODAY(), start = addDays(t, -((t.getDay() + 6) % 7) - (n >= 28 ? 7 : 0));
  w.scrollLeft = Math.max(0, diff(t, start) * DW - 2 * DW);
}

function tasksHtml() {
  const t = TODAY();
  const f = UI.tfilter;
  let ts = visibleTasks().filter(k => {
    if (UI.people.length && !UI.people.includes(k.person || "(none)")) return false;
    if (f === "done") return k.done;
    if (k.done) return false;
    if (f === "late") return isLate(k);
    if (f === "waiting") return isWaiting(k);
    if (f === "chase") return followDue(k);
    return true;
  });
  const q = (UI.q || "").toLowerCase();
  if (q) ts = ts.filter(k => (k.text + " " + k.project + " " + k.person + " " + (k.note || "") + " " + (k.waitingOn || "") + " " + (proj(k.project)?.name || "")).toLowerCase().includes(q));
  ts.sort((a, b) => (span(a)[1] || 9e15) - (span(b)[1] || 9e15));
  let h = `<input id="q" placeholder="🔍 search task, project, supplier…" value="${E(UI.q || "")}" style="margin-bottom:8px">`;
  h += `<div class="chips">` + [["open", "Open"], ["late", "⚠ Late"], ["waiting", "⏸ Waiting"], ["chase", "🔔 Chase"], ["done", "✓ Done"]].map(([k, l]) => `<button class="chip ${f === k ? "on" : ""}" data-tf="${k}">${l}</button>`).join("") + `</div>`;
  if (seeAll()) h += `<div class="chips"><button class="chip ${UI.people.length ? "" : "on"}" data-person="__all">Everybody</button>` +
    [me(), ...people().filter(p => p !== me())].filter(Boolean).map(p => `<button class="chip ${UI.people.includes(p) ? "on" : ""}" data-person="${E(p)}">${p === me() ? "🙋 " : ""}${E(p)}</button>`).join("") + `</div>`;
  if (f === "done") return h + section("✓ Done", ts.reverse().slice(0, 80));
  const wk = addDays(t, 6 - ((t.getDay() + 6) % 7));
  const g = {late: [], today: [], week: [], later: [], nodate: []};
  ts.forEach(k => { const d = span(k)[1]; if (!d) g.nodate.push(k); else if (d < t) g.late.push(k); else if (+d === +t) g.today.push(k); else if (d <= wk) g.week.push(k); else g.later.push(k); });
  h += section("⚠ Late", g.late, "late") + section("📌 Today", g.today, "orange") + section("This week", g.week) + section("Later", g.later) + section("No date", g.nodate);
  if (!ts.length) h += `<div class="card muted">No tasks</div>`;
  return h;
}

function projectsHtml() {
  if (!seeAll()) return `<div class="card muted">Projects are not shown for your role.</div>`;
  const q = (UI.pq || "").toLowerCase();
  let ps = projects().filter(p => UI.pall || OPEN.includes(p.status));
  if (q) ps = ps.filter(p => (p.code + " " + p.name + " " + custName(p.customerNo) + " " + (p.poNo || "")).toLowerCase().includes(q));
  const pr = {High: 0, Medium: 1, Low: 2};
  ps.sort((a, b) => (pr[a.priority] ?? 3) - (pr[b.priority] ?? 3) || (D(a.plannedDelivery) || 9e15) - (D(b.plannedDelivery) || 9e15));
  let h = `<input id="pq" placeholder="🔍 search project, customer, PO…" value="${E(UI.pq || "")}" style="margin-bottom:8px">
    <div class="chips"><button class="chip ${UI.pall ? "" : "on"}" data-pall="0">Open (${projects().filter(p => OPEN.includes(p.status)).length})</button><button class="chip ${UI.pall ? "on" : ""}" data-pall="1">All (${projects().length})</button></div><div class="card">`;
  const t = TODAY();
  h += ps.map(p => {
    const d = D(p.plannedDelivery);
    const open = tasks().filter(k => k.project === p.code && !k.done);
    const late = open.filter(isLate).length;
    return `<div class="row" data-p="${E(p.code)}"><div class="ic">${p.priority === "High" ? "🔴" : (p.priority === "Low" ? "⚪" : "🟠")}</div><div class="m">
      <div class="x">PST-${E(p.code)} ${E(p.name)}</div>
      <div class="s">${E(custName(p.customerNo))} · <b>${E(p.status)}</b>${d ? ` · 🚚 <span class="${d < t ? "late" : ""}">${fmt(d)}</span>` : ""}${open.length ? ` · ${open.length} tasks` : ""}${late ? ` · <span class="late">${late} late</span>` : ""}${p.waitingOn ? ` · ⏸ ${E(p.waitingOn)}` : ""}</div></div></div>`;
  }).join("") + `</div>`;
  return h;
}

// ---------------------------------------------------------------- 🤖 Ask Claude (uses the Claude app / subscription)
const PRESETS = [
  ["📅", "Plan my day", "Plan my day for today: time slots from 8:30 to 17:30, most urgent first. Then group what I must ask each person into ONE combined message per person (ready to send on WhatsApp)."],
  ["🔔", "Who to chase", "Which tasks are waiting or late because of other people (suppliers, customers, colleagues, workshop)? For each person/company write ONE short polite chase message I can send now. Include ref numbers."],
  ["⚠️", "Risk check", "Which projects or tasks are at risk of missing their deadline or planned delivery? Explain why in one line each and what I should do today to recover. Most serious first."],
  ["📊", "Report for Boss", "Write a short weekly status report for my Boss: per project one line (status, what was done, next step, any problem). Then a short list of decisions or help I need from him."],
  ["🗓️", "This week", "Make my plan for the rest of this week, day by day, using deadlines, start dates and waiting items. Put big tasks early enough."],
];
function shortDate(s) { const d = D(s); return d ? `${d.getDate()} ${MO[d.getMonth()]}` : ""; }
function buildContext(onlyProject) {
  const t = TODAY();
  const ts = visibleTasks().filter(k => !k.done && (!onlyProject || k.project === onlyProject));
  ts.sort((a, b) => (span(a)[1] || 9e15) - (span(b)[1] || 9e15));
  const lines = [];
  for (const k of ts.slice(0, 90)) {
    const [s, d] = span(k);
    const bits = [k.project ? "PST-" + k.project : "", k.text, "who:" + (k.person || "-"), "status:" + sText(k)];
    if (d) bits.push((s && s < d ? `start ${shortDate(iso(s))} ` : "") + "deadline " + shortDate(k.due) + (isLate(k) ? ` (LATE ${diff(t, d)}d)` : ""));
    else bits.push("no deadline");
    if (isWaiting(k) && k.followUp) bits.push("follow-up " + shortDate(k.followUp) + (followDue(k) ? " (DUE)" : ""));
    if (k.ref) bits.push("ref " + k.ref);
    if (k.eta) bits.push("ETA " + shortDate(k.eta));
    if (k.note) bits.push("note: " + String(k.note).replace(/\s+/g, " ").slice(0, 110));
    lines.push("- " + bits.filter(Boolean).join(" | "));
  }
  if (ts.length > 90) lines.push(`(+${ts.length - 90} more tasks not listed)`);
  const pl = [];
  if (seeAll()) {
    let ps = projects().filter(p => OPEN.includes(p.status) && (!onlyProject || p.code === onlyProject));
    if (onlyProject && !ps.length) ps = projects().filter(p => p.code === onlyProject);
    for (const p of ps.slice(0, 60)) {
      const b = [`PST-${p.code} ${p.name}`, custName(p.customerNo), p.status, p.priority ? p.priority + " prio" : ""];
      if (p.nextAction) b.push("next: " + p.nextAction);
      if (p.waitingOn) b.push("waiting: " + p.waitingOn);
      if (p.poNo) b.push("PO " + p.poNo);
      if (p.requiredDate) b.push("required " + shortDate(p.requiredDate));
      if (p.plannedDelivery) b.push("delivery " + shortDate(p.plannedDelivery));
      if (onlyProject) {
        if (p.notes) b.push("notes: " + String(p.notes).replace(/\s+/g, " ").slice(0, 300));
        if (seeCost() && p.costing && (p.costing.sell || p.costing.cost)) b.push(`sell ${p.costing.sell || "-"} / cost ${p.costing.cost || "-"} ${p.costing.currency || ""}`);
        (p.items || []).slice(0, 25).forEach(i => b.push(`item: ${i.desc || i.description || ""} ${[i.supplier, i.po, i.status].filter(Boolean).join(" ")}`));
      }
      pl.push("- " + b.filter(Boolean).join(" | "));
    }
  }
  return `Today is ${fmt(t)} ${t.getFullYear()}. I am ${USER?.name || "the engineer"} at PS Technology & System Solutions (PST), Singapore — offshore/marine hydraulic power units. ` +
    `Data below is from my PST Project Manager (exported ${SYNCED ? new Date(SYNCED).toLocaleString() : "?"}).\n\n` +
    `OPEN TASKS${onlyProject ? " (project PST-" + onlyProject + ")" : ""}:\n${lines.join("\n") || "(none)"}\n\n` +
    (pl.length ? `OPEN PROJECTS:\n${pl.join("\n")}\n\n` : "");
}
function buildPrompt(question, onlyProject) {
  return buildContext(onlyProject) + `QUESTION: ${question}\n\n` +
    `Answer in Burmese (keep names, PST codes, part numbers and draft messages to others in English). Short, for a phone screen. Use only this data; say if something is missing.`;
}
async function askClaude(question, onlyProject) {
  const prompt = buildPrompt(question, onlyProject);
  try { await navigator.clipboard.writeText(prompt); } catch (e) {}
  LS.set("pst.lastq", question);
  const url = "https://claude.ai/new?q=" + encodeURIComponent(prompt);
  if (url.length > 15000) {                   // very long: use the Android share sheet instead of a link
    if (navigator.share) { try { await navigator.share({text: prompt}); return; } catch (e) { if (e.name === "AbortError") return; } }
  }
  if (/Android/i.test(navigator.userAgent)) {
    // open the Claude app itself (package com.anthropic.claude); if it can't, Chrome opens claude.ai instead
    location.href = "intent://claude.ai/new?q=" + encodeURIComponent(prompt) +
      "#Intent;scheme=https;package=com.anthropic.claude;S.browser_fallback_url=" + encodeURIComponent(url) + ";end";
    return;
  }
  location.href = url;
}
async function shareClaude(question, onlyProject) {
  const prompt = buildPrompt(question, onlyProject);
  try { await navigator.clipboard.writeText(prompt); } catch (e) {}
  if (navigator.share) { try { await navigator.share({text: prompt}); } catch (e) {} }
  else alert("Copied. Open Claude and paste.");
}
function askHtml() {
  const ts = visibleTasks().filter(k => !k.done);
  let h = `<div class="card"><b>🤖 Ask Claude</b><div class="muted">Opens your Claude app with today's PST data and the question already filled in — just press send. Press ◀ Back to return here.</div></div>`;
  h += `<div class="card">` + PRESETS.map(([i, l, q], n) => `<div class="row" data-ask="${n}"><div class="ic">${i}</div><div class="m"><div class="x">${E(l)}</div><div class="s">${E(q.slice(0, 90))}…</div></div><div class="ic">›</div></div>`).join("") + `</div>`;
  h += `<h3>✏️ My own question</h3><div class="card"><textarea id="askq" rows="3" style="width:100%;font-size:15px;padding:8px;border:1px solid #cdd6df;border-radius:8px" placeholder="e.g. What should I ask Yuki today? / Which supplier is slowest?">${E(LS.get("pst.askdraft", ""))}</textarea>
    <button class="btn" id="bask">Ask Claude</button><button class="btn sec" id="bshare">Share to… (if Claude does not open)</button></div>`;
  h += `<p class="muted">Sends ${ts.length} open tasks${seeAll() ? " and open projects" : ""}. Cost / margin are not sent. The text is also copied — if Claude opens empty, long-press the message box → Paste.</p>`;
  return h;
}
function bindAsk() {
  document.querySelectorAll("[data-ask]").forEach(el => el.onclick = () => askClaude(PRESETS[+el.dataset.ask][2]));
  const q = $("#askq");
  if (q) {
    q.oninput = () => LS.set("pst.askdraft", q.value);
    $("#bask").onclick = () => { if (q.value.trim()) askClaude(q.value.trim()); };
    $("#bshare").onclick = () => { if (q.value.trim()) shareClaude(q.value.trim()); };
  }
}

// ---------------------------------------------------------------- detail sheets
function openSheet(html) { $("#sheet").innerHTML = `<div class="grab"></div>` + html; $("#sheet").classList.add("on"); $("#shade").classList.add("on"); $("#sheet").scrollTop = 0; bindSheet(); }
function closeSheet() { $("#sheet").classList.remove("on"); $("#shade").classList.remove("on"); }
const kv = (k, v) => v ? `<div class="kv"><b>${k}</b><span>${v}</span></div>` : "";
function taskSheet(id) {
  const k = tasks().find(x => x.id === id); if (!k) return;
  const p = proj(k.project);
  const [s, d] = span(k);
  const t = TODAY();
  let when = d ? `${fmt(s)} → <b>${fmt(d)}</b> (${diff(d, s) + 1} day${+d === +s ? "" : "s"})` : "no deadline";
  if (isLate(k)) when += ` · <b class="late">${diff(t, d)} days late</b>`;
  else if (d && !k.done) when += ` · in ${diff(d, t)}d`;
  openSheet(`<div style="font-size:17px;font-weight:600;color:#1F3864">${E(k.text)}</div>
    <div class="muted" style="margin:4px 0 8px">${p ? `PST-${E(p.code)} ${E(p.name)} · ${E(custName(p.customerNo))}` : "No project"}</div>
    ${kv("Status", `${E(sIcon(k))} ${E(sText(k))}`)}
    ${kv("Person", E(k.person || "—"))}
    ${kv("Dates", when)}
    ${shouldStart(k) ? kv("⚠", '<b class="orange">Start date passed — not started</b>') : ""}
    ${isWaiting(k) ? kv("Waiting on", E(k.waitingOn || "—") + (k.since ? ` · since ${fmt(D(k.since))}` : "")) : ""}
    ${isWaiting(k) && k.followUp ? kv("Follow up", (followDue(k) ? "🔔 <b>now</b> — " : "") + fmt(D(k.followUp))) : ""}
    ${kv("Ref", E(k.ref || ""))}${kv("ETA", k.eta ? fmt(D(k.eta)) : "")}
    ${kv("Job type", E(k.jobType || ""))}
    ${kv("Note", E(k.note || ""))}
    ${kv("Changed", k.changedBy ? E(k.changedBy) + " · " + E(String(k.changedAt || "").slice(0, 16).replace("T", " ")) + " UTC" : "")}
    ${p && seeAll() ? `<button class="btn sec" data-p="${E(p.code)}">📁 Open project PST-${E(p.code)}</button>` : ""}
    <button class="btn" data-close>Close</button>
    <p class="muted">To change this task use the PC app (phone view is read only).</p>`);
}
function projectSheet(code) {
  const p = proj(code); if (!p || !seeAll()) return;
  const ts = tasks().filter(k => k.project === code).sort((a, b) => (a.done - b.done) || ((span(a)[1] || 9e15) - (span(b)[1] || 9e15)));
  let phases = p.phases;
  if (typeof phases === "string") { try { phases = JSON.parse(phases.replace(/'/g, '"')); } catch (e) { phases = []; } }
  const items = p.items || [];
  const cost = p.costing || {};
  openSheet(`<div style="font-size:17px;font-weight:600;color:#1F3864">PST-${E(p.code)} ${E(p.name)}</div>
    <div class="muted" style="margin:4px 0 8px">${E(custName(p.customerNo))} · ${E(p.type || "")}</div>
    ${kv("Status", `<b>${E(p.status)}</b> · ${E(p.priority || "")} priority`)}
    ${kv("Next action", E(p.nextAction || ""))}${kv("Waiting on", E(p.waitingOn || ""))}
    ${kv("Enquiry", p.enquiryDate ? fmt(D(p.enquiryDate)) : "")}${kv("Quote no.", E(p.quoteNo || ""))}
    ${kv("PO", E([p.poNo, p.poDate ? fmt(D(p.poDate)) : ""].filter(Boolean).join(" · ")))}
    ${kv("Required", p.requiredDate ? fmt(D(p.requiredDate)) : "")}${kv("Planned delivery", p.plannedDelivery ? fmt(D(p.plannedDelivery)) : "")}
    ${seeCost() && (cost.sell || cost.cost) ? kv("Sell / cost", `${E(cost.currency || "")} ${E(cost.sell || "—")} / ${E(cost.cost || "—")}`) : ""}
    ${kv("Notes", E(p.notes || ""))}
    ${Array.isArray(phases) && phases.length ? `<h3>Phases</h3><div class="card">${phases.map(ph => `<div class="row"><div class="m"><div class="x">${E(ph.name)}</div><div class="s">${fmt(D(ph.start))} → ${fmt(D(ph.end))}</div></div></div>`).join("")}</div>` : ""}
    ${ts.length ? `<h3>Tasks (${ts.filter(k => !k.done).length} open)</h3><div class="card">${ts.map(k => taskRow(k)).join("")}</div>` : ""}
    ${items.length ? `<h3>Items (${items.length})</h3><div class="card">${items.map(i => `<div class="row"><div class="m"><div class="x">${E(i.desc || i.description || "")}</div><div class="s">${E([i.supplier, i.po, i.status].filter(Boolean).join(" · "))}</div></div></div>`).join("")}</div>` : ""}
    <button class="btn sec" id="baskp">🤖 Ask Claude: status summary of this project</button>
    <button class="btn" data-close>Close</button>`);
  $("#baskp").onclick = () => askClaude(`Give me a status summary of project PST-${code}: where it stands, what is late or waiting, risks, and the next 3 actions with who does them. Then a 4-line update I can send to the customer.`, code);
}

// ---------------------------------------------------------------- login / setup screens
function loginHtml() {
  const users = (DATA?.users || []).filter(u => u.active !== false);
  return `<div class="card"><b>PST sign in</b><p class="muted">Same user and password as the PC app.</p>
    <select id="lu">${users.map(u => `<option value="${E(u.login)}">${E(u.name)} (${E(u.role)})</option>`).join("")}</select>
    <input id="lp" type="password" placeholder="password" style="margin-top:8px">
    <button class="btn" id="bl">Sign in</button><div id="lerr" class="late" style="margin-top:8px"></div></div>`;
}
function bindLogin() {
  const last = LS.get("pst.lastlogin", ""); if (last) $("#lu").value = last;
  const go = async () => {
    const u = (DATA.users || []).find(x => x.login === $("#lu").value);
    if (u && await checkPw($("#lp").value, u.pw)) {
      LS.set("pst.user", {login: u.login, pw: u.pw}); LS.set("pst.lastlogin", u.login);
      USER = u; if (!seeAll()) UI.people = []; render();
    } else { $("#lerr").textContent = "Wrong password"; }
  };
  $("#bl").onclick = go; $("#lp").onkeydown = e => { if (e.key === "Enter") go(); };
}
function setupHtml(first) {
  return `<div class="card"><b>${first ? "Welcome to PST Monitor" : "Settings"}</b>
    ${first ? `<p>On the PC open <b>PST Project Manager → 📱 Phone app</b> and scan the QR code with this phone's camera.</p>
      <p class="muted">Or paste the phone link here:</p>` : `<p class="muted">Phone link (from the PC app):</p>`}
    <input id="plink" placeholder="https://…github.io/pst-monitor/#g=…" value="${CFG.gist ? E(location.origin + location.pathname + "#g=" + CFG.gist) : ""}">
    <button class="btn" id="bsave">Save</button>
    ${first ? "" : `<button class="btn sec" id="bdpwc">Change data password</button><button class="btn sec" id="bout">Sign out (PST user)</button>
      <p class="muted">Last data from PC: ${SYNCED ? E(new Date(SYNCED).toLocaleString()) : "—"}</p>`}
    </div>`;
}
function bindSetup() {
  $("#bsave").onclick = () => {
    const m = ($("#plink").value || "").match(/[#&?]g=([0-9a-f]{20,})/i) || ($("#plink").value || "").match(/^([0-9a-f]{20,})$/i);
    if (!m) { alert("Paste the full link from the PC app (it ends with #g=…)"); return; }
    CFG = {gist: m[1]}; LS.set("pst.cfg", CFG); VIEW = "today"; sync(true);
  };
  if ($("#bdpwc")) $("#bdpwc").onclick = () => { LS.del("pst.dpw"); DATA = null; LS.del("pst.data"); VIEW = "today"; render(); };
  if ($("#bout")) $("#bout").onclick = () => { LS.del("pst.user"); USER = null; VIEW = "today"; render(); };
}

// ---------------------------------------------------------------- events
function bindCommon() {
  document.querySelectorAll("#main [data-k]").forEach(el => el.onclick = () => taskSheet(el.dataset.k));
  document.querySelectorAll("#main [data-p]").forEach(el => el.onclick = e => { e.stopPropagation(); projectSheet(el.dataset.p); });
  document.querySelectorAll("[data-scope]").forEach(el => el.onclick = () => { UI.scope = el.dataset.scope; saveUI(); render(); });
  document.querySelectorAll("[data-range]").forEach(el => el.onclick = () => { UI.range = +el.dataset.range; saveUI(); render(); });
  document.querySelectorAll("[data-group]").forEach(el => el.onclick = () => { UI.group = el.dataset.group; saveUI(); render(); });
  document.querySelectorAll("[data-tf]").forEach(el => el.onclick = () => { UI.tfilter = el.dataset.tf; saveUI(); render(); });
  document.querySelectorAll("[data-pall]").forEach(el => el.onclick = () => { UI.pall = el.dataset.pall === "1"; saveUI(); render(); });
  document.querySelectorAll("[data-person]").forEach(el => el.onclick = () => {
    const p = el.dataset.person;
    if (p === "__all") UI.people = [];
    else UI.people = UI.people.includes(p) ? UI.people.filter(x => x !== p) : [...UI.people, p];
    saveUI(); render();
  });
  const q = $("#q"); if (q) q.oninput = () => { UI.q = q.value; const pos = q.selectionStart; render(); const q2 = $("#q"); q2.focus(); q2.setSelectionRange(pos, pos); };
  const pq = $("#pq"); if (pq) pq.oninput = () => { UI.pq = pq.value; const pos = pq.selectionStart; render(); const q2 = $("#pq"); q2.focus(); q2.setSelectionRange(pos, pos); };
}
function bindSheet() {
  document.querySelectorAll("#sheet [data-close]").forEach(el => el.onclick = closeSheet);
  document.querySelectorAll("#sheet [data-k]").forEach(el => el.onclick = () => taskSheet(el.dataset.k));
  document.querySelectorAll("#sheet [data-p]").forEach(el => el.onclick = () => projectSheet(el.dataset.p));
}
$("#shade").onclick = closeSheet;
$("#nav").onclick = e => { const b = e.target.closest("button"); if (!b) return; VIEW = b.dataset.v; closeSheet(); render(); window.scrollTo(0, 0); };
$("#bsync").onclick = () => sync(true);
$("#bmenu").onclick = () => { VIEW = VIEW === "settings" ? "today" : "settings"; render(); };
window.addEventListener("hashchange", () => {
  const m = location.hash.match(/g=([0-9a-f]{20,})/i);
  if (m) { CFG = {gist: m[1]}; LS.set("pst.cfg", CFG); history.replaceState(null, "", location.pathname); render(); sync(true); }
});
window.addEventListener("online", () => sync(false));
window.addEventListener("offline", () => { ERR = "Offline — showing the last copy"; render(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - Date.parse(SYNCED || 0) > 120000) sync(false); });

// ---------------------------------------------------------------- start
(async () => {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  if (DATA) checkUser();
  render();
  if (CFG.gist && LS.get("pst.dpw", "")) sync(false);
  setInterval(() => { if (!document.hidden) sync(false); }, 5 * 60000);
})();
