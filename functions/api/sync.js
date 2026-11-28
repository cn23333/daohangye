// Pages Function: 极简云同步（Workers KV）
// GET    /api/sync?key=CODE  -> {found, updatedAt, data}
// PUT    /api/sync?key=CODE  body {updatedAt, data} -> {ok, updatedAt}
// DELETE /api/sync?key=CODE  -> {ok}

const MAX_BYTES = 20 * 1024 * 1024; // KV 单值上限 25MiB，留余量

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }
  });
}

async function storageKey(request) {
  const url = new URL(request.url);
  const raw = (url.searchParams.get('key') || '').trim();
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(raw)) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('nav-sync:' + raw));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: { allow: 'GET,PUT,DELETE,OPTIONS' } });
}

export async function onRequestGet(context) {
  const k = await storageKey(context.request);
  if (!k) return json({ error: 'invalid key' }, 400);
  const rec = await context.env.SYNC_KV.get(k, { type: 'json' });
  if (!rec) return json({ found: false }, 404);
  return json({ found: true, updatedAt: rec.updatedAt, data: rec.data });
}

export async function onRequestPut(context) {
  const k = await storageKey(context.request);
  if (!k) return json({ error: 'invalid key' }, 400);
  const len = Number(context.request.headers.get('content-length') || 0);
  if (len && len > MAX_BYTES) return json({ error: 'payload too large' }, 413);
  let body;
  try { body = await context.request.json(); } catch (_) { return json({ error: 'invalid json' }, 400); }
  if (!body || typeof body !== 'object' || !body.data || typeof body.data !== 'object') {
    return json({ error: 'invalid payload' }, 400);
  }
  const updatedAt = Number(body.updatedAt) || Date.now();
  await context.env.SYNC_KV.put(k, JSON.stringify({ updatedAt, data: body.data }));
  return json({ ok: true, updatedAt });
}

export async function onRequestDelete(context) {
  const k = await storageKey(context.request);
  if (!k) return json({ error: 'invalid key' }, 400);
  await context.env.SYNC_KV.delete(k);
  return json({ ok: true });
}
