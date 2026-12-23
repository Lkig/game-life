/* ==========================================================================
   Game Life — static reader
   Classic script (no modules / no fetch) so the site also works from file://.
   Data comes from data/games.js (generated); the editor layer is injected only
   by the local studio server.
   ========================================================================== */
(function () {
  'use strict';

  var DATA = window.__GL_DATA__ || { meta: {}, games: [] };
  var IS_STUDIO = !!window.__GL_STUDIO__;
  var PUBLIC_BASE = window.__GL_PUBLIC_URL__ || (location.protocol.indexOf('http') === 0
    ? location.href.split('?')[0].split('#')[0]
    : 'https://lkig.github.io/game-life/');

  var PALETTE = ['#e6b767', '#74b8ab', '#dd8e76', '#7c9ed9', '#b08cc0', '#a6b37d', '#c98a5b', '#7fa7c9'];
  var PLACEHOLDER_GRADIENTS = [
    ['#5b3a4a', '#1d1622'], ['#2d4a55', '#141a22'], ['#4c452e', '#1a1712'], ['#3a3f63', '#151522'],
    ['#4d3558', '#181320'], ['#2e4a3d', '#121a16'], ['#5a3d2b', '#1b1410'], ['#35405f', '#131722']
  ];
  var RATING_BINS = [
    { label: '&lt;7', lo: -Infinity, hi: 7, color: '#6f7a99' },
    { label: '7–7.9', lo: 7, hi: 8, color: '#6fa6a0' },
    { label: '8–8.4', lo: 8, hi: 8.5, color: '#9db07d' },
    { label: '8.5–8.9', lo: 8.5, hi: 9, color: '#e6b767' },
    { label: '9+', lo: 9, hi: Infinity, color: '#f6d28c' }
  ];
  var KIND_LABELS = { base: '', demo: 'DEMO', dlc: 'DLC', mod: 'MOD' };
  var EXT_STATUS_LABELS = { playing: '在玩', other: '其他' };
  var EXT_STATUS_ORDER = ['playing', 'other'];
  var EXT_SOURCE_LABELS = { steam: 'Steam', heybox: '小黑盒', epic: 'Epic', xbox: 'Xbox', psn: 'PSN', wegame: 'WeGame', manual: '手动', other: '其他' };

  var state = {
    data: DATA,
    year: null,
    view: 'wall',
    search: '',
    platform: '',
    genre: '',
    sort: 'newest',
    kindFilter: 'all',
    extSearch: '',
    extStatus: 'all',
    modalId: null,
    modalExternalId: null,
    lastFocus: null,
    animate: true
  };

  // ---- tiny DOM / formatting helpers -------------------------------------- //
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtNum(value, digits) {
    if (value == null || value === '' || isNaN(Number(value))) return '—';
    var d = digits == null ? 1 : digits;
    return Number(value).toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: d });
  }
  function round1(value) { return Math.round((Number(value) || 0) * 10) / 10; }
  function fmtRating(value) {
    if (value == null || value === '' || isNaN(Number(value))) return '—';
    return Number(value).toFixed(1);
  }
  function fmtDateDot(date) { return String(date || '').replace(/-/g, '.'); }
  function fmtDateLong(date) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
    return m ? m[1] + ' 年 ' + Number(m[2]) + ' 月 ' + Number(m[3]) + ' 日' : String(date || '');
  }
  function fmtStamp(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function fmtDays(raw) {
    if (!raw) return '';
    var m = /^(\d+(?:\.\d+)?)\s*(?:d|D|天)?$/.exec(String(raw).trim());
    return m ? m[1] + ' 天' : String(raw);
  }
  function fmtHoursShort(hours) {
    if (hours == null) return '';
    return fmtNum(hours, 1) + ' h';
  }
  function icon(name, extraClass) {
    return '<svg class="' + (extraClass || '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }
  function hashString(text) {
    var hash = 0;
    for (var i = 0; i < text.length; i++) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
    return Math.abs(hash);
  }
  function games() { return state.data.games || []; }
  function gameById(id) {
    var list = games();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  var _mainTitleKeyCache = null;
  var _mainTitleKeySource = null;
  function titleKeyVariants(value) {
    if (!value) return [];
    var raw = String(value).replace(/[™®©]/g, '');
    if (raw.normalize) raw = raw.normalize('NFKC');
    var parts = [raw];
    raw.split(/[\/／|｜]/).forEach(function (p) { if (p.trim()) parts.push(p.trim()); });
    if (raw.indexOf(' - ') !== -1) parts.push(raw.split(' - ')[0]);
    parts.slice().forEach(function (piece) {
      var pl = piece.toLowerCase();
      if (/[a-z]/.test(pl) && /[\u4e00-\u9fff\u3040-\u30ff]/.test(pl)) {
        var latin = (pl.match(/[a-z0-9]+/g) || []).join('');
        var cjk = (pl.match(/[\u4e00-\u9fff\u3040-\u30ff]+/g) || []).join('');
        if (latin.length >= 4) parts.push(latin);
        if (cjk.length >= 2) parts.push(cjk);
      }
    });
    var out = {};
    parts.forEach(function (part) {
      var base = (part.toLowerCase().match(/[a-z0-9\u4e00-\u9fff\u3040-\u30ff]/g) || []).join('');
      if (base.length < 2) return;
      var candidates = [base];
      var trimmed = base.replace(/(重制版|重置版|次世代版|完全版|决定版|导演剪辑版|终极版|豪华版|增强版|加强版|高清版|复刻版|第一章|第二章|第三章|序章)$/, '');
      if (trimmed.length >= 2) candidates.push(trimmed);
      candidates.slice().forEach(function (c) {
        [['加强版', '增强版'], ['线形', '线性'], ['再见了', '再见'], ['生化危机8村庄', '生化危机村庄']].forEach(function (pair) {
          if (c.indexOf(pair[0]) !== -1) candidates.push(c.split(pair[0]).join(pair[1]));
        });
      });
      candidates.slice().forEach(function (c) {
        var loose = c.replace(/[的了]/g, '');
        if (loose.length >= 2) candidates.push(loose);
      });
      candidates.forEach(function (k) { if (k.length >= 2) out[k] = 1; });
    });
    return Object.keys(out);
  }
  function externalVisible(item) {
    if (!(Number(item && item.playtime_hours) > 0)) return false;
    var gamesList = state.data.games || [];
    if (_mainTitleKeySource !== gamesList) {
      _mainTitleKeySource = gamesList;
      _mainTitleKeyCache = {};
      gamesList.forEach(function (g) {
        titleKeyVariants(g.name_cn).concat(titleKeyVariants(g.name_en)).forEach(function (k) { _mainTitleKeyCache[k] = 1; });
      });
    }
    var keys = titleKeyVariants(item.name_cn).concat(titleKeyVariants(item.name_en));
    for (var i = 0; i < keys.length; i++) if (_mainTitleKeyCache[keys[i]]) return false;
    return true;
  }
  function externalGames() { return (state.data.external || []).filter(externalVisible); }
  function externalById(id) {
    var list = externalGames();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function kindOf(g) { return (g && g.kind) || 'base'; }
  function extBucket(item) { return item && item.status === 'playing' ? 'playing' : 'other'; }
  function parentOf(g) {
    if (!g || !g.parent_id || kindOf(g) === 'base') return null;
    return gameById(g.parent_id);
  }
  function childrenOf(id) {
    return games().filter(function (g) { return g.parent_id === id && kindOf(g) !== 'base'; });
  }
  function kindChipMarkup(g) {
    var kind = kindOf(g);
    if (kind === 'base') return '';
    return '<span class="kind-chip kind-' + kind + '">' + KIND_LABELS[kind] + '</span>';
  }
  function workBadgeMarkup(g) {
    var kind = kindOf(g);
    if (kind !== 'base') {
      return '<span class="work-badge work-badge-' + kind + '">' + KIND_LABELS[kind] + '</span>';
    }
    var children = childrenOf(g.id);
    if (!children.length) return '';
    var demo = children.filter(function (c) { return kindOf(c) === 'demo'; }).length;
    var dlc = children.filter(function (c) { return kindOf(c) === 'dlc'; }).length;
    var mod = children.filter(function (c) { return kindOf(c) === 'mod'; }).length;
    var parts = [];
    if (demo) parts.push('含试玩' + (demo > 1 ? ' ×' + demo : ''));
    if (dlc) parts.push('＋DLC' + (dlc > 1 ? ' ×' + dlc : ''));
    if (mod) parts.push('＋MOD' + (mod > 1 ? ' ×' + mod : ''));
    return '<span class="work-badge work-badge-chapters">' + parts.join(' · ') + '</span>';
  }
  function years() {
    var set = {};
    games().forEach(function (g) { if (g.date) set[String(g.date).slice(0, 4)] = true; });
    return Object.keys(set).filter(function (y) { return /^\d{4}$/.test(y); }).sort().reverse();
  }
  function gamesInYear(year) {
    if (year === 'all' || !year) return games().slice();
    return games().filter(function (g) { return String(g.date || '').slice(0, 4) === year; });
  }
  function coverUrl(g) {
    if (!g || !g.cover) return '';
    var version = g.cover_source && typeof g.cover_source.updated === 'number' ? '?v=' + Math.floor(g.cover_source.updated) : '';
    return './' + g.cover + version;
  }
  function coverBgUrl(g) {
    var url = coverUrl(g);
    // CSS custom properties resolve url() against the stylesheet; make it absolute.
    return url ? 'url("' + new URL(url, document.baseURI).href + '")' : 'none';
  }
  function shortYear(date) { return String(date || '').slice(0, 4); }

  function fallbackMarkup(g) {
    var name = g.name_cn || g.name_en || '未命名';
    var palette = PLACEHOLDER_GRADIENTS[hashString(String(g.id) + name) % PLACEHOLDER_GRADIENTS.length];
    var mark = name.trim().charAt(0) || '?';
    return '<div class="poster-fallback" style="--pa:' + palette[0] + ';--pb:' + palette[1] + '" role="img" aria-label="' + esc(name) + ' 封面占位图">' +
      '<div class="ph-top"><span>GAME LIFE</span><span>' + esc(shortYear(g.date)) + '</span></div>' +
      '<span class="ph-mark">' + esc(mark) + '</span>' +
      '<div><span class="ph-rule"></span><span class="ph-title">' + esc(name) + '</span></div></div>';
  }
  function posterMarkup(g, opts) {
    opts = opts || {};
    if (g.cover) {
      return '<img src="' + esc(coverUrl(g)) + '" alt="' + esc(g.name_cn) + ' 封面" loading="' + (opts.loading || 'lazy') + '" decoding="async" data-fallback="poster" data-game-id="' + esc(g.id) + '"' + (opts.loading === 'eager' ? ' fetchpriority="high"' : '') + '>';
    }
    return fallbackMarkup(g);
  }
  function coverThumb(g, cls) {
    if (g.cover) return '<img src="' + esc(coverUrl(g)) + '" alt="" loading="lazy" decoding="async" data-fallback="poster" data-game-id="' + esc(g.id) + '">';
    var name = g.name_cn || '?';
    return '<span class="' + cls + '" aria-hidden="true">' + esc(name.trim().charAt(0)) + '</span>';
  }

  function iconEl(name, size) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    if (size) { svg.style.width = size + 'px'; svg.style.height = size + 'px'; }
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-' + name);
    svg.appendChild(use);
    svg.setAttribute('aria-hidden', 'true');
    return svg;
  }

  // ---- statistics --------------------------------------------------------- //
  function computeStats(list) {
    var totalHours = 0, rated = [], ratingSum = 0, platformSet = {};
    var genreHours = {}, genreCount = {};
    list.forEach(function (g) {
      var h = Number(g.playtime_hours) || 0;
      totalHours += h;
      if (g.rating != null && !isNaN(Number(g.rating))) { rated.push(g); ratingSum += Number(g.rating); }
      var platform = g.platform || '其他';
      platformSet[platform] = true;
      (g.genres || []).forEach(function (name) {
        genreHours[name] = (genreHours[name] || 0) + h;
        genreCount[name] = (genreCount[name] || 0) + 1;
      });
    });
    var genreNames = Object.keys(genreCount).sort(function (a, b) {
      return (genreHours[b] - genreHours[a]) || (genreCount[b] - genreCount[a]) || a.localeCompare(b, 'zh');
    });
    // "其他" is a catch-all tag; prefer a named genre when one exists.
    var realGenreNames = genreNames.filter(function (name) { return name !== '其他'; });
    var topGenreName = realGenreNames[0] || genreNames[0] || null;
    var topGenre = topGenreName ? { name: topGenreName, hours: round1(genreHours[topGenreName] || 0), count: genreCount[topGenreName] } : null;
    var byRating = list.slice().sort(function (a, b) {
      return ((b.rating == null ? -1 : b.rating) - (a.rating == null ? -1 : a.rating)) ||
        ((b.playtime_hours == null ? -1 : b.playtime_hours) - (a.playtime_hours == null ? -1 : a.playtime_hours)) ||
        String(b.date).localeCompare(String(a.date)) || String(a.id).localeCompare(String(b.id));
    });
    var byHours = list.slice().sort(function (a, b) {
      return ((b.playtime_hours == null ? -1 : b.playtime_hours) - (a.playtime_hours == null ? -1 : a.playtime_hours)) ||
        ((b.rating == null ? -1 : b.rating) - (a.rating == null ? -1 : a.rating)) ||
        String(b.date).localeCompare(String(a.date));
    });
    var favorite = rated.length ? byRating[0] : (byHours[0] || null);
    var workCount = list.filter(function (g) { return kindOf(g) === 'base'; }).length;
    return {
      count: workCount,
      entryCount: list.length,
      extraCount: list.length - workCount,
      totalHours: round1(totalHours),
      ratedCount: rated.length,
      avgRating: rated.length ? ratingSum / rated.length : null,
      favorite: favorite,
      hasRatingFavorite: rated.length > 0,
      longest: byHours.length && byHours[0].playtime_hours != null ? byHours[0] : null,
      topGenre: topGenre,
      platformCount: Object.keys(platformSet).length,
      genreHours: genreHours,
      genreCount: genreCount
    };
  }

  // ---- HERO --------------------------------------------------------------- //
  function renderHero() {
    var year = state.year;
    var list = gamesInYear(year);
    var stats = computeStats(list);
    var allStats = computeStats(games());
    var allYears = years();

    // year switcher
    var switcher = $('#yearSwitcher');
    switcher.innerHTML = allYears.concat(['all']).map(function (y) {
      var active = String(state.year) === y;
      return '<button type="button" role="tab" aria-selected="' + active + '" class="year-pill' + (active ? ' is-active' : '') + '" data-year="' + y + '">' + (y === 'all' ? '全部' : y) + '</button>';
    }).join('');

    var titleYear = year === 'all' ? '这些年' : year + ' 年';
    $('#heroTitle').innerHTML = titleYear + '，我把 <em>' + fmtNum(stats.totalHours, 1) + '</em> 小时<br>交给了 <em>' + stats.count + '</em> 个世界。';
    $('#heroYearLabel').textContent = year === 'all' ? 'ALL TIME' : year;
    $('#heroWatermark').textContent = year === 'all' ? 'ALL' : year;

    // lead sentence: two deliberate lines (opening fact / personal highlight)
    var leadLine1, leadLine2 = [];
    var extraBit = stats.extraCount ? '，另有 <strong>' + stats.extraCount + '</strong> 个试玩 / DLC / MOD 条目' : '';
    if (year === 'all') {
      var startYear = allYears[allYears.length - 1] || '—';
      var endYear = allYears[0] || '—';
      leadLine1 = '从 <strong>' + esc(startYear) + '</strong> 到 <strong>' + esc(endYear) + '</strong>，<strong>' + stats.count + '</strong> 款本体游戏走过 <strong>' + stats.platformCount + '</strong> 个平台' + extraBit + '。';
    } else {
      leadLine1 = '今年玩了 <strong>' + stats.count + '</strong> 款本体游戏，走过 <strong>' + stats.platformCount + '</strong> 个平台' + extraBit + '。';
    }
    if (stats.topGenre) leadLine2.push('最常玩<strong class="nowrap">「' + esc(stats.topGenre.name) + '」</strong>');
    if (stats.favorite) {
      var favPrefix = stats.hasRatingFavorite ? (year === 'all' ? '历年最爱' : '年度最爱') : '玩得最多的是';
      leadLine2.push(favPrefix + '<strong class="nowrap">《' + esc(stats.favorite.name_cn) + '》</strong>');
    }
    $('#heroLead').innerHTML = leadLine1 + (leadLine2.length ? '<br>' + leadLine2.join('，') + '。' : '');

    // stats
    var avgHtml = stats.avgRating != null
      ? fmtRating(stats.avgRating) + '<small>/ 10</small>'
      : '<span class="hstat-na">—</span>';
    $('#heroStats').innerHTML =
      '<div class="hstat"><dt>游玩时长</dt><dd>' + fmtNum(stats.totalHours, 1) + '<small>小时</small></dd></div>' +
      '<div class="hstat"><dt>本体游戏</dt><dd>' + stats.count + '<small>款</small></dd></div>' +
      '<div class="hstat"><dt>平均评分</dt><dd>' + avgHtml + '</dd></div>';

    // tags
    var tags = '';
    if (stats.topGenre) {
      tags += '<span class="hero-tag">' + icon('spark') + '<span class="tag-label">最常玩的类型</span><b>' + esc(stats.topGenre.name) + '</b><span class="tag-extra">' +
        (stats.topGenre.hours > 0 ? fmtNum(stats.topGenre.hours, stats.topGenre.hours >= 100 ? 0 : 1) + ' h' : stats.topGenre.count + ' 款') + '</span></span>';
    }
    if (stats.longest) {
      tags += '<span class="hero-tag">' + icon('clock') + '<span class="tag-label">投入最多</span><b>' + esc(stats.longest.name_cn) + '</b><span class="tag-extra">' + fmtHoursShort(stats.longest.playtime_hours) + '</span></span>';
    }
    $('#heroTags').innerHTML = tags;

    // featured game
    var feature = $('#heroFeature');
    var ambient = $('#heroAmbient');
    if (stats.favorite) {
      var fav = stats.favorite;
      feature.innerHTML =
        '<div class="feature-kicker">' + icon('award') + (year === 'all' ? '历年最爱' : '年度最爱') +
        '<span class="feature-kicker-en">' + (year === 'all' ? "ALL-TIME FAVOURITE" : "GAME OF THE YEAR") + '</span></div>' +
        '<button type="button" class="feature-poster" data-open="' + esc(fav.id) + '" aria-label="查看《' + esc(fav.name_cn) + '》详情">' +
        posterMarkup(fav, { loading: 'eager' }) +
        (fav.rating != null ? '<span class="feature-badge">' + icon('star') + fmtRating(fav.rating) + '<small>/ 10</small></span>' : '') +
        '</button>' +
        '<div class="feature-caption"><strong>' + esc(fav.name_cn) + '</strong><span>' +
        esc(fav.name_en || (shortYear(fav.date) + ' · ' + (fav.platform || '其他'))) + '</span></div>';
      ambient.style.setProperty('--hero-cover', coverBgUrl(fav));
    } else {
      feature.innerHTML = '';
      ambient.style.setProperty('--hero-cover', 'none');
    }

    // footer line under hero (all-time totals)
    var firstYear = allYears[allYears.length - 1] || '—';
    var lastYear = allYears[0] || '—';
    $('#heroFootLine').innerHTML =
      '<span class="foot-item">' + icon('calendar') + firstYear + ' — ' + lastYear + '</span>' +
      '<span class="foot-item">' + icon('gamepad') + '<span class="foot-em">' + allStats.count + '</span> 部作品 · <span class="foot-em">' + allStats.entryCount + '</span> 条记录</span>' +
      '<span class="foot-item">' + icon('clock') + '累计 <span class="foot-em">' + fmtNum(allStats.totalHours, 1) + ' h</span></span>' +
      '<span class="foot-item">' + icon('spark') + '<span class="foot-em">' + allStats.platformCount + '</span> 个平台</span>';

    $('#headerMeta').textContent = allStats.count + ' 部 · ' + fmtNum(allStats.totalHours, 1) + ' h';
    var updated = fmtStamp(state.data.meta && state.data.meta.updated);
    $('#footerMeta').innerHTML = '共 ' + allStats.count + ' 部本体作品 · ' + allStats.entryCount + ' 条游玩记录 · 累计 ' + fmtNum(allStats.totalHours, 1) + ' 小时 · 平均 ' + fmtRating(allStats.avgRating) + ' 分' +
      (updated ? '<br>最后更新 ' + esc(updated) : '');
  }

  // ---- COLLECTION --------------------------------------------------------- //
  function fillSelect(el, allLabel, values, current) {
    el.innerHTML = '<option value="">' + allLabel + '</option>' + values.map(function (v) {
      return '<option value="' + esc(v) + '"' + (v === current ? ' selected' : '') + '>' + esc(v) + '</option>';
    }).join('');
    if (current && values.indexOf(current) === -1) el.value = '';
  }
  function refreshFilterOptions() {
    var platformCount = {}, genreCount = {};
    games().forEach(function (g) {
      var p = g.platform || '其他';
      platformCount[p] = (platformCount[p] || 0) + 1;
      (g.genres || []).forEach(function (name) { genreCount[name] = (genreCount[name] || 0) + 1; });
    });
    var platforms = Object.keys(platformCount).sort(function (a, b) { return platformCount[b] - platformCount[a] || a.localeCompare(b, 'zh'); });
    var genres = Object.keys(genreCount).sort(function (a, b) { return genreCount[b] - genreCount[a] || a.localeCompare(b, 'zh'); });
    fillSelect($('#platformFilter'), '全部平台', platforms, state.platform);
    fillSelect($('#genreFilter'), '全部类型', genres, state.genre);
    if ($('#platformFilter').value !== state.platform) state.platform = '';
    if ($('#genreFilter').value !== state.genre) state.genre = '';
  }
  function filteredGames() {
    var list = gamesInYear(state.year);
    var query = state.search.trim().toLowerCase();
    if (query) {
      var terms = query.split(/\s+/).filter(Boolean);
      list = list.filter(function (g) {
        var haystack = [g.name_cn, g.name_en, g.notes, g.extra_info, g.platform, (g.genres || []).join(' ')].join(' ').toLowerCase();
        return terms.every(function (t) { return haystack.indexOf(t) !== -1; });
      });
    }
    if (state.platform) list = list.filter(function (g) { return (g.platform || '其他') === state.platform; });
    if (state.genre) list = list.filter(function (g) { return (g.genres || []).indexOf(state.genre) !== -1; });
    var sort = state.sort;
    list.sort(function (a, b) {
      if (sort === 'oldest') return String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id));
      if (sort === 'rating') {
        var ar = a.rating == null ? -1 : a.rating, br = b.rating == null ? -1 : b.rating;
        return (br - ar) || ((b.playtime_hours || 0) - (a.playtime_hours || 0)) || String(b.date).localeCompare(String(a.date));
      }
      if (sort === 'hours') return ((b.playtime_hours == null ? -1 : b.playtime_hours) - (a.playtime_hours == null ? -1 : a.playtime_hours)) || String(b.date).localeCompare(String(a.date));
      return String(b.date).localeCompare(String(a.date)) || String(b.id).localeCompare(String(a.id));
    });
    return list;
  }

  function wallMarkup(list) {
    return '<div class="wall">' + list.map(function (g, index) {
      var metaBits = [];
      if (g.date) metaBits.push('<span>' + fmtDateDot(g.date) + '</span>');
      if (g.playtime_hours != null) metaBits.push('<span class="tm-hours">' + fmtNum(g.playtime_hours, 1) + ' h</span>');
      if (g.platform) metaBits.push('<span>' + esc(g.platform) + '</span>');
      var parent = kindOf(g) !== 'base' ? parentOf(g) : null;
      return '<article class="game-tile" tabindex="0" role="button" data-open="' + esc(g.id) + '" aria-label="查看《' + esc(g.name_cn) + '》详情" style="animation-delay:' + Math.min(index, 20) * 16 + 'ms">' +
        '<div class="tile-poster">' + posterMarkup(g) +
        (g.rating != null ? '<span class="rating-badge">' + icon('star') + fmtRating(g.rating) + '</span>' : '') +
        workBadgeMarkup(g) + '</div>' +
        '<div class="tile-body"><h3 class="tile-title">' + esc(g.name_cn) + '</h3>' +
        (parent ? '<div class="tile-parent">属于《' + esc(parent.name_cn) + '》</div>' : '') +
        '<div class="tile-meta">' + metaBits.join('') + '</div>' +
        (g.notes ? '<p class="tile-note">' + esc(g.notes) + '</p>' : '') +
        '</div></article>';
    }).join('') + '</div>';
  }

  function timelineMarkup(list) {
    // Timeline is always chronological and always includes DEMO / DLC / MOD chapters at their real dates.
    var asc = state.sort === 'oldest';
    var chrono = list.slice().sort(function (a, b) {
      var d = String(a.date).localeCompare(String(b.date));
      if (d !== 0) return asc ? d : -d;
      return asc ? String(a.id).localeCompare(String(b.id)) : String(b.id).localeCompare(String(a.id));
    });
    var groups = [], index = {};
    chrono.forEach(function (g) {
      var key = String(g.date).slice(0, 7);
      if (index[key] == null) { index[key] = groups.length; groups.push({ key: key, year: key.slice(0, 4), month: key.slice(5, 7), items: [] }); }
      groups[index[key]].items.push(g);
    });
    return '<div class="timeline">' + groups.map(function (group) {
      return '<section class="tl-month" aria-label="' + group.year + ' 年 ' + Number(group.month) + ' 月">' +
        '<div class="tl-month-head"><span class="tl-year">' + group.year + '</span><span class="tl-month-label">' + Number(group.month) + ' 月</span><span class="tl-month-count">' + group.items.length + ' 条</span></div>' +
        '<div class="tl-items">' + group.items.map(function (g) {
          var kind = kindOf(g);
          var parent = kind !== 'base' ? parentOf(g) : null;
          var meta = '';
          if (g.rating != null) meta += '<span class="tl-rating">' + icon('star') + fmtRating(g.rating) + '</span>';
          if (g.playtime_hours != null) meta += '<span>' + fmtNum(g.playtime_hours, 1) + ' 小时</span>';
          if (g.platform) meta += '<span>' + esc(g.platform) + '</span>';
          meta += '<span>' + fmtDateDot(g.date) + '</span>';
          if (parent) meta += '<span class="tl-parent">属于《' + esc(parent.name_cn) + '》</span>';
          return '<article class="tl-item tl-item-' + kind + '" tabindex="0" role="button" data-open="' + esc(g.id) + '" aria-label="查看《' + esc(g.name_cn) + '》详情">' +
            '<div class="tl-cover">' + posterMarkup(g) + '</div>' +
            '<div class="tl-main"><div class="tl-top"><h3 class="tl-title">' + esc(g.name_cn) + '</h3>' + kindChipMarkup(g) +
            (g.name_en ? '<span class="tl-en">' + esc(g.name_en) + '</span>' : '') + '</div>' +
            '<div class="tl-meta">' + meta + '</div>' +
            (g.notes ? '<p class="tl-note">' + esc(g.notes) + '</p>' : '') +
            (g.extra_info ? '<p class="tl-extra">' + icon('image') + '<span>' + esc(g.extra_info) + '</span></p>' : '') +
            ((g.genres && g.genres.length) ? '<div class="tl-tags">' + g.genres.map(function (gn) { return '<span class="chip">' + esc(gn) + '</span>'; }).join('') + '</div>' : '') +
            '</div></article>';
        }).join('') + '</div></section>';
    }).join('') + '</div>';
  }

  function renderCollection() {
    var yearLabel = state.year === 'all' ? '全部年份' : state.year + ' 年';
    $('#collectionSub').textContent = yearLabel;
    if (state.view !== 'wall' && state.view !== 'timeline') state.view = 'wall';
    $$('.view-toggle .segmented-btn').forEach(function (btn) {
      var active = btn.getAttribute('data-view') === state.view;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    var isTimeline = state.view === 'timeline';
    var kindWrap = $('#kindWrap');
    if (kindWrap) kindWrap.hidden = isTimeline;
    var kind = isTimeline ? 'all' : state.kindFilter;
    if (['base', 'all', 'demo', 'dlc', 'mod'].indexOf(kind) === -1) kind = 'all';
    if (!isTimeline) { var ks = $('#kindFilter'); if (ks) ks.value = kind; }
    var allInYear = gamesInYear(state.year);
    var matchedAll = filteredGames();
    var list = kind === 'all' ? matchedAll : matchedAll.filter(function (g) { return kindOf(g) === kind; });
    var hiddenCount = matchedAll.length - list.length;
    var filtering = !!(state.search.trim() || state.platform || state.genre);
    var units = { base: '部本体作品', demo: '个 DEMO 条目', dlc: '个 DLC 条目', mod: '个 MOD 条目' };
    var countHtml;
    if (isTimeline) {
      var extras = matchedAll.filter(function (g) { return kindOf(g) !== 'base'; }).length;
      countHtml = yearLabel + ' · ' + (filtering ? '筛选出 ' : '共 ') + '<b>' + list.length + '</b> 条游玩记录' +
        (extras ? '（含 <b>' + extras + '</b> 个试玩 / DLC / MOD 章节）' : '');
    } else if (kind === 'base') {
      var totalWorks = allInYear.filter(function (g) { return kindOf(g) === 'base'; }).length;
      countHtml = yearLabel + ' · ' + (filtering ? '筛选出 <b>' + list.length + '</b> / ' + totalWorks + ' 部本体作品' : '共 <b>' + list.length + '</b> 部本体作品') +
        (hiddenCount > 0 ? ' · 另有 <b>' + hiddenCount + '</b> 个试玩 / DLC / MOD 条目（切换类型或时间轴查看）' : '');
    } else if (kind === 'all') {
      var extrasAll = matchedAll.filter(function (g) { return kindOf(g) !== 'base'; }).length;
      countHtml = yearLabel + ' · ' + (filtering ? '筛选出 ' : '共 ') + '<b>' + list.length + '</b> 条游玩记录' +
        (extrasAll ? '（含 <b>' + extrasAll + '</b> 个试玩 / DLC / MOD 章节）' : '');
    } else {
      countHtml = yearLabel + ' · ' + (filtering ? '筛选出 ' : '共 ') + '<b>' + list.length + '</b> ' + units[kind] +
        (hiddenCount > 0 ? ' · 已隐藏 ' + hiddenCount + ' 条其他类型' : '');
    }
    $('#resultsCount').innerHTML = countHtml +
      (state.sort === 'rating' ? ' · 评分优先' : state.sort === 'hours' ? ' · 时长优先' : state.sort === 'oldest' ? ' · 最早在前' : '');
    $('#resetFilters').hidden = !(filtering || state.sort !== 'newest' || (!isTimeline && kind !== 'base'));

    var view = $('#gamesView');
    view.classList.toggle('is-still', !state.animate);
    if (!list.length) {
      view.innerHTML = '';
      $('#emptyState').hidden = false;
      if (matchedAll.length && !isTimeline) {
        $('#emptyText').textContent = '当前视图只显示' + (kind === 'base' ? '本体作品' : (units[kind] || '这一类条目')) + '，有 ' + matchedAll.length + ' 条匹配记录属于其他类型；试试切换到「全部条目」、「' + (kind === 'base' ? 'DEMO / DLC / MOD' : '本体作品') + '」或「时间轴」。';
      } else if (allInYear.length) {
        $('#emptyText').textContent = '没有符合当前条件的游戏，换个关键词或清除筛选试试。';
      } else {
        $('#emptyText').textContent = '这一年还没有记录，切换年份或新增一款游戏吧。';
      }
      return;
    }
    $('#emptyState').hidden = true;
    view.innerHTML = isTimeline ? timelineMarkup(list) : wallMarkup(list);
  }

  function resetFilters() {
    state.search = ''; state.platform = ''; state.genre = ''; state.sort = 'newest'; state.kindFilter = 'all';
    $('#searchInput').value = '';
    $('#platformFilter').value = '';
    $('#genreFilter').value = '';
    $('#sortSelect').value = 'newest';
    var ks = $('#kindFilter'); if (ks) ks.value = 'all';
    renderCollection();
  }

  // ---- YEAR IN REVIEW ------------------------------------------------------ //
  function panelShell(kind, kicker, title, badge, body) {
    return '<article class="panel panel-' + kind + '">' +
      '<header class="panel-head"><div><p class="panel-kicker">' + kicker + '</p><h3 class="panel-title">' + title + '</h3></div>' +
      (badge ? '<span class="panel-badge">' + badge + '</span>' : '') + '</header>' + body + '</article>';
  }

  function rhythmPanel(year, list, stats) {
    var title, kicker, labels = [], values = [], counts = [], notes = [];
    if (year === 'all') {
      title = '历年节拍'; kicker = 'RHYTHM · BY YEAR';
      var ys = years().slice().sort();
      ys.forEach(function (y) {
        var inYear = list.filter(function (g) { return String(g.date).slice(0, 4) === y; });
        var h = round1(inYear.reduce(function (sum, g) { return sum + (Number(g.playtime_hours) || 0); }, 0));
        labels.push(y); values.push(h); counts.push(inYear.length); notes.push(y + ' 年：' + inYear.length + ' 款 · ' + fmtNum(h, 1) + ' 小时');
      });
    } else {
      title = '月度节拍'; kicker = 'RHYTHM · BY MONTH';
      for (var m = 1; m <= 12; m++) {
        var key = year + '-' + pad2(m);
        var monthGames = list.filter(function (g) { return String(g.date).slice(0, 7) === key; });
        var mh = round1(monthGames.reduce(function (sum, g) { return sum + (Number(g.playtime_hours) || 0); }, 0));
        labels.push(m + '月'); values.push(mh); counts.push(monthGames.length); notes.push(m + ' 月：' + monthGames.length + ' 款 · ' + fmtNum(mh, 1) + ' 小时');
      }
    }
    var maxValue = Math.max.apply(null, values.concat([0]));
    var maxIndex = values.indexOf(maxValue);
    var cols = labels.map(function (label, i) {
      var v = values[i];
      var pct = maxValue > 0 ? Math.max((v / maxValue) * 100, v > 0 ? 4 : 0) : 0;
      var valText = v > 0 ? (v >= 100 ? fmtNum(v, 0) : fmtNum(v, 1)) : '';
      return '<div class="rhythm-col' + (v <= 0 ? ' is-zero' : '') + (i === maxIndex && v > 0 ? ' is-hot' : '') + '" title="' + esc(notes[i]) + '" style="--h:' + pct.toFixed(2) + '">' +
        '<span class="rhythm-val">' + esc(valText) + '</span>' +
        '<div class="rhythm-track"><div class="rhythm-bar"></div></div>' +
        '<span class="rhythm-month">' + esc(year === 'all' ? '’' + label.slice(2) : label) + '</span></div>';
    }).join('');
    var badge = (year === 'all' ? '全部年份' : year) + ' · <b>' + fmtNum(stats.totalHours, 1) + ' h</b>';
    var body = '<div class="rhythm-chart" role="img" aria-label="' + esc(title + '。' + notes.filter(function (n, i) { return values[i] > 0; }).join('；')) + '">' + cols + '</div>';
    return panelShell('rhythm', kicker, title, badge, body);
  }

  function genresPanel(list, stats) {
    var useHours = stats.totalHours > 0;
    var genreNames = Object.keys(stats.genreCount).filter(function (name) { return name !== '其他'; });
    if (!genreNames.length) genreNames = Object.keys(stats.genreCount);
    var rows = genreNames.map(function (name) {
      return { name: name, weight: useHours ? (stats.genreHours[name] || 0) : stats.genreCount[name], count: stats.genreCount[name] };
    }).sort(function (a, b) { return (b.weight - a.weight) || (b.count - a.count) || a.name.localeCompare(b.name, 'zh'); }).slice(0, 6);
    var badge = useHours ? '按游玩时长' : '按款数';
    if (!rows.length) return panelShell('genres', 'GENRES', '类型偏好', '', '<div class="panel-empty">暂无类型数据</div>');
    var maxWeight = Math.max.apply(null, rows.map(function (r) { return r.weight; }).concat([0.0001]));
    var bars = rows.map(function (row, i) {
      var pct = Math.max((row.weight / maxWeight) * 100, row.weight > 0 ? 4 : 0);
      var valHtml = useHours ? fmtNum(row.weight, row.weight >= 100 ? 0 : 1) + ' h' : row.count + '<small>款</small>';
      return '<div class="genre-row" title="' + esc(row.name + '：' + row.count + ' 款 · ' + fmtNum(row.weight, 1) + (useHours ? ' 小时' : ' 款')) + '">' +
        '<span class="genre-name">' + esc(row.name) + '</span>' +
        '<div class="genre-track"><div class="genre-fill" style="--w:' + pct.toFixed(1) + '%;--gc:' + PALETTE[i % PALETTE.length] + '"></div></div>' +
        '<span class="genre-val">' + valHtml + '</span></div>';
    }).join('');
    return panelShell('genres', 'GENRES', '类型偏好', badge, '<div class="genre-bars">' + bars + '</div>');
  }

  function topRatedPanel(year, list) {
    var ranked = list.filter(function (g) { return g.rating != null; }).slice().sort(function (a, b) {
      return (b.rating - a.rating) || ((b.playtime_hours || 0) - (a.playtime_hours || 0)) || String(b.date).localeCompare(String(a.date));
    }).slice(0, 5);
    var title = year === 'all' ? '历代高分榜' : '年度高分榜';
    if (!ranked.length) return panelShell('top', 'TOP RATED', title, '', '<div class="panel-empty">还没有评分记录</div>');
    var items = ranked.map(function (g, i) {
      return '<li class="top-item" tabindex="0" role="button" data-open="' + esc(g.id) + '" aria-label="查看《' + esc(g.name_cn) + '》详情">' +
        '<span class="top-rank">' + pad2(i + 1) + '</span>' +
        '<span class="top-thumb">' + coverThumb(g, 'top-thumb-fallback') + '</span>' +
        '<span class="top-info"><span class="top-name">' + esc(g.name_cn) + '</span><span class="top-sub">' + esc(shortYear(g.date) + ' · ' + (g.platform || '其他') + (g.playtime_hours != null ? ' · ' + fmtNum(g.playtime_hours, 1) + ' h' : '')) + '</span></span>' +
        '<span class="top-score">' + fmtRating(g.rating) + '<small>/ 10</small></span></li>';
    }).join('');
    return panelShell('top', 'TOP RATED', title, 'TOP ' + ranked.length, '<ol class="top-list">' + items + '</ol>');
  }

  function platformPanel(list, stats) {
    var map = {};
    list.forEach(function (g) {
      var name = g.platform || '其他';
      if (!map[name]) map[name] = { name: name, count: 0, hours: 0 };
      map[name].count += 1;
      map[name].hours += Number(g.playtime_hours) || 0;
    });
    var useHours = stats.totalHours > 0;
    var all = Object.keys(map).map(function (name) {
      return { name: name, count: map[name].count, weight: useHours ? map[name].hours : map[name].count };
    }).sort(function (a, b) { return b.weight - a.weight || b.count - a.count; });
    // Named platforms keep their own slice; the catch-all "其他" and the tail merge into one bucket.
    var named = all.filter(function (p) { return p.name !== '其他'; });
    var catchAll = all.filter(function (p) { return p.name === '其他'; });
    var parts = named.slice(0, 4);
    var rest = named.slice(4).concat(catchAll);
    if (rest.length) {
      parts.push({ name: '其他', count: rest.reduce(function (s, p) { return s + p.count; }, 0), weight: rest.reduce(function (s, p) { return s + p.weight; }, 0) });
    }
    var totalWeight = parts.reduce(function (sum, p) { return sum + p.weight; }, 0) || 1;
    var acc = 0;
    var stops = parts.map(function (p, i) {
      var start = acc;
      acc += (p.weight / totalWeight) * 100;
      p.color = PALETTE[i % PALETTE.length];
      p.share = p.weight / totalWeight;
      return p.color + ' ' + start.toFixed(2) + '% ' + acc.toFixed(2) + '%';
    }).join(', ');
    var legend = parts.map(function (p) {
      var val = useHours ? fmtNum(p.weight, p.weight >= 100 ? 0 : 1) + ' h' : p.count + ' 款';
      return '<li class="legend-item" title="' + esc(p.name + '：' + p.count + ' 款 · ' + fmtNum(p.weight, 1) + (useHours ? ' 小时' : ' 款')) + '"><span class="legend-dot" style="--c:' + p.color + '"></span><span class="legend-name">' + esc(p.name) + '</span><span class="legend-val">' + val + '</span></li>';
    }).join('');
    var body = '<div class="platform-body"><div class="donut-wrap"><div class="donut" style="--segments:conic-gradient(' + stops + ')" role="img" aria-label="平台占比"></div><div class="donut-center"><strong>' + list.length + '</strong><span>款游戏</span></div></div><ul class="platform-legend">' + legend + '</ul></div>';
    return panelShell('platforms', 'PLATFORMS', '平台足迹', stats.platformCount + ' 个平台', body);
  }

  function ratingPanel(list, stats) {
    var counts = RATING_BINS.map(function () { return 0; });
    var ratedCount = 0;
    list.forEach(function (g) {
      if (g.rating == null) return;
      var r = Number(g.rating);
      for (var i = 0; i < RATING_BINS.length; i++) {
        if (r >= RATING_BINS[i].lo && r < RATING_BINS[i].hi) { counts[i]++; ratedCount++; break; }
      }
    });
    if (!ratedCount) return panelShell('ratings', 'RATINGS', '评分光谱', '', '<div class="panel-empty">还没有评分记录</div>');
    var maxCount = Math.max.apply(null, counts.concat([1]));
    var cols = RATING_BINS.map(function (bin, i) {
      var pct = counts[i] > 0 ? Math.max((counts[i] / maxCount) * 100, 5) : 0;
      return '<div class="rating-col' + (counts[i] === 0 ? ' is-zero' : '') + '" title="' + bin.label.replace('&lt;', '<') + ' 分：' + counts[i] + ' 款" style="--h:' + pct.toFixed(1) + '">' +
        '<span class="rating-val">' + counts[i] + '</span>' +
        '<div class="rating-track"><div class="rating-bar" style="--rc:' + bin.color + '"></div></div>' +
        '<span class="rating-label">' + bin.label + '</span></div>';
    }).join('');
    var badge = '平均 <b>' + fmtRating(stats.avgRating) + '</b> · 已评 ' + ratedCount + ' 款';
    return panelShell('ratings', 'RATINGS', '评分光谱', badge, '<div class="rating-chart" role="img" aria-label="评分分布">' + cols + '</div>');
  }

  function renderReview() {
    var year = state.year;
    var list = gamesInYear(year);
    var stats = computeStats(list);
    $('#reviewSub').textContent = year === 'all' ? '全部年份' : year + ' 年';
    $('#reviewNote').innerHTML = '基于 <b>' + list.length + '</b> 条记录 · 时长与评分仅统计已填写的条目';
    var grid = $('#reviewGrid');
    if (!list.length) {
      grid.innerHTML = '<div class="panel" style="grid-column:1/-1"><div class="panel-empty">这一年还没有数据</div></div>';
      return;
    }
    grid.innerHTML = rhythmPanel(year, list, stats) + genresPanel(list, stats) + topRatedPanel(year, list) + platformPanel(list, stats) + ratingPanel(list, stats);
  }

  // ---- EXTERNAL LIBRARY ---------------------------------------------------- //
  function renderExternalLibrary() {
    var items = externalGames();
    var view = $('#libraryView');
    var empty = $('#libraryEmpty');
    if (!view || !empty) return;
    var chipsEl = $('#libraryStatusChips');
    var counts = { all: items.length, playing: 0, other: 0 };
    var totalHours = 0;
    var sourceCounts = {};
    items.forEach(function (it) {
      var st = extBucket(it);
      counts[st] += 1;
      totalHours += Number(it.playtime_hours) || 0;
      var src = EXT_SOURCE_LABELS[it.source] || it.source || '手动';
      sourceCounts[src] = (sourceCounts[src] || 0) + 1;
    });
    var validStatuses = ['all', 'playing', 'other'];
    if (validStatuses.indexOf(state.extStatus) === -1) state.extStatus = 'all';
    $('#libraryNote').innerHTML = items.length
      ? '共 <b>' + items.length + '</b> 款 · 累计 <b>' + fmtNum(round1(totalHours), 1) + '</b> 小时 · 与上方通关年鉴分开统计'
      : '与上方的通关年鉴分开存放';
    if (chipsEl) {
      chipsEl.innerHTML = items.length ? [['all', '全部']].concat(EXT_STATUS_ORDER.map(function (k) { return [k, EXT_STATUS_LABELS[k]]; })).map(function (pair) {
        var key = pair[0], label = pair[1];
        return '<button type="button" class="lib-chip' + (state.extStatus === key ? ' is-active' : '') + '" data-ext-status="' + key + '" aria-pressed="' + (state.extStatus === key ? 'true' : 'false') + '">' + esc(label) + '<span>' + (counts[key] || 0) + '</span></button>';
      }).join('') : '';
    }
    if (!items.length) {
      view.innerHTML = '';
      empty.hidden = false;
      return;
    }
    var query = state.extSearch.trim().toLowerCase();
    var statusRank = { playing: 0, other: 1 };
    var list = items.filter(function (it) {
      if (state.extStatus !== 'all' && extBucket(it) !== state.extStatus) return false;
      if (!query) return true;
      var haystack = [it.name_cn, it.name_en, it.notes, it.platform, EXT_SOURCE_LABELS[it.source] || it.source, it.source_id].join(' ').toLowerCase();
      return query.split(/\s+/).every(function (term) { return haystack.indexOf(term) !== -1; });
    }).sort(function (a, b) {
      var ra = statusRank[extBucket(a)];
      var rb = statusRank[extBucket(b)];
      return (ra - rb) || ((b.playtime_hours || 0) - (a.playtime_hours || 0)) || String(a.name_cn || '').localeCompare(String(b.name_cn || ''), 'zh');
    });
    if (!list.length) {
      view.innerHTML = '<div class="empty-state"><div class="empty-icon">' + icon('search') + '</div><h3>没有符合条件的外部库游戏</h3><p>换个关键词或状态筛选试试。</p></div>';
      empty.hidden = true;
      return;
    }
    empty.hidden = true;
    view.innerHTML = '<div class="library-grid">' + list.map(function (it) {
      var status = extBucket(it);
      var src = EXT_SOURCE_LABELS[it.source] || it.source || '手动';
      var badgeLabel = it.platform || src;
      return '<article class="ext-card" tabindex="0" role="button" data-ext-open="' + esc(it.id) + '" aria-label="查看《' + esc(it.name_cn) + '》外部库详情">' +
        '<div class="ext-poster">' + posterMarkup(it) +
        '<span class="ext-status-badge ext-status-' + esc(status) + '">' + esc(EXT_STATUS_LABELS[status]) + '</span>' +
        '<span class="ext-source-badge" title="来源：' + esc(src) + '">' + esc(badgeLabel) + '</span></div>' +
        '<div class="ext-body"><h3 class="ext-title">' + esc(it.name_cn) + '</h3>' +
        '<div class="ext-meta"><span>' + (it.playtime_hours != null ? fmtNum(it.playtime_hours, 1) + ' h' : '时长未知') + '</span>' +
        (it.last_played ? '<span>最近 ' + esc(fmtDateDot(it.last_played)) + '</span>' : '') + '</div>' +
        (it.notes ? '<p class="ext-note">' + esc(it.notes) + '</p>' : '') +
        '</div></article>';
    }).join('') + '</div>';
  }

  // ---- ALL RENDERING ------------------------------------------------------- //
  function renderAll() {
    refreshFilterOptions();
    renderHero();
    renderCollection();
    renderReview();
    renderExternalLibrary();
    state.animate = true;
  }
  function commit() {
    // Called by the editor layer after it mutates state.data in place.
    var ys = years();
    if (state.year !== 'all' && ys.indexOf(state.year) === -1) state.year = ys[0] || 'all';
    renderAll();
    if (state.modalId) {
      var g = gameById(state.modalId);
      if (g) renderModal(g); else closeModal();
    } else if (state.modalExternalId) {
      var extItem = externalById(state.modalExternalId);
      if (extItem) renderExternalModal(extItem); else closeModal();
    }
  }
  function setData(newData) {
    state.data = newData || { meta: {}, games: [], external: [] };
    if (!state.data.external) state.data.external = [];
    commit();
  }

  // ---- DETAIL MODAL -------------------------------------------------------- //
  var modal = null, modalPanel = null, modalBody = null, modalAmbient = null;
  function renderModal(g) {
    modalAmbient.style.setProperty('--modal-cover', coverBgUrl(g));
    var days = fmtDays(g.days);
    var genres = g.genres || [];
    var kind = kindOf(g);
    var parent = kind !== 'base' ? parentOf(g) : null;
    var stats = g.rating != null
      ? '<div class="detail-score-row"><span class="detail-score"><span class="detail-score-star">' + icon('star') + '</span>' + fmtRating(g.rating) + '<small>/ 10</small></span><span class="detail-score-note">我的评分</span></div>'
      : '<div class="detail-unrated">尚未评分</div>';
    var chips = '';
    if (g.date) chips += '<span class="chip chip-date">' + icon('calendar') + esc(fmtDateDot(g.date)) + '</span>';
    chips += '<span class="chip">' + icon('gamepad') + esc(g.platform || '其他') + '</span>';
    if (days) chips += '<span class="chip">' + icon('clock') + esc(days) + '</span>';
    if (kind !== 'base') {
      chips += '<span class="kind-chip kind-' + kind + '">' + KIND_LABELS[kind] + (parent ? '' : ' · 独立条目') + '</span>';
      if (parent) chips += '<button type="button" class="chip chip-parent" data-open="' + esc(parent.id) + '" title="打开所属本体">' + icon('arrow-down') + '属于《' + esc(parent.name_cn) + '》</button>';
    }
    var kids = kind === 'base' ? childrenOf(g.id).slice().sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); }) : [];
    var chapters = '';
    if (kids.length) {
      chapters = '<div class="detail-chapters"><p class="detail-note-label">CHAPTERS · 试玩与追加章节</p><div class="chapter-list">' +
        kids.map(function (c) {
          var ck = kindOf(c);
          return '<button type="button" class="chapter-item" data-open="' + esc(c.id) + '">' +
            '<span class="kind-chip kind-' + ck + '">' + KIND_LABELS[ck] + '</span>' +
            '<span class="chapter-main"><strong>' + esc(c.name_cn) + '</strong>' +
            '<small>' + esc(fmtDateDot(c.date)) + (c.playtime_hours != null ? ' · ' + fmtNum(c.playtime_hours, 1) + ' h' : '') + (c.rating != null ? ' · ★ ' + fmtRating(c.rating) : '') + '</small>' +
            (c.notes ? '<em>' + esc(c.notes) + '</em>' : '') + '</span>' +
            '<span class="chapter-arrow">' + icon('chevron') + '</span></button>';
        }).join('') + '</div></div>';
    }
    var relatedHtml = '';
    if (kind !== 'base' && parent) {
      var siblings = childrenOf(parent.id).filter(function (c) { return c.id !== g.id; });
      var relatedItems = [parent].concat(siblings);
      relatedHtml = '<div class="detail-chapters detail-related"><p class="detail-note-label">RELATED · 所属本体' + (siblings.length ? '与同系列章节' : '') + '</p><div class="chapter-list">' +
        relatedItems.map(function (c) {
          var ck = kindOf(c);
          var roleLabel = ck === 'base' ? '本体' : KIND_LABELS[ck];
          return '<button type="button" class="chapter-item" data-open="' + esc(c.id) + '">' +
            '<span class="kind-chip kind-' + ck + '">' + roleLabel + '</span>' +
            '<span class="chapter-main"><strong>' + esc(c.name_cn) + '</strong>' +
            '<small>' + esc(fmtDateDot(c.date)) + (c.playtime_hours != null ? ' · ' + fmtNum(c.playtime_hours, 1) + ' h' : '') + (c.rating != null ? ' · ★ ' + fmtRating(c.rating) : '') + '</small>' +
            (c.notes ? '<em>' + esc(c.notes) + '</em>' : '') + '</span>' +
            '<span class="chapter-arrow">' + icon('chevron') + '</span></button>';
        }).join('') + '</div></div>';
    }
    modalBody.innerHTML = '<div class="detail-grid">' +
      '<div class="detail-poster">' + posterMarkup(g, { loading: 'eager' }) + '</div>' +
      '<div class="detail-info">' +
      '<div class="detail-chips">' + chips + '</div>' +
      '<h2 class="detail-title" id="modalTitle">' + esc(g.name_cn) + '</h2>' +
      (g.name_en ? '<p class="detail-en">' + esc(g.name_en) + '</p>' : '') +
      stats +
      '<dl class="detail-stats">' +
      '<div class="detail-stat"><dt>' + icon('clock') + '游玩时长</dt><dd>' + (g.playtime_hours != null ? fmtNum(g.playtime_hours, 1) + ' 小时' : '—') + '</dd></div>' +
      '<div class="detail-stat"><dt>' + icon('calendar') + '游玩天数</dt><dd>' + (days || '—') + '</dd></div>' +
      '<div class="detail-stat"><dt>' + icon('gamepad') + '平台</dt><dd>' + esc(g.platform || '其他') + '</dd></div>' +
      '</dl>' +
      (g.notes ? '<div class="detail-note"><p class="detail-note-label">My Notes · 短评</p><p>' + esc(g.notes) + '</p></div>' : '') +
      (g.extra_info ? '<p class="detail-extra">' + icon('image') + '<span>' + esc(g.extra_info) + '</span></p>' : '') +
      (genres.length ? '<div class="detail-tags">' + genres.map(function (gn) { return '<span class="chip">' + esc(gn) + '</span>'; }).join('') + '</div>' : '') +
      chapters +
      relatedHtml +
      '<div class="detail-actions" id="detailActions">' +
      '<button type="button" class="btn btn-ghost" data-action="share">' + icon('share') + '复制本条链接</button>' +
      '<span class="detail-hint">No. ' + esc(String(g.id).replace(/^g/, '')) + ' · ' + esc(shortYear(g.date)) + '</span>' +
      '</div>' +
      '</div></div>';
    window.dispatchEvent(new CustomEvent('gl:modal-open', { detail: { game: g } }));
  }
  function renderExternalModal(item) {
    modalAmbient.style.setProperty('--modal-cover', coverBgUrl(item));
    var status = extBucket(item);
    var source = EXT_SOURCE_LABELS[item.source] || item.source || '手动';
    var platform = item.platform || '';
    modalBody.innerHTML = '<div class="detail-grid">' +
      '<div class="detail-poster">' + posterMarkup(item, { loading: 'eager' }) + '</div>' +
      '<div class="detail-info">' +
      '<div class="detail-chips"><span class="chip chip-date">' + icon('grid') + '外部库</span>' +
      '<span class="chip">' + icon('gamepad') + esc(source) + '</span>' +
      (platform ? '<span class="chip">' + esc(platform) + '</span>' : '') +
      '<span class="ext-status-badge ext-status-' + esc(status) + '">' + esc(EXT_STATUS_LABELS[status]) + '</span></div>' +
      '<h2 class="detail-title" id="modalTitle">' + esc(item.name_cn) + '</h2>' +
      (item.name_en ? '<p class="detail-en">' + esc(item.name_en) + '</p>' : '') +
      '<p class="detail-library-hint">这条记录属于外部库：不计入上方的本体作品数、年度回顾与通关统计。</p>' +
      '<dl class="detail-stats">' +
      '<div class="detail-stat"><dt>' + icon('clock') + '游玩时长</dt><dd>' + (item.playtime_hours != null ? fmtNum(item.playtime_hours, 1) + ' 小时' : '—') + '</dd></div>' +
      '<div class="detail-stat"><dt>' + icon('calendar') + '最近游玩</dt><dd>' + (item.last_played ? esc(fmtDateDot(item.last_played)) : '—') + '</dd></div>' +
      '<div class="detail-stat"><dt>' + icon('gamepad') + '来源</dt><dd>' + esc(source) + (platform ? ' · ' + esc(platform) : '') + '</dd></div>' +
      '</dl>' +
      (item.notes ? '<div class="detail-note"><p class="detail-note-label">My Notes · 备注</p><p>' + esc(item.notes) + '</p></div>' : '') +
      '<div class="detail-actions" id="detailActions">' +
      '<button type="button" class="btn btn-ghost" data-action="share">' + icon('share') + '复制本条链接</button>' +
      '<span class="detail-hint">EXTERNAL · ' + esc(item.id) + '</span>' +
      '</div>' +
      '</div></div>';
    window.dispatchEvent(new CustomEvent('gl:external-open', { detail: { item: item } }));
  }
  function openGame(id, opts) {
    opts = opts || {};
    var g = gameById(id);
    if (!g) return;
    if (!state.modalId && !state.modalExternalId) state.lastFocus = opts.fromInit ? null : document.activeElement;
    state.modalExternalId = null;
    state.modalId = id;
    renderModal(g);
    modal.hidden = false;
    document.body.classList.add('is-locked');
    if (!opts.noUrl) syncUrl();
    window.setTimeout(function () { try { modalPanel.focus({ preventScroll: true }); } catch (e) { modalPanel.focus(); } }, 30);
  }
  function openExternal(id, opts) {
    opts = opts || {};
    var item = externalById(id);
    if (!item) return;
    if (!state.modalId && !state.modalExternalId) state.lastFocus = opts.fromInit ? null : document.activeElement;
    state.modalId = null;
    state.modalExternalId = id;
    renderExternalModal(item);
    modal.hidden = false;
    document.body.classList.add('is-locked');
    if (!opts.noUrl) syncUrl();
    window.setTimeout(function () { try { modalPanel.focus({ preventScroll: true }); } catch (e) { modalPanel.focus(); } }, 30);
  }
  function closeModal() {
    if (!state.modalId && !state.modalExternalId) return;
    state.modalId = null;
    state.modalExternalId = null;
    modal.hidden = true;
    document.body.classList.remove('is-locked');
    syncUrl();
    if (state.lastFocus && typeof state.lastFocus.focus === 'function') {
      try { state.lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
    state.lastFocus = null;
  }
  function trapFocus(e) {
    if ((!state.modalId && !state.modalExternalId) || e.key !== 'Tab') return;
    var nodes = $$('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', modalPanel).filter(function (el) {
      return el.offsetParent !== null && !el.hidden;
    });
    if (!nodes.length) return;
    var first = nodes[0], last = nodes[nodes.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === modalPanel)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  // ---- URL <-> state ------------------------------------------------------- //
  function syncUrl() {
    try {
      var p = new URLSearchParams(location.search);
      if (state.year) p.set('y', state.year);
      if (state.view === 'timeline') p.set('view', 'timeline'); else p.delete('view');
      if (state.modalId) p.set('g', state.modalId); else p.delete('g');
      if (state.modalExternalId) p.set('x', state.modalExternalId); else p.delete('x');
      var qs = p.toString();
      history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
    } catch (e) { /* file:// in some browsers forbids history updates — harmless */ }
  }
  function readUrl() {
    var p;
    try { p = new URLSearchParams(location.search); } catch (e) { p = new URLSearchParams(''); }
    var ys = years();
    var y = p.get('y');
    state.year = (y === 'all' || ys.indexOf(y) !== -1) ? y : (ys[0] || 'all');
    var view = p.get('view');
    if (view !== 'wall' && view !== 'timeline') {
      try { view = localStorage.getItem('gl_view'); } catch (e) { view = null; }
    }
    state.view = view === 'timeline' ? 'timeline' : 'wall';
    return { g: p.get('g'), x: p.get('x') };
  }

  // ---- toasts / clipboard -------------------------------------------------- //
  function toast(message, type, timeout) {
    type = type || 'info';
    var stack = $('#toastStack');
    var el = document.createElement('div');
    el.className = 'toast ' + type;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.appendChild(iconEl(type === 'success' ? 'check' : type === 'error' ? 'x' : 'spark'));
    var span = document.createElement('span');
    span.textContent = message;
    el.appendChild(span);
    stack.appendChild(el);
    window.setTimeout(function () {
      el.classList.add('is-out');
      window.setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 340);
    }, timeout || 3200);
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }
  function shareUrl(g) {
    var base = PUBLIC_BASE.split('?')[0].split('#')[0];
    return base + (base.indexOf('?') === -1 ? '?' : '&') + 'g=' + encodeURIComponent(g.id);
  }

  // ---- Events -------------------------------------------------------------- //
  function setYear(year, animate) {
    if (state.year === year) return;
    state.year = year;
    state.animate = animate !== false;
    syncUrl();
    renderAll();
  }
  function bindEvents() {
    $('#yearSwitcher').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-year]');
      if (btn) setYear(btn.getAttribute('data-year'));
    });
    $$('.view-toggle .segmented-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var view = btn.getAttribute('data-view');
        if (state.view === view) return;
        state.view = view;
        try { localStorage.setItem('gl_view', view); } catch (e) { /* ignore */ }
        state.animate = true;
        syncUrl();
        renderCollection();
      });
    });
    var searchInput = $('#searchInput');
    searchInput.addEventListener('input', function () {
      state.search = searchInput.value;
      state.animate = false;
      renderCollection();
    });
    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && searchInput.value) { searchInput.value = ''; state.search = ''; state.animate = false; renderCollection(); }
    });
    $('#platformFilter').addEventListener('change', function (e) { state.platform = e.target.value; state.animate = false; renderCollection(); });
    $('#genreFilter').addEventListener('change', function (e) { state.genre = e.target.value; state.animate = false; renderCollection(); });
    var kindFilterEl = $('#kindFilter');
    if (kindFilterEl) kindFilterEl.addEventListener('change', function (e) { state.kindFilter = e.target.value; state.animate = false; renderCollection(); });
    $('#sortSelect').addEventListener('change', function (e) { state.sort = e.target.value; state.animate = false; renderCollection(); });
    $('#resetFilters').addEventListener('click', resetFilters);
    $('#emptyReset').addEventListener('click', resetFilters);
    var libSearch = $('#librarySearch');
    if (libSearch) libSearch.addEventListener('input', function () { state.extSearch = libSearch.value; renderExternalLibrary(); });
    var libChips = $('#libraryStatusChips');
    if (libChips) libChips.addEventListener('click', function (e) {
      var chip = e.target.closest('[data-ext-status]');
      if (!chip) return;
      state.extStatus = chip.getAttribute('data-ext-status');
      renderExternalLibrary();
    });

    // open details (click + keyboard), ignoring editor controls
    document.addEventListener('click', function (e) {
      var opener = e.target.closest('[data-open]');
      if (!opener || e.target.closest('[data-studio-action]')) return;
      openGame(opener.getAttribute('data-open'));
    });
    document.addEventListener('click', function (e) {
      var extOpener = e.target.closest('[data-ext-open]');
      if (!extOpener || e.target.closest('[data-studio-action]')) return;
      openExternal(extOpener.getAttribute('data-ext-open'));
    });
    document.addEventListener('keydown', function (e) {
      if (e.defaultPrevented) return;
      var tag = (e.target.tagName || '').toLowerCase();
      var typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
      if (e.key === '/' && !typing && !state.modalId && !state.modalExternalId && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault(); searchInput.focus(); return;
      }
      if (e.key === 'Escape' && (state.modalId || state.modalExternalId)) { e.preventDefault(); closeModal(); return; }
      trapFocus(e);
      if ((e.key === 'Enter' || e.key === ' ') && !typing && e.target.matches && e.target.matches('[data-open][tabindex]')) {
        if (e.target.closest('[data-studio-action]')) return;
        e.preventDefault();
        openGame(e.target.getAttribute('data-open'));
      }
      if ((e.key === 'Enter' || e.key === ' ') && !typing && e.target.matches && e.target.matches('[data-ext-open][tabindex]')) {
        if (e.target.closest('[data-studio-action]')) return;
        e.preventDefault();
        openExternal(e.target.getAttribute('data-ext-open'));
      }
    });
    modal.addEventListener('click', function (e) {
      if (e.target.closest('[data-modal-close]')) { closeModal(); return; }
      var shareBtn = e.target.closest('[data-action="share"]');
      if (shareBtn) {
        var g = state.modalId ? gameById(state.modalId) : (state.modalExternalId ? externalById(state.modalExternalId) : null);
        if (!g) return;
        var url = shareUrl(g);
        copyText(url).then(function (ok) {
          if (ok) toast('链接已复制，发给朋友即可打开这款游戏', 'success');
          else { window.prompt('复制下面的链接：', url); }
        });
      }
    });
    // progressive fallback if a cover image fails to load
    document.addEventListener('error', function (e) {
      var img = e.target;
      if (!img || img.tagName !== 'IMG' || img.getAttribute('data-fallback') !== 'poster') return;
      var fallbackId = img.getAttribute('data-game-id');
      var g = gameById(fallbackId) || externalById(fallbackId);
      if (!g) return;
      var wrap = document.createElement('div');
      wrap.innerHTML = fallbackMarkup(g);
      var fb = wrap.firstChild;
      if (fb && img.parentNode) {
        if (img.classList.contains('poster-img')) fb.classList.add('poster-img');
        img.parentNode.replaceChild(fb, img);
      }
    }, true);
    // scroll spy for the top navigation
    var ticking = false;
    function spy() {
      ticking = false;
      var sections = ['hero', 'collection', 'review', 'library'];
      var pos = window.scrollY + parseInt(getComputedStyle(document.documentElement).getPropertyValue('--header-h') || '68', 10) + window.innerHeight * 0.32;
      var current = 'hero';
      sections.forEach(function (id) {
        var el = document.getElementById(id);
        if (el && el.offsetTop <= pos) current = id;
      });
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = 'library';
      $$('.main-nav .nav-link').forEach(function (a) {
        var nav = a.getAttribute('data-nav');
        a.classList.toggle('is-active', nav === (current === 'hero' ? 'top' : current));
      });
    }
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; window.requestAnimationFrame(spy); }
    }, { passive: true });
    window.addEventListener('resize', spy, { passive: true });
    window.addEventListener('load', spy);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(spy).catch(function () {});
    window.setTimeout(spy, 250);
    window.setTimeout(spy, 900);
    spy();
  }

  // ---- Boot ---------------------------------------------------------------- //
  var ready = false;
  function boot() {
    if (ready) return;
    ready = true;
    modal = $('#gameModal'); modalPanel = $('#modalPanel'); modalBody = $('#modalBody'); modalAmbient = $('#modalAmbient');
    var initial = readUrl();
    bindEvents();
    renderAll();
    if (initial.g) openGame(initial.g, { noUrl: true, fromInit: true });
    else if (initial.x) openExternal(initial.x, { noUrl: true, fromInit: true });
    document.documentElement.setAttribute('data-gl-ready', '1');
    window.dispatchEvent(new CustomEvent('gl:ready'));
  }

  // Shared surface for the local editor layer (window.__GL_STUDIO__).
  window.GameLife = {
    state: state,
    isStudio: IS_STUDIO,
    getData: function () { return state.data; },
    gameById: gameById,
    externalById: externalById,
    externalGames: externalGames,
    externalVisible: externalVisible,
    kindOf: kindOf,
    childrenOf: childrenOf,
    parentOf: parentOf,
    commit: commit,
    setData: setData,
    renderAll: renderAll,
    renderCollection: renderCollection,
    renderExternalLibrary: renderExternalLibrary,
    openGame: openGame,
    openExternal: openExternal,
    closeModal: closeModal,
    refreshModal: function () {
      if (state.modalId) { var g = gameById(state.modalId); if (g) renderModal(g); }
      else if (state.modalExternalId) { var it = externalById(state.modalExternalId); if (it) renderExternalModal(it); }
    },
    toast: toast,
    icon: icon,
    esc: esc,
    fmtNum: fmtNum,
    fmtDateDot: fmtDateDot,
    coverUrl: coverUrl,
    posterMarkup: posterMarkup,
    shareUrl: shareUrl,
    copyText: copyText,
    publicBase: PUBLIC_BASE,
    viewOptions: { years: years }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
