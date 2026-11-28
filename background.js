/* 极简新标签页 - 后台服务
 * 职责：抓取目标网页 HTML，解析 <link rel="icon"> 等标签，
 * 返回该站点真实图标地址列表，供新标签页 <img> 加载。
 * 全部静态解析，不注入、不执行目标页面脚本。
 */
'use strict';

const CACHE_KEY = 'iconCacheV1';
const CACHE_TTL = 7 * 24 * 60 * 60 * 1000; // 7 天
const MAX_ENTRIES = 400;

let memCache = null;

async function getCache() {
  if (memCache) return memCache;
  try {
    const got = await chrome.storage.local.get(CACHE_KEY);
    memCache = got && got[CACHE_KEY] ? got[CACHE_KEY] : {};
  } catch (_) {
    memCache = {};
  }
  return memCache;
}

async function putCache(pageUrl, icons) {
  const cache = await getCache();
  cache[pageUrl] = { icons, ts: Date.now() };
  const keys = Object.keys(cache);
  if (keys.length > MAX_ENTRIES) {
    keys.sort((a, b) => (cache[a].ts || 0) - (cache[b].ts || 0));
    for (let i = 0; i < keys.length - MAX_ENTRIES; i++) delete cache[keys[i]];
  }
  memCache = cache;
  try {
    await chrome.storage.local.set({ [CACHE_KEY]: cache });
  } catch (_) {}
}

function attr(tag, name) {
  const re = new RegExp('\\b' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
  const m = tag.match(re);
  if (!m) return '';
  return (m[2] ?? m[3] ?? m[4] ?? '').trim();
}

function extractIcons(html, baseUrl) {
  const found = [];
  const linkRe = /<link\b[^>]*>/gi;
  let m;
  while ((m = linkRe.exec(html))) {
    const tag = m[0];
    const rel = attr(tag, 'rel').toLowerCase();
    if (!rel || !/(^|\s)(icon|shortcut icon|apple-touch-icon|apple-touch-icon-precomposed|mask-icon)(\s|$)/.test(rel)) {
      continue;
    }
    const href = attr(tag, 'href');
    if (!href) continue;
    let abs;
    try {
      abs = new URL(href, baseUrl).href;
    } catch (_) {
      continue;
    }
    if (!/^https?:/i.test(abs) && !/^data:image\//i.test(abs)) continue;
    const sizes = attr(tag, 'sizes');
    let score = 0;
    if (rel.includes('apple-touch-icon')) score = 30;
    else if (rel.includes('mask-icon')) score = 25;
    else score = 10;
    const sm = sizes.match(/(\d+)x(\d+)/);
    if (sm) score += Math.min(20, Math.round(parseInt(sm[1], 10) / 8));
    if (/svg/i.test(attr(tag, 'type'))) score += 12;
    found.push({ url: abs, score });
  }
  found.sort((a, b) => b.score - a.score);
  return found.map((x) => x.url);
}

function dedupe(list) {
  const seen = new Set();
  const out = [];
  for (const u of list) {
    if (!u || seen.has(u)) continue;
    seen.add(u);
    out.push(u);
  }
  return out;
}

async function discoverIcons(pageUrl) {
  let target;
  try {
    target = new URL(pageUrl);
  } catch (_) {
    return [];
  }
  if (!/^https?:$/.test(target.protocol)) return [];

  const out = [];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    const resp = await fetch(target.href, {
      signal: ctrl.signal,
      credentials: 'omit',
      redirect: 'follow',
      headers: { Accept: 'text/html,application/xhtml+xml' }
    });
    if (resp.ok) {
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (!ct || ct.includes('html') || ct.includes('xml') || ct.includes('text/plain')) {
        const buf = await resp.arrayBuffer();
        const html = new TextDecoder('utf-8', { fatal: false }).decode(buf.slice(0, 600000));
        out.push(...extractIcons(html, resp.url || target.href));
      }
    }
  } catch (_) {
    /* 网络失败/超时：交由前端候选链兜底 */
  } finally {
    clearTimeout(timer);
  }
  return dedupe(out);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'resolveFavicon' || typeof msg.url !== 'string') return;
  (async () => {
    try {
      const cache = await getCache();
      const hit = cache[msg.url];
      if (hit && Date.now() - (hit.ts || 0) < CACHE_TTL) {
        sendResponse({ icons: hit.icons || [], cached: true });
        return;
      }
      const icons = await discoverIcons(msg.url);
      await putCache(msg.url, icons);
      sendResponse({ icons, cached: false });
    } catch (_) {
      sendResponse({ icons: [] });
    }
  })();
  return true; // 异步响应
});
