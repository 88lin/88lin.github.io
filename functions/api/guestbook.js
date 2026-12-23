// Cloudflare Pages Function · 星光信箱（绑定 D1：NOEL_DB）
// 可选 Secret：NOEL_ADMIN_TOKEN（站长管理）、NOEL_IP_SALT（限流哈希盐，不落库原始 IP）

const TAGS = new Set(['wish', 'blessing', 'peace', 'joy', 'thanks']);
const COLORS = new Set(['gold', 'berry', 'pine', 'aurora', 'ice', 'ember']);
const MAX_DAILY_MESSAGES = 2000;
const DAY_MS = 86400000;
const LINK_RE = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|xyz|top|cc|cn|ru|info|biz)\b)/i;

const SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS noel4_messages (
    id TEXT PRIMARY KEY,
    author TEXT NOT NULL,
    recipient TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    tag TEXT NOT NULL DEFAULT 'wish',
    color TEXT NOT NULL DEFAULT 'gold',
    likes INTEGER NOT NULL DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0,
    owner_hash TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_noel4_feed ON noel4_messages (hidden, created_at DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_noel4_created ON noel4_messages (created_at)`,
  `CREATE TABLE IF NOT EXISTS noel4_likes (
    message_id TEXT NOT NULL,
    voter_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, voter_hash)
  )`,
  `CREATE TABLE IF NOT EXISTS noel4_limits (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    reset_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL
  )`,
];

let schemaPromise = null;

function headers(extra = {}) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    ...extra,
  };
}

function json(body, status = 200, extra) {
  return new Response(JSON.stringify(body), { status, headers: headers(extra) });
}

function ensureSchema(env) {
  if (!schemaPromise) {
    schemaPromise = env.NOEL_DB.batch(SCHEMA_SQL.map(sql => env.NOEL_DB.prepare(sql))).catch(err => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}

function randomToken() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  let s = '';
  for (const v of b) s += String.fromCharCode(v);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function cleanSingle(value, maxChars) {
  if (typeof value !== 'string') return '';
  const s = value.normalize('NFC').replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(s).slice(0, maxChars + 1).join('');
}

function cleanBodyText(value, maxChars) {
  if (typeof value !== 'string') return '';
  const s = value.normalize('NFC').replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\n{3,}/g, '\n\n').trim();
  return Array.from(s).slice(0, maxChars + 1).join('');
}

function charLen(s) { return Array.from(s).length; }

function publicRow(r) {
  return {
    id: String(r.id),
    author: r.author,
    recipient: r.recipient || '',
    text: r.text,
    tag: r.tag,
    color: r.color,
    likes: Number(r.likes) || 0,
    hidden: Number(r.hidden) || 0,
    createdAt: Number(r.created_at ?? r.createdAt),
  };
}

function clientIp(request) {
  const cf = request.headers.get('CF-Connecting-IP');
  if (cf) return cf.trim();
  const fwd = request.headers.get('X-Forwarded-For');
  if (fwd) return fwd.split(',')[0].trim();
  return 'local-dev';
}

async function ipHash(request, env) {
  const salt = env.NOEL_IP_SALT || env.NOEL_ADMIN_TOKEN || 'noel4-default-salt';
  return (await sha256Hex('ip:' + salt + ':' + clientIp(request))).slice(0, 32);
}

async function rateLimit(env, key, opts) {
  const now = Date.now();
  const { windowMs, max, minGap = 0 } = opts;
  const cur = await env.NOEL_DB.prepare('SELECT count, reset_at, last_at FROM noel4_limits WHERE key = ?').bind(key).first();
  if (cur) {
    if (minGap > 0 && now - Number(cur.last_at) < minGap) {
      return { ok: false, retryAfter: Math.max(1, Math.ceil((minGap - (now - Number(cur.last_at))) / 1000)) };
    }
    if (now < Number(cur.reset_at) && Number(cur.count) >= max) {
      return { ok: false, retryAfter: Math.max(1, Math.ceil((Number(cur.reset_at) - now) / 1000)) };
    }
  }
  const winEnd = now + windowMs;
  const res = await env.NOEL_DB.prepare(
    `INSERT INTO noel4_limits (key, count, reset_at, last_at)
     VALUES (?, 1, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN ? >= reset_at THEN 1 ELSE count + 1 END,
       reset_at = CASE WHEN ? >= reset_at THEN ? ELSE reset_at END,
       last_at = ?
     WHERE (? - last_at) >= ? AND (? >= reset_at OR count < ?)`
  ).bind(key, winEnd, now, now, now, winEnd, now, now, minGap, now, max).run();
  if (!res.meta || Number(res.meta.changes) === 0) {
    return { ok: false, retryAfter: Math.max(5, Math.ceil(windowMs / 6000)) };
  }
  return { ok: true };
}

async function isAdmin(request, env) {
  if (!env.NOEL_ADMIN_TOKEN || typeof env.NOEL_ADMIN_TOKEN !== 'string') return false;
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  const token = auth.slice(7).trim();
  if (token.length < 8 || token.length > 200) return false;
  const [a, b] = await Promise.all([sha256Hex(token), sha256Hex(env.NOEL_ADMIN_TOKEN)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function likeEscape(s) {
  return s.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

async function handleGet(context, url) {
  const { env } = context;
  const admin = await isAdmin(context.request, env);
  if (url.searchParams.get('health') === '1') {
    await ensureSchema(env);
    return json({ ok: true, configured: true, storage: 'cloudflare-d1', admin, serverTime: Date.now() });
  }
  if (url.searchParams.get('adminCheck') === '1') {
    if (!env.NOEL_ADMIN_TOKEN) return json({ ok: false, code: 'ADMIN_NOT_CONFIGURED', error: '云端尚未设置 NOEL_ADMIN_TOKEN 密钥' }, 503);
    if (!admin) return json({ ok: false, code: 'UNAUTHORIZED', error: '管理口令不正确' }, 401);
    return json({ ok: true, admin: true });
  }

  const id = (url.searchParams.get('id') || '').trim();
  const includeHidden = url.searchParams.get('includeHidden') === '1';
  const onlyHidden = url.searchParams.get('onlyHidden') === '1';
  if ((includeHidden || onlyHidden) && !admin) return json({ ok: false, code: 'UNAUTHORIZED', error: '需要有效的站长口令' }, 401);

  if (id) {
    if (id.length > 64) return json({ ok: false, error: '留言编号无效' }, 400);
    const row = await env.NOEL_DB.prepare(
      `SELECT id, author, recipient, text, tag, color, likes, hidden, created_at FROM noel4_messages WHERE id = ? ${(includeHidden || onlyHidden) ? '' : 'AND hidden = 0'}`
    ).bind(id).first();
    if (!row) return json({ ok: false, code: 'NOT_FOUND', error: '这封祝福不存在或已被站长收起' }, 404);
    return json({ ok: true, message: publicRow(row) });
  }

  const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit') || '30', 10) || 30));
  const tag = url.searchParams.get('tag') || '';
  const q = (url.searchParams.get('q') || '').slice(0, 40).trim();
  const before = Number(url.searchParams.get('before') || 0);
  const beforeId = (url.searchParams.get('beforeId') || '').slice(0, 64);

  const where = [onlyHidden ? 'hidden = 1' : (includeHidden ? '1 = 1' : 'hidden = 0')];
  const args = [];
  if (tag && TAGS.has(tag)) { where.push('tag = ?'); args.push(tag); }
  if (q) {
    const like = '%' + likeEscape(q) + '%';
    where.push(" (author LIKE ? ESCAPE '\\' OR text LIKE ? ESCAPE '\\' OR recipient LIKE ? ESCAPE '\\') ");
    args.push(like, like, like);
  }
  if (before > 0) {
    where.push(beforeId ? '(created_at < ? OR (created_at = ? AND id < ?))' : 'created_at < ?');
    if (beforeId) args.push(before, before, beforeId); else args.push(before);
  }
  args.push(limit + 1);
  const rs = await env.NOEL_DB.prepare(
    `SELECT id, author, recipient, text, tag, color, likes, hidden, created_at FROM noel4_messages WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`
  ).bind(...args).all();
  const rows = rs.results || [];
  const hasMore = rows.length > limit;
  const page = (hasMore ? rows.slice(0, limit) : rows).map(publicRow);
  const last = page[page.length - 1];
  return json({
    ok: true,
    storage: 'cloudflare-d1',
    messages: page,
    hasMore,
    nextBefore: last ? last.createdAt : null,
    nextBeforeId: last ? last.id : null,
  });
}

async function handlePost(context) {
  const { request, env } = context;
  const ct = request.headers.get('Content-Type') || '';
  if (!ct.toLowerCase().includes('application/json')) {
    return json({ ok: false, error: '请求格式需为 application/json' }, 415);
  }
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > 8192) return json({ ok: false, error: '内容太大了' }, 413);
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: '请求内容无法解析' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ ok: false, error: '请求格式不正确' }, 400);

  const action = body.action || 'create';
  const rlHash = await ipHash(request, env);

  if (action === 'like') {
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const voter = typeof body.voter === 'string' ? body.voter.trim() : '';
    if (!id || id.length > 64 || !/^[A-Za-z0-9_-]{16,80}$/.test(voter)) {
      return json({ ok: false, error: '点赞参数无效' }, 400);
    }
    const rl = await rateLimit(env, 'l:' + rlHash, { windowMs: 60000, max: 50, minGap: 100 });
    if (!rl.ok) return json({ ok: false, code: 'RATE_LIMIT', error: '点亮得太快啦，喝口热可可再来', retryAfter: rl.retryAfter }, 429, { 'Retry-After': String(rl.retryAfter) });

    const row = await env.NOEL_DB.prepare('SELECT id FROM noel4_messages WHERE id = ? AND hidden = 0').bind(id).first();
    if (!row) return json({ ok: false, code: 'NOT_FOUND', error: '这条祝福已不在树上' }, 404);
    const vh = await sha256Hex('voter:' + voter);
    const now = Date.now();
    const ins = await env.NOEL_DB.prepare('INSERT OR IGNORE INTO noel4_likes (message_id, voter_hash, created_at) VALUES (?, ?, ?)').bind(id, vh, now).run();
    const liked = !!(ins.meta && Number(ins.meta.changes) > 0);
    const stmts = liked
      ? [
          env.NOEL_DB.prepare('UPDATE noel4_messages SET likes = likes + 1 WHERE id = ?').bind(id),
          env.NOEL_DB.prepare('SELECT likes FROM noel4_messages WHERE id = ?').bind(id),
        ]
      : [
          env.NOEL_DB.prepare('DELETE FROM noel4_likes WHERE message_id = ? AND voter_hash = ?').bind(id, vh),
          env.NOEL_DB.prepare('UPDATE noel4_messages SET likes = CASE WHEN likes > 0 THEN likes - 1 ELSE 0 END WHERE id = ?').bind(id),
          env.NOEL_DB.prepare('SELECT likes FROM noel4_messages WHERE id = ?').bind(id),
        ];
    const out = await env.NOEL_DB.batch(stmts);
    const lastRow = out[out.length - 1].results && out[out.length - 1].results[0];
    return json({ ok: true, id, liked, likes: Number(lastRow && lastRow.likes) || 0 });
  }

  if (action === 'removeOwn') {
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (!id || token.length < 20 || token.length > 100) return json({ ok: false, error: '删除凭证无效' }, 400);
    const rl = await rateLimit(env, 'r:' + rlHash, { windowMs: 60000, max: 20, minGap: 200 });
    if (!rl.ok) return json({ ok: false, code: 'RATE_LIMIT', error: '操作太频繁，请稍后再试' }, 429);
    const row = await env.NOEL_DB.prepare('SELECT owner_hash FROM noel4_messages WHERE id = ?').bind(id).first();
    if (!row) return json({ ok: true, removed: true });
    const th = await sha256Hex('owner:' + token);
    if (!row.owner_hash || th !== row.owner_hash) return json({ ok: false, code: 'FORBIDDEN', error: '只能在发表留言的这台浏览器上删除它' }, 403);
    await env.NOEL_DB.batch([
      env.NOEL_DB.prepare('DELETE FROM noel4_likes WHERE message_id = ?').bind(id),
      env.NOEL_DB.prepare('DELETE FROM noel4_messages WHERE id = ?').bind(id),
    ]);
    return json({ ok: true, removed: true });
  }

  if (action === 'hide' || action === 'restore' || action === 'remove') {
    if (!(await isAdmin(request, env))) return json({ ok: false, code: 'UNAUTHORIZED', error: '需要正确的站长管理口令' }, 401);
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id || id.length > 64) return json({ ok: false, error: '留言编号无效' }, 400);
    if (action === 'remove') {
      await env.NOEL_DB.batch([
        env.NOEL_DB.prepare('DELETE FROM noel4_likes WHERE message_id = ?').bind(id),
        env.NOEL_DB.prepare('DELETE FROM noel4_messages WHERE id = ?').bind(id),
      ]);
      return json({ ok: true, removed: true });
    }
    await env.NOEL_DB.prepare('UPDATE noel4_messages SET hidden = ? WHERE id = ?').bind(action === 'hide' ? 1 : 0, id).run();
    return json({ ok: true, hidden: action === 'hide' });
  }

  if (body.website || body.company) {
    return json({ ok: true, dropped: true });
  }

  const authorRaw = cleanSingle(body.author, 16);
  const recipientRaw = cleanSingle(body.recipient, 16);
  const text = cleanBodyText(body.text, 120);
  if (!text) return json({ ok: false, error: '写一句祝福再寄出吧' }, 400);
  if (charLen(text) > 120) return json({ ok: false, error: '祝福最多 120 个字，精简一点更容易挂上树梢' }, 400);
  if (authorRaw && charLen(authorRaw) > 16) return json({ ok: false, error: '署名最多 16 个字' }, 400);
  if (recipientRaw && charLen(recipientRaw) > 16) return json({ ok: false, error: '收信人最多 16 个字' }, 400);
  if (LINK_RE.test(text) || LINK_RE.test(authorRaw) || LINK_RE.test(recipientRaw)) {
    return json({ ok: false, code: 'LINK_BLOCKED', error: '为保护大家，留言里暂时不放网址链接，纯文字祝福更安心' }, 400);
  }

  const tag = TAGS.has(body.tag) ? body.tag : 'wish';
  const color = COLORS.has(body.color) ? body.color : 'gold';
  const author = authorRaw || '匿名旅人';

  const dayCount = await env.NOEL_DB.prepare('SELECT COUNT(*) AS n FROM noel4_messages WHERE created_at >= ?').bind(Date.now() - DAY_MS).first();
  if (Number(dayCount && dayCount.n) >= MAX_DAILY_MESSAGES) {
    return json({ ok: false, code: 'DAILY_CAP', error: '今天云端信箱太热闹啦，可先寄到本机或稍后再来' }, 429);
  }

  const rl = await rateLimit(env, 'c:' + rlHash, { windowMs: 600000, max: 8, minGap: 6000 });
  if (!rl.ok) {
    return json({ ok: false, code: 'RATE_LIMIT', error: `星星还在回响，请 ${rl.retryAfter} 秒后再寄下一封`, retryAfter: rl.retryAfter }, 429, { 'Retry-After': String(rl.retryAfter) });
  }

  const now = Date.now();
  const id = crypto.randomUUID();
  const editToken = randomToken();
  const ownerHash = await sha256Hex('owner:' + editToken);
  await env.NOEL_DB.prepare(
    'INSERT INTO noel4_messages (id, author, recipient, text, tag, color, likes, hidden, owner_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)'
  ).bind(id, author, recipientRaw, text, tag, color, ownerHash, now).run();

  if (context.waitUntil && Math.random() < 0.04) {
    context.waitUntil(env.NOEL_DB.prepare('DELETE FROM noel4_limits WHERE reset_at < ?').bind(now).run().catch(() => {}));
  }

  const message = { id, author, recipient: recipientRaw, text, tag, color, likes: 0, createdAt: now };
  return json({ ok: true, message, editToken }, 201);
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (context.request.method === 'OPTIONS') return new Response(null, { status: 204, headers: headers() });

  if (!context.env.NOEL_DB || typeof context.env.NOEL_DB.prepare !== 'function') {
    return json({
      ok: false,
      code: 'NO_BINDING',
      configured: false,
      error: '云端接口已部署，但 Pages 项目尚未绑定 D1 数据库 NOEL_DB',
    }, 503);
  }

  try {
    if (context.request.method === 'GET') {
      await ensureSchema(context.env);
      return await handleGet(context, url);
    }
    await ensureSchema(context.env);
    if (context.request.method === 'POST') return await handlePost(context);
    return json({ ok: false, error: '不支持的请求方法' }, 405);
  } catch (err) {
    console.error('[noel4 guestbook]', err && err.message ? err.message : String(err));
    return json({
      ok: false,
      code: 'DB_UNAVAILABLE',
      configured: true,
      error: '云端信箱暂时拥挤，请稍后再试；你的文字已为你保留',
      ...(context.env.NOEL_DEBUG === '1' ? { detail: String(err && err.message || err).slice(0, 200) } : {}),
    }, 503);
  }
}
