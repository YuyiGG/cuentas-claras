import { readFileSync } from 'node:fs';
globalThis.window = {};
const { parseText } = await import('../public/ocr.js');
const show = (t, r) => { const sum = r.items.reduce((a, i) => a + i.total, 0) - r.discount; console.log(`\n== ${t}: ${r.items.length} ítems, suma ${sum}, subtotal ${r.subtotal}, total ${r.total}, artículos ${r.itemsCount}, lugar ${r.place}`); r.items.forEach((i) => console.log(`  ${i.qty}× ${i.name} = ${i.total}`)); return sum; };
const clean = `SUC: AV. LOS TOROS #5441
PUENTE ALTO - SANTIAGO
RUT: 76.134.941-4
Bol. Electronica: 002720102747 Caja: 0018
Fecha: 26/12/2026 Hora: 20:35:18
CODIGO: 7801610350850
2X2.750 GAS COLA2.5L $ 5.500
RF Lleve N x $ -1.500
CODIGO: 7802420002182
2X2.000 PRU RUS SAL $ 4.000
CODIGO: 7804659651629
3X3.890 NOTSALCHICHX $ 11.670
7801916039879 LONG 400G $ 4.390
2030300000002 PALTA HASS $ 9.970
x 1.585 KG
7802000022241 DORI Q 300G $ 2.690
CODIGO: 7803468001427
4X2.250 HOT DOG XL $ 9.000
7801965402617 SALCHICH AVE $ 4.350
0000090474507 RB ZERO $ 1.750
SUBTOTAL 51.820
TOTAL AFECTO $ 43.546
TOTAL EXENTO $ 0
TOTAL IVA(19.0%)$ 8.274
TOTAL $ 51.820
52.000
EFECTIVO
VUELTO 180
TOTAL NUMERO DE ARTIC VEND = 16
** MI CLUB **
Laura Vargas
RUT CLIENTE MI CLUB: *****4492
ACUMULACION MI CLUB $ 415
TOTAL ACUMULADO $ 4365 *`;
const a = show('Lider (texto limpio)', parseText(clean, 'receipt'));
console.assert(a === 51820, 'Lider limpio debe sumar 51820');
show('Lider (lectura real de la foto, con ruido)', parseText(readFileSync(new URL('./lider-ocr.txt', import.meta.url), 'utf8'), 'receipt'));
const resto = `RESTAURANT EL ROTO
2 PISCO SOUR        5.990   11.980
1 TABLA DE QUESOS          14.990
SCHOP KUNSTMANN             4.500
1 x LOMO A LO POBRE   $ 12.990
AGUA MINERAL                 2.200
SUBTOTAL                    46.660
PROPINA SUGERIDA 10%         4.666
TOTAL                       51.326`;
const b = show('Restaurante', parseText(resto, 'receipt'));
console.assert(b === 46660, 'restaurante debe sumar 46660');
