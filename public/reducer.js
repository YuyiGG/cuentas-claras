// Lógica de cambios de la mesa. La usa el servidor (fuente de verdad)
// y el navegador (para que los toques se vean al instante).

export const COLORS = ['#F4B6A6', '#A8D8C2', '#C7B9F2', '#F1DA9A', '#A9C9F0', '#F2B8D2', '#BCD9A0', '#F6C8A0', '#A6D7E3', '#DCC7A8', '#B9BEF4', '#E8AEB0'];

const MAX_PEOPLE = 40;
const MAX_ITEMS = 400;
const MAX_MENU = 500;
const ID_RE = /^[a-z0-9]{4,16}$/i;

export class ActionError extends Error {}

const str = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const money = (x) => {
  const n = Number(x);
  if (!Number.isFinite(n) || Math.abs(n) > 1e9) return 0;
  return Math.round(n * 100) / 100;
};
const okId = (id) => {
  if (!ID_RE.test(String(id || ''))) throw new ActionError('id inválido');
  return String(id);
};

export function newMesa({ id, title, mode, now }) {
  return {
    id,
    v: 0,
    title: str(title, 60) || 'Mesa',
    mode: mode === 'menu' ? 'menu' : 'receipt',
    createdAt: now,
    people: [],
    items: [],
    menu: [],
    tipPct: 10,
    discount: 0,
    receiptTotal: null,
    payer: null, // id de persona, 'custom' o null
    payments: {}, // { pid: monto } cuando payer === 'custom'
    settled: {}, // { "from>to": monto marcado como pagado }
    log: [],
  };
}

function cleanItem(raw, s) {
  const ids = new Set(s.people.map((p) => p.id));
  return {
    id: okId(raw.id),
    name: str(raw.name, 80) || 'Ítem',
    price: money(raw.price),
    claims: Array.isArray(raw.claims) ? [...new Set(raw.claims.filter((x) => ids.has(x)))] : [],
  };
}

export function applyAction(prev, a, now = Date.now()) {
  const s = structuredClone(prev);
  if (!a || typeof a !== 'object') throw new ActionError('acción vacía');
  const P = (id) => s.people.find((p) => p.id === id);
  const I = (id) => s.items.find((i) => i.id === id);
  const who = P(a.by)?.name || 'Alguien';
  const log = (msg) => {
    s.log.unshift({ t: now, msg: str(msg, 160) });
    s.log = s.log.slice(0, 100);
  };

  switch (a.type) {
    case 'join': {
      const id = okId(a.pid);
      if (P(id)) break;
      if (s.people.length >= MAX_PEOPLE) throw new ActionError('La mesa está llena');
      const name = str(a.name, 30);
      if (!name) throw new ActionError('Falta el nombre');
      s.people.push({ id, name, color: COLORS[s.people.length % COLORS.length], bank: '' });
      log(a.by && a.by !== id ? `${who} agregó a ${name}` : `${name} se unió a la mesa`);
      break;
    }
    case 'rename': {
      const p = P(a.pid);
      const name = str(a.name, 30);
      if (!p || !name) break;
      log(`${p.name} ahora se llama ${name}`);
      p.name = name;
      break;
    }
    case 'setBank': {
      const p = P(a.pid);
      if (!p) break;
      p.bank = String(a.bank ?? '').slice(0, 400).trim();
      log(`${p.name} actualizó sus datos de transferencia`);
      break;
    }
    case 'removePerson': {
      const p = P(a.pid);
      if (!p) break;
      s.people = s.people.filter((x) => x.id !== p.id);
      s.items.forEach((i) => (i.claims = i.claims.filter((c) => c !== p.id)));
      if (s.payer === p.id) s.payer = null;
      delete s.payments[p.id];
      log(`${who} sacó a ${p.name} de la mesa`);
      break;
    }
    case 'setTitle': {
      const t = str(a.title, 60);
      if (t) { s.title = t; log(`${who} renombró la mesa a "${t}"`); }
      break;
    }
    case 'addItems':
    case 'replaceItems': {
      const list = (Array.isArray(a.items) ? a.items : []).map((r) => cleanItem(r, s));
      if (a.type === 'replaceItems') s.items = [];
      if (s.items.length + list.length > MAX_ITEMS) throw new ActionError('Demasiados ítems');
      s.items.push(...list.filter((x) => !I(x.id)));
      if (list.length === 1) {
        const it = list[0];
        const names = it.claims.map((c) => P(c)?.name).filter(Boolean);
        log(`${who} agregó ${it.name}${names.length ? ` (${names.join(', ')})` : ''}`);
      } else {
        log(`${who} ${a.type === 'replaceItems' ? 'cargó' : 'agregó'} ${list.length} ítems${a.source ? ` desde ${a.source}` : ''}`);
      }
      break;
    }
    case 'editItem': {
      const it = I(a.iid);
      if (!it) break;
      const changes = [];
      if (a.name != null) {
        const n = str(a.name, 80);
        if (n && n !== it.name) { changes.push(`nombre "${it.name}" → "${n}"`); it.name = n; }
      }
      if (a.price != null) {
        const p = money(a.price);
        if (p !== it.price) { changes.push(`precio de ${it.name}: ${it.price} → ${p}`); it.price = p; }
      }
      if (changes.length) log(`${who} cambió ${changes.join(' y ')}`);
      break;
    }
    case 'deleteItem': {
      const it = I(a.iid);
      if (!it) break;
      s.items = s.items.filter((x) => x.id !== it.id);
      log(`${who} eliminó ${it.name}`);
      break;
    }
    case 'toggleClaim': {
      const it = I(a.iid);
      const p = P(a.pid);
      if (!it || !p) break;
      if (it.claims.includes(p.id)) {
        it.claims = it.claims.filter((c) => c !== p.id);
        log(p.id === a.by ? `${p.name} desmarcó ${it.name}` : `${who} desmarcó a ${p.name} de ${it.name}`);
      } else {
        it.claims.push(p.id);
        log(p.id === a.by ? `${p.name} marcó ${it.name}` : `${who} marcó a ${p.name} en ${it.name}`);
      }
      break;
    }
    case 'setClaims': {
      const it = I(a.iid);
      if (!it) break;
      const ids = new Set(s.people.map((p) => p.id));
      it.claims = [...new Set((a.pids || []).filter((x) => ids.has(x)))];
      const names = it.claims.map((c) => P(c).name);
      log(`${who} asignó ${it.name} a ${names.length ? names.join(', ') : 'nadie'}`);
      break;
    }
    case 'bulkClaims': {
      const ids = new Set(s.people.map((p) => p.id));
      const pids = [...new Set((a.pids || []).filter((x) => ids.has(x)))];
      const set = new Set(a.iids || []);
      let n = 0;
      for (const it of s.items) if (set.has(it.id)) { it.claims = [...pids]; n++; }
      if (n) log(`${who} dividió ${n} ítem${n === 1 ? '' : 's'} entre ${pids.length === s.people.length ? 'todos' : pids.map((x) => P(x).name).join(', ')}`);
      break;
    }
    case 'setMenu': {
      const list = (Array.isArray(a.menu) ? a.menu : []).slice(0, MAX_MENU).map((m) => ({
        id: okId(m.id),
        name: str(m.name, 80) || 'Plato',
        price: money(m.price),
        cat: str(m.cat, 40),
        desc: str(m.desc, 140),
      }));
      s.menu = a.append ? [...s.menu, ...list].slice(0, MAX_MENU) : list;
      log(`${who} cargó la carta (${list.length} platos)`);
      break;
    }
    case 'setTip': {
      const t = Math.max(0, Math.min(100, Number(a.pct) || 0));
      s.tipPct = Math.round(t * 10) / 10;
      log(`${who} puso la propina en ${s.tipPct}%`);
      break;
    }
    case 'setDiscount': {
      s.discount = Math.max(0, money(a.amount));
      log(`${who} puso un descuento general de ${s.discount}`);
      break;
    }
    case 'setReceiptTotal': {
      const v = a.amount === null || a.amount === '' ? null : Math.max(0, money(a.amount));
      s.receiptTotal = v;
      if (v != null) log(`${who} anotó que la boleta dice ${v}`);
      break;
    }
    case 'setPayer': {
      if (a.pid === 'custom') {
        s.payer = 'custom';
        const ids = new Set(s.people.map((p) => p.id));
        const pay = {};
        for (const [k, v] of Object.entries(a.payments || {})) {
          const m = Math.max(0, money(v));
          if (ids.has(k) && m > 0) pay[k] = m;
        }
        s.payments = pay;
        log(`${who} anotó que pagaron varios`);
      } else if (a.pid && P(a.pid)) {
        s.payer = a.pid;
        log(`${who} anotó que pagó ${P(a.pid).name}`);
      } else {
        s.payer = null;
      }
      break;
    }
    case 'markSettled': {
      const [f, t] = String(a.key || '').split('>');
      if (!P(f) || !P(t)) break;
      if (a.amount == null) {
        delete s.settled[a.key];
        log(`${who} desmarcó el pago de ${P(f).name} a ${P(t).name}`);
      } else {
        s.settled[a.key] = money(a.amount);
        log(`${who} marcó que ${P(f).name} le pagó a ${P(t).name}`);
      }
      break;
    }
    default:
      throw new ActionError('acción desconocida');
  }
  return s;
}
