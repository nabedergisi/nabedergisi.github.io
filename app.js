/* ==========================================================================
   Nabe Dergisi — Direct Streaming Magazine Reader & Library
   Android-First · History-Integrated Back Gesture · Zero Download
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_PROGRESS_KEY = 'nabe_dergisi_progress_v1';
  const STORAGE_PREFS_KEY = 'nabe_dergisi_prefs_v1';
  const MONTHS_TR = [
    'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
    'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'
  ];

  const state = {
    issues: [],
    sort: 'newest',
    progress: loadJSON(STORAGE_PROGRESS_KEY, {}),
    prefs: loadJSON(STORAGE_PREFS_KEY, { mode: 'horizontal', hintSeen: false }),
    activeIssue: null,
    currentPage: 1,
    hudVisible: true,
    thumbsOpen: false,
    observer: null,
    scrollRaf: null,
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
    resumePill: document.getElementById('resume-pill'),
    resumePillLabel: document.getElementById('resume-pill-label'),
    issueCountBadge: document.getElementById('issue-count-badge'),
    featuredSection: document.getElementById('featured-section'),
    magazineGrid: document.getElementById('magazine-grid'),
    emptyState: document.getElementById('empty-state'),
    sortButtons: document.querySelectorAll('.sort-btn'),

    readerView: document.getElementById('reader-view'),
    readerStage: document.getElementById('reader-stage'),
    readerTrack: document.getElementById('reader-track'),
    readerIssueNum: document.getElementById('reader-issue-num'),
    readerIssueTitle: document.getElementById('reader-issue-title'),
    btnCloseReader: document.getElementById('btn-close-reader'),
    btnModeToggle: document.getElementById('btn-mode-toggle'),
    iconModeH: document.getElementById('icon-mode-h'),
    iconModeV: document.getElementById('icon-mode-v'),
    modeLabel: document.getElementById('mode-label'),
    btnThumbs: document.getElementById('btn-thumbs'),
    pageCounter: document.getElementById('page-counter'),
    pageSlider: document.getElementById('page-slider'),
    btnPrevPage: document.getElementById('btn-prev-page'),
    btnNextPage: document.getElementById('btn-next-page'),
    edgeProgressFill: document.getElementById('edge-progress-fill'),
    zoomResetPill: document.getElementById('zoom-reset-pill'),
    swipeHint: document.getElementById('swipe-hint'),

    thumbsOverlay: document.getElementById('thumbs-overlay'),
    thumbsBackdrop: document.getElementById('thumbs-backdrop'),
    btnCloseThumbs: document.getElementById('btn-close-thumbs'),
    thumbsGrid: document.getElementById('thumbs-grid')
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
    return `${issue.pages_dir}/${pad2(pageNum)}.webp`;
  }

  function getIssueProgress(tag) {
    return state.progress[tag] || null;
  }

  function recordProgress(issue, pageNum) {
    const clamped = Math.max(1, Math.min(pageNum, issue.pages));
    const prev = state.progress[issue.tag] || {};
    state.progress[issue.tag] = {
      page: clamped,
      maxPage: Math.max(prev.maxPage || 1, clamped),
      completed: prev.completed || clamped >= issue.pages,
      updatedAt: Date.now()
    };
    saveJSON(STORAGE_PROGRESS_KEY, state.progress);
  }

  function getLastReadIssue() {
    let best = null;
    let bestTs = 0;
    for (const issue of state.issues) {
      const p = state.progress[issue.tag];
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
    applyModeUI();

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

    const lastRead = getLastReadIssue();
    if (lastRead) {
      dom.resumePillLabel.textContent = `№ ${pad3(lastRead.issue.id)} · s. ${lastRead.page}`;
      dom.resumePill.classList.remove('hidden');
      dom.resumePill.onclick = () => openIssue(lastRead.issue.tag, lastRead.page);
    } else {
      dom.resumePill.classList.add('hidden');
    }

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
    const prog = getIssueProgress(issue.tag);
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
          <img class="featured-cover-img" src="${escapeHTML(issue.cover)}" alt="${escapeHTML(issue.title)} kapak" decoding="async" fetchpriority="high">
          ${prog && prog.page > 1 ? `
            <div class="mag-progress-bar">
              <div class="mag-progress-fill" style="width:${Math.round((prog.page / issue.pages) * 100)}%"></div>
            </div>
          ` : ''}
        </button>
        <div class="featured-info">
          <div class="featured-kicker">
            <span>SON SAYI</span>
            <span class="featured-kicker-line" aria-hidden="true"></span>
            <span>№ ${pad3(issue.id)}</span>
          </div>
          <h1 class="featured-title">${escapeHTML(issue.title)}</h1>
          <blockquote class="featured-verse">${escapeHTML(issue.nabe)}</blockquote>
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
      const prog = getIssueProgress(issue.tag);
      const pct = prog ? Math.min(100, Math.round((prog.page / issue.pages) * 100)) : 0;
      const startPage = prog && prog.page > 1 && !prog.completed ? prog.page : 1;
      const statusBadge = prog && prog.completed
        ? '<span class="mag-read-tag">OKUNDU</span>'
        : prog && prog.page > 1
          ? `<span class="mag-read-tag">s.${prog.page}</span>`
          : '';
      const firstLine = (issue.nabe || '').split('\n')[0];

      return `
        <button type="button" class="mag-card" role="listitem" data-open-tag="${escapeHTML(issue.tag)}" data-open-page="${startPage}" aria-label="${escapeHTML(issue.title)} sayısını aç">
          <div class="mag-cover-wrap">
            <img class="mag-cover-img" src="${escapeHTML(issue.cover)}" alt="${escapeHTML(issue.title)} kapak" loading="lazy" decoding="async">
            <span class="mag-badge-num">№ ${pad3(issue.id)}</span>
            ${statusBadge}
            ${pct > 0 ? `<div class="mag-progress-bar"><div class="mag-progress-fill" style="width:${pct}%"></div></div>` : ''}
          </div>
          <div class="mag-caption">
            <h3 class="mag-title">${escapeHTML(issue.title)}</h3>
            <p class="mag-excerpt">${escapeHTML(firstLine)}</p>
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
     Okuyucu Açma / Kapatma & Android Geri Tuşu Entegrasyonu
     ------------------------------------------------------------------------ */

  function openIssue(tag, startPage = null, fromHistory = false) {
    const issue = state.issues.find((it) => it.tag === tag);
    if (!issue) return;

    const saved = getIssueProgress(tag);
    const initialPage = startPage || (saved && saved.page > 1 && !saved.completed ? saved.page : 1);

    state.activeIssue = issue;
    state.currentPage = Math.max(1, Math.min(initialPage, issue.pages));
    state.hudVisible = true;
    resetZoom(false);

    dom.readerIssueNum.textContent = `№ ${pad3(issue.id)}`;
    dom.readerIssueTitle.textContent = issue.title;
    dom.pageSlider.max = String(issue.pages);
    dom.pageSlider.value = String(state.currentPage);
    dom.readerView.classList.remove('hud-hidden', 'hidden');
    document.body.classList.add('reader-open');

    if (!fromHistory) {
      const targetHash = `#oku/${issue.tag}`;
      if (location.hash !== targetHash) {
        history.pushState({ reader: issue.tag }, '', targetHash);
      }
    }

    buildReaderTrack(issue);
    goToPage(state.currentPage, false);
    updatePageIndicators(state.currentPage);
    preloadAround(state.currentPage);

    if (!state.prefs.hintSeen) {
      dom.swipeHint.classList.remove('hidden');
      state.prefs.hintSeen = true;
      saveJSON(STORAGE_PREFS_KEY, state.prefs);
      setTimeout(() => dom.swipeHint.classList.add('hidden'), 3700);
    }

    document.title = `${issue.title} · Nabe Dergisi`;
  }

  function closeReader(fromHistory = false) {
    if (!state.activeIssue) return;
    if (state.thumbsOpen) closeThumbs(true);
    resetZoom(false);

    if (state.observer) {
      state.observer.disconnect();
      state.observer = null;
    }

    state.activeIssue = null;
    dom.readerView.classList.add('hidden');
    dom.readerTrack.innerHTML = '';
    document.body.classList.remove('reader-open');
    document.title = 'Nabe Dergisi';

    if (!fromHistory && location.hash.startsWith('#oku/')) {
      history.back();
    }

    renderLibrary();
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
    if (state.observer) {
      state.observer.disconnect();
      state.observer = null;
    }

    const frag = document.createDocumentFragment();

    for (let p = 1; p <= issue.pages; p++) {
      const slide = document.createElement('div');
      slide.className = 'page-slide';
      slide.dataset.page = String(p);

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
        img.classList.add('is-loaded');
        placeholder.classList.add('is-hidden');
      };

      img.addEventListener('load', markLoaded);
      img.addEventListener('error', () => {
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

      if (Math.abs(p - state.currentPage) <= 2) {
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
    }

    // Kapanış / Sonraki Sayı Kartı
    const ordered = [...state.issues].sort((a, b) => a.id - b.id);
    const idx = ordered.findIndex((it) => it.tag === issue.tag);
    const nextIssue = ordered.length > 1 ? ordered[(idx + 1) % ordered.length] : null;

    const epilogue = document.createElement('div');
    epilogue.className = 'page-slide epilogue-slide';
    epilogue.dataset.page = String(issue.pages + 1);
    epilogue.innerHTML = `
      <div class="epilogue-card">
        <span class="epilogue-kicker">SAYI SONU · № ${pad3(issue.id)}</span>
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

    dom.readerTrack.innerHTML = '';
    dom.readerTrack.appendChild(frag);

    setupIntersectionObserver();
  }

  function loadPageImage(pageNum, highPriority = false) {
    const slide = dom.readerTrack.querySelector(`.page-slide[data-page="${pageNum}"]`);
    if (!slide) return;
    const img = slide.querySelector('.page-img');
    const placeholder = slide.querySelector('.page-placeholder');
    if (!img) return;
    if (!img.dataset.loaded) {
      img.dataset.loaded = '1';
      if (highPriority) img.fetchPriority = 'high';
      img.src = img.dataset.src;
    }
    if (img.complete && img.naturalWidth > 0) {
      img.classList.add('is-loaded');
      if (placeholder) placeholder.classList.add('is-hidden');
    }
  }

  function preloadAround(pageNum) {
    if (!state.activeIssue) return;
    const max = state.activeIssue.pages;
    loadPageImage(pageNum, true);
    const offsets = [1, 2, -1, 3, -2];
    for (const d of offsets) {
      const target = pageNum + d;
      if (target >= 1 && target <= max) {
        loadPageImage(target, false);
      }
    }
  }

  function setupIntersectionObserver() {
    state.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const p = Number(entry.target.dataset.page);
            if (p && state.activeIssue && p <= state.activeIssue.pages) {
              loadPageImage(p, false);
            }
          }
        }
      },
      {
        root: dom.readerStage,
        rootMargin: '120%'
      }
    );

    dom.readerTrack.querySelectorAll('.page-slide').forEach((el) => state.observer.observe(el));
  }

  /* ------------------------------------------------------------------------
     Sayfa Gezintisi & Mod Değiştirme
     ------------------------------------------------------------------------ */

  function goToPage(pageNum, smooth = true) {
    if (!state.activeIssue) return;
    resetZoom(false);
    const clamped = Math.max(1, Math.min(pageNum, state.activeIssue.pages));
    const slide = dom.readerTrack.querySelector(`.page-slide[data-page="${clamped}"]`);
    if (!slide) return;

    if (state.prefs.mode === 'horizontal') {
      dom.readerStage.scrollTo({
        left: slide.offsetLeft,
        behavior: smooth ? 'smooth' : 'auto'
      });
    } else {
      dom.readerStage.scrollTo({
        top: slide.offsetTop,
        behavior: smooth ? 'smooth' : 'auto'
      });
    }

    setCurrentPage(clamped);
  }

  function setCurrentPage(pageNum) {
    if (!state.activeIssue) return;
    const clamped = Math.max(1, Math.min(pageNum, state.activeIssue.pages));
    const changed = state.currentPage !== clamped;
    state.currentPage = clamped;
    updatePageIndicators(clamped);
    if (changed) {
      recordProgress(state.activeIssue, clamped);
      preloadAround(clamped);
    } else {
      recordProgress(state.activeIssue, clamped);
    }
  }

  function updatePageIndicators(pageNum) {
    if (!state.activeIssue) return;
    const total = state.activeIssue.pages;
    dom.pageCounter.textContent = `${pad2(pageNum)} / ${pad2(total)}`;
    dom.pageSlider.value = String(pageNum);
    const pct = total > 1 ? ((pageNum - 1) / (total - 1)) * 100 : 100;
    dom.edgeProgressFill.style.width = `${Math.max(3, pct)}%`;
  }

  function handleStageScroll() {
    if (!state.activeIssue || state.zoom.active) return;
    if (state.scrollRaf) return;

    state.scrollRaf = requestAnimationFrame(() => {
      state.scrollRaf = null;
      if (!state.activeIssue) return;

      let detected = state.currentPage;
      if (state.prefs.mode === 'horizontal') {
        const vw = dom.readerStage.clientWidth || window.innerWidth;
        if (vw > 0) {
          detected = Math.round(dom.readerStage.scrollLeft / vw) + 1;
        }
      } else {
        const mid = dom.readerStage.scrollTop + dom.readerStage.clientHeight * 0.45;
        const slides = dom.readerTrack.querySelectorAll('.page-slide');
        for (const sl of slides) {
          const top = sl.offsetTop;
          const bottom = top + sl.offsetHeight;
          if (mid >= top && mid < bottom) {
            detected = Number(sl.dataset.page);
            break;
          }
        }
      }

      if (detected > state.activeIssue.pages) {
        detected = state.activeIssue.pages;
      }
      if (detected >= 1 && detected <= state.activeIssue.pages && detected !== state.currentPage) {
        setCurrentPage(detected);
      }
    });
  }

  function toggleReadingMode() {
    state.prefs.mode = state.prefs.mode === 'horizontal' ? 'vertical' : 'horizontal';
    saveJSON(STORAGE_PREFS_KEY, state.prefs);
    applyModeUI();
    if (state.activeIssue) {
      requestAnimationFrame(() => goToPage(state.currentPage, false));
    }
  }

  function applyModeUI() {
    const isH = state.prefs.mode === 'horizontal';
    dom.readerStage.classList.toggle('mode-horizontal', isH);
    dom.readerStage.classList.toggle('mode-vertical', !isH);
    dom.iconModeH.classList.toggle('hidden', !isH);
    dom.iconModeV.classList.toggle('hidden', isH);
    dom.modeLabel.textContent = isH ? 'Yatay' : 'Dikey';
  }

  function toggleHUD(force = null) {
    state.hudVisible = force === null ? !state.hudVisible : force;
    dom.readerView.classList.toggle('hud-hidden', !state.hudVisible);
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
    state.thumbsOpen = true;

    const issue = state.activeIssue;
    dom.thumbsGrid.innerHTML = Array.from({ length: issue.pages }, (_, i) => {
      const p = i + 1;
      const loadAttr = p <= 16 ? 'eager' : 'lazy';
      return `
        <button type="button" class="thumb-item ${p === state.currentPage ? 'is-current' : ''}" data-thumb-page="${p}" aria-label="Sayfa ${p}">
          <span class="thumb-ratio">
            <img class="thumb-img" src="${pageUrl(issue, p)}" alt="Sayfa ${p}" loading="${loadAttr}" decoding="async">
          </span>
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

    // Sıralama anahtarı
    dom.sortButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextSort = btn.dataset.sort;
        if (state.sort === nextSort) return;
        state.sort = nextSort;
        dom.sortButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
        renderShelf(getSortedIssues());
      });
    });

    // Okuyucu kontrolleri
    dom.btnCloseReader.addEventListener('click', () => closeReader(false));
    dom.btnModeToggle.addEventListener('click', toggleReadingMode);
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

    // Okuyucu scroll dinleyici
    dom.readerStage.addEventListener('scroll', handleStageScroll, { passive: true });

    // Akıllı dokunma: tek dokunma (kenar çevir / orta HUD), çift dokunma (zoom), zoom pan, çoklu parmak koruması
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
      if (moved || multiTouch || dt > 300) {
        if (activePointers.size === 0) multiTouch = false;
        return;
      }

      const now = Date.now();
      if (now - lastTapTime < 280) {
        clearTimeout(singleTapTimer);
        lastTapTime = 0;
        toggleDoubleTapZoom(e.clientX, e.clientY);
        return;
      }

      lastTapTime = now;
      const tapX = e.clientX;
      singleTapTimer = setTimeout(() => {
        if (state.zoom.active) {
          toggleHUD();
          return;
        }
        const vw = window.innerWidth;
        const ratio = tapX / vw;
        if (state.prefs.mode === 'horizontal' && ratio > 0.74) {
          if (state.activeIssue && state.currentPage < state.activeIssue.pages) {
            goToPage(state.currentPage + 1, true);
          }
        } else if (state.prefs.mode === 'horizontal' && ratio < 0.26) {
          if (state.currentPage > 1) {
            goToPage(state.currentPage - 1, true);
          }
        } else {
          toggleHUD();
        }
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
        if (state.currentPage < state.activeIssue.pages) goToPage(state.currentPage + 1, true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (state.currentPage > 1) goToPage(state.currentPage - 1, true);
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

    // Ekran döndürme hizalaması
    window.addEventListener('resize', () => {
      if (state.activeIssue && !state.zoom.active) {
        goToPage(state.currentPage, false);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
