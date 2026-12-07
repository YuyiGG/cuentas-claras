// Almacenamiento de mesas en Redis (Upstash, vía Vercel Marketplace).
// Sin variables de Redis usa memoria (solo sirve para probar en local).

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const TTL = 60 * 60 * 24 * 14; // las mesas duran 14 días

export const hasRedis = Boolean(URL_ && TOKEN);
const mem = (globalThis.__ccMem ||= new Map());

async function redis(args) {
  const r = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const j = await r.json();
  if (j.error) throw new Error('Redis: ' + j.error);
  return j.result;
}

const K = (id) => `mesa:${id}`;
const KV = (id) => `mesa:${id}:v`;

export async function getVersion(id) {
  if (!hasRedis) return mem.has(id) ? mem.get(id).v : null;
  const v = await redis(['GET', KV(id)]);
  return v == null ? null : Number(v);
}

export async function getMesa(id) {
  if (!hasRedis) return mem.has(id) ? JSON.parse(mem.get(id).json) : null;
  const j = await redis(['GET', K(id)]);
  return j ? JSON.parse(j) : null;
}

export async function createMesa(state) {
  const json = JSON.stringify(state);
  if (!hasRedis) {
    if (mem.has(state.id)) return false;
    mem.set(state.id, { v: state.v, json });
    return true;
  }
  const ok = await redis(['SET', K(state.id), json, 'NX', 'EX', String(TTL)]);
  if (!ok) return false;
  await redis(['SET', KV(state.id), String(state.v), 'EX', String(TTL)]);
  return true;
}

// Guarda solo si nadie más cambió la mesa entretanto (evita pisar cambios simultáneos).
const CAS = `
local v = redis.call('GET', KEYS[2]) or '0'
if v ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
redis.call('SET', KEYS[2], tostring(tonumber(v) + 1), 'EX', ARGV[3])
return 1`;

export async function saveIfVersion(id, expectedV, state) {
  state.v = expectedV + 1;
  const json = JSON.stringify(state);
  if (!hasRedis) {
    const cur = mem.get(id);
    if (!cur || cur.v !== expectedV) return false;
    mem.set(id, { v: state.v, json });
    return true;
  }
  const r = await redis(['EVAL', CAS, '2', K(id), KV(id), String(expectedV), json, String(TTL)]);
  return r === 1;
}

export async function deleteMesa(id) {
  if (!hasRedis) return mem.delete(id);
  await redis(['DEL', K(id), KV(id)]);
  return true;
}

export async function exists(id) {
  return (await getVersion(id)) != null;
}
