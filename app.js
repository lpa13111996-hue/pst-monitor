/* PST Monitor — phone view of the PST Project Manager data (today's work, small changes).
 * Reads an ENCRYPTED copy of pst_projects.json that the PC app uploads to GitHub (secret gist),
 * keeps the last copy on the phone so it works offline, signs in with the PST app users.
 * Changes made here go back encrypted in this phone's own file; the PC app checks and applies them.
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
let VIEW = "today", ERR = "", EFF = null, HOL = null;
let PEND = LS.get("pst.pend", []), REFUSED = LS.get("pst.refused", []);
const DEV = LS.get("pst.dev", "") || (() => { const d = [...crypto.getRandomValues(new Uint8Array(4))].map(b => b.toString(16).padStart(2, "0")).join(""); LS.set("pst.dev", d); return d; })();
const UI = {scope: "me", tfilter: "open", ...LS.get("pst.ui", {})};
const saveUI = () => LS.set("pst.ui", UI);

const tasks = () => EFF || (EFF = overlay());          // PC data + the changes of this phone the PC has not taken yet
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
  return tasks().filter(k => seeAll() || peopleOf(k).includes(me()));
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
    const get = h => fetch(`https://api.github.com/gists/${CFG.gist}?t=${Date.now()}`, {cache: "no-store", headers: {Accept: "application/vnd.github+json", ...h}});
    let r = await get(phoneKey() ? {Authorization: "Bearer " + phoneKey()} : {});
    if (r.status === 401) r = await get({});                          // the key was removed on GitHub: reading still works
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
    DATA = JSON.parse(txt); EFF = HOL = PLAN = null; loadStatuses(); settle();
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
  push();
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

// ---------------------------------------------------------------- working days (same rule as the PC: Mon–Fri, not a holiday)
const H = () => { if (!HOL) HOL = new Set((DATA?.settings?.lists?.holidays || []).map(x => String(x).trim().slice(0, 10))); return HOL; };
const isWork = d => d.getDay() % 6 !== 0 && !H().has(iso(d));
function nextWork(d) { let n = 0; while (!isWork(d) && n++ < 60) d = addDays(d, 1); return d; }
function workLen(a, b) { let n = 0; for (let d = a, i = 0; d <= b && i < 800; d = addDays(d, 1), i++) if (isWork(d)) n++; return Math.max(1, n); }
function endFor(s, n) { let d = s; while (n-- > 1) d = nextWork(addDays(d, 1)); return d; }
function nextMon() { const t = TODAY(); return nextWork(addDays(t, 7 - ((t.getDay() + 6) % 7))); }
function datesFor(k, s, n) {
  const e = endFor(s, n), o = {due: iso(e), start: n > 1 ? iso(s) : "", days: diff(e, s) + 1};
  if (k.today && s > TODAY()) o.today = "";                       // it was picked for today's plan: not any more
  return o;
}

// ---------------------------------------------------------------- changes made on this phone
// Every change goes into PEND, shows at once, is sent (encrypted) to this phone's own file, and leaves PEND
// when the PC has answered (DATA.phoneApplied). Nothing is lost without internet.
const phoneKey = () => DATA?.phoneKey || "";
const canSend = () => !!phoneKey() && !!USER?.login;
const canTouch = k => !canSend() ? null : seeAll() ? "full" : peopleOf(k).includes(me()) && me() ? "status" : null;   // like the PC app
const uid = () => hex(crypto.getRandomValues(new Uint8Array(6)));
const savePend = () => { LS.set("pst.pend", PEND); EFF = PLAN = null; };
function applyTo(k, c) {
  for (const f in c.set || {}) if (!["send", "part", "asked"].includes(f)) k[f] = c.set[f][1];
  if (c.set && c.set.send) k.today = c.set.send[1];
  if (c.set && c.set.asked) {
    let d = addDays(D(c.at) || TODAY(), c.set.asked[1]); while (d.getDay() % 6 === 0) d = addDays(d, 1);
    k.lastChased = iso(TODAY()); k.followUp = iso(d); k.today = "";
    if (!["w_customer", "w_supplier", "waiting", "w_other"].includes(k.status)) k.status = "w_customer";
    k.since = k.since || iso(TODAY());
  }
  if (c.set && c.set.status) {
    if (STATUSES[k.status || ""]?.[3]) { k.since = k.since || c.at.slice(0, 10); k.followUp = k.followUp || iso(addDays(D(c.at) || TODAY(), 2)); } else k.since = k.followUp = "";
  }
  if (c.note) k.note = ((k.note || "") + "\n" + c.note).trim();
  k._p = true;
}
function overlay() {
  const l = (DATA?.tasks || []).slice();
  for (const c of PEND) {
    if (c.new) { if (!l.some(k => k.id === c.new.id)) l.push({...c.new, _p: true}); continue; }
    const i = l.findIndex(k => k.id === c.task); if (i < 0) continue;
    l[i] = {...l[i]}; applyTo(l[i], c);
  }
  return l;
}
function change(id, fields, msg, note) {
  const k = tasks().find(x => x.id === id); if (!k || !canTouch(k)) return;
  const set = {};
  for (const f in fields) { const o = k[f] ?? (f === "done" ? false : ""); if (o !== fields[f]) set[f] = [o, fields[f]]; }
  if (!Object.keys(set).length && !note) return;
  const c = {id: "C-" + uid(), at: new Date().toISOString(), by: USER.login, task: id, set};
  if (note) c.note = note;
  queue(c, msg);
}
// v3.7 "send" = 📌 on a day, "part" = only this day's work, "asked" = asked again (the PC does the same as its own buttons)
function act(id, field, old, val, msg) {
  const k = tasks().find(x => x.id === id); if (!k || !canTouch(k)) return;
  queue({id: "C-" + uid(), at: new Date().toISOString(), by: USER.login, task: id, set: {[field]: [old, val]}}, msg);
}
function sendTo(id, day) {
  const k = tasks().find(x => x.id === id); if (!k) return;
  act(id, "send", k.today || "", day, "📌 " + (day === iso(TODAY()) ? "Today" : fmt(D(day))));
}
const isFollowup = k => /^(follow up|chase)/i.test(k.text || "") || (["w_customer", "w_supplier", "waiting"].includes(k.status) && !/^reply email/i.test(k.text || ""));
const partOf = (id, day) => { const l = (plan() || []).filter(p => p.id === id && p.day === (day || iso(TODAY()))); return l.find(p => p.who === me()) || l[0]; };
const tickPart = (p, on) => act(p.id, "part", `${p.day}|${p.h}|${on ? 0 : 1}`, `${p.day}|${p.h}|${on ? 1 : 0}`, on ? "Work of this day done ✓" : "Not done");
function tick(id, day) {                                            // the round button: asks only when "done" can mean two things
  const k = tasks().find(x => x.id === id), p = partOf(id, day); if (!k) return;
  if (k.done) { closeSheet(); change(id, {done: false}, "Open again"); return; }
  if (p && p.done) { if (p.kind === "chase") note("Asked again today. The next date is in the task."); else { closeSheet(); tickPart(p, false); } return; }
  if (canSend() && !isMeeting(k) && DATA.days && ((p && p.kind === "chase") || isFollowup(k))) askSheet(k, "Did the answer come?", [["✓ Answer is here, finished", () => finish(id), "g"], ["✉ Asked again, next in 3 days", () => { closeSheet(); act(id, "asked", "", 3, "Asked again ✉"); }], ["✉ Asked again, next in 7 days", () => { closeSheet(); act(id, "asked", "", 7, "Asked again ✉"); }]]);
  else if (p && p.more) askSheet(k, "What is finished?", [["☑ Only the work of this day", () => { closeSheet(); tickPart(p, true); }, "y"], ["✓ The whole task", () => finish(id), "g"]]);
  else finish(id);
}
function askSheet(k, q, l) {
  openSheet(`<h2>${E(q)}</h2><div class="sub">${E(k.text)}</div>` + l.map((x, i) => `<button class="${x[2] ? "big " + x[2] : "b wide"}" data-ans="${i}">${E(x[0])}</button>`).join("") + `<button class="btn sec" data-close>Cancel</button>`);
  document.querySelectorAll("#sheet [data-ans]").forEach(b => b.onclick = l[+b.dataset.ans][1]);
}

// ---------------------------------------------------------------- v3.7 the day lists of the PC (DATA.days) + the changes of this phone
let PLAN = null;
function plan() {                                                   // [{id, day, who, h, kind, f, t, done, more, …}] from today on, or null (an older PC app)
  if (PLAN || !DATA?.days?.days) return PLAN;
  const td = iso(TODAY()), wt = iso(nextWork(TODAY()));
  let l = [];
  for (const [day, w] of Object.entries(DATA.days.days)) for (const [who, ps] of Object.entries(w)) for (const p of ps) l.push({...p, day, who});
  const drop = f => { const out = l.filter(f); l = l.filter(p => !f(p)); return out; };
  const byId = new Map(tasks().map(k => [k.id, k]));
  const add = (k, day, h) => l.push({id: k.id, day, who: k.person || "", h: h || +k.hrs || 1, kind: isMeeting(k) ? "meeting" : "fixed", isNew: true});
  for (const c of PEND) {
    if (c.new) { const [s, d] = span(c.new); for (let x = s; d && x <= d; x = addDays(x, 1)) if (+x === +d || isWork(x)) add({hrs: Math.min(8, +c.new.hrs || 1), ...c.new}, iso(x)); continue; }
    const k = byId.get(c.task), s = c.set || {}, open = p => p.id === c.task && !p.done; if (!k) continue;
    if (s.done && s.done[1]) {
      const had = l.find(p => open(p) && p.day <= td), rest = drop(p => open(p) && p !== had);
      if (had) Object.assign(had, {day: td, done: true, more: false}); else l.push({id: k.id, who: k.person || "", h: rest[0]?.h || +k.hrs || 1, kind: "done", day: td, done: true});
    } else if (s.done) l.forEach(p => { if (p.id === c.task && p.done) { p.done = false; if (p.kind === "done") p.kind = "fixed"; } });
    if (s.part) { const [d, , on] = s.part[1].split("|"); l.forEach(p => { if (p.id === c.task && p.day === d) p.done = on === "1"; }); }
    if (s.asked) { const had = l.find(p => open(p) && p.day <= td); drop(p => open(p) && p !== had); if (had) Object.assign(had, {day: td, kind: "chase", done: true}); }
    if (s.send && s.send[1]) { const o = drop(open); add(k, s.send[1], Math.min(8, o.reduce((a, p) => a + p.h, 0))); }
    if (s.person) l.forEach(p => { if (open(p) && p.who === (s.person[0] || "")) p.who = s.person[1] || ""; });
    if (s.due || s.start) {
      const [a, b] = span({due: s.due ? s.due[1] : k.due, start: s.start ? s.start[1] : k.start, days: s.days ? s.days[1] : k.days});
      if (a) { const o = drop(p => open(p) && (isMeeting(k) || p.day < iso(a) || p.day > iso(b)));
        if (o.length && !l.some(open)) add(k, isMeeting(k) ? iso(b) : iso(a) > td ? iso(a) : td, Math.min(8, o[0].h)); }
    }
    if (s.status) { if (STATUSES[s.status[1]]?.[3]) drop(open); else if (!l.some(open) && span(k)[0] <= TODAY()) add(k, td); }
  }
  const old = l.filter(p => p.day < td && !p.done && p.kind !== "meeting");       // the PC was off since then: what is left comes to the next working day
  l = l.filter(p => p.day >= td);
  for (const p of old) if (!l.some(x => x.id === p.id && x.who === p.who && x.day === wt)) l.push({...p, day: wt, kind: p.kind === "chase" ? "chase" : "carry", f: "", t: ""});
  return PLAN = l.filter(p => byId.has(p.id));
}
const planDay = (day, who) => (plan() || []).filter(p => p.day === day && (who === undefined || p.who === who));
const planned = d => { const p = DATA?.days; return !!(p && p.days) && d >= TODAY() && !!p.days[iso(d)]; };      // the PC has worked this day out
const finish = id => { closeSheet(); change(id, {done: true, doneAt: iso(TODAY())}, "Done ✓"); };
function addTask(f) {
  const n = new Date(), z = x => String(x).padStart(2, "0");
  const id = `T-${String(n.getFullYear()).slice(2)}${z(n.getMonth() + 1)}${z(n.getDate())}${z(n.getHours())}${z(n.getMinutes())}${z(n.getSeconds())}-${uid().slice(0, 4)}`;
  queue({id: "C-" + uid(), at: n.toISOString(), by: USER.login, new: {id, ...f, person: seeAll() ? f.person : me(), created: iso(TODAY()), status: "", done: false}}, "Task saved");
}
let SENDT = 0, SNACKT = 0;
function queue(c, msg) {
  PEND.push(c); savePend(); render();
  snack(msg, () => undo(c));
  clearTimeout(SENDT); SENDT = setTimeout(push, 6000);            // a moment for Undo, then it goes out
}
function undo(c) {
  const mine = PEND.find(x => x.id === c.id);
  if (c.set && c.set.asked && (!mine || mine.sent || PUSHING)) { note("Already sent. Change the date on the PC."); return; }
  if (mine && !mine.sent && !PUSHING) { PEND = PEND.filter(x => x.id !== c.id); savePend(); }
  else if (c.new) { PEND.push({id: "C-" + uid(), at: new Date().toISOString(), by: USER.login, task: c.new.id, set: {done: [false, true]}, note: "Not needed (undone on the phone)"}); savePend(); push(); }
  else {
    const set = {}; for (const f in c.set) set[f] = [c.set[f][1], c.set[f][0]];
    if (Object.keys(set).length) { PEND.push({id: "C-" + uid(), at: new Date().toISOString(), by: USER.login, task: c.task, set}); savePend(); push(); }
  }
  render(); $("#snack").classList.remove("on");
  if ($("#sheet").classList.contains("on") && c.task) taskSheet(c.task);
}
function note(msg) { snack(msg, () => $("#snack").classList.remove("on")); $("#snack button").textContent = "OK"; }
function snack(msg, fn) {
  $("#snack").innerHTML = `<span>${E(msg)}</span><button>Undo</button>`; $("#snack").classList.add("on");
  $("#snack button").onclick = fn;
  clearTimeout(SNACKT); SNACKT = setTimeout(() => $("#snack").classList.remove("on"), 6000);
}
async function encryptText(txt, password) {
  const gz = await new Response(new Blob([txt]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), iter = 200000;
  const key0 = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({name: "PBKDF2", hash: "SHA-256", salt, iterations: iter}, key0, {name: "AES-GCM", length: 256}, false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({name: "AES-GCM", iv}, key, gz));
  let b = ""; for (let i = 0; i < ct.length; i += 8192) b += String.fromCharCode(...ct.subarray(i, i + 8192));
  return JSON.stringify({v: 1, iter, salt: hex(salt), iv: hex(iv), ct: btoa(b), updated: new Date().toISOString()});
}
let PUSHING = false;
async function push() {
  const pw = LS.get("pst.dpw", "");
  if (PUSHING || !PEND.some(c => !c.sent) || !phoneKey() || !pw || !navigator.onLine) return;
  PUSHING = true; clearTimeout(SENDT);
  const ids = PEND.map(c => c.id);
  try {
    const blob = await encryptText(JSON.stringify({v: 1, dev: DEV, changes: PEND.map(({sent, ...c}) => c)}), pw);
    const r = await fetch(`https://api.github.com/gists/${CFG.gist}`, {method: "PATCH", headers: {Accept: "application/vnd.github+json", Authorization: "Bearer " + phoneKey()},
      body: JSON.stringify({files: {[`phone_${DEV}.json`]: {content: blob}}})});
    if (!r.ok) throw new Error([401, 403, 404].includes(r.status) ? "the phone key does not work any more. Make a new one on the PC: 📱 Phone app" : "GitHub " + r.status);
    PEND.forEach(c => { if (ids.includes(c.id)) c.sent = true; });
    savePend(); ERR = "";
  } catch (e) { ERR = "Not sent yet: " + (e.message === "Failed to fetch" ? "no internet" : e.message); }
  PUSHING = false; render();
}
function settle() {                                                  // the PC has answered: take those changes out
  const done = DATA?.phoneApplied || {};
  for (const c of PEND) {
    const a = done[c.id]; if (!a || a.r === "ok") continue;
    REFUSED.push({text: c.new ? c.new.text : (DATA.tasks || []).find(k => k.id === c.task)?.text || "Task", why: a.r});
  }
  PEND = PEND.filter(c => !done[c.id]); savePend(); LS.set("pst.refused", REFUSED);
}

// ---------------------------------------------------------------- rendering
const updatedText = () => SYNCED ? "updated " + new Date(SYNCED).toLocaleString([], {day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit"}) : "not synced yet";
function render() {
  EFF = PLAN = null;
  $("#htitle").textContent = {month: "Next 5 weeks", projects: "Projects", tasks: "Find a task", ask: "Ask Claude", settings: "Settings"}[VIEW] || fmt(TODAY());
  $("#hsub").textContent = (USER?.name ? USER.name + " · " : "") + updatedText();
  document.querySelectorAll("nav button").forEach(b => b.classList.toggle("on", b.dataset.v === VIEW));
  const m = $("#main");
  $("#plus").classList.toggle("on", !!(DATA && USER && canSend() && ["today", "month"].includes(VIEW)));
  if (!CFG.gist) { m.innerHTML = setupHtml(true); bindSetup(); return; }
  if (!LS.get("pst.dpw", "")) {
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
  m.innerHTML = bannersHtml() + ({today: todayHtml, month: monthHtml, tasks: tasksHtml, projects: projectsHtml, ask: askHtml, settings: () => setupHtml(false)}[VIEW] || todayHtml)();
  bindCommon();
  if (VIEW === "settings") bindSetup();
  if (VIEW === "ask") bindAsk();
}
function bannersHtml() {
  let h = "";
  if (ERR) h += `<div class="banner ${navigator.onLine ? "err" : ""}">${E(ERR)}</div>`;
  if (REFUSED.length) h += `<div class="banner err">${REFUSED.map(r => `<b>${E(r.text)}</b>: ${E(r.why)}`).join("<br>")}<br><button class="chip" id="bref" style="margin-top:6px">OK</button></div>`;
  const un = PEND.filter(c => !c.sent).length, se = PEND.length - un;
  if (un) h += `<div class="banner">📤 ${un} change${un > 1 ? "s" : ""} to send${navigator.onLine ? "" : ", when there is internet"}</div>`;
  if (se) h += `<div class="banner">⏳ ${se} change${se > 1 ? "s" : ""} sent, waiting for the PC</div>`;
  if (!phoneKey() && VIEW === "today") h += `<div class="banner">👁 Look only. To change tasks here, add the phone key on the PC: 📱 Phone app.</div>`;
  return h;
}

// ---- small pieces
const COLORS = ["#1F3864", "#2A8F9D", "#B5482A", "#8E6CC8", "#3E9E5A", "#7A6A3A", "#A33A6B", "#4A6FA5"];
const initials = n => { const w = String(n || "?").trim().split(/\s+/); return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase(); };
function avatar(n) { const i = people().indexOf(n); return `<span class="av" style="background:${n ? COLORS[(i < 0 ? 0 : i) % COLORS.length] : "#9AA7B3"}">${E(initials(n))}</span>`; }
const nDays = n => `${n} day${n === 1 ? "" : "s"}`;
function whenText(k) {
  const t = TODAY(), [s, d] = span(k);
  if (!d) return "no date";
  if (d < t) return `${nDays(diff(t, d))} late`;
  const n = workLen(s, d);
  if (n < 2) return +d === +t ? "1 day" : fmt(d);
  if (s <= t) return `Day ${Math.max(1, workLen(s, t))} of ${n} · to ${WD[d.getDay()]} ${d.getDate()}`;
  return `${nDays(n)} · ${fmt(s)} → ${fmt(d)}`;
}
function card(k, who) {
  const t = TODAY(), [s, d] = span(k);
  const cls = isWaiting(k) ? "pu" : isLate(k) ? "red" : (+d === +t || onToday(k) ? "am" : "gr");
  const p = proj(k.project), n = d ? workLen(s, d) : 1;
  const bits = [who ? E(k.person || "nobody") : "", k.project ? `PST-${E(k.project)}${p && p.name ? " " + E(p.name) : ""}` : "", (k.time ? `🕙 ${E(k.time)}${k.endTime ? "–" + E(k.endTime) : ""}` : ""),
    k.hrs && !k.time ? `${E(k.hrs)} h` : "", isWaiting(k) || k.status === "progress" || k.status === "workshop" ? E(sIcon(k) + " " + sText(k, true)) : ""].filter(Boolean);
  const bar = d && !k.done && s <= t && t <= d && n > 1 ? `<div class="pbar"><u style="width:${Math.round(100 * workLen(s, t) / n)}%"></u></div>` : "";
  return `<div class="c ${k.done ? "dn" : cls}" data-k="${E(k.id)}"><div class="m"><b>${followDue(k) ? "🔔 " : ""}${E(k.text)}</b><i class="${isLate(k) ? "late" : ""}">${E(whenText(k))}${k._p ? " · ⏳" : ""}</i>${bits.length ? `<i>${bits.join(" · ")}</i>` : ""}${bar}</div>` +
    (canTouch(k) ? `<button class="k" data-done="${E(k.id)}" aria-label="Done">✓</button>` : "") + `</div>`;
}
function taskRow(k) {
  return `<div class="row" data-k="${E(k.id)}"><div class="ic">${followDue(k) ? "🔔" : E(sIcon(k))}</div><div class="m">
    <div class="x ${isLate(k) ? "late" : ""}">${E(k.text)}</div>
    <div class="s">${E(k.person || "—")} · ${E(k.done ? "done" : whenText(k))}</div></div></div>`;
}
const sec = (title, l, cls, who) => l.length ? `<h3 class="${cls || ""}">${title}<span>${l.length}</span></h3>` + l.map(k => card(k, who)).join("") : "";
const fold = (id, title, l, who) => l.length ? `<details data-fold="${id}" ${UI["f_" + id] ? "open" : ""}><summary>${title}<span>${l.length} ▾</span></summary>${l.map(k => card(k, who)).join("")}</details>` : "";
const segHtml = () => seeAll() ? `<div class="seg"><button data-scope="me" class="${UI.scope === "me" ? "on" : ""}">🙋 Me</button><button data-scope="all" class="${UI.scope === "me" ? "" : "on"}">👥 Everyone</button></div>` : "";

// ---- what belongs to today (whenFree projects stay out of the daily lists)
const isMeeting = k => k.jobType === "Meeting" || !!k.time;
const freeProj = () => new Set(projects().filter(p => p.flow && p.flow.whenFree).map(p => p.code));
const isFree = (k, fp) => !k.done && !k.pulled && (k.whenFree || fp.has(k.project));
const onToday = k => { const td = iso(TODAY()); if (k.done) return false; if (isMeeting(k)) return k.due === td; return !!k.today && k.today <= td; };
const peopleOf = k => [k.person || "", ...(k.team || [])];
const byDate = (a, b) => (a.time ? 0 : 1) - (b.time ? 0 : 1) || String(a.time || "").localeCompare(String(b.time || "")) || (span(a)[1] || 9e15) - (span(b)[1] || 9e15);
function split(list) {
  const t = TODAY(), fp = freeProj(), g = {late: [], today: [], more: [], chase: [], waiting: [], next: [], nodate: [], free: []};
  for (const k of [...list].sort(byDate)) {
    if (k.done) continue;
    const [s, d] = span(k);
    if (isFree(k, fp)) g.free.push(k);
    else if (isLate(k)) { if (!isMeeting(k)) g.late.push(k); }
    else if (followDue(k)) g.chase.push(k);
    else if (isWaiting(k)) g.waiting.push(k);
    else if (onToday(k) || +d === +t) g.today.push(k);
    else if (!d) g.nodate.push(k);
    else if (s <= t) g.more.push(k);
    else g.next.push(k);
  }
  g.now = [...g.late, ...g.today, ...g.chase, ...g.more];
  return g;
}

// v3.7 the same list as Today on the PC: order, times and hours, ticked tasks stay
const timeText = p => p.after ? "after hours" : p.f && p.t ? `${p.f} – ${p.t}` : "";
const hText = h => `${Math.round(h * 100) / 100} h`;
function pcard(p, who) {
  const k = tasks().find(x => x.id === p.id), pr = proj(k.project), d = span(k)[1];
  const bits = [who ? E(p.who || "nobody") : "", k.project ? `PST-${E(k.project)}${pr && pr.name ? " " + E(pr.name) : ""}` : E(k.where || ""),
    p.kind === "chase" && !p.done ? E(sText(k)) : ""].filter(Boolean);
  const info = [p.of > 1 ? `day ${p.n} of ${p.of}` : "", p.kind === "carry" && !p.done ? "not finished before" : ""].filter(Boolean).join(" · ");
  const late = p.late && !p.done && d ? `was due ${d.getDate()} ${MO[d.getMonth()]}` : "", cls = p.done ? "ok" : late ? "red" : p.kind === "chase" ? "pu" : p.kind === "meeting" ? "bl" : "am";
  return `<div class="c ${cls}" data-k="${E(k.id)}"><div class="m"><i class="tm ${p.over && !p.done ? "late" : ""}">${[timeText(p), hText(p.h)].filter(Boolean).join(" · ")}${k._p ? " · ⏳" : ""}</i><b>${p.kind === "meeting" ? "📅 " : p.kind === "chase" ? "🔔 " : ""}${E(k.text)}</b>` +
    (bits.length ? `<i>${bits.join(" · ")}</i>` : "") + (info || late ? `<i>${info}${info && late ? " · " : ""}<span class="late">${late}</span></i>` : "") + `</div>` +
    (canTouch(k) ? `<button class="k ${p.done ? "on" : ""}" data-done="${E(k.id)}" data-d="${p.day}" aria-label="${p.done ? "Done, tap to open again" : "Done"}">✓</button>` : "") + `</div>`;
}
function planHtml() {
  const td = iso(TODAY()), all = UI.scope !== "me" && seeAll();
  if (all) return segHtml() + planAllHtml(td);
  const l = planDay(td, me()), ok = l.filter(p => p.done).length, left = l.filter(p => !p.done).reduce((a, p) => a + p.h, 0);
  let h = segHtml();
  if (l.length) h += `<div class="sum"><b>Done ${ok} of ${l.length}</b><span>${left ? hText(left) + " left" : "All done 👍"}</span><div class="pbar"><u style="width:${Math.round(100 * ok / l.length)}%"></u></div></div>` + l.map(p => pcard(p)).join("");
  else h += `<div class="empty">👍<b>Nothing for today</b></div>`;
  const on = new Set(l.map(p => p.id)), g = split(visibleTasks().filter(k => peopleOf(k).includes(me()) && !on.has(k.id)));
  const due = [...g.late, ...g.today], next = [...g.more, ...g.next];
  return h + fold("full", "Also due, but the day is full", due) + fold("wait", "⏸ Waiting for others", [...g.chase, ...g.waiting]) + fold("next", "Coming next", next) + fold("nodate", "No date", g.nodate) + fold("free", "When free", g.free);
}
function planAllHtml(td) {
  const by = new Map(); for (const p of planDay(td)) by.set(p.who, [...(by.get(p.who) || []), p]);
  const names = [me(), ...people().filter(p => p !== me()), ...by.keys()].filter((n, i, a) => a.indexOf(n) === i && (n || by.has(n)));
  let h = "", none = [];
  for (const n of names) {
    const l = by.get(n); if (!l) { none.push(n); continue; }
    const open = (UI.open || []).includes(n), ok = l.filter(p => p.done).length, bad = l.filter(p => p.late && !p.done).length;
    const first = [...l.filter(p => !p.done), ...l.filter(p => p.done)].slice(0, 3), show = open ? l : first;
    h += `<div class="pp"><div class="n">${avatar(n)}${E(n || "Nobody yet")}<span class="${bad ? "bad" : "ok"}">${ok} of ${l.length} done · ${hText(l.reduce((a, p) => a + p.h, 0))}</span></div>` +
      show.map(p => { const k = tasks().find(x => x.id === p.id); return `<div class="li ${p.done ? "dn" : ""}" data-k="${E(p.id)}"><em>${p.done ? "✅" : p.late ? "🔴" : p.kind === "chase" ? "🔔" : p.kind === "meeting" ? "📅" : "🟡"}</em><p>${E(k.text)}${k.project ? ` · ${E(k.project)}` : ""}</p><s>${p.after ? "after hours" : E(p.f || "")} · ${hText(p.h)}</s></div>`.replace("<s> · ", "<s>"); }).join("") +
      (l.length > 3 ? `<button class="more" data-open="${E(n)}">${open ? "Show less ▴" : `Show ${l.length - 3} more ▾`}</button>` : "") + `</div>`;
  }
  return (h || `<div class="empty">👍<b>Nobody has a task for today</b></div>`) + (none.length ? `<div class="pp quiet">Nothing today: ${none.map(E).join(", ")}</div>` : "");
}

function todayHtml() {
  if (plan()) return planHtml();
  if (UI.scope !== "me" && seeAll()) return segHtml() + everyoneHtml();
  const g = split(visibleTasks().filter(k => peopleOf(k).includes(me())));
  let h = segHtml() + sec("Late", g.late, "late") + sec("Finish today", g.today) + sec("🔔 Ask again today", g.chase) + sec("Continue, more days", g.more);
  if (!g.now.length) h += `<div class="empty">👍<b>Nothing left for today</b></div>`;
  return h + fold("wait", "⏸ Waiting for others", g.waiting) + fold("next", "Coming next", g.next) + fold("nodate", "No date", g.nodate) + fold("free", "When free", g.free);
}
function everyoneHtml() {
  const names = [me(), ...people().filter(p => p !== me())].filter(Boolean);
  if (visibleTasks().some(k => !k.done && !k.person)) names.push("");
  let h = "", none = [];
  const rows = names.map(n => [n, split(visibleTasks().filter(k => peopleOf(k).includes(n)))]);
  for (const [n, g] of rows) {
    if (!g.now.length) { if (n) none.push(n); continue; }
    const open = (UI.open || []).includes(n), l = open ? g.now : g.now.slice(0, 3), bad = g.late.length;
    h += `<div class="pp"><div class="n">${avatar(n)}${E(n || "Nobody yet")}<span class="${bad ? "bad" : "ok"}">${g.now.length} task${g.now.length > 1 ? "s" : ""}${bad ? ` · ${bad} late` : ""}</span></div>` +
      l.map(k => `<div class="li" data-k="${E(k.id)}"><em>${isLate(k) ? "🔴" : isWaiting(k) ? "⏸" : g.more.includes(k) ? "⚪" : "🟡"}</em><p>${E(k.text)}${k.project ? ` · ${E(k.project)}` : ""}</p><s>${E((k.time ? k.time + " · " : "") + whenText(k))}</s></div>`).join("") +
      (g.now.length > 3 ? `<button class="more" data-open="${E(n)}">${open ? "Show less ▴" : `Show ${g.now.length - 3} more ▾`}</button>` : "") + `</div>`;
  }
  if (!h) h = `<div class="empty">👍<b>Nobody has a task for today</b></div>`;
  return h + (none.length ? `<div class="pp quiet">Nothing today: ${none.map(E).join(", ")}</div>` : "");
}

function monthHtml() {
  const t = TODAY(), first = addDays(t, -((t.getDay() + 6) % 7)), fp = freeProj(), all = UI.scope !== "me" && seeAll();
  const ts = visibleTasks().filter(k => !k.done && span(k)[1] && !isFree(k, fp) && (all || peopleOf(k).includes(me())));
  const on = d => ts.filter(k => { const [s, e] = span(k); return s <= d && d <= e; });
  const sel = D(UI.day) && D(UI.day) >= first && D(UI.day) <= addDays(first, 34) ? D(UI.day) : t;
  const pon = d => planDay(iso(d)).filter(p => all || p.who === me());                 // v3.7 like Tasks › Week on the PC
  let h = segHtml() + `<div class="cal">` + ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(x => `<div class="hd">${x}</div>`).join("");
  for (let i = 0; i < 35; i++) {
    const d = addDays(first, i), n = planned(d) ? pon(d).filter(p => !p.done).length : on(d).length;
    h += `<button data-day="${iso(d)}" class="${+d === +t ? "td" : isWork(d) ? "" : "we"} ${+d === +sel ? "sel" : ""} ${d < t ? "old" : ""}">${d.getDate() === 1 || !i ? `<small>${MO[d.getMonth()]}</small> ` : ""}${d.getDate()}<em>${n ? "● " + n : "&nbsp;"}</em></button>`;
  }
  if (planned(sel)) { const l = pon(sel); return h + `</div><h3>${fmt(sel)}${H().has(iso(sel)) ? " · holiday" : ""}<span>${l.length ? hText(l.reduce((a, p) => a + p.h, 0)) : ""}</span></h3>` + (l.map(p => pcard(p, all)).join("") || `<div class="empty"><b>Nothing planned</b></div>`); }
  const l = on(sel).sort(byDate);
  return h + `</div><h3>${fmt(sel)}${H().has(iso(sel)) ? " · holiday" : ""}<span>${l.length}</span></h3>` + (l.map(k => card(k, all)).join("") || `<div class="empty"><b>Nothing planned</b></div>`);
}

function tasksHtml() {
  const q = (UI.q || "").toLowerCase();
  const ts = visibleTasks().filter(k => !!k.done === (UI.tfilter === "done") && (!q || (k.text + " " + k.project + " " + k.person + " " + (k.note || "") + " " + (k.waitingOn || "") + " " + (proj(k.project)?.name || "")).toLowerCase().includes(q))).sort(byDate);
  if (UI.tfilter === "done") ts.sort((a, b) => String(b.doneAt || "").localeCompare(String(a.doneAt || "")));
  return `<input id="q" placeholder="🔍 task, project, name…" value="${E(UI.q || "")}"><div class="chips">` +
    [["open", "Open"], ["done", "✓ Done"]].map(([k, l]) => `<button class="chip ${(UI.tfilter === "done") === (k === "done") ? "on" : ""}" data-tf="${k}">${l}</button>`).join("") + `</div>` +
    (ts.slice(0, 100).map(k => card(k, true)).join("") || `<div class="empty"><b>No tasks</b></div>`);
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
      <div class="s">${E(custName(p.customerNo))} · <b>${E(p.status)}</b>${d ? ` · 🚚 <span class="${d < t ? "late" : ""}">${fmt(d)}</span>` : ""}${open.length ? ` · ${open.length} task${open.length > 1 ? "s" : ""}` : ""}${late ? ` · <span class="late">${late} late</span>` : ""}${p.waitingOn ? ` · ⏸ ${E(p.waitingOn)}` : ""}</div></div></div>`;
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
function openSheet(html) { document.body.classList.add("insheet"); const top = $("#sheet").classList.contains("on") ? $("#sheet").scrollTop : 0; $("#sheet").innerHTML = `<div class="grab"></div>` + html; $("#sheet").classList.add("on"); $("#shade").classList.add("on"); $("#sheet").scrollTop = top; bindSheet(); }
function closeSheet() { document.body.classList.remove("insheet"); $("#sheet").classList.remove("on"); $("#shade").classList.remove("on"); $("#sheet").scrollTop = 0; }
const kv = (k, v) => v ? `<div class="kv"><b>${k}</b><span>${v}</span></div>` : "";
const pickBtn = (id, on, label, val) => `<label class="b ${on ? "on" : ""}">${label}<input type="date" id="${id}" value="${val || ""}"></label>`;
const stepper = n => `<div class="step"><button data-n="-1" ${n < 2 ? "disabled" : ""}>−</button><b>${nDays(n)}</b><button data-n="1">+</button></div>`;
const whoHtml = cur => `<div class="who">` + [me(), ...people().filter(p => p !== me())].filter(Boolean).map(p => `<button class="${p === cur ? "on" : ""}" data-who="${E(p)}">${avatar(p)}${p === me() ? "Me" : E(p)}</button>`).join("") + `</div>`;
let SHOW = "";                                      // which part of the task sheet is unfolded: "wait" / "who" / "note"

function taskSheet(id, show) {
  const k = tasks().find(x => x.id === id); if (!k) { closeSheet(); return; }
  SHOW = show === undefined ? "" : show;
  const p = proj(k.project), [s, d] = span(k), t = TODAY(), n = d ? workLen(s, d) : 1, lv = canTouch(k), tm = nextWork(addDays(t, 1)), mon = nextMon();
  const cur = d ? iso(s) : "";
  let h = `<h2>${E(k.text)}</h2><div class="sub">${p ? `PST-${E(p.code)} ${E(p.name)}` : k.project ? "PST-" + E(k.project) : "No project"}</div>
    <div class="sub ${isLate(k) ? "late" : ""}">${d ? (+s === +d ? fmt(d) : `${fmt(s)} → ${fmt(d)}`) + " · " + (isLate(k) || (n > 1 && s <= t) ? E(whenText(k).replace(/ · to .*/, "")) : nDays(n)) : "No date"}</div>`;
  if (lv && k.done) h += `<button class="big" data-undone>↩ Not done, open it again</button>`;
  else if (lv) {
    const tp = partOf(id), can = lv === "full" && plan() && !isMeeting(k), days = can ? plan().filter(p => p.id === id && !p.done && p.kind !== "chase").map(p => p.day) : [], fd = days[0] || "";
    const sb = (x, label) => `<button class="b ${fd === x ? "on" : ""}" data-send="${x}">${label}</button>`;
    if (tp && tp.done && tp.kind !== "chase") h += `<button class="b wide" data-unpart>↩ Today's work is not done</button>`;
    h += `<button class="big g" data-fin>✓ ${tp && tp.done ? "The whole task is done" : "Done"}</button>` + (can ? `<div class="lab">📌 Do it on</div><div class="r">` + sb(iso(t), "Today") + sb(iso(tm), +tm === +addDays(t, 1) ? "Tomorrow" : fmt(tm)) +
      pickBtn("sdate", fd && fd !== iso(t) && fd !== iso(tm), fd && fd !== iso(t) && fd !== iso(tm) ? `📅 ${WD[D(fd).getDay()]} ${D(fd).getDate()}` : "📅 Pick", fd) + `</div>` : "") + `
      <div class="r"><button class="b ${k.status === "progress" ? "on" : ""}" data-st="progress">🔵 Working</button><button class="b ${isWaiting(k) || SHOW === "wait" ? "on" : ""}" data-show="wait">⏸ Waiting</button></div>`;
    if (SHOW === "wait") h += `<div class="lab">Waiting for what?</div><div class="wrap">` + Object.entries(STATUSES).filter(([, v]) => v[3]).map(([key, v]) => `<button class="b ${k.status === key ? "on" : ""}" data-st="${E(key)}">${E(v[0])} ${E(SHORT[key] && key !== "waiting" ? SHORT[key] : v[1])}</button>`).join("") + `</div>`;
    if (can && SHOW !== "dates") h += `<button class="b wide soft" data-show="dates">📅 Due date and days<span>Change ›</span></button>`;
    if (lv === "full" && (!can || SHOW === "dates")) h += `<div class="lab">${can ? "Move the dates to" : "Move it to"}</div><div class="r"><button class="b ${cur === iso(tm) ? "on" : ""}" data-move="${iso(tm)}">${+tm === +addDays(t, 1) ? "Tomorrow" : fmt(tm)}</button>` +
      (+mon === +tm ? `<button class="b ${cur === iso(t) ? "on" : ""}" data-move="${iso(t)}">Today</button>` : `<button class="b ${cur === iso(mon) ? "on" : ""}" data-move="${iso(mon)}">Next Mon</button>`) + pickBtn("pdate", false, "📅 Pick", cur) + `</div>
      <div class="lab">How many days</div>${stepper(n)}`;
    if (lv === "full") h += `<div class="lab">Who</div>` + (SHOW === "who" ? whoHtml(k.person) : `<button class="b wide" data-show="who">${avatar(k.person)} ${E(k.person || "Nobody yet")}<span>Change ›</span></button>`);
    h += `<div class="lab">Note</div>` + (SHOW === "note" ? `<textarea id="note" rows="3" placeholder="Write a note…"></textarea><button class="big y" data-note>Save note</button>` : `<button class="b wide soft" data-show="note">✏️ Write a note…</button>`);
  } else h += kv("Person", E(k.person || "—"));
  h += `<div style="height:12px"></div>` + kv("Status", `${E(sIcon(k))} ${E(sText(k))}`) + (isWaiting(k) && k.followUp ? kv("Ask again", fmt(D(k.followUp))) : "") + kv("Time", k.time ? E(k.time) + (k.endTime ? "–" + E(k.endTime) : "") : "") +
    kv("Ref", E(k.ref || "")) + kv("ETA", k.eta ? fmt(D(k.eta)) : "") + kv("Notes", E(k.note || "")) +
    (p && seeAll() ? `<button class="btn sec" data-p="${E(p.code)}">📁 Open project PST-${E(p.code)}</button>` : "") + `<button class="btn sec" data-close>Close</button>`;
  openSheet(h);
  const S = q => $("#sheet").querySelector(q), SA = (q, f) => $("#sheet").querySelectorAll(q).forEach(f);
  SA("[data-show]", b => b.onclick = () => { const x = b.dataset.show === SHOW ? "" : b.dataset.show; taskSheet(id, x); if (x === "note") $("#note").focus(); });
  if (S("[data-fin]")) S("[data-fin]").onclick = () => tick(id);
  if (S("[data-unpart]")) S("[data-unpart]").onclick = () => { tickPart(partOf(id), false); taskSheet(id); };
  SA("[data-send]", b => b.onclick = () => { sendTo(id, b.dataset.send); taskSheet(id); });
  if ($("#sdate")) bindPick("#sdate", x => { if (x >= TODAY()) { sendTo(id, iso(x)); taskSheet(id); } else note("That day is over"); });
  if (S("[data-undone]")) S("[data-undone]").onclick = () => { change(id, {done: false}, "Open again"); taskSheet(id); };
  SA("[data-st]", b => b.onclick = () => { const on = b.dataset.st === "progress" && k.status === "progress"; change(id, {status: on ? "" : b.dataset.st}, on ? "Not started" : st({status: b.dataset.st})[1]); taskSheet(id); });
  const move = x => { change(id, datesFor(k, x, n), "Moved to " + fmt(x)); taskSheet(id, SHOW); };
  SA("[data-move]", b => b.onclick = () => move(D(b.dataset.move)));
  if ($("#pdate")) bindPick("#pdate", x => move(x));
  SA("[data-n]", b => b.onclick = () => { const m = n + +b.dataset.n; if (m > 0 && m < 200) { change(id, datesFor(k, d ? s : t, m), nDays(m)); taskSheet(id, SHOW); } });
  SA("[data-who]", b => b.onclick = () => { change(id, {person: b.dataset.who}, "Given to " + b.dataset.who); taskSheet(id); });
  if (S("[data-note]")) S("[data-note]").onclick = () => { const v = $("#note").value.trim(); if (v) { change(id, {}, "Note saved", v); taskSheet(id); } };
}
function bindPick(sel, fn) {
  const el = $(sel);
  el.onclick = () => { try { el.showPicker(); } catch (e) {} };
  el.onchange = () => { const x = D(el.value); if (x) fn(x); };
}

let DRAFT = null;
function newSheet(day) {
  const t = TODAY();
  DRAFT = DRAFT || {text: "", person: me(), date: iso(day && day > t ? day : t), n: 1, project: ""};
  const f = DRAFT, d = D(f.date), tm = nextWork(addDays(t, 1)), full = seeAll();
  const isT = +d === +t, isTm = +d === +tm;
  openSheet(`<h2>New task</h2><div class="lab">What</div><input id="ntext" maxlength="200" placeholder="e.g. Collect fittings" value="${E(f.text)}">
    ${full ? `<div class="lab">Who</div>${whoHtml(f.person)}` : ""}
    <div class="lab">When</div><div class="r"><button class="b ${isT ? "on" : ""}" data-when="${iso(t)}">Today</button><button class="b ${isTm ? "on" : ""}" data-when="${iso(tm)}">${+tm === +addDays(t, 1) ? "Tomorrow" : fmt(tm)}</button>${pickBtn("ndate", !isT && !isTm, isT || isTm ? "📅 Pick" : "📅 " + fmt(d), f.date)}</div>
    <div class="lab">How many days</div>${stepper(f.n)}${f.n > 1 ? `<div class="sub" style="text-align:center">${fmt(d)} → ${fmt(endFor(d, f.n))}</div>` : ""}
    ${full ? `<div class="lab">Project (not a must)</div><select id="nproj"><option value="">No project</option>${projects().filter(p => OPEN.includes(p.status)).map(p => `<option value="${E(p.code)}" ${p.code === f.project ? "selected" : ""}>PST-${E(p.code)} ${E(p.name)}</option>`).join("")}</select>` : ""}
    <button class="big y" id="nsave">Save task</button><button class="btn sec" id="ncancel">Cancel</button>`);
  const SA = (q, fn) => $("#sheet").querySelectorAll(q).forEach(fn), again = () => newSheet();
  $("#ntext").oninput = () => { f.text = $("#ntext").value; };
  SA("[data-who]", b => b.onclick = () => { f.person = b.dataset.who; again(); });
  SA("[data-when]", b => b.onclick = () => { f.date = b.dataset.when; again(); });
  SA("[data-n]", b => b.onclick = () => { f.n = Math.max(1, Math.min(200, f.n + +b.dataset.n)); again(); });
  bindPick("#ndate", x => { f.date = iso(x); again(); });
  if ($("#nproj")) $("#nproj").onchange = () => { f.project = $("#nproj").value; };
  $("#ncancel").onclick = () => { DRAFT = null; closeSheet(); };
  $("#nsave").onclick = () => {
    const text = f.text.trim();
    if (!text) { $("#ntext").classList.add("miss"); $("#ntext").focus(); return; }
    addTask({text, person: f.person, project: f.project, ...datesFor({}, d, f.n)});
    DRAFT = null; closeSheet();
  };
}
function menuSheet() {
  openSheet(`<h2>Menu</h2><button class="b wide" data-go="tasks">🔍 Find a task</button><button class="b wide" data-go="ask">🤖 Ask Claude</button><button class="b wide" data-go="settings">⚙️ Settings</button><button class="btn sec" data-close>Close</button>`);
  document.querySelectorAll("[data-go]").forEach(b => b.onclick = () => { VIEW = b.dataset.go; closeSheet(); render(); window.scrollTo(0, 0); });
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
      USER = u; render();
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
  const all = (q, f) => document.querySelectorAll("#main " + q).forEach(f);
  all("[data-k]", el => el.onclick = () => taskSheet(el.dataset.k));
  all("[data-done]", el => el.onclick = e => { e.stopPropagation(); tick(el.dataset.done, el.dataset.d); });
  all("[data-p]", el => el.onclick = e => { e.stopPropagation(); projectSheet(el.dataset.p); });
  all("[data-scope]", el => el.onclick = () => { UI.scope = el.dataset.scope; saveUI(); render(); });
  all("[data-day]", el => el.onclick = () => { UI.day = el.dataset.day; saveUI(); render(); });
  all("[data-open]", el => el.onclick = () => { const n = el.dataset.open, o = UI.open || []; UI.open = o.includes(n) ? o.filter(x => x !== n) : [...o, n]; saveUI(); render(); });
  all("[data-fold]", el => el.ontoggle = () => { UI["f_" + el.dataset.fold] = el.open; saveUI(); });
  all("[data-tf]", el => el.onclick = () => { UI.tfilter = el.dataset.tf; saveUI(); render(); });
  all("[data-pall]", el => el.onclick = () => { UI.pall = el.dataset.pall === "1"; saveUI(); render(); });
  if ($("#bref")) $("#bref").onclick = () => { REFUSED = []; LS.set("pst.refused", REFUSED); render(); };
  for (const [id, key] of [["#q", "q"], ["#pq", "pq"]]) {
    const q = $(id); if (q) q.oninput = () => { UI[key] = q.value; const pos = q.selectionStart; render(); const q2 = $(id); q2.focus(); q2.setSelectionRange(pos, pos); };
  }
}
function bindSheet() {
  document.querySelectorAll("#sheet [data-close]").forEach(el => el.onclick = closeSheet);
  document.querySelectorAll("#sheet [data-k]").forEach(el => el.onclick = () => taskSheet(el.dataset.k));
  document.querySelectorAll("#sheet [data-p]").forEach(el => el.onclick = () => projectSheet(el.dataset.p));
}
$("#shade").onclick = closeSheet;
$("#plus").onclick = () => newSheet(VIEW === "month" ? D(UI.day) : null);
$("#nav").onclick = e => { const b = e.target.closest("button"); if (!b) return; VIEW = b.dataset.v; closeSheet(); render(); window.scrollTo(0, 0); };
$("#bsync").onclick = () => sync(true);
$("#bmenu").onclick = menuSheet;
window.addEventListener("hashchange", () => {
  const m = location.hash.match(/g=([0-9a-f]{20,})/i);
  if (m) { CFG = {gist: m[1]}; LS.set("pst.cfg", CFG); history.replaceState(null, "", location.pathname); render(); sync(true); }
});
window.addEventListener("online", () => sync(false));
window.addEventListener("offline", () => { ERR = "Offline — showing the last copy"; render(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) push(); else if ( Date.now() - Date.parse(SYNCED || 0) > 120000) sync(false); });

// ---------------------------------------------------------------- start
let LASTASK = Date.now();
(async () => {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  if (DATA) checkUser();
  render();
  if (CFG.gist && LS.get("pst.dpw", "")) sync(false);
  setInterval(() => { if (document.hidden) return;
    if (PEND.length || Date.now() - LASTASK > 5 * 60000) { LASTASK = Date.now(); sync(false); }      // waiting for the PC: look every minute
  }, 60000);
})();
