import assert from 'node:assert/strict';
import { newMesa, applyAction } from '../public/reducer.js';
import { compute, roundToTarget } from '../public/calc.js';

let m = newMesa({ id: 'ABC123', title: 'Test', mode: 'receipt', now: 0 });
for (const [pid, name] of [['aaaa1', 'Ana'], ['bbbb2', 'Beto'], ['cccc3', 'Cata']]) m = applyAction(m, { type: 'join', pid, name });
m = applyAction(m, { type: 'addItems', by: 'aaaa1', items: [
  { id: 'it001', name: 'Pisco Sour', price: 5990, claims: ['aaaa1'] },
  { id: 'it002', name: 'Tabla', price: 14990, claims: ['aaaa1', 'bbbb2', 'cccc3'] },
  { id: 'it003', name: 'Schop', price: 4500, claims: ['bbbb2'] },
  { id: 'it004', name: 'Lomo', price: 12990, claims: ['cccc3'] },
] });

let c = compute(m);
assert.equal(c.subtotal, 38470);
assert.equal(c.grandTotal, Math.round(38470 * 1.1));
assert.equal(c.sumOwed, c.grandTotal, 'la suma de las partes debe ser exactamente el total');
assert.equal(c.transfers.length, 0, 'sin pagador no hay transferencias');

m = applyAction(m, { type: 'setPayer', pid: 'aaaa1' });
c = compute(m);
const owedToAna = c.transfers.filter((t) => t.to === 'aaaa1').reduce((a, t) => a + t.amount, 0);
const ana = c.persons.find((p) => p.id === 'aaaa1');
assert.equal(owedToAna, c.grandTotal - ana.total, 'Ana recibe todo menos lo suyo');
assert.equal(c.transfers.length, 2);

// pagaron varios
m = applyAction(m, { type: 'setPayer', pid: 'custom', payments: { aaaa1: 20000, bbbb2: c.grandTotal - 20000 } });
c = compute(m);
const bal = Object.fromEntries(c.persons.map((p) => [p.id, (c.paid[p.id] || 0) - p.total]));
for (const t of c.transfers) { bal[t.from] += t.amount; bal[t.to] -= t.amount; }
Object.values(bal).forEach((b) => assert.equal(b, 0, 'después de transferir todos quedan en cero'));

// descuento + ítem sin asignar
m = applyAction(m, { type: 'setDiscount', amount: 3000 });
m = applyAction(m, { type: 'addItems', items: [{ id: 'it005', name: 'Agua', price: 2000 }] });
c = compute(m);
assert.equal(c.unassigned, 2000);
assert.ok(!c.allAssigned);

// redondeo
assert.deepEqual(roundToTarget([3.33, 3.33, 3.34], 10).reduce((a, b) => a + b), 10);
assert.deepEqual(roundToTarget([1.5, 1.5], 2), [1, 1]);

// sacar persona deja sus ítems sin asignar
m = applyAction(m, { type: 'removePerson', pid: 'cccc3' });
assert.ok(!m.items.find((i) => i.id === 'it004').claims.length);

console.log('✓ todas las pruebas de cálculo pasaron');
