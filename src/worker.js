const SESSION_COOKIE = 'bd_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    }
  });
}

function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sha256Bytes(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(str)));
  return new Uint8Array(buf);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function signSession(payloadObj, secret) {
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
  const payloadB64 = toBase64Url(payloadBytes);
  const key = await hmacKey(secret);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64)));
  return `${payloadB64}.${toBase64Url(sig)}`;
}

async function verifySession(token, secret) {
  if (!token || !secret || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  try {
    const key = await hmacKey(secret);
    const sigBytes = fromBase64Url(sigB64);
    const ok = await crypto.subtle.verify('HMAC', key, sigBytes, new TextEncoder().encode(payloadB64));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64)));
    if (!payload || typeof payload.sub !== 'string' || !Number.isFinite(payload.exp) || payload.exp <= Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function getCookie(request, name) {
  const header = request.headers.get('Cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

function sessionCookieHeader(value, url, maxAgeSeconds) {
  const attrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(value)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`
  ];
  if (url.protocol === 'https:') attrs.push('Secure');
  return attrs.join('; ');
}

async function resolveUser(request, env) {
  const oaiUser = request.headers.get('oai-authenticated-user-id');
  if (oaiUser) return oaiUser;
  const secret = env.SESSION_SECRET || env.ACCESS_PASSWORD;
  if (!secret) return null;
  const token = getCookie(request, SESSION_COOKIE);
  const payload = await verifySession(token, secret);
  return payload ? payload.sub : null;
}

function sameOriginOk(request, url) {
  const origin = request.headers.get('Origin');
  return !origin || origin === url.origin;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/auth/status') {
      if (request.method !== 'GET') return json({ message: '请求方式无效。' }, 405);
      const user = await resolveUser(request, env);
      return json({ authenticated: Boolean(user) });
    }

    if (url.pathname === '/api/auth/login') {
      if (request.method !== 'POST') return json({ message: '请求方式无效。' }, 405);
      if (!sameOriginOk(request, url) || !request.headers.get('content-type')?.startsWith('application/json')) {
        return json({ message: '请从站点页面登录。' }, 403);
      }
      if (!env.ACCESS_PASSWORD) {
        return json({ message: '服务端尚未配置访问口令。' }, 503);
      }
      let body;
      try { body = await request.json(); } catch { return json({ message: '请求格式无效。' }, 400); }
      const password = typeof body?.password === 'string' ? body.password : '';
      const [inputHash, expectedHash] = await Promise.all([
        sha256Bytes(password),
        sha256Bytes(env.ACCESS_PASSWORD)
      ]);
      if (!timingSafeEqual(inputHash, expectedHash)) {
        return json({ message: '访问口令不正确，请重试。' }, 401);
      }
      const secret = env.SESSION_SECRET || env.ACCESS_PASSWORD;
      const token = await signSession({ sub: 'owner', exp: Date.now() + SESSION_TTL_MS }, secret);
      return json(
        { ok: true },
        200,
        { 'Set-Cookie': sessionCookieHeader(token, url, Math.floor(SESSION_TTL_MS / 1000)) }
      );
    }

    if (url.pathname === '/api/auth/logout') {
      if (request.method !== 'POST') return json({ message: '请求方式无效。' }, 405);
      if (!sameOriginOk(request, url)) return json({ message: '请从站点页面操作。' }, 403);
      return json({ ok: true }, 200, { 'Set-Cookie': sessionCookieHeader('', url, 0) });
    }

    if (url.pathname !== '/api/state') {
      const asset = assets[url.pathname];
      if (!asset) return new Response('未找到页面', { status: 404 });
      return new Response(asset[0], {
        headers: {
          'Content-Type': asset[1],
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https://api.github.com; object-src 'none'; base-uri 'none'; form-action 'self'"
        }
      });
    }

    const user = await resolveUser(request, env);
    if (!user) {
      return json({ message: '请输入访问口令登录云端工作台。', authRequired: true }, 401);
    }

    try {
      if (request.method === 'GET') {
        const row = await env.DB.prepare('SELECT revision, payload FROM workspace_state WHERE user_id = ?').bind(user).first();
        return json(row ? { revision: row.revision, state: JSON.parse(row.payload) } : { revision: 0, state: null });
      }
      if (request.method !== 'PUT') return json({ message: '请求方式无效。' }, 405);
      if (request.headers.get('Origin') !== url.origin || !request.headers.get('content-type')?.startsWith('application/json')) {
        return json({ message: '请从站点页面保存。' }, 403);
      }
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > 1_800_000) {
        return json({ message: '记录超过 1.8 MB，请导出数据并整理历史快照。' }, 413);
      }
      let input;
      try { input = JSON.parse(raw); } catch { return json({ message: '数据格式无效。' }, 400); }
      const { revision, state } = input ?? {};
      if (!Number.isSafeInteger(revision) || revision < 0 || !state || !['records', 'cases', 'mappings', 'plans', 'snapshots'].every(k => Array.isArray(state[k]))) {
        return json({ message: '工作台数据格式无效。' }, 400);
      }
      const payload = JSON.stringify(state);
      const result = revision === 0
        ? await env.DB.prepare('INSERT INTO workspace_state (user_id, revision, payload) VALUES (?, 1, ?) ON CONFLICT DO NOTHING').bind(user, payload).run()
        : await env.DB.prepare('UPDATE workspace_state SET revision = revision + 1, payload = ? WHERE user_id = ? AND revision = ?').bind(payload, user, revision).run();
      if (!result.meta.changes) return json({ message: '其他页面已保存新版本。请刷新后重试。' }, 409);
      return json({ revision: revision + 1 });
    } catch (error) {
      console.error('Workspace storage unavailable', error?.name);
      return json({ message: '云端数据暂时无法读写，请稍后重试。' }, 503);
    }
  }
};
