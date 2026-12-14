import { createClient } from "./supabase.js";
import { SUPABASE_URL, SUPABASE_KEY, FUNCTION_URL } from "./config.js";

/* =========================================================================
   Envelopes — a small family envelope budget.
   ========================================================================= */

const DEMO = !!window.__DEMO_SEED;
const sb = DEMO ? null : createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: "envelopes-auth" },
});

/* ---------------- small helpers ---------------- */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked" || k === "selected") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
/* append/replaceChildren that skip null and false, like h() does */
for (const proto of [Element.prototype, DocumentFragment.prototype]) {
  for (const name of ["append", "replaceChildren"]) {
    const orig = proto[name];
    proto[name] = function (...nodes) { return orig.apply(this, nodes.flat(Infinity).filter((n) => n != null && n !== false)); };
  }
}
const $ = (sel) => document.querySelector(sel);
const pad = (n) => String(n).padStart(2, "0");
const round2 = (n) => Math.round(Number(n) * 100) / 100;
function money(n, opts = {}) {
  const v = round2(n);
  const abs = Math.abs(v);
  const cents = opts.cents ?? abs % 1 !== 0;
  const s = abs.toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
  return (v < 0 ? "−$" : "$") + s;
}
function parseMoney(s) {
  const v = parseFloat(String(s).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(v) ? round2(v) : null;
}
function todayISO(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const ymOf = (iso) => iso.slice(0, 7);
function ymAdd(ym, n) {
  let [y, m] = ym.split("-").map(Number);
  m += n;
  while (m > 12) { m -= 12; y++; }
  while (m < 1) { m += 12; y--; }
  return `${y}-${pad(m)}`;
}
const daysIn = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m, 0).getDate(); };
const monthName = (ym, long = true) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: long ? "long" : "short", year: "numeric" });
};
const monthOnly = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "long" }); };
function niceDate(iso, withDow = true) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", withDow ? { weekday: "short", month: "short", day: "numeric" } : { month: "short", day: "numeric" });
}
function addDaysISO(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return todayISO(dt);
}
const weekStartISO = (iso = todayISO()) => {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return addDaysISO(iso, -dt.getDay());
};
function dueDate(ym, day) { return `${ym}-${pad(Math.min(day, daysIn(ym)))}`; }
function monthsBetween(fromISO, toISO) {
  const [y1, m1] = fromISO.split("-").map(Number);
  const [y2, m2] = toISO.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function b64uToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

/* ---------------- data access ---------------- */
async function q(p) {
  const { data, error } = await p;
  if (error) throw error;
  return data;
}

const realApi = {
  async session() { return (await sb.auth.getSession()).data.session; },
  onAuth(cb) { sb.auth.onAuthStateChange((e, s) => cb(s, e)); },
  async sendReset(email) {
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) throw error;
  },
  async setPassword(password) {
    const { error } = await sb.auth.updateUser({ password });
    if (error) throw error;
  },
  async everything(hh) {
    const [transactions, allocations] = await Promise.all([
      q(sb.from("transactions").select("*").eq("household_id", hh).order("occurred_on").limit(20000)),
      q(sb.from("allocations").select("*").eq("household_id", hh).order("month").limit(20000)),
    ]);
    return { transactions, allocations };
  },
  async signUp(email, password, name) {
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: { name } } });
    if (error) throw error;
    if (!data.session) throw new Error("That email may already have an account. Try Sign in.");
    return data.session;
  },
  async signIn(email, password) {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data.session;
  },
  async signOut() { await sb.auth.signOut(); },
  async membership(uid) { return q(sb.from("members").select("household_id, display_name").eq("user_id", uid)); },
  async join(code, name) { return q(sb.rpc("join_household", { code, display_name: name })); },
  async core(hh, uid) {
    const [household, members, envelopes, months, goals, reminders, checkins, prefs] = await Promise.all([
      q(sb.from("households").select("*").eq("id", hh).single()),
      q(sb.from("members").select("user_id, display_name").eq("household_id", hh)),
      q(sb.from("envelopes").select("*").eq("household_id", hh).order("sort")),
      q(sb.from("months").select("*").eq("household_id", hh)),
      q(sb.from("goals").select("*").eq("household_id", hh).order("sort")),
      q(sb.from("reminders").select("*").eq("household_id", hh).order("due_on")),
      q(sb.from("checkins").select("*").eq("household_id", hh).order("week_start", { ascending: false }).limit(60)),
      q(sb.from("notify_prefs").select("*").eq("user_id", uid).maybeSingle()),
    ]);
    return { household, members, envelopes, months, goals, reminders, checkins, prefs };
  },
  async monthData(hh, ym) {
    const [alloc, txs, totals] = await Promise.all([
      q(sb.from("allocations").select("envelope_id, amount").eq("household_id", hh).eq("month", ym)),
      q(sb.from("transactions").select("*").eq("household_id", hh).gte("occurred_on", `${ym}-01`).lte("occurred_on", `${ym}-${pad(daysIn(ym))}`).order("occurred_on", { ascending: false }).order("created_at", { ascending: false })),
      q(sb.rpc("envelope_totals", { upto: ym })),
    ]);
    return { alloc, txs, totals };
  },
  async allocations(hh, ym) { return q(sb.from("allocations").select("envelope_id, amount").eq("household_id", hh).eq("month", ym)); },
  async goalTx(ids) {
    if (!ids.length) return [];
    return q(sb.from("transactions").select("envelope_id, amount, created_at, occurred_on").in("envelope_id", ids));
  },
  async addTx(row) { return q(sb.from("transactions").insert(row).select().single()); },
  async updateTx(id, patch) { return q(sb.from("transactions").update(patch).eq("id", id)); },
  async deleteTx(id) { return q(sb.from("transactions").delete().eq("id", id)); },
  async setAlloc(hh, ym, envelope_id, amount) {
    return q(sb.from("allocations").upsert({ household_id: hh, month: ym, envelope_id, amount }, { onConflict: "month,envelope_id" }));
  },
  async setAllocs(rows) { return q(sb.from("allocations").upsert(rows, { onConflict: "month,envelope_id" })); },
  async upsertMonth(row) { return q(sb.from("months").upsert(row, { onConflict: "household_id,month" })); },
  async updateEnvelope(id, patch) { return q(sb.from("envelopes").update(patch).eq("id", id)); },
  async addEnvelope(row) { return q(sb.from("envelopes").insert(row).select().single()); },
  async updateGoal(id, patch) { return q(sb.from("goals").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id)); },
  async addReminder(row) { return q(sb.from("reminders").insert(row)); },
  async updateReminder(id, patch) { return q(sb.from("reminders").update(patch).eq("id", id)); },
  async deleteReminder(id) { return q(sb.from("reminders").delete().eq("id", id)); },
  async saveCheckin(row) { return q(sb.from("checkins").upsert(row, { onConflict: "household_id,week_start" })); },
  async savePrefs(row) { return q(sb.from("notify_prefs").upsert(row, { onConflict: "user_id" })); },
  async updateMember(hh, uid, patch) { return q(sb.from("members").update(patch).eq("household_id", hh).eq("user_id", uid)); },
  async savePushSub(row) { return q(sb.from("push_subscriptions").upsert(row, { onConflict: "endpoint" })); },
  async vapidKey() { return (await (await fetch(FUNCTION_URL + "?vapid=1")).json()).publicKey; },
  async testPush() {
    const s = await realApi.session();
    const r = await fetch(FUNCTION_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.access_token}` },
      body: JSON.stringify({ test: true }),
    });
    return r.json();
  },
  subscribe(hh, onChange) {
    const ch = sb.channel("hh-" + hh);
    for (const table of ["transactions", "allocations", "envelopes", "months", "goals", "reminders", "checkins"]) {
      ch.on("postgres_changes", { event: "*", schema: "public", table, filter: `household_id=eq.${hh}` }, onChange);
    }
    ch.subscribe();
    return () => sb.removeChannel(ch);
  },
};

/* Demo mode: same interface, in memory (used for previews and tests only). */
function makeDemoApi(seed) {
  const db = structuredClone(seed);
  const uid = "demo-user";
  db.transactions ||= [];
  db.checkins ||= [];
  db.prefs ||= { user_id: uid, household_id: db.household.id, daily_time: "20:00", bill_alerts: true, bill_time: "09:00", checkin_dow: 0, checkin_time: "19:00", plan_reminders: true };
  const id = () => Math.random().toString(36).slice(2);
  const sum = (arr) => arr.reduce((n, x) => n + Number(x.amount), 0);
  return {
    async session() { return { user: { id: uid, user_metadata: { name: "Demo" } }, access_token: "demo" }; },
    onAuth() {},
    async signUp() {}, async signIn() {}, async signOut() {}, async sendReset() {}, async setPassword() {},
    async everything() { return { transactions: db.transactions, allocations: db.allocations }; },
    async membership() { return [{ household_id: db.household.id, display_name: "Demo" }]; },
    async join() { return db.household.id; },
    async core() {
      return {
        household: db.household, members: db.members, envelopes: [...db.envelopes].sort((a, b) => a.sort - b.sort),
        months: db.months, goals: db.goals, reminders: db.reminders, checkins: db.checkins, prefs: db.prefs,
      };
    },
    async monthData(_hh, ym) {
      const end = `${ym}-${pad(daysIn(ym))}`;
      const txs = db.transactions.filter((t) => t.occurred_on >= `${ym}-01` && t.occurred_on <= end)
        .sort((a, b) => (b.occurred_on + b.created_at).localeCompare(a.occurred_on + a.created_at));
      const totals = db.envelopes.filter((e) => e.kind === "save").map((e) => ({
        envelope_id: e.id,
        allocated: sum(db.allocations.filter((a) => a.envelope_id === e.id && a.month <= ym)),
        spent: sum(db.transactions.filter((t) => t.envelope_id === e.id && t.occurred_on <= end)),
      }));
      return { alloc: db.allocations.filter((a) => a.month === ym), txs, totals };
    },
    async allocations(_hh, ym) { return db.allocations.filter((a) => a.month === ym); },
    async goalTx(ids) { return db.transactions.filter((t) => ids.includes(t.envelope_id)); },
    async addTx(row) { const t = { id: id(), created_by: uid, created_at: new Date().toISOString(), ...row }; db.transactions.push(t); return t; },
    async updateTx(tid, patch) { Object.assign(db.transactions.find((t) => t.id === tid), patch); },
    async deleteTx(tid) { db.transactions = db.transactions.filter((t) => t.id !== tid); },
    async setAlloc(hh, ym, envelope_id, amount) {
      const a = db.allocations.find((x) => x.month === ym && x.envelope_id === envelope_id);
      if (a) a.amount = amount; else db.allocations.push({ household_id: hh, month: ym, envelope_id, amount });
    },
    async setAllocs(rows) { for (const r of rows) await this.setAlloc(r.household_id, r.month, r.envelope_id, r.amount); },
    async upsertMonth(row) { const m = db.months.find((x) => x.month === row.month); if (m) Object.assign(m, row); else db.months.push(row); },
    async updateEnvelope(eid, patch) { Object.assign(db.envelopes.find((e) => e.id === eid), patch); },
    async addEnvelope(row) { const e = { id: id(), start_balance: 0, archived: false, ...row }; db.envelopes.push(e); return e; },
    async updateGoal(gid, patch) { Object.assign(db.goals.find((g) => g.id === gid), patch, { updated_at: new Date().toISOString() }); },
    async addReminder(row) { db.reminders.push({ id: id(), ...row }); },
    async updateReminder(rid, patch) { Object.assign(db.reminders.find((r) => r.id === rid), patch); },
    async deleteReminder(rid) { db.reminders = db.reminders.filter((r) => r.id !== rid); },
    async saveCheckin(row) { db.checkins = db.checkins.filter((c) => c.week_start !== row.week_start); db.checkins.unshift({ ...row, done_at: new Date().toISOString() }); },
    async savePrefs(row) { Object.assign(db.prefs, row); },
    async updateMember(_hh, u, patch) { Object.assign(db.members.find((m) => m.user_id === u), patch); },
    async savePushSub() {}, async vapidKey() { return ""; }, async testPush() { return {}; },
    subscribe() { return () => {}; },
  };
}
const api = DEMO ? makeDemoApi(window.__DEMO_SEED) : realApi;

/* ---------------- state ---------------- */
const S = {
  session: null, uid: null, hh: null, household: null, members: [], prefs: null,
  envelopes: [], envById: new Map(), months: new Map(), goals: [], reminders: [], checkins: [],
  month: ymOf(todayISO()), alloc: new Map(), txs: [], spent: new Map(), totals: new Map(),
  planMonth: ymAdd(ymOf(todayISO()), 1), planAlloc: new Map(),
  loading: true, error: null, unsub: null, sheetOpen: false,
};
const route = () => (location.hash || "#/").replace(/^#\/?/, "") || "home";

async function loadCore() {
  const c = await api.core(S.hh, S.uid);
  S.household = c.household;
  S.members = c.members;
  S.envelopes = c.envelopes;
  S.envById = new Map(c.envelopes.map((e) => [e.id, e]));
  S.months = new Map(c.months.map((m) => [m.month, m]));
  S.goals = c.goals;
  S.reminders = c.reminders;
  S.checkins = c.checkins;
  S.prefs = c.prefs;
  S.goalTx = await api.goalTx(c.envelopes.filter((e) => e.kind === "goal").map((e) => e.id));
}
async function loadMonth() {
  const d = await api.monthData(S.hh, S.month);
  S.alloc = new Map(d.alloc.map((a) => [a.envelope_id, Number(a.amount)]));
  S.txs = d.txs;
  S.spent = new Map();
  for (const t of d.txs) S.spent.set(t.envelope_id, (S.spent.get(t.envelope_id) || 0) + Number(t.amount));
  S.totals = new Map(d.totals.map((t) => [t.envelope_id, { allocated: Number(t.allocated), spent: Number(t.spent) }]));
  const nowYm = ymOf(todayISO());
  if (S.month === nowYm) { S.nowAlloc = S.alloc; S.nowSpent = S.spent; }
  else {
    const n = await api.monthData(S.hh, nowYm);
    S.nowAlloc = new Map(n.alloc.map((a) => [a.envelope_id, Number(a.amount)]));
    S.nowSpent = new Map();
    for (const t of n.txs) S.nowSpent.set(t.envelope_id, (S.nowSpent.get(t.envelope_id) || 0) + Number(t.amount));
  }
}
async function loadPlan() {
  const rows = await api.allocations(S.hh, S.planMonth);
  S.planAlloc = new Map(rows.map((a) => [a.envelope_id, Number(a.amount)]));
}
async function reload() {
  try {
    await loadCore();
    await Promise.all([loadMonth(), loadPlan()]);
    S.error = null;
  } catch (e) {
    S.error = e.message || String(e);
  }
  S.loading = false;
  updateBadge();
  scheduleRender();
}
let reloadTimer = null;
function reloadSoon() { clearTimeout(reloadTimer); reloadTimer = setTimeout(reload, 350); }

/* ---------------- derived numbers ---------------- */
const active = () => S.envelopes.filter((e) => !e.archived);
const bySection = (sec) => active().filter((e) => e.section === sec && (e.kind === "spend" || e.kind === "save"));
const bills = () => active().filter((e) => e.kind === "bill");
const goalEnvs = () => active().filter((e) => e.kind === "goal");
const MONTH_LETTERS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dueMonthsText = (e) => (e.due_months && e.due_months.length ? e.due_months.map((m) => MONTH_LETTERS[m - 1]).join(" & ") + " only" : "");
function sortedBills(ym = S.month) {
  const order = { late: 0, soon: 1, later: 2, anytime: 3, paid: 4, none: 5 };
  return bills().map((e) => [e, billInfo(e, ym)]).filter(([, b]) => b.planned > 0)
    .sort((a, b) => order[a[1].state] - order[b[1].state] || (a[1].due || "9").localeCompare(b[1].due || "9"));
}
function goalCurrent(g) {
  const env = S.envelopes.find((e) => e.goal_id === g.id);
  const base = Number(g.current_value);
  if (!env || g.kind === "number") return base;
  const since = g.baseline_at || g.updated_at;
  const added = (S.goalTx || []).filter((t) => t.envelope_id === env.id && (!since || Date.parse(t.created_at) > Date.parse(since))).reduce((n, t) => n + Number(t.amount), 0);
  return round2(g.kind === "debt" ? base - added : base + added);
}
const memberName = (uid) => S.members.find((m) => m.user_id === uid)?.display_name || "";
const hasPlan = (ym) => S.months.has(ym);

function envNumbers(e, ym = S.month) {
  const planned = S.alloc.get(e.id) || 0;
  const spent = S.spent.get(e.id) || 0;
  if (e.kind === "save") {
    const t = S.totals.get(e.id) || { allocated: 0, spent: 0 };
    return { planned, spent, balance: Number(e.start_balance || 0) + t.allocated - t.spent };
  }
  const left = planned - spent;
  const today = todayISO();
  let frac = 1;
  if (ym === ymOf(today)) frac = Number(today.slice(8)) / daysIn(ym);
  else if (ym > ymOf(today)) frac = 0;
  const pace = planned * frac;
  let status = "ok";
  if (left < -0.004) status = "over";
  else if (planned > 0 && spent > pace + planned * 0.1) status = "warn";
  return { planned, spent, left, frac, status };
}
function billInfo(e, ym = S.month) {
  const planned = S.alloc.get(e.id) || 0;
  const paid = S.spent.get(e.id) || 0;
  const left = round2(planned - paid);
  const due = e.due_day ? dueDate(ym, e.due_day) : null;
  const today = todayISO();
  let state = "later";
  if (planned <= 0) state = "none";
  else if (left <= 0.004) state = "paid";
  else if (due && due < today && ym <= ymOf(today)) state = "late";
  else if (due && due <= addDaysISO(today, 7)) state = "soon";
  else if (!due) state = "anytime";
  return { planned, paid, left, due, state };
}
function planTotals(ym, allocMap) {
  const m = S.months.get(ym);
  const income = (m?.income || []).reduce((n, x) => n + Number(x.amount || 0), 0);
  let planned = 0;
  for (const e of active()) planned += allocMap.get(e.id) || 0;
  return { income: round2(income), planned: round2(planned), left: round2(income - planned) };
}
function attentionCount() {
  const today = todayISO();
  const ym = ymOf(today);
  let n = 0;
  if (hasPlan(ym) && S.nowAlloc) {
    for (const e of bills()) {
      if (!e.due_day) continue;
      const planned = S.nowAlloc.get(e.id) || 0;
      const left = planned - (S.nowSpent.get(e.id) || 0);
      if (planned > 0 && left > 0.004 && dueDate(ym, e.due_day) <= addDaysISO(today, 3)) n++;
    }
  }
  n += S.reminders.filter((r) => !r.done_at && r.due_on <= addDaysISO(today, 3)).length;
  if (Number(today.slice(8)) >= 25 && !hasPlan(ymAdd(ym, 1))) n++;
  return n;
}
function updateBadge() {
  const n = attentionCount();
  try {
    if (navigator.setAppBadge) n > 0 ? navigator.setAppBadge(n) : navigator.clearAppBadge();
  } catch { /* not supported */ }
}
function checkinDue() {
  const p = S.prefs;
  if (!p || p.checkin_dow == null) return false;
  const now = new Date();
  if (now.getDay() < p.checkin_dow) return false;
  return !S.checkins.some((c) => c.week_start === weekStartISO());
}
function streak() {
  const done = new Set(S.checkins.map((c) => c.week_start));
  let w = weekStartISO();
  if (!done.has(w)) w = addDaysISO(w, -7);
  let n = 0;
  while (done.has(w)) { n++; w = addDaysISO(w, -7); }
  return n;
}

/* ---------------- rendering ---------------- */
let renderPending = false;
function scheduleRender() {
  const a = document.activeElement;
  if (a && a.closest && a.closest("#app") && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && !S.sheetOpen) {
    renderPending = true;
    return;
  }
  render();
}
document.addEventListener("focusout", () => setTimeout(() => { if (renderPending) { renderPending = false; scheduleRender(); } }, 50));

function render() {
  const app = $("#app");
  const r = route();
  if (S.recovery) return app.replaceChildren(viewNewPassword());
  if (!S.session) return app.replaceChildren(viewAuth());
  if (!S.hh) return app.replaceChildren(viewJoin());
  if (S.loading) return app.replaceChildren(h("div", { class: "spinner" }, "Loading…"));
  const [name, arg] = r.split("/");
  let view;
  if (name === "bills") view = viewBills();
  else if (name === "goals") view = viewGoals();
  else if (name === "plan") view = viewPlan();
  else if (name === "checkin") view = viewCheckin();
  else if (name === "settings") view = viewSettings();
  else if (name === "env" && arg) view = viewEnvelope(arg);
  else if (name === "envelopes") view = viewEditEnvelopes();
  else if (name === "activity") view = viewActivity();
  else view = viewHome();
  const y = window.scrollY;
  app.replaceChildren(...view, navBar(name));
  if (S.keepScroll) window.scrollTo(0, y);
  S.keepScroll = false;
}

function header(title, sub, opts = {}) {
  return h("header", { class: "top" },
    opts.back ? h("button", { class: "icon-btn", "aria-label": "Back", onclick: () => history.length > 1 ? history.back() : go("") }, "‹") : null,
    h("div", { class: "grow" }, h("h1", {}, title), sub ? h("div", { class: "sub" }, sub) : null),
    opts.right || null,
  );
}
function monthSwitcher(get, set) {
  return h("div", { class: "row" },
    h("button", { class: "icon-btn", "aria-label": "Previous month", onclick: () => set(ymAdd(get(), -1)) }, "‹"),
    h("button", { class: "icon-btn", "aria-label": "Next month", onclick: () => set(ymAdd(get(), 1)) }, "›"),
  );
}
async function setMonth(ym) { S.month = ym; await loadMonth(); S.keepScroll = false; render(); }
async function setPlanMonth(ym) { S.planMonth = ym; await loadPlan(); render(); }
function go(path) { location.hash = "#/" + path; }

function navBar(cur) {
  const count = attentionCount();
  const tab = (path, ico, label, dot) => h("a", { href: "#/" + path, class: (cur === path || (path === "" && cur === "home")) ? "on" : "" },
    h("span", { class: "ico" }, ico), label, dot ? h("span", { class: "dot" }, dot) : null);
  return h("nav", { class: "nav" },
    tab("", "✉️", "Envelopes"),
    tab("bills", "📅", "Bills", count || null),
    h("button", { class: "fab", "aria-label": "Log spending", onclick: () => openAdd() }, "+"),
    tab("goals", "🎯", "Goals"),
    tab("plan", "🗓️", "Plan"),
  );
}

function bar(fraction, cls = "", pace = null) {
  const f = Math.max(0, Math.min(1, fraction || 0));
  return h("div", { class: "bar " + cls },
    h("i", { style: `width:${(f * 100).toFixed(1)}%` }),
    pace != null && pace > 0 && pace < 1 ? h("span", { class: "pace", style: `left:${(pace * 100).toFixed(1)}%` }) : null);
}

/* ---------- Home ---------- */
function viewHome() {
  const ym = S.month;
  const today = todayISO();
  const isNow = ym === ymOf(today);
  const out = [header(monthName(ym), isNow ? `${daysIn(ym) - Number(today.slice(8)) + 1} days left` : (ym < ymOf(today) ? "Past month" : "Upcoming"),
    { right: h("div", { class: "row" }, monthSwitcher(() => S.month, setMonth), h("button", { class: "icon-btn", "aria-label": "Settings", onclick: () => go("settings") }, "⚙︎")) })];
  const main = h("main", {});
  out.push(main);

  if (S.error) main.append(h("div", { class: "banner red" }, h("span", { class: "big" }, "⚠️"), h("div", {}, "Couldn't load: ", S.error)));
  main.append(...homeBanners());

  if (!hasPlan(ym)) {
    const next = [...S.months.keys()].filter((k) => k > ym).sort()[0];
    const prev = [...S.months.keys()].filter((k) => k < ym).sort().pop();
    main.append(h("div", { class: "card empty" },
      h("div", { class: "big" }, "🗓️"),
      h("h2", {}, `No plan for ${monthOnly(ym)}`),
      next ? h("p", { class: "muted" }, `${monthOnly(next)}'s plan is ready. It starts on ${niceDate(next + "-01", false)}.`) : null,
      isNow ? h("button", { class: "btn primary block", onclick: () => startMonth(ym, prev || next) },
        next && !prev ? `Start ${monthOnly(ym)} now with ${monthOnly(next)}'s amounts` : `Start ${monthOnly(ym)}`) : null,
      isNow && next ? h("p", { class: "small muted" }, "Good for a warm-up: log the rest of this month so the habit is going before the real start.") : null,
      next ? h("button", { class: "link", onclick: () => setMonth(next) }, `Look at ${monthOnly(next)} →`) : null,
    ));
    return out;
  }

  const everyday = bySection("Everyday");
  const fun = bySection("Fun & personal");
  const spendLeft = [...everyday, ...fun].reduce((n, e) => n + Math.max(0, envNumbers(e).left), 0);
  const overs = [...everyday, ...fun].map((e) => envNumbers(e).left).filter((l) => l < -0.004);
  const overCount = overs.length, overBy = -overs.reduce((n, l) => n + l, 0);
  main.append(h("div", { class: "hero" },
    h("div", { class: "label" }, "Left to spend this month"),
    h("div", { class: "value num" }, money(spendLeft, { cents: false })),
    overBy > 0.004 ? h("div", { class: "small", style: "color:var(--red);font-weight:600" }, `${overCount} envelope${overCount > 1 ? "s are" : " is"} over by ${money(overBy, { cents: false })} in total`) : null,
  ));

  const grid = (list) => h("div", { class: "grid3" }, list.map(envCard));
  if (everyday.length) main.append(h("div", { class: "section-title" }, "Everyday"), grid(everyday));
  if (fun.length) main.append(h("div", { class: "section-title" }, "Fun & personal"), grid(fun));

  const bl = sortedBills();
  const paidCount = bl.filter(([, b]) => b.state === "paid").length;
  const late = bl.filter(([, b]) => b.state === "late").length;
  const nextBill = bl.find(([, b]) => b.state !== "paid" && b.due);
  const billSub = late ? `${late} late · ${paidCount} of ${bl.length} paid`
    : nextBill ? `${paidCount} of ${bl.length} paid · next: ${nextBill[0].name} ${niceDate(nextBill[1].due, false)}`
    : `${paidCount} of ${bl.length} paid`;
  main.append(fold("bills", "📅 Bills", billSub, () => h("div", { class: "list" }, bl.map(([e, b]) => billRow(e, b)))));

  const gl = goalEnvs().filter((e) => (S.alloc.get(e.id) || 0) > 0 || (S.spent.get(e.id) || 0) > 0);
  if (gl.length) {
    const toMove = gl.reduce((n, e) => n + Math.max(0, (S.alloc.get(e.id) || 0) - (S.spent.get(e.id) || 0)), 0);
    main.append(fold("goals", "🎯 Goal transfers", toMove > 0.004 ? `${money(toMove)} still to move this month` : "All moved this month ✓",
      () => h("div", { class: "list" }, gl.map((e) => billRow(e, billInfo(e))))));
  }
  main.append(h("button", { class: "fold fold-head", style: "width:100%", onclick: () => go("activity") },
    h("div", { class: "grow" }, h("div", { class: "bold" }, "🧾 All activity"), h("div", { class: "small muted" }, `${S.txs.length} entries in ${monthOnly(ym)}`)),
    h("span", { class: "caret" }, "›")));
  return out;
}

/* ---------- All activity ---------- */
function viewActivity() {
  const out = [header("All activity", monthName(S.month), { back: true, right: monthSwitcher(() => S.month, setMonth) })];
  const main = h("main", {});
  out.push(main);
  const listBox = h("div", {});
  let filter = "all";
  const search = h("input", { class: "text", type: "search", placeholder: "Search store, note or amount", value: S.activityQuery || "" });
  const seg = h("div", { class: "seg", style: "margin:10px 0" });
  const draw = () => {
    const qy = search.value.trim().toLowerCase();
    S.activityQuery = search.value;
    const rows = S.txs.filter((t) => {
      const e = S.envById.get(t.envelope_id);
      if (!e) return false;
      if (filter === "spend" && e.kind !== "spend") return false;
      if (filter === "bills" && e.kind === "spend") return false;
      if (!qy) return true;
      return `${t.note || ""} ${e.name} ${Number(t.amount).toFixed(2)}`.toLowerCase().includes(qy);
    });
    const total = rows.reduce((n, t) => n + Number(t.amount), 0);
    const byDay = new Map();
    for (const t of rows) { if (!byDay.has(t.occurred_on)) byDay.set(t.occurred_on, []); byDay.get(t.occurred_on).push(t); }
    seg.replaceChildren([["all", "Everything"], ["spend", "Spending"], ["bills", "Bills & goals"]].map(([k, label]) =>
      h("button", { class: filter === k ? "on" : "", onclick: () => { filter = k; draw(); } }, label)));
    listBox.replaceChildren(
      h("div", { class: "row between small muted", style: "margin:4px 6px" }, h("span", {}, `${rows.length} entries`), h("span", { class: "num" }, money(total, { cents: true }))),
      rows.length ? [...byDay.entries()].map(([day, list]) => [
        h("div", { class: "section-title" }, niceDate(day), h("span", { class: "tiny num" }, money(list.reduce((n, t) => n + Number(t.amount), 0), { cents: true }))),
        h("div", { class: "list" }, list.map(activityRow)),
      ]) : h("p", { class: "muted", style: "margin:10px 6px" }, "Nothing matches."));
  };
  search.addEventListener("input", draw);
  draw();
  main.append(search, seg, listBox);
  return out;
}
function activityRow(t) {
  const e = S.envById.get(t.envelope_id);
  const who = memberName(t.created_by);
  return h("button", { class: "item", onclick: () => openEditTx(t) },
    h("span", { class: "emoji", style: "font-size:20px" }, e.emoji),
    h("div", { class: "grow" },
      h("div", { class: "bold" }, t.note || e.name),
      h("div", { class: "meta" }, [e.name, who].filter(Boolean).join(" · "))),
    h("div", { class: "amt num", style: Number(t.amount) < 0 ? "color:var(--green)" : "" }, Number(t.amount) < 0 ? "+" + money(-t.amount) : money(t.amount, { cents: true })));
}

function fold(key, title, sub, body) {
  const open = ls.get("fold-" + key, false);
  return h("div", { class: "fold" + (open ? " open" : "") },
    h("button", { class: "fold-head", "aria-expanded": String(open), onclick: () => { ls.set("fold-" + key, !open); S.keepScroll = true; render(); } },
      h("div", { class: "grow" }, h("div", { class: "bold" }, title), sub ? h("div", { class: "small muted" }, sub) : null),
      h("span", { class: "caret" }, "›")),
    open ? body() : null);
}

function homeBanners() {
  const out = [];
  if (isIOS() && !isStandalone() && !ls.get("hideInstall", false)) {
    out.push(h("div", { class: "banner" }, h("span", { class: "big" }, "📲"),
      h("div", { class: "grow small" }, h("b", {}, "Put this on your Home Screen. "), "In Safari tap ··· then Share, then Add to Home Screen. Open it from the icon to get reminders."),
      h("button", { class: "icon-btn", "aria-label": "Hide", onclick: () => { ls.set("hideInstall", true); render(); } }, "✕")));
  }
  if (isStandalone() && "Notification" in window && Notification.permission === "default") {
    out.push(h("button", { class: "banner green", onclick: enablePush }, h("span", { class: "big" }, "🔔"),
      h("div", { class: "grow small" }, h("b", {}, "Turn on reminders. "), "Bills due, an evening nudge to log, and your weekly check-in.")));
  }
  const today = todayISO();
  if (S.month === ymOf(today) && hasPlan(S.month)) {
    const due = bills().map((e) => [e, billInfo(e)]).filter(([, b]) => b.planned > 0 && ((b.state === "late") || (b.state === "soon" && b.due <= addDaysISO(today, 3))));
    if (due.length) {
      out.push(h("button", { class: "banner " + (due.some(([, b]) => b.state === "late") ? "red" : "amber"), onclick: () => go("bills") },
        h("span", { class: "big" }, "📅"),
        h("div", { class: "grow small" }, h("b", {}, `${due.length} bill${due.length > 1 ? "s" : ""} due soon: `), due.map(([e]) => e.name).join(", "))));
    }
  }
  const rems = S.reminders.filter((r) => !r.done_at && r.due_on <= addDaysISO(today, 3));
  for (const r of rems) {
    out.push(h("button", { class: "banner", onclick: () => go("bills") }, h("span", { class: "big" }, "📌"),
      h("div", { class: "grow small" }, h("b", {}, r.title), ` · ${r.due_on < today ? "overdue" : niceDate(r.due_on)}`)));
  }
  if (checkinDue()) {
    out.push(h("button", { class: "banner green", onclick: () => go("checkin") }, h("span", { class: "big" }, "☕"),
      h("div", { class: "grow small" }, h("b", {}, "Weekly check-in. "), "15 minutes together.", streak() ? ` ${streak()}-week streak 🔥` : "")));
  }
  if (Number(today.slice(8)) >= 20 && !hasPlan(ymAdd(ymOf(today), 1))) {
    out.push(h("button", { class: "banner amber", onclick: () => { S.planMonth = ymAdd(ymOf(today), 1); go("plan"); } }, h("span", { class: "big" }, "🗓️"),
      h("div", { class: "grow small" }, h("b", {}, `Plan ${monthOnly(ymAdd(ymOf(today), 1))}. `), "About 10 minutes.")));
  }
  return out;
}

function envCard(e) {
  const n = envNumbers(e);
  const cls = n.status === "over" ? "over" : n.status === "warn" ? "warn" : "";
  return h("button", { class: "env " + cls, onclick: () => go("env/" + e.id) },
    h("div", { class: "emoji big-emoji" }, e.emoji),
    h("div", { class: "name" }, h("span", {}, e.name)),
    h("div", { class: "left num" }, n.left < 0 ? money(-n.left, { cents: false }) : money(n.left, { cents: false })),
    h("div", { class: "of" }, n.left < 0 ? "over" : `of ${money(n.planned, { cents: false })}`),
    bar(n.planned ? n.spent / n.planned : 0, cls, S.month === ymOf(todayISO()) ? n.frac : null),
  );
}
async function startMonth(ym, fromYm) {
  const src = fromYm ? S.months.get(fromYm) : null;
  const fromAlloc = fromYm ? await api.allocations(S.hh, fromYm) : [];
  const amounts = new Map(fromAlloc.map((a) => [a.envelope_id, Number(a.amount)]));
  await api.upsertMonth({ household_id: S.hh, month: ym, income: src?.income || [] });
  const mNum = Number(ym.slice(5));
  const amountFor = (e) => {
    if (e.kind === "bill" && e.due_months && e.due_months.length) return e.due_months.includes(mNum) ? Number(e.default_amount || 0) : 0;
    return amounts.has(e.id) ? amounts.get(e.id) : Number(e.default_amount || 0);
  };
  await api.setAllocs(active().map((e) => ({ household_id: S.hh, month: ym, envelope_id: e.id, amount: amountFor(e) })));
  toast(`${monthOnly(ym)} is ready`);
  await reload();
}

/* ---------- Envelope detail ---------- */
function viewEnvelope(id) {
  const e = S.envById.get(id);
  if (!e) return [header("Envelope", null, { back: true }), h("main", {}, h("p", {}, "Not found."))];
  const out = [header(`${e.emoji} ${e.name}`, monthName(S.month), { back: true })];
  const main = h("main", {});
  out.push(main);
  const txs = S.txs.filter((t) => t.envelope_id === id);
  if (e.kind === "spend") {
    const n = envNumbers(e);
    const cls = n.status === "over" ? "over" : n.status === "warn" ? "warn" : "";
    main.append(h("div", { class: "card" },
      h("div", { class: "hero" }, h("div", { class: "label" }, n.left < 0 ? "Over by" : "Left this month"),
        h("div", { class: "value num " + (n.left < 0 ? "bad" : "") }, money(Math.abs(n.left)))),
      bar(n.planned ? n.spent / n.planned : 0, cls, S.month === ymOf(todayISO()) ? n.frac : null),
      h("div", { class: "row between small muted", style: "margin-top:8px" },
        h("span", {}, `Spent ${money(n.spent)}`), h("span", {}, `Planned ${money(n.planned)}`)),
      n.status === "warn" ? h("p", { class: "small", style: "color:var(--amber);margin:10px 0 0" }, "Spending is running ahead of the month. The line on the bar shows where you'd be at an even pace.") : null,
    ));
  } else if (e.kind === "save") {
    const n = envNumbers(e);
    main.append(h("div", { class: "card" },
      h("div", { class: "hero" }, h("div", { class: "label" }, "In this envelope"), h("div", { class: "value num" + (n.balance < 0 ? " bad" : "") }, money(n.balance))),
      e.target ? [bar(n.balance / e.target, "blue"), h("p", { class: "small muted" }, `Goal: ${money(e.target)} by ${niceDate(e.target_date, false)}.`)] : null,
      h("p", { class: "small muted", style: "margin-bottom:0" }, `Adding ${money(n.planned)} in ${monthOnly(S.month)}. Whatever isn't spent carries over.`),
    ));
  } else {
    const b = billInfo(e);
    const isGoal = e.kind === "goal";
    main.append(h("div", { class: "card" },
      h("div", { class: "hero" }, h("div", { class: "label" }, b.state === "paid" ? (isGoal ? "Moved" : "Paid") : (isGoal ? "Still to move" : "Still to pay")),
        h("div", { class: "value num " + (b.state === "paid" ? "good" : "") }, b.state === "paid" ? "✓" : money(b.left))),
      h("p", { class: "small muted", style: "text-align:center" }, `${money(b.planned)} planned${b.due ? " · due " + niceDate(b.due) : " · any time this month"}`),
      b.state !== "paid" && b.planned > 0 ? h("button", { class: "btn primary block", onclick: () => markBillPaid(e) }, `Mark ${money(b.left)} ${isGoal ? "moved" : "paid"}`) : null,
    ));
  }
  if (e.note) main.append(h("p", { class: "small muted", style: "margin:4px 6px" }, e.note));
  main.append(h("div", { class: "row", style: "gap:8px;margin:12px 0" },
    e.kind !== "goal" ? h("button", { class: "btn grow", onclick: () => openAdd(id) }, e.kind === "bill" ? "Log a payment" : "Log spending") : null,
    e.kind === "spend" ? h("button", { class: "btn grow", onclick: () => openMove(e) }, "Move money") : null,
    h("button", { class: "btn", onclick: () => openAmount(e) }, "✎")));
  main.append(h("div", { class: "section-title" }, `${monthOnly(S.month)} activity`));
  main.append(txs.length ? h("div", { class: "list" }, txs.map(txRow)) : h("p", { class: "muted", style: "margin:6px" }, "Nothing logged yet."));
  return out;
}
function txRow(t) {
  const who = memberName(t.created_by);
  return h("button", { class: "item", onclick: () => openEditTx(t) },
    h("div", { class: "grow" },
      h("div", { class: "bold" }, t.note || (S.envById.get(t.envelope_id)?.name ?? "")),
      h("div", { class: "meta" }, [niceDate(t.occurred_on), who].filter(Boolean).join(" · "))),
    h("div", { class: "amt num", style: Number(t.amount) < 0 ? "color:var(--green)" : "" }, Number(t.amount) < 0 ? "+" + money(-t.amount) : money(t.amount)));
}

/* ---------- Bills ---------- */
function viewBills() {
  const ym = S.month;
  const out = [header("Bills", monthName(ym), { right: monthSwitcher(() => S.month, setMonth) })];
  const main = h("main", {});
  out.push(main);
  const today = todayISO();
  const rows = bills().map((e) => [e, billInfo(e, ym)]);

  // calendar
  const first = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1, 1).getDay();
  const cells = [];
  for (const d of ["S", "M", "T", "W", "T", "F", "S"]) cells.push(h("div", { class: "dow" }, d));
  for (let i = 0; i < first; i++) cells.push(h("div", {}));
  for (let d = 1; d <= daysIn(ym); d++) {
    const iso = `${ym}-${pad(d)}`;
    const dots = [];
    for (const [, b] of rows) if (b.due === iso && b.planned > 0) dots.push(h("i", { class: b.state === "paid" ? "paid" : b.state === "late" ? "late" : "" }));
    for (const r of S.reminders) if (r.due_on === iso && !r.done_at) dots.push(h("i", { class: "rem" }));
    cells.push(h("div", { class: "d" + (iso === today ? " today" : "") + (dots.length ? " has" : "") }, d, dots.length ? h("div", { class: "dots" }, dots.slice(0, 4)) : null));
  }
  main.append(h("div", { class: "card" }, h("div", { class: "cal" }, cells),
    h("div", { class: "row small muted", style: "gap:14px;margin-top:10px;justify-content:center" },
      h("span", {}, "🟢 paid"), h("span", {}, "🟠 to pay"), h("span", {}, "🔴 late"), h("span", {}, "🔵 reminder"))));

  if (!hasPlan(ym)) {
    main.append(h("p", { class: "muted" }, `There's no plan for ${monthOnly(ym)}, so bills can't be marked paid yet.`));
  }
  const groups = [
    ["late", "Late"], ["soon", "Next 7 days"], ["later", "Later this month"], ["anytime", "Any time this month"], ["paid", "Paid"],
  ];
  for (const [key, label] of groups) {
    const g = rows.filter(([, b]) => b.state === key && b.planned > 0).sort((a, b) => (a[1].due || "").localeCompare(b[1].due || ""));
    if (!g.length) continue;
    main.append(h("div", { class: "section-title" }, label), h("div", { class: "list" }, g.map(([e, b]) => billRow(e, b))));
  }

  const upcoming = S.reminders.filter((r) => !r.done_at).sort((a, b) => a.due_on.localeCompare(b.due_on));
  main.append(h("div", { class: "section-title" }, "Reminders", h("button", { class: "link tiny", onclick: openReminder }, "+ Add")));
  main.append(upcoming.length ? h("div", { class: "list" }, upcoming.map((r) =>
    h("div", { class: "item" },
      h("span", { class: "emoji", style: "font-size:20px" }, "📌"),
      h("div", { class: "grow" }, h("div", { class: "bold" }, r.title),
        h("div", { class: "meta" }, `${niceDate(r.due_on)}${r.amount ? " · " + money(r.amount) : ""}`),
        r.note ? h("div", { class: "meta" }, r.note) : null),
      h("button", { class: "btn small", onclick: async () => { await api.updateReminder(r.id, { done_at: new Date().toISOString(), done_by: S.uid }); toast("Done ✓"); reload(); } }, "Done"))))
    : h("p", { class: "muted", style: "margin:6px" }, "Nothing coming up."));
  return out;
}
function billRow(e, b) {
  const isGoal = e.kind === "goal";
  const pill = b.state === "paid" ? h("span", { class: "pill green" }, isGoal ? "Moved" : "Paid")
    : b.state === "late" ? h("span", { class: "pill red" }, "Late")
    : b.due ? h("span", { class: "pill " + (b.state === "soon" ? "amber" : "gray") }, niceDate(b.due)) : h("span", { class: "pill gray" }, isGoal ? "This month" : "Any day");
  return h("div", { class: "item" },
    h("span", { class: "emoji", style: "font-size:22px" }, e.emoji),
    h("button", { class: "grow", style: "border:0;background:none;text-align:left;padding:0", onclick: () => go("env/" + e.id) },
      h("div", { class: "bold" }, e.name),
      h("div", { class: "meta" }, b.state === "paid" ? money(b.planned) : b.paid > 0 ? `${money(b.left)} left of ${money(b.planned)}` : money(b.planned), " ", pill)),
    b.state !== "paid" && hasPlan(S.month) ? h("button", { class: "btn small", onclick: () => markBillPaid(e) }, isGoal ? "Moved" : "Paid") : null);
}
async function markBillPaid(e) {
  const b = billInfo(e);
  if (b.left <= 0) return;
  const today = todayISO();
  const date = ymOf(today) === S.month ? today : (b.due || `${S.month}-01`);
  const t = await api.addTx({ household_id: S.hh, envelope_id: e.id, amount: b.left, occurred_on: date, note: e.kind === "goal" ? "Moved" : "Paid" });
  toast(`${e.name} marked ${e.kind === "goal" ? "moved" : "paid"}`, async () => { await api.deleteTx(t.id); reload(); });
  S.keepScroll = true;
  await reload();
}

/* ---------- Goals ---------- */
function viewGoals() {
  const out = [header("Goals", "The bigger things")];
  const main = h("main", {});
  out.push(main);
  for (const g of S.goals) main.append(goalCard(g));
  main.append(h("p", { class: "small muted", style: "margin:14px 6px" },
    "Plan how much goes to each goal in the monthly plan. Some months it's more, some months less. Tap Moved once the money is moved, and it's added here. Use Update now and then to match the bank or loan site."));
  return out;
}
function goalCard(g) {
  const start = Number(g.start_value), cur = goalCurrent(g), target = Number(g.target_value);
  const env = S.envelopes.find((e) => e.goal_id === g.id);
  const ym = ymOf(todayISO());
  const planned = env && hasPlan(ym) && S.nowAlloc ? S.nowAlloc.get(env.id) || 0 : 0;
  const moved = env && S.nowSpent ? S.nowSpent.get(env.id) || 0 : 0;
  let frac = 0, big = "", line = "", proj = "";
  if (g.kind === "debt") {
    frac = start > target ? (start - cur) / (start - target) : 1;
    big = money(cur, { cents: false });
    line = `left · ${Math.round(frac * 100)}% paid off`;
    if (g.target_date) proj = `Last regular payment about ${monthName(ymOf(g.target_date), false)}. Extra payments bring it sooner.`;
  } else if (g.kind === "number") {
    frac = target > start ? (cur - start) / (target - start) : 1;
    big = String(Math.round(cur));
    line = `goal ${Math.round(target)}${g.target_date ? " by " + monthName(ymOf(g.target_date), false) : ""}`;
  } else {
    frac = target ? cur / target : 0;
    big = money(cur, { cents: false });
    line = `of ${money(target, { cents: false })} · ${Math.round(frac * 100)}%`;
  }
  const left = round2(planned - moved);
  return h("div", { class: "card" },
    h("div", { class: "row between" },
      h("div", { class: "row" }, h("span", { class: "emoji", style: "font-size:24px" }, g.emoji), h("div", { class: "bold", style: "font-size:17px" }, g.name)),
      h("button", { class: "btn small", onclick: () => openGoal(g) }, "Update")),
    h("div", { class: "row", style: "align-items:baseline;gap:8px;margin:8px 0 6px" },
      h("div", { class: "num", style: "font-size:30px;font-weight:800;letter-spacing:-0.02em" }, big),
      h("div", { class: "small muted" }, line)),
    bar(frac, g.kind === "debt" ? "" : "blue"),
    env && (planned > 0 || moved > 0) ? h("div", { class: "row between", style: "margin-top:10px" },
      h("div", { class: "small" }, h("b", {}, monthOnly(ym)), left > 0.004 ? `: ${money(left)} to move${moved > 0 ? ` (${money(moved)} moved)` : ""}` : `: ${money(moved)} moved ✓`),
      left > 0.004 ? h("button", { class: "btn small primary", onclick: async () => {
        const t = await api.addTx({ household_id: S.hh, envelope_id: env.id, amount: left, occurred_on: todayISO(), note: "Moved" });
        toast(`${env.name} marked moved`, async () => { await api.deleteTx(t.id); reload(); });
        S.keepScroll = true;
        await reload();
      } }, "Moved") : null) : null,
    proj ? h("div", { class: "small muted", style: "margin-top:8px" }, proj) : null,
    g.note ? h("div", { class: "tiny muted", style: "margin-top:6px" }, g.note) : null);
}

/* ---------- Plan ---------- */
function viewPlan() {
  const ym = S.planMonth;
  const out = [header(`Plan ${monthOnly(ym)}`, monthName(ym), { right: monthSwitcher(() => S.planMonth, setPlanMonth) })];
  const main = h("main", {});
  out.push(main);
  if (!hasPlan(ym)) {
    const prev = [...S.months.keys()].filter((k) => k < ym).sort().pop() || [...S.months.keys()].sort().pop();
    main.append(h("div", { class: "card empty" }, h("div", { class: "big" }, "🗓️"), h("h2", {}, `${monthOnly(ym)} isn't planned yet`),
      h("p", { class: "muted" }, "Start from the last plan, then change only what's different this month."),
      h("button", { class: "btn primary block", onclick: async () => { await startMonth(ym, prev); await setPlanMonth(ym); } }, prev ? `Start from ${monthOnly(prev)}'s plan` : "Start with the default amounts")));
    return out;
  }
  const m = S.months.get(ym);
  const t = planTotals(ym, S.planAlloc);
  main.append(h("div", { class: "card" },
    h("div", { class: "hero" },
      h("div", { class: "label" }, t.left >= 0 ? "Left to assign" : "Planned more than income"),
      h("div", { class: "value num " + (t.left > 0.004 ? "good" : t.left < -0.004 ? "bad" : "") }, money(Math.abs(t.left)))),
    h("div", { class: "row between small muted" }, h("span", {}, `Income ${money(t.income)}`), h("span", {}, `Planned ${money(t.planned)}`)),
    t.left > 0.004 && houseEnv() ? h("button", { class: "btn primary block", style: "margin-top:12px", onclick: async () => {
      const e = houseEnv();
      const v = round2((S.planAlloc.get(e.id) || 0) + t.left);
      await api.setAlloc(S.hh, ym, e.id, v);
      S.planAlloc.set(e.id, v);
      if (ym === S.month) S.alloc.set(e.id, v);
      toast(`${money(t.left)} added to the house fund`);
      S.keepScroll = true;
      render();
    } }, `Put ${money(t.left)} toward the house fund`) : null,
    t.left <= 0.004 && t.left >= -0.004 ? h("p", { class: "small muted", style: "text-align:center;margin:8px 0 0" }, "Every dollar has a job ✓") : null));

  // income
  const income = [...(m.income || [])];
  const saveIncome = async (list) => { await api.upsertMonth({ household_id: S.hh, month: ym, income: list }); reloadSoon(); };
  main.append(h("div", { class: "section-title" }, "Money coming in", h("button", { class: "link tiny", onclick: () => saveIncome([...income, { name: "Other income", amount: 0 }]) }, "+ Add")));
  main.append(h("div", { class: "list" }, income.map((line, i) => h("div", { class: "item" },
    h("div", { class: "grow" },
      h("input", { class: "text", style: "border:0;padding:0;font-weight:700;font-size:16px;background:transparent", value: line.name, "aria-label": "Income name",
        onchange: (ev) => { const l = income.map((x) => ({ ...x })); l[i].name = ev.target.value; saveIncome(l); } }),
      line.note ? h("div", { class: "meta" }, line.note) : null),
    h("input", { class: "plan-in num", inputmode: "decimal", value: fmtIn(line.amount), "aria-label": `${line.name} amount`,
      onchange: (ev) => { const v = parseMoney(ev.target.value); if (v == null) return; const l = income.map((x) => ({ ...x })); l[i].amount = v; saveIncome(l); } }),
    h("button", { class: "icon-btn", "aria-label": "Remove", style: "width:30px", onclick: () => saveIncome(income.filter((_, j) => j !== i)) }, "✕")))));

  const allocRow = (e) => h("div", { class: "item" },
    h("span", { class: "emoji", style: "font-size:20px" }, e.emoji),
    h("div", { class: "grow" }, h("div", { class: "bold", style: "font-size:15px" }, e.name),
      e.kind === "bill" ? h("div", { class: "meta" }, [e.due_day ? `due on the ${ordinal(e.due_day)}` : "any time", dueMonthsText(e)].filter(Boolean).join(" · ")) :
      e.kind === "goal" ? h("div", { class: "meta" }, goalLine(e)) : null),
    h("input", { class: "plan-in num", inputmode: "decimal", value: fmtIn(S.planAlloc.get(e.id)), "aria-label": `${e.name} amount`,
      onchange: async (ev) => {
        const v = parseMoney(ev.target.value);
        if (v == null) { ev.target.value = fmtIn(S.planAlloc.get(e.id)); return; }
        S.planAlloc.set(e.id, v);
        await api.setAlloc(S.hh, ym, e.id, v);
        if (ym === S.month) S.alloc.set(e.id, v);
        S.keepScroll = true;
        scheduleRender();
      } }));
  const tithe = bills().find((e) => /tith/i.test(e.name));
  const pay = (m.income || []).filter((x) => !/rent/i.test(x.name || "")).reduce((n, x) => n + Number(x.amount || 0), 0);
  const titheShould = round2(pay * 0.1 + 215);
  const titheHint = tithe && pay > 0 && Math.abs((S.planAlloc.get(tithe.id) || 0) - titheShould) > 0.5
    ? h("button", { class: "banner", style: "margin:8px 0", onclick: async () => {
        await api.setAlloc(S.hh, ym, tithe.id, titheShould);
        S.planAlloc.set(tithe.id, titheShould);
        if (ym === S.month) S.alloc.set(tithe.id, titheShould);
        toast(`Tithing set to ${money(titheShould)}`);
        S.keepScroll = true; render();
      } }, h("span", { class: "big" }, "🙏"), h("div", { class: "grow small" }, h("b", {}, `Tithing: 10% of ${money(pay)} pay + $215 is ${money(titheShould)}. `), `It's set to ${money(S.planAlloc.get(tithe.id) || 0)}. Tap to update.`))
    : null;
  if (titheHint) main.append(titheHint);
  const sectionTotal = (list) => money(list.reduce((n, e) => n + (S.planAlloc.get(e.id) || 0), 0));
  for (const [label, list] of [["Bills", bills()], ["Everyday", bySection("Everyday")], ["Fun & personal", bySection("Fun & personal")], ["Goals", goalEnvs()]]) {
    if (!list.length) continue;
    main.append(h("div", { class: "section-title" }, label, h("span", { class: "tiny num" }, sectionTotal(list))), h("div", { class: "list" }, list.map(allocRow)));
  }
  main.append(h("button", { class: "btn block", style: "margin-top:16px", onclick: () => go("envelopes") }, "Add, rename or remove envelopes"));
  main.append(h("button", { class: "btn block", style: "margin-top:10px", onclick: () => go("goals") }, "Update goal balances"));
  return out;
}
const houseEnv = () => goalEnvs().find((e) => S.goals.find((g) => g.id === e.goal_id && g.kind === "save")) || goalEnvs()[0];
function goalLine(e) {
  const g = S.goals.find((x) => x.id === e.goal_id);
  if (!g) return "";
  const cur = goalCurrent(g);
  return g.kind === "debt" ? `${g.name}: ${money(cur, { cents: false })} left` : `${g.name}: ${money(cur, { cents: false })} of ${money(g.target_value, { cents: false })}`;
}
const fmtIn = (v) => { const n = Number(v || 0); return n % 1 ? n.toFixed(2) : String(n); };
const ordinal = (n) => n + (n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th");

/* ---------- Edit envelopes ---------- */
function viewEditEnvelopes() {
  const out = [header("Envelopes", "Add, rename or remove", { back: true })];
  const main = h("main", {});
  out.push(main);
  main.append(h("button", { class: "btn primary block", style: "margin:8px 0", onclick: () => openEnvelopeEditor(null) }, "+ New envelope"));
  for (const sec of ["Everyday", "Fun & personal", "Bills"]) {
    const list = S.envelopes.filter((e) => e.section === sec && !e.archived && e.kind !== "goal");
    if (!list.length) continue;
    main.append(h("div", { class: "section-title" }, sec), h("div", { class: "list" }, list.map((e) =>
      h("button", { class: "item", onclick: () => openEnvelopeEditor(e) }, h("span", { class: "emoji", style: "font-size:20px" }, e.emoji),
        h("div", { class: "grow" }, h("div", { class: "bold" }, e.name), h("div", { class: "meta" }, [`Usual amount ${money(e.default_amount)}`, e.due_day ? "due " + ordinal(e.due_day) : "", dueMonthsText(e)].filter(Boolean).join(" · "))),
        h("span", { class: "muted" }, "›")))));
  }
  const archived = S.envelopes.filter((e) => e.archived);
  if (archived.length) {
    main.append(h("div", { class: "section-title" }, "Removed"), h("div", { class: "list" }, archived.map((e) =>
      h("div", { class: "item" }, h("span", {}, e.emoji), h("div", { class: "grow muted" }, e.name),
        h("button", { class: "btn small", onclick: async () => { await api.updateEnvelope(e.id, { archived: false }); reload(); } }, "Bring back")))));
  }
  return out;
}

/* ---------- Weekly check-in ---------- */
function viewCheckin() {
  const out = [header("Weekly check-in", "About 15 minutes, together", { back: true })];
  const main = h("main", {});
  out.push(main);
  const today = todayISO();
  const ws = weekStartISO();
  const doneThisWeek = S.checkins.find((c) => c.week_start === ws);
  const ticks = ls.get("ticks-" + ws, {});
  const tick = (k) => { ticks[k] = !ticks[k]; ls.set("ticks-" + ws, ticks); S.keepScroll = true; render(); };
  const step = (k, n, title, body) => h("div", { class: "step" + (ticks[k] ? " done" : "") },
    h("button", { class: "n", style: "border:0", "aria-label": `Mark step ${n} done`, onclick: () => tick(k) }, ticks[k] ? "✓" : n),
    h("div", { class: "grow" }, h("div", { class: "bold" }, title), body));

  const watch = [...bySection("Everyday"), ...bySection("Fun & personal")].map((e) => [e, envNumbers(e)]).filter(([, n]) => n.status !== "ok");
  const week = bills().map((e) => [e, billInfo(e)]).filter(([, b]) => b.due && b.state !== "paid" && b.due <= addDaysISO(today, 7));
  const rems = S.reminders.filter((r) => !r.done_at && r.due_on <= addDaysISO(today, 7));
  if (streak()) main.append(h("div", { class: "banner green" }, h("span", { class: "big" }, "🔥"), h("div", {}, h("b", {}, `${streak()}-week streak.`), " Keep it going.")));
  main.append(h("div", { class: "card steps" },
    step("env", 1, "How are the envelopes?", watch.length
      ? h("div", { class: "small" }, watch.map(([e, n]) => h("div", {}, `${e.emoji} ${e.name}: `, h("b", { style: `color:var(--${n.status === "over" ? "red" : "amber"})` }, n.status === "over" ? `${money(-n.left)} over` : `${money(n.left)} left, ahead of pace`))))
      : h("div", { class: "small muted" }, "Everything is on pace. Nice.")),
    step("missed", 2, "Anything we forgot to log?", h("div", { class: "small muted" }, "Open the bank and credit card apps and look at this week's purchases. Add anything missing — no blame, this is the step that catches it.",
      h("div", { class: "row", style: "gap:18px" }, h("button", { class: "link", onclick: () => go("activity") }, "See all activity"), h("button", { class: "link", onclick: () => openAdd() }, "+ Log something")))),
    step("bills", 3, "Bills in the next 7 days", (week.length || rems.length)
      ? h("div", { class: "small" }, week.map(([e, b]) => h("div", {}, `${e.emoji} ${e.name} ${money(b.left)} · `, b.state === "late" ? h("b", { style: "color:var(--red)" }, "late") : niceDate(b.due))), rems.map((r) => h("div", {}, `📌 ${r.title} · ${niceDate(r.due_on)}`)))
      : h("div", { class: "small muted" }, "Nothing due.")),
    step("move", 4, "Move money if something's short", h("div", { class: "small muted" }, "Tap an envelope, then Move money. Take it from one that has room — no guilt, plans bend.")),
    step("win", 5, "One win this week", h("textarea", { class: "text", id: "wins", rows: 2, placeholder: "We cooked at home 4 nights…", value: doneThisWeek?.wins || ls.get("wins-" + ws, "") ,
      oninput: (ev) => ls.set("wins-" + ws, ev.target.value) })),
  ));
  main.append(doneThisWeek
    ? h("div", { class: "banner green" }, h("span", { class: "big" }, "✅"), h("div", {}, `Done for the week of ${niceDate(ws, false)}.`))
    : h("button", { class: "btn primary block", onclick: async () => {
        await api.saveCheckin({ household_id: S.hh, week_start: ws, wins: ($("#wins")?.value || "").trim() || null, done_by: S.uid });
        toast("Check-in done 🎉");
        reload();
      } }, "We're done for this week ✓"));
  const past = S.checkins.filter((c) => c.wins).slice(0, 6);
  if (past.length) main.append(h("div", { class: "section-title" }, "Recent wins"), h("div", { class: "list" }, past.map((c) =>
    h("div", { class: "item" }, h("div", { class: "grow" }, h("div", {}, c.wins), h("div", { class: "meta" }, `Week of ${niceDate(c.week_start, false)}`))))));
  return out;
}

/* ---------- Settings ---------- */
function viewSettings() {
  const out = [header("Settings", null, { back: true })];
  const main = h("main", {});
  out.push(main);
  const me = S.members.find((m) => m.user_id === S.uid);
  const p = S.prefs || {};
  const savePref = async (patch) => { S.prefs = { ...p, ...patch, user_id: S.uid, household_id: S.hh }; await api.savePrefs(S.prefs); toast("Saved"); S.keepScroll = true; render(); };

  main.append(h("div", { class: "section-title" }, "You"), h("div", { class: "card" },
    h("label", { class: "field" }, h("span", {}, "Your name"),
      h("input", { class: "text", value: me?.display_name || "", onchange: async (ev) => { await api.updateMember(S.hh, S.uid, { display_name: ev.target.value.trim() || "Me" }); reload(); } }))));

  main.append(h("div", { class: "section-title" }, "Household"), h("div", { class: "card" },
    h("div", { class: "small muted" }, "Household code"),
    h("div", { class: "row between" }, h("div", { class: "num", style: "font-size:26px;font-weight:800;letter-spacing:0.12em" }, S.household?.join_code || ""),
      h("button", { class: "btn small", onclick: async () => { try { await navigator.clipboard.writeText(S.household.join_code); toast("Copied"); } catch { toast(S.household.join_code); } } }, "Copy")),
    h("p", { class: "small muted" }, "To join: open the app link on the phone, add it to the Home Screen, open it from the icon, create an account, then enter this code."),
    h("div", { class: "small" }, "Members: ", S.members.map((m) => m.display_name).join(", "))));

  // notifications
  const supported = "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
  const perm = supported ? Notification.permission : "unsupported";
  const notifCard = h("div", { class: "card" });
  if (!isStandalone() && isIOS()) {
    notifCard.append(h("p", { class: "small" }, "Reminders work once the app is on your Home Screen. In Safari tap ··· → Share → Add to Home Screen, then open it from the icon."));
  } else if (!supported) {
    notifCard.append(h("p", { class: "small muted" }, "This browser can't show reminders. On iPhone, open the app from its Home Screen icon."));
  } else if (perm === "denied") {
    notifCard.append(h("p", { class: "small" }, "Notifications are blocked. Turn them on in iPhone Settings → Notifications → Envelopes."));
  } else {
    notifCard.append(h("div", { class: "row between" },
      h("div", {}, h("div", { class: "bold" }, perm === "granted" ? "Reminders are on" : "Reminders are off"), h("div", { class: "small muted" }, "Also sets the number on the app icon.")),
      perm === "granted" ? h("button", { class: "btn small", onclick: enablePush }, "Send a test") : h("button", { class: "btn small primary", onclick: enablePush }, "Turn on")));
  }
  const timeSel = (val, onchange, allowOff) => h("select", { class: "text", style: "width:auto;padding:8px 10px;font-size:15px", onchange },
    allowOff ? h("option", { value: "", selected: !val }, "Off") : null,
    ...Array.from({ length: 34 }, (_, i) => { const mins = 6 * 60 + i * 30; const v = `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`; const d = new Date(2000, 0, 1, Math.floor(mins / 60), mins % 60); return h("option", { value: v, selected: v === val }, d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })); }));
  const prefRow = (title, sub, control) => h("div", { class: "row between", style: "padding:10px 0;border-top:1px solid var(--line)" },
    h("div", { class: "grow" }, h("div", { class: "bold", style: "font-size:15px" }, title), sub ? h("div", { class: "small muted" }, sub) : null), control);
  const toggle = (checked, onchange) => h("label", { class: "toggle" }, h("input", { type: "checkbox", checked, onchange }), h("i", {}));
  notifCard.append(
    prefRow("Evening nudge", "Only if you haven't logged anything that day", timeSel(p.daily_time, (ev) => savePref({ daily_time: ev.target.value || null }), true)),
    prefRow("Bills due", "The day before and the day of", h("div", { class: "row" }, p.bill_alerts !== false ? timeSel(p.bill_time || "09:00", (ev) => savePref({ bill_time: ev.target.value })) : null, toggle(p.bill_alerts !== false, (ev) => savePref({ bill_alerts: ev.target.checked })))),
    prefRow("Weekly check-in", null, h("div", { class: "row" },
      h("select", { class: "text", style: "width:auto;padding:8px 10px;font-size:15px", onchange: (ev) => savePref({ checkin_dow: ev.target.value === "" ? null : Number(ev.target.value) }) },
        h("option", { value: "", selected: p.checkin_dow == null }, "Off"),
        ...["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, i) => h("option", { value: String(i), selected: p.checkin_dow === i }, d))),
      p.checkin_dow != null ? timeSel(p.checkin_time || "19:00", (ev) => savePref({ checkin_time: ev.target.value })) : null)),
    prefRow("Plan next month", "On the 25th and 28th if it isn't planned", toggle(p.plan_reminders !== false, (ev) => savePref({ plan_reminders: ev.target.checked }))),
  );
  main.append(h("div", { class: "section-title" }, "Reminders"), notifCard);

  main.append(h("div", { class: "section-title" }, "More"), h("div", { class: "list" },
    h("button", { class: "item", onclick: () => go("checkin") }, h("span", {}, "☕"), h("div", { class: "grow" }, "Weekly check-in"), h("span", { class: "muted" }, "›")),
    h("button", { class: "item", onclick: () => go("envelopes") }, h("span", {}, "✉️"), h("div", { class: "grow" }, "Edit envelopes"), h("span", { class: "muted" }, "›")),
    h("button", { class: "item", onclick: () => go("activity") }, h("span", {}, "🧾"), h("div", { class: "grow" }, "All activity"), h("span", { class: "muted" }, "›")),
    h("button", { class: "item", onclick: exportBackup }, h("span", {}, "💾"), h("div", { class: "grow" }, h("div", {}, "Export a backup"), h("div", { class: "small muted" }, "A spreadsheet file with every entry and every month's plan. Save one each month.")), h("span", { class: "muted" }, "›")),
    h("button", { class: "item", onclick: async () => { await api.signOut(); location.reload(); } }, h("span", {}, "🚪"), h("div", { class: "grow" }, "Sign out"))));
  return out;
}

/* ---------- Auth ---------- */
function viewAuth() {
  let mode = ls.get("authMode", "signin");
  const wrap = h("div", { class: "auth" });
  const draw = () => {
    const err = h("div", { class: "err" });
    const name = h("input", { class: "text", autocomplete: "given-name" });
    const email = h("input", { class: "text", type: "email", autocomplete: "email", inputmode: "email" });
    const pw = h("input", { class: "text", type: "password", autocomplete: mode === "create" ? "new-password" : "current-password" });
    const submit = h("button", { class: "btn primary block", style: "margin-top:14px" }, mode === "create" ? "Create account" : "Sign in");
    submit.onclick = async () => {
      err.textContent = "";
      submit.disabled = true;
      try {
        if (mode === "create") {
          if (pw.value.length < 8) throw new Error("Use at least 8 characters for the password.");
          ls.set("pendingName", name.value.trim());
          await api.signUp(email.value.trim(), pw.value, name.value.trim());
        } else {
          await api.signIn(email.value.trim(), pw.value);
        }
      } catch (e) {
        err.textContent = e.message || String(e);
        submit.disabled = false;
      }
    };
    wrap.replaceChildren(
      h("div", { class: "logo" }, "✉️"),
      h("h1", {}, "Envelopes"),
      h("p", {}, "Our family budget: what's left in each envelope, bills by date, and our goals."),
      h("div", { class: "seg" },
        h("button", { class: mode === "create" ? "on" : "", onclick: () => { mode = "create"; ls.set("authMode", mode); draw(); } }, "Create account"),
        h("button", { class: mode === "signin" ? "on" : "", onclick: () => { mode = "signin"; ls.set("authMode", mode); draw(); } }, "Sign in")),
      mode === "create" ? h("label", { class: "field" }, h("span", {}, "Your first name"), name) : null,
      h("label", { class: "field" }, h("span", {}, "Email"), email),
      h("label", { class: "field" }, h("span", {}, "Password"), pw),
      err, submit,
      mode === "signin" ? h("button", { class: "link", style: "margin-top:12px", onclick: async () => {
        err.textContent = "";
        if (!email.value.trim()) { err.textContent = "Type your email above first."; return; }
        try { await api.sendReset(email.value.trim()); err.style.color = "var(--green)"; err.textContent = "Check your email for a reset link. Open it, set a new password, then come back here and sign in."; }
        catch (e) { err.textContent = e.message || String(e); }
      } }, "Forgot password?") : null,
      isIOS() && !isStandalone() ? h("p", { class: "small", style: "margin-top:18px" }, "Tip: add this to your Home Screen first (··· → Share → Add to Home Screen) and sign in from the icon. The Home Screen app keeps its own sign-in.") : null,
    );
  };
  draw();
  return wrap;
}
function viewNewPassword() {
  const err = h("div", { class: "err" });
  const pw = h("input", { class: "text", type: "password", autocomplete: "new-password" });
  const btn = h("button", { class: "btn primary block", style: "margin-top:14px" }, "Save new password");
  const wrap = h("div", { class: "auth" }, h("div", { class: "logo" }, "🔑"), h("h1", {}, "New password"),
    h("p", {}, "Choose a new password for Envelopes."),
    h("label", { class: "field" }, h("span", {}, "New password"), pw), err, btn);
  btn.onclick = async () => {
    err.textContent = "";
    if (pw.value.length < 8) { err.textContent = "Use at least 8 characters."; return; }
    btn.disabled = true;
    try {
      await api.setPassword(pw.value);
      wrap.replaceChildren(h("div", { class: "logo" }, "✅"), h("h1", {}, "Password changed"),
        h("p", {}, "Now open Envelopes from your Home Screen and sign in with the new password."),
        h("button", { class: "btn block", onclick: () => { S.recovery = false; render(); } }, "Continue here"));
    } catch (e) { err.textContent = e.message || String(e); btn.disabled = false; }
  };
  return wrap;
}
function viewJoin() {
  const err = h("div", { class: "err" });
  const code = h("input", { class: "text", autocapitalize: "characters", autocomplete: "off", style: "letter-spacing:0.12em;font-weight:800;text-transform:uppercase" });
  const name = h("input", { class: "text", value: ls.get("pendingName", "") || S.session?.user?.user_metadata?.name || "" });
  const btn = h("button", { class: "btn primary block", style: "margin-top:14px" }, "Join");
  btn.onclick = async () => {
    err.textContent = "";
    btn.disabled = true;
    try {
      S.hh = await api.join(code.value.trim(), name.value.trim());
      await startSession();
    } catch (e) {
      err.textContent = e.message || String(e);
      btn.disabled = false;
    }
  };
  return h("div", { class: "auth" },
    h("div", { class: "logo" }, "🏡"), h("h1", {}, "Join your household"),
    h("p", {}, "Enter the 8-letter household code. It's in Settings on the other phone."),
    h("label", { class: "field" }, h("span", {}, "Household code"), code),
    h("label", { class: "field" }, h("span", {}, "Your first name"), name),
    err, btn,
    h("button", { class: "link", style: "margin-top:16px", onclick: async () => { await api.signOut(); location.reload(); } }, "Use a different account"));
}

/* ---------------- sheets ---------------- */
function openSheet(build) {
  closeSheet();
  S.sheetOpen = true;
  const scrim = h("div", { class: "scrim", onclick: closeSheet });
  const sheet = h("div", { class: "sheet", role: "dialog", "aria-modal": "true" },
    h("div", { class: "grab" }),
    h("button", { class: "sheet-x", "aria-label": "Close", onclick: closeSheet }, "✕"));
  const after = build(sheet);
  document.body.append(scrim, sheet);
  enableSwipeDown(sheet);
  if (typeof after === "function") after();
  return sheet;
}
// Pull the sheet down to close it (only when it's scrolled to the top, so normal scrolling still works).
function enableSwipeDown(sheet) {
  let startY = null, dy = 0, dragging = false;
  sheet.addEventListener("touchstart", (ev) => {
    if (sheet.scrollTop > 0 || ev.target.closest("input, textarea, select")) { startY = null; return; }
    startY = ev.touches[0].clientY; dy = 0; dragging = false;
  }, { passive: true });
  sheet.addEventListener("touchmove", (ev) => {
    if (startY == null) return;
    dy = ev.touches[0].clientY - startY;
    if (dy > 8 && sheet.scrollTop <= 0) {
      dragging = true;
      ev.preventDefault();
      sheet.style.transition = "none";
      sheet.style.transform = `translateY(${dy}px)`;
    }
  }, { passive: false });
  sheet.addEventListener("touchend", () => {
    if (!dragging) { startY = null; return; }
    sheet.style.transition = "transform 0.18s ease";
    if (dy > 90) { sheet.style.transform = "translateY(100%)"; setTimeout(closeSheet, 160); }
    else sheet.style.transform = "";
    startY = null; dragging = false;
  });
}
function closeSheet() {
  document.querySelectorAll(".scrim, .sheet").forEach((n) => n.remove());
  if (S.sheetOpen) { S.sheetOpen = false; if (renderPending) { renderPending = false; scheduleRender(); } }
}

function recentEnvelopeIds() {
  const counts = new Map();
  for (const t of S.txs) if (t.created_by === S.uid) counts.set(t.envelope_id, (counts.get(t.envelope_id) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id).filter((id) => S.envById.get(id) && !S.envById.get(id).archived && S.envById.get(id).kind === "spend").slice(0, 4);
}

function openAdd(presetEnv = null) {
  const today = todayISO();
  if (!hasPlan(ymOf(today))) {
    toast(`Start ${monthOnly(ymOf(today))} first (on the Envelopes screen).`);
    go("");
    return;
  }
  if (S.month !== ymOf(today)) { S.month = ymOf(today); loadMonth().then(render); }
  let envId = presetEnv;
  let showMore = false;
  let date = today;
  let refund = false;
  openSheet((sheet) => {
    const amount = h("input", { inputmode: "decimal", placeholder: "0", "aria-label": "Amount", enterkeyhint: "done" });
    const note = h("input", { class: "text", placeholder: "Where / what (optional)", enterkeyhint: "done" });
    const chipsBox = h("div", {});
    const dateBox = h("div", { class: "seg", style: "margin-top:6px" });
    const err = h("div", { class: "err" });
    const save = h("button", { class: "btn primary block", style: "font-size:18px;padding:16px" }, "Save");
    const preview = h("div", { class: "small muted", style: "text-align:center;min-height:18px" });

    const updatePreview = () => {
      const v = parseMoney(amount.value);
      const e = envId && S.envById.get(envId);
      if (!e || v == null) { preview.textContent = ""; return; }
      const n = e.kind === "save" ? envNumbers(e).balance : e.kind === "bill" ? billInfo(e).left : envNumbers(e).left;
      const after = n - (refund ? -v : v);
      preview.textContent = `${e.name} will have ${money(after)} ${e.kind === "bill" ? "left to pay" : "left"}`;
      preview.style.color = after < 0 ? "var(--red)" : "";
    };
    const drawChips = () => {
      const recent = recentEnvelopeIds();
      const chip = (e) => {
        const n = e.kind === "bill" ? billInfo(e).left : envNumbers(e).left;
        return h("button", { class: "chip" + (envId === e.id ? " on" : ""), onclick: () => { envId = e.id; drawChips(); updatePreview(); } },
          e.emoji, " ", e.name, h("span", { class: "tiny" }, money(n, { cents: false })));
      };
      const block = (title, list) => list.length ? [h("div", { class: "section-title", style: "margin-top:14px" }, title), h("div", { class: "chips" }, list.map(chip))] : null;
      chipsBox.replaceChildren(
        ...(block("Recent", recent.map((id) => S.envById.get(id))) || []),
        ...(block("Everyday", bySection("Everyday").filter((e) => !recent.includes(e.id))) || []),
        ...(block("Fun & personal", bySection("Fun & personal").filter((e) => !recent.includes(e.id))) || []),
        ...(showMore || (envId && S.envById.get(envId)?.kind === "bill" && !recent.includes(envId))
          ? (block("Bills", bills().filter((e) => !recent.includes(e.id) && billInfo(e).planned > 0 && (billInfo(e).state !== "paid" || e.id === envId))) || [])
          : [h("button", { class: "link", style: "margin-top:8px", onclick: () => { showMore = true; drawChips(); } }, "Paying a bill? Show bills ▾")]),
      );
    };
    const drawDate = () => {
      const opt = (label, val) => h("button", { class: date === val ? "on" : "", onclick: () => { date = val; drawDate(); } }, label);
      const picker = h("input", { type: "date", value: date, max: today, style: "position:absolute;opacity:0;inset:0", onchange: (ev) => { if (ev.target.value) { date = ev.target.value; drawDate(); } } });
      dateBox.replaceChildren(opt("Today", today), opt("Yesterday", addDaysISO(today, -1)),
        h("button", { class: ![today, addDaysISO(today, -1)].includes(date) ? "on" : "", style: "position:relative" }, ![today, addDaysISO(today, -1)].includes(date) ? niceDate(date, false) : "Other day", picker));
    };
    const refundBox = h("label", { class: "row", style: "margin-top:12px;gap:10px" },
      h("span", { class: "toggle" }, h("input", { type: "checkbox", onchange: (ev) => { refund = ev.target.checked; updatePreview(); } }), h("i", {})),
      h("span", { class: "small" }, "It's a refund (money back)"));

    amount.addEventListener("input", updatePreview);
    save.onclick = async () => {
      err.textContent = "";
      const v = parseMoney(amount.value);
      if (v == null || v === 0) { err.textContent = "Enter an amount."; amount.focus(); return; }
      if (!envId) { err.textContent = "Pick an envelope."; return; }
      if (ymOf(date) !== ymOf(today) && !hasPlan(ymOf(date))) { err.textContent = `${monthOnly(ymOf(date))} has no plan, so pick a date this month.`; return; }
      save.disabled = true;
      try {
        const e = S.envById.get(envId);
        const t = await api.addTx({ household_id: S.hh, envelope_id: envId, amount: refund ? -Math.abs(v) : Math.abs(v), occurred_on: date, note: note.value.trim() || null });
        closeSheet();
        await reload();
        const n = e.kind === "save" ? envNumbers(e).balance : e.kind === "bill" ? billInfo(e).left : envNumbers(e).left;
        toast(`${money(v)} · ${e.name} — ${money(n)} left`, async () => { await api.deleteTx(t.id); reload(); });
      } catch (ex) {
        err.textContent = ex.message || String(ex);
        save.disabled = false;
      }
    };
    drawChips();
    drawDate();
    sheet.append(
      h("div", { class: "money-in" }, "$", amount),
      preview,
      chipsBox,
      h("div", { class: "section-title", style: "margin-top:16px" }, "Details (optional)"),
      note,
      dateBox, refundBox,
      h("div", { class: "sheet-foot" }, err, save));
    // focus right after the sheet is on screen, still inside the tap, so iOS shows the number pad
    return () => amount.focus();
  });
}

function openEditTx(t) {
  openSheet((sheet) => {
    const amount = h("input", { class: "text num", inputmode: "decimal", value: String(Math.abs(t.amount)) });
    const note = h("input", { class: "text", value: t.note || "" });
    const date = h("input", { class: "text", type: "date", value: t.occurred_on });
    const env = h("select", { class: "text" }, active().map((e) => h("option", { value: e.id, selected: e.id === t.envelope_id }, `${e.emoji} ${e.name}`)));
    const refund = Number(t.amount) < 0;
    sheet.append(h("h2", {}, "Edit"),
      h("label", { class: "field" }, h("span", {}, refund ? "Refund amount" : "Amount"), amount),
      h("label", { class: "field" }, h("span", {}, "Note"), note),
      h("label", { class: "field" }, h("span", {}, "Date"), date),
      h("label", { class: "field" }, h("span", {}, "Envelope"), env),
      h("div", { class: "row", style: "gap:10px;margin-top:10px" },
        h("button", { class: "btn danger grow", onclick: async () => { await api.deleteTx(t.id); closeSheet(); toast("Deleted"); reload(); } }, "Delete"),
        h("button", { class: "btn primary grow", onclick: async () => {
          const v = parseMoney(amount.value);
          if (v == null) return;
          await api.updateTx(t.id, { amount: refund ? -Math.abs(v) : Math.abs(v), note: note.value.trim() || null, occurred_on: date.value, envelope_id: env.value });
          closeSheet(); toast("Saved"); reload();
        } }, "Save")));
  });
}

function openMove(target) {
  openSheet((sheet) => {
    const amount = h("input", { class: "text num", inputmode: "decimal", placeholder: "0" });
    const from = h("select", { class: "text" }, h("option", { value: "" }, "Choose an envelope…"),
      active().filter((e) => e.id !== target.id && e.kind === "spend").map((e) => {
        const n = e.kind === "save" ? envNumbers(e).balance : envNumbers(e).left;
        return h("option", { value: e.id }, `${e.emoji} ${e.name} (${money(n, { cents: false })})`);
      }));
    const err = h("div", { class: "err" });
    sheet.append(h("h2", {}, `Move money into ${target.name}`),
      h("p", { class: "small muted" }, `Changes ${monthOnly(S.month)}'s plan: one envelope gets less, this one gets more.`),
      h("label", { class: "field" }, h("span", {}, "Amount"), amount),
      h("label", { class: "field" }, h("span", {}, "Take it from"), from),
      err,
      h("button", { class: "btn primary block", onclick: async () => {
        const v = parseMoney(amount.value);
        if (!v || v <= 0) { err.textContent = "Enter an amount."; return; }
        if (!from.value) { err.textContent = "Choose where it comes from."; return; }
        const a = S.alloc.get(from.value) || 0, b = S.alloc.get(target.id) || 0;
        await api.setAllocs([
          { household_id: S.hh, month: S.month, envelope_id: from.value, amount: round2(a - v) },
          { household_id: S.hh, month: S.month, envelope_id: target.id, amount: round2(b + v) },
        ]);
        closeSheet(); toast(`Moved ${money(v)}`); reload();
      } }, "Move"));
  });
}

function openAmount(e) {
  openSheet((sheet) => {
    const amount = h("input", { class: "text num", inputmode: "decimal", value: String(S.alloc.get(e.id) || 0) });
    const def = h("input", { class: "text num", inputmode: "decimal", value: String(e.default_amount || 0) });
    const note = h("textarea", { class: "text", rows: 3 }, e.note || "");
    sheet.append(h("h2", {}, `${e.emoji} ${e.name}`),
      h("label", { class: "field" }, h("span", {}, `${monthOnly(S.month)} amount`), amount),
      h("label", { class: "field" }, h("span", {}, "Usual amount for new months"), def),
      h("label", { class: "field" }, h("span", {}, "Note"), note),
      h("button", { class: "btn primary block", onclick: async () => {
        const v = parseMoney(amount.value), d = parseMoney(def.value);
        if (v != null && hasPlan(S.month)) await api.setAlloc(S.hh, S.month, e.id, v);
        await api.updateEnvelope(e.id, { default_amount: d ?? e.default_amount, note: note.value.trim() || null });
        closeSheet(); toast("Saved"); reload();
      } }, "Save"));
  });
}

function openGoal(g) {
  openSheet((sheet) => {
    const cur = h("input", { class: "text num", inputmode: "decimal", value: fmtIn(goalCurrent(g)) });
    sheet.append(h("h2", {}, `${g.emoji} ${g.name}`),
      h("label", { class: "field" }, h("span", {}, g.kind === "debt" ? "Balance left today" : g.kind === "number" ? "Today" : "In the account today"), cur),
      h("p", { class: "small muted" }, g.kind === "debt"
        ? "Check the loan site. Extra payments you mark as moved come off this automatically."
        : "Check the savings account. Transfers you mark as moved get added automatically."),
      h("button", { class: "btn primary block", onclick: async () => {
        const v = parseMoney(cur.value);
        if (v == null) return;
        await api.updateGoal(g.id, { current_value: v, baseline_at: new Date().toISOString() });
        closeSheet(); toast("Updated"); reload();
      } }, "Save"));
  });
}

function openReminder() {
  openSheet((sheet) => {
    const title = h("input", { class: "text", placeholder: "Car registration" });
    const date = h("input", { class: "text", type: "date", value: addDaysISO(todayISO(), 7) });
    const amount = h("input", { class: "text num", inputmode: "decimal", placeholder: "optional" });
    const note = h("input", { class: "text", placeholder: "optional" });
    sheet.append(h("h2", {}, "New reminder"),
      h("label", { class: "field" }, h("span", {}, "What"), title),
      h("label", { class: "field" }, h("span", {}, "When"), date),
      h("label", { class: "field" }, h("span", {}, "Amount"), amount),
      h("label", { class: "field" }, h("span", {}, "Note"), note),
      h("button", { class: "btn primary block", onclick: async () => {
        if (!title.value.trim() || !date.value) return;
        await api.addReminder({ household_id: S.hh, title: title.value.trim(), due_on: date.value, amount: parseMoney(amount.value), note: note.value.trim() || null });
        closeSheet(); toast("Added"); reload();
      } }, "Add reminder"));
  });
}

function openEnvelopeEditor(e) {
  const isNew = !e;
  e = e || { name: "", emoji: "✉️", kind: "spend", section: "Everyday", default_amount: 0, due_day: null, note: "" };
  openSheet((sheet) => {
    const name = h("input", { class: "text", value: e.name, placeholder: "e.g. Birthdays" });
    const emoji = h("input", { class: "text", value: e.emoji, style: "width:70px;text-align:center;font-size:22px" });
    const type = h("select", { class: "text" },
      [["Everyday|spend", "Everyday spending"], ["Fun & personal|spend", "Fun & personal"], ["Bills|bill", "Bill (fixed amount)"]]
        .map(([v, l]) => h("option", { value: v, selected: v === `${e.section}|${e.kind}` }, l)));
    const amount = h("input", { class: "text num", inputmode: "decimal", value: fmtIn(e.default_amount) });
    const due = h("input", { class: "text num", inputmode: "numeric", value: e.due_day ? String(e.due_day) : "", placeholder: "day of month (optional)" });
    const note = h("input", { class: "text", value: e.note || "" });
    const months = new Set(e.due_months || []);
    const monthBox = h("div", { class: "chips" });
    const drawMonths = () => monthBox.replaceChildren(MONTH_LETTERS.map((label, i) =>
      h("button", { class: "chip" + (months.has(i + 1) ? " on" : ""), style: "padding:6px 10px", onclick: () => { months.has(i + 1) ? months.delete(i + 1) : months.add(i + 1); drawMonths(); } }, label)));
    drawMonths();
    sheet.append(h("h2", {}, isNew ? "New envelope" : "Edit envelope"),
      h("div", { class: "row", style: "gap:10px" }, h("label", { class: "field" }, h("span", {}, "Icon"), emoji), h("label", { class: "field grow" }, h("span", {}, "Name"), name)),
      h("label", { class: "field" }, h("span", {}, "Type"), type),
      h("label", { class: "field" }, h("span", {}, "Usual monthly amount"), amount),
      h("label", { class: "field" }, h("span", {}, "Due day (bills)"), due),
      h("div", { class: "field" }, h("span", { class: "small muted bold" }, "Only in these months (bills like insurance). Leave empty for every month."), h("div", { style: "margin-top:6px" }, monthBox)),
      h("label", { class: "field" }, h("span", {}, "Note"), note),
      h("div", { class: "row", style: "gap:10px;margin-top:6px" },
        !isNew ? h("button", { class: "btn danger grow", onclick: async () => { await api.updateEnvelope(e.id, { archived: true }); closeSheet(); toast("Removed"); reload(); } }, "Remove") : null,
        h("button", { class: "btn primary grow", onclick: async () => {
          if (!name.value.trim()) return;
          const [section, kind] = type.value.split("|");
          const dd = parseInt(due.value, 10);
          const row = { name: name.value.trim(), emoji: emoji.value.trim() || "✉️", section, kind, default_amount: parseMoney(amount.value) ?? 0, due_day: dd >= 1 && dd <= 31 ? dd : null,
            due_months: kind === "bill" && months.size ? [...months].sort((a, b) => a - b) : null, note: note.value.trim() || null };
          if (isNew) {
            const maxSort = Math.max(0, ...S.envelopes.filter((x) => x.section === section).map((x) => x.sort));
            const created = await api.addEnvelope({ household_id: S.hh, sort: maxSort + 1, ...row });
            for (const ym of [ymOf(todayISO()), ymAdd(ymOf(todayISO()), 1)]) if (hasPlan(ym)) await api.setAlloc(S.hh, ym, created.id, row.due_months && !row.due_months.includes(Number(ym.slice(5))) ? 0 : row.default_amount);
          } else {
            await api.updateEnvelope(e.id, row);
          }
          closeSheet(); toast("Saved"); reload();
        } }, "Save")));
  });
}

/* ---------------- backup ---------------- */
function csv(rows) {
  const cell = (v) => { const t = v == null ? "" : String(v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
async function exportBackup() {
  toast("Preparing the backup…");
  const d = await api.everything(S.hh);
  const name = (id) => S.envById.get(id)?.name || "";
  const rows = [["Type", "Date or month", "Envelope", "Kind", "Amount", "Note", "Entered by"]];
  for (const t of d.transactions) rows.push(["Entry", t.occurred_on, name(t.envelope_id), S.envById.get(t.envelope_id)?.kind || "", Number(t.amount).toFixed(2), t.note || "", memberName(t.created_by) || "import"]);
  for (const a of d.allocations) rows.push(["Plan", a.month, name(a.envelope_id), S.envById.get(a.envelope_id)?.kind || "", Number(a.amount).toFixed(2), "", ""]);
  for (const [month, m] of [...S.months.entries()].sort()) for (const line of m.income || []) rows.push(["Income", month, line.name || "", "income", Number(line.amount || 0).toFixed(2), line.note || "", ""]);
  for (const g of S.goals) rows.push(["Goal", todayISO(), g.name, g.kind, goalCurrent(g).toFixed(2), `target ${g.target_value}`, ""]);
  const file = new File(["\ufeff" + csv(rows)], `envelopes-backup-${todayISO()}.csv`, { type: "text/csv" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: "Envelopes backup" }); toast("Backup ready"); return; }
    catch (e) { if (e && e.name === "AbortError") return; }
  }
  const url = URL.createObjectURL(file);
  const a = h("a", { href: url, download: file.name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast(`Saved ${file.name}`);
}

/* ---------------- toast ---------------- */
let toastTimer = null;
function toast(text, undo) {
  document.querySelectorAll(".toast").forEach((n) => n.remove());
  const t = h("div", { class: "toast", role: "status" }, h("div", { class: "grow" }, text),
    undo ? h("button", { onclick: async () => { t.remove(); await undo(); toast("Undone"); } }, "Undo") : null);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), undo ? 6000 : 2600);
}

/* ---------------- push notifications ---------------- */
async function enablePush() {
  try {
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      toast("Open the app from its Home Screen icon to turn on reminders.");
      return;
    }
    const perm = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    if (perm !== "granted") { toast("Reminders are off. You can allow them in iPhone Settings → Notifications."); render(); return; }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(await api.vapidKey()) });
    const j = sub.toJSON();
    await api.savePushSub({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, household_id: S.hh, user_id: S.uid });
    if (!S.prefs) { S.prefs = { user_id: S.uid, household_id: S.hh }; await api.savePrefs(S.prefs); }
    const res = await api.testPush();
    toast(res.error ? `Couldn't send a test: ${res.error}` : "Reminders are on. A test notification is on its way.");
    render();
  } catch (e) {
    toast("Couldn't turn on reminders: " + (e.message || e));
  }
}

/* ---------------- boot ---------------- */
async function startSession() {
  S.uid = S.session.user.id;
  if (!S.hh) {
    const m = await api.membership(S.uid);
    S.hh = m[0]?.household_id || null;
  }
  if (!S.hh) { render(); return; }
  S.loading = true;
  render();
  await reload();
  if (S.unsub) S.unsub();
  S.unsub = api.subscribe(S.hh, reloadSoon);
  if (route() === "add") { history.replaceState(null, "", "#/"); render(); openAdd(); }
}

window.addEventListener("hashchange", () => {
  if (route() === "add") { history.replaceState(null, "", "#/"); render(); openAdd(); return; }
  closeSheet();
  window.scrollTo(0, 0);
  render();
});
let bootMonth = ymOf(todayISO());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !S.hh) return;
  const nowYm = ymOf(todayISO());
  if (nowYm !== bootMonth) {           // a new month started while the app was open
    if (S.month === bootMonth) S.month = nowYm;
    if (S.planMonth === ymAdd(bootMonth, 1)) S.planMonth = ymAdd(nowYm, 1);
    bootMonth = nowYm;
  }
  reload();
});
window.addEventListener("unhandledrejection", (ev) => {
  ev.preventDefault();
  const msg = String(ev.reason?.message || ev.reason || "");
  toast(/fetch|network|load failed/i.test(msg) ? "That didn't save. Check your connection and try again." : "Something went wrong: " + msg.slice(0, 80));
});

(async function boot() {
  if ("serviceWorker" in navigator && !DEMO) navigator.serviceWorker.register("./sw.js").catch(() => {});
  S.session = await api.session();
  api.onAuth((s, event) => {
    const was = S.session?.user?.id;
    S.session = s;
    if (event === "PASSWORD_RECOVERY") S.recovery = true;
    // run outside the auth callback (calling Supabase inside it can stall)
    setTimeout(() => {
      if (s && s.user.id !== was) { S.hh = null; startSession(); }
      if (!s) { S.hh = null; render(); }
    }, 0);
  });
  if (S.session) await startSession();
  else render();
})();
