// Lector propio de boletas y cartas que corre en el teléfono, sin ninguna API.
// Usa Tesseract (reconocimiento de texto open source, en WebAssembly) y luego
// interpreta las líneas con reglas pensadas para boletas y cartas chilenas.

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
let loading = null;
let workerPromise = null;

function loadScript() {
  if (window.Tesseract) return Promise.resolve();
  loading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = TESSERACT_URL;
    s.onload = resolve;
    s.onerror = () => { loading = null; reject(new Error('No se pudo descargar el lector (revisa tu conexión)')); };
    document.head.appendChild(s);
  });
  return loading;
}

let progressCb = () => {};
async function getWorker() {
  await loadScript();
  workerPromise ||= window.Tesseract.createWorker('spa', 1, {
    logger: (m) => progressCb(m),
  }).catch((e) => { workerPromise = null; throw e; });
  return workerPromise;
}

// Escala de grises + más contraste: mejora mucho la lectura de boletas térmicas.
function prepare(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const target = 2000;
      const k = Math.min(2.5, target / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * k);
      cv.height = Math.round(img.height * k);
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      const d = ctx.getImageData(0, 0, cv.width, cv.height);
      const px = d.data;
      const hist = new Uint32Array(256);
      for (let i = 0; i < px.length; i += 4) {
        const g = (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) | 0;
        px[i] = g;
        hist[g]++;
      }
      // estirar contraste usando percentiles 2% y 98%
      const total = px.length / 4;
      let lo = 0, hi = 255, acc = 0;
      for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.02) { lo = v; break; } }
      acc = 0;
      for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.02) { hi = v; break; } }
      const range = Math.max(1, hi - lo);
      for (let i = 0; i < px.length; i += 4) {
        const v = Math.max(0, Math.min(255, ((px[i] - lo) * 255) / range));
        px[i] = px[i + 1] = px[i + 2] = v;
      }
      ctx.putImageData(d, 0, 0);
      resolve(cv);
    };
    img.onerror = () => reject(new Error('No se pudo leer la imagen'));
    img.src = dataUrl;
  });
}

// ----------------- interpretación del texto -----------------

const SKIP = /\b(sub\s*-?\s*total|total|propina|servicio|sugerid|iva|neto|exento|efectivo|vuelto|cambio|tarjeta|d[eé]bito|cr[eé]dito|redcompra|transbank|webpay|pago|boleta|factura|rut|r\.u\.t|giro|fecha|hora|mesa|garz[oó]n|mozo|cajer|folio|n[°º]|ticket|gracias|direcci|fono|tel[eé]f|www|\.cl\b|comuna|santiago|timbre|sii|res\.|cuenta|personas|cubiertos|descuento|dcto|saldo|caja|vendedor|cliente|club|acumul|beneficio|puntos|verifica|afecto|exento|redondeo|donaci|art[ií]c|suc|sucursal|caja|electr[oó]nica|c[oó]digo)\b/i;
const DISCOUNT = /(^|\s)-\s*\$?\s?\d|\b(dcto|desc(uento)?|ahorro|oferta|promo|rebaja|lleve|cupon|cup[oó]n)\b/i;
const WEIGHT_LINE = /^\W*[a-z]{0,2}\s*x?\s*\d+[.,]\d{1,3}\s*(kg|kgs|kilos?|gr)\b/i;
const SUPER = /\b(lider|l[ií]der|jumbo|unimarc|tottus|santa isabel|acuenta|mi club|art[ií]c|c[oó]digo|kg|supermercado|express)\b/i;

const LETTER = /[A-Za-zÁÉÍÓÚÑáéíóúñÜü]/;

// Convierte "12.990", "12,990", "$ 12 990", "12990" a número. Devuelve NaN si no parece precio.
export function toPrice(raw) {
  let s = String(raw).replace(/[$\s]/g, '').replace(/;/g, '.');
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
  else s = s.replace(/[.,]\d{1,2}$/, '').replace(/[.,]/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

const PRICE_RE = /(?<![\d.,;])\$?\s?(\d{1,3}(?:[.,;]\d{3})+|[1-9]\d{2,5})(?:[.,]\d{2})?(?![\d.,;])(?!\s?(?:k?g|grs?|ml|cc|lts?|l|un|cm|mm|kilos?)\b)/gi;

function cleanName(s) {
  return s
    .replace(/[.·•_…\-–—=*|:]{2,}/g, ' ') // líneas de puntitos de la carta
    .replace(/[|_*#@~^<>{}[\]\\]/g, ' ')
    .replace(/\s+\$\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s.,;:\-–—'"`]+|[\s.,;:\-–—'"`$]+$/g, '')
    .trim();
}

function titleCase(s) {
  if (s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase())
    .replace(/\b(De|Del|La|El|Los|Las|Con|Y|A|Al|En|Sin)\b/g, (w, _x, i) => (i === 0 ? w : w.toLowerCase()));
}

// Saca todos los pares (nombre, precio) de una línea. Sirve para cartas con dos columnas.
function pairsInLine(line) {
  const out = [];
  let last = 0;
  let m;
  PRICE_RE.lastIndex = 0;
  const matches = [];
  while ((m = PRICE_RE.exec(line))) matches.push({ i: m.index, end: PRICE_RE.lastIndex, raw: m[1] });
  for (let k = 0; k < matches.length; k++) {
    const mt = matches[k];
    const price = toPrice(mt.raw);
    // "2 Pisco Sour 5.990 11.980": el número intermedio es precio unitario → se usa el último
    const next = matches[k + 1];
    if (next && !LETTER.test(line.slice(mt.end, next.i))) continue;
    const name = line.slice(last, mt.i);
    last = mt.end;
    if (!(price >= 100 && price <= 2_000_000)) continue;
    out.push({ name, price });
  }
  // quitar precios unitarios que quedaron pegados al nombre del siguiente
  return out.map((p) => ({ ...p, name: p.name.replace(PRICE_RE, ' ') }));
}

// Una línea de boleta: el ÚLTIMO precio es el total de la línea; lo de antes es el nombre
// (limpiando códigos de barra, "2X2.750" y basura de lectura al inicio).
function receiptLine(line) {
  const ms = [...line.matchAll(PRICE_RE)];
  if (!ms.length) return null;
  const last = ms.at(-1);
  const total = toPrice(last[1]);
  if (!(total >= 100 && total <= 5_000_000)) return null;
  let head = line.slice(0, last.index);
  let qty = 1, cut = false;
  // "2X2.750" o "2 x $2.750"
  let m = /(\d{1,2})\s*[xX×*]{1,2}\s*\$?\s?(\d{1,3}(?:[.,]\d{3})+|\d{3,6})/.exec(head);
  if (m) { qty = Number(m[1]); head = head.slice(m.index + m[0].length); cut = true; }
  else {
    // "33.890" = 3X3.890 pegado: se confirma si 3 × 3.890 = total
    m = /(?:^|\s)(\d)(\d{1,3}[.,]\d{3})(?=\s+\D)/.exec(head);
    if (m && Number(m[1]) * toPrice(m[2]) === total) { qty = Number(m[1]); head = head.slice(m.index + m[0].length); cut = true; }
    else {
      // código de barras (y la basura antes de él)
      m = /\d{8,14}\.?\s+(?=\D)/.exec(head);
      if (m) { head = head.slice(m.index + m[0].length); cut = true; }
      else {
        m = /^\s*(\d{1,2})\s*(?:x|X|un\.?|uds?\.?|\*)?\s+(?=\D)/.exec(head);
        if (m) { qty = Number(m[1]) || 1; head = head.slice(m[0].length); }
      }
    }
  }
  head = head.replace(PRICE_RE, ' ');           // precios unitarios sueltos
  if (!cut) head = head.replace(/^(\s*[^\s\d]{1,2}\s+)+(?=\S{3,})/, ''); // letras sueltas de basura al inicio
  head = head.replace(/\s\d\s*\$?\s*$/, ' '); // "$" leído como "5" al final
  return { head, total, qty };
}

export function parseText(text, kind) {
  if (kind === 'receipt') return parseReceipt(text);
  return parseMenu(text);
}

function parseReceipt(text) {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').replace(/(\d);(\d)/g, '$1.$2').trim()).filter(Boolean);
  const items = [];
  let pending = '', discount = 0, subtotal = 0, total = 0, itemsCount = 0;
  const unreadDiscounts = []; // líneas de descuento cuyo monto no se pudo leer
  const isSuper = SUPER.test(text);
  for (const line of lines) {
    const cnt = /art[ií]c\w*\D{0,15}?(\d{1,3})\s*$/i.exec(line);
    if (cnt) { itemsCount = Number(cnt[1]); continue; }
    if (/sub\s*-?\s*total/i.test(line)) { const r = receiptLine(line); if (r) subtotal = r.total; pending = ''; continue; }
    if (/\btotal\b/i.test(line) && !/propina|servicio|afecto|exento|iva|acumul|art[ií]c/i.test(line)) {
      const r = receiptLine(line); if (r) total = Math.max(total, r.total); pending = ''; continue;
    }
    if (WEIGHT_LINE.test(line)) continue; // "x 1.585 KG": el precio ya vino en la línea del producto
    if (DISCOUNT.test(line) && !SKIP.test(line.replace(/desc(uento)?|dcto/gi, ''))) {
      const r = receiptLine(line);
      if (r) {
        const prev = items.at(-1);
        if (prev && r.total < prev.total) prev.total -= r.total;
        else discount += r.total;
      } else if (items.length) unreadDiscounts.push(items.length - 1);
      pending = '';
      continue;
    }
    if (SKIP.test(line)) { pending = ''; continue; }
    const r = receiptLine(line);
    if (!r) {
      const letters = (line.match(new RegExp(LETTER, 'g')) || []).length;
      pending = letters >= 4 && line.length <= 40 ? line : '';
      continue;
    }
    let name = cleanName(r.head.replace(/\d{5,}/g, ' '));
    if ((name.match(new RegExp(LETTER, 'g')) || []).length < 3 && pending) name = cleanName(pending);
    pending = '';
    if ((name.match(new RegExp(LETTER, 'g')) || []).length < 3) continue;
    items.push({ name: titleCase(name), qty: r.qty, total: r.total, cat: '', desc: '' });
  }
  // Conciliación: si sobra exactamente lo de un descuento ilegible, se le resta a ese producto
  const sum = items.reduce((a, i) => a + i.total, 0) - discount;
  const ref = subtotal || total;
  if (ref && unreadDiscounts.length === 1 && sum > ref) {
    const it = items[unreadDiscounts[0]];
    if (sum - ref < it.total) it.total -= sum - ref;
  }
  return { kind: 'receipt', items, subtotal, total, discount, tip: 0, tipPct: 0, itemsCount, place: isSuper ? 'supermercado' : 'restaurante', local: true };
}

function parseMenu(text) {
  const kind = 'menu';
  const items = [];
  let cat = '';
  let pendingName = '';
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);

  for (const line of lines) {
    const letters = (line.match(new RegExp(LETTER, 'g')) || []).length;
    const pairs = pairsInLine(line);

    if (!pairs.length) {
      // línea sin precio
      if (kind === 'menu' && letters >= 3 && line.length <= 32 && !/\d/.test(line) && line === line.toUpperCase()) {
        cat = titleCase(cleanName(line));
        pendingName = '';
      } else if (letters >= 3 && line.length <= 40 && !SKIP.test(line)) {
        pendingName = line; // a veces el precio viene en la línea siguiente
      } else {
        pendingName = '';
      }
      continue;
    }

    for (const p of pairs) {
      let raw = p.name;
      if ((raw.match(new RegExp(LETTER, 'g')) || []).length < 2 && pendingName) raw = pendingName + ' ' + raw;
      if (SKIP.test(raw)) continue;
      let qty = 1;
      const q = /^\s*(\d{1,2})\s*(?:x|X|un\.?|uds?\.?|\*)?\s+(?=\D)/.exec(raw);
      if (q && kind === 'receipt') { qty = Number(q[1]) || 1; raw = raw.slice(q[0].length); }
      raw = raw.replace(/\s(\d{1,2})\s*[xX]\s*$/, (m, n) => { if (kind === 'receipt') qty = Number(n); return ''; });
      let name = cleanName(raw.replace(/\d{5,}/g, ' '));
      let desc = '';
      // "Pastel de choclo" / "con ensalada  $10.500": la segunda línea es descripción
      if (pendingName && /^[a-záéíóúñ]/.test(name)) { desc = name; name = cleanName(pendingName); }
      if ((name.match(new RegExp(LETTER, 'g')) || []).length < 2) continue;
      if (name.length > 60) name = name.slice(-60).replace(/^\S*\s/, '');
      items.push({ name: titleCase(name), qty, total: p.price, cat: kind === 'menu' ? cat : '', desc });
    }
    pendingName = '';
  }

  return { kind, items, subtotal: 0, total: 0, discount: 0, tip: 0, tipPct: 0, local: true };
}

// Lee 1 a 4 fotos en el teléfono. onProgress(0..1, texto)
export async function readLocally(dataUrls, kind, onProgress = () => {}) {
  onProgress(0.02, 'Preparando el lector del teléfono…');
  let base = 0;
  const step = 1 / dataUrls.length;
  progressCb = (m) => {
    if (m.status === 'recognizing text') onProgress(Math.min(0.99, 0.15 + (base + m.progress * step) * 0.85), 'Leyendo texto…');
    else if (/loading|initializ/i.test(m.status)) onProgress(0.05 + (m.progress || 0) * 0.1, 'Descargando el lector (solo la primera vez)…');
  };
  const worker = await getWorker();
  await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
  let text = '';
  for (let i = 0; i < dataUrls.length; i++) {
    base = i * step;
    const canvas = await prepare(dataUrls[i]);
    const { data } = await worker.recognize(canvas);
    text += '\n' + data.text;
  }
  const res = parseText(text, kind);
  res.rawText = text;
  return res;
}
