// Pages Function: 极简云同步（Workers KV）—— 账号 + 密码
// 账号首次「上传到云端」时自动创建；此后每次访问都要校验密码。
//
//   PUT    /api/sync?user=USER   body {password, updatedAt, data}          -> {ok, updatedAt, registered}
//   GET    /api/sync?user=USER   header  x-sync-password: PASSWORD          -> {found, updatedAt, data}
//   DELETE /api/sync?user=USER   body {password}                            -> {ok}
//
// 存储：
//   acct:<sha256(lower(user))> -> { v, username, salt, hash, iterations, createdAt }   PBKDF2-SHA256 口令
//   data:<sha256(lower(user))> -> { updatedAt, data }                                 同步数据本体

const MAX_BYTES = 20 * 1024 * 1024; // KV 单值上限 25MiB，留余量
const PBKDF2_ITERATIONS = 100000;
const SALT_BYTES = 16;
const KEY_BYTES = 32;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }
  });
}

function toHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

// 定长比较，避免通过响应时间泄露口令前缀
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return toHex(new Uint8Array(digest));
}

async function deriveHash(password, saltBytes, iterations) {
  const baseKey = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    baseKey,
    KEY_BYTES * 8
  );
  return toHex(new Uint8Array(bits));
}

// 账号：3–64 位，不含空白，可用中文；KV 键对账号做大小写归一 + SHA-256
function readUser(request) {
  const url = new URL(request.url);
  const raw = (url.searchParams.get('user') || '').trim();
  if (raw.length < 3 || raw.length > 64 || /\s/.test(raw)) return null;
  return raw;
}

function validPassword(pw) {
  return typeof pw === 'string' && pw.length >= 6 && pw.length <= 128;
}

async function accountKey(user) {
  return 'acct:' + (await sha256Hex(user.toLowerCase()));
}

async function dataKey(user) {
  return 'data:' + (await sha256Hex(user.toLowerCase()));
}

async function verifyPassword(record, password) {
  if (!record || typeof record.salt !== 'string' || typeof record.hash !== 'string') return false;
  const salt = fromHex(record.salt);
  const iterations = Number(record.iterations) || PBKDF2_ITERATIONS;
  const calc = await deriveHash(password, salt, iterations);
  return timingSafeEqual(calc, record.hash);
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      allow: 'GET,PUT,DELETE,OPTIONS',
      'access-control-allow-methods': 'GET,PUT,DELETE,OPTIONS',
      'access-control-allow-headers': 'content-type,x-sync-password'
    }
  });
}

export async function onRequestPut(context) {
  const user = readUser(context.request);
  if (!user) return json({ error: 'invalid user' }, 400);

  const len = Number(context.request.headers.get('content-length') || 0);
  if (len && len > MAX_BYTES) return json({ error: 'payload too large' }, 413);

  let body;
  try { body = await context.request.json(); } catch (_) { return json({ error: 'invalid json' }, 400); }
  if (!body || !validPassword(body.password)) return json({ error: 'invalid password' }, 400);
  if (!body.data || typeof body.data !== 'object') return json({ error: 'invalid payload' }, 400);

  const kv = context.env.SYNC_KV;
  const aKey = await accountKey(user);
  let record = await kv.get(aKey, { type: 'json' });
  let registered = false;

  if (!record) {
    // 首次上传：创建账号，随机盐 + PBKDF2 派生口令
    const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const hash = await deriveHash(body.password, salt, PBKDF2_ITERATIONS);
    record = {
      v: 1,
      username: user,
      salt: toHex(salt),
      hash,
      iterations: PBKDF2_ITERATIONS,
      createdAt: Date.now()
    };
    await kv.put(aKey, JSON.stringify(record));
    registered = true;
  } else if (!(await verifyPassword(record, body.password))) {
    return json({ error: 'wrong password' }, 401);
  }

  const updatedAt = Number(body.updatedAt) || Date.now();
  await kv.put(await dataKey(user), JSON.stringify({ updatedAt, data: body.data }));
  return json({ ok: true, updatedAt, registered });
}

export async function onRequestGet(context) {
  const user = readUser(context.request);
  if (!user) return json({ error: 'invalid user' }, 400);

  const password = context.request.headers.get('x-sync-password') || '';
  if (!validPassword(password)) return json({ error: 'invalid password' }, 400);

  const kv = context.env.SYNC_KV;
  const record = await kv.get(await accountKey(user), { type: 'json' });
  if (!record) return json({ found: false, error: 'no account' }, 404);
  if (!(await verifyPassword(record, password))) return json({ error: 'wrong password' }, 401);

  const rec = await kv.get(await dataKey(user), { type: 'json' });
  if (!rec) return json({ found: false }, 404);
  return json({ found: true, updatedAt: rec.updatedAt, data: rec.data });
}

export async function onRequestDelete(context) {
  const user = readUser(context.request);
  if (!user) return json({ error: 'invalid user' }, 400);

  let body = {};
  try { body = await context.request.json(); } catch (_) {}
  const password = body && body.password;
  if (!validPassword(password)) return json({ error: 'invalid password' }, 400);

  const kv = context.env.SYNC_KV;
  const record = await kv.get(await accountKey(user), { type: 'json' });
  if (!record) return json({ found: false }, 404);
  if (!(await verifyPassword(record, password))) return json({ error: 'wrong password' }, 401);

  await kv.delete(await dataKey(user));
  return json({ ok: true });
}
