/* ==========================================================================
   Nabe Dergisi — Direct Streaming Magazine Reader & Library
   Android-First · History-Integrated Back Gesture · Zero Download
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_PROGRESS_KEY = 'nabe_dergisi_progress_v1';
  const STORAGE_PREFS_KEY = 'nabe_dergisi_prefs_v1';
  const PAGE_TURN_MS = 1200;
  const MONTHS_TR = [
    'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
    'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'
  ];

  const state = {
    issues: [],
    sort: 'newest',
    progress: loadJSON(STORAGE_PROGRESS_KEY, {}),
    prefs: loadJSON(STORAGE_PREFS_KEY, { hintSeen: false }),
    activeIssue: null,
    currentPage: 1,
    slideIndex: 0,
    hudVisible: true,
    thumbsOpen: false,
    introPending: false,
    savedLibraryScrollY: 0,
    barLocked: false,
    touchActive: false,
    barLockTimer: null,
    barPillDelayTimer: null,
    barPillHideTimer: null,
    pageTurnsWithBar: 0,
    lastSlideWidth: 0,
    scrolledDuringTouch: false,
    progressDirty: false,
    postTurnRaf: null,
    preloadTimer: null,
    slides: [],
    slideImgs: [],
    slidePlaceholders: [],
    track: {
      x: 0,
      anim: null
    },
    zoom: {
      active: false,
      scale: 1,
      tx: 0,
      ty: 0,
      frame: null,
      dragging: false,
      startX: 0,
      startY: 0,
      originTx: 0,
      originTy: 0
    }
  };

  // DOM Referansları
  const dom = {
    libraryView: document.getElementById('library-view'),
    brandLink: document.getElementById('brand-link'),
    issueCountBadge: document.getElementById('issue-count-badge'),
    featuredSection: document.getElementById('featured-section'),
    magazineGrid: document.getElementById('magazine-grid'),
    emptyState: document.getElementById('empty-state'),

    readerView: document.getElementById('reader-view'),
    readerStage: document.getElementById('reader-stage'),
    readerTrack: document.getElementById('reader-track'),
    edgeZoneLeft: document.getElementById('edge-zone-left'),
    edgeZoneRight: document.getElementById('edge-zone-right'),
    barHidePill: document.getElementById('bar-hide-pill'),
    readerIssueNum: document.getElementById('reader-issue-num'),
    readerIssueTitle: document.getElementById('reader-issue-title'),
    btnCloseReader: document.getElementById('btn-close-reader'),
    btnThumbs: document.getElementById('btn-thumbs'),
    pageCounter: document.getElementById('page-counter'),
    pageSlider: document.getElementById('page-slider'),
    btnPrevPage: document.getElementById('btn-prev-page'),
    btnNextPage: document.getElementById('btn-next-page'),
    edgeProgressFill: document.getElementById('edge-progress-fill'),
    zoomResetPill: document.getElementById('zoom-reset-pill'),

    thumbsOverlay: document.getElementById('thumbs-overlay'),
    thumbsBackdrop: document.getElementById('thumbs-backdrop'),
    btnCloseThumbs: document.getElementById('btn-close-thumbs'),
    thumbsGrid: document.getElementById('thumbs-grid'),

    vpLvh: document.getElementById('vp-lvh'),
    vpSvh: document.getElementById('vp-svh'),
    vpDvh: document.getElementById('vp-dvh')
  };

  /* ------------------------------------------------------------------------
     Yardımcılar
     ------------------------------------------------------------------------ */

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Gizli mod vb. sessizce geç
    }
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function pad3(n) {
    return String(n).padStart(3, '0');
  }

  function formatDateTR(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getUTCDate()} ${MONTHS_TR[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  }

  function pageUrl(issue, pageNum) {
    const ext = issue.format || 'webp';
    return `${issue.pages_dir}/${pad2(pageNum)}.${ext}`;
  }

  function thumbUrl(issue, pageNum) {
    if (issue.thumbs_dir) {
      return `${issue.thumbs_dir}/${pad2(pageNum)}.webp`;
    }
    return pageUrl(issue, pageNum);
  }

  function coverUrl(issue) {
    const v = issue.width || 1;
    return `${issue.cover}?v=${v}`;
  }

  function issueFingerprint(issue) {
    if (!issue) return '';
    return `${issue.published_at || ''}|${issue.title || ''}|${issue.pages || ''}`;
  }

  function getIssueProgress(issueOrTag) {
    if (!issueOrTag) return null;
    const isObj = typeof issueOrTag === 'object';
    const tag = isObj ? issueOrTag.tag : issueOrTag;
    const prog = state.progress[tag] || null;
    if (!prog) return null;
    if (isObj) {
      const fp = issueFingerprint(issueOrTag);
      if (prog.fingerprint !== fp) return null;
    }
    return prog;
  }

  function flushProgress() {
    if (!state.progressDirty) return;
    state.progressDirty = false;
    saveJSON(STORAGE_PROGRESS_KEY, state.progress);
  }

  function recordProgress(issue, pageNum, flushNow = true) {
    const clamped = Math.max(1, Math.min(pageNum, issue.pages));
    const fp = issueFingerprint(issue);
    const rawPrev = state.progress[issue.tag];
    const prev = rawPrev && rawPrev.fingerprint === fp ? rawPrev : {};
    state.progress[issue.tag] = {
      fingerprint: fp,
      page: clamped,
      maxPage: Math.max(prev.maxPage || 1, clamped),
      completed: prev.completed || clamped >= issue.pages,
      updatedAt: Date.now()
    };
    state.progressDirty = true;
    if (flushNow) {
      flushProgress();
    }
  }

  function getLastReadIssue() {
    let best = null;
    let bestTs = 0;
    for (const issue of state.issues) {
      const p = getIssueProgress(issue);
      if (p && p.updatedAt && p.updatedAt > bestTs && p.page > 1 && !p.completed) {
        bestTs = p.updatedAt;
        best = { issue, page: p.page };
      }
    }
    return best;
  }

  function escapeHTML(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ------------------------------------------------------------------------
     Katalog Yükleme & Kütüphane Render
     ------------------------------------------------------------------------ */

  async function init() {
    bindEvents();

    try {
      const res = await fetch(`katalog.json?v=${Date.now()}`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      state.issues = Array.isArray(data.issues) ? data.issues : [];
    } catch (err) {
      console.error('Katalog yüklenemedi:', err);
      state.issues = [];
    }

    renderLibrary();
    syncFromHash();
  }

  function getSortedIssues() {
    const list = [...state.issues];
    if (state.sort === 'number') {
      list.sort((a, b) => a.id - b.id);
    } else {
      list.sort((a, b) => {
        const ta = a.published_at ? Date.parse(a.published_at) : 0;
        const tb = b.published_at ? Date.parse(b.published_at) : 0;
        return tb - ta || b.id - a.id;
      });
    }
    return list;
  }

  function renderLibrary() {
    const total = state.issues.length;
    dom.issueCountBadge.textContent = total === 1 ? '1 SAYI' : `${total} SAYI`;

    if (total === 0) {
      dom.featuredSection.innerHTML = '';
      dom.magazineGrid.innerHTML = '';
      dom.emptyState.classList.remove('hidden');
      return;
    }

    dom.emptyState.classList.add('hidden');

    // En son yayınlanan sayı öne çıkan olarak gösterilir
    const newest = [...state.issues].sort((a, b) => {
      const ta = a.published_at ? Date.parse(a.published_at) : 0;
      const tb = b.published_at ? Date.parse(b.published_at) : 0;
      return tb - ta || b.id - a.id;
    })[0];

    renderFeatured(newest);
    renderShelf(getSortedIssues());
  }

  function renderFeatured(issue) {
    const prog = getIssueProgress(issue);
    const hasResume = prog && prog.page > 1 && !prog.completed;
    const ctaText = hasResume
      ? `Devam Et · Sayfa ${prog.page}`
      : prog && prog.completed
        ? 'Yeniden Oku'
        : 'Dergiyi Oku';
    const startPage = hasResume ? prog.page : 1;

    dom.featuredSection.innerHTML = `
      <article class="featured-card">
        <button type="button" class="featured-cover-btn" data-open-tag="${escapeHTML(issue.tag)}" data-open-page="${startPage}" aria-label="${escapeHTML(issue.title)} sayısını oku">
          <img class="featured-cover-img" src="${escapeHTML(coverUrl(issue))}" alt="${escapeHTML(issue.title)} kapak" decoding="async" fetchpriority="high">
          ${prog && prog.page > 1 ? `
            <div class="mag-progress-bar">
              <div class="mag-progress-fill" style="width:${Math.round((prog.page / issue.pages) * 100)}%"></div>
            </div>
          ` : ''}
        </button>
        <div class="featured-info">
          <h1 class="featured-title">${escapeHTML(issue.title)}</h1>
          <div class="featured-meta">
            <span><strong>${issue.pages}</strong> sayfa</span>
            ${issue.published_at ? `<span>·</span><span>${formatDateTR(issue.published_at)}</span>` : ''}
          </div>
          <div class="featured-cta-row">
            <button type="button" class="btn-read-primary" data-open-tag="${escapeHTML(issue.tag)}" data-open-page="${startPage}">
              <span>${ctaText}</span>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M5 12h14M13 6l6 6-6 6"/>
              </svg>
            </button>
          </div>
        </div>
      </article>
    `;

    const img = dom.featuredSection.querySelector('.featured-cover-img');
    if (img) {
      if (img.complete) img.classList.add('is-loaded');
      else img.addEventListener('load', () => img.classList.add('is-loaded'), { once: true });
    }
  }

  function renderShelf(issues) {
    dom.magazineGrid.innerHTML = issues.map((issue) => {
      const prog = getIssueProgress(issue);
      const pct = prog ? Math.min(100, Math.round((prog.page / issue.pages) * 100)) : 0;
      const startPage = prog && prog.page > 1 && !prog.completed ? prog.page : 1;

      return `
        <button type="button" class="mag-card" role="listitem" data-open-tag="${escapeHTML(issue.tag)}" data-open-page="${startPage}" aria-label="${escapeHTML(issue.title)} sayısını aç">
          <div class="mag-cover-wrap">
            <img class="mag-cover-img" src="${escapeHTML(coverUrl(issue))}" alt="${escapeHTML(issue.title)} kapak" loading="lazy" decoding="async">
            ${pct > 0 ? `<div class="mag-progress-bar"><div class="mag-progress-fill" style="width:${pct}%"></div></div>` : ''}
          </div>
          <div class="mag-caption">
            <h3 class="mag-title">${escapeHTML(issue.title)}</h3>
            <span class="mag-meta-line">${issue.pages} sayfa</span>
          </div>
        </button>
      `;
    }).join('');

    dom.magazineGrid.querySelectorAll('.mag-cover-img').forEach((img) => {
      if (img.complete) img.classList.add('is-loaded');
      else img.addEventListener('load', () => img.classList.add('is-loaded'), { once: true });
    });
  }

  /* ------------------------------------------------------------------------
     Mobil Adres Çubuğu Algılama, Kaydırarak Gizleme & Otomatik Kilitleme
     ------------------------------------------------------------------------ */

  function getViewportMetrics() {
    const lvh = dom.vpLvh ? dom.vpLvh.getBoundingClientRect().height : 0;
    const svh = dom.vpSvh ? dom.vpSvh.getBoundingClientRect().height : 0;
    const dvh = dom.vpDvh ? dom.vpDvh.getBoundingClientRect().height : 0;
    const barHeight = Math.max(0, lvh - svh);
    const hasCollapsibleBar = lvh > 0 && svh > 0 && barHeight >= 24;
    const liveDvh = dvh > 0 ? dvh : window.innerHeight;
    const remainingBar = hasCollapsibleBar ? Math.max(0, lvh - liveDvh) : 0;
    const barVisible = hasCollapsibleBar && remainingBar >= Math.max(14, barHeight * 0.35);
    const barCollapsed = !hasCollapsibleBar || remainingBar <= Math.max(6, barHeight * 0.15);
    return { lvh, svh, dvh: liveDvh, barHeight, hasCollapsibleBar, remainingBar, barVisible, barCollapsed };
  }

  function hideBarHidePill() {
    clearTimeout(state.barPillDelayTimer);
    clearTimeout(state.barPillHideTimer);
    if (!dom.barHidePill) return;
    dom.barHidePill.classList.remove('is-visible');
    state.barPillHideTimer = setTimeout(() => {
      if (dom.barHidePill && !dom.barHidePill.classList.contains('is-visible')) {
        dom.barHidePill.classList.add('hidden');
      }
    }, 280);
  }

  function showBarHidePill(delayMs = 0, autoHideMs = 6000) {
    if (!dom.barHidePill || !state.activeIssue || state.barLocked || state.thumbsOpen || state.zoom.active) return;
    clearTimeout(state.barPillDelayTimer);
    clearTimeout(state.barPillHideTimer);

    const reveal = () => {
      if (!state.activeIssue || state.barLocked || state.thumbsOpen || state.zoom.active) return;
      if (!getViewportMetrics().barVisible) return;
      dom.barHidePill.classList.remove('hidden');
      requestAnimationFrame(() => {
        if (dom.barHidePill && !dom.barHidePill.classList.contains('hidden')) {
          dom.barHidePill.classList.add('is-visible');
        }
      });
      if (autoHideMs > 0) {
        state.barPillHideTimer = setTimeout(() => hideBarHidePill(), autoHideMs);
      }
    };

    if (delayMs > 0) {
      state.barPillDelayTimer = setTimeout(reveal, delayMs);
    } else {
      reveal();
    }
  }

  function setReaderBarMode(locked) {
    state.barLocked = locked;
    document.documentElement.classList.toggle('reader-bar-locked', locked);
    document.documentElement.classList.toggle('reader-bar-unlock', !locked);
    document.body.classList.toggle('reader-bar-locked', locked);
    document.body.classList.toggle('reader-bar-unlock', !locked);
  }

  function lockAddressBar() {
    clearTimeout(state.barLockTimer);
    setReaderBarMode(true);
    hideBarHidePill();
  }

  function unlockAddressBar(showCue = false, cueDelayMs = 350) {
    clearTimeout(state.barLockTimer);
    setReaderBarMode(false);
    if (showCue) {
      showBarHidePill(cueDelayMs, 6500);
    }
  }

  function scheduleBarLockCheck(delayMs = 200) {
    clearTimeout(state.barLockTimer);
    state.barLockTimer = setTimeout(() => {
      if (!state.activeIssue) return;
      if (state.touchActive) {
        scheduleBarLockCheck(150);
        return;
      }
      if (window.visualViewport && window.visualViewport.scale > 1.05) return;
      const m = getViewportMetrics();
      if (m.barCollapsed) {
        lockAddressBar();
      } else if (m.barVisible && state.barLocked) {
        unlockAddressBar(true, 250);
      }
    }, delayMs);
  }

  function syncAddressBarState(isInitialOpen = false) {
    if (!state.activeIssue) return;
    if (window.visualViewport && window.visualViewport.scale > 1.05) return;

    const m = getViewportMetrics();
    if (m.barCollapsed) {
      if (isInitialOpen) {
        lockAddressBar();
      } else {
        hideBarHidePill();
        scheduleBarLockCheck(180);
      }
    } else if (m.barVisible) {
      clearTimeout(state.barLockTimer);
      if (isInitialOpen || state.barLocked) {
        unlockAddressBar(true, 350);
      }
    }
  }

  /* ------------------------------------------------------------------------
     Okuyucu Açma / Kapatma & Android Geri Tuşu Entegrasyonu
     ------------------------------------------------------------------------ */

  function openIssue(tag, startPage = null, fromHistory = false) {
    const issue = state.issues.find((it) => it.tag === tag);
    if (!issue) return;

    const wasReaderOpen = Boolean(state.activeIssue);
    if (!wasReaderOpen) {
      state.savedLibraryScrollY = window.scrollY || document.documentElement.scrollTop || 0;
    }

    const saved = getIssueProgress(issue);
    const initialPage = startPage || (saved && saved.page > 1 && !saved.completed ? saved.page : 1);

    state.activeIssue = issue;
    state.currentPage = Math.max(1, Math.min(initialPage, issue.pages));
    state.hudVisible = true;
    state.pageTurnsWithBar = 0;
    resetZoom(false);

    dom.readerIssueNum.textContent = `No ${pad3(issue.id)}`;
    dom.readerIssueTitle.textContent = issue.title;
    dom.pageSlider.max = String(issue.pages);
    dom.pageSlider.value = String(state.currentPage);
    dom.readerView.classList.remove('hud-hidden', 'hidden');
    document.documentElement.classList.add('reader-open');
    document.body.classList.add('reader-open');
    syncAddressBarState(true);

    if (!fromHistory) {
      const targetHash = `#oku/${issue.tag}`;
      if (location.hash !== targetHash) {
        history.pushState({ reader: issue.tag }, '', targetHash);
      }
    }

    state.introPending = true;
    state.lastSlideWidth = slideWidth();
    buildReaderTrack(issue);
    goToPage(state.currentPage, false);
    updatePageIndicators(state.currentPage);
    preloadAround(state.currentPage);

    document.title = `${issue.title} · Nabe Dergisi`;
  }

  function flashEdgeZonesIntro() {
    if (!state.activeIssue) return;
    [dom.edgeZoneLeft, dom.edgeZoneRight].forEach((el) => {
      if (!el) return;
      el.classList.remove('is-intro');
      void el.offsetWidth;
      el.classList.add('is-intro');
    });
    clearTimeout(state.edgeIntroTimer);
    state.edgeIntroTimer = setTimeout(() => {
      [dom.edgeZoneLeft, dom.edgeZoneRight].forEach((el) => el && el.classList.remove('is-intro'));
    }, 1550);
  }

  function closeReader(fromHistory = false) {
    if (!state.activeIssue) return;
    if (state.thumbsOpen) closeThumbs(true);
    resetZoom(false);
    flushProgress();

    state.activeIssue = null;
    state.introPending = false;
    state.barLocked = false;
    state.touchActive = false;
    state.scrolledDuringTouch = false;
    stopTrackAnim();
    if (state.postTurnRaf !== null) {
      cancelAnimationFrame(state.postTurnRaf);
      state.postTurnRaf = null;
    }
    clearTimeout(state.preloadTimer);
    clearTimeout(state.edgeDelayTimer);
    clearTimeout(state.edgeIntroTimer);
    clearTimeout(state.barLockTimer);
    hideBarHidePill();
    [dom.edgeZoneLeft, dom.edgeZoneRight].forEach((el) => el && el.classList.remove('is-intro'));
    state.slideIndex = 0;
    state.track.x = 0;
    state.slides = [];
    state.slideImgs = [];
    state.slidePlaceholders = [];
    dom.readerTrack.style.transition = 'none';
    dom.readerTrack.style.transform = 'translate3d(0, 0, 0)';
    dom.readerView.classList.add('hidden');
    dom.readerTrack.innerHTML = '';
    document.documentElement.classList.remove('reader-open', 'reader-bar-locked', 'reader-bar-unlock');
    document.body.classList.remove('reader-open', 'reader-bar-locked', 'reader-bar-unlock');
    document.title = 'Nabe Dergisi';

    if (!fromHistory && location.hash.startsWith('#oku/')) {
      history.back();
    }

    renderLibrary();

    const targetScroll = state.savedLibraryScrollY || 0;
    if (Math.abs((window.scrollY || 0) - targetScroll) > 2) {
      window.scrollTo({ top: targetScroll, behavior: 'instant' });
    }
  }

  function syncFromHash() {
    const m = location.hash.match(/^#oku\/([a-zA-Z0-9_-]+)(?:\/(sayfalar))?$/);
    if (m) {
      const tag = m[1];
      const wantsThumbs = Boolean(m[2]);
      if (!state.activeIssue || state.activeIssue.tag !== tag) {
        openIssue(tag, null, true);
      }
      if (wantsThumbs && !state.thumbsOpen) {
        openThumbs(true);
      } else if (!wantsThumbs && state.thumbsOpen) {
        closeThumbs(true);
      }
    } else if (state.activeIssue) {
      closeReader(true);
    }
  }

  /* ------------------------------------------------------------------------
     Sayfa Şeridi İnşası & Akıllı Ön-Yükleme
     ------------------------------------------------------------------------ */

  function buildReaderTrack(issue) {
    const frag = document.createDocumentFragment();
    const initialIdx = Math.max(0, state.currentPage - 1);
    const slides = [];
    const slideImgs = [];
    const slidePlaceholders = [];

    for (let p = 1; p <= issue.pages; p++) {
      const slideIdx = p - 1;
      const slide = document.createElement('div');
      slide.className = Math.abs(slideIdx - initialIdx) > 1 ? 'page-slide is-offscreen' : 'page-slide';
      slide.dataset.page = String(p);
      slide.style.left = `${slideIdx * 100}%`;

      const frame = document.createElement('div');
      frame.className = 'page-frame';

      const placeholder = document.createElement('div');
      placeholder.className = 'page-placeholder';
      placeholder.innerHTML = `<div class="page-spinner"></div><span>${pad2(p)}</span>`;

      const img = document.createElement('img');
      img.className = 'page-img';
      img.alt = `${issue.title} — Sayfa ${p}`;
      img.decoding = 'async';
      img.draggable = false;
      const url = pageUrl(issue, p);
      img.dataset.src = url;

      const markLoaded = () => {
        img.dataset.decoded = '1';
        img.dataset.decoding = '0';
        img.classList.add('is-loaded');
        placeholder.classList.add('is-hidden');
        if (state.introPending && p === state.currentPage) {
          state.introPending = false;
          clearTimeout(state.edgeDelayTimer);
          state.edgeDelayTimer = setTimeout(() => {
            if (state.activeIssue) flashEdgeZonesIntro();
          }, 500);
        }
      };

      img.addEventListener('load', () => {
        if (img.dataset.decoded === '1') {
          markLoaded();
          return;
        }
        if (typeof img.decode === 'function') {
          img.dataset.decoding = '1';
          img.decode().catch(() => {}).finally(markLoaded);
        } else {
          markLoaded();
        }
      });
      img.addEventListener('error', () => {
        img.dataset.decoding = '0';
        const tries = Number(img.dataset.retries || '0');
        if (tries < 3) {
          img.dataset.retries = String(tries + 1);
          setTimeout(() => {
            if (!state.activeIssue) return;
            img.src = `${url}?r=${tries + 1}`;
          }, 350 * (tries + 1));
        } else {
          placeholder.innerHTML = `<span>${pad2(p)} · Tekrar dene</span>`;
        }
      });

      if (Math.abs(p - state.currentPage) <= 1) {
        img.dataset.loaded = '1';
        img.loading = 'eager';
        if (p === state.currentPage) img.fetchPriority = 'high';
        img.src = url;
        if (img.complete && img.naturalWidth > 0) {
          markLoaded();
        }
      }

      frame.appendChild(placeholder);
      frame.appendChild(img);
      slide.appendChild(frame);
      frag.appendChild(slide);

      slides.push(slide);
      slideImgs.push(img);
      slidePlaceholders.push(placeholder);
    }

    // Kapanış / Sonraki Sayı Kartı
    const ordered = [...state.issues].sort((a, b) => a.id - b.id);
    const idx = ordered.findIndex((it) => it.tag === issue.tag);
    const nextIssue = ordered.length > 1 ? ordered[(idx + 1) % ordered.length] : null;

    const epilogue = document.createElement('div');
    const epilogueIdx = issue.pages;
    epilogue.className = Math.abs(epilogueIdx - initialIdx) > 1
      ? 'page-slide epilogue-slide is-offscreen'
      : 'page-slide epilogue-slide';
    epilogue.dataset.page = String(issue.pages + 1);
    epilogue.style.left = `${epilogueIdx * 100}%`;
    epilogue.innerHTML = `
      <div class="epilogue-card">
        <span class="epilogue-kicker">SAYI SONU · No ${pad3(issue.id)}</span>
        <h3 class="epilogue-title">${escapeHTML(issue.title)}</h3>
        <p class="epilogue-verse">${escapeHTML(issue.nabe)}</p>
        <div class="epilogue-actions">
          ${nextIssue ? `
            <button type="button" class="epilogue-btn-primary" data-epilogue-next="${escapeHTML(nextIssue.tag)}">
              Sonraki Sayı: ${escapeHTML(nextIssue.title)}
            </button>
          ` : ''}
          <button type="button" class="epilogue-btn-secondary" data-epilogue-home="1">
            Kütüphaneye Dön
          </button>
        </div>
      </div>
    `;
    frag.appendChild(epilogue);
    slides.push(epilogue);

    state.slides = slides;
    state.slideImgs = slideImgs;
    state.slidePlaceholders = slidePlaceholders;

    dom.readerTrack.innerHTML = '';
    dom.readerTrack.appendChild(frag);
  }

  function loadPageImage(pageNum, highPriority = false) {
    const img = state.slideImgs[pageNum - 1];
    if (!img) return;
    if (!img.dataset.loaded) {
      img.dataset.loaded = '1';
      img.loading = 'eager';
      if (highPriority) img.fetchPriority = 'high';
      img.src = img.dataset.src;
      return;
    }
    if (img.dataset.decoded === '1') return;
    if (img.complete && img.naturalWidth > 0) {
      const placeholder = state.slidePlaceholders[pageNum - 1];
      img.classList.add('is-loaded');
      if (placeholder) placeholder.classList.add('is-hidden');
      if (img.dataset.decoding !== '1' && typeof img.decode === 'function') {
        img.dataset.decoding = '1';
        img.decode().catch(() => {}).finally(() => {
          img.dataset.decoded = '1';
          img.dataset.decoding = '0';
        });
      } else {
        img.dataset.decoded = '1';
      }
    }
  }

  function isConstrainedConnection() {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    return Boolean(conn && (conn.saveData || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g'));
  }

  function preloadAround(pageNum) {
    if (!state.activeIssue) return;
    clearTimeout(state.preloadTimer);
    const max = state.activeIssue.pages;
    loadPageImage(pageNum, true);

    // Önce hemen komşu sayfaları (+1, -1) hazır tut
    for (const d of [1, -1]) {
      const target = pageNum + d;
      if (target >= 1 && target <= max) {
        loadPageImage(target, false);
      }
    }

    // İkincil (+2, -2) AVIF decode yükünü kısa bir boşluk sonrası ve animasyon yokken başlat
    if (!isConstrainedConnection()) {
      state.preloadTimer = setTimeout(() => {
        if (!state.activeIssue || state.track.anim) return;
        for (const d of [2, -2]) {
          const target = pageNum + d;
          if (target >= 1 && target <= max) {
            loadPageImage(target, false);
          }
        }
      }, 140);
    }
  }

  /* ------------------------------------------------------------------------
     Sayfa Gezintisi — Donanım GPU Kompozitör (WAAPI) Akıcı Geçiş Motoru
     ------------------------------------------------------------------------ */

  function slideWidth() {
    return dom.readerStage.clientWidth || window.innerWidth || 1;
  }

  function maxSlideIndex() {
    return state.activeIssue ? state.activeIssue.pages : 0;
  }

  function ensureSlideRangeVisible(fromIdx, toIdx) {
    const minIdx = Math.max(0, Math.min(fromIdx, toIdx));
    const maxIdx = Math.min(state.slides.length - 1, Math.max(fromIdx, toIdx));
    for (let i = minIdx; i <= maxIdx; i++) {
      const slide = state.slides[i];
      if (slide && slide.classList.contains('is-offscreen')) {
        slide.classList.remove('is-offscreen');
      }
    }
  }

  function updateVisibleSlides(centerA, centerB = centerA) {
    const minVisible = Math.min(centerA, centerB) - 1;
    const maxVisible = Math.max(centerA, centerB) + 1;
    const slides = state.slides;
    for (let i = 0; i < slides.length; i++) {
      const offscreen = i < minVisible || i > maxVisible;
      const hasClass = slides[i].classList.contains('is-offscreen');
      if (offscreen !== hasClass) {
        slides[i].classList.toggle('is-offscreen', offscreen);
      }
    }
  }

  function getLiveTrackX() {
    try {
      const style = window.getComputedStyle(dom.readerTrack).transform;
      if (style && style !== 'none') {
        return new DOMMatrix(style).m41;
      }
    } catch {
      // fallback
    }
    return state.track.x;
  }

  function stopTrackAnim() {
    if (state.track.anim) {
      const liveX = getLiveTrackX();
      state.track.anim.onfinish = null;
      state.track.anim.cancel();
      state.track.anim = null;
      state.track.x = liveX;
      dom.readerTrack.style.transform = `translate3d(${liveX}px, 0, 0)`;
    }
  }

  function setTrackPosition(x) {
    stopTrackAnim();
    state.track.x = x;
    dom.readerTrack.style.transition = 'none';
    dom.readerTrack.style.transform = `translate3d(${x}px, 0, 0)`;
  }

  function animateTrackTo(targetX, durationMs, onDone) {
    stopTrackAnim();
    const startX = state.track.x;
    const delta = targetX - startX;
    if (durationMs <= 0 || Math.abs(delta) < 0.5 || typeof dom.readerTrack.animate !== 'function') {
      setTrackPosition(targetX);
      if (onDone) onDone();
      return;
    }

    const anim = dom.readerTrack.animate(
      [
        { transform: `translate3d(${startX}px, 0, 0)` },
        { transform: `translate3d(${targetX}px, 0, 0)` }
      ],
      {
        duration: durationMs,
        easing: 'linear',
        fill: 'forwards'
      }
    );

    state.track.anim = anim;
    anim.onfinish = () => {
      if (state.track.anim !== anim) return;
      state.track.anim = null;
      state.track.x = targetX;
      dom.readerTrack.style.transform = `translate3d(${targetX}px, 0, 0)`;
      anim.cancel();
      if (onDone) onDone();
    };
  }

  function goToSlide(index, durationMs = PAGE_TURN_MS) {
    if (!state.activeIssue) return;
    resetZoom(false);

    if (state.postTurnRaf !== null) {
      cancelAnimationFrame(state.postTurnRaf);
      state.postTurnRaf = null;
    }
    clearTimeout(state.preloadTimer);

    // Önce varsa canlı transform okumasını DOM yazımlarından önce yap (forced reflow önleme)
    if (state.track.anim) {
      stopTrackAnim();
    }

    const prevIdx = state.slideIndex;
    const clampedIdx = Math.max(0, Math.min(index, maxSlideIndex()));
    state.slideIndex = clampedIdx;
    const width = state.lastSlideWidth || slideWidth();
    state.lastSlideWidth = width;
    const targetX = -clampedIdx * width;
    const pageNum = Math.min(clampedIdx + 1, state.activeIssue.pages);

    if (!state.barLocked && prevIdx !== clampedIdx) {
      state.pageTurnsWithBar += 1;
      if (state.pageTurnsWithBar >= 2) {
        hideBarHidePill();
      }
    }

    if (durationMs > 0) {
      // Kalan mesafeye göre süreyi oranla: yarıda dokunulsa bile piksel hızı sabit kalır
      const distPages = Math.abs(targetX - state.track.x) / width;
      const effectiveDuration = Math.round(durationMs * distPages);
      // Geçiş sırasında yalnızca [prevIdx..clampedIdx] görünür olsun; normal +1/-1 geçişte 0 DOM değişimi
      ensureSlideRangeVisible(prevIdx, clampedIdx);
      loadPageImage(pageNum, true);
      state.currentPage = pageNum;
      recordProgress(state.activeIssue, pageNum, false);
      animateTrackTo(targetX, effectiveDuration, () => {
        if (!state.activeIssue) return;
        state.postTurnRaf = requestAnimationFrame(() => {
          state.postTurnRaf = null;
          if (!state.activeIssue || state.track.anim) return;
          updateVisibleSlides(clampedIdx, clampedIdx);
          flushProgress();
          preloadAround(pageNum);
        });
      });
      updatePageIndicators(pageNum);
    } else {
      setTrackPosition(targetX);
      updateVisibleSlides(clampedIdx, clampedIdx);
      setCurrentPage(pageNum);
    }
  }

  function goToPage(pageNum, smooth = true) {
    if (!state.activeIssue) return;
    const clamped = Math.max(1, Math.min(pageNum, state.activeIssue.pages));
    goToSlide(clamped - 1, smooth ? PAGE_TURN_MS : 0);
  }

  function setCurrentPage(pageNum) {
    if (!state.activeIssue) return;
    const clamped = Math.max(1, Math.min(pageNum, state.activeIssue.pages));
    const changed = state.currentPage !== clamped;
    state.currentPage = clamped;
    updatePageIndicators(clamped);
    if (changed) {
      recordProgress(state.activeIssue, clamped, true);
      preloadAround(clamped);
    } else {
      recordProgress(state.activeIssue, clamped, true);
    }
  }

  function updatePageIndicators(pageNum) {
    if (!state.activeIssue) return;
    const total = state.activeIssue.pages;
    dom.pageCounter.textContent = `${pad2(pageNum)} / ${pad2(total)}`;
    dom.pageSlider.value = String(pageNum);
    const ratio = total > 1 ? (pageNum - 1) / (total - 1) : 1;
    dom.edgeProgressFill.style.transform = `scaleX(${Math.max(0.03, ratio).toFixed(4)})`;
  }

  function toggleHUD(force = null) {
    state.hudVisible = force === null ? !state.hudVisible : force;
    dom.readerView.classList.toggle('hud-hidden', !state.hudVisible);
    if (state.hudVisible && !state.barLocked && getViewportMetrics().barVisible) {
      showBarHidePill(0, 5000);
    }
  }

  /* ------------------------------------------------------------------------
     Çift Dokunma Yakınlaştırma (Zoom + Pan)
     ------------------------------------------------------------------------ */

  function getActiveFrame() {
    const slide = dom.readerTrack.querySelector(`.page-slide[data-page="${state.currentPage}"]`);
    return slide ? slide.querySelector('.page-frame') : null;
  }

  function applyZoomTransform(animate = true) {
    const z = state.zoom;
    if (!z.frame) return;
    z.frame.style.transition = animate ? 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
    z.frame.style.transform = z.active
      ? `translate3d(${z.tx}px, ${z.ty}px, 0) scale(${z.scale})`
      : '';
  }

  function clampZoomOffsets() {
    const z = state.zoom;
    if (!z.frame) return;
    const rect = z.frame.getBoundingClientRect();
    const baseW = rect.width / z.scale;
    const baseH = rect.height / z.scale;
    const maxX = Math.max(0, (baseW * (z.scale - 1)) / 2);
    const maxY = Math.max(0, (baseH * (z.scale - 1)) / 2);
    z.tx = Math.max(-maxX, Math.min(maxX, z.tx));
    z.ty = Math.max(-maxY, Math.min(maxY, z.ty));
  }

  function toggleDoubleTapZoom(clientX, clientY) {
    if (state.zoom.active) {
      resetZoom(true);
      return;
    }

    const frame = getActiveFrame();
    if (!frame) return;

    const rect = frame.getBoundingClientRect();
    const scale = 2.2;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    state.zoom.active = true;
    state.zoom.frame = frame;
    state.zoom.scale = scale;
    state.zoom.tx = (cx - clientX) * (scale - 1);
    state.zoom.ty = (cy - clientY) * (scale - 1);
    clampZoomOffsets();

    dom.readerStage.classList.add('is-zoomed');
    dom.zoomResetPill.classList.remove('hidden');
    hideBarHidePill();
    toggleHUD(false);
    applyZoomTransform(true);
  }

  function resetZoom(animate = true) {
    const z = state.zoom;
    if (!z.active && !z.frame) return;
    z.active = false;
    z.scale = 1;
    z.tx = 0;
    z.ty = 0;
    z.dragging = false;
    if (z.frame) {
      applyZoomTransform(animate);
      const oldFrame = z.frame;
      setTimeout(() => {
        if (!state.zoom.active) {
          oldFrame.style.transition = '';
          oldFrame.style.transform = '';
        }
      }, 250);
    }
    z.frame = null;
    dom.readerStage.classList.remove('is-zoomed');
    dom.zoomResetPill.classList.add('hidden');
  }

  /* ------------------------------------------------------------------------
     Sayfa Önizleme Çekmecesi (Bottom Sheet)
     ------------------------------------------------------------------------ */

  function openThumbs(fromHistory = false) {
    if (!state.activeIssue) return;
    resetZoom(false);
    hideBarHidePill();
    state.thumbsOpen = true;

    const issue = state.activeIssue;
    dom.thumbsGrid.innerHTML = Array.from({ length: issue.pages }, (_, i) => {
      const p = i + 1;
      const loadAttr = p <= 16 ? 'eager' : 'lazy';
      return `
        <button type="button" class="thumb-item ${p === state.currentPage ? 'is-current' : ''}" data-thumb-page="${p}" aria-label="Sayfa ${p}">
          <img class="thumb-img" src="${thumbUrl(issue, p)}" width="220" height="391" alt="Sayfa ${p}" loading="${loadAttr}" decoding="async">
          <span class="thumb-num">${pad2(p)}</span>
        </button>
      `;
    }).join('');

    dom.thumbsGrid.querySelectorAll('.thumb-img').forEach((img, idx) => {
      const baseSrc = img.getAttribute('src');
      const onLoad = () => img.classList.add('is-loaded');
      if (img.complete && img.naturalWidth > 0) {
        onLoad();
      } else {
        img.addEventListener('load', onLoad, { once: true });
        img.addEventListener('error', () => {
          const tries = Number(img.dataset.retries || '0');
          if (tries < 3) {
            img.dataset.retries = String(tries + 1);
            setTimeout(() => {
              if (!state.thumbsOpen) return;
              img.src = `${baseSrc}?r=${tries + 1}`;
            }, 250 * (tries + 1) + (idx % 6) * 80);
          }
        });
      }
    });

    dom.thumbsOverlay.classList.remove('hidden');

    if (!fromHistory) {
      history.pushState({ reader: issue.tag, thumbs: true }, '', `#oku/${issue.tag}/sayfalar`);
    }

    const currentEl = dom.thumbsGrid.querySelector('.thumb-item.is-current');
    if (currentEl) {
      requestAnimationFrame(() => currentEl.scrollIntoView({ block: 'center', behavior: 'instant' }));
    }
  }

  function closeThumbs(fromHistory = false) {
    if (!state.thumbsOpen) return;
    state.thumbsOpen = false;
    dom.thumbsOverlay.classList.add('hidden');
    if (!fromHistory && location.hash.endsWith('/sayfalar')) {
      history.back();
    }
  }

  /* ------------------------------------------------------------------------
     Olay Bağlantıları (Dokunma, Kaydırma, Klavye, Geçmiş)
     ------------------------------------------------------------------------ */

  function bindEvents() {
    // Kütüphane kart ve öne çıkan tıklamaları
    dom.libraryView.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-open-tag]');
      if (!btn) return;
      const tag = btn.dataset.openTag;
      const page = Number(btn.dataset.openPage) || 1;
      openIssue(tag, page);
    });

    dom.brandLink.addEventListener('click', (e) => {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // Okuyucu kontrolleri
    dom.btnCloseReader.addEventListener('click', () => closeReader(false));
    dom.btnThumbs.addEventListener('click', () => openThumbs(false));
    dom.btnCloseThumbs.addEventListener('click', () => closeThumbs(false));
    dom.thumbsBackdrop.addEventListener('click', () => closeThumbs(false));
    dom.zoomResetPill.addEventListener('click', () => resetZoom(true));

    dom.thumbsGrid.addEventListener('click', (e) => {
      const item = e.target.closest('[data-thumb-page]');
      if (!item) return;
      const p = Number(item.dataset.thumbPage);
      closeThumbs(false);
      goToPage(p, false);
    });

    dom.pageSlider.addEventListener('input', () => {
      const p = Number(dom.pageSlider.value);
      goToPage(p, false);
    });

    dom.btnPrevPage.addEventListener('click', () => {
      if (state.currentPage > 1) goToPage(state.currentPage - 1, true);
    });

    dom.btnNextPage.addEventListener('click', () => {
      if (state.activeIssue && state.currentPage < state.activeIssue.pages) {
        goToPage(state.currentPage + 1, true);
      }
    });

    // Kapanış kartı butonları
    dom.readerTrack.addEventListener('click', (e) => {
      const nextBtn = e.target.closest('[data-epilogue-next]');
      if (nextBtn) {
        openIssue(nextBtn.dataset.epilogueNext, 1, false);
        return;
      }
      if (e.target.closest('[data-epilogue-home]')) {
        closeReader(false);
      }
    });

    // Akıllı dokunma: yalnızca kenarlara dokunarak sayfa geçişi, orta HUD/çift dokunma zoom (sürükleyerek sayfa geçişi kapalı)
    const activePointers = new Set();
    let pointerDownX = 0;
    let pointerDownY = 0;
    let pointerDownTime = 0;
    let moved = false;
    let multiTouch = false;
    let lastTapTime = 0;
    let singleTapTimer = null;

    dom.readerStage.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.epilogue-card')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      activePointers.add(e.pointerId);
      if (activePointers.size > 1) {
        multiTouch = true;
        moved = true;
        state.zoom.dragging = false;
        clearTimeout(singleTapTimer);
        return;
      }

      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
      pointerDownTime = Date.now();
      moved = false;
      multiTouch = false;

      if (state.zoom.active) {
        state.zoom.dragging = true;
        state.zoom.startX = e.clientX;
        state.zoom.startY = e.clientY;
        state.zoom.originTx = state.zoom.tx;
        state.zoom.originTy = state.zoom.ty;
      }
    });

    dom.readerStage.addEventListener('pointermove', (e) => {
      if (multiTouch) return;
      const dx = e.clientX - pointerDownX;
      const dy = e.clientY - pointerDownY;
      if (Math.hypot(dx, dy) > 10) moved = true;

      if (state.zoom.active && state.zoom.dragging) {
        state.zoom.tx = state.zoom.originTx + (e.clientX - state.zoom.startX);
        state.zoom.ty = state.zoom.originTy + (e.clientY - state.zoom.startY);
        clampZoomOffsets();
        applyZoomTransform(false);
      }
    });

    dom.readerStage.addEventListener('pointercancel', (e) => {
      activePointers.delete(e.pointerId);
      state.zoom.dragging = false;
      moved = true;
      clearTimeout(singleTapTimer);
    });

    dom.readerStage.addEventListener('pointerup', (e) => {
      activePointers.delete(e.pointerId);
      if (state.zoom.dragging) {
        state.zoom.dragging = false;
      }
      if (e.target.closest('.epilogue-card')) return;

      const dt = Date.now() - pointerDownTime;
      if (moved || multiTouch || dt > 320) {
        if (activePointers.size === 0) multiTouch = false;
        return;
      }

      const vw = window.innerWidth;
      const ratio = e.clientX / vw;

      // Kenarlara tek dokunuş: sıfır gecikmeyle sabit yavaş sayfa geçişi
      if (!state.zoom.active && ratio > 0.74) {
        clearTimeout(singleTapTimer);
        lastTapTime = 0;
        if (state.activeIssue && state.slideIndex < maxSlideIndex()) {
          goToSlide(state.slideIndex + 1, PAGE_TURN_MS);
        }
        return;
      }
      if (!state.zoom.active && ratio < 0.26) {
        clearTimeout(singleTapTimer);
        lastTapTime = 0;
        if (state.slideIndex > 0) {
          goToSlide(state.slideIndex - 1, PAGE_TURN_MS);
        }
        return;
      }

      // Orta bölge: çift dokunma yakınlaştırma, tek dokunma HUD aç/kapat
      const now = Date.now();
      if (now - lastTapTime < 260) {
        clearTimeout(singleTapTimer);
        lastTapTime = 0;
        toggleDoubleTapZoom(e.clientX, e.clientY);
        return;
      }

      lastTapTime = now;
      singleTapTimer = setTimeout(() => {
        toggleHUD();
      }, 240);
    });

    // Masaüstü klavye kısayolları
    window.addEventListener('keydown', (e) => {
      if (!state.activeIssue) return;
      if (e.key === 'Escape') {
        if (state.thumbsOpen) closeThumbs(false);
        else if (state.zoom.active) resetZoom(true);
        else closeReader(false);
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        if (state.slideIndex < maxSlideIndex()) goToSlide(state.slideIndex + 1, PAGE_TURN_MS);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (state.slideIndex > 0) goToSlide(state.slideIndex - 1, PAGE_TURN_MS);
      } else if (e.key.toLowerCase() === 'g') {
        if (state.thumbsOpen) closeThumbs(false);
        else openThumbs(false);
      }
    });

    // Android sistem geri tuşu / hash değişimi
    window.addEventListener('popstate', () => {
      if (state.thumbsOpen && !location.hash.endsWith('/sayfalar')) {
        closeThumbs(true);
        return;
      }
      syncFromHash();
    });

    window.addEventListener('hashchange', () => {
      if (state.thumbsOpen && !location.hash.endsWith('/sayfalar')) {
        closeThumbs(true);
        return;
      }
      syncFromHash();
    });

    // Mobil adres çubuğu değişim gözlemcileri (kapanır kapanmaz kilitle, açılırsa tekrar izin ver)
    if (typeof ResizeObserver === 'function') {
      const vpObserver = new ResizeObserver(() => {
        if (state.activeIssue) syncAddressBarState(false);
      });
      if (dom.vpDvh) vpObserver.observe(dom.vpDvh);
      if (dom.vpLvh) vpObserver.observe(dom.vpLvh);
    }

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => {
        if (state.activeIssue) syncAddressBarState(false);
      });
    }

    window.addEventListener('touchstart', () => {
      if (state.activeIssue) {
        state.touchActive = true;
        state.scrolledDuringTouch = false;
      }
    }, { passive: true });

    const onTouchFinish = (e) => {
      if (!e.touches || e.touches.length === 0) {
        state.touchActive = false;
        const didScroll = state.scrolledDuringTouch;
        state.scrolledDuringTouch = false;
        if (didScroll && state.activeIssue && !state.barLocked) {
          syncAddressBarState(false);
        }
      }
    };
    window.addEventListener('touchend', onTouchFinish, { passive: true });
    window.addEventListener('touchcancel', onTouchFinish, { passive: true });

    window.addEventListener('scroll', () => {
      if (state.activeIssue && !state.barLocked) {
        state.scrolledDuringTouch = true;
        syncAddressBarState(false);
      }
    }, { passive: true });

    if ('onscrollend' in window) {
      window.addEventListener('scrollend', () => {
        if (state.activeIssue && !state.barLocked) {
          scheduleBarLockCheck(80);
        }
      }, { passive: true });
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        flushProgress();
      } else if (state.activeIssue) {
        setTimeout(() => syncAddressBarState(false), 180);
      }
    });

    window.addEventListener('pagehide', () => {
      flushProgress();
    });

    // Ekran döndürme / genişlik değişimi hizalaması
    window.addEventListener('resize', () => {
      if (!state.activeIssue) return;
      syncAddressBarState(false);
      const w = slideWidth();
      if (!state.zoom.active && w !== state.lastSlideWidth) {
        state.lastSlideWidth = w;
        goToSlide(state.slideIndex, 0);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
