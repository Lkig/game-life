/* ==========================================================================
   Game Life Studio — local editor layer (injected by tools/studio.py only).
   Talks to the local Python API; never shipped to the published site.
   ========================================================================== */
(function () {
  'use strict';

  var GL = window.GameLife;
  if (!GL || !window.__GL_STUDIO__) return;

  var dirty = false;
  var lastPublish = null;
  var publishUrl = GL.publicBase || '';
  var publishing = false;

  var editorOpen = false;
  var editorReturnTo = null;
  var editingId = null;
  var formGenres = [];
  var availableGenres = [];
  var coverUploadTarget = null;
  var refs = {};

  // ---- helpers ------------------------------------------------------------ //
  function $(sel, root) { return (root || document).querySelector(sel); }
  function esc(v) { return GL.esc(v); }
  function fmtTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var p = function (n) { return String(n).padStart(2, '0'); };
    return (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function todayString() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function readFileAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('读取文件失败')); };
      reader.readAsDataURL(file);
    });
  }

  function apiCall(method, path, body) {
    var opts = { method: method, headers: { 'X-GL-Studio': '1' } };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (json) {
        if (!res.ok || !json.ok) {
          var message = (json.error && json.error.message) || ('请求失败（HTTP ' + res.status + '）');
          var err = new Error(message);
          err.code = json.error && json.error.code;
          throw err;
        }
        return json;
      });
    }, function () {
      throw new Error('无法连接本地编辑器服务，请确认 Studio 终端窗口仍在运行');
    });
  }

  // ---- state helpers ------------------------------------------------------ //
  function findIndexById(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return i;
    return -1;
  }
  function upsertGame(game, meta) {
    var data = GL.getData();
    var list = data.games || (data.games = []);
    var idx = findIndexById(list, game.id);
    if (idx >= 0) list[idx] = game; else list.push(game);
    if (meta) data.meta = Object.assign({}, data.meta || {}, meta);
  }
  function removeGame(id) {
    var data = GL.getData();
    data.games = (data.games || []).filter(function (g) { return g.id !== id; });
  }
  function markDirty() { dirty = true; setStatus(); }
  function setStatus() {
    if (!refs.status) return;
    if (dirty) {
      refs.status.textContent = '有未发布的修改 · 目前只保存在本机';
      refs.status.classList.add('is-dirty');
    } else if (lastPublish) {
      refs.status.textContent = '已同步 · 上次发布 ' + fmtTime(lastPublish.published_at);
      refs.status.classList.remove('is-dirty');
    } else {
      refs.status.textContent = '尚未发布 · 点击「发布上线」后朋友可见';
      refs.status.classList.remove('is-dirty');
    }
    refs.status.title = lastPublish ? '线上地址：' + publishUrl : '';
  }

  // ---- quick-edit affordance on every poster ------------------------------- //
  function decorateOne(card) {
    if (card.querySelector('.studio-quick-edit')) return;
    var holder = card.querySelector('.tile-poster') || card.querySelector('.tl-cover');
    var id = card.getAttribute('data-open');
    if (!holder || !id) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'studio-quick-edit';
    btn.setAttribute('data-studio-action', 'edit');
    btn.setAttribute('data-id', id);
    btn.setAttribute('aria-label', '编辑游戏');
    btn.title = '编辑';
    btn.innerHTML = GL.icon('edit');
    holder.appendChild(btn);
  }
  function decorateCards(root) {
    var scope = root || document;
    if (scope.nodeType === 1 && scope.matches && scope.matches('.game-tile[data-open], .tl-item[data-open]')) decorateOne(scope);
    if (!scope.querySelectorAll) return;
    Array.prototype.forEach.call(scope.querySelectorAll('.game-tile[data-open], .tl-item[data-open]'), decorateOne);
  }

  // ---- studio actions inside the detail modal ------------------------------ //
  function injectModalActions(g) {
    var info = $('.detail-info');
    if (!info || info.querySelector('.studio-detail-actions')) return;
    var note;
    if (g.cover_source && g.cover_source.provider === 'steamgriddb') note = '封面：SteamGridDB 自动匹配「' + esc(g.cover_source.name) + '」';
    else if (g.cover_source && g.cover_source.provider === 'upload') note = '封面：本地上传';
    else if (g.cover) note = '封面：已保存的本地图片';
    else note = '还没有封面：可点「自动匹配封面」或上传一张。';
    var box = document.createElement('div');
    box.className = 'studio-detail-actions';
    box.innerHTML =
      '<button type="button" class="btn btn-gold" data-studio-action="edit" data-id="' + esc(g.id) + '">' + GL.icon('edit') + '<span>编辑资料</span></button>' +
      '<button type="button" class="btn btn-ghost" data-studio-action="auto-cover" data-id="' + esc(g.id) + '">' + GL.icon('refresh') + '<span>自动匹配封面</span></button>' +
      '<button type="button" class="btn btn-ghost" data-studio-action="upload-cover" data-id="' + esc(g.id) + '">' + GL.icon('upload') + '<span>上传封面</span></button>' +
      '<button type="button" class="btn btn-danger studio-delete" data-studio-action="delete" data-id="' + esc(g.id) + '">' + GL.icon('trash') + '<span>删除</span></button>' +
      '<p class="studio-cover-note">' + note + '</p>';
    info.appendChild(box);
  }

  // ---- build the local dock / dialogs -------------------------------------- //
  function buildDock() {
    var dock = document.createElement('div');
    dock.className = 'studio-dock';
    dock.id = 'studioDock';
    dock.innerHTML =
      '<div class="studio-dock-info"><span class="studio-dot"></span><div><strong>本地编辑模式</strong><small id="studioStatus">正在连接本地服务…</small></div></div>' +
      '<div class="studio-dock-actions">' +
      '<button type="button" class="studio-dock-btn" id="studioBackupBtn" title="把当前数据写入 Excel 备份">' + GL.icon('backup') + '<span>Excel 备份</span></button>' +
      '<button type="button" class="studio-dock-btn" id="studioImportBtn" title="从 Excel 备份恢复数据">' + GL.icon('upload') + '<span>恢复备份</span></button>' +
      '<button type="button" class="studio-dock-btn studio-dock-publish" id="studioPublishBtn" title="推送静态成品到 GitHub Pages">' + GL.icon('send') + '<span>发布上线</span></button>' +
      '</div>' +
      '<input type="file" id="studioImportFile" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden>' +
      '<input type="file" id="studioCoverFile" accept="image/png,image/jpeg,image/webp,image/gif" hidden>';
    document.body.appendChild(dock);
    refs.status = $('#studioStatus');
    refs.backupBtn = $('#studioBackupBtn');
    refs.importBtn = $('#studioImportBtn');
    refs.importFile = $('#studioImportFile');
    refs.coverFile = $('#studioCoverFile');
    refs.publishBtn = $('#studioPublishBtn');

    refs.backupBtn.addEventListener('click', function () { backupExcel(); });
    refs.importBtn.addEventListener('click', function () { refs.importFile.value = ''; refs.importFile.click(); });
    refs.importFile.addEventListener('change', function () { if (refs.importFile.files && refs.importFile.files[0]) importBackup(refs.importFile.files[0]); });
    refs.publishBtn.addEventListener('click', function () { publishNow(); });
    refs.coverFile.addEventListener('change', function () {
      var file = refs.coverFile.files && refs.coverFile.files[0];
      refs.coverFile.value = '';
      if (file && coverUploadTarget) uploadCover(coverUploadTarget, file);
      coverUploadTarget = null;
    });
  }

  function buildEditorDialog() {
    var wrap = document.createElement('div');
    wrap.className = 'studio-modal';
    wrap.id = 'studioEditor';
    wrap.hidden = true;
    wrap.innerHTML =
      '<div class="studio-backdrop" data-editor-close></div>' +
      '<form class="editor-panel" id="studioForm" role="dialog" aria-modal="true" aria-labelledby="editorTitle" tabindex="-1">' +
      '<header class="editor-head"><div><p class="editor-kicker">STUDIO · 本地编辑</p><h2 id="editorTitle">新增游戏</h2></div>' +
      '<button type="button" class="studio-close" data-editor-close aria-label="关闭编辑器">' + GL.icon('x') + '</button></header>' +
      '<div class="editor-body">' +
      '<div class="editor-cover-col"><div class="editor-cover" id="editorCover"></div><p class="editor-cover-hint" id="editorCoverHint"></p></div>' +
      '<div class="editor-fields">' +
      '<div class="field-row two">' +
      '<label class="field"><span>游戏名称 <em>*</em></span><input name="name_cn" id="f_name_cn" required maxlength="120" placeholder="例如：艾尔登法环" autocomplete="off"></label>' +
      '<label class="field"><span>英文名 <small>自动匹配封面的关键</small></span><input name="name_en" id="f_name_en" maxlength="200" placeholder="ELDEN RING" autocomplete="off"></label>' +
      '</div>' +
      '<div class="field-row four">' +
      '<label class="field"><span>游玩日期 <em>*</em></span><input type="date" name="date" id="f_date" required></label>' +
      '<label class="field"><span>时长（小时）</span><input type="number" name="playtime_hours" id="f_playtime" min="0" max="100000" step="0.1" placeholder="12.5" inputmode="decimal"></label>' +
      '<label class="field"><span>评分（0–10）</span><input type="number" name="rating" id="f_rating" min="0" max="10" step="0.1" placeholder="8.5" inputmode="decimal"></label>' +
      '<label class="field"><span>游玩天数</span><input type="number" name="days" id="f_days" min="0" step="0.5" placeholder="3" inputmode="decimal"></label>' +
      '</div>' +
      '<div class="field-row genres-row">' +
      '<label class="field"><span>平台</span><input name="platform" id="f_platform" list="platformList" maxlength="40" placeholder="Steam" autocomplete="off"><datalist id="platformList"></datalist></label>' +
      '<div class="field"><span>类型 <small>可多选；不选则记为「其他」</small></span><div class="genre-picker" id="genrePicker" role="group" aria-label="游戏类型"></div>' +
      '<div class="genre-custom"><input type="text" id="genreCustom" maxlength="24" placeholder="添加自定义类型，回车确认" aria-label="自定义类型"><button type="button" class="mini-btn" id="genreAddBtn">添加</button></div></div>' +
      '</div>' +
      '<label class="field"><span>版本 / 附加信息 <small>可选：DLC、年度版、Mod、平台版本等</small></span><input name="extra_info" id="f_extra" maxlength="500" placeholder="例如：含 DLC、年度版" autocomplete="off"></label>' +
      '<label class="field field-notes"><span>个人短评 <small>可选，写给自己的那一句话</small></span><textarea name="notes" id="f_notes" maxlength="2000" placeholder="名为宇宙的诗篇"></textarea><span class="char-count" id="notesCount">0 / 2000</span></label>' +
      '<div class="field-error" id="editorError" role="alert" hidden></div>' +
      '</div></div>' +
      '<footer class="editor-foot"><p class="editor-foot-note">保存会立刻写入本地数据与 Excel 备份；朋友看到的线上站需要点击「发布上线」后才会更新。</p>' +
      '<div class="editor-foot-buttons"><button type="button" class="btn btn-ghost" data-editor-close>取消</button><button type="submit" class="btn btn-gold" id="editorSubmit">保存</button></div></footer>' +
      '</form>';
    document.body.appendChild(wrap);
    refs.editor = wrap;
    refs.editorPanel = $('#studioForm', wrap);
    refs.editorTitle = $('#editorTitle', wrap);
    refs.editorCover = $('#editorCover', wrap);
    refs.editorCoverHint = $('#editorCoverHint', wrap);
    refs.form = $('#studioForm', wrap);
    refs.error = $('#editorError', wrap);
    refs.submitBtn = $('#editorSubmit', wrap);
    refs.notesCount = $('#notesCount', wrap);
    refs.genrePicker = $('#genrePicker', wrap);
    refs.genreCustom = $('#genreCustom', wrap);
    refs.platformList = $('#platformList', wrap);

    wrap.addEventListener('click', function (e) {
      if (e.target.closest('[data-editor-close]')) closeEditor();
      var opt = e.target.closest('.genre-option');
      if (opt) toggleGenre(opt.getAttribute('data-genre'));
    });
    $('#genreAddBtn', wrap).addEventListener('click', addCustomGenre);
    refs.genreCustom.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); addCustomGenre(); }
    });
    $('#f_notes', wrap).addEventListener('input', updateNotesCount);
    refs.form.addEventListener('submit', submitEditor);
  }

  // ---- editor form --------------------------------------------------------- //
  function updateNotesCount() {
    var notes = $('#f_notes', refs.form);
    if (refs.notesCount) refs.notesCount.textContent = notes.value.length + ' / 2000';
  }
  function refreshGenrePicker() {
    refs.genrePicker.innerHTML = availableGenres.map(function (gn) {
      var on = formGenres.indexOf(gn) !== -1;
      return '<button type="button" class="genre-option' + (on ? ' is-on' : '') + '" data-genre="' + esc(gn) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(gn) + '</button>';
    }).join('');
  }
  function toggleGenre(name) {
    var idx = formGenres.indexOf(name);
    if (idx >= 0) formGenres.splice(idx, 1); else formGenres.push(name);
    refreshGenrePicker();
  }
  function addCustomGenre() {
    var value = refs.genreCustom.value.trim().slice(0, 24);
    if (!value) return;
    if (availableGenres.indexOf(value) === -1) availableGenres.push(value);
    if (formGenres.indexOf(value) === -1) formGenres.push(value);
    refs.genreCustom.value = '';
    refreshGenrePicker();
  }
  function collectGenres() {
    var counts = {};
    (GL.getData().games || []).forEach(function (g) {
      (g.genres || []).forEach(function (gn) { if (gn !== '其他') counts[gn] = (counts[gn] || 0) + 1; });
    });
    return Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || a.localeCompare(b, 'zh'); });
  }
  function renderEditorCover(game) {
    if (game) {
      refs.editorCover.innerHTML = GL.posterMarkup(game, { loading: 'eager' });
      refs.editorCoverHint.textContent = game.cover ? '当前封面。保存后可在详情页重新匹配或上传新图。' : '还没有封面。保存后可在详情页点「自动匹配封面」或上传。';
    } else {
      refs.editorCover.innerHTML = '<div class="editor-cover-empty">' + GL.icon('image') + '<span>保存时按名称<br>自动搜索封面</span></div>';
      refs.editorCoverHint.textContent = '英文名越准确，自动匹配越准；匹配不到时可在详情页手动上传。';
    }
  }
  function openEditor(game, opts) {
    opts = opts || {};
    editorReturnTo = opts.returnTo || null;
    editingId = game ? game.id : null;
    var form = refs.form;
    form.reset();
    refs.error.hidden = true;
    refs.editorTitle.textContent = game ? '编辑游戏' : '新增游戏';
    refs.submitBtn.textContent = game ? '保存修改' : '保存';
    refs.submitBtn.disabled = false;

    availableGenres = collectGenres();
    formGenres = game ? (game.genres || []).slice() : [];
    formGenres.forEach(function (gn) { if (availableGenres.indexOf(gn) === -1) availableGenres.push(gn); });
    if (availableGenres.indexOf('其他') !== -1) {
      // keep "其他" at the end of the picker
      availableGenres = availableGenres.filter(function (n) { return n !== '其他'; }).concat(['其他']);
    }

    // platform suggestions
    var platformCounts = {};
    (GL.getData().games || []).forEach(function (g) { var p = g.platform || '其他'; platformCounts[p] = (platformCounts[p] || 0) + 1; });
    var platforms = Object.keys(platformCounts).sort(function (a, b) { return platformCounts[b] - platformCounts[a]; });
    ['Steam', 'XGP', 'PS5', 'Epic', 'EA Play', 'Ubisoft', 'GOG', '其他'].forEach(function (p) { if (platforms.indexOf(p) === -1) platforms.push(p); });
    refs.platformList.innerHTML = platforms.map(function (p) { return '<option value="' + esc(p) + '"></option>'; }).join('');

    var values = game || { name_cn: '', name_en: '', date: todayString(), playtime_hours: null, rating: null, days: null, platform: 'Steam', notes: '', extra_info: '' };
    $('#f_name_cn', form).value = values.name_cn || '';
    $('#f_name_en', form).value = values.name_en || '';
    $('#f_date', form).value = values.date || todayString();
    $('#f_playtime', form).value = values.playtime_hours == null ? '' : values.playtime_hours;
    $('#f_rating', form).value = values.rating == null ? '' : values.rating;
    var daysNum = values.days ? parseFloat(String(values.days)) : NaN;
    $('#f_days', form).value = isNaN(daysNum) ? '' : daysNum;
    $('#f_platform', form).value = values.platform || '';
    $('#f_extra', form).value = values.extra_info || '';
    $('#f_notes', form).value = values.notes || '';
    updateNotesCount();
    refreshGenrePicker();
    renderEditorCover(game);

    editorOpen = true;
    refs.editor.hidden = false;
    document.body.classList.add('is-locked');
    window.setTimeout(function () { try { $('#f_name_cn', form).focus({ preventScroll: true }); } catch (e) { $('#f_name_cn', form).focus(); } }, 60);
  }
  function closeEditor(reopenReturn) {
    if (!editorOpen) return;
    editorOpen = false;
    refs.editor.hidden = true;
    if (!GL.state.modalId) document.body.classList.remove('is-locked');
    var ret = editorReturnTo;
    editorReturnTo = null;
    editingId = null;
    if (reopenReturn !== false && ret && GL.gameById(ret)) {
      GL.openGame(ret);
    }
  }
  function showFormError(message) {
    refs.error.textContent = message;
    refs.error.hidden = false;
    try { refs.error.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { /* ignore */ }
  }
  function optionalNumber(raw) { var text = String(raw == null ? '' : raw).trim(); return text === '' ? null : Number(text); }
  function optionalText(raw) { var text = String(raw == null ? '' : raw).trim(); return text || null; }

  function submitEditor(e) {
    e.preventDefault();
    refs.error.hidden = true;
    if (!refs.form.reportValidity || !refs.form.reportValidity()) return;
    var fd = new FormData(refs.form);
    var payload = {
      name_cn: String(fd.get('name_cn') || '').trim(),
      name_en: optionalText(fd.get('name_en')),
      date: String(fd.get('date') || ''),
      playtime_hours: optionalNumber(fd.get('playtime_hours')),
      rating: optionalNumber(fd.get('rating')),
      days: optionalText(fd.get('days')) ? optionalText(fd.get('days')) + 'd' : null,
      platform: optionalText(fd.get('platform')) || '其他',
      genres: formGenres.length ? formGenres.slice() : ['其他'],
      extra_info: optionalText(fd.get('extra_info')),
      notes: optionalText(fd.get('notes'))
    };
    if (!payload.name_cn) { showFormError('游戏名称不能为空'); return; }
    if (!payload.date) { showFormError('请选择游玩日期'); return; }
    var isNew = !editingId;
    var targetId = editingId;
    var origLabel = refs.submitBtn.textContent;
    refs.submitBtn.disabled = true;
    refs.submitBtn.textContent = isNew ? '保存并获取封面…' : '保存中…';
    apiCall(isNew ? 'POST' : 'PUT', isNew ? '/api/games' : '/api/games/' + encodeURIComponent(targetId), payload).then(function (resp) {
      upsertGame(resp.game, resp.meta);
      if (isNew) {
        // Make the new entry visible immediately: jump to its year and clear filters.
        GL.state.year = String(resp.game.date).slice(0, 4);
        GL.state.search = ''; GL.state.platform = ''; GL.state.genre = '';
        var searchEl = $('#searchInput'); if (searchEl) searchEl.value = '';
        GL.state.animate = true;
      }
      GL.commit();
      markDirty();
      if (isNew) {
        var cs = resp.cover_status || {};
        if (cs.ok) GL.toast('已添加《' + resp.game.name_cn + '》，并自动配好封面', 'success', 3800);
        else GL.toast('已添加《' + resp.game.name_cn + '》到本地 · ' + (cs.message || '封面暂未自动获取，可在详情页补上'), 'info', 5200);
      } else {
        GL.toast('已保存《' + resp.game.name_cn + '》的修改', 'success');
      }
      refs.submitBtn.disabled = false;
      refs.submitBtn.textContent = origLabel;
      closeEditor(true);
    }).catch(function (err) {
      refs.submitBtn.disabled = false;
      refs.submitBtn.textContent = origLabel;
      showFormError(err.message || '保存失败');
    });
  }

  // ---- cover operations ---------------------------------------------------- //
  function withBusy(btn, text, task) {
    if (!btn || btn.disabled) return;
    var original = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add('is-busy');
    btn.innerHTML = GL.icon('refresh') + '<span>' + esc(text) + '</span>';
    Promise.resolve().then(task).catch(function (err) {
      GL.toast(err.message || '操作失败', 'error', 5000);
    }).then(function () {
      if (btn.isConnected) { btn.disabled = false; btn.classList.remove('is-busy'); btn.innerHTML = original; }
    });
  }
  function autoCover(id, btn) {
    withBusy(btn, '匹配中…', function () {
      return apiCall('POST', '/api/games/' + encodeURIComponent(id) + '/cover/auto', {}).then(function (resp) {
        upsertGame(resp.game, resp.meta);
        GL.commit();
        markDirty();
        var cs = resp.cover_status || {};
        if (cs.ok) GL.toast(cs.message || '封面已更新', 'success');
        else GL.toast(cs.message || '未能自动匹配封面', 'error', 5200);
      });
    });
  }
  function uploadCover(id, file) {
    if (file.size > 25 * 1024 * 1024) { GL.toast('封面图片不能超过 25MB', 'error'); return; }
    var allowed = /image\/(png|jpeg|webp|gif)/;
    if (file.type && !allowed.test(file.type)) { GL.toast('只支持 PNG / JPG / WebP / GIF 图片', 'error'); return; }
    GL.toast('正在上传封面…', 'info', 1800);
    readFileAsDataUrl(file).then(function (dataUrl) {
      return apiCall('POST', '/api/games/' + encodeURIComponent(id) + '/cover', { dataUrl: dataUrl });
    }).then(function (resp) {
      upsertGame(resp.game, resp.meta);
      GL.commit();
      markDirty();
      GL.toast(resp.cover_status && resp.cover_status.message ? resp.cover_status.message : '封面已更新', 'success');
    }).catch(function (err) { GL.toast(err.message || '封面上传失败', 'error', 5200); });
  }
  function deleteGame(id) {
    var g = GL.gameById(id);
    if (!g) return;
    if (!window.confirm('确定删除《' + g.name_cn + '》吗？\n\n记录会从本地数据中移除，封面文件也会一并删除；线上版本需要再次点击「发布上线」才会更新。')) return;
    apiCall('DELETE', '/api/games/' + encodeURIComponent(id)).then(function (resp) {
      if (GL.state.modalId === id) GL.closeModal();
      removeGame(id);
      if (resp.meta) { var data = GL.getData(); data.meta = Object.assign({}, data.meta || {}, resp.meta); }
      GL.commit();
      markDirty();
      GL.toast('已删除《' + g.name_cn + '》', 'success');
    }).catch(function (err) { GL.toast(err.message || '删除失败', 'error', 5000); });
  }

  // ---- excel backup / restore / publish ------------------------------------ //
  function backupExcel() {
    var btn = refs.backupBtn;
    if (btn.disabled) return;
    btn.disabled = true;
    apiCall('POST', '/api/backup', {}).then(function (resp) {
      GL.toast(resp.message || 'Excel 备份已更新', 'success', 4200);
    }).catch(function (err) {
      GL.toast(err.message || '备份失败', 'error', 5000);
    }).then(function () { btn.disabled = false; });
  }
  function importBackup(file) {
    refs.importFile.value = '';
    if (file.size > 20 * 1024 * 1024) { GL.toast('备份文件不能超过 20MB', 'error'); return; }
    var count = (GL.getData().games || []).length;
    if (!window.confirm('从备份恢复会用所选 Excel 替换当前的 ' + count + ' 条记录（同 ID 或同名游戏的封面会尽量保留）。\n\n确定继续吗？')) return;
    readFileAsDataUrl(file).then(function (dataUrl) {
      return apiCall('POST', '/api/import', { dataUrl: dataUrl });
    }).then(function (resp) {
      GL.setData(resp.data);
      var fresh = GL.gameById(GL.state.modalId);
      if (!fresh && GL.state.modalId) GL.closeModal();
      markDirty();
      GL.toast(resp.message || '已从备份恢复', 'success', 4200);
    }).catch(function (err) { GL.toast(err.message || '恢复备份失败', 'error', 6000); });
  }
  function publishNow() {
    if (publishing) return;
    publishing = true;
    var btn = refs.publishBtn;
    var original = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add('is-busy');
    btn.innerHTML = GL.icon('refresh') + '<span>发布中…</span>';
    GL.toast('正在构建成品并推送到 GitHub Pages…', 'info', 2600);
    apiCall('POST', '/api/publish', {}).then(function (resp) {
      dirty = false;
      lastPublish = resp.publish || null;
      if (resp.publish && resp.publish.url) publishUrl = resp.publish.url;
      setStatus();
      GL.toast('已推送上线（' + ((resp.publish && resp.publish.commit) || '已更新') + '）· 通常 30–60 秒后刷新线上链接即可看到', 'success', 6500);
    }).catch(function (err) {
      GL.toast('发布失败：' + (err.message || '未知错误'), 'error', 8000);
    }).then(function () {
      publishing = false;
      btn.disabled = false;
      btn.classList.remove('is-busy');
      btn.innerHTML = original;
      setStatus();
    });
  }

  // ---- global wiring ------------------------------------------------------- //
  function trapEditorFocus(e) {
    if (!editorOpen || e.key !== 'Tab') return;
    var nodes = Array.prototype.slice.call(refs.editorPanel.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(function (el) { return el.offsetParent !== null && !el.hidden; });
    if (!nodes.length) return;
    var first = nodes[0], last = nodes[nodes.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === refs.editorPanel)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function wireEvents() {
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-studio-action]');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      var action = btn.getAttribute('data-studio-action');
      var id = btn.getAttribute('data-id');
      if (action === 'edit') {
        var game = id ? GL.gameById(id) : null;
        var fromModal = !!(game && GL.state.modalId);
        if (game && fromModal) GL.closeModal();
        openEditor(game, { returnTo: fromModal ? id : null });
      } else if (action === 'auto-cover') {
        autoCover(id, btn);
      } else if (action === 'upload-cover') {
        coverUploadTarget = id;
        refs.coverFile.value = '';
        refs.coverFile.click();
      } else if (action === 'delete') {
        deleteGame(id);
      }
    }, true);

    document.addEventListener('keydown', function (e) {
      if (!editorOpen) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeEditor(); return; }
      trapEditorFocus(e);
    }, true);

    window.addEventListener('gl:modal-open', function (e) {
      if (e.detail && e.detail.game) injectModalActions(e.detail.game);
    }, true);

    var addBtn = $('#addGameBtn');
    if (addBtn) addBtn.addEventListener('click', function () { openEditor(null, {}); });

    var gamesView = $('#gamesView');
    if (gamesView && window.MutationObserver) {
      new MutationObserver(function () { decorateCards(gamesView); }).observe(gamesView, { childList: true, subtree: true });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !editorOpen && !GL.state.modalId) {
        // Enter on the add button is handled natively; nothing else to do.
      }
    });
  }

  function loadServerState() {
    apiCall('GET', '/api/state').then(function (resp) {
      var ps = resp.publish_state || {};
      lastPublish = ps.last_publish || null;
      if (ps.url) publishUrl = ps.url;
      dirty = !!ps.dirty;
      if (JSON.stringify(resp.data) !== JSON.stringify(GL.getData())) {
        GL.setData(resp.data);
      }
      decorateCards(document);
      setStatus();
    }).catch(function (err) {
      if (refs.status) refs.status.textContent = '本地服务连接失败';
      GL.toast(err.message || '无法连接本地编辑器服务', 'error', 6000);
    });
  }

  function init() {
    document.body.classList.add('studio-mode');
    Array.prototype.forEach.call(document.querySelectorAll('.studio-only'), function (el) { el.hidden = false; });
    buildDock();
    buildEditorDialog();
    wireEvents();
    decorateCards(document);
    setStatus();
    loadServerState();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    // app.js may have booted already; wait a tick for gl:ready-style setup.
    window.setTimeout(init, 0);
  }
})();
