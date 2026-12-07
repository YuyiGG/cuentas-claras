// Lee la foto de una boleta o de una carta con IA y devuelve los ítems.
// Usa Google Gemini (GEMINI_API_KEY, tiene plan gratis sin tarjeta) o Claude (ANTHROPIC_API_KEY).
import { exists } from './_store.js';

// Modelos rápidos primero; si uno está saturado (503), lento o agotado (429), se prueba otro.
const GEMINI_MODELS = [...new Set([
  process.env.GEMINI_MODEL,
  'gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.8-flash', 'gemini-3.1-flash-lite',
  'gemini-flash-latest', 'gemini-3.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-flash',
].filter(Boolean))];
const CLAUDE_MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const DEADLINE_MS = 48000; // la función tiene 60 s; dejamos margen para responder
const HEDGE_MS = 11000; // si un modelo no contesta en 11 s, se lanza otro en paralelo

async function callGemini(key, model, parts, signal) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    signal,
    headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(`${model}: ${r.status} ${data.error?.message || ''}`);
    e.fatal = r.status === 401 || r.status === 403 || /API key/i.test(data.error?.message || '');
    throw e;
  }
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  extractJson(text); // si no es JSON válido, cuenta como fallo y se prueba otro modelo
  return text;
}

// Lanza modelos escalonados y se queda con la primera respuesta válida.
function askGemini(key, imgs, prompt) {
  const parts = [...imgs.map((i) => ({ inline_data: { mime_type: i.type, data: i.data } })), { text: prompt }];
  const ctrl = new AbortController();
  return new Promise((resolve, reject) => {
    let next = 0, running = 0, done = false, lastErr = 'sin modelos';
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(deadline); clearInterval(hedge); ctrl.abort(); fn(v); } };
    const launch = () => {
      if (done || next >= GEMINI_MODELS.length) {
        if (!running && !done) finish(reject, new Error(lastErr));
        return;
      }
      const model = GEMINI_MODELS[next++];
      running++;
      callGemini(key, model, parts, ctrl.signal)
        .then((t) => finish(resolve, t))
        .catch((e) => {
          running--;
          if (done) return;
          lastErr = e.message;
          console.error('Gemini error', e.message);
          if (e.fatal) return finish(reject, e);
          launch(); // falló: probar el siguiente de inmediato
        });
    };
    const deadline = setTimeout(() => finish(reject, new Error('timeout: ' + lastErr)), DEADLINE_MS);
    const hedge = setInterval(() => running < 3 && launch(), HEDGE_MS);
    launch();
  });
}

async function askClaude(key, imgs, prompt) {
  const content = [...imgs.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.type, data: i.data } })), { type: 'text', text: prompt }];
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: 8000, messages: [{ role: 'user', content }] }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`Claude ${r.status} ${data.error?.message || ''}`);
  return (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

const PROMPTS = {
  receipt: `Eres un experto leyendo boletas y cuentas de restaurantes y bares (principalmente de Chile).
Extrae cada línea consumida de la(s) imagen(es). Responde SOLO con JSON válido, sin texto extra, con esta forma:
{"items":[{"name":"Pisco Sour","qty":2,"total":11980}],"subtotal":0,"discount":0,"tip":0,"tipPct":0,"total":0,"currency":"CLP"}

Reglas:
- "total" de cada ítem = precio de la línea completa (cantidad × precio unitario), como número sin símbolos.
- En Chile el punto separa miles: "$12.990" = 12990. "1,5" sería 1.5.
- NO incluyas como ítems: subtotal, total, propina, IVA, neto, servicio, vuelto, medios de pago.
- Si hay un descuento para un ítem específico, réstaselo a ese ítem. Si es un descuento general, ponlo en "discount" (positivo).
- "tip": monto de propina/servicio sugerido si aparece (0 si no). "tipPct": su porcentaje si aparece (0 si no).
- "subtotal": suma de consumo antes de propina según la boleta (0 si no aparece). "total": total final impreso (0 si no aparece).
- Escribe los nombres legibles (expande abreviaturas obvias, ej. "SCHOP KUNST" → "Schop Kunstmann"), en formato Título.
- Si varias imágenes son la misma boleta, no dupliques líneas.`,
  menu: `Eres un experto leyendo cartas/menús de restaurantes y bares (principalmente de Chile).
Extrae todos los platos y bebestibles con precio de la(s) imagen(es). Responde SOLO con JSON válido, sin texto extra:
{"items":[{"name":"Lomo a lo Pobre","price":12990,"cat":"Fondos","desc":"con papas fritas y huevo"}],"currency":"CLP"}

Reglas:
- En Chile el punto separa miles: "$12.990" = 12990.
- Si un producto tiene varios tamaños/precios, crea un ítem por cada uno: "Pisco Sour (Catedral)".
- "cat" es la sección de la carta (Entradas, Fondos, Tragos, Cervezas, etc.). "desc" es opcional y breve.
- Omite productos sin precio.`,
};

function extractJson(text) {
  const t = text.replace(/```(?:json)?/g, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('sin JSON');
  return JSON.parse(t.slice(a, b + 1));
}

export async function POST(request) {
  const gemini = process.env.GEMINI_API_KEY;
  const claude = process.env.ANTHROPIC_API_KEY;
  if (!gemini && !claude) {
    return json({ error: 'El escaneo con IA no está configurado (falta GEMINI_API_KEY). Puedes agregar los ítems a mano.' }, 501);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Imagen demasiado grande o inválida' }, 400);
  }
  const kind = body.kind === 'menu' ? 'menu' : 'receipt';
  const mesaId = String(body.mesaId || '').toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(mesaId) || !(await exists(mesaId))) {
    return json({ error: 'Mesa no válida' }, 403);
  }
  const images = (Array.isArray(body.images) ? body.images : []).slice(0, 4);
  if (!images.length) return json({ error: 'No llegó ninguna foto' }, 400);

  const imgs = [];
  for (const img of images) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(String(img));
    if (!m) return json({ error: 'Formato de imagen no soportado' }, 400);
    imgs.push({ type: m[1], data: m[2] });
  }

  try {
    let text;
    try {
      text = gemini ? await askGemini(gemini, imgs, PROMPTS[kind]) : await askClaude(claude, imgs, PROMPTS[kind]);
    } catch (e) {
      console.error(e);
      const busy = /429|quota|exhausted/i.test(e.message);
      return json({ error: busy ? 'Se alcanzó el límite gratis de la IA por ahora. Espera un minuto o agrega los ítems a mano.' : 'La IA no pudo leer la foto. Intenta con otra foto más nítida.' }, 502);
    }
    const parsed = extractJson(text);
    const items = (parsed.items || [])
      .map((i) => ({
        name: String(i.name || '').slice(0, 80),
        qty: Number(i.qty) || 1,
        total: Number(kind === 'menu' ? i.price : i.total) || 0,
        cat: String(i.cat || '').slice(0, 40),
        desc: String(i.desc || '').slice(0, 140),
      }))
      .filter((i) => i.name);
    return json({
      kind,
      items,
      subtotal: Number(parsed.subtotal) || 0,
      discount: Number(parsed.discount) || 0,
      tip: Number(parsed.tip) || 0,
      tipPct: Number(parsed.tipPct) || 0,
      total: Number(parsed.total) || 0,
    });
  } catch (e) {
    console.error(e);
    return json({ error: 'No pudimos interpretar la foto. Prueba otra vez o agrega a mano.' }, 502);
  }
}
