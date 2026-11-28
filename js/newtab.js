/* 极简新标签页 - 主逻辑（纯前端，无框架） */
'use strict';

(() => {
  /* ============================== 常量 ============================== */

  const GRADIENTS = [
    { name: '午夜蓝', css: 'linear-gradient(135deg, #0f172a 0%, #1e293b 48%, #334155 100%)' },
    { name: '深海', css: 'linear-gradient(135deg, #0b1a2b 0%, #123a5a 55%, #1f6f8b 100%)' },
    { name: '暮色紫', css: 'linear-gradient(135deg, #1a1033 0%, #3b1e63 50%, #6d2f8f 100%)' },
    { name: '暗夜绿', css: 'linear-gradient(135deg, #06140f 0%, #0f3d2e 55%, #17624a 100%)' },
    { name: '炭灰', css: 'linear-gradient(135deg, #101114 0%, #23252b 60%, #3a3d45 100%)' },
    { name: '赤霞', css: 'linear-gradient(135deg, #1b0d13 0%, #4a1424 50%, #8a2436 100%)' },
    { name: '极光', css: 'linear-gradient(135deg, #0a2540 0%, #1d6a8c 40%, #4bb3a3 72%, #8fd6a8 100%)' },
    { name: '暖暮', css: 'linear-gradient(135deg, #2a1a12 0%, #6b3a22 55%, #c9773f 100%)' }
  ];

  const ENGINES_VERSION = 4;
  const REMOVED_ENGINE_IDS = ['mailru', 'rambler', 'sogou', 'so360', 'duckduckgo'];

  const BUILTIN_ENGINES = [
    { id: 'bing', name: 'Bing', template: 'https://www.bing.com/search?q=%s' },
    { id: 'google', name: 'Google', template: 'https://www.google.com/search?q=%s' },
    { id: 'baidu', name: '百度', template: 'https://www.baidu.com/s?wd=%s' },
    { id: 'yandex', name: 'Yandex（Яндекс）', template: 'https://yandex.com/search/?text=%s' }
  ];

  const DEFAULTS = {
    settings: {
      backgroundType: 'gradient',
      color: '#0f172a',
      gradient: GRADIENTS[0].css,
      image: '',
      blur: 0,
      dim: 0.15,
      showClock: true,
      showDate: true,
      showSearch: true,
      columns: 6,
      engine: 'bing'
    },
    engines: BUILTIN_ENGINES.map((e) => ({ ...e })),
    enginesVersion: ENGINES_VERSION,
    shortcuts: []
  };

  const STATE_KEY = 'state';
  const SYNC_USER_KEY = 'edge-newtab-sync-user'; // 只记住账号，不保存密码
  const SYNC_META_KEY = 'edge-newtab-sync-meta';

  /* ============================== DOM 引用 ============================== */

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = {};

  function cacheDom() {
    el.bgLayer = $('#bg-layer');
    el.overlay = $('#bg-overlay');
    el.greeting = $('#greeting');
    el.clock = $('#clock');
    el.date = $('#date');
    el.searchForm = $('#search-form');
    el.searchInput = $('#search-input');
    el.engineBtn = $('#engine-btn');
    el.engineIcon = $('#engine-icon');
    el.engineMenu = $('#engine-menu');
    el.engineList = $('#engine-list');
    el.engineDialog = $('#engine-dialog');
    el.grid = $('#grid');
    el.tileTpl = $('#tile-tpl');
    el.dialog = $('#tile-dialog');
    el.dlgTitle = $('#tile-dialog-title');
    el.fUrl = $('#tile-url');
    el.fTitle = $('#tile-title');
    el.settings = $('#settings');
    el.scrim = $('#scrim');
  }

  /* ============================== 状态与存储 ============================== */

  let state = clone(DEFAULTS);
  const iconDisposers = new Map(); // tileId -> cancel fn

  function clone(obj) {
    try { return structuredClone(obj); } catch (_) { return JSON.parse(JSON.stringify(obj)); }
  }

  function uid() {
    if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function normalize(raw) {
    const s = clone(DEFAULTS);
    if (raw && typeof raw === 'object') {
      if (raw.settings && typeof raw.settings === 'object') {
        for (const k of Object.keys(DEFAULTS.settings)) {
          if (k in raw.settings) s.settings[k] = raw.settings[k];
        }
      }
      if (Array.isArray(raw.shortcuts)) {
        s.shortcuts = raw.shortcuts
          .filter((x) => x && typeof x.url === 'string' && x.url)
          .map((x) => ({ id: x.id || uid(), title: typeof x.title === 'string' ? x.title : '', url: x.url }));
      }
      if (Array.isArray(raw.engines)) {
        const list = raw.engines
          .filter((x) => x && typeof x.id === 'string' && typeof x.template === 'string' && x.template)
          .map((x) => ({
            id: x.id,
            name: typeof x.name === 'string' && x.name ? x.name : x.template,
            template: x.template
          }));
        if (list.length) s.engines = list;
      }
      // 引擎库升级：老版本数据自动补齐新增的内置引擎、移除已下线的内置引擎
      const rawVer = Number(raw.enginesVersion) || 0;
      if (rawVer < ENGINES_VERSION) {
        s.engines = s.engines.filter((e) => !REMOVED_ENGINE_IDS.includes(e.id));
        for (const b of BUILTIN_ENGINES) {
          if (!s.engines.some((e) => e.id === b.id)) s.engines.push({ ...b });
        }
        s.enginesVersion = ENGINES_VERSION;
      } else {
        s.enginesVersion = rawVer;
      }
    }
    if (!s.engines.some((e) => e.id === s.settings.engine)) {
      s.settings.engine = s.engines[0].id;
    }
    return s;
  }

  const store = {
    async load() {
      let raw = null;
      try {
        if (globalThis.chrome?.storage?.local) {
          const got = await chrome.storage.local.get(STATE_KEY);
          raw = got?.[STATE_KEY] ?? null;
        } else {
          raw = JSON.parse(localStorage.getItem('edge-newtab-state') || 'null');
        }
      } catch (e) {
        console.warn('[newtab] load failed', e);
      }
      const norm = normalize(raw);
      // 若发生了引擎库迁移，立即把结果写回，避免每次加载重复迁移
      const rawVer = Number(raw && raw.enginesVersion) || 0;
      if (raw && rawVer !== norm.enginesVersion) {
        try {
          if (globalThis.chrome?.storage?.local) await chrome.storage.local.set({ [STATE_KEY]: norm });
          else localStorage.setItem('edge-newtab-state', JSON.stringify(norm));
        } catch (_) {}
      }
      return norm;
    },
    async save() {
      try {
        if (globalThis.chrome?.storage?.local) {
          await chrome.storage.local.set({ [STATE_KEY]: state });
        } else {
          localStorage.setItem('edge-newtab-state', JSON.stringify(state));
        }
      } catch (e) {
        console.warn('[newtab] save failed', e);
      }
    }
  };

  /* ============================== 工具函数 ============================== */

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./i, ''); } catch (_) { return ''; }
  }

  function normalizeUrl(raw) {
    let s = String(raw || '').trim();
    if (!s) return null;
    if (/^(about|chrome|edge|chrome-extension|file|data|view-source):/i.test(s)) {
      try { return new URL(s).href; } catch (_) { return null; }
    }
    if (!/^[a-z][a-z0-9+.\-]*:\/\//i.test(s)) s = 'https://' + s;
    try {
      const u = new URL(s);
      if (!/^https?:$/i.test(u.protocol) && !/^(about|chrome|edge|file|data):$/i.test(u.protocol)) return null;
      return u.href;
    } catch (_) {
      return null;
    }
  }

  function cssUrl(value) {
    return String(value).replace(/["\\]/g, '\\$&').replace(/\n/g, '');
  }

  // 生成首字母头像（dataURL），作为所有图标加载失败后的兜底
  function initialAvatar(text) {
    const label = String(text || '?').trim();
    const ch = (label.charAt(0) || '?').toUpperCase();
    const palette = ['#6366f1', '#0ea5e9', '#22c55e', '#f59e0b', '#ef4444', '#a855f7', '#14b8a6', '#f43f5e', '#3b82f6', '#eab308'];
    let h = 0;
    for (const c of label) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
    const c1 = palette[h % palette.length];
    const c2 = palette[(h * 7 + 3) % palette.length];
    const size = 64;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, size, size);
    g.addColorStop(0, c1);
    g.addColorStop(1, c2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.font = 'bold 34px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, size / 2, size / 2 + 1);
    return cv.toDataURL('image/png');
  }

  /* ============================== 图标解析 ============================== */

  async function askBackground(url) {
    if (!globalThis.chrome?.runtime?.sendMessage) return [];
    try {
      const res = await chrome.runtime.sendMessage({ type: 'resolveFavicon', url });
      return Array.isArray(res?.icons) ? res.icons : [];
    } catch (_) {
      return [];
    }
  }

  // 候选来源：页面解析出的图标 + 站点常用路径 + 多个公共图标服务的 128px 版本
  function candidateList(url, discovered) {
    const list = [...discovered];
    try {
      const u = new URL(url);
      if (/^https?:$/i.test(u.protocol)) {
        const origin = u.origin;
        const host = u.hostname;
        list.push(`${origin}/favicon.ico`);
        list.push(`${origin}/favicon.png`);
        list.push(`${origin}/apple-touch-icon.png`);
        list.push(`${origin}/apple-touch-icon-precomposed.png`);
        list.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
        list.push(`https://api.iowen.cn/favicon/${host}.png`);
        list.push(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(host)}.ico`);
        list.push(`https://favicon.im/${host}?larger=true`);
      }
    } catch (_) {}
    return [...new Set(list.filter(Boolean))];
  }

  // 图标数据缓存（dataURL + 亮度等，避免每次新标签页重复请求）
  const ICON_CACHE_KEY = 'iconDataV1';
  let iconCache = null;
  async function iconCacheLoad() {
    if (iconCache) return iconCache;
    try {
      if (globalThis.chrome?.storage?.local) {
        const g = await chrome.storage.local.get(ICON_CACHE_KEY);
        iconCache = g?.[ICON_CACHE_KEY] || {};
      } else {
        iconCache = JSON.parse(localStorage.getItem('edge-icon-cache') || '{}');
      }
    } catch (_) {
      iconCache = {};
    }
    return iconCache;
  }
  async function iconCacheGet(url) {
    const c = await iconCacheLoad();
    const e = c[url];
    if (e && e.dataUrl && Date.now() - (e.ts || 0) < 7 * 24 * 3600 * 1000) return e;
    return null;
  }
  async function iconCacheSet(url, info) {
    const c = await iconCacheLoad();
    c[url] = { dataUrl: info.dataUrl, avgL: info.avgL, coverage: info.coverage, ts: Date.now() };
    const keys = Object.keys(c);
    if (keys.length > 300) {
      keys.sort((a, b) => (c[a].ts || 0) - (c[b].ts || 0));
      for (let i = 0; i < keys.length - 300; i++) delete c[keys[i]];
    }
    try {
      if (globalThis.chrome?.storage?.local) await chrome.storage.local.set({ [ICON_CACHE_KEY]: c });
      else localStorage.setItem('edge-icon-cache', JSON.stringify(c));
    } catch (_) {}
  }

  // 像素级校验：拒绝全透明 / 1px / 纯白空白图，返回可用的 dataURL
  function analyzeImage(img) {
    const S = 64;
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h || w < 4 || h < 4) return null;

    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const scale = Math.min(S / w, S / h);
    const dw = Math.max(1, Math.round(w * scale));
    const dh = Math.max(1, Math.round(h * scale));
    ctx.clearRect(0, 0, S, S);
    ctx.drawImage(img, (S - dw) / 2, (S - dh) / 2, dw, dh);

    let px;
    try {
      px = ctx.getImageData(0, 0, S, S).data;
    } catch (_) {
      return null; // 画布被污染（理论上不会，因用 blob URL 加载）
    }

    let opaque = 0, sumL = 0, minL = 255, maxL = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] > 16) {
        opaque++;
        const l = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        sumL += l;
        if (l < minL) minL = l;
        if (l > maxL) maxL = l;
      }
    }
    const coverage = opaque / (S * S);
    if (coverage < 0.015) return null;              // 几乎全透明
    const avgL = sumL / Math.max(1, opaque);
    const range = maxL - minL;
    if (range < 8 && avgL > 243 && coverage > 0.9) return null; // 满幅纯白空块（白色字形覆盖率低则保留）

    return { dataUrl: cv.toDataURL('image/png'), avgL, coverage, range };
  }

  // 下载并解码单个候选图标；blob URL 保证 canvas 不被跨域污染
  async function tryIconUrl(url) {
    let res;
    try {
      res = await fetch(url, { credentials: 'omit', cache: 'force-cache', referrerPolicy: 'no-referrer' });
    } catch (_) {
      return null;
    }
    if (!res || !res.ok) return null;
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (/text\/html|application\/json|text\/plain|text\/xml/.test(type)) return null;

    let blob;
    try { blob = await res.blob(); } catch (_) { return null; }
    if (!blob.size || blob.size < 64 || blob.size > 3_000_000) return null;

    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.decoding = 'async';
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('decode-fail'));
        im.src = objUrl;
      });
      return analyzeImage(img);
    } catch (_) {
      return null;
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  }

  function applyIcon(imgEl, plate, info) {
    imgEl.onerror = null;
    imgEl.src = info.dataUrl;
    if (plate) {
      const avg = typeof info.avgL === 'number' ? info.avgL : 60;
      plate.classList.toggle('plate-dark', avg >= 170);   // 浅色图标 → 深色底板
      plate.classList.toggle('plate-light', avg < 170);
    }
  }

  function attachIcon(imgEl, shortcut) {
    const plate = imgEl.closest('.tile-icon');
    const fallback = initialAvatar(shortcut.title || hostOf(shortcut.url) || '?');
    imgEl.src = fallback;
    let cancelled = false;

    (async () => {
      try {
        const cached = await iconCacheGet(shortcut.url);
        if (cancelled) return;
        if (cached && cached.dataUrl) {
          applyIcon(imgEl, plate, cached);
          return;
        }

        const discovered = await askBackground(shortcut.url);
        if (cancelled) return;
        const list = candidateList(shortcut.url, discovered);

        for (const cand of list) {
          if (cancelled) return;
          const info = await tryIconUrl(cand);
          if (cancelled) return;
          if (info && info.dataUrl) {
            await iconCacheSet(shortcut.url, info);
            applyIcon(imgEl, plate, info);
            return;
          }
        }
        // 全部失败 → 保留首字母头像
        imgEl.src = fallback;
        if (plate) plate.classList.remove('plate-dark', 'plate-light');
      } catch (_) {
        imgEl.src = fallback;
      }
    })();

    return () => { cancelled = true; imgEl.onerror = null; };
  }

  /* ============================== 渲染 ============================== */

  function applySettings() {
    const s = state.settings;

    // 背景
    if (s.backgroundType === 'image' && s.image) {
      el.bgLayer.style.backgroundImage = `url("${cssUrl(s.image)}")`;
      el.bgLayer.style.backgroundColor = '#05070d';
    } else if (s.backgroundType === 'color') {
      el.bgLayer.style.backgroundImage = 'none';
      el.bgLayer.style.backgroundColor = s.color || '#0f172a';
    } else {
      el.bgLayer.style.backgroundImage = s.gradient || DEFAULTS.settings.gradient;
      el.bgLayer.style.backgroundColor = '#0f172a';
    }
    el.bgLayer.style.filter = s.blur > 0 ? `blur(${s.blur}px)` : 'none';
    el.overlay.style.opacity = String(clamp(Number(s.dim) || 0, 0, 0.9));

    // 显示项
    el.clock.classList.toggle('is-hidden', !s.showClock);
    el.date.classList.toggle('is-hidden', !s.showDate);
    el.searchForm.classList.toggle('is-hidden', !s.showSearch);
    el.greeting.classList.toggle('is-hidden', !s.showClock && !s.showDate);

    // 列数
    document.documentElement.style.setProperty('--cols', String(clamp(parseInt(s.columns, 10) || 6, 3, 10)));
  }

  function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

  function renderGrid() {
    // 清理旧图标监听
    for (const dispose of iconDisposers.values()) { try { dispose(); } catch (_) {} }
    iconDisposers.clear();
    el.grid.textContent = '';

    state.shortcuts.forEach((sc) => {
      el.grid.appendChild(createTile(sc));
    });
    el.grid.appendChild(createAddTile());
  }

  function createTile(sc) {
    const node = el.tileTpl.content.firstElementChild.cloneNode(true);
    node.dataset.id = sc.id;
    node.href = sc.url;
    node.title = sc.title || sc.url;
    node.querySelector('.tile-title').textContent = sc.title || hostOf(sc.url) || sc.url;

    const img = node.querySelector('img');
    iconDisposers.set(sc.id, attachIcon(img, sc));

    node.querySelector('.tile-edit').addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openTileDialog(sc);
    });
    node.querySelector('.tile-del').addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      deleteShortcut(sc.id);
    });

    enableDrag(node);
    return node;
  }

  function createAddTile() {
    const a = document.createElement('a');
    a.className = 'tile add';
    a.href = '#';
    a.innerHTML = '<span class="tile-icon">+</span><span class="tile-title">添加网址</span>';
    a.addEventListener('click', (e) => {
      e.preventDefault();
      openTileDialog(null);
    });
    return a;
  }

  /* ============================== 拖拽排序 ============================== */

  let dragId = null;

  function enableDrag(node) {
    node.addEventListener('dragstart', (e) => {
      dragId = node.dataset.id;
      node.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', dragId); } catch (_) {}
    });
    node.addEventListener('dragend', () => {
      dragId = null;
      node.classList.remove('dragging');
      el.grid.querySelectorAll('.drop-target').forEach((n) => n.classList.remove('drop-target'));
    });
    node.addEventListener('dragover', (e) => {
      if (!dragId || node.dataset.id === dragId) return;
      e.preventDefault();
      node.classList.add('drop-target');
    });
    node.addEventListener('dragleave', () => node.classList.remove('drop-target'));
    node.addEventListener('drop', (e) => {
      e.preventDefault();
      node.classList.remove('drop-target');
      if (!dragId || node.dataset.id === dragId) return;
      moveShortcut(dragId, node.dataset.id);
      dragId = null;
    });
  }

  function moveShortcut(fromId, toId) {
    const from = state.shortcuts.findIndex((s) => s.id === fromId);
    const to = state.shortcuts.findIndex((s) => s.id === toId);
    if (from < 0 || to < 0) return;
    const [item] = state.shortcuts.splice(from, 1);
    state.shortcuts.splice(to, 0, item);
    store.save();
    renderGrid();
  }

  /* ============================== 增删改网址 ============================== */

  let editingId = null;

  function openTileDialog(shortcut) {
    editingId = shortcut ? shortcut.id : null;
    el.dlgTitle.textContent = shortcut ? '编辑网址' : '添加网址';
    el.fUrl.value = shortcut ? shortcut.url : '';
    el.fTitle.value = shortcut ? shortcut.title : '';
    el.dialog.showModal();
    setTimeout(() => el.fUrl.focus(), 40);
  }

  function closeTileDialog() {
    editingId = null;
    el.dialog.close();
  }

  function submitTile(e) {
    e.preventDefault();
    const url = normalizeUrl(el.fUrl.value);
    if (!url) {
      el.fUrl.focus();
      el.fUrl.style.borderColor = '#e05656';
      setTimeout(() => { el.fUrl.style.borderColor = ''; }, 1200);
      return;
    }
    const titleRaw = el.fTitle.value.trim();
    const title = titleRaw || hostOf(url) || url;

    if (editingId) {
      const sc = state.shortcuts.find((s) => s.id === editingId);
      if (sc) { sc.url = url; sc.title = title; }
    } else {
      state.shortcuts.push({ id: uid(), url, title });
    }
    store.save();
    closeTileDialog();
    renderGrid();
  }

  function deleteShortcut(id) {
    const sc = state.shortcuts.find((s) => s.id === id);
    if (!sc) return;
    if (!confirm(`删除「${sc.title || hostOf(sc.url)}」？`)) return;
    state.shortcuts = state.shortcuts.filter((s) => s.id !== id);
    store.save();
    renderGrid();
  }

  /* ============================== 时钟 & 搜索 ============================== */

  const GREET = ['凌晨好', '早上好', '上午好', '中午好', '下午好', '傍晚好', '晚上好', '夜深了'];
  const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

  let lastClockKey = '';
  function tickClock() {
    const now = new Date();
    const key = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;
    if (key === lastClockKey) return; // 同一分钟内不重复写 DOM
    lastClockKey = key;

    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    if (el.clock) el.clock.textContent = `${hh}:${mm}`;

    if (el.greeting) {
      const h = now.getHours();
      let gi;
      if (h < 5) gi = 0;
      else if (h < 9) gi = 1;
      else if (h < 11) gi = 2;
      else if (h < 13) gi = 3;
      else if (h < 17) gi = 4;
      else if (h < 19) gi = 5;
      else if (h < 23) gi = 6;
      else gi = 7;
      el.greeting.textContent = GREET[gi];
    }
    if (el.date) {
      el.date.textContent = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 ${WEEK[now.getDay()]}`;
    }
  }

  function isProbablyUrl(text) {
    const t = text.trim();
    if (!t || /\s/.test(t)) return false;
    if (/^(https?|about|chrome|edge|file):\/\//i.test(t)) return true;
    // 仅把「带字母顶级域的域名/可带端口与路径」视为网址，避免把 3.14 之类当网址
    return /^(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(t);
  }

  function doSearch(e) {
    e.preventDefault();
    const raw = el.searchInput.value.trim();
    if (!raw) return;
    if (isProbablyUrl(raw)) {
      const u = normalizeUrl(raw);
      if (u) { location.href = u; return; }
    }
    const eng = currentEngine();
    let tpl = (eng && eng.template) || 'https://www.bing.com/search?q=%s';
    const enc = encodeURIComponent(raw);
    const target = tpl.includes('%s') ? tpl.split('%s').join(enc) : tpl + enc;
    location.href = target;
  }

  /* ============================== 搜索引擎选择 / 自定义 ============================== */

  function currentEngine() {
    return state.engines.find((e) => e.id === state.settings.engine) || state.engines[0];
  }

  function hostFromTemplate(tpl) {
    try {
      const probe = String(tpl).replace(/%s/g, 'test');
      return new URL(probe).hostname.replace(/^www\./i, '');
    } catch (_) {
      return '';
    }
  }

  async function resolveEngineIcon(engine) {
    const host = hostFromTemplate(engine.template);
    const letter = initialAvatar(engine.name || host || '?');
    if (!host) return letter;
    const key = 'engine:' + host;
    try {
      const cached = await iconCacheGet(key);
      if (cached && cached.dataUrl) return cached.dataUrl;
      const siteUrl = 'https://' + host + '/';
      const list = candidateList(siteUrl, []);
      for (const c of list) {
        const info = await tryIconUrl(c);
        if (info && info.dataUrl) { await iconCacheSet(key, info); return info.dataUrl; }
      }
    } catch (_) {}
    return letter;
  }

  function setEngineIcon(img, engine) {
    img.src = initialAvatar(engine.name || '?');
    resolveEngineIcon(engine).then((url) => { if (url && img.isConnected) img.src = url; }).catch(() => {});
  }

  function refreshEngineButton() {
    const eng = currentEngine();
    if (!eng) return;
    el.engineBtn.title = '选择搜索引擎：' + (eng.name || hostFromTemplate(eng.template));
    setEngineIcon(el.engineIcon, eng);
  }

  let engineMenuOpen = false;
  let dragEngineId = null;
  let engineSuppressClickUntil = 0;

  function openEngineMenu() {
    renderEngineList();
    el.engineMenu.hidden = false;
    engineMenuOpen = true;
    el.engineBtn.setAttribute('aria-expanded', 'true');
  }
  function closeEngineMenu() {
    el.engineMenu.hidden = true;
    engineMenuOpen = false;
    el.engineBtn.setAttribute('aria-expanded', 'false');
  }
  function toggleEngineMenu() { engineMenuOpen ? closeEngineMenu() : openEngineMenu(); }

  function renderEngineList() {
    const box = el.engineList;
    box.textContent = '';
    state.engines.forEach((eng) => {
      const row = document.createElement('div');
      row.className = 'engine-item' + (eng.id === state.settings.engine ? ' active' : '');
      row.dataset.id = eng.id;
      row.innerHTML =
        '<img alt="" width="18" height="18" />' +
        '<span class="nm"></span>' +
        '<span class="tools">' +
        '<button type="button" class="eng-edit" title="编辑" aria-label="编辑"><svg viewBox="0 0 24 24"><path d="M4 20h4l10.5-10.5a1.8 1.8 0 0 0 0-2.6l-1.4-1.4a1.8 1.8 0 0 0-2.6 0L4 16v4Z"/><path d="M13.5 6.5 17.5 10.5"/></svg></button>' +
        '<button type="button" class="eng-del" title="删除" aria-label="删除"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
        '</span>';
      row.querySelector('.nm').textContent = eng.name || hostFromTemplate(eng.template);
      setEngineIcon(row.querySelector('img'), eng);

      // 拖拽排序
      row.draggable = true;
      row.addEventListener('dragstart', (ev) => {
        dragEngineId = eng.id;
        row.classList.add('dragging');
        ev.dataTransfer.effectAllowed = 'move';
        try { ev.dataTransfer.setData('text/plain', eng.id); } catch (_) {}
      });
      row.addEventListener('dragend', () => {
        dragEngineId = null;
        engineSuppressClickUntil = Date.now() + 200;
        row.classList.remove('dragging');
        box.querySelectorAll('.drop-target').forEach((n) => n.classList.remove('drop-target'));
      });
      row.addEventListener('dragover', (ev) => {
        if (!dragEngineId || dragEngineId === eng.id) return;
        ev.preventDefault();
        row.classList.add('drop-target');
      });
      row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
      row.addEventListener('drop', (ev) => {
        ev.preventDefault();
        row.classList.remove('drop-target');
        engineSuppressClickUntil = Date.now() + 200;
        if (!dragEngineId || dragEngineId === eng.id) return;
        moveEngine(dragEngineId, eng.id);
        dragEngineId = null;
      });

      row.addEventListener('click', (ev) => {
        if (Date.now() < engineSuppressClickUntil) return;
        if (ev.target.closest('.eng-edit') || ev.target.closest('.eng-del')) return;
        selectEngine(eng.id);
      });
      row.querySelector('.eng-edit').addEventListener('click', (ev) => { ev.stopPropagation(); openEngineDialog(eng); });
      row.querySelector('.eng-del').addEventListener('click', (ev) => { ev.stopPropagation(); deleteEngine(eng.id); });
      box.appendChild(row);
    });
  }

  function selectEngine(id) {
    state.settings.engine = id;
    store.save();
    refreshEngineButton();
    closeEngineMenu();
    el.searchInput.focus();
  }

  function moveEngine(fromId, toId) {
    const from = state.engines.findIndex((e) => e.id === fromId);
    const to = state.engines.findIndex((e) => e.id === toId);
    if (from < 0 || to < 0 || from === to) return;
    const [item] = state.engines.splice(from, 1);
    state.engines.splice(to, 0, item);
    store.save();
    renderEngineList();
  }

  let editingEngineId = null;

  function openEngineDialog(engine) {
    editingEngineId = engine ? engine.id : null;
    $('#engine-dialog-title').textContent = engine ? '编辑搜索引擎' : '添加搜索引擎';
    $('#engine-name').value = engine ? engine.name : '';
    $('#engine-url').value = engine ? engine.template : '';
    el.engineDialog.showModal();
    closeEngineMenu();
    setTimeout(() => $('#engine-name').focus(), 40);
  }
  function closeEngineDialog() { editingEngineId = null; el.engineDialog.close(); }

  function submitEngine(e) {
    e.preventDefault();
    const name = $('#engine-name').value.trim();
    let tpl = $('#engine-url').value.trim();
    const urlField = $('#engine-url');
    if (!tpl || !/^https?:\/\//i.test(tpl)) {
      urlField.style.borderColor = '#e05656';
      setTimeout(() => { urlField.style.borderColor = ''; }, 1200);
      return;
    }
    if (!tpl.includes('%s')) tpl = tpl + (tpl.includes('?') ? '&' : '?') + 'q=%s';
    const finalName = name || hostFromTemplate(tpl) || '搜索引擎';
    if (editingEngineId) {
      const en = state.engines.find((x) => x.id === editingEngineId);
      if (en) { en.name = finalName; en.template = tpl; }
    } else {
      state.engines.push({ id: 'eng-' + uid(), name: finalName, template: tpl });
    }
    store.save();
    closeEngineDialog();
    refreshEngineButton();
    if (engineMenuOpen) renderEngineList();
  }

  function deleteEngine(id) {
    const en = state.engines.find((x) => x.id === id);
    if (!en) return;
    state.engines = state.engines.filter((x) => x.id !== id);
    // 全部删完则自动恢复一个默认引擎，避免搜索不可用
    if (!state.engines.length) {
      state.engines = BUILTIN_ENGINES.map((e) => ({ ...e }));
    }
    if (!state.engines.some((e) => e.id === state.settings.engine)) {
      state.settings.engine = state.engines[0].id;
    }
    store.save();
    refreshEngineButton();
    renderEngineList();
  }

  /* ============================== 设置面板 ============================== */

  let uiBound = false;

  function openSettings() {
    syncSettingsUI();
    el.settings.classList.add('open');
    el.settings.setAttribute('aria-hidden', 'false');
    el.scrim.hidden = false;
  }

  function closeSettings() {
    el.settings.classList.remove('open');
    el.settings.setAttribute('aria-hidden', 'true');
    el.scrim.hidden = true;
  }

  function syncSettingsUI() {
    const s = state.settings;

    document.querySelectorAll('#bg-type button').forEach((b) => {
      b.classList.toggle('active', b.dataset.type === s.backgroundType);
    });
    document.querySelectorAll('.field').forEach((f) => {
      f.classList.toggle('active', f.dataset.when === s.backgroundType);
    });

    $('#bg-color').value = /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#0f172a';
    $('#bg-blur').value = String(s.blur || 0);
    $('#bg-blur-val').textContent = `${s.blur || 0}px`;
    const dimPct = Math.round((Number(s.dim) || 0) * 100);
    $('#bg-dim').value = String(dimPct);
    $('#bg-dim-val').textContent = `${dimPct}%`;

    $('#opt-clock').checked = !!s.showClock;
    $('#opt-date').checked = !!s.showDate;
    $('#opt-search').checked = !!s.showSearch;
    $('#opt-cols').value = String(s.columns || 6);
    $('#opt-cols-val').textContent = String(s.columns || 6);

    const userInput = $('#sync-user');
    if (userInput && document.activeElement !== userInput) userInput.value = getSyncUser();
    const passInput = $('#sync-pass');
    if (passInput && document.activeElement !== passInput) passInput.value = syncPassword;

    renderGradientSwatches();
  }

  function renderGradientSwatches() {
    const box = $('#gradient-list');
    box.textContent = '';
    GRADIENTS.forEach((g) => {
      const d = document.createElement('button');
      d.type = 'button';
      d.className = 'swatch' + (state.settings.gradient === g.css ? ' active' : '');
      d.style.background = g.css;
      d.title = g.name;
      d.addEventListener('click', () => {
        state.settings.gradient = g.css;
        state.settings.backgroundType = 'gradient';
        saveAndApply();
        syncSettingsUI();
      });
      box.appendChild(d);
    });
  }

  function saveAndApply() {
    applySettings();
    store.save();
  }

  let saveTimer = null;
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => store.save(), 200);
  }

  /* ---------- 导入 / 导出配置 ---------- */

  let toastTimer = null;
  function showToast(text) {
    if (!el.toast) {
      const t = document.createElement('div');
      t.className = 'toast';
      document.body.appendChild(t);
      el.toast = t;
    }
    el.toast.textContent = text;
    // 强制重排后再加 show，保证重复弹提示时也能触发过渡
    void el.toast.offsetWidth;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2200);
  }

  function exportConfig() {
    try {
      const payload = {
        app: 'edge-newtab',
        type: 'config',
        version: 1,
        exportedAt: new Date().toISOString(),
        state: clone(state)
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
      const a = document.createElement('a');
      a.href = url;
      a.download = `edge-newtab-config-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('配置已导出');
    } catch (e) {
      console.warn('[newtab] export failed', e);
      showToast('导出失败：' + (e && e.message ? e.message : e));
    }
  }

  function importConfigFromFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        // 兼容 { state:{...} } 与直接 {...state} 两种结构
        const rawState = parsed && typeof parsed === 'object' && parsed.state && typeof parsed.state === 'object'
          ? parsed.state
          : parsed;
        if (!rawState || typeof rawState !== 'object') throw new Error('文件内容不是有效的配置对象');
        state = normalize(rawState);
        saveAndApply();
        renderGrid();
        refreshEngineButton();
        if (engineMenuOpen) closeEngineMenu();
        syncSettingsUI();
        showToast('配置已导入');
      } catch (e) {
        console.warn('[newtab] import failed', e);
        showToast('导入失败：' + (e && e.message ? e.message : e));
      }
    };
    reader.onerror = () => showToast('读取文件失败');
    reader.readAsText(file);
  }

  /* ---------- 云同步（Cloudflare Pages Functions + KV，账号 + 密码） ---------- */

  let syncPassword = ''; // 密码仅驻留内存，不写入本地存储

  function getSyncUser() {
    try { return localStorage.getItem(SYNC_USER_KEY) || ''; } catch (_) { return ''; }
  }
  function setSyncUser(user) {
    try {
      if (user) localStorage.setItem(SYNC_USER_KEY, user);
      else localStorage.removeItem(SYNC_USER_KEY);
    } catch (_) {}
  }
  function getSyncMeta() {
    try { return JSON.parse(localStorage.getItem(SYNC_META_KEY) || 'null'); } catch (_) { return null; }
  }
  function setSyncMeta(meta) {
    try { localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta)); } catch (_) {}
  }
  function syncStatus(text) {
    const node = $('#sync-status');
    if (node) node.textContent = text;
  }
  function validSyncUser(user) {
    return typeof user === 'string' && user.length >= 3 && user.length <= 64 && !/\s/.test(user);
  }
  function validSyncPassword(pass) {
    return typeof pass === 'string' && pass.length >= 6 && pass.length <= 128;
  }
  function readSyncCreds() {
    const user = ($('#sync-user')?.value || '').trim();
    const pass = $('#sync-pass')?.value || '';
    return { user, pass };
  }

  async function syncUpload() {
    const { user, pass } = readSyncCreds();
    if (!validSyncUser(user)) { syncStatus('账号需 3–64 位，且不含空格'); return; }
    if (!validSyncPassword(pass)) { syncStatus('密码需 6–128 位'); return; }
    syncPassword = pass;
    setSyncUser(user);
    syncStatus('上传中…');
    try {
      const res = await fetch('api/sync?user=' + encodeURIComponent(user), {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: pass, updatedAt: Date.now(), data: state })
      });
      if (res.status === 401) { syncStatus('密码错误，无法覆盖云端已有的账号数据'); return; }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const out = await res.json();
      const at = Number(out.updatedAt) || Date.now();
      setSyncMeta({ user, updatedAt: at });
      if (out.registered) {
        syncStatus('已创建账号并上传（' + new Date(at).toLocaleString() + '）');
        showToast('账号已创建，数据已上传');
      } else {
        syncStatus('已上传到云端（' + new Date(at).toLocaleString() + '）');
        showToast('已上传到云端');
      }
    } catch (e) {
      syncStatus('上传失败：' + (e && e.message ? e.message : e));
    }
  }

  async function syncDownload() {
    const { user, pass } = readSyncCreds();
    if (!validSyncUser(user)) { syncStatus('账号需 3–64 位，且不含空格'); return; }
    if (!validSyncPassword(pass)) { syncStatus('密码需 6–128 位'); return; }
    syncPassword = pass;
    setSyncUser(user);
    syncStatus('读取中…');
    try {
      const res = await fetch('api/sync?user=' + encodeURIComponent(user), {
        headers: { accept: 'application/json', 'x-sync-password': pass }
      });
      if (res.status === 401) { syncStatus('密码错误'); return; }
      if (res.status === 404) { syncStatus('该账号在云端还没有备份'); return; }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const out = await res.json();
      if (!out || !out.found || !out.data) { syncStatus('云端没有备份'); return; }
      state = normalize(out.data);
      saveAndApply();
      renderGrid();
      refreshEngineButton();
      if (engineMenuOpen) closeEngineMenu();
      syncSettingsUI();
      const at = Number(out.updatedAt) || Date.now();
      setSyncMeta({ user, updatedAt: at });
      syncStatus('已从云端恢复（' + new Date(at).toLocaleString() + '）');
      showToast('已从云端恢复');
    } catch (e) {
      syncStatus('恢复失败：' + (e && e.message ? e.message : e));
    }
  }

  function bindSettings() {
    if (uiBound) return;
    uiBound = true;

    $('#btn-settings').addEventListener('click', openSettings);
    $('#close-settings').addEventListener('click', closeSettings);
    el.scrim.addEventListener('click', closeSettings);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && el.settings.classList.contains('open')) closeSettings();
    });

    // 背景类型切换
    document.querySelectorAll('#bg-type button').forEach((b) => {
      b.addEventListener('click', () => {
        state.settings.backgroundType = b.dataset.type;
        if (b.dataset.type === 'image' && !state.settings.image) {
          // 无图片时允许切换，但提示需上传/粘贴
        }
        saveAndApply();
        syncSettingsUI();
      });
    });

    // 本地图片
    $('#bg-file').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      if (!/^image\//.test(file.type)) return;
      const reader = new FileReader();
      reader.onload = () => {
        state.settings.image = String(reader.result || '');
        state.settings.backgroundType = 'image';
        saveAndApply();
        syncSettingsUI();
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    });

    // 图片链接
    $('#bg-url-apply').addEventListener('click', () => {
      const val = $('#bg-url').value.trim();
      if (!/^(https?:|data:image\/)/i.test(val)) {
        $('#bg-url').style.borderColor = '#e05656';
        setTimeout(() => { $('#bg-url').style.borderColor = ''; }, 1200);
        return;
      }
      state.settings.image = val;
      state.settings.backgroundType = 'image';
      saveAndApply();
      syncSettingsUI();
    });

    $('#bg-clear').addEventListener('click', () => {
      state.settings.image = '';
      state.settings.backgroundType = 'gradient';
      saveAndApply();
      syncSettingsUI();
    });

    // 纯色
    $('#bg-color').addEventListener('input', (e) => {
      state.settings.color = e.target.value;
      state.settings.backgroundType = 'color';
      applySettings();
      scheduleSave();
    });
    $('#bg-color').addEventListener('change', syncSettingsUI);

    // 模糊 / 遮罩（拖动时只更新样式，停止后再落盘，避免频繁写大图）
    $('#bg-blur').addEventListener('input', (e) => {
      state.settings.blur = parseInt(e.target.value, 10) || 0;
      $('#bg-blur-val').textContent = `${state.settings.blur}px`;
      applySettings();
      scheduleSave();
    });
    $('#bg-dim').addEventListener('input', (e) => {
      state.settings.dim = (parseInt(e.target.value, 10) || 0) / 100;
      $('#bg-dim-val').textContent = `${Math.round(state.settings.dim * 100)}%`;
      applySettings();
      scheduleSave();
    });

    // 显示开关
    $('#opt-clock').addEventListener('change', (e) => { state.settings.showClock = e.target.checked; saveAndApply(); });
    $('#opt-date').addEventListener('change', (e) => { state.settings.showDate = e.target.checked; saveAndApply(); });
    $('#opt-search').addEventListener('change', (e) => { state.settings.showSearch = e.target.checked; saveAndApply(); });
    $('#opt-cols').addEventListener('input', (e) => {
      state.settings.columns = parseInt(e.target.value, 10) || 6;
      $('#opt-cols-val').textContent = String(state.settings.columns);
      saveAndApply();
    });

    // 导出 / 导入配置
    $('#export-config').addEventListener('click', exportConfig);
    $('#import-config').addEventListener('click', () => $('#import-file').click());
    $('#import-file').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      importConfigFromFile(file);
      e.target.value = '';
    });

    // 云同步（账号 + 密码）
    $('#sync-upload').addEventListener('click', syncUpload);
    $('#sync-download').addEventListener('click', syncDownload);
    $('#sync-user').addEventListener('change', (e) => {
      const user = e.target.value.trim();
      if (validSyncUser(user)) { setSyncUser(user); syncStatus('已记住账号，可上传或从云端恢复'); }
      else if (!user) { setSyncUser(''); syncStatus('已清除本机账号'); }
      else { syncStatus('账号需 3–64 位，且不含空格'); }
    });
    $('#sync-pass').addEventListener('input', (e) => { syncPassword = e.target.value; });

    // 恢复默认
    $('#reset-all').addEventListener('click', () => {
      if (!confirm('恢复默认外观设置？已添加的网址会保留。')) return;
      const keepShortcuts = state.shortcuts;
      state = clone(DEFAULTS);
      state.shortcuts = keepShortcuts;
      saveAndApply();
      syncSettingsUI();
    });
  }

  /* ============================== 主入口 ============================== */

  async function init() {
    cacheDom();
    state = await store.load();
    applySettings();
    renderGrid();
    tickClock();
    setInterval(tickClock, 1000);

    el.searchForm.addEventListener('submit', doSearch);
    $('#tile-form').addEventListener('submit', submitTile);
    $('#tile-cancel').addEventListener('click', closeTileDialog);
    el.dialog.addEventListener('cancel', () => { editingId = null; });

    // 搜索引擎选择 / 自定义
    refreshEngineButton();
    el.engineBtn.addEventListener('click', (e) => { e.preventDefault(); toggleEngineMenu(); });
    $('#engine-add').addEventListener('click', () => openEngineDialog(null));
    $('#engine-form').addEventListener('submit', submitEngine);
    $('#engine-cancel').addEventListener('click', closeEngineDialog);
    el.engineDialog.addEventListener('cancel', () => { editingEngineId = null; });
    document.addEventListener('click', (e) => {
      if (engineMenuOpen && !e.target.closest('#engine-menu') && !e.target.closest('#engine-btn')) closeEngineMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && engineMenuOpen) closeEngineMenu();
    });

    bindSettings();

    // 快捷键 "/" 聚焦搜索框（输入框/下拉/弹窗内不触发）
    document.addEventListener('keydown', (e) => {
      if (e.key !== '/') return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (el.dialog.open || el.engineDialog.open || el.settings.classList.contains('open')) return;
      e.preventDefault();
      el.searchInput.focus();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
