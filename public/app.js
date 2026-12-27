import { applyAction, COLORS } from './reducer.js';
import { compute, fmt } from './calc.js';

// ---------------- utilidades ----------------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join('');
const initials = (n) => n.split(' ').map((w) => w[0]).join('').slice(0, 2);
// color pastel según el orden en la mesa (así también se ven bien las mesas antiguas)
const colorOf = (p) => { const i = S.mesa?.people.findIndex((x) => x.id === p.id) ?? -1; return i >= 0 ? COLORS[i % COLORS.length] : COLORS[0]; };
const av = (p, cls = '') => p ? `<span class="av ${cls}" style="background:${colorOf(p)}" title="${esc(p.name)}">${esc(initials(p.name))}</span>` : '';
const parseMoney = (v) => {
  const s = String(v ?? '').replace(/[^\d,.-]/g, '');
  if (!s) return NaN;
  // "12.990" (miles chilenos) → 12990 ; "12,5" → 12.5
  const norm = /^\-?\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s.replace(/\./g, '').replace(',', '.');
  return Number(norm);
};
const store = {
  get: (k, d = null) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  let data = {};
  try { data = await r.json(); } catch {}
  if (!r.ok) { const e = new Error(data.error || `Error ${r.status}`); e.status = r.status; throw e; }
  return data;
}

async function copy(text, msg = 'Copiado') {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { prompt('Copia este texto:', text); }
}

// ---------------- estado ----------------
const S = {
  mesa: null,
  pid: null,
  tab: 'consumo',
  filter: 'todo',
  pending: 0,
  online: true,
  timer: null,
  deferred: false,
};
const me = () => S.mesa?.people.find((p) => p.id === S.pid);
const person = (id) => S.mesa?.people.find((p) => p.id === id);
const mesaUrl = (id) => `${location.origin}/?m=${id}`;

function rememberMesa(m) {
  const list = store.get('cc:recent', []).filter((x) => x.id !== m.id);
  list.unshift({ id: m.id, title: m.title, t: Date.now() });
  store.set('cc:recent', list.slice(0, 8));
}

// ---------------- sincronización ----------------
async function dispatch(action) {
  action.by = S.pid;
  try {
    S.mesa = applyAction(S.mesa, action, Date.now()); // se ve al instante
  } catch (e) {
    toast(e.message);
    return;
  }
  render();
  S.pending++;
  try {
    const { mesa } = await api('/api/mesa', { id: S.mesa.id, action });
    if (S.pending === 1) S.mesa = mesa;
    S.online = true;
  } catch (e) {
    toast(e.message || 'Sin conexión, reintentando…');
    S.online = false;
    S.pending--;
    await poll(true);
    return;
  }
  S.pending--;
  render();
}

async function poll(force = false) {
  if (!S.mesa || (!force && (document.hidden || S.pending))) return;
  try {
    const data = await api(`/api/mesa?id=${S.mesa.id}${force ? '' : `&v=${S.mesa.v}`}`);
    S.online = true;
    if (data.mesa && !S.pending && data.mesa.v !== S.mesa.v) {
      S.mesa = data.mesa;
      if (!me()) return renderJoin();
      render();
    }
  } catch (e) {
    if (e.status === 404) return mesaGone();
    S.online = false;
    $('.sync')?.classList.add('off');
  }
}

function forgetMesa(id) {
  store.set('cc:recent', store.get('cc:recent', []).filter((x) => x.id !== id));
  store.del(`cc:pid:${id}`);
}

function mesaGone() {
  const id = S.mesa?.id;
  clearInterval(S.timer);
  closeModal();
  if (id) forgetMesa(id);
  history.replaceState(null, '', '/');
  renderHome('Esta mesa fue eliminada por quien la creó.');
}

function startPolling() {
  clearInterval(S.timer);
  S.timer = setInterval(poll, 2000);
}
document.addEventListener('visibilitychange', () => !document.hidden && poll());

// ---------------- render principal ----------------
function render() {
  if (!S.mesa || !me()) return;
  const a = document.activeElement;
  if (a && a.closest('main') && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) {
    // no borrar lo que alguien está escribiendo; se actualiza al salir del campo
    S.deferred = true;
    return;
  }
  S.deferred = false;
  const y = window.scrollY;
  renderMesa();
  window.scrollTo(0, y);
}
document.addEventListener('focusout', () => setTimeout(() => S.deferred && render(), 50));

function renderMesa() {
  const m = S.mesa;
  const c = compute(m);
  const mine = c.persons.find((p) => p.id === S.pid);
  const showMenu = m.mode === 'menu' || m.menu.length;
  const tabs = [
    ['consumo', 'Consumo', m.items.length],
    ...(showMenu ? [['carta', 'Carta', m.menu.length]] : []),
    ['cuenta', 'Cuenta', ''],
    ['actividad', 'Historial', ''],
  ];
  if (!tabs.find((t) => t[0] === S.tab)) S.tab = 'consumo';

  app.innerHTML = `
  <header class="top"><div class="wrap">
    <div class="top-row">
      <span class="sync ${S.online ? '' : 'off'}" title="${S.online ? 'Sincronizado' : 'Sin conexión'}"></span>
      <h1 class="grow"><button data-act="rename-mesa" style="all:unset;cursor:pointer;display:block;overflow:hidden;text-overflow:ellipsis">${esc(m.title)}</button></h1>
      <button class="code-pill" data-act="share">${m.id}</button>
      <button class="icon-btn" data-act="share" aria-label="Invitar">⤴</button>
      <button class="icon-btn" data-act="mesa-menu" aria-label="Opciones de la mesa">⋯</button>
    </div>
    <div class="people">
      ${m.people.map((p) => `<button class="chip ${p.id === S.pid ? 'me' : ''}" data-act="person" data-id="${p.id}">${av(p)}${esc(p.name)}${p.id === S.pid ? ' (tú)' : ''}</button>`).join('')}
      <button class="chip add" data-act="share">+ Invitar</button>
    </div>
    <nav class="tabs">${tabs.map(([k, l, n]) => `<button class="tab ${S.tab === k ? 'on' : ''}" data-act="tab" data-tab="${k}">${l}${n !== '' ? `<span class="n">${n}</span>` : ''}</button>`).join('')}</nav>
  </div></header>
  <main class="wrap">${{ consumo: viewConsumo, carta: viewCarta, cuenta: viewCuenta, actividad: viewActividad }[S.tab](m, c)}</main>
  <footer class="bar"><div class="wrap">
    <div class="grow">
      <div class="lbl">Tu parte${m.tipPct ? ` (con propina ${m.tipPct}%)` : ''}</div>
      <div class="val">${fmt(mine?.total || 0)}</div>
    </div>
    ${c.unassigned > 0.5 ? `<div style="text-align:right"><div class="lbl">Sin asignar</div><div class="mono warn" style="font-weight:700">${fmt(c.unassigned)}</div></div>` : ''}
    <button class="btn sm" data-act="tab" data-tab="cuenta">Ver cuenta</button>
  </div></footer>`;
}

// ---------------- vistas ----------------
function itemRow(it) {
  const mineOn = it.claims.includes(S.pid);
  const ppl = it.claims.map(person).filter(Boolean);
  const meta = ppl.length
    ? `${ppl.map((p) => av(p)).join('')}<span class="split">${ppl.length > 1 ? `÷ ${ppl.length} = ${fmt(it.price / ppl.length)} c/u` : esc(ppl[0].name)}</span>`
    : `<span class="none">Nadie lo ha marcado</span>`;
  return `<div class="item ${ppl.length ? '' : 'unassigned'}">
    <button class="item-main" data-act="edit-item" data-id="${it.id}">
      <div class="item-name">${esc(it.name)}</div>
      <div class="item-meta">${meta}</div>
    </button>
    <div class="item-price">${fmt(it.price)}</div>
    <button class="me-btn ${mineOn ? 'on' : ''}" data-act="claim" data-id="${it.id}" aria-pressed="${mineOn}">${mineOn ? '✓ Yo' : 'Yo'}</button>
  </div>`;
}

function viewConsumo(m, c) {
  let list = m.items;
  if (S.filter === 'mio') list = list.filter((i) => i.claims.includes(S.pid));
  if (S.filter === 'libre') list = list.filter((i) => !i.claims.some((x) => person(x)));
  const scanLabel = m.mode === 'menu' && !m.items.length ? 'Foto a la boleta' : 'Escanear boleta';
  return `
  <div class="actions">
    <button class="btn accent" data-act="scan" data-kind="receipt">📸 ${scanLabel}</button>
    <button class="btn ghost" data-act="add-item">＋ Agregar a mano</button>
  </div>
  ${m.items.length ? `
  <div class="filters">
    ${[['todo', `Todo (${m.items.length})`], ['mio', 'Lo mío'], ['libre', `Sin asignar (${c.unassignedItems.length})`]]
      .map(([k, l]) => `<button class="filter ${S.filter === k ? 'on' : ''}" data-act="filter" data-f="${k}">${l}</button>`).join('')}
  </div>
  ${c.unassignedItems.length && m.people.length > 1 ? `<button class="btn soft block sm" style="margin-bottom:10px" data-act="split-free">👥 Dividir lo no marcado (${c.unassignedItems.length}) entre todos</button>` : ''}
  <div class="items">${list.map(itemRow).join('') || `<div class="empty">${S.filter === 'libre' ? '🎉 Todo está asignado' : 'Aún no marcas nada'}</div>`}</div>
  <p class="muted small" style="margin:10px 4px">Toca <b>Yo</b> en lo que consumiste. Si algo se compartió, que cada uno lo marque y se divide solo. Toca un ítem para editarlo o asignárselo a otra persona.</p>
  ` : `
  <div class="card empty">
    <div class="big">🧾</div>
    <h3>${m.mode === 'menu' ? 'Todavía no han pedido nada' : 'Saquen una foto a la boleta'}</h3>
    <p class="muted">${m.mode === 'menu'
      ? 'Vayan a la pestaña <b>Carta</b> y marquen lo que piden. Al final pueden escanear la boleta para comparar.'
      : 'La app lee cada línea y después cada uno marca lo que consumió. También pueden agregar ítems a mano.'}</p>
    ${m.mode === 'menu' ? `<button class="btn" data-act="tab" data-tab="carta">Ir a la carta</button>` : ''}
  </div>`}`;
}

function viewCarta(m) {
  if (!m.menu.length) {
    return `<div class="card empty">
      <div class="big">📖</div>
      <h3>Saca una foto a la carta</h3>
      <p class="muted">La app arma la lista de platos con sus precios. Después cada uno toca lo que pide y se va sumando en vivo.</p>
      <button class="btn accent" data-act="scan" data-kind="menu">📸 Fotografiar la carta</button>
    </div>`;
  }
  const counts = {};
  m.items.forEach((i) => { if (i.menuId) counts[i.menuId] = (counts[i.menuId] || 0) + 1; });
  const byName = {};
  m.items.forEach((i) => { byName[i.name] = (byName[i.name] || 0) + 1; });
  const cats = {};
  m.menu.forEach((d) => (cats[d.cat || 'Carta'] ||= []).push(d));
  return `
  <input type="search" class="menu-search" placeholder="Buscar en la carta…" data-act="menu-search" />
  ${Object.entries(cats).map(([cat, ds]) => `
    <div class="cat-block"><div class="cat">${esc(cat)}</div>
    <div class="items">${ds.map((d) => `
      <div class="dish" data-name="${esc((d.name + ' ' + d.desc + ' ' + cat).toLowerCase())}">
        <div class="grow">
          <div class="item-name">${esc(d.name)}</div>
          ${d.desc ? `<div class="desc">${esc(d.desc)}</div>` : ''}
          ${byName[d.name] ? `<div class="count">${byName[d.name]} en la mesa</div>` : ''}
        </div>
        <div class="item-price">${fmt(d.price)}</div>
        <button class="btn sm accent" data-act="order" data-id="${d.id}">Pedí</button>
        <button class="btn sm soft" data-act="order-shared" data-id="${d.id}" title="Pedido para compartir o para otra persona">👥</button>
      </div>`).join('')}
    </div></div>`).join('')}
  <div class="spacer"></div>
  <button class="btn ghost block" data-act="scan" data-kind="menu">📸 Volver a escanear / agregar otra página</button>
  <p class="muted small" style="margin:10px 4px"><b>Pedí</b> lo agrega a tu cuenta. <b>👥</b> para algo compartido o para pedirle a otra persona.</p>`;
}

function viewCuenta(m, c) {
  const tipOpts = [0, 10, 15];
  const customTip = !tipOpts.includes(Number(m.tipPct));
  const receiptCheck = m.receiptTotal != null
    ? (Math.abs(m.receiptTotal - c.subtotal) < 1
        ? `<div class="notice ok">✓ La suma de los ítems (${fmt(c.subtotal)}) coincide con la boleta.</div>`
        : `<div class="notice warn">⚠ La boleta dice ${fmt(m.receiptTotal)} y los ítems suman ${fmt(c.subtotal)} (diferencia ${fmt(m.receiptTotal - c.subtotal)}). Revisen si falta o sobra algo.</div>`)
    : '';

  const people = c.persons.map((p) => `
    <details class="person" ${p.id === S.pid ? 'open' : ''}>
      <summary>${av(p, 'lg')}<div class="grow"><b>${esc(p.name)}</b>${p.id === S.pid ? ' <span class="muted">(tú)</span>' : ''}<div class="muted small">${p.lines.length} ítem${p.lines.length === 1 ? '' : 's'}</div></div>
        <span class="total">${fmt(p.total)}</span><span class="chev">▶</span></summary>
      <div class="breakdown">
        ${p.lines.map((l) => `<div class="l"><span>${esc(l.name)}${l.n > 1 ? ` <span class="f">${fmt(l.price)} ÷ ${l.n}</span>` : ''}</span><span class="mono">${fmt(l.share)}</span></div>`).join('') || '<div class="muted">No ha marcado nada todavía</div>'}
        <div class="l sum"><span>Consumo</span><span class="mono">${fmt(p.consumo)}</span></div>
        ${c.discount ? `<div class="l"><span>Descuento (proporcional)</span><span class="mono">-${fmt(p.descuento)}</span></div>` : ''}
        ${m.tipPct ? `<div class="l"><span>Propina ${m.tipPct}%</span><span class="mono">${fmt(p.propina)}</span></div>` : ''}
        <div class="l sum"><span>Total</span><span class="mono">${fmt(p.total)}</span></div>
        <div class="f">Redondeado a pesos enteros sin que se pierda ni sobre ningún peso.</div>
      </div>
    </details>`).join('');

  const payerSel = `
    <select data-act="payer">
      <option value="">— Elegir —</option>
      ${m.people.map((p) => `<option value="${p.id}" ${m.payer === p.id ? 'selected' : ''}>${esc(p.name)} pagó todo</option>`).join('')}
      <option value="custom" ${m.payer === 'custom' ? 'selected' : ''}>Pagaron varios (montos distintos)</option>
    </select>`;

  const customPay = m.payer === 'custom' ? `
    <div class="payers" style="margin-top:12px">
      ${m.people.map((p) => `<div class="row">${av(p)}<span class="grow">${esc(p.name)}</span>
        <input style="width:140px" inputmode="numeric" data-act="pay-amt" data-id="${p.id}" placeholder="$0" value="${m.payments[p.id] ? Math.round(m.payments[p.id]) : ''}" /></div>`).join('')}
      <div class="notice ${Math.abs(c.totalPaid - c.grandTotal) < 1 ? 'ok' : 'warn'}">Pagado ${fmt(c.totalPaid)} de ${fmt(c.grandTotal)}${Math.abs(c.totalPaid - c.grandTotal) < 1 ? ' ✓' : ` · falta ${fmt(c.grandTotal - c.totalPaid)}`}</div>
    </div>` : '';

  const allDone = c.transfers.length && c.transfers.every((t) => m.settled[`${t.from}>${t.to}`] === t.amount);
  const transfers = !m.payer
    ? `<p class="muted">Elige quién pagó la cuenta y aquí aparece exactamente quién le transfiere cuánto a quién.</p>`
    : !c.transfers.length
      ? `<p class="muted">Nadie le debe nada a nadie. 🙌</p>`
      : `${c.transfers.map((t) => {
          const f = person(t.from), to = person(t.to);
          const key = `${t.from}>${t.to}`;
          const done = m.settled[key] === t.amount;
          const changed = m.settled[key] != null && !done;
          return `<div class="transfer ${done ? 'done' : ''}">
            ${av(f)}<span class="arrow">→</span>${av(to)}
            <div class="grow"><b>${esc(f.name)}</b> le transfiere a <b>${esc(to.name)}</b>
              ${changed ? `<div class="small" style="color:var(--warn)">Antes había pagado ${fmt(m.settled[key])}; la cuenta cambió.</div>` : ''}
              ${done ? '<div class="paid-tag">✓ PAGADO</div>' : ''}</div>
            <div style="text-align:right"><div class="amt">${fmt(t.amount)}</div>
              <button class="btn sm ${done ? 'ghost' : 'soft'}" style="margin-top:4px" data-act="settle" data-key="${key}" data-amt="${t.amount}" data-done="${done ? 1 : 0}">${done ? 'Deshacer' : 'Marcar pagado'}</button></div>
          </div>
          ${to.bank && !done ? `<div class="bank">${esc(to.bank)}</div><button class="btn sm ghost" style="margin:-4px 0 10px" data-act="copy-bank" data-id="${to.id}">Copiar datos de ${esc(to.name)}</button>` : ''}
          ${!to.bank && !done ? `<p class="muted small" style="margin:-4px 0 10px">${esc(to.name)} aún no pone sus datos de transferencia.</p>` : ''}`;
        }).join('')}
        ${allDone ? '<div class="notice ok">🎉 ¡Todo saldado! Cuentas claras conservan la amistad.</div>' : ''}`;

  return `
  <section class="card totals">
    <h2>Total de la mesa</h2>
    <div class="line"><span>Consumo</span><span class="mono">${fmt(c.subtotal)}</span></div>
    ${c.discount ? `<div class="line"><span>Descuento</span><span class="mono">-${fmt(c.discount)}</span></div>` : ''}
    <div class="line"><span>Propina ${m.tipPct}%</span><span class="mono">${fmt(c.tipAmount)}</span></div>
    <div class="line big"><span>Total a pagar</span><span class="mono">${fmt(c.grandTotal)}</span></div>
    <div class="spacer"></div>
    <div class="muted small">Propina</div>
    <div class="seg">
      ${tipOpts.map((t) => `<button class="${Number(m.tipPct) === t && !customTip ? 'on' : ''}" data-act="tip" data-v="${t}">${t}%</button>`).join('')}
      <button class="${customTip ? 'on' : ''}" data-act="tip-custom">${customTip ? m.tipPct + '%' : 'Otra'}</button>
    </div>
    <div class="row wrap-row" style="margin-top:10px">
      <button class="btn sm ghost" data-act="receipt-total">${m.receiptTotal != null ? `Boleta: ${fmt(m.receiptTotal)}` : '¿Cuánto dice la boleta?'}</button>
      <button class="btn sm ghost" data-act="discount">${c.discount ? `Descuento: ${fmt(c.discount)}` : '+ Descuento'}</button>
    </div>
    ${receiptCheck}
    ${c.unassigned > 0.5 ? `<div class="notice warn">⚠ Hay ${c.unassignedItems.length} ítem(s) por ${fmt(c.unassigned)} que nadie ha marcado. <button class="btn sm soft" data-act="see-free">Ver</button></div>` : ''}
  </section>

  <section class="card">
    <h2>Cuánto le toca a cada uno</h2>
    <p class="muted small" style="margin-top:-4px">Toca a una persona para ver su cálculo línea por línea.</p>
    ${people}
    <div class="check-line"><span>Suma de todos</span><span class="mono">${fmt(c.sumOwed)} ${c.allAssigned && c.sumOwed === c.grandTotal ? '= total ✓' : ''}</span></div>
  </section>

  <section class="card">
    <h2>¿Quién pagó?</h2>
    ${payerSel}
    ${customPay}
  </section>

  <section class="card">
    <h2>Transferencias</h2>
    ${transfers}
  </section>

  <section class="card">
    <h3>Tus datos para que te transfieran</h3>
    <textarea data-act="bank" placeholder="Nombre&#10;RUT&#10;Banco · Tipo de cuenta&#10;N° de cuenta&#10;Email">${esc(me().bank)}</textarea>
    <div class="spacer"></div>
    <button class="btn sm" data-act="save-bank">Guardar mis datos</button>
  </section>

  <button class="btn block" data-act="share-summary">📋 Copiar resumen para WhatsApp</button>`;
}

function viewActividad(m) {
  const rel = (t) => {
    const s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return 'ahora';
    if (s < 3600) return `${Math.floor(s / 60)} min`;
    if (s < 86400) return `${Math.floor(s / 3600)} h`;
    return new Date(t).toLocaleDateString('es-CL');
  };
  return `<section class="card log">
    <h2>Historial de cambios</h2>
    <p class="muted small" style="margin-top:-4px">Todo lo que se marca o se cambia queda registrado, para que nadie tenga dudas.</p>
    <ul>${m.log.map((l) => `<li><time>${rel(l.t)}</time><span>${esc(l.msg)}</span></li>`).join('')}</ul>
  </section>`;
}

// ---------------- modales ----------------
function modal(html, onMount) {
  closeModal();
  const o = document.createElement('div');
  o.className = 'overlay';
  o.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  o.addEventListener('click', (e) => { if (e.target === o || e.target.closest('[data-close]')) closeModal(); });
  document.body.appendChild(o);
  document.body.style.overflow = 'hidden';
  onMount?.(o.firstElementChild);
  return o.firstElementChild;
}
function closeModal() {
  $('.overlay')?.remove();
  document.body.style.overflow = '';
  if (S.deferred) render();
}

function peoplePicker(selected) {
  return `<div class="pick">${S.mesa.people.length > 2 ? '<button type="button" data-all>👥 Todos</button>' : ''}${S.mesa.people.map((p) => `<button type="button" class="${selected.includes(p.id) ? 'on' : ''}" data-pid="${p.id}">${av(p)}${esc(p.name)}</button>`).join('')}</div>`;
}
function bindPicker(root) {
  const btns = $$('.pick button[data-pid]', root);
  btns.forEach((b) => b.addEventListener('click', () => b.classList.toggle('on')));
  $('.pick [data-all]', root)?.addEventListener('click', () => { const all = btns.every((b) => b.classList.contains('on')); btns.forEach((b) => b.classList.toggle('on', !all)); });
  return () => btns.filter((b) => b.classList.contains('on')).map((b) => b.dataset.pid);
}

function askText({ title, label, value = '', placeholder = '', inputmode = 'text', ok = 'Guardar', extra = '' }) {
  return new Promise((resolve) => {
    let done = false;
    const sh = modal(`<h2>${title}</h2>
      <form><label class="field"><span>${label}</span><input name="v" inputmode="${inputmode}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" /></label>
      ${extra}
      <div class="row"><button type="button" class="btn ghost grow" data-close>Cancelar</button><button class="btn grow">${ok}</button></div></form>`);
    const input = $('input', sh);
    setTimeout(() => input.focus(), 50);
    $('form', sh).addEventListener('submit', (e) => { e.preventDefault(); done = true; const v = input.value; closeModal(); resolve(v); });
    const obs = new MutationObserver(() => { if (!document.body.contains(sh)) { obs.disconnect(); if (!done) resolve(null); } });
    obs.observe(document.body, { childList: true });
  });
}

function openItemEditor(it) {
  const sh = modal(`<h2>${it ? 'Editar ítem' : 'Agregar ítem'}</h2>
    <form>
      <label class="field"><span>Nombre</span><input name="name" value="${esc(it?.name || '')}" placeholder="Ej: Tabla de quesos" required autocomplete="off" /></label>
      <div class="row">
        <label class="field grow"><span>Precio${it ? '' : ' unitario'}</span><input name="price" inputmode="numeric" value="${it ? Math.round(it.price) : ''}" placeholder="$0" required /></label>
        ${it ? '' : `<label class="field" style="width:96px"><span>Cantidad</span><input name="qty" type="number" min="1" max="30" value="1" /></label>`}
      </div>
      <div class="muted small" style="margin-bottom:6px">¿Quién lo consumió? (si son varios, se divide en partes iguales)</div>
      ${peoplePicker(it ? it.claims : [S.pid])}
      <div class="row">
        ${it ? `<button type="button" class="btn danger" data-del>Eliminar</button>` : `<button type="button" class="btn ghost" data-close>Cancelar</button>`}
        <button class="btn grow">${it ? 'Guardar' : 'Agregar'}</button>
      </div>
    </form>`);
  const getPicked = bindPicker(sh);
  if (!it) setTimeout(() => $('[name=name]', sh).focus(), 50);
  $('[data-del]', sh)?.addEventListener('click', () => {
    if (confirm(`¿Eliminar "${it.name}"?`)) { closeModal(); dispatch({ type: 'deleteItem', iid: it.id }); }
  });
  $('form', sh).addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const price = parseMoney(f.price.value);
    if (!Number.isFinite(price)) return toast('Precio inválido');
    const claims = getPicked();
    closeModal();
    if (it) {
      dispatch({ type: 'editItem', iid: it.id, name: f.name.value, price });
      const same = claims.length === it.claims.length && claims.every((x) => it.claims.includes(x));
      if (!same) dispatch({ type: 'setClaims', iid: it.id, pids: claims });
    } else {
      const qty = Math.max(1, Math.min(30, parseInt(f.qty.value) || 1));
      dispatch({ type: 'addItems', items: Array.from({ length: qty }, () => ({ id: uid(), name: f.name.value, price, claims })) });
    }
  });
}

// ---------- escaneo con foto ----------
function resizeImage(file, max = 1600, q = 0.8) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * k);
      cv.height = Math.round(img.height * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL('image/jpeg', q));
    };
    img.onerror = () => reject(new Error('No se pudo leer la imagen'));
    img.src = url;
  });
}

function openScan(kind) {
  const isMenu = kind === 'menu';
  let shots = [];
  const sh = modal(`<h2>${isMenu ? '📖 Foto a la carta' : '🧾 Foto a la boleta'}</h2>
    <p class="muted" style="margin-top:-6px">${isMenu ? 'Puedes subir hasta 4 páginas.' : 'Que se vea completa y derecha. Si es muy larga, sácale 2 o 3 fotos.'}</p>
    <div class="row">
      <label class="btn accent grow">📷 Tomar foto<input type="file" accept="image/*" capture="environment" hidden data-in /></label>
      <label class="btn ghost grow">🖼 Galería<input type="file" accept="image/*" multiple hidden data-in /></label>
    </div>
    <div class="thumbs"></div>
    <button class="btn block" data-go disabled>Leer ${isMenu ? 'carta' : 'boleta'}</button>
    <button class="btn ghost block sm" style="margin-top:8px" data-local>Leer solo en el teléfono (sin IA)</button>
    <div class="spacer"></div>
    <button class="btn ghost block" data-manual>Prefiero agregar a mano</button>`);
  const thumbs = $('.thumbs', sh);
  const go = $('[data-go]', sh);
  $$('[data-in]', sh).forEach((inp) => inp.addEventListener('change', async () => {
    for (const f of inp.files) {
      if (shots.length >= 4) break;
      try { shots.push(await resizeImage(f)); } catch (e) { toast(e.message); }
    }
    inp.value = '';
    thumbs.innerHTML = shots.map((s) => `<img src="${s}" alt="foto">`).join('');
    go.disabled = !shots.length;
  }));
  $('[data-manual]', sh).addEventListener('click', () => { closeModal(); isMenu ? openMenuManual() : openItemEditor(null); });
  const run = async (forceLocal) => {
    const body = $('.sheet');
    body.innerHTML = `<div class="scan-wait"><div class="spinner"></div><b data-st>Leyendo ${isMenu ? 'la carta' : 'la boleta'}…</b>
      <p class="muted" data-sub>${forceLocal ? 'Usando el lector del teléfono.' : 'Suele tardar entre 5 y 30 segundos.'}</p></div>`;
    const st = (t, sub) => { const a = $('[data-st]'), b = $('[data-sub]'); if (a && t) a.textContent = t; if (b && sub != null) b.textContent = sub; };
    let res = null;
    if (!forceLocal) {
      try {
        const ctrl = new AbortController();
        const to = setTimeout(() => ctrl.abort(), 55000);
        const r = await fetch('/api/scan', { method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mesaId: S.mesa.id, kind, images: shots }) });
        clearTimeout(to);
        const data = await r.json().catch(() => ({}));
        if (r.ok && data.items?.length) res = data;
      } catch {}
    }
    try {
      if (!res) {
        // Respaldo: lector propio en el teléfono, sin API
        if (!forceLocal) st('Usando el lector del teléfono…', 'La IA no respondió a tiempo, así que leemos la foto aquí mismo.');
        const { readLocally } = await import('./ocr.js');
        res = await readLocally(shots, kind, (p, t) => st(`${t} ${Math.round(p * 100)}%`));
      }
      if (!res.items.length) throw new Error('No encontramos ítems con precio en la foto. Prueba con una foto más cerca, derecha y con buena luz, o agrega a mano.');
      openReview(res);
    } catch (e) {
      modal(`<h2>No se pudo leer la foto</h2><p>${esc(e.message)}</p>
        <div class="row"><button class="btn ghost grow" data-close>Cerrar</button><button class="btn grow" data-retry>Reintentar</button></div>
        <div class="spacer"></div><button class="btn soft block" data-manual>Agregar a mano</button>`, (s) => {
        $('[data-retry]', s).onclick = () => openScan(kind);
        $('[data-manual]', s).onclick = () => { closeModal(); isMenu ? openMenuManual() : openItemEditor(null); };
      });
    }
  };
  go.addEventListener('click', () => run(false));
  $('[data-local]', sh).addEventListener('click', () => shots.length ? run(true) : toast('Primero saca o elige una foto'));
}

function openReview(res) {
  const isMenu = res.kind === 'menu';
  const rows = res.items.map((i) => ({ ...i }));
  const hasItems = isMenu ? S.mesa.menu.length : S.mesa.items.length;
  const isSuper = !isMenu && res.place === 'supermercado';
  const sh = modal(`<h2>Revisa lo que leímos</h2>
    ${isSuper ? '<div class="notice ok" style="margin:-4px 0 10px">🛒 Boleta de supermercado: se carga sin propina.</div>' : ''}
    ${res.local ? '<div class="notice warn" style="margin:-4px 0 10px">📱 Leído con el lector del teléfono: revisa bien nombres y precios.</div>' : ''}
    <p class="muted" style="margin-top:-6px">Corrige cualquier nombre o precio antes de cargar.</p>
    <div data-rows></div>
    <button class="btn sm ghost" data-addrow>＋ Agregar fila</button>
    <div data-check></div>
    ${isMenu ? '' : `<label class="row small" style="margin-top:12px;gap:8px;color:var(--ink-2)"><input type="checkbox" data-split ${isSuper ? '' : 'checked'} style="width:18px;height:18px;accent-color:var(--lavender)">
      Separar cantidades en unidades (ej. "4× Hot Dog" → 4 ítems, para que cada uno marque los suyos)</label>`}
    ${hasItems ? `<div class="choice" style="margin-top:14px">
      <label><input type="radio" name="mode" value="add" ${isMenu ? '' : 'checked'}><b>Agregar</b><small>a lo que ya hay</small></label>
      <label><input type="radio" name="mode" value="replace" ${isMenu ? 'checked' : ''}><b>Reemplazar</b><small>borra lo anterior</small></label>
    </div>` : '<div class="spacer"></div>'}
    <div class="row"><button class="btn ghost grow" data-close>Cancelar</button><button class="btn accent grow" data-ok>Cargar ${isMenu ? 'carta' : 'ítems'}</button></div>`);

  const drawRows = () => {
    $('[data-rows]', sh).innerHTML = rows.map((r, i) => `<div class="review-row">
      <input value="${esc(r.qty > 1 && Number.isInteger(r.qty) && !isMenu ? `${r.qty}× ${r.name}` : r.name)}" data-i="${i}" data-f="name" />
      <input value="${Math.round(r.total)}" inputmode="numeric" data-i="${i}" data-f="total" />
      <button class="x" data-rm="${i}" aria-label="Quitar">×</button></div>`).join('');
    const gross = rows.reduce((a, r) => a + (Number(r.total) || 0), 0);
    const disc = Number(res.discount) || 0;
    const ref = res.subtotal || (res.total ? res.total - (res.tip || 0) : 0);
    const match = ref && (Math.abs(ref - gross) < 1 || Math.abs(ref - (gross - disc)) < 1);
    const sum = ref && Math.abs(ref - gross) < 1 ? gross : gross - disc;
    const units = rows.reduce((a, r) => a + (Number.isInteger(r.qty) && r.qty > 0 ? r.qty : 1), 0);
    $('[data-check]', sh).innerHTML = isMenu ? `<p class="muted small">${rows.length} platos</p>` : `
      <div class="notice ${ref && !match ? 'warn' : 'ok'}" style="flex-direction:column;gap:2px">
        <div>Suma de ítems: <b class="mono">${fmt(sum)}</b>${disc ? ` <span class="small">(con descuento de ${fmt(disc)})</span>` : ''}
        ${ref ? (match ? ' ✓ coincide con la boleta' : ` · la boleta dice <b class="mono">${fmt(ref)}</b> (diferencia ${fmt(ref - sum)}). Revisa si falta algo o hay un precio mal leído.`) : ''}</div>
        ${res.itemsCount ? `<div class="small">${units} de ${res.itemsCount} artículos${units === res.itemsCount ? ' ✓' : ' · revisa las cantidades'}</div>` : ''}
      </div>`;
  };
  drawRows();
  sh.addEventListener('input', (e) => {
    const i = e.target.dataset.i;
    if (i == null) return;
    if (e.target.dataset.f === 'name') { rows[i].name = e.target.value.replace(/^\d+×\s*/, ''); }
    else rows[i].total = parseMoney(e.target.value) || 0;
  });
  sh.addEventListener('change', (e) => e.target.dataset.i != null && e.target.dataset.f === 'total' && drawRows());
  sh.addEventListener('click', (e) => {
    if (e.target.dataset.rm != null) { rows.splice(+e.target.dataset.rm, 1); drawRows(); }
  });
  $('[data-addrow]', sh).addEventListener('click', () => { rows.push({ name: '', qty: 1, total: 0 }); drawRows(); $$('[data-f=name]', sh).at(-1).focus(); });
  $('[data-ok]', sh).addEventListener('click', () => {
    const replace = $('input[name=mode]:checked', sh)?.value === 'replace';
    const valid = rows.filter((r) => r.name.trim());
    closeModal();
    if (isMenu) {
      dispatch({ type: 'setMenu', append: !replace && hasItems, menu: valid.map((r) => ({ id: uid(), name: r.name, price: r.total, cat: r.cat, desc: r.desc })) });
      S.tab = 'carta';
      render();
      return;
    }
    const split = $('[data-split]', sh)?.checked;
    const items = [];
    for (const r of valid) {
      const q = Math.round(r.qty);
      if (split && q > 1 && q <= 20 && Math.abs(r.qty - q) < 1e-9) {
        for (let k = 0; k < q; k++) items.push({ id: uid(), name: r.name, price: r.total / q, claims: [] });
      } else {
        const qn = r.qty > 1 ? (Number.isInteger(r.qty) ? `${r.qty}× ` : `${String(r.qty).replace('.', ',')} kg `) : '';
        items.push({ id: uid(), name: qn + r.name, price: r.total, claims: [] });
      }
    }
    dispatch({ type: replace ? 'replaceItems' : 'addItems', items, source: 'la foto de la boleta' });
    const ref = res.subtotal || (res.total && res.tip ? res.total - res.tip : 0);
    if (ref) dispatch({ type: 'setReceiptTotal', amount: ref });
    if (res.discount) dispatch({ type: 'setDiscount', amount: res.discount });
    if (isSuper) { if (S.mesa.tipPct) dispatch({ type: 'setTip', pct: 0 }); }
    else if (res.tipPct && res.tipPct !== S.mesa.tipPct) dispatch({ type: 'setTip', pct: res.tipPct });
    S.tab = 'consumo';
    S.filter = 'todo';
    render();
    toast(`${items.length} ítems cargados. ¡Marquen lo suyo!`);
  });
}

function openMenuManual() {
  openReview({ kind: 'menu', items: [{ name: '', qty: 1, total: 0 }] });
}

function openShare() {
  const url = mesaUrl(S.mesa.id);
  let qr = '';
  try {
    if (window.qrcode) { const q = window.qrcode(0, 'M'); q.addData(url); q.make(); qr = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }); }
  } catch {}
  modal(`<h2>Invitar a la mesa</h2>
    ${qr ? `<div class="qr">${qr}</div>` : ''}
    <p class="muted" style="text-align:center;margin:0">o entren en ${esc(location.host)} con el código</p>
    <div class="big-code">${S.mesa.id}</div>
    <div class="row">
      <button class="btn ghost grow" data-copy>Copiar link</button>
      ${navigator.share || window.CuentasClarasAndroid ? '<button class="btn grow" data-native>Compartir</button>' : ''}
    </div>
    <div class="spacer"></div>
    <button class="btn soft block" data-addp>＋ Agregar a alguien sin celular</button>`, (sh) => {
    $('[data-copy]', sh).onclick = () => copy(url, 'Link copiado');
    $('[data-native]', sh)?.addEventListener('click', () => {
      const text = `Únete a la mesa "${S.mesa.title}" en Cuentas Claras para dividir la cuenta (código ${S.mesa.id}):`;
      if (window.CuentasClarasAndroid) window.CuentasClarasAndroid.share(`${text} ${url}`);
      else navigator.share({ title: 'Cuentas Claras', text, url }).catch(() => {});
    });
    $('[data-addp]', sh).onclick = async () => {
      const name = await askText({ title: 'Agregar persona', label: 'Nombre', placeholder: 'Ej: Tía Rosa', ok: 'Agregar' });
      if (name?.trim()) dispatch({ type: 'join', pid: uid(), name });
    };
  });
}

function openPerson(id) {
  const p = person(id);
  if (!p) return;
  const isMe = id === S.pid;
  const c = compute(S.mesa).persons.find((x) => x.id === id);
  modal(`<div class="row" style="margin-bottom:14px">${av(p, 'lg')}<h2 style="margin:0" class="grow">${esc(p.name)}${isMe ? ' (tú)' : ''}</h2><span class="mono" style="font-weight:800;font-size:18px">${fmt(c.total)}</span></div>
    <button class="btn ghost block" data-rename>Cambiar nombre</button>
    <div class="spacer"></div>
    ${isMe
      ? `<button class="btn soft block" data-switch>No soy ${esc(p.name)} (cambiar de persona)</button>`
      : `<button class="btn danger block" data-remove>Sacar de la mesa</button>`}`, (sh) => {
    $('[data-rename]', sh).onclick = async () => {
      const n = await askText({ title: 'Cambiar nombre', label: 'Nombre', value: p.name });
      if (n?.trim()) dispatch({ type: 'rename', pid: id, name: n });
    };
    $('[data-switch]', sh)?.addEventListener('click', () => { store.del(`cc:pid:${S.mesa.id}`); S.pid = null; closeModal(); renderJoin(); });
    $('[data-remove]', sh)?.addEventListener('click', () => {
      if (confirm(`¿Sacar a ${p.name}? Sus ítems quedarán sin asignar.`)) { closeModal(); dispatch({ type: 'removePerson', pid: id }); }
    });
  });
}

function openMesaMenu() {
  const m = S.mesa;
  const ownerId = m.owner || m.people[0]?.id;
  const owner = person(ownerId);
  const isOwner = ownerId === S.pid;
  modal(`<h2>Opciones de la mesa</h2>
    <button class="btn ghost block" data-r>✏️ Cambiar nombre de la mesa</button>
    <div class="spacer"></div>
    <button class="btn ghost block" data-s>⤴ Invitar gente</button>
    <div class="spacer"></div>
    <button class="btn ghost block" data-leave>🚪 Salir y quitarla de este celular</button>
    <p class="muted small" style="margin:6px 2px 14px">La mesa sigue existiendo para los demás; puedes volver con el código ${m.id}.</p>
    ${isOwner
      ? `<button class="btn danger block" data-del>🗑 Eliminar mesa para todos</button>
         <p class="muted small" style="margin:6px 2px 0">Se borra todo (ítems, cuentas y transferencias) para todas las personas. No se puede deshacer.</p>`
      : `<p class="muted small" style="margin:0 2px">Solo ${owner ? esc(owner.name) : 'quien creó la mesa'} puede eliminarla para todos. Igual se borra sola a los 14 días.</p>`}`, (sh) => {
    $('[data-r]', sh).onclick = () => handlers['rename-mesa']();
    $('[data-s]', sh).onclick = () => openShare();
    $('[data-leave]', sh).onclick = () => {
      forgetMesa(m.id);
      clearInterval(S.timer);
      closeModal();
      history.pushState(null, '', '/');
      renderHome();
      toast('Quitaste la mesa de este celular');
    };
    $('[data-del]', sh)?.addEventListener('click', async () => {
      if (!confirm(`¿Eliminar "${m.title}" para todos? Esto no se puede deshacer.`)) return;
      try {
        const r = await fetch(`/api/mesa?id=${m.id}&pid=${encodeURIComponent(S.pid)}`, { method: 'DELETE' });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'No se pudo eliminar');
        forgetMesa(m.id);
        clearInterval(S.timer);
        closeModal();
        history.pushState(null, '', '/');
        renderHome();
        toast('Mesa eliminada');
      } catch (e) { toast(e.message); }
    });
  });
}

function summaryText() {
  const m = S.mesa, c = compute(m);
  const lines = [`🧾 *${m.title}* — Cuentas Claras`, `Total: ${fmt(c.grandTotal)}${m.tipPct ? ` (incluye propina ${m.tipPct}%)` : ''}`, ''];
  c.persons.forEach((p) => lines.push(`• ${p.name}: ${fmt(p.total)}`));
  if (c.transfers.length) {
    lines.push('', '💸 *Transferencias*');
    c.transfers.forEach((t) => lines.push(`${person(t.from).name} → ${person(t.to).name}: ${fmt(t.amount)}${m.settled[`${t.from}>${t.to}`] === t.amount ? ' ✅' : ''}`));
    const recv = [...new Set(c.transfers.map((t) => t.to))].map(person).filter((p) => p.bank);
    recv.forEach((p) => lines.push('', `Datos de ${p.name}:`, p.bank));
  }
  lines.push('', `Detalle completo: ${mesaUrl(m.id)}`);
  return lines.join('\n');
}

// ---------------- eventos ----------------
const handlers = {
  tab: (t) => { S.tab = t.dataset.tab; render(); window.scrollTo(0, 0); },
  filter: (t) => { S.filter = t.dataset.f; render(); },
  claim: (t) => dispatch({ type: 'toggleClaim', iid: t.dataset.id, pid: S.pid }),
  'edit-item': (t) => openItemEditor(S.mesa.items.find((i) => i.id === t.dataset.id)),
  'add-item': () => openItemEditor(null),
  scan: (t) => openScan(t.dataset.kind),
  share: () => openShare(),
  person: (t) => openPerson(t.dataset.id),
  'mesa-menu': () => openMesaMenu(),
  'split-free': () => {
    const free = compute(S.mesa).unassignedItems;
    if (!free.length) return;
    if (!confirm(`¿Dividir ${free.length} ítem(s) sin marcar entre las ${S.mesa.people.length} personas de la mesa?`)) return;
    dispatch({ type: 'bulkClaims', iids: free.map((i) => i.id), pids: S.mesa.people.map((p) => p.id) });
    toast('Dividido entre todos');
  },
  'see-free': () => { S.tab = 'consumo'; S.filter = 'libre'; render(); window.scrollTo(0, 0); },
  'rename-mesa': async () => {
    const t = await askText({ title: 'Nombre de la mesa', label: 'Nombre', value: S.mesa.title });
    if (t?.trim()) dispatch({ type: 'setTitle', title: t });
  },
  order: (t) => {
    const d = S.mesa.menu.find((x) => x.id === t.dataset.id);
    dispatch({ type: 'addItems', items: [{ id: uid(), name: d.name, price: d.price, claims: [S.pid] }] });
    toast(`Agregado: ${d.name}`);
  },
  'order-shared': (t) => {
    const d = S.mesa.menu.find((x) => x.id === t.dataset.id);
    const sh = modal(`<h2>${esc(d.name)} · ${fmt(d.price)}</h2>
      <div class="muted small" style="margin-bottom:6px">¿Para quién es? Si eliges a varios, se divide en partes iguales.</div>
      ${peoplePicker([S.pid])}
      <button class="btn accent block" data-ok>Agregar</button>`);
    const picked = bindPicker(sh);
    $('[data-ok]', sh).onclick = () => {
      closeModal();
      dispatch({ type: 'addItems', items: [{ id: uid(), name: d.name, price: d.price, claims: picked() }] });
    };
  },
  tip: (t) => dispatch({ type: 'setTip', pct: Number(t.dataset.v) }),
  'tip-custom': async () => {
    const v = await askText({ title: 'Propina', label: 'Porcentaje (%)', value: S.mesa.tipPct, inputmode: 'decimal' });
    if (v != null && v !== '') dispatch({ type: 'setTip', pct: parseFloat(String(v).replace(',', '.')) || 0 });
  },
  'receipt-total': async () => {
    const v = await askText({ title: 'Total de la boleta', label: 'Consumo según la boleta, SIN propina', value: S.mesa.receiptTotal ?? '', inputmode: 'numeric', placeholder: '$0' });
    if (v != null) dispatch({ type: 'setReceiptTotal', amount: v.trim() === '' ? null : parseMoney(v) });
  },
  discount: async () => {
    const v = await askText({ title: 'Descuento general', label: 'Monto en pesos (se reparte proporcional a lo que consumió cada uno)', value: S.mesa.discount || '', inputmode: 'numeric', placeholder: '$0' });
    if (v != null) dispatch({ type: 'setDiscount', amount: parseMoney(v) || 0 });
  },
  settle: (t) => dispatch({ type: 'markSettled', key: t.dataset.key, amount: t.dataset.done === '1' ? null : Number(t.dataset.amt) }),
  'copy-bank': (t) => copy(person(t.dataset.id).bank, 'Datos copiados'),
  'save-bank': () => {
    const v = $('[data-act=bank]').value;
    $('[data-act=bank]').blur();
    dispatch({ type: 'setBank', pid: S.pid, bank: v });
    toast('Datos guardados');
  },
  'share-summary': () => {
    const text = summaryText();
    if (window.CuentasClarasAndroid) window.CuentasClarasAndroid.share(text);
    else if (navigator.share) navigator.share({ text }).catch(() => copy(text, 'Resumen copiado'));
    else copy(text, 'Resumen copiado');
  },
};

app.addEventListener('click', (e) => {
  const t = e.target.closest('[data-act]');
  if (!t || t.tagName === 'SELECT' || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
  handlers[t.dataset.act]?.(t, e);
});
app.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.act === 'payer') {
    const pid = t.value;
    if (pid === 'custom') dispatch({ type: 'setPayer', pid: 'custom', payments: S.mesa.payments });
    else dispatch({ type: 'setPayer', pid: pid || null });
    t.blur();
  }
  if (t.dataset.act === 'pay-amt') {
    const payments = { ...S.mesa.payments, [t.dataset.id]: parseMoney(t.value) || 0 };
    t.blur();
    dispatch({ type: 'setPayer', pid: 'custom', payments });
  }
});
app.addEventListener('input', (e) => {
  if (e.target.dataset.act === 'menu-search') {
    const q = e.target.value.toLowerCase().trim();
    $$('.dish').forEach((d) => (d.style.display = !q || d.dataset.name.includes(q) ? '' : 'none'));
    $$('.cat-block').forEach((b) => (b.style.display = $$('.dish', b).some((d) => d.style.display !== 'none') ? '' : 'none'));
  }
});

// ---------------- pantallas de entrada ----------------
// ---------- instalar la app ----------
const APK_URL = 'https://github.com/YuyiGG/cuentas-claras/releases/latest/download/cuentas-claras.apk';
let deferredInstall = null;
const inApk = /CuentasClarasApp/.test(navigator.userAgent);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); deferredInstall = e;
  const busy = /INPUT|TEXTAREA/.test(document.activeElement?.tagName || '');
  if (!S.mesa && !busy && !new URLSearchParams(location.search).get('m')) renderHome();
});
if ('serviceWorker' in navigator && !inApk) navigator.serviceWorker.register('/sw.js').catch(() => {});

function installCard() {
  if (inApk || standalone()) return '';
  const ua = navigator.userAgent;
  const android = /Android/i.test(ua);
  const ios = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (store.get('cc:hideInstall')) return '';
  return `<section class="card install">
    <div class="row" style="align-items:flex-start"><img src="icon-192.png" alt="" width="44" height="44" style="border-radius:11px">
      <div class="grow"><h3 style="margin:0 0 2px">Ten Cuentas Claras a mano</h3>
      <p class="muted small" style="margin:0">Quien no la instale igual puede usarla desde este link, sin descargar nada.</p></div>
      <button class="x-btn" data-hide-install aria-label="Ocultar">×</button></div>
    <div class="spacer"></div>
    ${android ? `<a class="btn accent block" href="${APK_URL}">📲 Descargar app para Android (APK)</a>` : ''}
    ${deferredInstall ? `<button class="btn ${android ? 'ghost' : 'accent'} block" style="margin-top:8px" data-install>➕ Agregar a la pantalla de inicio</button>` : ''}
    ${ios ? '<p class="small" style="margin:4px 0 0;color:var(--ink-2)">En iPhone: toca <b>Compartir</b> <span style="font-size:15px">⎋</span> y luego <b>"Agregar a inicio"</b>.</p>' : ''}
    ${!android && !ios && !deferredInstall ? `<p class="small" style="margin:0;color:var(--ink-2)">¿Tienes Android? <a href="${APK_URL}">Descarga la APK</a>, o abre esta página en tu celular.</p>` : ''}
  </section>`;
}

function renderHome(error) {
  clearInterval(S.timer);
  S.mesa = null;
  const recent = store.get('cc:recent', []);
  const name = store.get('cc:name', '');
  app.innerHTML = `<div class="wrap">
    <section class="hero">
      <div class="logo"><img src="icon.svg" alt="">Cuentas Claras</div>
      <h1>Dividir la cuenta <em>sin sacar la calculadora.</em></h1>
      <p>Foto a la boleta (o a la carta), cada uno marca lo suyo desde su celular y la app dice quién le transfiere cuánto a quién. Con el detalle a la vista para que nadie desconfíe.</p>
    </section>
    ${error ? `<div class="notice warn" style="margin-bottom:14px">${esc(error)}</div>` : ''}
    <form class="card" data-create>
      <h2>Nueva mesa</h2>
      <label class="field"><span>Tu nombre</span><input name="name" value="${esc(name)}" placeholder="Ej: Cata" required maxlength="30" autocomplete="given-name" /></label>
      <label class="field"><span>Nombre de la mesa (opcional)</span><input name="title" placeholder="Ej: Cumple del Nico" maxlength="60" /></label>
      <div class="choice">
        <label><input type="radio" name="mode" value="receipt" checked><span class="emo">🧾</span><b>Ya llegó la boleta</b><small>Foto a la boleta y cada uno marca lo suyo</small></label>
        <label><input type="radio" name="mode" value="menu"><span class="emo">📖</span><b>Recién vamos a pedir</b><small>Foto a la carta y vamos sumando en vivo</small></label>
      </div>
      <button class="btn accent block">Crear mesa</button>
    </form>
    <form class="card" data-join>
      <h2>Unirme a una mesa</h2>
      <div class="row"><input name="code" class="code-input grow" placeholder="CÓDIGO" maxlength="6" autocomplete="off" required /><button class="btn">Entrar</button></div>
    </form>
    ${installCard()}
    ${recent.length ? `<section class="card recent"><h3>Mesas recientes</h3>${recent.map((r) => `<div class="recent-row"><a href="/?m=${r.id}"><span>${esc(r.title)}</span><span class="mono muted">${r.id}</span></a><button class="x-btn" data-forget="${r.id}" aria-label="Quitar ${esc(r.title)} de recientes">×</button></div>`).join('')}</section>` : ''}
    <p class="muted small" style="text-align:center;padding:10px 0 40px">Cuentas claras conservan la amistad 🤝</p>
  </div>`;

  $('[data-create]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = $('button.accent', f);
    btn.disabled = true;
    btn.textContent = 'Creando…';
    const pid = uid();
    store.set('cc:name', f.name.value.trim());
    try {
      const { mesa } = await api('/api/mesa', { create: { title: f.title.value || `Mesa de ${f.name.value.trim()}`, mode: f.mode.value, pid, name: f.name.value } });
      store.set(`cc:pid:${mesa.id}`, pid);
      history.pushState(null, '', `/?m=${mesa.id}`);
      enterMesa(mesa, pid);
      if (mesa.mode === 'menu') { S.tab = 'carta'; render(); openShare(); }
      else openScan('receipt');
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
      btn.textContent = 'Crear mesa';
    }
  });
  $('[data-install]')?.addEventListener('click', async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    await deferredInstall.userChoice.catch(() => {});
    deferredInstall = null;
    renderHome();
  });
  $('[data-hide-install]')?.addEventListener('click', () => { store.set('cc:hideInstall', true); renderHome(); });
  $$('[data-forget]').forEach((b) => b.addEventListener('click', () => { forgetMesa(b.dataset.forget); renderHome(); toast('Quitada de recientes'); }));
  $('[data-join]').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = e.target.code.value.trim().toUpperCase();
    history.pushState(null, '', `/?m=${code}`);
    openMesa(code);
  });
}

function enterMesa(mesa, pid) {
  S.mesa = mesa;
  S.pid = pid;
  rememberMesa(mesa);
  S.tab = mesa.mode === 'menu' && !mesa.items.length ? 'carta' : 'consumo';
  render();
  startPolling();
}

function renderJoin() {
  clearInterval(S.timer);
  const m = S.mesa;
  const name = store.get('cc:name', '');
  app.innerHTML = `<div class="wrap">
    <section class="hero" style="padding-bottom:10px">
      <div class="logo"><img src="icon.svg" alt="">Cuentas Claras</div>
      <h1 style="font-size:34px">${esc(m.title)}</h1>
      <p>Mesa <span class="mono">${m.id}</span> · ${m.people.length} persona${m.people.length === 1 ? '' : 's'}</p>
    </section>
    <form class="card" data-new>
      <h2>¿Cómo te llamas?</h2>
      <label class="field"><input name="name" value="${esc(name)}" placeholder="Tu nombre" required maxlength="30" autocomplete="given-name" /></label>
      <button class="btn accent block">Entrar a la mesa</button>
    </form>
    ${m.people.length ? `<section class="card">
      <h3>¿Ya estás en la mesa? (por ejemplo, desde otro celular)</h3>
      <div class="pick">${m.people.map((p) => `<button data-me="${p.id}">${av(p)}Soy ${esc(p.name)}</button>`).join('')}</div>
    </section>` : ''}
    <p style="text-align:center"><a href="/" class="muted small">Volver al inicio</a></p>
  </div>`;
  $('[data-new]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const n = e.target.name.value.trim();
    const pid = uid();
    store.set('cc:name', n);
    try {
      const { mesa } = await api('/api/mesa', { id: m.id, action: { type: 'join', pid, name: n, by: pid } });
      store.set(`cc:pid:${m.id}`, pid);
      enterMesa(mesa, pid);
      toast(`¡Bienvenido/a, ${n}!`);
    } catch (err) { toast(err.message); }
  });
  $$('[data-me]').forEach((b) => b.addEventListener('click', () => {
    store.set(`cc:pid:${m.id}`, b.dataset.me);
    enterMesa(m, b.dataset.me);
  }));
}

async function openMesa(id) {
  app.innerHTML = '<div class="boot">Abriendo mesa…</div>';
  try {
    const { mesa } = await api(`/api/mesa?id=${encodeURIComponent(id)}`);
    S.mesa = mesa;
    const pid = store.get(`cc:pid:${id}`);
    if (pid && mesa.people.some((p) => p.id === pid)) enterMesa(mesa, pid);
    else renderJoin();
  } catch (e) {
    history.replaceState(null, '', '/');
    renderHome(e.message);
  }
}

function route() {
  closeModal();
  const m = new URLSearchParams(location.search).get('m');
  if (m) openMesa(m.toUpperCase());
  else renderHome();
}
window.addEventListener('popstate', route);
route();
