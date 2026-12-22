// Context-aware keyboard navigation. Arrows only act when the focused control does not need them
// (typing, number stepping, select, search-result lists keep their native behaviour).
const $ = id => document.getElementById(id);
const PAGES = [
  ["billing", "KeyB", "B", "billSearch"],
  ["medicines", "KeyM", "M", "medicineSearch"],
  ["sets", "KeyT", "T", "stSearch"],
  ["stock", "KeyS", "S", "stockSearch"],
  ["history", "KeyH", "H", "historySearch"],
  ["refund", "KeyR", "R", "refundReturnSearch"],
  ["settings", "KeyE", "E", null]
];
const FOCUSABLE = 'a[href],button,input,select,textarea,[tabindex],summary';
const TEXTY = new Set(["text", "search", "tel", "email", "url", "password", "date", "time", "datetime-local", "month", "week", ""]);

const visible = el => {
  if (!el || el.disabled || el.hidden || el.getAttribute("aria-hidden") === "true") return false;
  if (el.tabIndex < 0 && !el.matches("input,button,select,textarea,a")) return false;
  if (el.getAttribute("tabindex") === "-1") return false;
  if (el.type === "hidden") return false;
  if (!el.getClientRects().length) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== "hidden" && cs.display !== "none";
};
const appVisible = () => { const v = $("appView"); return !v || !v.classList.contains("hidden"); };
const MODAL_SEL = "#appModal,#statementModal,.medicine-editor-overlay";
const openModals = () => [...document.querySelectorAll(MODAL_SEL)]
  .filter(m => !m.classList.contains("hidden") && m.getClientRects().length)
  .map((m, i) => ({ m, z: Number(getComputedStyle(m).zIndex) || 0, i }))
  .sort((x, y) => x.z - y.z || x.i - y.i).map(x => x.m);
const modalRoot = () => { const l = openModals(); return l.length ? l[l.length - 1] : null; };   // only the top-most one
const activePage = () => document.querySelector(".page:not(.hidden)");
const sideNavs = () => {
  const order = PAGES.map(p => p[0]);
  return [...document.querySelectorAll(".nav[data-page]")].filter(b => b.getClientRects().length && getComputedStyle(b).visibility !== "hidden")
    .sort((a, b) => order.indexOf(a.dataset.page) - order.indexOf(b.dataset.page));
};
const scopeEls = root => [...root.querySelectorAll(FOCUSABLE)].filter(visible);
const isTextual = el => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXTY.has(el.type));
const isTyping = el => isTextual(el) || el?.isContentEditable;

function focusEl(el, select) {
  if (!el) return false;
  el.focus({ preventScroll: false });
  try { el.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch { /* ignore */ }
  if (select && el instanceof HTMLInputElement && (TEXTY.has(el.type) || el.type === "number")) { try { el.select(); } catch { /* ignore */ } }
  return document.activeElement === el;
}

// nearest visible control in a direction, by geometry
function spatial(from, dir, scope) {
  const r = from.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let best = null, bestScore = Infinity;
  for (const c of scopeEls(scope)) {
    if (c === from) continue;
    if ((from.contains(c) || c.contains(from)) && dir !== "Left" && dir !== "Right") continue;
    if (c.matches("#appModalClose,#statementClose,.app-modal-close")) continue;
    const b = c.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
    let main, cross, overlap;
    if (dir === "Down") { main = b.top - r.bottom + 1; if (y <= cy) continue; main = Math.max(0, main); cross = Math.abs(x - cx); overlap = Math.min(r.right, b.right) - Math.max(r.left, b.left) > 0; }
    else if (dir === "Up") { main = r.top - b.bottom + 1; if (y >= cy) continue; main = Math.max(0, main); cross = Math.abs(x - cx); overlap = Math.min(r.right, b.right) - Math.max(r.left, b.left) > 0; }
    else if (dir === "Right") { main = b.left - r.right + 1; if (x <= cx) continue; main = Math.max(0, main); cross = Math.abs(y - cy); overlap = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 0; }
    else { main = r.left - b.right + 1; if (x >= cx) continue; main = Math.max(0, main); cross = Math.abs(y - cy); overlap = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 0; }
    const score = main + cross * (overlap ? 0.5 : 3) + (overlap ? 0 : 200);
    if (score < bestScore) { bestScore = score; best = c; }
  }
  return best;
}


// true when the focused control needs this arrow for itself
function arrowIsNative(t, dir, shift) {
  const horiz = dir === "Left" || dir === "Right";
  if (t instanceof HTMLSelectElement) return !horiz;                 // Up/Down change the option
  if (t instanceof HTMLInputElement) {
    if (["radio", "range", "date", "time", "datetime-local", "month", "week", "color"].includes(t.type)) return true;
    if (t.type === "number") return shift && !horiz;                 // Shift+Up/Down steps the number
    if (TEXTY.has(t.type)) {
      if (!horiz) return false;                                      // Up/Down always move between fields
      const s = t.selectionStart, en = t.selectionEnd, len = t.value.length;
      if (s == null) return false;
      if (s !== en) return !(s === 0 && en === len);                  // part selected: arrows collapse it; fully selected: move on
      return dir === "Left" ? s > 0 : s < len;                         // only keep the arrow while the caret can still move
    }
    return false;
  }
  if (t instanceof HTMLTextAreaElement) {
    const s = t.selectionStart, en = t.selectionEnd, v = t.value;
    if (s !== en) return true;
    if (dir === "Left") return s > 0;
    if (dir === "Right") return s < v.length;
    if (dir === "Up") return v.lastIndexOf("\n", s - 1) >= 0 && s > 0 && v.slice(0, s).includes("\n");
    return v.indexOf("\n", s) >= 0;
  }
  return false;
}

function goPage(name, focusInitial = true) {
  const nav = document.querySelector('.nav[data-page="' + name + '"]');
  if (!nav) return;
  nav.click();
  if (!focusInitial) return;
  setTimeout(() => { const page = $(name + "Page"); focusFirst(page, PAGES.find(p => p[0] === name)?.[3]); }, 120);
}
function focusFirst(page, preferredId) {
  if (!page) return false;
  const pref = preferredId && $(preferredId);
  if (pref && visible(pref)) return focusEl(pref);
  const first = scopeEls(page).find(x => !x.closest(".hidden"));
  return focusEl(first);
}
function focusSidebar() {
  const navs = sideNavs();
  const act = navs.find(b => b.classList.contains("active")) || navs[0];
  return focusEl(act);
}

let modalAtKeyDown = false;
document.addEventListener("keydown", () => { modalAtKeyDown = !!modalRoot(); }, true);
document.addEventListener("keydown", e => {
  if (!appVisible()) return;
  const t = e.target instanceof Element ? e.target : document.body;

  // ---- global shortcuts: Ctrl+Alt+letter (matched by physical key so layouts do not matter)
  if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey) {
    const p = PAGES.find(x => x[1] === e.code);
    if (p) { e.preventDefault(); if (!modalRoot()) goPage(p[0]); return; }
  }
  if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;

  const modal = modalRoot();
  const key = e.key;

  // ---- a dialog is open but focus is outside it (e.g. clicked the backdrop): pull focus back in
  if (modal && !modal.contains(t) && (key === "Tab" || key.startsWith("Arrow"))) { e.preventDefault(); focusInitial(modal); return; }

  if (key === "Escape" && modal && modal.id === "statementModal") { e.preventDefault(); $("statementClose")?.click(); return; }
  // ---- Tab stays inside an open dialog
  if (key === "Tab" && modal) {
    const els = scopeEls(modal);
    if (!els.length) { e.preventDefault(); return; }
    const first = els[0], last = els[els.length - 1];
    if (!modal.contains(t)) { e.preventDefault(); focusEl(e.shiftKey ? last : first); }
    else if (e.shiftKey && t === first) { e.preventDefault(); focusEl(last); }
    else if (!e.shiftKey && t === last) { e.preventDefault(); focusEl(first); }
    return;
  }

  // ---- Enter moves to the next field inside forms (last field keeps native submit)
  if (key === "Enter" && !e.shiftKey && t instanceof HTMLInputElement && !["submit", "button", "checkbox", "radio", "search"].includes(t.type) && t.type !== "file") {
    const scope = t.closest("form") || (modal && modal.contains(t) ? modal : null);
    if (scope && !t.matches("[data-enter-native]")) {
      const fields = scopeEls(scope).filter(x => x.matches("input:not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]):not([type=file]),select"));
      const i = fields.indexOf(t);
      if (i > -1 && i < fields.length - 1) { e.preventDefault(); focusEl(fields[i + 1], true); return; }
    }
    return;
  }

  // ---- Space/Enter on focusable non-button "cards"
  if ((key === "Enter" || key === " ") && t instanceof HTMLElement && t.dataset.kn === "card" && e.target === t) { e.preventDefault(); t.click(); return; }

  if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(key)) {
    // Esc: leave the page content and return to the sidebar (dialogs close themselves)
    if (key === "Escape" && !modal && !modalAtKeyDown && !(t instanceof HTMLInputElement && t.value && t.type === "search")) {
      if (t.closest(".sidebar")) return;
      if (focusSidebar()) e.preventDefault();
    }
    return;
  }
  const dir = key.slice(5);

  // ---- sidebar
  const navBtn = t.closest?.(".nav[data-page]");
  if (navBtn && !modal) {
    if (dir === "Up" || dir === "Down") {
      const navs = sideNavs(), i = navs.indexOf(navBtn), n = navs[i + (dir === "Down" ? 1 : -1)];
      if (n) { e.preventDefault(); n.click(); focusEl(n); }
      else e.preventDefault();
      return;
    }
    if (dir === "Right") { e.preventDefault(); focusFirst(activePage(), PAGES.find(p => p[0] === navBtn.dataset.page)?.[3]); return; }
    return;
  }

  // ---- controls that really need the arrow (decided by caret position, so you never get "stuck")
  if (arrowIsNative(t, dir, e.shiftKey)) return;
  if (t.isContentEditable) return;
  if (t.getAttribute?.("role") === "listbox" || t.getAttribute?.("role") === "tablist") return;

  // ---- spatial move between visible controls
  const scope = modal || activePage();
  if (!scope || !scope.contains(t)) return;
  const next = spatial(t, dir, scope);
  if (next) { e.preventDefault(); focusEl(next, isTyping(next) || (next instanceof HTMLInputElement && next.type === "number")); return; }
  if (modal) {   // end of the dialog: wrap around inside it, never leak to the page underneath
    e.preventDefault();
    const els = scopeEls(modal).filter(x => !x.matches(".app-modal-close,#appModalClose,#statementClose"));
    if (els.length && (dir === "Down" || dir === "Right")) focusEl(els[0], isTyping(els[0]));
    else if (els.length && (dir === "Up" || dir === "Left")) focusEl(els[els.length - 1], isTyping(els[els.length - 1]));
    return;
  }
  if (dir === "Left" && !modal) { e.preventDefault(); focusSidebar(); }
  else if (dir === "Up" || dir === "Down") { if (!(t instanceof HTMLInputElement)) return; /* let the page scroll */ }
});

// ---- dialog stack: focus the first control of every dialog that opens, and give focus back when it closes
const CARD_CTX = ".stk-card,.history-row,.med-card,.medicine-card,tr,li";
const sigOf = el => { if (!el) return null; const c = el.closest(CARD_CTX); return { text: (el.textContent || "").trim(), ctx: (c?.querySelector("b,strong,h4")?.textContent || "").trim(), id: el.id }; };
let stack = [];   // { root, opener, sig, content }
const contentKey = root => root.id === "appModal" ? ($("appModalTitle")?.textContent || "") + "|" + ($("appModalBody")?.firstElementChild?.className || "") : "";
function focusInitial(root) {
  const els = scopeEls(root).filter(x => !x.matches(".app-modal-close,#appModalClose,#statementClose"));
  const confirmMode = !!root.querySelector("#appModalDialog.confirm-mode") || root.classList.contains("confirm-mode");
  const safe = confirmMode ? els.find(x => /cancel|no|back/i.test(x.textContent)) : null;
  focusEl(safe || els.find(x => x.matches("[autofocus]")) || els.find(x => x.matches("input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=file]),select,textarea")) || els[0] || scopeEls(root)[0], true);
}
function restoreFocus(entry) {
  const o = entry.opener;
  if (o && o.isConnected && visible(o)) { focusEl(o); return; }
  const top = modalRoot(), scope = top || activePage(); if (!scope) return;
  const sig = entry.sig; if (!sig) { if (!top) focusSidebar(); return; }
  const cands = scopeEls(scope);
  const hit = (sig.id && cands.find(x => x.id === sig.id)) ||
    cands.find(x => (x.textContent || "").trim() === sig.text && (x.closest(CARD_CTX)?.querySelector("b,strong,h4")?.textContent || "").trim() === sig.ctx) ||
    cands.find(x => x.dataset.kn === "card" && sig.ctx && (x.textContent || "").includes(sig.ctx));
  if (hit) focusEl(hit); else if (top) focusInitial(top);
}
let syncTimer = 0;
function syncDialogs() {
  syncTimer = 0;
  const open = openModals();
  // closed dialogs
  for (const e of stack.filter(x => !open.includes(x.root))) {
    stack = stack.filter(x => x !== e);
    setTimeout(() => {
      const active = document.activeElement, top = modalRoot();
      if (top) { if (!top.contains(active)) { const below = stack.find(x => x.root === top); (below && below.lastFocus && below.lastFocus.isConnected && visible(below.lastFocus) ? focusEl(below.lastFocus) : restoreFocus(e)); } return; }
      if (active && active !== document.body && active.isConnected && visible(active) && !active.closest(MODAL_SEL)) return;
      restoreFocus(e);
    }, 60);
  }
  // newly opened dialogs
  for (const root of open) {
    let e = stack.find(x => x.root === root);
    const a = document.activeElement;
    if (!e) {
      const op = a && a !== document.body && !root.contains(a) ? a : null;
      e = { root, opener: op, sig: sigOf(op), content: contentKey(root) };
      stack.push(e);
      if (root === modalRoot()) setTimeout(() => { if (root === modalRoot()) focusInitial(root); }, 100);
    } else if (contentKey(root) !== e.content) {          // same dialog, new content (e.g. a confirm replaced a form)
      e.content = contentKey(root);
      if (root === modalRoot()) setTimeout(() => { if (root === modalRoot()) focusInitial(root); }, 100);
    }
  }
}
document.addEventListener("focusin", ev => { const top = modalRoot(); const e = top && stack.find(x => x.root === top); if (e && top.contains(ev.target)) e.lastFocus = ev.target; }, true);
const schedule = () => { if (!syncTimer) syncTimer = setTimeout(syncDialogs, 0); };
new MutationObserver(schedule).observe(document.body, { attributes: true, subtree: true, attributeFilter: ["class"], childList: true });


// ---- focus keeper: when the focused control is replaced by a re-render (+/-, remove, Load More, Save…), focus the same control again
document.addEventListener("keydown", () => { document.documentElement.dataset.input = "kbd"; }, true);
document.addEventListener("pointerdown", () => { document.documentElement.dataset.input = "mouse"; }, true);
const GROUP_OF = el => el.closest(".bill-row,.refund-line,.history-row,.medicine-card,.stk-card,.hold-card,.pending-bill-card,li,tr,article") || el.parentElement;
const NAME_OF = c => (c?.querySelector?.(".bill-item-name,.medicine-info b,.history-info b,.stk-head b,b,strong")?.textContent || "").trim();
const KEY_OF = el => ({ id: el.id, tag: el.tagName, cls: [...el.classList].filter(c => !/^(active|is-|keyboard)/.test(c)).slice(0, 3).join("."), label: el.getAttribute("aria-label") || (el.textContent || "").trim().slice(0, 40), name: NAME_OF(GROUP_OF(el)), type: el.type });
const cssEsc = s => (window.CSS && CSS.escape ? CSS.escape(s) : s);
let lastFocus = null;
document.addEventListener("focusin", ev => {
  const t = ev.target; if (!(t instanceof HTMLElement) || t === document.body) return;
  const page = t.closest(".page,#appModal,#statementModal");
  const group = page ? [...page.querySelectorAll(t.tagName.toLowerCase() + (t.classList.length ? "." + [...t.classList].slice(0, 1).map(cssEsc).join(".") : ""))].filter(visible) : [];
  lastFocus = { el: t, key: KEY_OF(t), ordinal: group.indexOf(t), pageId: page && page.id, selector: t.tagName.toLowerCase() + (t.classList.length ? "." + cssEsc(t.classList[0]) : "") };
}, true);
let keeperTimer = 0;
function keepFocus() {
  keeperTimer = 0;
  const lf = lastFocus; if (!lf) return;
  const active = document.activeElement;
  if (active && active !== document.body) return;                        // focus is somewhere, fine
  if (document.documentElement.dataset.input !== "kbd") return;          // mouse/touch users: never pop focus around
  if (modalRoot() && !lf.el.closest(MODAL_SEL)) return;
  const scope = modalRoot() || activePage(); if (!scope) return;
  if (lf.el.isConnected && visible(lf.el)) { focusEl(lf.el); return; }  // same element (was just disabled/enabled)
  const cands = scopeEls(scope).filter(x => !x.matches(".app-modal-close,#appModalClose,#statementClose") || lf.key.label);
  const same = cands.filter(x => x.matches(lf.selector));
  const k = lf.key;
  const hit = (k.id && cands.find(x => x.id === k.id)) ||
    same.find(x => KEY_OF(x).label === k.label && KEY_OF(x).name === k.name && KEY_OF(x).cls === k.cls) ||
    (same.length && same[Math.min(Math.max(lf.ordinal, 0), same.length - 1)]) ||
    null;
  if (hit) { focusEl(hit); return; }
  // nothing similar left (e.g. last bill line removed): go to the main field of the page
  const pref = scope.querySelector("input[type=search],input:not([type=hidden]):not([type=checkbox]):not([type=radio]),button");
  const first = (pref && visible(pref) ? pref : scopeEls(scope)[0]);
  if (first) focusEl(first);
}
const keeperSchedule = () => { if (!keeperTimer) keeperTimer = setTimeout(keepFocus, 60); };
new MutationObserver(keeperSchedule).observe(document.body, { childList: true, subtree: true });
document.addEventListener("focusout", ev => { if (ev.target instanceof HTMLElement && document.documentElement.dataset.input === "kbd") keeperSchedule(); }, true);

// ---- make click-only cards reachable from the keyboard
const CARD_SELECTOR = ".history-row,.history-item,.receipt-card,.pending-card,.held-card,.stk-move[data-open],[data-kn-card]";
let enhanceTimer = 0;
function enhance() {
  enhanceTimer = 0;
  for (const el of document.querySelectorAll(CARD_SELECTOR)) {
    if (el.matches("button,a,input,select,textarea") || el.hasAttribute("tabindex") || el.querySelector("button.stk-view")) continue;
    el.tabIndex = 0; el.setAttribute("role", "button"); el.dataset.kn = "card";
  }
}
new MutationObserver(() => { if (!enhanceTimer) enhanceTimer = setTimeout(enhance, 80); }).observe(document.body, { childList: true, subtree: true });
enhance();

// ---- help guide in Settings
function addHelp() {
  const panel = document.querySelector("#settingsPage .panel");
  if (!panel || $("keyboardHelp")) return;
  const d = document.createElement("details"); d.id = "keyboardHelp"; d.className = "kb-help";
  const rows = [
    ["Ctrl + Alt + B", "Billing"], ["Ctrl + Alt + M", "Medicines"], ["Ctrl + Alt + S", "Stock"],
    ["Ctrl + Alt + H", "History"], ["Ctrl + Alt + R", "Refund"], ["Ctrl + Alt + E", "Settings"],
    ["↑ ↓ (side menu)", "Previous / next section"], ["→ (side menu)", "Go into the page"],
    ["← / Esc", "Back to the side menu"], ["↑ ↓ ← →", "Move between buttons and cards"],
    ["↑ ↓ in search", "Choose a medicine from the list"], ["Enter", "Select / next field / Save"],
    ["Tab / Shift + Tab", "Next / previous control"], ["Esc (in a window)", "Close it"]
  ];
  d.innerHTML = "<summary>Keyboard shortcuts</summary><div class='kb-grid'>" + rows.map(r => "<kbd>" + r[0] + "</kbd><span>" + r[1] + "</span>").join("") + "</div>";
  panel.append(d);
}
addHelp();
const helpObs = new MutationObserver(() => { addHelp(); if ($("keyboardHelp")) helpObs.disconnect(); });
if (!$("keyboardHelp")) helpObs.observe(document.body, { childList: true, subtree: true });
