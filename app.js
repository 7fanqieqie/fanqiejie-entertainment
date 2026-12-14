/* ============================================================
   范茄茄娱乐 · 前端主逻辑（原生 JS + Supabase）
   功能：注册/登录/退出、发图文（多图上传）、信息流、
        点赞、评论、个人主页、资料编辑、话题、搜索、灯箱
   ============================================================ */
(function () {
  'use strict';

  var CFG = window.SITE_CONFIG || {};
  var configOk = CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY &&
    CFG.SUPABASE_URL.indexOf('YOUR-') === -1 && CFG.SUPABASE_ANON_KEY.indexOf('YOUR-') === -1;

  var sb = configOk ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  }) : null;

  /* ---------------- 全局状态 ---------------- */
  var state = {
    me: null,
    profile: null,
    feedPosts: [],
    postsById: {},
    likedIds: {},
    commentsCache: {},
    commentsOpen: {},
    feedPage: 0,
    feedHasMore: true,
    feedLoading: false,
    feedFilter: null,
    profilePosts: [],
    profileTab: 'posts',
    viewingProfile: null,
    profileStats: { posts: 0, likes: 0 },
    hotTags: [],
    pendingImages: [],
    avatarFile: null,
    lightbox: { list: [], index: 0 }
  };

  var PAGE_SIZE = 15;

  /* ============================================================
     工具函数
     ============================================================ */
  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function toast(msg, type, duration) {
    type = type || 'info';
    duration = duration || 2400;
    var wrap = $('toastWrap');
    var el = document.createElement('div');
    el.className = 'toast ' + type;
    var ico = type === 'success' ? '✅' : type === 'error' ? '⚠️' : '🍅';
    el.innerHTML = '<span class="toast-ico">' + ico + '</span><span>' + esc(msg) + '</span>';
    wrap.appendChild(el);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 260);
    }, duration);
  }

  function timeAgo(iso) {
    if (!iso) return '';
    var t = new Date(iso).getTime();
    if (isNaN(t)) return '';
    var diff = Date.now() - t;
    var min = 60 * 1000, hour = 60 * min, day = 24 * hour;
    if (diff < min) return '刚刚';
    if (diff < hour) return Math.floor(diff / min) + '分钟前';
    if (diff < day) return Math.floor(diff / hour) + '小时前';
    if (diff < 7 * day) return Math.floor(diff / day) + '天前';
    var d = new Date(t);
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  var AVATAR_GRADIENTS = [
    'linear-gradient(135deg,#ff8a65,#ff5a3c)',
    'linear-gradient(135deg,#4facfe,#00c6fb)',
    'linear-gradient(135deg,#43e97b,#16a34a)',
    'linear-gradient(135deg,#fa709a,#f43f5e)',
    'linear-gradient(135deg,#a18cd1,#7c3aed)',
    'linear-gradient(135deg,#fccb90,#f97316)',
    'linear-gradient(135deg,#30cfd0,#0891b2)',
    'linear-gradient(135deg,#f6d365,#f59e0b)'
  ];
  function avatarGradient(seed) {
    var h = 0, s = String(seed || '?');
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return AVATAR_GRADIENTS[h % AVATAR_GRADIENTS.length];
  }

  function avatarHTML(profile, size) {
    var name = (profile && (profile.nickname || profile.username)) || '茄';
    var ch = esc(String(name).trim().charAt(0).toUpperCase() || '茄');
    var cls = 'avatar' + (size ? ' ' + size : '');
    if (profile && profile.avatar_url) {
      return '<div class="' + cls + '"><img src="' + esc(profile.avatar_url) + '" alt="' + esc(name) + '的头像" loading="lazy"></div>';
    }
    return '<div class="' + cls + '" style="background:' + avatarGradient((profile && (profile.id || profile.username)) || name) + '">' + ch + '</div>';
  }

  function setAvatar(el, profile, size) {
    if (!el) return;
    el.className = 'avatar' + (size ? ' ' + size : '');
    el.removeAttribute('style');
    if (profile && profile.avatar_url) {
      el.innerHTML = '<img src="' + esc(profile.avatar_url) + '" alt="头像">';
    } else {
      var name = (profile && (profile.nickname || profile.username)) || '茄';
      el.textContent = String(name).trim().charAt(0).toUpperCase() || '茄';
      el.style.background = avatarGradient((profile && (profile.id || profile.username)) || name);
    }
  }

  /* 先转义，再把 #话题# 高亮成可点击标签 */
  function renderContent(text) {
    var html = esc(text);
    return html.replace(/#([^#\s]+)#/g, function (m, tag) {
      return '<span class="tag" data-action="tag" data-tag="' + tag + '">#' + tag + '#</span>';
    });
  }

  function imagesHTML(images, postId) {
    if (!images || !images.length) return '';
    var n = Math.min(images.length, 9);
    var items = images.map(function (url, i) {
      return '<div class="grid-item" data-action="lightbox" data-post-id="' + postId + '" data-index="' + i + '">' +
        '<img src="' + esc(url) + '" alt="动态图片' + (i + 1) + '" loading="lazy"></div>';
    }).join('');
    return '<div class="img-grid n' + n + '">' + items + '</div>';
  }

  function friendlyAuthError(err) {
    var msg = (err && err.message) || String(err);
    if (/Invalid login credentials/i.test(msg)) return '邮箱或密码错误，请重试';
    if (/User already registered/i.test(msg)) return '该邮箱已经注册过啦，直接登录吧';
    if (/Email not confirmed/i.test(msg)) return '邮箱尚未验证，请先点击邮件中的确认链接（或联系站长关闭邮箱验证）';
    if (/Password should be at least 6/i.test(msg)) return '密码至少需要 6 位';
    if (/Unable to validate email address/i.test(msg)) return '邮箱格式不正确';
    if (/signup is disabled/i.test(msg)) return '本站暂时关闭了注册，请联系站长';
    return msg;
  }

  /* ============================================================
     弹窗
     ============================================================ */
  function openModal(id) {
    var m = $(id);
    if (!m) return;
    m.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeModal(id) {
    var m = $(id);
    if (!m) return;
    m.hidden = true;
    if (!document.querySelector('.modal-mask:not([hidden])')) {
      document.body.style.overflow = '';
    }
  }
  function openAuth(tab) {
    switchAuthTab(tab || 'login');
    $('loginError').hidden = true;
    $('registerError').hidden = true;
    openModal('authModal');
  }
  function switchAuthTab(tab) {
    var isLogin = tab === 'login';
    document.querySelectorAll('[data-auth-tab]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.authTab === tab);
    });
    $('loginForm').hidden = !isLogin;
    $('registerForm').hidden = isLogin;
  }

  /* ============================================================
     会话 / 用户资料
     ============================================================ */
  async function loadMyProfile(force) {
    if (!state.me) return null;
    if (!force && state.profile && state.profile.id === state.me.id) return state.profile;
    var res = await sb.from('profiles').select('*').eq('id', state.me.id).maybeSingle();
    if (res.error) { console.error('load profile', res.error); return null; }
    if (!res.data) {
      /* 兜底：触发器未生效时用注册元数据补建 */
      var meta = state.me.user_metadata || {};
      var emailName = (state.me.email || 'user').split('@')[0].replace(/[^a-zA-Z0-9_]/g, '') || 'user';
      var username = meta.username || (emailName + '_' + state.me.id.slice(0, 6));
      var nickname = meta.nickname || emailName;
      var ins = await sb.from('profiles').insert({
        id: state.me.id, username: username, nickname: nickname,
        avatar_url: meta.avatar_url || null, bio: meta.bio || ''
      }).select().single();
      state.profile = ins.data;
    } else {
      state.profile = res.data;
    }
    return state.profile;
  }

  function renderUserArea() {
    var area = $('userArea');
    if (!state.me || !state.profile) {
      area.innerHTML =
        '<button class="btn btn-outline btn-sm" id="loginBtnTop" type="button">登录</button>' +
        '<button class="btn btn-primary btn-sm" id="registerBtnTop" type="button">注册</button>';
      $('loginBtnTop').addEventListener('click', function () { openAuth('login'); });
      $('registerBtnTop').addEventListener('click', function () { openAuth('register'); });
      $('sideAuthCard').style.display = '';
      $('sideMe').style.display = 'none';
      return;
    }
    area.innerHTML =
      '<div class="user-chip" id="userChip">' +
        avatarHTML(state.profile, 'avatar-sm') +
        '<span class="chip-name">' + esc(state.profile.nickname) + '</span>' +
        '<span class="chip-arrow">▼</span>' +
        '<div class="dropdown" id="userDropdown" hidden>' +
          '<a href="#/u/' + encodeURIComponent(state.profile.username) + '" data-action="close-dropdown">👤 我的主页</a>' +
          '<button type="button" data-action="edit-profile">✏️ 编辑资料</button>' +
          '<div class="dd-divider"></div>' +
          '<button type="button" class="dd-danger" data-action="logout">🚪 退出登录</button>' +
        '</div>' +
      '</div>';
    $('userChip').addEventListener('click', function (e) {
      if (e.target.closest('.dropdown')) return;
      var dd = $('userDropdown');
      dd.hidden = !dd.hidden;
    });
    $('sideAuthCard').style.display = 'none';
    $('sideMe').style.display = '';
  }

  async function afterAuthSuccess() {
    await loadMyProfile(true);
    closeModal('authModal');
    renderUserArea();
    toast('欢迎回来，' + (state.profile ? state.profile.nickname : '茄茄用户') + '！', 'success');
    router();
  }

  async function handleLogin(e) {
    e.preventDefault();
    var email = $('loginEmail').value.trim();
    var password = $('loginPassword').value;
    var errEl = $('loginError');
    if (!email || !password) { errEl.textContent = '请输入邮箱和密码'; errEl.hidden = false; return; }
    var btn = $('loginSubmit');
    btn.disabled = true; btn.textContent = '登录中…';
    var res = await sb.auth.signInWithPassword({ email: email, password: password });
    btn.disabled = false; btn.textContent = '登 录';
    if (res.error) { errEl.textContent = friendlyAuthError(res.error); errEl.hidden = false; return; }
    await afterAuthSuccess();
  }

  async function handleRegister(e) {
    e.preventDefault();
    var nickname = $('regNickname').value.trim();
    var username = $('regUsername').value.trim();
    var email = $('regEmail').value.trim().toLowerCase();
    var password = $('regPassword').value;
    var errEl = $('registerError');
    function fail(msg) { errEl.textContent = msg; errEl.hidden = false; }

    if (!nickname) return fail('请填写昵称');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('邮箱格式不正确');
    if (password.length < 6) return fail('密码至少需要 6 位');
    if (username) {
      if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) return fail('用户名需为 3-24 位英文、数字或下划线');
      var dup = await sb.from('profiles').select('id').eq('username', username).maybeSingle();
      if (dup.data) return fail('该用户名已被占用，换一个吧');
    } else {
      var base = email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '') || 'user';
      username = base + '_' + Math.random().toString(36).slice(2, 7);
    }

    var btn = $('registerSubmit');
    btn.disabled = true; btn.textContent = '注册中…';
    var res = await sb.auth.signUp({
      email: email,
      password: password,
      options: { data: { username: username, nickname: nickname } }
    });
    btn.disabled = false; btn.textContent = '注册并进入';
    if (res.error) return fail(friendlyAuthError(res.error));
    if (res.data.session) {
      await afterAuthSuccess();
    } else {
      fail('注册成功！请前往邮箱点击确认链接，然后再登录（没收到请检查垃圾邮件）。');
    }
  }

  async function logout() {
    await sb.auth.signOut();
    var dd = $('userDropdown');
    if (dd) dd.hidden = true;
    toast('已退出登录', 'info');
  }

  function requireAuth() {
    if (state.me) return true;
    toast('请先登录或注册', 'info');
    openAuth('login');
    return false;
  }

  /* ============================================================
     路由（hash 路由，GitHub Pages 子路径也能正常工作）
     ============================================================ */
  function parseRoute() {
    var h = (location.hash || '').replace(/^#/, '') || '/home';
    var parts = h.split('/').filter(Boolean);
    if (parts.length === 0 || parts[0] === 'home') return { name: 'home' };
    if (parts[0] === 'explore') return { name: 'explore' };
    if (parts[0] === 'me') return { name: 'me' };
    if (parts[0] === 'post' && parts[1]) return { name: 'post', id: Number(parts[1]) };
    if (parts[0] === 'u' && parts[1]) return { name: 'profile', username: decodeURIComponent(parts[1]) };
    if (parts[0] === 'tag' && parts[1]) return { name: 'tag', tag: decodeURIComponent(parts[1]) };
    return { name: 'home' };
  }

  function updateNavActive(r) {
    var route = r.name;
    if (route === 'profile' && state.viewingProfile && state.me && state.viewingProfile.id === state.me.id) route = 'me';
    document.querySelectorAll('[data-route]').forEach(function (a) {
      a.classList.toggle('active', a.dataset.route === route);
    });
  }

  async function router() {
    var r = parseRoute();
    if (r.name === 'me') {
      if (!state.me) { openAuth('login'); location.hash = '#/home'; return; }
      location.hash = '#/u/' + encodeURIComponent(state.profile.username);
      return;
    }
    updateNavActive(r);
    window.scrollTo({ top: 0 });
    var content = $('content');
    if (r.name === 'home') await renderHome();
    else if (r.name === 'explore') await renderExplore();
    else if (r.name === 'tag') await renderTag(r.tag);
    else if (r.name === 'profile') await renderProfile(r.username);
    else if (r.name === 'post') await renderPost(r.id);
  }

  /* ============================================================
     信息流
     ============================================================ */
  function guestHeroHTML() {
    return '<div class="card guest-hero">' +
      '<div class="gh-emoji">🍅✨</div>' +
      '<h2>欢迎来到范茄茄娱乐</h2>' +
      '<p>像微博一样发图文、晒日常，和大家一起分享快乐。<br>所有人都能免费注册加入！</p>' +
      '<div class="gh-actions">' +
        '<button class="btn btn-primary btn-lg" type="button" data-action="open-auth" data-tab="register">立即注册</button>' +
        '<button class="btn btn-outline btn-lg" type="button" data-action="open-auth" data-tab="login">登录账号</button>' +
      '</div></div>';
  }

  function composerInlineHTML() {
    return '<div class="card composer-inline" data-action="open-composer" style="cursor:text;">' +
      avatarHTML(state.profile) +
      '<div class="ci-main"><div class="ci-fake-input">分享你的日常、美食、风景、心情…</div></div>' +
    '</div>';
  }

  async function renderHome() {
    var content = $('content');
    content.innerHTML =
      (state.me ? composerInlineHTML() : guestHeroHTML()) +
      '<div class="card" style="padding:6px 0;"><div id="feed"></div></div>';
    state.feedFilter = null;
    state.feedPage = 0; state.feedHasMore = true; state.feedPosts = [];
    await loadFeed(true);
  }

  async function renderExplore() {
    var content = $('content');
    content.innerHTML =
      '<div class="explore-banner">' +
        '<h2>🧭 发现精彩日常</h2>' +
        '<p>搜索动态内容，或从热门话题开始逛～</p>' +
        '<div style="display:flex;gap:8px;margin-top:14px;">' +
          '<input id="exploreSearch" placeholder="搜索关键词，如：军训、美食、广州…" ' +
            'style="flex:1;min-width:0;border:1.5px solid var(--line);border-radius:999px;padding:11px 18px;outline:none;background:#fff;">' +
          '<button class="btn btn-primary" type="button" data-action="explore-search">搜索</button>' +
        '</div>' +
        '<div class="tag-cloud" id="exploreTagCloud"></div>' +
      '</div>' +
      '<div class="card" style="padding:6px 0;"><div id="feed"></div></div>';
    renderHotTags();
    var input = $('exploreSearch');
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') doExploreSearch(); });
    state.feedFilter = null;
    state.feedPage = 0; state.feedHasMore = true; state.feedPosts = [];
    await loadFeed(true);
  }

  async function renderTag(tag) {
    var content = $('content');
    state.feedFilter = { type: 'tag', value: tag };
    state.feedPage = 0; state.feedHasMore = true; state.feedPosts = [];
    content.innerHTML =
      '<div class="card" style="display:flex;align-items:center;gap:14px;">' +
        '<div style="width:48px;height:48px;border-radius:13px;background:linear-gradient(135deg,var(--brand-1),var(--brand-2));color:#fff;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:800;flex-shrink:0;">#</div>' +
        '<div style="min-width:0;"><div style="font-size:19px;font-weight:800;word-break:break-all;">#' + esc(tag) + '#</div>' +
        '<div class="muted small">话题下的全部动态</div></div>' +
      '</div>' +
      '<div class="card" style="padding:6px 0;"><div id="feed"></div></div>';
    await loadFeed(true);
  }

  async function renderPost(id) {
    var content = $('content');
    content.innerHTML = '<div class="loading-box"><div class="spinner"></div>正在加载动态…</div>';
    var res = await sb.from('posts').select('*, profiles:user_id(id,username,nickname,avatar_url)').eq('id', id).maybeSingle();
    if (res.error || !res.data) {
      content.innerHTML = '<div class="empty-box"><span class="empty-ico">😢</span><div class="empty-title">动态不存在或已被删除</div>' +
        '<a class="btn btn-primary" style="margin-top:14px;" href="#/home">返回首页</a></div>';
      return;
    }
    var p = res.data;
    state.postsById[p.id] = p;
    if (state.me) await loadLikedIds([p.id]);
    state.commentsOpen[p.id] = true;
    content.innerHTML = '<div class="card" style="padding:6px 0;">' + postCardHTML(p) + '</div>';
    await loadComments(p.id);
  }

  async function loadFeed(reset) {
    if (state.feedLoading) return;
    if (reset) { state.feedPage = 0; state.feedHasMore = true; state.feedPosts = []; }
    if (!state.feedHasMore) return;
    state.feedLoading = true;
    renderFeedList(true);

    var q = sb.from('posts')
      .select('*, profiles:user_id(id,username,nickname,avatar_url)')
      .order('created_at', { ascending: false })
      .range(state.feedPage * PAGE_SIZE, state.feedPage * PAGE_SIZE + PAGE_SIZE - 1);

    if (state.feedFilter && state.feedFilter.type === 'tag') {
      q = q.ilike('content', '%#' + state.feedFilter.value + '#%');
    } else if (state.feedFilter && state.feedFilter.type === 'search') {
      q = q.ilike('content', '%' + state.feedFilter.value + '%');
    }

    var res = await q;
    state.feedLoading = false;
    if (res.error) {
      var feed = $('feed');
      if (feed) feed.innerHTML = '<div class="error-box">加载失败：' + esc(res.error.message) + '<br><button class="btn btn-ghost btn-sm" style="margin-top:10px;" onclick="location.reload()">刷新重试</button></div>';
      return;
    }
    var rows = res.data || [];
    var existing = {};
    state.feedPosts.forEach(function (p) { existing[p.id] = true; });
    rows.forEach(function (p) {
      if (!existing[p.id]) state.feedPosts.push(p);
      state.postsById[p.id] = p;
    });
    if (rows.length < PAGE_SIZE) state.feedHasMore = false;
    state.feedPage++;
    if (state.me) await loadLikedIds(state.feedPosts.map(function (p) { return p.id; }));
    renderFeedList(false);
    refreshHotTagsFromPosts();
  }

  function renderFeedList(loading) {
    var feed = $('feed');
    if (!feed) return;
    if (loading && state.feedPosts.length === 0) {
      feed.innerHTML = '<div class="loading-box"><div class="spinner"></div>正在加载…</div>';
      return;
    }
    if (state.feedPosts.length === 0) {
      var emptyText = state.feedFilter
        ? '没有找到相关动态，换个关键词或话题试试～'
        : '还没有动态，来发布第一条吧！';
      feed.innerHTML = '<div class="empty-box"><span class="empty-ico">🍅</span>' +
        '<div class="empty-title">这里空空如也</div><div class="small">' + emptyText + '</div></div>';
      return;
    }
    var html = state.feedPosts.map(postCardHTML).join('');
    if (state.feedHasMore) {
      html += '<div class="load-more"><button type="button" data-action="load-more">' +
        (state.feedLoading ? '加载中…' : '加载更多') + '</button></div>';
    } else {
      html += '<div class="load-more muted small">— 已经到底啦 —</div>';
    }
    feed.innerHTML = html;
  }

  async function loadLikedIds(ids) {
    if (!state.me || !ids || !ids.length) return;
    var res = await sb.from('likes').select('post_id').eq('user_id', state.me.id).in('post_id', ids);
    (res.data || []).forEach(function (l) { state.likedIds[l.post_id] = true; });
  }

  /* ============================================================
     动态卡片
     ============================================================ */
  function postCardHTML(p) {
    var u = p.profiles || {};
    var liked = !!state.likedIds[p.id];
    var isMine = state.me && p.user_id === state.me.id;
    var open = !!state.commentsOpen[p.id];
    return '<article class="card post" data-post-id="' + p.id + '">' +
      '<div class="post-head">' +
        '<span data-action="open-profile" data-username="' + esc(u.username || '') + '" style="cursor:pointer;">' + avatarHTML(u) + '</span>' +
        '<div class="post-user" data-action="open-profile" data-username="' + esc(u.username || '') + '">' +
          '<div class="post-nick">' + esc(u.nickname || u.username || '茄茄用户') + (isMine ? '<span class="badge">我</span>' : '') + '</div>' +
          '<div class="post-meta">@' + esc(u.username || '') + ' · ' + timeAgo(p.created_at) + '</div>' +
        '</div>' +
        (isMine ? '<button class="post-more" type="button" data-action="delete-post" data-post-id="' + p.id + '" title="删除动态">🗑️</button>' : '') +
      '</div>' +
      (p.content ? '<div class="post-content">' + renderContent(p.content) + '</div>' : '') +
      imagesHTML(p.images, p.id) +
      '<div class="post-actions">' +
        '<button class="pa-btn' + (liked ? ' liked' : '') + '" type="button" data-action="like" data-post-id="' + p.id + '">' +
          '<span class="pa-ico">' + (liked ? '❤️' : '🤍') + '</span><span class="pa-count">' + (p.likes_count || '') + '</span>' +
        '</button>' +
        '<button class="pa-btn" type="button" data-action="toggle-comments" data-post-id="' + p.id + '">' +
          '<span class="pa-ico">💬</span><span class="pa-count">' + (p.comments_count || '') + '</span>' +
        '</button>' +
        '<span class="pa-spacer"></span>' +
        '<button class="pa-btn" type="button" data-action="share" data-post-id="' + p.id + '">' +
          '<span class="pa-ico">🔗</span><span>分享</span>' +
        '</button>' +
      '</div>' +
      '<div class="comments' + (open ? ' open' : '') + '" id="comments-' + p.id + '">' +
        '<div class="comment-list" id="commentList-' + p.id + '"></div>' +
        '<div class="comment-input-row">' +
          avatarHTML(state.profile) +
          '<div class="comment-input-wrap">' +
            '<textarea class="comment-input" rows="1" placeholder="友善评论，温暖交流～" data-post-id="' + p.id + '"></textarea>' +
            '<button class="btn btn-primary btn-sm comment-send" type="button" data-action="send-comment" data-post-id="' + p.id + '">发送</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</article>';
  }

  function refreshPostActions(postId) {
    var p = state.postsById[postId];
    if (!p) return;
    document.querySelectorAll('.post[data-post-id="' + postId + '"]').forEach(function (card) {
      var likeBtn = card.querySelector('[data-action="like"]');
      if (likeBtn) {
        var liked = !!state.likedIds[postId];
        likeBtn.classList.toggle('liked', liked);
        likeBtn.querySelector('.pa-ico').textContent = liked ? '❤️' : '🤍';
        likeBtn.querySelector('.pa-count').textContent = p.likes_count || '';
      }
      var cmtCount = card.querySelector('[data-action="toggle-comments"] .pa-count');
      if (cmtCount) cmtCount.textContent = p.comments_count || '';
    });
  }

  async function toggleLike(postId) {
    if (!requireAuth()) return;
    var p = state.postsById[postId];
    if (!p) return;
    var liked = !!state.likedIds[postId];
    if (liked) {
      delete state.likedIds[postId];
      p.likes_count = Math.max(0, (p.likes_count || 1) - 1);
    } else {
      state.likedIds[postId] = true;
      p.likes_count = (p.likes_count || 0) + 1;
    }
    refreshPostActions(postId);
    var res;
    if (liked) {
      res = await sb.from('likes').delete().eq('post_id', postId).eq('user_id', state.me.id);
    } else {
      res = await sb.from('likes').insert({ post_id: postId, user_id: state.me.id });
    }
    if (res.error) {
      /* 回滚 */
      if (liked) { state.likedIds[postId] = true; p.likes_count += 1; }
      else { delete state.likedIds[postId]; p.likes_count = Math.max(0, p.likes_count - 1); }
      refreshPostActions(postId);
      toast('操作失败：' + res.error.message, 'error');
    }
  }

  async function deletePost(postId) {
    if (!requireAuth()) return;
    if (!confirm('确定删除这条动态吗？删除后不可恢复。')) return;
    var res = await sb.from('posts').delete().eq('id', postId).eq('user_id', state.me.id);
    if (res.error) { toast('删除失败：' + res.error.message, 'error'); return; }
    state.feedPosts = state.feedPosts.filter(function (p) { return p.id !== postId; });
    state.profilePosts = state.profilePosts.filter(function (p) { return p.id !== postId; });
    delete state.postsById[postId];
    if ($('feed')) renderFeedList(false);
    if ($('profileFeed')) renderProfileFeed();
    toast('动态已删除', 'success', 1500);
  }

  async function sharePost(postId) {
    var url = location.origin + location.pathname + '#/post/' + postId;
    try {
      await navigator.clipboard.writeText(url);
      toast('帖子链接已复制，快去分享吧～', 'success');
    } catch (e) {
      prompt('复制以下链接分享给好友：', url);
    }
  }

  /* ============================================================
     评论
     ============================================================ */
  async function toggleComments(postId) {
    var box = $('comments-' + postId);
    if (!box) return;
    var willOpen = !box.classList.contains('open');
    box.classList.toggle('open', willOpen);
    if (willOpen) {
      state.commentsOpen[postId] = true;
      if (!state.commentsCache[postId]) await loadComments(postId);
      else renderComments(postId);
    } else {
      state.commentsOpen[postId] = false;
    }
  }

  async function loadComments(postId) {
    var list = $('commentList-' + postId);
    if (list) list.innerHTML = '<div class="muted small" style="padding:6px 0;">评论加载中…</div>';
    var res = await sb.from('comments')
      .select('*, profiles:user_id(id,username,nickname,avatar_url)')
      .eq('post_id', postId)
      .order('created_at', { ascending: true })
      .limit(100);
    state.commentsCache[postId] = res.data || [];
    renderComments(postId);
  }

  function renderComments(postId) {
    var list = $('commentList-' + postId);
    if (!list) return;
    var comments = state.commentsCache[postId] || [];
    if (!comments.length) {
      list.innerHTML = '<div class="muted small" style="padding:4px 0 8px;">还没有评论，来抢沙发～</div>';
      return;
    }
    list.innerHTML = comments.map(function (c) {
      var u = c.profiles || {};
      var mine = state.me && c.user_id === state.me.id;
      return '<div class="comment-item">' +
        '<span data-action="open-profile" data-username="' + esc(u.username || '') + '" style="cursor:pointer;">' + avatarHTML(u, 'avatar-sm') + '</span>' +
        '<div class="comment-body">' +
          '<div class="comment-head">' +
            '<span class="comment-nick" data-action="open-profile" data-username="' + esc(u.username || '') + '" style="cursor:pointer;">' + esc(u.nickname || u.username || '茄茄用户') + '</span>' +
            '<span class="comment-time">' + timeAgo(c.created_at) + '</span>' +
            (mine ? '<button class="comment-del" type="button" data-action="delete-comment" data-comment-id="' + c.id + '" data-post-id="' + postId + '">删除</button>' : '') +
          '</div>' +
          '<div class="comment-text">' + renderContent(c.content) + '</div>' +
        '</div></div>';
    }).join('');
  }

  async function sendComment(postId) {
    if (!requireAuth()) return;
    var card = document.querySelector('.post[data-post-id="' + postId + '"]');
    var input = card ? card.querySelector('.comment-input') : null;
    var content = input ? input.value.trim() : '';
    if (!content) { toast('评论内容不能为空', 'error'); return; }
    var btn = card ? card.querySelector('[data-action="send-comment"]') : null;
    if (btn) btn.disabled = true;
    var res = await sb.from('comments').insert({ post_id: postId, user_id: state.me.id, content: content });
    if (btn) btn.disabled = false;
    if (res.error) { toast('评论失败：' + res.error.message, 'error'); return; }
    if (input) input.value = '';
    await loadComments(postId);
    var p = state.postsById[postId];
    if (p) { p.comments_count = (p.comments_count || 0) + 1; refreshPostActions(postId); }
    toast('评论成功', 'success', 1400);
  }

  async function deleteComment(commentId, postId) {
    if (!requireAuth()) return;
    if (!confirm('确定删除这条评论吗？')) return;
    var res = await sb.from('comments').delete().eq('id', commentId).eq('user_id', state.me.id);
    if (res.error) { toast('删除失败：' + res.error.message, 'error'); return; }
    state.commentsCache[postId] = (state.commentsCache[postId] || []).filter(function (c) { return c.id !== commentId; });
    renderComments(postId);
    var p = state.postsById[postId];
    if (p) { p.comments_count = Math.max(0, (p.comments_count || 1) - 1); refreshPostActions(postId); }
    toast('评论已删除', 'success', 1400);
  }

  /* ============================================================
     发布动态 + 图片上传
     ============================================================ */
  function openComposer() {
    if (!state.me) { openAuth('login'); return; }
    resetComposer();
    openModal('composerModal');
  }

  function resetComposer() {
    state.pendingImages = [];
    $('composerText').value = '';
    $('composerCount').textContent = '0';
    $('imgPreviewGrid').innerHTML = '';
    $('imgInput').value = '';
    $('imgHint').textContent = '';
    setAvatar($('composerAvatar'), state.profile);
    $('composerNick').textContent = state.profile ? state.profile.nickname : '';
    $('composerUsername').textContent = state.profile ? '@' + state.profile.username : '';
  }

  function handleImagePick(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    files.forEach(function (f) {
      if (state.pendingImages.length >= 9) { toast('最多上传 9 张图片', 'error'); return; }
      if (!f.type || f.type.indexOf('image/') !== 0) { toast('只能选择图片文件', 'error'); return; }
      if (f.size > 10 * 1024 * 1024) { toast('「' + f.name + '」超过 10MB', 'error'); return; }
      var reader = new FileReader();
      reader.onload = function (e) {
        state.pendingImages.push({ file: f, dataUrl: e.target.result });
        renderComposerPreview();
      };
      reader.readAsDataURL(f);
    });
  }

  function renderComposerPreview() {
    $('imgPreviewGrid').innerHTML = state.pendingImages.map(function (img, i) {
      return '<div class="pv-item"><img src="' + img.dataUrl + '" alt="预览' + (i + 1) + '">' +
        '<button class="pv-del" type="button" data-action="remove-pending-image" data-index="' + i + '">✕</button></div>';
    }).join('');
    $('imgHint').textContent = state.pendingImages.length ? '已选 ' + state.pendingImages.length + '/9 张' : '';
  }

  async function uploadImage(file, bucket, uid, prefix) {
    var ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'jpg';
    var path = uid + '/' + prefix + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.' + ext;
    var up = await sb.storage.from(bucket).upload(path, file, {
      cacheControl: '3600', upsert: false, contentType: file.type
    });
    if (up.error) throw up.error;
    var pub = sb.storage.from(bucket).getPublicUrl(path);
    return pub.data.publicUrl;
  }

  async function submitPost() {
    if (!requireAuth()) { closeModal('composerModal'); return; }
    var text = $('composerText').value.trim();
    var files = state.pendingImages.map(function (x) { return x.file; });
    if (!text && files.length === 0) { toast('说点什么或选张图片吧～', 'error'); return; }
    var btn = $('publishBtn');
    btn.disabled = true; btn.textContent = '发布中…';
    try {
      var urls = [];
      for (var i = 0; i < files.length; i++) {
        urls.push(await uploadImage(files[i], 'post-images', state.me.id, 'post'));
      }
      var ins = await sb.from('posts').insert({
        user_id: state.me.id, content: text, images: urls
      });
      if (ins.error) throw ins.error;
      resetComposer();
      closeModal('composerModal');
      toast('发布成功，快乐分享！🎉', 'success');
      router();
    } catch (e) {
      console.error(e);
      toast('发布失败：' + (e.message || '请稍后重试'), 'error', 3200);
    } finally {
      btn.disabled = false; btn.textContent = '发布';
    }
  }

  /* ============================================================
     个人主页 + 编辑资料
     ============================================================ */
  async function renderProfile(username) {
    var content = $('content');
    content.innerHTML = '<div class="loading-box"><div class="spinner"></div>正在加载主页…</div>';
    var res = await sb.from('profiles').select('*').eq('username', username).maybeSingle();
    if (res.error || !res.data) {
      content.innerHTML = '<div class="empty-box"><span class="empty-ico">🧐</span><div class="empty-title">没有找到这个用户</div>' +
        '<a class="btn btn-primary" style="margin-top:14px;" href="#/home">返回首页</a></div>';
      return;
    }
    var p = res.data;
    state.viewingProfile = p;
    state.profileTab = 'posts';
    var isMe = state.me && state.me.id === p.id;

    var statsRes = await Promise.all([
      sb.from('posts').select('id', { count: 'exact', head: true }).eq('user_id', p.id),
      sb.from('posts').select('likes_count').eq('user_id', p.id)
    ]);
    var postCount = statsRes[0].count || 0;
    var likeSum = (statsRes[1].data || []).reduce(function (s, x) { return s + (x.likes_count || 0); }, 0);
    state.profileStats = { posts: postCount, likes: likeSum };

    content.innerHTML = profileHeroHTML(p, isMe) +
      '<div class="card" style="padding:6px 0;"><div id="profileFeed"></div></div>';
    await loadProfilePosts(p.id, 'posts');
  }

  function profileHeroHTML(p, isMe) {
    var st = state.profileStats;
    var actionBtn = isMe
      ? '<button class="btn btn-outline" type="button" data-action="edit-profile">✏️ 编辑资料</button>'
      : '<button class="btn btn-outline" type="button" data-action="share-profile" data-username="' + esc(p.username) + '">🔗 分享主页</button>';
    return '<div class="card profile-hero">' +
      '<div class="profile-cover"></div>' +
      '<div class="profile-info">' +
        '<div class="profile-info-top">' +
          avatarHTML(p, 'avatar-xl') +
          '<div class="profile-actions">' + actionBtn + '</div>' +
        '</div>' +
        '<div class="profile-name-row">' +
          '<span class="profile-name">' + esc(p.nickname) + '</span>' +
          '<span class="profile-username">@' + esc(p.username) + '</span>' +
        '</div>' +
        (p.bio ? '<div class="profile-bio">' + esc(p.bio) + '</div>'
               : '<div class="profile-bio muted">这个人很懒，还没有写简介～</div>') +
        '<div class="profile-stats">' +
          '<div class="stat"><div class="num">' + st.posts + '</div><div class="lbl">动态</div></div>' +
          '<div class="stat"><div class="num">' + st.likes + '</div><div class="lbl">获赞</div></div>' +
        '</div>' +
      '</div>' +
      '<div class="profile-tabs">' +
        '<button class="profile-tab active" type="button" data-action="profile-tab" data-tab="posts">动态</button>' +
        '<button class="profile-tab" type="button" data-action="profile-tab" data-tab="liked">赞过</button>' +
      '</div>' +
    '</div>';
  }

  async function switchProfileTab(tab) {
    state.profileTab = tab;
    document.querySelectorAll('.profile-tab').forEach(function (t) {
      t.classList.toggle('active', t.dataset.tab === tab);
    });
    if (state.viewingProfile) await loadProfilePosts(state.viewingProfile.id, tab);
  }

  async function loadProfilePosts(uid, kind) {
    var box = $('profileFeed');
    if (!box) return;
    box.innerHTML = '<div class="loading-box"><div class="spinner"></div>加载中…</div>';
    var posts = [];
    if (kind === 'posts') {
      var res = await sb.from('posts')
        .select('*, profiles:user_id(id,username,nickname,avatar_url)')
        .eq('user_id', uid).order('created_at', { ascending: false }).limit(50);
      if (res.error) { box.innerHTML = '<div class="error-box">加载失败：' + esc(res.error.message) + '</div>'; return; }
      posts = res.data || [];
    } else {
      var likesRes = await sb.from('likes').select('post_id').eq('user_id', uid)
        .order('created_at', { ascending: false }).limit(50);
      var ids = (likesRes.data || []).map(function (l) { return l.post_id; });
      if (ids.length) {
        var postsRes = await sb.from('posts')
          .select('*, profiles:user_id(id,username,nickname,avatar_url)')
          .in('id', ids).order('created_at', { ascending: false });
        posts = postsRes.data || [];
      }
    }
    posts.forEach(function (p) { state.postsById[p.id] = p; });
    if (state.me) await loadLikedIds(posts.map(function (p) { return p.id; }));
    state.profilePosts = posts;
    renderProfileFeed();
  }

  function renderProfileFeed() {
    var box = $('profileFeed');
    if (!box) return;
    if (!state.profilePosts.length) {
      var liked = state.profileTab === 'liked';
      box.innerHTML = '<div class="empty-box"><span class="empty-ico">' + (liked ? '💛' : '📝') + '</span>' +
        '<div class="empty-title">' + (liked ? '还没有赞过任何动态' : '还没有发布动态') + '</div>' +
        '<div class="small">' + (liked ? '去首页发现喜欢的内容吧～' : '发布第一条动态，开启你的分享之旅吧～') + '</div></div>';
      return;
    }
    box.innerHTML = state.profilePosts.map(postCardHTML).join('');
  }

  function openProfileModal() {
    if (!state.profile) return;
    state.avatarFile = null;
    $('editNickname').value = state.profile.nickname || '';
    $('editUsername').value = state.profile.username || '';
    $('editBio').value = state.profile.bio || '';
    $('profileError').hidden = true;
    setAvatar($('editAvatarPreview'), state.profile, 'avatar-xl');
    openModal('profileModal');
  }

  function handleAvatarPick(e) {
    var f = e.target.files[0];
    if (!f) return;
    if (!f.type || f.type.indexOf('image/') !== 0) { toast('请选择图片文件', 'error'); return; }
    if (f.size > 5 * 1024 * 1024) { toast('头像图片不能超过 5MB', 'error'); return; }
    state.avatarFile = f;
    var reader = new FileReader();
    reader.onload = function (ev) {
      var el = $('editAvatarPreview');
      el.innerHTML = '<img src="' + ev.target.result + '" alt="头像预览">';
      el.style.background = '';
    };
    reader.readAsDataURL(f);
  }

  async function saveProfile() {
    var nickname = $('editNickname').value.trim();
    var username = $('editUsername').value.trim();
    var bio = $('editBio').value.trim();
    var errEl = $('profileError');
    function fail(msg) { errEl.textContent = msg; errEl.hidden = false; }

    if (!nickname) return fail('昵称不能为空');
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) return fail('用户名需为 3-24 位英文、数字或下划线');
    var dup = await sb.from('profiles').select('id').eq('username', username).neq('id', state.me.id).maybeSingle();
    if (dup.data) return fail('该用户名已被占用，换一个吧');

    var btn = $('saveProfileBtn');
    btn.disabled = true; btn.textContent = '保存中…';
    try {
      var avatarUrl = state.profile.avatar_url;
      if (state.avatarFile) {
        avatarUrl = await uploadImage(state.avatarFile, 'avatars', state.me.id, 'avatar');
      }
      var upd = await sb.from('profiles').update({
        nickname: nickname, username: username, bio: bio, avatar_url: avatarUrl
      }).eq('id', state.me.id);
      if (upd.error) throw upd.error;
      await loadMyProfile(true);
      closeModal('profileModal');
      renderUserArea();
      toast('资料已保存', 'success');
      router();
    } catch (e) {
      fail(e.message || '保存失败');
    } finally {
      btn.disabled = false; btn.textContent = '保存';
    }
  }

  /* ============================================================
     热门话题
     ============================================================ */
  async function loadHotTags() {
    var res = await sb.from('posts').select('content').order('created_at', { ascending: false }).limit(100);
    var counts = {};
    (res.data || []).forEach(function (p) {
      var tags = (p.content || '').match(/#([^#\s]+)#/g) || [];
      tags.forEach(function (t) {
        var name = t.slice(1, -1);
        counts[name] = (counts[name] || 0) + 1;
      });
    });
    state.hotTags = Object.keys(counts).map(function (name) {
      return { name: name, count: counts[name] };
    }).sort(function (a, b) { return b.count - a.count; }).slice(0, 10);
    renderHotTags();
  }

  function refreshHotTagsFromPosts() {
    /* 用已加载的帖子增量补充右侧话题（不额外请求） */
    var counts = {};
    state.hotTags.forEach(function (t) { counts[t.name] = t.count; });
    state.feedPosts.forEach(function (p) {
      var tags = (p.content || '').match(/#([^#\s]+)#/g) || [];
      tags.forEach(function (t) {
        var name = t.slice(1, -1);
        counts[name] = (counts[name] || 0) + 1;
      });
    });
    state.hotTags = Object.keys(counts).map(function (name) {
      return { name: name, count: counts[name] };
    }).sort(function (a, b) { return b.count - a.count; }).slice(0, 10);
    renderHotTags();
  }

  function renderHotTags() {
    var box = $('hotTags');
    if (box) {
      if (!state.hotTags.length) {
        box.innerHTML = '<div class="muted small">还没有话题，发动态时用 #话题# 开启第一个吧～</div>';
      } else {
        box.innerHTML = state.hotTags.slice(0, 6).map(function (t, i) {
          return '<div class="hot-tag" data-action="tag" data-tag="' + esc(t.name) + '">' +
            '<span class="rank">' + (i + 1) + '</span>' +
            '<span class="tag-name">#' + esc(t.name) + '#</span>' +
            '<span class="tag-count">' + t.count + '条</span></div>';
        }).join('');
      }
    }
    var cloud = $('exploreTagCloud');
    if (cloud) {
      cloud.innerHTML = state.hotTags.map(function (t) {
        return '<span class="tag-chip" data-action="tag" data-tag="' + esc(t.name) + '">#' + esc(t.name) + '#<span class="tc-count">' + t.count + '</span></span>';
      }).join('');
    }
  }

  function doExploreSearch() {
    var input = $('exploreSearch');
    var kw = input ? input.value.trim() : '';
    if (!kw) { toast('请输入搜索关键词', 'error'); return; }
    state.feedFilter = { type: 'search', value: kw };
    state.feedPage = 0; state.feedHasMore = true; state.feedPosts = [];
    loadFeed(true);
    var feed = $('feed');
    if (feed) feed.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ============================================================
     图片灯箱
     ============================================================ */
  function openLightbox(postId, index) {
    var p = state.postsById[postId];
    if (!p || !p.images || !p.images.length) return;
    state.lightbox.list = p.images;
    state.lightbox.index = index || 0;
    $('lightbox').hidden = false;
    renderLightbox();
  }
  function renderLightbox() {
    var lb = state.lightbox;
    $('lightboxImg').src = lb.list[lb.index];
    $('lightboxIndex').textContent = (lb.index + 1) + ' / ' + lb.list.length;
    $('lightboxPrev').style.visibility = lb.list.length > 1 ? 'visible' : 'hidden';
    $('lightboxNext').style.visibility = lb.list.length > 1 ? 'visible' : 'hidden';
  }
  function lightboxStep(delta) {
    var lb = state.lightbox;
    if (!lb.list.length) return;
    lb.index = (lb.index + delta + lb.list.length) % lb.list.length;
    renderLightbox();
  }
  function closeLightbox() { $('lightbox').hidden = true; }

  /* ============================================================
     全局事件委托
     ============================================================ */
  async function onGlobalClick(e) {
    /* 点击用户菜单外部时收起下拉 */
    var chip = $('userChip');
    if (chip && !e.target.closest('#userChip')) {
      var dd = $('userDropdown');
      if (dd) dd.hidden = true;
    }

    var el = e.target.closest('[data-action]');
    if (!el) return;
    var action = el.dataset.action;

    if (action === 'close-dropdown') { var d1 = $('userDropdown'); if (d1) d1.hidden = true; return; }
    if (action === 'logout') { await logout(); return; }
    if (action === 'edit-profile') { openProfileModal(); return; }
    if (action === 'open-composer') { openComposer(); return; }
    if (action === 'open-auth') { openAuth(el.dataset.tab || 'login'); return; }
    if (action === 'remove-pending-image') {
      state.pendingImages.splice(Number(el.dataset.index), 1);
      renderComposerPreview();
      return;
    }
    if (action === 'tag') { location.hash = '#/tag/' + encodeURIComponent(el.dataset.tag); return; }
    if (action === 'open-profile') {
      var u = el.dataset.username;
      if (u) location.hash = '#/u/' + encodeURIComponent(u);
      return;
    }
    if (action === 'share-profile') {
      var url = location.origin + location.pathname + '#/u/' + encodeURIComponent(el.dataset.username);
      try { await navigator.clipboard.writeText(url); toast('主页链接已复制，快去分享吧～', 'success'); }
      catch (err) { prompt('复制以下链接分享：', url); }
      return;
    }
    if (action === 'like') { await toggleLike(Number(el.dataset.postId)); return; }
    if (action === 'toggle-comments') { await toggleComments(Number(el.dataset.postId)); return; }
    if (action === 'delete-post') { await deletePost(Number(el.dataset.postId)); return; }
    if (action === 'delete-comment') { await deleteComment(Number(el.dataset.commentId), Number(el.dataset.postId)); return; }
    if (action === 'send-comment') { await sendComment(Number(el.dataset.postId)); return; }
    if (action === 'lightbox') { openLightbox(Number(el.dataset.postId), Number(el.dataset.index || 0)); return; }
    if (action === 'load-more') { await loadFeed(false); return; }
    if (action === 'profile-tab') { await switchProfileTab(el.dataset.tab); return; }
    if (action === 'explore-search') { doExploreSearch(); return; }
    if (action === 'share') { await sharePost(Number(el.dataset.postId)); return; }
  }

  function onKeydown(e) {
    if (e.key === 'Escape') {
      if (!$('lightbox').hidden) { closeLightbox(); return; }
      var openMask = document.querySelector('.modal-mask:not([hidden])');
      if (openMask) { closeModal(openMask.id); return; }
    }
    if (!$('lightbox').hidden) {
      if (e.key === 'ArrowLeft') lightboxStep(-1);
      if (e.key === 'ArrowRight') lightboxStep(1);
    }
    if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('comment-input') && !e.shiftKey) {
      e.preventDefault();
      sendComment(Number(e.target.dataset.postId));
    }
  }

  function bindEvents() {
    $('composeBtnTop').addEventListener('click', openComposer);
    $('composeBtnMobile').addEventListener('click', openComposer);
    $('sideLoginBtn').addEventListener('click', function () { openAuth('login'); });

    $('loginForm').addEventListener('submit', handleLogin);
    $('registerForm').addEventListener('submit', handleRegister);
    $('publishBtn').addEventListener('click', submitPost);
    $('imgInput').addEventListener('change', function (e) { handleImagePick(e.target.files); });
    $('saveProfileBtn').addEventListener('click', saveProfile);
    $('avatarInput').addEventListener('change', handleAvatarPick);

    document.addEventListener('click', onGlobalClick);
    document.addEventListener('keydown', onKeydown);

    document.querySelectorAll('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () { closeModal(b.dataset.close); });
    });
    document.querySelectorAll('.modal-mask').forEach(function (m) {
      m.addEventListener('click', function (e) { if (e.target === m) closeModal(m.id); });
    });
    document.querySelectorAll('[data-auth-tab]').forEach(function (t) {
      t.addEventListener('click', function () { switchAuthTab(t.dataset.authTab); });
    });
    document.querySelectorAll('[data-switch-auth]').forEach(function (a) {
      a.addEventListener('click', function () { switchAuthTab(a.dataset.switchAuth); });
    });

    $('composerText').addEventListener('input', function (e) {
      $('composerCount').textContent = e.target.value.length;
    });

    $('lightboxClose').addEventListener('click', closeLightbox);
    $('lightboxPrev').addEventListener('click', function () { lightboxStep(-1); });
    $('lightboxNext').addEventListener('click', function () { lightboxStep(1); });
    $('lightbox').addEventListener('click', function (e) { if (e.target === $('lightbox')) closeLightbox(); });

    window.addEventListener('hashchange', router);
  }

  /* ============================================================
     启动
     ============================================================ */
  async function init() {
    if (!configOk) {
      $('content').innerHTML =
        '<div class="error-box" style="margin-top:40px;">' +
        '⚠️ 网站还没有配置 Supabase 后端密钥。<br><br>' +
        '请打开 <b>config.js</b>，填入 Supabase 项目的 ' +
        '<b>SUPABASE_URL</b> 和 <b>SUPABASE_ANON_KEY</b> 后刷新页面。' +
        '</div>';
      return;
    }
    bindEvents();

    sb.auth.onAuthStateChange(function (event, session) {
      if (event === 'SIGNED_OUT') {
        state.me = null; state.profile = null;
        state.likedIds = {}; state.commentsCache = {}; state.commentsOpen = {};
        renderUserArea();
        router();
      } else if (event === 'SIGNED_IN' && session) {
        if (!state.me || state.me.id !== session.user.id) {
          state.me = session.user;
          loadMyProfile().then(function () { renderUserArea(); router(); });
        }
      }
    });

    var sessRes = await sb.auth.getSession();
    if (sessRes.data.session) {
      state.me = sessRes.data.session.user;
      await loadMyProfile();
    }
    renderUserArea();
    await router();
    loadHotTags();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
