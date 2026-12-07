// Lee la foto de una boleta o de una carta con IA (Claude) y devuelve los ítems.
import { exists } from './_store.js';

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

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
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    return json({ error: 'El escaneo con IA no está configurado (falta ANTHROPIC_API_KEY). Puedes agregar los ítems a mano.' }, 501);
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

  const content = [];
  for (const img of images) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(String(img));
    if (!m) return json({ error: 'Formato de imagen no soportado' }, 400);
    content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
  }
  content.push({ type: 'text', text: PROMPTS[kind] });

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ model: MODEL, max_tokens: 8000, messages: [{ role: 'user', content }] }),
    });
    const data = await r.json();
    if (!r.ok) {
      console.error('Anthropic error', r.status, data);
      return json({ error: 'La IA no pudo leer la foto. Intenta con otra foto más nítida.' }, 502);
    }
    const text = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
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
