// Cálculo de cuánto le toca a cada uno y quién le transfiere a quién.

export const fmt = (n) => {
  const r = Math.round(Number(n) || 0);
  return (r < 0 ? '-$' : '$') + Math.abs(r).toLocaleString('es-CL');
};

// Redondea a pesos enteros sin que se pierda ni sobre un peso:
// la suma de las partes siempre es exactamente `target`.
export function roundToTarget(values, target) {
  const out = values.map(Math.floor);
  let rem = target - out.reduce((a, b) => a + b, 0);
  const order = values
    .map((v, i) => [v - Math.floor(v), i])
    .sort((a, b) => b[0] - a[0]);
  for (let k = 0; rem > 0 && order.length; k = (k + 1) % order.length, rem--) out[order[k][1]]++;
  for (let k = order.length - 1; rem < 0 && order.length; k = (k - 1 + order.length) % order.length, rem++) out[order[k][1]]--;
  return out;
}

// Mínimo de transferencias: los que deben le pagan a los que pusieron de más.
export function settle(balances) {
  const cred = balances.filter((b) => b.bal > 0).map((b) => ({ ...b })).sort((a, b) => b.bal - a.bal);
  const debt = balances.filter((b) => b.bal < 0).map((b) => ({ ...b, bal: -b.bal })).sort((a, b) => b.bal - a.bal);
  const out = [];
  let i = 0, j = 0;
  while (i < debt.length && j < cred.length) {
    const amt = Math.min(debt[i].bal, cred[j].bal);
    if (amt > 0) out.push({ from: debt[i].id, to: cred[j].id, amount: amt });
    debt[i].bal -= amt;
    cred[j].bal -= amt;
    if (debt[i].bal <= 0) i++;
    if (cred[j].bal <= 0) j++;
  }
  return out;
}

export function compute(s) {
  const ids = new Set(s.people.map((p) => p.id));
  const per = Object.fromEntries(s.people.map((p) => [p.id, { base: 0, lines: [] }]));
  let subtotal = 0, unassigned = 0;
  const unassignedItems = [];

  for (const it of s.items) {
    subtotal += it.price;
    const c = it.claims.filter((x) => ids.has(x));
    if (!c.length) {
      unassigned += it.price;
      unassignedItems.push(it);
      continue;
    }
    const share = it.price / c.length;
    for (const pid of c) {
      per[pid].base += share;
      per[pid].lines.push({ id: it.id, name: it.name, price: it.price, n: c.length, share });
    }
  }

  const t = (Number(s.tipPct) || 0) / 100;
  const discount = Math.min(Math.max(Number(s.discount) || 0, 0), Math.max(subtotal, 0));
  const dRate = subtotal > 0 ? discount / subtotal : 0;

  const exact = s.people.map((p) => {
    const b = per[p.id].base;
    const d = b * dRate;
    const tip = (b - d) * t;
    return { b, d, tip, total: b - d + tip };
  });

  const net = subtotal - discount;
  const grandTotal = Math.round(net * (1 + t));
  const tipAmount = grandTotal - Math.round(net);
  const allAssigned = Math.abs(unassigned) < 0.5;
  const target = allAssigned ? grandTotal : Math.round(exact.reduce((a, e) => a + e.total, 0));
  const rounded = roundToTarget(exact.map((e) => e.total), target);

  const persons = s.people.map((p, i) => ({
    ...p,
    consumo: exact[i].b,
    descuento: exact[i].d,
    propina: exact[i].tip,
    total: rounded[i],
    lines: per[p.id].lines,
  }));

  const paid = {};
  if (s.payer === 'custom') {
    for (const [k, v] of Object.entries(s.payments || {})) if (ids.has(k)) paid[k] = Math.round(v);
  } else if (s.payer && ids.has(s.payer)) {
    paid[s.payer] = grandTotal;
  }
  const totalPaid = Object.values(paid).reduce((a, b) => a + b, 0);
  const transfers = s.payer
    ? settle(persons.map((p) => ({ id: p.id, bal: (paid[p.id] || 0) - p.total })))
    : [];

  return {
    subtotal, discount, net, tipPct: s.tipPct, tipAmount, grandTotal,
    unassigned, unassignedItems, allAssigned, persons,
    sumOwed: rounded.reduce((a, b) => a + b, 0),
    paid, totalPaid, transfers,
  };
}
