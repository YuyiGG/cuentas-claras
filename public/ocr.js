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

const SKIP = /\b(sub\s*-?\s*total|total|propina|servicio|sugerid|iva|neto|exento|efectivo|vuelto|cambio|tarjeta|d[eé]bito|cr[eé]dito|redcompra|transbank|webpay|pago|boleta|factura|rut|r\.u\.t|giro|fecha|hora|mesa|garz[oó]n|mozo|cajer|folio|n[°º]|ticket|gracias|direcci|fono|tel[eé]f|www|\.cl\b|comuna|santiago|timbre|sii|res\.|cuenta|personas|cubiertos|descuento|dcto|saldo|caja|vendedor|cliente)\b/i;

const LETTER = /[A-Za-zÁÉÍÓÚÑáéíóúñÜü]/;

// Convierte "12.990", "12,990", "$ 12 990", "12990" a número. Devuelve NaN si no parece precio.
export function toPrice(raw) {
  let s = String(raw).replace(/[$\s]/g, '');
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
  else s = s.replace(/[.,]\d{1,2}$/, '').replace(/[.,]/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

const PRICE_RE = /\$?\s?(\d{1,3}(?:[.,\s]\d{3})+|\d{3,7})(?:[.,]\d{2})?(?![\d.,])/g;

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

export function parseText(text, kind) {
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

  // buscar el total impreso para comparar
  let total = 0, subtotal = 0;
  for (const line of lines) {
    const prices = [...line.matchAll(PRICE_RE)].map((m) => toPrice(m[1])).filter((n) => n >= 100);
    if (!prices.length) continue;
    if (/sub\s*-?\s*total/i.test(line)) subtotal = prices.at(-1);
    else if (/\btotal\b/i.test(line) && !/propina|servicio/i.test(line)) total = Math.max(total, prices.at(-1));
  }
  return { kind, items, subtotal, total, discount: 0, tip: 0, tipPct: 0, local: true };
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
