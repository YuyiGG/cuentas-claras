import { applyAction, newMesa, ActionError } from '../public/reducer.js';
import { getVersion, getMesa, createMesa, saveIfVersion, deleteMesa } from './_store.js';

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ID_RE = /^[A-Z0-9]{6}$/;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => ALPHA[b % ALPHA.length]).join('');

// GET /api/mesa?id=ABC123&v=12  → { same:true } si no hay cambios, o { mesa }
export async function GET(request) {
  try {
    const u = new URL(request.url);
    const id = (u.searchParams.get('id') || '').toUpperCase();
    if (!ID_RE.test(id)) return json({ error: 'Código inválido' }, 400);
    const v = await getVersion(id);
    if (v == null) return json({ error: 'No encontramos esa mesa (puede haber expirado)' }, 404);
    if (u.searchParams.get('v') === String(v)) return json({ same: true, v });
    return json({ mesa: await getMesa(id) });
  } catch (e) {
    console.error(e);
    return json({ error: 'Error del servidor' }, 500);
  }
}

// POST /api/mesa  { create:{title,mode,pid,name} }  o  { id, action }
export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'JSON inválido' }, 400);
  }
  try {
    if (body.create) {
      const c = body.create;
      for (let tries = 0; tries < 5; tries++) {
        const id = newCode();
        let m = newMesa({ id, title: c.title, mode: c.mode, now: Date.now() });
        m = applyAction(m, { type: 'join', pid: c.pid, name: c.name }, Date.now());
        m.log[0].msg = `${m.people[0].name} creó la mesa`;
        m.owner = c.pid;
        m.v = 1;
        if (await createMesa(m)) return json({ mesa: m });
      }
      return json({ error: 'No se pudo crear la mesa, intenta de nuevo' }, 500);
    }

    const id = String(body.id || '').toUpperCase();
    if (!ID_RE.test(id)) return json({ error: 'Código inválido' }, 400);
    for (let tries = 0; tries < 8; tries++) {
      const cur = await getMesa(id);
      if (!cur) return json({ error: 'No encontramos esa mesa' }, 404);
      const next = applyAction(cur, body.action, Date.now());
      if (await saveIfVersion(id, cur.v, next)) return json({ mesa: next });
      await new Promise((r) => setTimeout(r, 30 + Math.random() * 80));
    }
    return json({ error: 'Mucha gente editando a la vez, intenta de nuevo' }, 409);
  } catch (e) {
    if (e instanceof ActionError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: 'Error del servidor' }, 500);
  }
}

// DELETE /api/mesa?id=ABC123&pid=xxxx  → solo quien creó la mesa puede eliminarla
export async function DELETE(request) {
  try {
    const u = new URL(request.url);
    const id = (u.searchParams.get('id') || '').toUpperCase();
    const pid = u.searchParams.get('pid') || '';
    if (!ID_RE.test(id)) return json({ error: 'Código inválido' }, 400);
    const m = await getMesa(id);
    if (!m) return json({ ok: true }); // ya no existe
    const owner = m.owner || m.people[0]?.id;
    if (!pid || pid !== owner) return json({ error: 'Solo quien creó la mesa puede eliminarla' }, 403);
    await deleteMesa(id);
    return json({ ok: true });
  } catch (e) {
    console.error(e);
    return json({ error: 'Error del servidor' }, 500);
  }
}
