import * as pdfjsLib from '/pdfjs/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';

// ================= STATE =================
const VALID_SORT_OPTIONS = [
  'recent', 'title-asc', 'title-desc', 'created-desc', 'created-asc',
  'progress-desc', 'progress-asc', 'pages-desc', 'size-desc', 'bookmarks-desc'
];
const VALID_STATUS_FILTERS = ['all', 'unread', 'reading', 'finished', 'bookmarked', 'video-pending'];
const BOOKS_PAGE_SIZE = 15;
const CURSOR_IDLE_MS = 3000;
let cursorIdleTimer = null;
let readerClockTimer = null;

function formatDigitalClock(now = new Date()) {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function updateReaderClocks() {
  const text = formatDigitalClock();
  if (el.readerClock) el.readerClock.textContent = text;
  if (el.focusClockOverlay) el.focusClockOverlay.textContent = text;
}

function startReaderClock() {
  updateReaderClocks();
  if (readerClockTimer) return;
  readerClockTimer = setInterval(updateReaderClocks, 1000);
}

function stopReaderClock() {
  if (readerClockTimer) {
    clearInterval(readerClockTimer);
    readerClockTimer = null;
  }
  if (el.focusClockOverlay) el.focusClockOverlay.classList.add('hidden');
}

const state = {
  books: [],
  visibleLimit: BOOKS_PAGE_SIZE,
  searchQuery: '',
  sortBy: localStorage.getItem('pdf_reader_sort') || 'recent',
  statusFilter: localStorage.getItem('pdf_reader_status_filter') || 'all',
  letterFilter: 'all',
  pendingDeleteId: null,
  renamingBook: null,
  videoBook: null,
  pendingAttachBookId: null,
  pendingAttachFromReader: false,

  // Active reader state
  currentBook: null,
  parts: [], // part PDF yang sudah dimuat, berurutan sesuai urutan upload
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
  showingCompletion: false,
  saveTimer: null,
  coverCache: new Map(), // bookId -> dataURL
  coverQueue: [],
  coverActive: 0,
  renderTaskLeft: null,
  renderTaskRight: null
};

// ================= DOM ELEMENTS =================
const el = {
  libraryView: document.getElementById('libraryView'),
  readerView: document.getElementById('readerView'),
  searchForm: document.getElementById('searchForm'),
  searchInput: document.getElementById('searchInput'),
  clearSearchBtn: document.getElementById('clearSearchBtn'),
  searchBtn: document.getElementById('searchBtn'),
  quickSearchDropdown: document.getElementById('quickSearchDropdown'),
  downloadAllBtn: document.getElementById('downloadAllBtn'),
  openNewEntryBtn: document.getElementById('openNewEntryBtn'),
  openUploadBtn: document.getElementById('openUploadBtn'),
  restartServerBtn: document.getElementById('restartServerBtn'),
  shutdownServerBtn: document.getElementById('shutdownServerBtn'),
  serverOffline: document.getElementById('serverOffline'),
  serverOfflineTitle: document.getElementById('serverOfflineTitle'),
  serverOfflineDesc: document.getElementById('serverOfflineDesc'),
  reconnectServerBtn: document.getElementById('reconnectServerBtn'),
  devDebugBar: document.getElementById('devDebugBar'),
  debugPort: document.getElementById('debugPort'),
  debugMysql: document.getElementById('debugMysql'),
  debugStorage: document.getElementById('debugStorage'),
  debugErrors: document.getElementById('debugErrors'),
  debugUpdatedAt: document.getElementById('debugUpdatedAt'),
  refreshDebugBtn: document.getElementById('refreshDebugBtn'),
  devDebugDetail: document.getElementById('devDebugDetail'),
  collapseNavBtn: document.getElementById('collapseNavBtn'),
  expandNavBtn: document.getElementById('expandNavBtn'),
  emptyUploadBtn: document.getElementById('emptyUploadBtn'),
  dropZone: document.getElementById('dropZone'),
  fileInput: document.getElementById('fileInput'),
  mergeUploadCheckbox: document.getElementById('mergeUploadCheckbox'),
  mergeOptionLabel: document.getElementById('mergeOptionLabel'),
  attachFileInput: document.getElementById('attachFileInput'),
  uploadProgressWrap: document.getElementById('uploadProgressWrap'),
  uploadProgressBar: document.getElementById('uploadProgressBar'),
  uploadProgressText: document.getElementById('uploadProgressText'),
  bookCountLabel: document.getElementById('bookCountLabel'),
  sortSelect: document.getElementById('sortSelect'),
  statusFilters: document.getElementById('statusFilters'),
  letterFilter: document.getElementById('letterFilter'),
  booksGrid: document.getElementById('booksGrid'),
  loadMoreWrap: document.getElementById('loadMoreWrap'),
  loadMoreInfo: document.getElementById('loadMoreInfo'),
  loadMoreBtn: document.getElementById('loadMoreBtn'),
  learningProgressCard: document.getElementById('learningProgressCard'),
  lpOverallSubtitle: document.getElementById('lpOverallSubtitle'),
  lpOverallPct: document.getElementById('lpOverallPct'),
  lpMainTrack: document.getElementById('lpMainTrack'),
  lpMainFill: document.getElementById('lpMainFill'),
  lpBooksPct: document.getElementById('lpBooksPct'),
  lpBooksValue: document.getElementById('lpBooksValue'),
  lpBooksSub: document.getElementById('lpBooksSub'),
  lpBooksFill: document.getElementById('lpBooksFill'),
  lpPagesPct: document.getElementById('lpPagesPct'),
  lpPagesValue: document.getElementById('lpPagesValue'),
  lpPagesSub: document.getElementById('lpPagesSub'),
  lpPagesFill: document.getElementById('lpPagesFill'),
  lpVideosPct: document.getElementById('lpVideosPct'),
  lpVideosValue: document.getElementById('lpVideosValue'),
  lpVideosSub: document.getElementById('lpVideosSub'),
  lpVideosFill: document.getElementById('lpVideosFill'),
  scrollTopBtn: document.getElementById('scrollTopBtn'),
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
  openPartsBtn: document.getElementById('openPartsBtn'),
  partCountBadge: document.getElementById('partCountBadge'),
  closePartsBtn: document.getElementById('closePartsBtn'),
  addPartBtn: document.getElementById('addPartBtn'),
  partsDrawer: document.getElementById('partsDrawer'),
  partsList: document.getElementById('partsList'),
  focusModeBtn: document.getElementById('focusModeBtn'),
  fullscreenBtn: document.getElementById('fullscreenBtn'),
  readerClock: document.getElementById('readerClock'),
  focusClockOverlay: document.getElementById('focusClockOverlay'),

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
  bookCompletionBanner: document.getElementById('bookCompletionBanner'),
  completionSubtitle: document.getElementById('completionSubtitle'),
  completionHomeBtn: document.getElementById('completionHomeBtn'),
  completionRestartBtn: document.getElementById('completionRestartBtn'),
  dismissCompletionBtn: document.getElementById('dismissCompletionBtn'),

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
  newEntryModal: document.getElementById('newEntryModal'),
  newEntryForm: document.getElementById('newEntryForm'),
  newEntryTitleInput: document.getElementById('newEntryTitleInput'),
  newEntryVideoInput: document.getElementById('newEntryVideoInput'),
  cancelNewEntryBtn: document.getElementById('cancelNewEntryBtn'),
  confirmNewEntryBtn: document.getElementById('confirmNewEntryBtn'),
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
  const themeClasses = AVAILABLE_THEMES.map((name) => `theme-${name}`);
  document.documentElement.classList.remove(...themeClasses);
  document.documentElement.classList.add(`theme-${activeTheme}`);
  document.body.classList.remove(...themeClasses);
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
  if (!book.last_read_at) return 0;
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

  const baseComparator = comparators[state.sortBy] || comparators.recent;
  const comparator =
    state.statusFilter === 'reading'
      ? (a, b) => {
          const pct = getBookPercent(b) - getBookPercent(a);
          if (pct !== 0) return pct;
          // Jika progress sama, buku yang terakhir dibaca tampil dulu.
          const recent = timeOf(b.last_read_at) - timeOf(a.last_read_at);
          if (recent !== 0) return recent;
          return baseComparator(a, b);
        }
      : baseComparator;

  return filtered.sort(comparator);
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

function resetLibraryPagination() {
  state.visibleLimit = BOOKS_PAGE_SIZE;
}

function updateLoadMoreUI(shown, total) {
  if (shown >= total) {
    el.loadMoreWrap.classList.add('hidden');
    return;
  }
  el.loadMoreWrap.classList.remove('hidden');
  el.loadMoreInfo.textContent = `Menampilkan ${shown} dari ${total} buku`;
  el.loadMoreBtn.textContent = `Muat lebih banyak (+${Math.min(BOOKS_PAGE_SIZE, total - shown)})`;
}

function hideQuickSearchDropdown() {
  if (el.quickSearchDropdown) el.quickSearchDropdown.classList.add('hidden');
}

function updateSearchControlsUI() {
  if (!el.clearSearchBtn) return;
  el.clearSearchBtn.classList.toggle('hidden', !el.searchInput.value.trim());
}

function renderQuickSearchDropdown() {
  if (!el.quickSearchDropdown) return;
  const q = el.searchInput.value.trim().toLowerCase();
  if (!q) {
    hideQuickSearchDropdown();
    return;
  }

  const matches = state.books
    .filter((book) => String(book.title || '').toLowerCase().includes(q))
    .slice(0, 8);

  if (matches.length === 0) {
    el.quickSearchDropdown.innerHTML = '<div class="quick-search-empty">Judul buku tidak ditemukan.</div>';
    el.quickSearchDropdown.classList.remove('hidden');
    return;
  }

  el.quickSearchDropdown.innerHTML = '';
  for (const book of matches) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'quick-search-item';
    item.setAttribute('role', 'option');
    const hasPdf = Boolean(book.filename);
    const total = Number(book.total_pages) || 0;
    const last = Number(book.last_page) || 1;
    const meta = !hasPdf
      ? 'Belum ada PDF'
      : total > 0
        ? `Hal. ${last}/${total}`
        : 'PDF';
    item.innerHTML = `
      <span class="quick-search-title">${escapeHtml(book.title)}</span>
      <span class="quick-search-meta">${meta}</span>
    `;
    item.addEventListener('click', () => {
      hideQuickSearchDropdown();
      if (hasPdf) openBookReader(book.id);
      else promptAttachPdf(book);
    });
    el.quickSearchDropdown.appendChild(item);
  }
  el.quickSearchDropdown.classList.remove('hidden');
}

function resetLibraryFilters() {
  state.searchQuery = '';
  state.statusFilter = 'all';
  state.letterFilter = 'all';
  el.searchInput.value = '';
  updateSearchControlsUI();
  hideQuickSearchDropdown();
  localStorage.setItem('pdf_reader_status_filter', state.statusFilter);
  resetLibraryPagination();
  renderBookshelf();
}

function renderLearningProgress() {
  if (!el.learningProgressCard) return;
  const totalBooks = state.books.length;
  if (totalBooks === 0) {
    el.learningProgressCard.classList.add('hidden');
    return;
  }
  el.learningProgressCard.classList.remove('hidden');

  const finishedBooks = state.books.filter(
    (b) => Boolean(b.filename) && Number(b.total_pages) > 0 && Number(b.last_page) >= Number(b.total_pages)
  ).length;
  const readingBooks = state.books.filter(
    (b) =>
      Boolean(b.last_read_at) &&
      !(Boolean(b.filename) && Number(b.total_pages) > 0 && Number(b.last_page) >= Number(b.total_pages))
  ).length;
  const booksPct = totalBooks > 0 ? Math.round((finishedBooks / totalBooks) * 100) : 0;

  const totalPages = state.books.reduce((sum, b) => sum + Math.max(0, Number(b.total_pages) || 0), 0);
  const readPages = state.books.reduce((sum, b) => {
    const t = Math.max(0, Number(b.total_pages) || 0);
    if (!t || !b.last_read_at) return sum;
    return sum + Math.min(t, Math.max(1, Number(b.last_page) || 1));
  }, 0);
  const pagesPct = totalPages > 0 ? Math.round((readPages / totalPages) * 100) : 0;

  const booksWithVideo = state.books.filter((b) => Boolean(b.video_url));
  const totalVideos = booksWithVideo.length;
  const studiedVideos = booksWithVideo.filter((b) => Boolean(b.video_studied_at)).length;
  const videosPct = totalVideos > 0 ? Math.round((studiedVideos / totalVideos) * 100) : 0;

  const activeDimensions = [booksPct];
  if (totalPages > 0) activeDimensions.push(pagesPct);
  if (totalVideos > 0) activeDimensions.push(videosPct);
  const overallPct = Math.round(activeDimensions.reduce((a, b) => a + b, 0) / activeDimensions.length);

  el.lpOverallPct.textContent = `${overallPct}%`;
  el.lpOverallSubtitle.textContent = `${finishedBooks} buku selesai • ${readPages.toLocaleString('id-ID')} hal. dibaca • ${studiedVideos} video diklik`;
  el.lpMainTrack.setAttribute('aria-valuenow', String(overallPct));
  el.lpMainFill.style.width = `${overallPct}%`;

  el.lpBooksPct.textContent = `${booksPct}%`;
  el.lpBooksValue.textContent = `${finishedBooks} / ${totalBooks} buku`;
  el.lpBooksSub.textContent =
    readingBooks > 0
      ? `${readingBooks} sedang dibaca`
      : finishedBooks === totalBooks
        ? 'Semua buku selesai!'
        : 'Siap dibaca';
  el.lpBooksFill.style.width = `${booksPct}%`;

  el.lpPagesPct.textContent = `${pagesPct}%`;
  el.lpPagesValue.textContent = `${readPages.toLocaleString('id-ID')} / ${totalPages.toLocaleString('id-ID')} hal.`;
  el.lpPagesSub.textContent =
    totalPages > 0
      ? `${Math.max(0, totalPages - readPages).toLocaleString('id-ID')} halaman tersisa`
      : 'Belum ada halaman PDF';
  el.lpPagesFill.style.width = `${pagesPct}%`;

  el.lpVideosPct.textContent = `${videosPct}%`;
  el.lpVideosValue.textContent = `${studiedVideos} / ${totalVideos} video`;
  el.lpVideosSub.textContent =
    totalVideos === 0
      ? 'Belum ada tautan video'
      : studiedVideos === totalVideos
        ? 'Semua video sudah diklik'
        : `${totalVideos - studiedVideos} video belum diklik`;
  el.lpVideosFill.style.width = `${videosPct}%`;

  el.learningProgressCard.querySelectorAll('.lp-metric').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lpFilter === state.statusFilter);
  });
}

function renderBookshelf() {
  renderLearningProgress();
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
    el.loadMoreWrap.classList.add('hidden');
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
    el.loadMoreWrap.classList.add('hidden');
    document.getElementById('resetFiltersBtn').addEventListener('click', resetLibraryFilters);
    return;
  }

  const visible = filtered.slice(0, state.visibleLimit);
  el.booksGrid.innerHTML = '';
  appendBookCards(visible);
  updateLoadMoreUI(visible.length, filtered.length);
}

function loadMoreBooks() {
  const filtered = getVisibleBooks();
  if (state.visibleLimit >= filtered.length) return;
  const previousLimit = state.visibleLimit;
  state.visibleLimit += BOOKS_PAGE_SIZE;
  const visible = filtered.slice(0, state.visibleLimit);
  appendBookCards(filtered.slice(previousLimit, visible.length));
  updateLoadMoreUI(visible.length, filtered.length);
}

let coverObserver = null;
const observedCoverCards = new WeakMap();

function getCoverObserver() {
  if (coverObserver || typeof IntersectionObserver === 'undefined') return coverObserver;
  coverObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const book = observedCoverCards.get(entry.target);
        coverObserver.unobserve(entry.target);
        if (book) enqueueBookCover(book);
      }
    },
    { rootMargin: '250px 0px' }
  );
  return coverObserver;
}

function appendBookCards(books) {
  // Buang antrean sampul untuk kartu yang sudah tidak tampil (mis. setelah ganti filter).
  state.coverQueue = state.coverQueue.filter((b) => document.getElementById(`cover-slot-${b.id}`));
  const observer = getCoverObserver();
  const fragment = document.createDocumentFragment();
  const cards = [];
  for (const book of books) {
    const card = createBookCard(book);
    fragment.appendChild(card);
    cards.push({ card, book });
  }
  el.booksGrid.appendChild(fragment);
  for (const { card, book } of cards) {
    if (!book.filename) continue;
    if (state.coverCache.has(book.id)) {
      const slot = card.querySelector(`#cover-slot-${book.id}`);
      if (slot) {
        slot.innerHTML = `<img src="${state.coverCache.get(book.id)}" alt="Sampul ${escapeHtml(book.title)}" style="width:100%;height:100%;object-fit:cover;" />`;
      }
      continue;
    }
    if (observer) {
      observedCoverCards.set(card, book);
      observer.observe(card);
    } else {
      enqueueBookCover(book);
    }
  }
}

function createBookCard(book) {
  const total = book.total_pages || 0;
  const last = book.last_page || 1;
  const pct = getBookPercent(book);
  const hasRead = Boolean(book.last_read_at);
  const hasPdf = Boolean(book.filename);
  const partCount = Number(book.part_count) || (hasPdf ? 1 : 0);
  const isFinished = hasPdf && total > 0 && last >= total && pct >= 100;
  const readLabel = !hasPdf
    ? 'Upload PDF'
    : isFinished
      ? '↺ Ulangi Baca'
      : hasRead && last > 1
        ? `Lanjutkan (Hal. ${last})`
        : 'Baca Buku';
  const readBtnClass = !hasPdf
    ? 'btn btn-primary btn-read'
    : isFinished
      ? 'btn btn-finished btn-read'
      : 'btn btn-primary btn-read';
  const readTitle = !hasPdf
    ? 'PDF belum diunggah. Klik untuk memilih 1 atau banyak file PDF sebagai part buku.'
    : isFinished
      ? 'Selesai dibaca. Klik untuk membaca ulang dari awal.'
      : '';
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
  if (!hasPdf) card.classList.add('book-card-no-pdf');

  card.innerHTML = `
    <div class="book-cover-wrap" ${hasPdf ? `data-open="${book.id}"` : `data-attach="${book.id}"`}>
      <div class="book-cover-3d" id="cover-slot-${book.id}">
        <span class="cover-placeholder">${hasPdf ? '📖' : '📝'}</span>
      </div>
      ${!hasPdf ? '<span class="cover-bookmark-badge cover-pending-badge">PDF belum ada</span>' : ''}
      ${partCount > 1 ? `<span class="cover-bookmark-badge cover-parts-badge">📄 ${partCount} Part</span>` : ''}
      ${book.bookmark_count > 0 ? `<span class="cover-bookmark-badge">🔖 ${book.bookmark_count}</span>` : ''}
    </div>
    <div class="book-info">
      <div class="book-title" title="${escapeHtml(book.title)}" ${hasPdf ? `data-open="${book.id}"` : `data-attach="${book.id}"`}>${escapeHtml(book.title)}</div>
      <div class="book-meta">${hasPdf ? `${formatBytes(book.file_size)} • ${total > 0 ? `${total} halaman` : 'PDF'}${partCount > 1 ? ` • ${partCount} part` : ''}` : 'Belum ada file PDF • bisa unggah 1 atau banyak part'}</div>
      <div class="book-progress-box">
        <div class="progress-track">
          <div class="progress-fill" style="width: ${pct}%"></div>
        </div>
        <div class="progress-text">
          <span>${total > 0 ? (hasRead ? `Hal. ${last} / ${total}` : `0 / ${total}`) : hasPdf ? (hasRead ? `Hal. ${last}` : 'Belum dibaca') : 'Menunggu PDF'}</span>
          <span class="progress-pct-group">
            <span>${pct}%</span>
            ${hasPdf && hasRead ? `<button type="button" class="btn-reset-mini" data-reset-progress="${book.id}" title="Reset progres baca ke 0%">↺ 0%</button>` : ''}
          </span>
        </div>
        <div class="book-meta">${formatRelativeDate(book.last_read_at)}</div>
      </div>
      ${videoHtml}
      <div class="book-card-actions">
        ${hasPdf
          ? `<button class="${readBtnClass}" data-open="${book.id}"${readTitle ? ` title="${readTitle}"` : ''}>${readLabel}</button>`
          : `<button class="btn btn-primary btn-read" data-attach="${book.id}" title="${escapeHtml(readTitle)}">${readLabel}</button>`}
        <button class="btn-part-icon" data-add-part="${book.id}" title="${hasPdf ? 'Tambah part PDF (urutan paling akhir)' : 'Tambah 1 atau banyak part PDF ke buku ini'}">＋📄</button>
        <button class="btn-rename-icon" data-rename="${book.id}" title="Ubah judul">✏️</button>
        <button class="btn-delete-icon" data-delete="${book.id}" title="Hapus entri">🗑️</button>
      </div>
    </div>
  `;

  card.querySelectorAll(`[data-open="${book.id}"]`).forEach((node) => {
    node.addEventListener('click', () => openBookReader(book.id, { restart: isFinished }));
  });

  card.querySelectorAll(`[data-attach="${book.id}"]`).forEach((node) => {
    node.addEventListener('click', (e) => {
      e.stopPropagation();
      promptAttachPdf(book);
    });
  });

  card.querySelector(`[data-add-part="${book.id}"]`).addEventListener('click', (e) => {
    e.stopPropagation();
    promptAttachPdf(book);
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

  const resetBtn = card.querySelector(`[data-reset-progress="${book.id}"]`);
  if (resetBtn) {
    resetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      resetBookProgress(book, resetBtn);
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

  return card;
}

async function resetBookProgress(book, btn) {
  if (!book) return;
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`/api/books/${book.id}/reset-progress`, {
      method: 'POST'
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal mereset progres buku.');
    const idx = state.books.findIndex((b) => b.id === book.id);
    if (idx !== -1 && data.book) {
      state.books[idx] = data.book;
    }
    renderBookshelf();
    showToast(`Progres "${book.title}" direset ke 0%.`);
  } catch (err) {
    showToast(err.message, true);
    if (btn) btn.disabled = false;
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function enqueueBookCover(book) {
  if (!book.filename || state.coverCache.has(book.id)) return;
  if (state.coverQueue.some((b) => b.id === book.id)) return;
  state.coverQueue.push(book);
  processCoverQueue();
}

function processCoverQueue() {
  while (state.coverActive < 4 && state.coverQueue.length > 0) {
    const book = state.coverQueue.shift();
    state.coverActive++;
    renderBookCover(book).finally(() => {
      state.coverActive--;
      processCoverQueue();
    });
  }
}

async function renderBookCover(book) {
  const slot = document.getElementById(`cover-slot-${book.id}`);
  if (!slot) return;
  if (!book.filename) return;

  if (state.coverCache.has(book.id)) {
    slot.innerHTML = `<img src="${state.coverCache.get(book.id)}" alt="Sampul ${escapeHtml(book.title)}" style="width:100%;height:100%;object-fit:cover;" />`;
    return;
  }

  try {
    const loadingTask = pdfjsLib.getDocument({
      url: `/uploads/${encodeURIComponent(book.filename)}`,
      cMapUrl: '/cmaps/',
      cMapPacked: true,
      disableAutoFetch: true,
      rangeChunkSize: 65536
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
function setUploadButtonsDisabled(disabled) {
  el.openUploadBtn.disabled = disabled;
  el.emptyUploadBtn.disabled = disabled;
  if (el.openNewEntryBtn) el.openNewEntryBtn.disabled = disabled;
  if (el.addPartBtn) el.addPartBtn.disabled = disabled;
  if (el.restartServerBtn) el.restartServerBtn.disabled = disabled;
  if (el.shutdownServerBtn) el.shutdownServerBtn.disabled = disabled;
}

function resetUploadUI() {
  setActionLoading(null);
  el.uploadProgressWrap.classList.add('hidden');
  el.uploadProgressBar.style.width = '0%';
  el.fileInput.value = '';
  el.attachFileInput.value = '';
  setUploadButtonsDisabled(false);
}

async function getPdfPageCount(file) {
  try {
    const buffer = await file.arrayBuffer();
    const task = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
    const doc = await task.promise;
    const count = doc.numPages;
    await doc.destroy();
    return count;
  } catch {
    return 0;
  }
}

function uploadPdfWithProgress(file, url, { index = 1, total = 1, extraFields = null } = {}) {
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
    if (extraFields) {
      for (const [key, value] of Object.entries(extraFields)) {
        formData.append(key, String(value));
      }
    }

    el.uploadProgressWrap.classList.remove('hidden');
    el.uploadProgressBar.style.width = '0%';
    el.uploadProgressText.textContent = `Mengunggah ${labelPrefix}${file.name}...`;

    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);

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
          resolve({ ok: true, data, file });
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

  const merge = Boolean(el.mergeUploadCheckbox?.checked) && files.length > 1;
  let success = 0;
  let failed = 0;
  let mergedBookId = null;
  let mergedTitle = '';

  setUploadButtonsDisabled(true);
  setActionLoading(
    files.length > 1 ? `Mengunggah ${files.length} PDF...` : `Mengunggah ${files[0].name}...`,
    merge
      ? 'Beberapa PDF digabung menjadi 1 buku sesuai urutan upload'
      : 'File sedang dikirim dan disimpan ke storage'
  );

  try {
    // Upload berurutan (await per file) agar urutan part persis mengikuti urutan upload.
    for (let i = 0; i < files.length; i++) {
      const totalPages = await getPdfPageCount(files[i]);
      const url = merge && mergedBookId ? `/api/books/${mergedBookId}/parts` : '/api/books/upload';
      const result = await uploadPdfWithProgress(files[i], url, {
        index: i + 1,
        total: files.length,
        extraFields: { total_pages: totalPages }
      });

      if (result.ok) {
        success++;
        if (merge && !mergedBookId) {
          mergedBookId = result.data?.book?.id;
          mergedTitle = result.data?.book?.title || '';
        }
        if (!merge && files.length === 1) {
          showToast(`"${result.data?.book?.title || files[i].name}" berhasil ditambahkan!`);
        }
      } else if (!result.skipped) {
        failed++;
      }
    }

    if (success > 0) {
      setActionLoading('Menyimpan ke rak buku...', 'Memperbarui daftar buku');
      await loadBooks();
      if (merge) {
        showToast(`"${mergedTitle}" berhasil dibuat dengan ${success} part sesuai urutan upload.`);
      }
    }
  } finally {
    resetUploadUI();
  }

  if (files.length > 1 && !merge) {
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

function openNewEntryModal() {
  el.newEntryTitleInput.value = '';
  el.newEntryVideoInput.value = '';
  el.newEntryModal.classList.remove('hidden');
  el.newEntryTitleInput.focus();
}

function closeNewEntryModal() {
  el.newEntryModal.classList.add('hidden');
}

async function executeNewEntry(e) {
  e.preventDefault();
  const title = el.newEntryTitleInput.value.trim();
  if (!title) {
    showToast('Judul buku tidak boleh kosong.', true);
    el.newEntryTitleInput.focus();
    return;
  }

  const videoUrl = el.newEntryVideoInput.value.trim() || null;
  if (videoUrl) {
    try {
      const parsed = new URL(videoUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error();
    } catch {
      showToast('Gunakan tautan video http:// atau https:// yang valid.', true);
      el.newEntryVideoInput.focus();
      return;
    }
  }

  el.confirmNewEntryBtn.disabled = true;
  try {
    const res = await fetch('/api/books', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, video_url: videoUrl })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menambah entri buku.');

    closeNewEntryModal();
    showToast(`"${data.book.title}" berhasil ditambahkan. PDF bisa diunggah menyusul.`);
    await loadBooks();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    el.confirmNewEntryBtn.disabled = false;
  }
}

function promptAttachPdf(book, { fromReader = false } = {}) {
  state.pendingAttachBookId = book.id;
  state.pendingAttachFromReader = fromReader;
  el.attachFileInput.value = '';
  el.attachFileInput.click();
}

async function uploadAttachPdf(fileList) {
  const bookId = state.pendingAttachBookId;
  const fromReader = state.pendingAttachFromReader;
  state.pendingAttachBookId = null;
  state.pendingAttachFromReader = false;

  const files = Array.from(fileList || []).filter(Boolean);
  if (!files.length || !bookId) return;

  setUploadButtonsDisabled(true);
  setActionLoading(
    `Mengunggah ${files.length} part PDF...`,
    'Part baru ditambahkan di urutan paling akhir'
  );

  let success = 0;
  try {
    for (let i = 0; i < files.length; i++) {
      const totalPages = await getPdfPageCount(files[i]);
      const result = await uploadPdfWithProgress(files[i], `/api/books/${bookId}/parts`, {
        index: i + 1,
        total: files.length,
        extraFields: { total_pages: totalPages }
      });
      if (result.ok) success++;
    }

    if (success > 0) {
      state.coverCache.delete(bookId);
      showToast(`${success} part berhasil ditambahkan di urutan akhir.`);
      if (fromReader && state.currentBook && state.currentBook.id === bookId) {
        await reloadReaderParts();
      }
      await loadBooks();
    }
  } finally {
    resetUploadUI();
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
function hasLoadedPdf() {
  return state.parts.length > 0 && state.parts.some((part) => part.doc);
}

// Terjemahkan nomor halaman global (gabungan semua part) ke part & halaman lokal.
function getPageHandle(globalPage) {
  for (const part of state.parts) {
    if (globalPage >= part.startPage && globalPage <= part.endPage) {
      return { doc: part.doc, localPage: globalPage - part.startPage + 1, part };
    }
  }
  const first = state.parts[0];
  return first && first.doc ? { doc: first.doc, localPage: 1, part: first } : null;
}

async function destroyLoadedParts() {
  for (const part of state.parts) {
    try {
      if (part.doc) await part.doc.destroy();
    } catch (_) {
      // ignore
    }
  }
  state.parts = [];
}

async function loadBookParts(partsMeta) {
  await destroyLoadedParts();
  let cursor = 1;
  try {
    for (const meta of partsMeta || []) {
      const loadingTask = pdfjsLib.getDocument({
        url: `/uploads/${encodeURIComponent(meta.filename)}`,
        cMapUrl: '/cmaps/',
        cMapPacked: true,
        disableAutoFetch: true,
        rangeChunkSize: 65536
      });
      const doc = await loadingTask.promise;
      const numPages = doc.numPages;
      state.parts.push({
        ...meta,
        doc,
        numPages,
        startPage: cursor,
        endPage: cursor + numPages - 1
      });
      cursor += numPages;
    }
    state.totalPages = Math.max(1, cursor - 1);
    el.pageSlider.max = state.totalPages;
    el.pageJumpInput.max = state.totalPages;
    el.totalPagesLabel.textContent = `/ ${state.totalPages}`;
  } catch (err) {
    await destroyLoadedParts();
    throw err;
  }
}

function updatePartBadge() {
  el.partCountBadge.textContent = state.parts.length;
}

function renderPartsList() {
  updatePartBadge();
  el.partsList.innerHTML = '';

  state.parts.forEach((part, idx) => {
    const isCurrent = state.currentPage >= part.startPage && state.currentPage <= part.endPage;
    const li = document.createElement('li');
    li.className = `part-item${isCurrent ? ' is-current' : ''}`;
    li.innerHTML = `
      <div class="part-item-info" title="Lompat ke halaman ${part.startPage}">
        <div class="part-item-title">Bagian ${idx + 1}${isCurrent ? ' • sedang dibaca' : ''}</div>
        <div class="part-item-name">${escapeHtml(part.original_name || part.filename)}</div>
        <div class="part-item-meta">Hal. ${part.startPage}–${part.endPage} (${part.numPages} halaman) • ${formatBytes(part.file_size)}</div>
      </div>
      <div class="part-item-actions">
        <div class="part-order-btns">
          <button type="button" class="part-mini-btn" data-part-up="${part.id}" title="Naikkan urutan" ${idx === 0 ? 'disabled' : ''}>▲</button>
          <button type="button" class="part-mini-btn" data-part-down="${part.id}" title="Turunkan urutan" ${idx === state.parts.length - 1 ? 'disabled' : ''}>▼</button>
        </div>
        <button type="button" class="part-remove-btn" data-part-del="${part.id}" title="Hapus part ini">✕</button>
      </div>
    `;

    li.querySelector('.part-item-info').addEventListener('click', () => goToPage(part.startPage));
    const upBtn = li.querySelector(`[data-part-up="${part.id}"]`);
    const downBtn = li.querySelector(`[data-part-down="${part.id}"]`);
    if (upBtn) upBtn.addEventListener('click', () => movePart(idx, -1));
    if (downBtn) downBtn.addEventListener('click', () => movePart(idx, 1));
    li.querySelector(`[data-part-del="${part.id}"]`).addEventListener('click', () => removePart(part, idx));
    el.partsList.appendChild(li);
  });
}

async function reloadReaderParts() {
  if (!state.currentBook) return;
  const bookId = state.currentBook.id;
  const res = await fetch(`/api/books/${bookId}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Gagal memuat ulang part buku.');

  await loadBookParts(data.parts || []);
  state.currentBook = data.book;
  state.bookmarks = data.bookmarks || [];
  state.currentPage = Math.min(Math.max(1, state.currentPage), state.totalPages);
  el.readerBookTitle.textContent = data.book.title;
  state.coverCache.delete(bookId);
  renderBookmarksList();
  renderPartsList();
  await renderCurrentSpread();
  scheduleSaveProgress();
}

async function movePart(index, delta) {
  if (!state.currentBook || state.isRendering) return;
  const target = index + delta;
  if (target < 0 || target >= state.parts.length) return;

  const partIds = state.parts.map((p) => p.id);
  [partIds[index], partIds[target]] = [partIds[target], partIds[index]];

  setActionLoading('Mengubah urutan part...', 'Penanda halaman ikut disesuaikan');
  try {
    const res = await fetch(`/api/books/${state.currentBook.id}/parts/order`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ part_ids: partIds })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal mengubah urutan part.');
    await reloadReaderParts();
    showToast('Urutan part berhasil diperbarui.');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    setActionLoading(null);
  }
}

async function removePart(part, index) {
  if (!state.currentBook || state.isRendering) return;
  const ok = window.confirm(
    `Hapus Bagian ${index + 1} (${part.original_name || part.filename}) beserta file PDF-nya dari buku ini?`
  );
  if (!ok) return;

  setActionLoading('Menghapus part...', 'Memperbarui halaman dan penanda baca');
  try {
    const res = await fetch(`/api/books/${state.currentBook.id}/parts/${part.id}`, {
      method: 'DELETE'
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menghapus part.');

    if (!data.parts || data.parts.length === 0) {
      state.currentBook = null;
      await destroyLoadedParts();
      await closeReader();
      showToast('Part terakhir dihapus. Buku kembali menjadi entri tanpa PDF.');
      return;
    }

    await reloadReaderParts();
    showToast('Part berhasil dihapus.');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    setActionLoading(null);
  }
}

function clearReaderCursorIdle() {
  if (cursorIdleTimer) {
    clearTimeout(cursorIdleTimer);
    cursorIdleTimer = null;
  }
  el.readerView.classList.remove('hide-cursor');
}

function resetReaderCursorIdle() {
  clearReaderCursorIdle();
  if (el.readerView.classList.contains('hidden')) return;
  cursorIdleTimer = setTimeout(() => {
    if (!el.readerView.classList.contains('hidden')) {
      el.readerView.classList.add('hide-cursor');
    }
  }, CURSOR_IDLE_MS);
}

async function openBookReader(bookId, { restart = false } = {}) {
  el.libraryView.classList.add('hidden');
  el.readerView.classList.remove('hidden');
  startReaderClock();
  resetReaderCursorIdle();
  el.readerLoading.classList.remove('hidden');
  el.bookmarksDrawer.classList.add('hidden');
  el.partsDrawer.classList.add('hidden');

  try {
    const res = await fetch(`/api/books/${bookId}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal membuka buku.');

    if (!data.book.filename || !(data.parts || []).length) {
      showToast('Buku ini belum memiliki file PDF. Upload PDF terlebih dahulu.', true);
      closeReader();
      return;
    }

    state.currentBook = data.book;
    state.bookmarks = data.bookmarks || [];
    state.viewMode = data.book.view_mode || 'landscape';
    state.zoomMode = data.book.zoom_mode || 'fit-screen';
    state.zoomLevel = Number(data.book.zoom_level) || 1.0;
    state.currentPage = restart ? 1 : Math.max(1, Number(data.book.last_page) || 1);
    hideCompletionScreen();

    el.readerBookTitle.textContent = data.book.title;
    updateModeButtons();
    updateZoomButtons();
    renderBookmarksList();

    await loadBookParts(data.parts);
    if (!hasLoadedPdf()) {
      throw new Error('Gagal memuat file PDF buku.');
    }

    if (state.currentPage > state.totalPages) {
      state.currentPage = state.totalPages;
    }

    renderPartsList();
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
  stopReaderClock();
  clearReaderCursorIdle();
  if (state.isFocusMode) {
    setFocusMode(false, false);
  }
  if (state.currentBook) {
    await saveProgressNow();
  }
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
  await destroyLoadedParts();
  state.currentBook = null;
  hideCompletionScreen();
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
  const handle = pageNumber ? getPageHandle(pageNumber) : null;
  if (!handle) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }

  const page = await handle.doc.getPage(handle.localPage);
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
  if (!hasLoadedPdf() || state.isRendering) return;
  state.isRendering = true;

  try {
    const { leftPage, rightPage } = getSpreadPages();
    const refPageNum = leftPage || rightPage || 1;
    const refHandle = getPageHandle(refPageNum);
    const refPage = await refHandle.doc.getPage(refHandle.localPage);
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
    renderPartsList();
    updatePanState();
  } finally {
    state.isRendering = false;
  }
}

function showCompletionScreen() {
  if (!hasLoadedPdf()) return;
  state.showingCompletion = true;
  const title = state.currentBook?.title || 'buku ini';
  el.completionSubtitle.textContent = `Anda telah menyelesaikan "${title}" (${state.totalPages} halaman).`;

  // Paksa keluar fullscreen saat popup selesai muncul untuk mencegah bug state/render
  // saat kembali ke halaman utama dari mode fullscreen.
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }

  el.bookCompletionBanner.classList.remove('hidden');
  el.nextPageBtn.disabled = true;
}

function hideCompletionScreen() {
  state.showingCompletion = false;
  el.bookCompletionBanner.classList.add('hidden');
  if (hasLoadedPdf()) {
    el.nextPageBtn.disabled = false;
  }
}

function updateReaderControlsUI(leftPage, rightPage) {
  const activePage = state.viewMode === 'landscape' ? (leftPage || 1) : state.currentPage;
  const pageStep = state.viewMode === 'landscape' ? '2' : '1';
  el.pageSlider.step = pageStep;
  el.pageJumpInput.step = pageStep;
  el.pageSlider.value = activePage;
  el.pageJumpInput.value = activePage;
  el.bookmarkCurrentPageNum.textContent = state.currentPage;

  const progressPage = state.viewMode === 'landscape' ? (rightPage || leftPage || 1) : state.currentPage;
  const pct = state.totalPages > 0 ? Math.min(100, Math.round((progressPage / state.totalPages) * 100)) : 0;
  el.progressPercentLabel.textContent = `${pct}% dibaca`;
  if (state.viewMode === 'landscape' && leftPage && rightPage) {
    el.lastSavedPageLabel.textContent = `Penanda baca: Hal. ${leftPage}–${rightPage} dari ${state.totalPages}`;
  } else {
    el.lastSavedPageLabel.textContent = `Penanda baca: Hal. ${state.currentPage} dari ${state.totalPages}`;
  }

  // Prev / Next button states (next stays enabled on last page to open completion screen)
  if (state.viewMode === 'portrait') {
    el.prevPageBtn.disabled = state.currentPage <= 1;
  } else {
    el.prevPageBtn.disabled = (leftPage || 1) <= 1;
  }
  el.nextPageBtn.disabled = state.showingCompletion;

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
  if (!hasLoadedPdf() || state.isFlipping || state.isRendering) return;

  if (state.showingCompletion) {
    if (direction === 'prev') hideCompletionScreen();
    return;
  }

  let nextTarget = state.currentPage;
  if (direction === 'next') {
    if (state.viewMode === 'landscape') {
      const { leftPage } = getSpreadPages();
      if (leftPage + 2 > state.totalPages) {
        showCompletionScreen();
        return;
      }
      nextTarget = leftPage + 2;
    } else {
      if (state.currentPage >= state.totalPages) {
        showCompletionScreen();
        return;
      }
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

  // Snapshot current page onto flip front and show overlay BEFORE re-rendering underneath
  // so the old page never flashes to the new page before the flip starts.
  const isPortrait = state.viewMode === 'portrait';
  const frontSource = isPortrait
    ? el.rightCanvas
    : (direction === 'next' ? el.rightCanvas : el.leftCanvas);
  copyCanvasSnapshot(frontSource, el.flipFrontCanvas);

  el.flipCard.className = 'flip-card';
  el.flipCard.classList.add(direction === 'next' ? 'from-right' : 'from-left');
  el.flipOverlay.classList.remove('hidden');

  state.currentPage = nextTarget;
  await renderCurrentSpread();

  // Snapshot destination page onto flip back (landscape uses back face; portrait keeps clean paper back)
  if (!isPortrait) {
    const backSource = direction === 'next' ? el.leftCanvas : el.rightCanvas;
    copyCanvasSnapshot(backSource, el.flipBackCanvas);
  } else {
    el.flipBackCanvas.width = el.flipFrontCanvas.width;
    el.flipBackCanvas.height = el.flipFrontCanvas.height;
    el.flipBackCanvas.getContext('2d').clearRect(0, 0, el.flipBackCanvas.width, el.flipBackCanvas.height);
  }

  // Force reflow on next frame before starting CSS 3D flip
  void el.flipCard.offsetWidth;
  requestAnimationFrame(() => {
    el.flipCard.classList.add(direction === 'next' ? 'flip-next-active' : 'flip-prev-active');
  });

  let finished = false;
  const finishFlip = () => {
    if (finished) return;
    finished = true;
    el.flipOverlay.classList.add('hidden');
    el.flipCard.className = 'flip-card';
    state.isFlipping = false;
  };
  el.flipCard.addEventListener('transitionend', finishFlip, { once: true });
  setTimeout(finishFlip, 720);

  scheduleSaveProgress();
}

async function goToPage(pageNum) {
  if (!hasLoadedPdf()) return;
  hideCompletionScreen();
  const clamped = Math.min(state.totalPages, Math.max(1, Number(pageNum) || 1));
  if (clamped === state.currentPage) return;
  state.currentPage = clamped;
  await renderCurrentSpread();
  scheduleSaveProgress();
}

async function restartFromFirstPage() {
  if (!hasLoadedPdf()) return;
  hideCompletionScreen();
  if (state.currentPage === 1) {
    await renderCurrentSpread();
  } else {
    await goToPage(1);
  }
  scheduleSaveProgress(true);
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

  if (rerender && hasLoadedPdf() && state.zoomMode !== 'custom') {
    await renderCurrentSpread();
  }
}

async function adjustZoom(delta) {
  if (!hasLoadedPdf()) return;
  const refHandle = getPageHandle(state.currentPage);
  const refPage = await refHandle.doc.getPage(refHandle.localPage);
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
  const { leftPage, rightPage } = getSpreadPages();
  const effectiveLastPage = state.viewMode === 'landscape'
    ? Math.min(state.totalPages, rightPage || leftPage || state.currentPage)
    : state.currentPage;
  try {
    const res = await fetch(`/api/books/${state.currentBook.id}/progress`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        last_page: effectiveLastPage,
        total_pages: state.totalPages,
        part_page_counts: state.parts.map((part) => ({ id: part.id, num_pages: part.numPages })),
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

// ================= NAVBAR COLLAPSE =================
function setNavCollapsed(collapsed) {
  const isCollapsed = Boolean(collapsed);
  document.documentElement.classList.toggle('nav-collapsed', isCollapsed);
  try {
    localStorage.setItem('pdf_reader_nav_collapsed', isCollapsed ? '1' : '0');
  } catch (_) {
    // Abaikan jika localStorage tidak tersedia.
  }
  if (el.collapseNavBtn) el.collapseNavBtn.setAttribute('aria-expanded', String(!isCollapsed));
  if (el.expandNavBtn) el.expandNavBtn.setAttribute('aria-expanded', String(!isCollapsed));
}

// ================= DEBUG (DEV BAR) =================
async function refreshDebugInfo() {
  if (!el.devDebugBar) return;
  try {
    const res = await fetch('/api/debug', { cache: 'no-store' });
    if (res.status === 404) {
      el.devDebugBar.classList.add('hidden');
      el.devDebugDetail.classList.add('hidden');
      return;
    }
    const data = await res.json();
    if (!data.enabled) {
      el.devDebugBar.classList.add('hidden');
      return;
    }

    el.devDebugBar.classList.remove('hidden');
    const port = data.server?.httpsEnabled ? data.server.httpsPort : data.server?.port;
    el.debugPort.textContent = `Port: ${data.server?.host || '-'}:${port ?? '-'}`;
    el.debugPort.className = `debug-pill ${data.server?.listening ? 'ok' : 'bad'}`;

    if (data.mysql?.ok) {
      el.debugMysql.textContent = `MySQL: OK (${data.mysql.latencyMs}ms)`;
      el.debugMysql.className = 'debug-pill ok';
      el.debugMysql.title = `${data.mysql.database || ''} ${data.mysql.version || ''}`.trim();
    } else {
      el.debugMysql.textContent = `MySQL: ERROR`;
      el.debugMysql.className = 'debug-pill bad';
      el.debugMysql.title = data.mysql?.error?.message || 'Tidak terhubung';
    }

    const st = data.storage || {};
    el.debugStorage.textContent = `Storage: ${st.driver || '-'}`;
    el.debugStorage.className = 'debug-pill';
    el.debugStorage.title = st.description || '';

    const errCount = (data.recentErrors || []).length;
    el.debugErrors.textContent = `Error: ${errCount}`;
    el.debugErrors.className = `debug-pill ${errCount > 0 ? 'warn' : 'ok'}`;
    el.debugErrors.title = errCount > 0
      ? (data.recentErrors[0]?.message || 'Ada error')
      : 'Tidak ada error tercatat';

    const t = new Date();
    el.debugUpdatedAt.textContent = `update ${t.toLocaleTimeString('id-ID')}`;

    const lastErr = (data.recentErrors && data.recentErrors[0])
      ? `Last error: ${data.recentErrors[0].time} — ${data.recentErrors[0].message}`
      : 'Last error: -';
    el.devDebugDetail.textContent = `${lastErr} | DB: ${data.config?.DB_HOST}:${data.config?.DB_PORT}/${data.config?.DB_NAME} | PID ${data.app?.pid} | uptime ${data.app?.uptimeSec}s`;
    el.devDebugDetail.classList.remove('hidden');
  } catch {
    // Saat server mati/restart, biarkan saja.
  }
}

function swalConfirm({ title, text, confirmText = 'Ya', cancelText = 'Batal', icon = 'warning', confirmColor = '#d33' }) {
  if (window.Swal && typeof window.Swal.fire === 'function') {
    return window.Swal.fire({
      title,
      text,
      icon,
      showCancelButton: true,
      confirmButtonText: confirmText,
      cancelButtonText: cancelText,
      confirmButtonColor: confirmColor,
      reverseButtons: true,
      background: getComputedStyle(document.body).getPropertyValue('--bg-surface').trim() || undefined,
      color: getComputedStyle(document.body).getPropertyValue('--text-primary').trim() || undefined
    }).then((r) => r.isConfirmed);
  }
  return Promise.resolve(window.confirm(`${title}\n\n${text || ''}`));
}

function swalInfo({ title, text, icon = 'info' }) {
  if (window.Swal && typeof window.Swal.fire === 'function') {
    return window.Swal.fire({ title, text, icon, confirmButtonText: 'OK' });
  }
  window.alert(`${title}\n\n${text || ''}`);
  return Promise.resolve();
}

// ================= SERVER CONTROL =================
function showServerOffline({ restarting = false } = {}) {
  el.serverOfflineTitle.textContent = restarting ? 'Server sedang di-restart...' : 'Server dimatikan';
  el.serverOfflineDesc.innerHTML = restarting
    ? 'Menunggu server menyala kembali di port yang sama...'
    : 'Port telah dikosongkan. Jalankan <code>npm start</code> atau klik tombol di bawah jika server sudah dinyalakan kembali.';
  el.reconnectServerBtn.classList.toggle('hidden', restarting);
  el.serverOffline.classList.remove('hidden');
}

async function waitForServer(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (res.ok) return true;
    } catch (_) {
      // Server belum siap, coba lagi.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

async function restartServer() {
  const ok = await swalConfirm({
    title: 'Restart server?',
    text: 'Port akan dikosongkan lalu server dijalankan ulang. Halaman akan dimuat ulang setelah server siap.',
    confirmText: 'Ya, restart',
    icon: 'question',
    confirmColor: '#3085d6'
  });
  if (!ok) return;

  setUploadButtonsDisabled(true);
  if (window.Swal?.fire) {
    window.Swal.fire({
      title: 'Me-restart server...',
      text: 'Menutup koneksi lalu menjalankan ulang server',
      allowOutsideClick: false,
      allowEscapeKey: false,
      didOpen: () => window.Swal.showLoading()
    });
  } else {
    setActionLoading('Me-restart server...', 'Menutup koneksi lalu menjalankan ulang server');
  }

  try {
    await fetch('/api/server/restart', { method: 'POST' });
  } catch (_) {
    // Wajar bila koneksi terputus saat server menutup port.
  }

  showServerOffline({ restarting: true });
  const online = await waitForServer(25000);
  if (online) {
    window.location.reload();
    return;
  }

  if (window.Swal?.close) window.Swal.close();
  setActionLoading(null);
  setUploadButtonsDisabled(false);
  el.serverOfflineTitle.textContent = 'Server belum merespon';
  el.serverOfflineDesc.textContent = 'Restart otomatis mungkin gagal. Jalankan npm start secara manual lalu klik tombol sambungkan ulang.';
  el.reconnectServerBtn.classList.remove('hidden');
  await swalInfo({ title: 'Server belum merespon', text: 'Jalankan npm start secara manual lalu klik Sambungkan Ulang.', icon: 'error' });
}

async function shutdownServer() {
  const ok = await swalConfirm({
    title: 'Matikan server?',
    text: 'Server akan berhenti dan port dikosongkan. Aplikasi tidak bisa diakses sampai server dinyalakan kembali.',
    confirmText: 'Ya, matikan',
    icon: 'warning',
    confirmColor: '#d33'
  });
  if (!ok) return;

  setUploadButtonsDisabled(true);
  if (window.Swal?.fire) {
    window.Swal.fire({
      title: 'Mematikan server...',
      text: 'Melepaskan port',
      allowOutsideClick: false,
      allowEscapeKey: false,
      didOpen: () => window.Swal.showLoading()
    });
  } else {
    setActionLoading('Mematikan server...', 'Melepaskan port');
  }

  try {
    const res = await fetch('/api/server/shutdown', { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Gagal mematikan server.');
    }
  } catch (err) {
    if (!(err instanceof TypeError)) {
      if (window.Swal?.close) window.Swal.close();
      setActionLoading(null);
      setUploadButtonsDisabled(false);
      await swalInfo({ title: 'Gagal mematikan server', text: err.message, icon: 'error' });
      return;
    }
    // TypeError berarti koneksi putus karena server sudah menutup port.
  }

  if (window.Swal?.close) window.Swal.close();
  setActionLoading(null);
  showServerOffline({ restarting: false });
  await swalInfo({ title: 'Server dimatikan', text: 'Port sudah dikosongkan. Jalankan npm start untuk menyalakan lagi.', icon: 'success' });
}

// ================= EVENT LISTENERS =================
function bindEvents() {
  applyTheme(state.theme);
  if (!VALID_SORT_OPTIONS.includes(state.sortBy)) state.sortBy = 'recent';
  if (!VALID_STATUS_FILTERS.includes(state.statusFilter)) state.statusFilter = 'all';

  el.loadMoreBtn.addEventListener('click', loadMoreBooks);
  el.restartServerBtn.addEventListener('click', restartServer);
  el.shutdownServerBtn.addEventListener('click', shutdownServer);
  el.reconnectServerBtn.addEventListener('click', async () => {
    if (await waitForServer(3000)) window.location.reload();
    else showToast('Server belum menyala. Jalankan npm start terlebih dahulu.', true);
  });
  if (el.refreshDebugBtn) {
    el.refreshDebugBtn.addEventListener('click', refreshDebugInfo);
  }
  if (el.collapseNavBtn) {
    el.collapseNavBtn.addEventListener('click', () => setNavCollapsed(true));
  }
  if (el.expandNavBtn) {
    el.expandNavBtn.addEventListener('click', () => setNavCollapsed(false));
  }
  setNavCollapsed(document.documentElement.classList.contains('nav-collapsed'));

  el.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    updateSearchControlsUI();
    resetLibraryPagination();
    renderBookshelf();
    renderQuickSearchDropdown();
  });

  el.searchInput.addEventListener('focus', () => {
    if (el.searchInput.value.trim()) renderQuickSearchDropdown();
  });

  el.searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      hideQuickSearchDropdown();
      el.searchInput.blur();
    }
  });

  if (el.clearSearchBtn) {
    el.clearSearchBtn.addEventListener('click', () => {
      el.searchInput.value = '';
      state.searchQuery = '';
      updateSearchControlsUI();
      hideQuickSearchDropdown();
      resetLibraryPagination();
      renderBookshelf();
      el.searchInput.focus();
    });
  }

  if (el.searchForm) {
    el.searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      state.searchQuery = el.searchInput.value;
      updateSearchControlsUI();
      resetLibraryPagination();
      renderBookshelf();
      renderQuickSearchDropdown();
      if (el.booksGrid && state.searchQuery.trim()) {
        el.booksGrid.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  }

  document.addEventListener('click', (e) => {
    if (el.searchForm && !el.searchForm.contains(e.target)) {
      hideQuickSearchDropdown();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (el.libraryView.classList.contains('hidden')) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.key === '/' && !e.ctrlKey && !e.metaKey) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
      e.preventDefault();
      if (document.documentElement.classList.contains('nav-collapsed')) {
        setNavCollapsed(false);
      }
      el.searchInput.focus();
      el.searchInput.select();
    }
  });

  ['mousemove', 'mousedown', 'pointerdown', 'wheel', 'touchstart'].forEach((evt) => {
    el.readerView.addEventListener(evt, resetReaderCursorIdle, { passive: true });
  });
  el.readerView.addEventListener('mouseleave', clearReaderCursorIdle);

  el.sortSelect.addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    localStorage.setItem('pdf_reader_sort', state.sortBy);
    resetLibraryPagination();
    renderBookshelf();
  });

  el.statusFilters.addEventListener('click', (e) => {
    const chip = e.target.closest('.filter-chip');
    if (!chip) return;
    state.statusFilter = chip.dataset.filter;
    localStorage.setItem('pdf_reader_status_filter', state.statusFilter);
    resetLibraryPagination();
    renderBookshelf();
  });

  if (el.learningProgressCard) {
    el.learningProgressCard.addEventListener('click', (e) => {
      const metric = e.target.closest('.lp-metric[data-lp-filter]');
      if (!metric) return;
      const targetFilter = metric.dataset.lpFilter;
      state.statusFilter = state.statusFilter === targetFilter ? 'all' : targetFilter;
      localStorage.setItem('pdf_reader_status_filter', state.statusFilter);
      resetLibraryPagination();
      renderBookshelf();
    });
  }

  if (el.scrollTopBtn) {
    const updateScrollTopBtn = () => {
      const show = !el.libraryView.classList.contains('hidden') && window.scrollY > 360;
      el.scrollTopBtn.classList.toggle('hidden', !show);
    };
    window.addEventListener('scroll', updateScrollTopBtn, { passive: true });
    el.scrollTopBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  el.letterFilter.addEventListener('click', (e) => {
    const chip = e.target.closest('.letter-chip');
    if (!chip) return;
    const letter = chip.dataset.letter;
    state.letterFilter = letter !== 'all' && state.letterFilter === letter ? 'all' : letter;
    resetLibraryPagination();
    renderBookshelf();
  });

  if (el.downloadAllBtn) {
    el.downloadAllBtn.addEventListener('click', () => {
      if (!state.books.length) {
        showToast('Belum ada buku untuk didownload.', true);
        return;
      }
      showToast('Menyiapkan file ZIP semua buku...');
      const link = document.createElement('a');
      link.href = '/api/books/download-all';
      link.download = 'pustaka-pdf-semua-buku.zip';
      document.body.appendChild(link);
      link.click();
      link.remove();
    });
  }
  if (el.openNewEntryBtn) el.openNewEntryBtn.addEventListener('click', openNewEntryModal);
  el.openUploadBtn.addEventListener('click', () => el.fileInput.click());
  el.emptyUploadBtn.addEventListener('click', () => el.fileInput.click());
  el.dropZone.addEventListener('click', (e) => {
    if (e.target === el.fileInput || e.target === el.attachFileInput) return;
    el.fileInput.click();
  });
  el.fileInput.addEventListener('click', (e) => e.stopPropagation());
  el.fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) uploadPdfFiles(e.target.files);
  });

  el.mergeOptionLabel.addEventListener('click', (e) => e.stopPropagation());
  el.attachFileInput.addEventListener('click', (e) => e.stopPropagation());
  el.attachFileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) uploadAttachPdf(e.target.files);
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

  el.newEntryForm.addEventListener('submit', executeNewEntry);
  el.cancelNewEntryBtn.addEventListener('click', closeNewEntryModal);
  el.newEntryModal.addEventListener('click', (e) => {
    if (e.target === el.newEntryModal) closeNewEntryModal();
  });

  el.videoForm.addEventListener('submit', executeVideoSave);
  el.cancelVideoBtn.addEventListener('click', closeVideoModal);
  el.videoModal.addEventListener('click', (e) => {
    if (e.target === el.videoModal) closeVideoModal();
  });

  // Reader navigation
  el.backToLibBtn.addEventListener('click', closeReader);
  el.completionHomeBtn.addEventListener('click', closeReader);
  el.completionRestartBtn.addEventListener('click', restartFromFirstPage);
  el.dismissCompletionBtn.addEventListener('click', hideCompletionScreen);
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
  el.openBookmarksBtn.addEventListener('click', () => {
    el.partsDrawer.classList.add('hidden');
    el.bookmarksDrawer.classList.toggle('hidden');
  });
  el.openPartsBtn.addEventListener('click', () => {
    el.bookmarksDrawer.classList.add('hidden');
    el.partsDrawer.classList.toggle('hidden');
  });
  el.closePartsBtn.addEventListener('click', () => el.partsDrawer.classList.add('hidden'));
  el.addPartBtn.addEventListener('click', () => {
    if (state.currentBook) promptAttachPdf(state.currentBook, { fromReader: true });
  });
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
    if (!el.newEntryModal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeNewEntryModal();
      return;
    }
    if (!el.videoModal.classList.contains('hidden')) {
      if (e.key === 'Escape') closeVideoModal();
      return;
    }
    if (el.readerView.classList.contains('hidden')) return;
    const activeEl = document.activeElement;
    if (
      activeEl &&
      (activeEl.tagName === 'TEXTAREA' || (activeEl.tagName === 'INPUT' && activeEl.type !== 'range'))
    ) {
      return;
    }

    if (state.showingCompletion) {
      if (e.key === 'Enter') {
        e.preventDefault();
        closeReader();
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        restartFromFirstPage();
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'Escape') {
        e.preventDefault();
        hideCompletionScreen();
        return;
      }
    }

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
    } else if (e.key.toLowerCase() === 'p' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      setViewMode('portrait');
    } else if (e.key.toLowerCase() === 'l' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      setViewMode('landscape');
    } else if (e.key.toLowerCase() === 'z') {
      e.preventDefault();
      setFocusMode(!state.isFocusMode);
    } else if (e.key.toLowerCase() === 't' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (state.isFocusMode || document.fullscreenElement) {
        updateReaderClocks();
        el.focusClockOverlay.classList.remove('hidden');
      }
    } else if (e.key.toLowerCase() === 'b') {
      addOrToggleBookmark(null);
    } else if (e.key === 'Escape') {
      if (!el.bookmarksDrawer.classList.contains('hidden')) {
        el.bookmarksDrawer.classList.add('hidden');
      } else if (!el.partsDrawer.classList.contains('hidden')) {
        el.partsDrawer.classList.add('hidden');
      } else if (state.isFocusMode) {
        setFocusMode(false);
      } else {
        closeReader();
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.key.toLowerCase() === 't' && el.focusClockOverlay) {
      el.focusClockOverlay.classList.add('hidden');
    }
  });

  window.addEventListener('blur', () => {
    if (el.focusClockOverlay) el.focusClockOverlay.classList.add('hidden');
  });

  // Ctrl + Wheel zoom
  el.readerStage.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey || !hasLoadedPdf()) return;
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
    if (!hasLoadedPdf() || state.zoomMode === 'custom') return;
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
refreshDebugInfo();
setInterval(refreshDebugInfo, 15000);
loadBooks();
