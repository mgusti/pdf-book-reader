import * as pdfjsLib from '/pdfjs/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';

// ================= STATE =================
const VALID_SORT_OPTIONS = [
  'recent', 'title-asc', 'title-desc', 'created-desc', 'created-asc',
  'progress-desc', 'progress-asc', 'pages-desc', 'size-desc', 'bookmarks-desc'
];
const VALID_STATUS_FILTERS = ['all', 'unread', 'reading', 'finished', 'bookmarked', 'video-pending'];

const state = {
  books: [],
  searchQuery: '',
  sortBy: localStorage.getItem('pdf_reader_sort') || 'recent',
  statusFilter: localStorage.getItem('pdf_reader_status_filter') || 'all',
  letterFilter: 'all',
  pendingDeleteId: null,
  renamingBook: null,
  videoBook: null,

  // Active reader state
  currentBook: null,
  pdfDoc: null,
  currentPage: 1,
  totalPages: 1,
  viewMode: 'landscape', // 'portrait' | 'landscape'
  zoomMode: 'fit-screen', // 'fit-screen' | 'fit-width' | 'custom'
  zoomLevel: 1.0,
  bookmarks: [],
  theme: localStorage.getItem('pdf_reader_theme') || 'paper',

  isRendering: false,
  isFlipping: false,
  isFocusMode: false,
  saveTimer: null,
  coverCache: new Map(), // bookId -> dataURL
  renderTaskLeft: null,
  renderTaskRight: null
};

// ================= DOM ELEMENTS =================
const el = {
  libraryView: document.getElementById('libraryView'),
  readerView: document.getElementById('readerView'),
  searchInput: document.getElementById('searchInput'),
  openUploadBtn: document.getElementById('openUploadBtn'),
  emptyUploadBtn: document.getElementById('emptyUploadBtn'),
  dropZone: document.getElementById('dropZone'),
  fileInput: document.getElementById('fileInput'),
  uploadProgressWrap: document.getElementById('uploadProgressWrap'),
  uploadProgressBar: document.getElementById('uploadProgressBar'),
  uploadProgressText: document.getElementById('uploadProgressText'),
  bookCountLabel: document.getElementById('bookCountLabel'),
  sortSelect: document.getElementById('sortSelect'),
  statusFilters: document.getElementById('statusFilters'),
  letterFilter: document.getElementById('letterFilter'),
  booksGrid: document.getElementById('booksGrid'),
  emptyState: document.getElementById('emptyState'),

  // Reader
  backToLibBtn: document.getElementById('backToLibBtn'),
  readerBookTitle: document.getElementById('readerBookTitle'),
  saveStatusBadge: document.getElementById('saveStatusBadge'),
  modePortraitBtn: document.getElementById('modePortraitBtn'),
  modeLandscapeBtn: document.getElementById('modeLandscapeBtn'),
  fitScreenBtn: document.getElementById('fitScreenBtn'),
  fitWidthBtn: document.getElementById('fitWidthBtn'),
  zoomOutBtn: document.getElementById('zoomOutBtn'),
  zoomInBtn: document.getElementById('zoomInBtn'),
  zoomLabel: document.getElementById('zoomLabel'),
  toggleBookmarkBtn: document.getElementById('toggleBookmarkBtn'),
  openBookmarksBtn: document.getElementById('openBookmarksBtn'),
  bookmarkCountBadge: document.getElementById('bookmarkCountBadge'),
  focusModeBtn: document.getElementById('focusModeBtn'),
  fullscreenBtn: document.getElementById('fullscreenBtn'),

  readerStage: document.getElementById('readerStage'),
  bookFrame: document.getElementById('bookFrame'),
  leftPageSlot: document.getElementById('leftPageSlot'),
  rightPageSlot: document.getElementById('rightPageSlot'),
  leftCanvas: document.getElementById('leftCanvas'),
  rightCanvas: document.getElementById('rightCanvas'),
  leftPageNum: document.getElementById('leftPageNum'),
  rightPageNum: document.getElementById('rightPageNum'),
  pageStackLeft: document.getElementById('pageStackLeft'),
  pageStackRight: document.getElementById('pageStackRight'),
  readingRibbon: document.getElementById('readingRibbon'),
  flipOverlay: document.getElementById('flipOverlay'),
  flipCard: document.getElementById('flipCard'),
  flipFrontCanvas: document.getElementById('flipFrontCanvas'),
  flipBackCanvas: document.getElementById('flipBackCanvas'),
  prevPageBtn: document.getElementById('prevPageBtn'),
  nextPageBtn: document.getElementById('nextPageBtn'),
  readerLoading: document.getElementById('readerLoading'),

  pageJumpInput: document.getElementById('pageJumpInput'),
  totalPagesLabel: document.getElementById('totalPagesLabel'),
  pageSlider: document.getElementById('pageSlider'),
  progressPercentLabel: document.getElementById('progressPercentLabel'),
  lastSavedPageLabel: document.getElementById('lastSavedPageLabel'),

  bookmarksDrawer: document.getElementById('bookmarksDrawer'),
  closeBookmarksBtn: document.getElementById('closeBookmarksBtn'),
  bookmarkLabelInput: document.getElementById('bookmarkLabelInput'),
  saveBookmarkBtn: document.getElementById('saveBookmarkBtn'),
  bookmarkCurrentPageNum: document.getElementById('bookmarkCurrentPageNum'),
  bookmarksList: document.getElementById('bookmarksList'),

  deleteModal: document.getElementById('deleteModal'),
  deleteModalDesc: document.getElementById('deleteModalDesc'),
  deleteLoading: document.getElementById('deleteLoading'),
  cancelDeleteBtn: document.getElementById('cancelDeleteBtn'),
  confirmDeleteBtn: document.getElementById('confirmDeleteBtn'),
  deleteBtnSpinner: document.getElementById('deleteBtnSpinner'),
  confirmDeleteBtnText: document.getElementById('confirmDeleteBtnText'),
  actionLoading: document.getElementById('actionLoading'),
  actionLoadingTitle: document.getElementById('actionLoadingTitle'),
  actionLoadingSub: document.getElementById('actionLoadingSub'),
  renameModal: document.getElementById('renameModal'),
  renameForm: document.getElementById('renameForm'),
  renameInput: document.getElementById('renameInput'),
  cancelRenameBtn: document.getElementById('cancelRenameBtn'),
  confirmRenameBtn: document.getElementById('confirmRenameBtn'),
  videoModal: document.getElementById('videoModal'),
  videoForm: document.getElementById('videoForm'),
  videoUrlInput: document.getElementById('videoUrlInput'),
  cancelVideoBtn: document.getElementById('cancelVideoBtn'),
  confirmVideoBtn: document.getElementById('confirmVideoBtn'),
  toastContainer: document.getElementById('toastContainer')
};

// ================= UTILITIES =================
function setActionLoading(title, sub = 'Mohon tunggu sebentar') {
  if (!el.actionLoading) return;
  if (!title) {
    el.actionLoading.classList.add('hidden');
    return;
  }
  el.actionLoadingTitle.textContent = title;
  el.actionLoadingSub.textContent = sub;
  el.actionLoading.classList.remove('hidden');
}

function setDeleteLoading(active) {
  el.deleteLoading.classList.toggle('hidden', !active);
  el.deleteBtnSpinner.classList.toggle('hidden', !active);
  el.cancelDeleteBtn.disabled = active;
  el.confirmDeleteBtn.disabled = active;
  el.confirmDeleteBtnText.textContent = active ? 'Menghapus...' : 'Ya, Hapus';
}

function showToast(message, isError = false) {
  const toast = document.createElement('div');
  toast.className = `toast${isError ? ' error' : ''}`;
  toast.textContent = message;
  el.toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), 3200);
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatRelativeDate(dateStr) {
  if (!dateStr) return 'Belum dibaca';
  const d = new Date(dateStr);
  return `Terakhir dibaca ${d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })}`;
}

const AVAILABLE_THEMES = ['paper', 'sage', 'slate', 'plum', 'dark'];

function applyTheme(theme) {
  const activeTheme = AVAILABLE_THEMES.includes(theme) ? theme : 'paper';
  state.theme = activeTheme;
  localStorage.setItem('pdf_reader_theme', activeTheme);
  document.body.classList.remove(...AVAILABLE_THEMES.map((name) => `theme-${name}`));
  document.body.classList.add(`theme-${activeTheme}`);
  document.querySelectorAll('.theme-dot').forEach((dot) => {
    const active = dot.dataset.theme === activeTheme;
    dot.classList.toggle('active', active);
    dot.setAttribute('aria-pressed', String(active));
  });
}

// ================= LIBRARY / BOOKSHELF =================
async function loadBooks() {
  try {
    const res = await fetch('/api/books');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal memuat daftar buku.');
    state.books = data.books || [];
    renderBookshelf();
  } catch (err) {
    showToast(err.message, true);
  }
}

function getBookPercent(book) {
  const total = Number(book.total_pages) || 0;
  const last = Number(book.last_page) || 1;
  return total > 0 ? Math.min(100, Math.round((last / total) * 100)) : 0;
}

function getTitleInitial(title) {
  const clean = String(title || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const first = clean.charAt(0).toUpperCase();
  return /[A-Z]/.test(first) ? first : '#';
}

function matchesStatusFilter(book) {
  const total = Number(book.total_pages) || 0;
  const last = Number(book.last_page) || 1;

  switch (state.statusFilter) {
    case 'unread': return !book.last_read_at;
    case 'reading': return Boolean(book.last_read_at) && getBookPercent(book) < 100;
    case 'finished': return total > 0 && last >= total;
    case 'bookmarked': return Number(book.bookmark_count) > 0;
    case 'video-pending': return Boolean(book.video_url) && !book.video_studied_at;
    default: return true;
  }
}

function getVisibleBooks() {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.books.filter((book) => {
    if (q && !String(book.title || '').toLowerCase().includes(q)) return false;
    if (!matchesStatusFilter(book)) return false;
    if (state.letterFilter !== 'all' && getTitleInitial(book.title) !== state.letterFilter) return false;
    return true;
  });

  const compareTitle = (a, b) =>
    String(a.title || '').localeCompare(String(b.title || ''), 'id', {
      sensitivity: 'base',
      numeric: true
    }) || Number(a.id) - Number(b.id);

  const timeOf = (value) => Date.parse(value || '') || 0;
  const comparators = {
    'recent': (a, b) =>
      timeOf(b.last_read_at || b.created_at) - timeOf(a.last_read_at || a.created_at) ||
      Number(b.id) - Number(a.id),
    'title-asc': compareTitle,
    'title-desc': (a, b) => -compareTitle(a, b),
    'created-desc': (a, b) =>
      timeOf(b.created_at) - timeOf(a.created_at) || Number(b.id) - Number(a.id),
    'created-asc': (a, b) =>
      timeOf(a.created_at) - timeOf(b.created_at) || Number(a.id) - Number(b.id),
    'progress-desc': (a, b) => getBookPercent(b) - getBookPercent(a) || compareTitle(a, b),
    'progress-asc': (a, b) => getBookPercent(a) - getBookPercent(b) || compareTitle(a, b),
    'pages-desc': (a, b) =>
      (Number(b.total_pages) || 0) - (Number(a.total_pages) || 0) || compareTitle(a, b),
    'size-desc': (a, b) =>
      (Number(b.file_size) || 0) - (Number(a.file_size) || 0) || compareTitle(a, b),
    'bookmarks-desc': (a, b) =>
      (Number(b.bookmark_count) || 0) - (Number(a.bookmark_count) || 0) || compareTitle(a, b)
  };

  return filtered.sort(comparators[state.sortBy] || comparators.recent);
}

function getAvailableLetters() {
  return [...new Set(state.books.map((book) => getTitleInitial(book.title)))]
    .sort((a, b) => (a === '#' ? 1 : b === '#' ? -1 : a.localeCompare(b)));
}

function renderLetterFilter(letters) {
  el.letterFilter.classList.toggle('hidden', letters.length <= 1);
  el.letterFilter.innerHTML = '';

  const addChip = (letter, label) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `letter-chip${state.letterFilter === letter ? ' active' : ''}`;
    chip.dataset.letter = letter;
    chip.setAttribute('aria-pressed', String(state.letterFilter === letter));
    chip.title = letter === 'all' ? 'Tampilkan semua huruf' : `Judul diawali ${letter}`;
    chip.textContent = label;
    el.letterFilter.appendChild(chip);
  };

  addChip('all', 'Semua');
  letters.forEach((letter) => addChip(letter, letter));
}

function updateFilterControlsUI() {
  el.sortSelect.value = VALID_SORT_OPTIONS.includes(state.sortBy) ? state.sortBy : 'recent';
  el.statusFilters.querySelectorAll('.filter-chip').forEach((chip) => {
    const active = chip.dataset.filter === state.statusFilter;
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-pressed', String(active));
  });
  el.letterFilter.querySelectorAll('.letter-chip').forEach((chip) => {
    const active = chip.dataset.letter === state.letterFilter;
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-pressed', String(active));
  });
}

function resetLibraryFilters() {
  state.searchQuery = '';
  state.statusFilter = 'all';
  state.letterFilter = 'all';
  el.searchInput.value = '';
  localStorage.setItem('pdf_reader_status_filter', state.statusFilter);
  renderBookshelf();
}

function renderBookshelf() {
  const letters = getAvailableLetters();
  if (state.letterFilter !== 'all' && !letters.includes(state.letterFilter)) {
    state.letterFilter = 'all';
  }

  const q = state.searchQuery.trim().toLowerCase();
  const filtered = getVisibleBooks();
  const hasActiveFilter = Boolean(q) || state.statusFilter !== 'all' || state.letterFilter !== 'all';

  el.bookCountLabel.textContent = `${state.books.length} buku di rak${hasActiveFilter ? ` (${filtered.length} ditampilkan)` : ''}`;
  updateFilterControlsUI();
  renderLetterFilter(letters);

  if (state.books.length === 0) {
    el.booksGrid.innerHTML = '';
    el.emptyState.classList.remove('hidden');
    return;
  }

  el.emptyState.classList.add('hidden');

  if (filtered.length === 0) {
    el.booksGrid.innerHTML = `
      <div class="no-results">
        <p>Tidak ada buku yang cocok dengan pencarian atau filter saat ini.</p>
        <button type="button" id="resetFiltersBtn" class="btn btn-secondary btn-sm">Reset filter</button>
      </div>
    `;
    document.getElementById('resetFiltersBtn').addEventListener('click', resetLibraryFilters);
    return;
  }

  el.booksGrid.innerHTML = '';
  for (const book of filtered) {
    const total = book.total_pages || 0;
    const last = book.last_page || 1;
    const pct = getBookPercent(book);
    const hasRead = Boolean(book.last_read_at);
    const isFinished = total > 0 && last >= total && pct >= 100;
    const readLabel = isFinished
      ? '↺ Ulangi Baca'
      : hasRead && last > 1
        ? `Lanjutkan (Hal. ${last})`
        : 'Baca Buku';
    const readBtnClass = isFinished ? 'btn btn-finished btn-read' : 'btn btn-primary btn-read';
    const readTitle = isFinished ? 'Selesai dibaca. Klik untuk membaca ulang dari awal.' : '';
    const studiedVideo = Boolean(book.video_url && book.video_studied_at);
    const videoHtml = book.video_url
      ? `
        <div class="book-video-row">
          <a class="video-link" href="${escapeHtml(book.video_url)}" target="_blank" rel="noopener noreferrer" data-video-open="${book.id}" title="Buka tautan video di tab baru">
            <span class="video-label"><span>▶</span> Video</span>
            <span class="video-status${studiedVideo ? ' studied' : ''}">${studiedVideo ? 'Sudah dipelajari' : 'Belum dipelajari'}</span>
          </a>
          <button type="button" class="btn-video-toggle" data-video-toggle="${book.id}" title="${studiedVideo ? 'Tandai belum dipelajari' : 'Tandai sudah dipelajari'}">${studiedVideo ? '✓' : '○'}</button>
          <button type="button" class="btn-video-icon" data-video-edit="${book.id}" title="Ubah tautan video">✎</button>
        </div>
      `
      : `<button type="button" class="btn-video-add" data-video-edit="${book.id}">+ Tambah tautan video</button>`;

    const card = document.createElement('article');
    card.className = 'book-card';

    card.innerHTML = `
      <div class="book-cover-wrap" data-open="${book.id}">
        <div class="book-cover-3d" id="cover-slot-${book.id}">
          <span class="cover-placeholder">📖</span>
        </div>
        ${book.bookmark_count > 0 ? `<span class="cover-bookmark-badge">🔖 ${book.bookmark_count}</span>` : ''}
      </div>
      <div class="book-info">
        <div class="book-title" title="${escapeHtml(book.title)}" data-open="${book.id}">${escapeHtml(book.title)}</div>
        <div class="book-meta">${formatBytes(book.file_size)} • ${total > 0 ? `${total} halaman` : 'PDF'}</div>
        <div class="book-progress-box">
          <div class="progress-track">
            <div class="progress-fill" style="width: ${pct}%"></div>
          </div>
          <div class="progress-text">
            <span>${total > 0 ? `Hal. ${last} / ${total}` : `Hal. ${last}`}</span>
            <span>${pct}%</span>
          </div>
          <div class="book-meta">${formatRelativeDate(book.last_read_at)}</div>
        </div>
        ${videoHtml}
        <div class="book-card-actions">
          <button class="${readBtnClass}" data-open="${book.id}"${readTitle ? ` title="${readTitle}"` : ''}>
            ${readLabel}
          </button>
          <button class="btn-rename-icon" data-rename="${book.id}" title="Ubah judul">✏️</button>
          <button class="btn-delete-icon" data-delete="${book.id}" title="Hapus PDF">🗑️</button>
        </div>
      </div>
    `;

    card.querySelectorAll(`[data-open="${book.id}"]`).forEach((node) => {
      node.addEventListener('click', () => openBookReader(book.id, { restart: isFinished }));
    });

    card.querySelector(`[data-video-edit="${book.id}"]`).addEventListener('click', (e) => {
      e.stopPropagation();
      openVideoModal(book);
    });

    const videoOpen = card.querySelector(`[data-video-open="${book.id}"]`);
    if (videoOpen) {
      videoOpen.addEventListener('click', () => {
        if (!studiedVideo) saveVideoStudied(book, true);
      });
    }

    const videoToggle = card.querySelector(`[data-video-toggle="${book.id}"]`);
    if (videoToggle) {
      videoToggle.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        saveVideoStudied(book, !studiedVideo);
      });
    }

    card.querySelector(`[data-rename="${book.id}"]`).addEventListener('click', (e) => {
      e.stopPropagation();
      openRenameModal(book);
    });

    card.querySelector(`[data-delete="${book.id}"]`).addEventListener('click', (e) => {
      e.stopPropagation();
      confirmDeleteBook(book);
    });

    el.booksGrid.appendChild(card);
    renderBookCover(book);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function renderBookCover(book) {
  const slot = document.getElementById(`cover-slot-${book.id}`);
  if (!slot) return;

  if (state.coverCache.has(book.id)) {
    slot.innerHTML = `<img src="${state.coverCache.get(book.id)}" alt="Sampul ${escapeHtml(book.title)}" style="width:100%;height:100%;object-fit:cover;" />`;
    return;
  }

  try {
    const loadingTask = pdfjsLib.getDocument({
      url: `/uploads/${encodeURIComponent(book.filename)}`,
      cMapUrl: '/cmaps/',
      cMapPacked: true
    });
    const doc = await loadingTask.promise;
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 0.45 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    state.coverCache.set(book.id, dataUrl);
    doc.destroy();

    const freshSlot = document.getElementById(`cover-slot-${book.id}`);
    if (freshSlot) {
      freshSlot.innerHTML = `<img src="${dataUrl}" alt="Sampul ${escapeHtml(book.title)}" style="width:100%;height:100%;object-fit:cover;" />`;
    }
  } catch {
    // Keep placeholder icon if cover fails
  }
}

// ================= UPLOAD & DELETE =================
function uploadSinglePdfFile(file, index, total) {
  return new Promise((resolve) => {
    if (!file) {
      resolve({ ok: false, skipped: true });
      return;
    }

    const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
    if (!isPdf) {
      showToast(`"${file.name}" dilewati (bukan PDF).`, true);
      resolve({ ok: false, skipped: true });
      return;
    }

    const labelPrefix = total > 1 ? `(${index}/${total}) ` : '';
    const formData = new FormData();
    formData.append('pdf', file);

    el.uploadProgressWrap.classList.remove('hidden');
    el.uploadProgressBar.style.width = '0%';
    el.uploadProgressText.textContent = `Mengunggah ${labelPrefix}${file.name}...`;

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/books/upload');

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const pct = Math.round((e.loaded / e.total) * 100);
        el.uploadProgressBar.style.width = `${pct}%`;
        el.uploadProgressText.textContent = `Mengunggah ${labelPrefix}${pct}% — ${file.name}`;
      }
    };

    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) {
          if (total === 1) {
            showToast(`"${data.book.title}" berhasil ditambahkan!`);
          }
          resolve({ ok: true, title: data.book?.title || file.name });
        } else {
          showToast(data.error || `Gagal mengunggah "${file.name}".`, true);
          resolve({ ok: false });
        }
      } catch {
        showToast(`Respon server tidak valid saat mengunggah "${file.name}".`, true);
        resolve({ ok: false });
      }
    };

    xhr.onerror = () => {
      showToast(`Koneksi gagal saat mengunggah "${file.name}".`, true);
      resolve({ ok: false });
    };

    xhr.send(formData);
  });
}

async function uploadPdfFiles(fileList) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (files.length === 0) return;

  let success = 0;
  let failed = 0;

  el.openUploadBtn.disabled = true;
  el.emptyUploadBtn.disabled = true;
  setActionLoading(
    files.length > 1 ? `Mengunggah ${files.length} PDF...` : `Mengunggah ${files[0].name}...`,
    'File sedang dikirim dan disimpan ke storage'
  );

  try {
    for (let i = 0; i < files.length; i++) {
      const result = await uploadSinglePdfFile(files[i], i + 1, files.length);
      if (result.ok) success++;
      else if (!result.skipped) failed++;
    }

    if (success > 0) {
      setActionLoading('Menyimpan ke rak buku...', 'Memperbarui daftar buku');
      await loadBooks();
    }
  } finally {
    setActionLoading(null);
    el.uploadProgressWrap.classList.add('hidden');
    el.uploadProgressBar.style.width = '0%';
    el.fileInput.value = '';
    el.openUploadBtn.disabled = false;
    el.emptyUploadBtn.disabled = false;
  }

  if (files.length > 1) {
    const parts = [`${success} berhasil`];
    if (failed > 0) parts.push(`${failed} gagal`);
    const skipped = files.length - success - failed;
    if (skipped > 0) parts.push(`${skipped} dilewati`);
    showToast(`Upload selesai: ${parts.join(', ')}.`, failed > 0);
  }
}

function confirmDeleteBook(book) {
  state.pendingDeleteId = book.id;
  el.deleteModalDesc.textContent = `Buku "${book.title}" dan seluruh penanda bacanya akan dihapus permanen.`;
  el.deleteModal.classList.remove('hidden');
}

async function executeDeleteBook() {
  if (!state.pendingDeleteId) return;
  const id = state.pendingDeleteId;
  state.pendingDeleteId = null;

  setDeleteLoading(true);
  setActionLoading('Menghapus buku...', 'Menghapus data dan file PDF dari storage');

  try {
    const res = await fetch(`/api/books/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menghapus buku.');
    state.coverCache.delete(id);
    await loadBooks();
    el.deleteModal.classList.add('hidden');
    showToast('Buku berhasil dihapus.');
  } catch (err) {
    el.deleteModal.classList.add('hidden');
    showToast(err.message, true);
  } finally {
    setDeleteLoading(false);
    setActionLoading(null);
  }
}

function updateCachedBook(updatedBook) {
  const index = state.books.findIndex((b) => b.id === updatedBook.id);
  if (index !== -1) {
    // Pertahankan bookmark_count dari daftar rak yang tidak ikut dikirim endpoint ini.
    state.books[index] = { ...state.books[index], ...updatedBook };
  }
  if (state.currentBook && state.currentBook.id === updatedBook.id) {
    state.currentBook = { ...state.currentBook, ...updatedBook };
    el.readerBookTitle.textContent = updatedBook.title;
  }
}

function openRenameModal(book) {
  state.renamingBook = book;
  el.renameInput.value = book.title;
  el.renameModal.classList.remove('hidden');
  el.renameInput.focus();
  el.renameInput.select();
}

function closeRenameModal() {
  state.renamingBook = null;
  el.renameModal.classList.add('hidden');
}

async function executeRename(e) {
  e.preventDefault();
  const book = state.renamingBook;
  if (!book) return;

  const title = el.renameInput.value.trim();
  if (!title) {
    showToast('Judul buku tidak boleh kosong.', true);
    el.renameInput.focus();
    return;
  }
  if (title === book.title) {
    closeRenameModal();
    return;
  }

  el.confirmRenameBtn.disabled = true;
  try {
    const res = await fetch(`/api/books/${book.id}/title`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal mengubah judul buku.');

    updateCachedBook(data.book);
    closeRenameModal();
    showToast('Judul buku berhasil diubah.');
    renderBookshelf();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    el.confirmRenameBtn.disabled = false;
  }
}

function openVideoModal(book) {
  state.videoBook = book;
  el.videoUrlInput.value = book.video_url || '';
  el.videoModal.classList.remove('hidden');
  el.videoUrlInput.focus();
}

function closeVideoModal() {
  state.videoBook = null;
  el.videoModal.classList.add('hidden');
}

async function executeVideoSave(e) {
  e.preventDefault();
  const book = state.videoBook;
  if (!book) return;

  const nextUrl = el.videoUrlInput.value.trim() || null;
  if (nextUrl === (book.video_url || null)) {
    closeVideoModal();
    return;
  }
  if (nextUrl) {
    try {
      const parsed = new URL(nextUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error();
    } catch {
      showToast('Gunakan tautan http:// atau https:// yang valid.', true);
      el.videoUrlInput.focus();
      return;
    }
  }

  el.confirmVideoBtn.disabled = true;
  try {
    const res = await fetch(`/api/books/${book.id}/video`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ video_url: nextUrl })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menyimpan tautan video.');

    updateCachedBook(data.book);
    closeVideoModal();
    showToast(nextUrl ? 'Tautan video berhasil disimpan.' : 'Tautan video berhasil dihapus.');
    renderBookshelf();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    el.confirmVideoBtn.disabled = false;
  }
}

async function saveVideoStudied(book, studied) {
  try {
    const res = await fetch(`/api/books/${book.id}/video/studied`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studied })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal memperbarui status video.');
    updateCachedBook(data.book);
    renderBookshelf();
  } catch (err) {
    showToast(err.message, true);
  }
}

// ================= BOOK READER =================
async function openBookReader(bookId, { restart = false } = {}) {
  el.libraryView.classList.add('hidden');
  el.readerView.classList.remove('hidden');
  el.readerLoading.classList.remove('hidden');
  el.bookmarksDrawer.classList.add('hidden');

  try {
    const res = await fetch(`/api/books/${bookId}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal membuka buku.');

    state.currentBook = data.book;
    state.bookmarks = data.bookmarks || [];
    state.viewMode = data.book.view_mode || 'landscape';
    state.zoomMode = data.book.zoom_mode || 'fit-screen';
    state.zoomLevel = Number(data.book.zoom_level) || 1.0;
    state.currentPage = restart ? 1 : Math.max(1, Number(data.book.last_page) || 1);

    el.readerBookTitle.textContent = data.book.title;
    updateModeButtons();
    updateZoomButtons();
    renderBookmarksList();

    if (state.pdfDoc) {
      await state.pdfDoc.destroy();
      state.pdfDoc = null;
    }

    const loadingTask = pdfjsLib.getDocument({
      url: `/uploads/${encodeURIComponent(data.book.filename)}`,
      cMapUrl: '/cmaps/',
      cMapPacked: true
    });

    state.pdfDoc = await loadingTask.promise;
    state.totalPages = state.pdfDoc.numPages;

    if (state.currentPage > state.totalPages) {
      state.currentPage = state.totalPages;
    }

    el.pageSlider.max = state.totalPages;
    el.pageJumpInput.max = state.totalPages;
    el.totalPagesLabel.textContent = `/ ${state.totalPages}`;

    await renderCurrentSpread();
    scheduleSaveProgress(true);
  } catch (err) {
    showToast(err.message, true);
    closeReader();
  } finally {
    el.readerLoading.classList.add('hidden');
  }
}

async function closeReader() {
  if (state.isFocusMode) {
    setFocusMode(false, false);
  }
  if (state.currentBook) {
    await saveProgressNow();
  }
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
  if (state.pdfDoc) {
    await state.pdfDoc.destroy();
    state.pdfDoc = null;
  }
  state.currentBook = null;
  el.readerView.classList.add('hidden');
  el.libraryView.classList.remove('hidden');
  loadBooks();
}

function getSpreadPages() {
  if (state.viewMode === 'portrait') {
    return { leftPage: null, rightPage: state.currentPage };
  }
  // Landscape 2-page book spread: (1,2), (3,4), (5,6)...
  const leftPage = state.currentPage % 2 === 1 ? state.currentPage : state.currentPage - 1;
  const rightPage = leftPage + 1 <= state.totalPages ? leftPage + 1 : null;
  return { leftPage, rightPage };
}

async function computeScale(samplePage) {
  const baseViewport = samplePage.getViewport({ scale: 1.0 });
  const stageWidth = Math.max(300, el.readerStage.clientWidth - 120);
  const stageHeight = Math.max(300, el.readerStage.clientHeight - 48);
  const pageCountInSpread = state.viewMode === 'landscape' ? 2 : 1;

  if (state.zoomMode === 'fit-screen') {
    const scaleX = stageWidth / (baseViewport.width * pageCountInSpread);
    const scaleY = stageHeight / baseViewport.height;
    return Math.max(0.25, Math.min(scaleX, scaleY));
  }

  if (state.zoomMode === 'fit-width') {
    const scaleX = stageWidth / (baseViewport.width * pageCountInSpread);
    return Math.max(0.25, scaleX);
  }

  return state.zoomLevel;
}

async function renderPageToCanvas(pageNumber, canvas, scale) {
  if (!pageNumber || !state.pdfDoc) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }

  const page = await state.pdfDoc.getPage(pageNumber);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssViewport = page.getViewport({ scale });
  const renderViewport = page.getViewport({ scale: scale * dpr });

  canvas.width = Math.floor(renderViewport.width);
  canvas.height = Math.floor(renderViewport.height);
  canvas.style.width = `${Math.floor(cssViewport.width)}px`;
  canvas.style.height = `${Math.floor(cssViewport.height)}px`;

  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport: renderViewport }).promise;
}

async function renderCurrentSpread() {
  if (!state.pdfDoc || state.isRendering) return;
  state.isRendering = true;

  try {
    const { leftPage, rightPage } = getSpreadPages();
    const refPageNum = leftPage || rightPage || 1;
    const refPage = await state.pdfDoc.getPage(refPageNum);
    const scale = await computeScale(refPage);

    el.zoomLabel.textContent = `${Math.round(scale * 100)}%`;

    el.bookFrame.classList.toggle('mode-landscape', state.viewMode === 'landscape');
    el.bookFrame.classList.toggle('mode-portrait', state.viewMode === 'portrait');

    if (state.viewMode === 'portrait') {
      await renderPageToCanvas(rightPage, el.rightCanvas, scale);
      el.rightPageNum.textContent = `${rightPage}`;
      el.leftPageNum.textContent = '';
    } else {
      await renderPageToCanvas(leftPage, el.leftCanvas, scale);
      el.leftPageNum.textContent = leftPage ? `${leftPage}` : '';

      if (rightPage) {
        el.rightPageSlot.style.visibility = 'visible';
        await renderPageToCanvas(rightPage, el.rightCanvas, scale);
        el.rightPageNum.textContent = `${rightPage}`;
      } else {
        // Last odd page in landscape: blank right page matching left dimensions
        el.rightCanvas.width = el.leftCanvas.width;
        el.rightCanvas.height = el.leftCanvas.height;
        el.rightCanvas.style.width = el.leftCanvas.style.width;
        el.rightCanvas.style.height = el.leftCanvas.style.height;
        el.rightCanvas.getContext('2d').clearRect(0, 0, el.rightCanvas.width, el.rightCanvas.height);
        el.rightPageNum.textContent = '';
      }
    }

    updateReaderControlsUI(leftPage, rightPage);
    updatePanState();
  } finally {
    state.isRendering = false;
  }
}

function updateReaderControlsUI(leftPage, rightPage) {
  const activePage = state.viewMode === 'landscape' ? (leftPage || 1) : state.currentPage;
  el.pageSlider.value = activePage;
  el.pageJumpInput.value = activePage;
  el.bookmarkCurrentPageNum.textContent = state.currentPage;

  const progressPage = state.viewMode === 'landscape' ? (rightPage || leftPage || 1) : state.currentPage;
  const pct = state.totalPages > 0 ? Math.min(100, Math.round((progressPage / state.totalPages) * 100)) : 0;
  el.progressPercentLabel.textContent = `${pct}% dibaca`;
  el.lastSavedPageLabel.textContent = `Penanda baca: Hal. ${state.currentPage} dari ${state.totalPages}`;

  // Prev / Next button states
  if (state.viewMode === 'portrait') {
    el.prevPageBtn.disabled = state.currentPage <= 1;
    el.nextPageBtn.disabled = state.currentPage >= state.totalPages;
  } else {
    el.prevPageBtn.disabled = (leftPage || 1) <= 1;
    el.nextPageBtn.disabled = !rightPage || rightPage >= state.totalPages;
  }

  // Page stack thickness visual
  const leftRatio = Math.min(1, (activePage - 1) / Math.max(1, state.totalPages));
  const rightRatio = Math.min(1, (state.totalPages - progressPage) / Math.max(1, state.totalPages));
  el.pageStackLeft.style.width = `${Math.max(2, Math.round(leftRatio * 9))}px`;
  el.pageStackRight.style.width = `${Math.max(2, Math.round(rightRatio * 9))}px`;

  // Bookmark ribbon visibility
  const visiblePages = [leftPage, rightPage, state.currentPage].filter(Boolean);
  const isBookmarked = state.bookmarks.some((bm) => visiblePages.includes(bm.page_number));
  el.readingRibbon.classList.toggle('hidden', !isBookmarked);
  el.toggleBookmarkBtn.classList.toggle('active', isBookmarked);
}

function updatePanState() {
  const needsScroll =
    el.readerStage.scrollWidth > el.readerStage.clientWidth + 4 ||
    el.readerStage.scrollHeight > el.readerStage.clientHeight + 4;
  el.readerStage.classList.toggle('can-pan', needsScroll);
}

// ================= 3D PAGE FLIP NAVIGATION =================
function copyCanvasSnapshot(sourceCanvas, targetCanvas) {
  targetCanvas.width = sourceCanvas.width;
  targetCanvas.height = sourceCanvas.height;
  const ctx = targetCanvas.getContext('2d');
  ctx.drawImage(sourceCanvas, 0, 0);
}

async function turnPage(direction) {
  if (!state.pdfDoc || state.isFlipping || state.isRendering) return;
  const step = state.viewMode === 'landscape' ? 2 : 1;

  let nextTarget = state.currentPage;
  if (direction === 'next') {
    if (state.viewMode === 'landscape') {
      const { leftPage } = getSpreadPages();
      if (leftPage + 2 > state.totalPages) return;
      nextTarget = leftPage + 2;
    } else {
      if (state.currentPage >= state.totalPages) return;
      nextTarget = state.currentPage + 1;
    }
  } else {
    if (state.viewMode === 'landscape') {
      const { leftPage } = getSpreadPages();
      if (leftPage <= 1) return;
      nextTarget = Math.max(1, leftPage - 2);
    } else {
      if (state.currentPage <= 1) return;
      nextTarget = state.currentPage - 1;
    }
  }

  state.isFlipping = true;

  // Snapshot current page onto flip front
  const frontSource = direction === 'next' ? el.rightCanvas : (state.viewMode === 'landscape' ? el.leftCanvas : el.rightCanvas);
  copyCanvasSnapshot(frontSource, el.flipFrontCanvas);

  state.currentPage = nextTarget;
  await renderCurrentSpread();

  // Snapshot destination page onto flip back
  const backSource = direction === 'next' ? (state.viewMode === 'landscape' ? el.leftCanvas : el.rightCanvas) : el.rightCanvas;
  copyCanvasSnapshot(backSource, el.flipBackCanvas);

  // Trigger CSS 3D flip
  el.flipCard.className = 'flip-card';
  el.flipCard.classList.add(direction === 'next' ? 'from-right' : 'from-left');
  el.flipOverlay.classList.remove('hidden');

  // Force reflow before adding active transform class
  void el.flipCard.offsetWidth;
  el.flipCard.classList.add(direction === 'next' ? 'flip-next-active' : 'flip-prev-active');

  setTimeout(() => {
    el.flipOverlay.classList.add('hidden');
    el.flipCard.className = 'flip-card';
    state.isFlipping = false;
  }, 430);

  scheduleSaveProgress();
}

async function goToPage(pageNum) {
  if (!state.pdfDoc) return;
  const clamped = Math.min(state.totalPages, Math.max(1, Number(pageNum) || 1));
  if (clamped === state.currentPage) return;
  state.currentPage = clamped;
  await renderCurrentSpread();
  scheduleSaveProgress();
}

// ================= MODE & ZOOM CONTROLS =================
function updateModeButtons() {
  el.modePortraitBtn.classList.toggle('active', state.viewMode === 'portrait');
  el.modeLandscapeBtn.classList.toggle('active', state.viewMode === 'landscape');
}

function updateZoomButtons() {
  el.fitScreenBtn.classList.toggle('active', state.zoomMode === 'fit-screen');
  el.fitWidthBtn.classList.toggle('active', state.zoomMode === 'fit-width');
}

async function setViewMode(mode) {
  if (state.viewMode === mode) return;
  state.viewMode = mode;
  updateModeButtons();
  await renderCurrentSpread();
  scheduleSaveProgress();
}

async function setZoomMode(mode) {
  state.zoomMode = mode;
  updateZoomButtons();
  await renderCurrentSpread();
  scheduleSaveProgress();
}

async function setFocusMode(enabled, rerender = true) {
  state.isFocusMode = Boolean(enabled);
  el.readerView.classList.toggle('focus-mode', state.isFocusMode);
  el.focusModeBtn.classList.toggle('active', state.isFocusMode);

  if (state.isFocusMode) {
    showToast('Mode Fokus aktif — tekan Z untuk keluar');
  }

  if (rerender && state.pdfDoc && state.zoomMode !== 'custom') {
    await renderCurrentSpread();
  }
}

async function adjustZoom(delta) {
  const refPage = await state.pdfDoc.getPage(state.currentPage);
  const currentScale = await computeScale(refPage);
  state.zoomMode = 'custom';
  state.zoomLevel = Math.min(3.0, Math.max(0.4, Number((currentScale + delta).toFixed(2))));
  updateZoomButtons();
  await renderCurrentSpread();
  scheduleSaveProgress();
}

// ================= PERSISTENCE (MySQL) =================
function scheduleSaveProgress(immediate = false) {
  if (!state.currentBook) return;
  el.saveStatusBadge.textContent = 'Menyimpan...';
  el.saveStatusBadge.classList.add('saving');

  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => {
    saveProgressNow();
  }, immediate ? 50 : 350);
}

async function saveProgressNow() {
  if (!state.currentBook) return;
  clearTimeout(state.saveTimer);
  try {
    const res = await fetch(`/api/books/${state.currentBook.id}/progress`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        last_page: state.currentPage,
        total_pages: state.totalPages,
        view_mode: state.viewMode,
        zoom_mode: state.zoomMode,
        zoom_level: state.zoomLevel
      })
    });
    if (res.ok) {
      el.saveStatusBadge.textContent = '✓ Tersimpan';
      el.saveStatusBadge.classList.remove('saving');
    }
  } catch {
    el.saveStatusBadge.textContent = 'Offline';
  }
}

// ================= BOOKMARKS =================
function renderBookmarksList() {
  el.bookmarkCountBadge.textContent = state.bookmarks.length;
  el.bookmarksList.innerHTML = '';

  if (state.bookmarks.length === 0) {
    el.bookmarksList.innerHTML = '<li style="color:var(--text-secondary);font-size:13px;">Belum ada penanda halaman.</li>';
    return;
  }

  for (const bm of state.bookmarks) {
    const li = document.createElement('li');
    li.className = 'bookmark-item';
    li.innerHTML = `
      <div class="bookmark-item-info">
        <div class="bookmark-item-page">Halaman ${bm.page_number}</div>
        <div class="bookmark-item-label">${escapeHtml(bm.label || `Halaman ${bm.page_number}`)}</div>
      </div>
      <button class="btn-tool-icon" title="Hapus penanda" data-del-bm="${bm.id}">✕</button>
    `;

    li.addEventListener('click', (e) => {
      if (e.target.closest('[data-del-bm]')) return;
      goToPage(bm.page_number);
    });

    li.querySelector(`[data-del-bm="${bm.id}"]`).addEventListener('click', async (e) => {
      e.stopPropagation();
      await deleteBookmark(bm.id);
    });

    el.bookmarksList.appendChild(li);
  }
}

async function addOrToggleBookmark(customLabel = null) {
  if (!state.currentBook) return;
  const existing = state.bookmarks.find((bm) => bm.page_number === state.currentPage);

  if (existing && customLabel === null) {
    await deleteBookmark(existing.id);
    return;
  }

  const label = (customLabel || el.bookmarkLabelInput.value || `Halaman ${state.currentPage}`).trim();
  try {
    const res = await fetch(`/api/books/${state.currentBook.id}/bookmarks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page_number: state.currentPage, label })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menyimpan penanda.');
    state.bookmarks = data.bookmarks;
    el.bookmarkLabelInput.value = '';
    renderBookmarksList();
    const { leftPage, rightPage } = getSpreadPages();
    updateReaderControlsUI(leftPage, rightPage);
    showToast(`Halaman ${state.currentPage} ditandai.`);
  } catch (err) {
    showToast(err.message, true);
  }
}

async function deleteBookmark(bookmarkId) {
  if (!state.currentBook) return;
  try {
    const res = await fetch(`/api/books/${state.currentBook.id}/bookmarks/${bookmarkId}`, {
      method: 'DELETE'
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menghapus penanda.');
    state.bookmarks = data.bookmarks;
    renderBookmarksList();
    const { leftPage, rightPage } = getSpreadPages();
    updateReaderControlsUI(leftPage, rightPage);
  } catch (err) {
    showToast(err.message, true);
  }
}

// ================= EVENT LISTENERS =================
function bindEvents() {
  applyTheme(state.theme);
  if (!VALID_SORT_OPTIONS.includes(state.sortBy)) state.sortBy = 'recent';
  if (!VALID_STATUS_FILTERS.includes(state.statusFilter)) state.statusFilter = 'all';

  el.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderBookshelf();
  });

  el.sortSelect.addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    localStorage.setItem('pdf_reader_sort', state.sortBy);
    renderBookshelf();
  });

  el.statusFilters.addEventListener('click', (e) => {
    const chip = e.target.closest('.filter-chip');
    if (!chip) return;
    state.statusFilter = chip.dataset.filter;
    localStorage.setItem('pdf_reader_status_filter', state.statusFilter);
    renderBookshelf();
  });

  el.letterFilter.addEventListener('click', (e) => {
    const chip = e.target.closest('.letter-chip');
    if (!chip) return;
    const letter = chip.dataset.letter;
    state.letterFilter = letter !== 'all' && state.letterFilter === letter ? 'all' : letter;
    renderBookshelf();
  });

  el.openUploadBtn.addEventListener('click', () => el.fileInput.click());
  el.emptyUploadBtn.addEventListener('click', () => el.fileInput.click());
  el.dropZone.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) uploadPdfFiles(e.target.files);
  });

  el.dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    el.dropZone.classList.add('drag-over');
  });
  el.dropZone.addEventListener('dragleave', () => el.dropZone.classList.remove('drag-over'));
  el.dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    el.dropZone.classList.remove('drag-over');
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) uploadPdfFiles(e.dataTransfer.files);
  });

  el.cancelDeleteBtn.addEventListener('click', () => {
    state.pendingDeleteId = null;
    el.deleteModal.classList.add('hidden');
  });
  el.confirmDeleteBtn.addEventListener('click', executeDeleteBook);

  el.renameForm.addEventListener('submit', executeRename);
  el.cancelRenameBtn.addEventListener('click', closeRenameModal);
  el.renameModal.addEventListener('click', (e) => {
    if (e.target === el.renameModal) closeRenameModal();
  });

  el.videoForm.addEventListener('submit', executeVideoSave);
  el.cancelVideoBtn.addEventListener('click', closeVideoModal);
  el.videoModal.addEventListener('click', (e) => {
    if (e.target === el.videoModal) closeVideoModal();
  });

  // Reader navigation
  el.backToLibBtn.addEventListener('click', closeReader);
  el.prevPageBtn.addEventListener('click', () => turnPage('prev'));
  el.nextPageBtn.addEventListener('click', () => turnPage('next'));
  el.leftPageSlot.addEventListener('click', () => {
    if (state.viewMode === 'landscape' && !el.readerStage.classList.contains('can-pan')) {
      turnPage('prev');
    }
  });
  el.rightPageSlot.addEventListener('click', () => {
    if (state.viewMode === 'landscape' && !el.readerStage.classList.contains('can-pan')) {
      turnPage('next');
    }
  });

  el.modePortraitBtn.addEventListener('click', () => setViewMode('portrait'));
  el.modeLandscapeBtn.addEventListener('click', () => setViewMode('landscape'));
  el.fitScreenBtn.addEventListener('click', () => setZoomMode('fit-screen'));
  el.fitWidthBtn.addEventListener('click', () => setZoomMode('fit-width'));
  el.zoomOutBtn.addEventListener('click', () => adjustZoom(-0.15));
  el.zoomInBtn.addEventListener('click', () => adjustZoom(0.15));

  document.querySelectorAll('.theme-dot').forEach((dot) => {
    dot.addEventListener('click', () => applyTheme(dot.dataset.theme));
  });

  el.toggleBookmarkBtn.addEventListener('click', () => addOrToggleBookmark(null));
  el.openBookmarksBtn.addEventListener('click', () => el.bookmarksDrawer.classList.toggle('hidden'));
  el.closeBookmarksBtn.addEventListener('click', () => el.bookmarksDrawer.classList.add('hidden'));
  el.saveBookmarkBtn.addEventListener('click', () => {
    addOrToggleBookmark(el.bookmarkLabelInput.value.trim() || `Halaman ${state.currentPage}`);
  });

  el.focusModeBtn.addEventListener('click', () => setFocusMode(!state.isFocusMode));

  el.fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      el.readerView.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  });

  el.pageSlider.addEventListener('change', (e) => goToPage(e.target.value));
  el.pageJumpInput.addEventListener('change', (e) => goToPage(e.target.value));

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (!el.renameModal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeRenameModal();
      return;
    }
    if (!el.videoModal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeVideoModal();
      return;
    }
    if (el.readerView.classList.contains('hidden')) return;
    if (['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;

    if (e.key === 'ArrowRight' || e.key === ' ') {
      e.preventDefault();
      turnPage('next');
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      turnPage('prev');
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      adjustZoom(0.15);
    } else if (e.key === '-') {
      e.preventDefault();
      adjustZoom(-0.15);
    } else if (e.key.toLowerCase() === 'f') {
      el.fullscreenBtn.click();
    } else if (e.key.toLowerCase() === 'z') {
      e.preventDefault();
      setFocusMode(!state.isFocusMode);
    } else if (e.key.toLowerCase() === 'b') {
      addOrToggleBookmark(null);
    } else if (e.key === 'Escape') {
      if (!el.bookmarksDrawer.classList.contains('hidden')) {
        el.bookmarksDrawer.classList.add('hidden');
      } else if (state.isFocusMode) {
        setFocusMode(false);
      } else {
        closeReader();
      }
    }
  });

  // Ctrl + Wheel zoom
  el.readerStage.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey || !state.pdfDoc) return;
      e.preventDefault();
      adjustZoom(e.deltaY < 0 ? 0.12 : -0.12);
    },
    { passive: false }
  );

  // Drag-to-pan when zoomed
  let isPanning = false;
  let startX = 0;
  let startY = 0;
  let scrollLeft = 0;
  let scrollTop = 0;

  el.readerStage.addEventListener('mousedown', (e) => {
    if (!el.readerStage.classList.contains('can-pan')) return;
    isPanning = true;
    el.readerStage.classList.add('is-panning');
    startX = e.pageX - el.readerStage.offsetLeft;
    startY = e.pageY - el.readerStage.offsetTop;
    scrollLeft = el.readerStage.scrollLeft;
    scrollTop = el.readerStage.scrollTop;
  });

  window.addEventListener('mouseup', () => {
    isPanning = false;
    el.readerStage.classList.remove('is-panning');
  });

  el.readerStage.addEventListener('mousemove', (e) => {
    if (!isPanning) return;
    e.preventDefault();
    const x = e.pageX - el.readerStage.offsetLeft;
    const y = e.pageY - el.readerStage.offsetTop;
    el.readerStage.scrollLeft = scrollLeft - (x - startX);
    el.readerStage.scrollTop = scrollTop - (y - startY);
  });

  // Re-fit on resize
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (!state.pdfDoc || state.zoomMode === 'custom') return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => renderCurrentSpread(), 150);
  });

  window.addEventListener('beforeunload', () => {
    if (state.currentBook) {
      navigator.sendBeacon?.(
        `/api/books/${state.currentBook.id}/progress`
      );
      saveProgressNow();
    }
  });
}

bindEvents();
loadBooks();
