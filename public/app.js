import * as pdfjsLib from './vendor/pdfjs/pdf.min.mjs';
import { reflowPages, REFLOW_VERSION, normalizeThai } from './reflow.js';
import * as db from './db.js';
import { detectFormat, convert, ACCEPT, CONVERT_VERSION, FORMAT_LABEL } from './formats.js';
import { Speaker, listVoices, voiceLabel, ttsSupported } from './tts.js';

const asset = (p) => new URL(p, import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = asset('./vendor/pdfjs/pdf.worker.min.mjs');
const PDF_OPTS = {
  cMapUrl: asset('./vendor/pdfjs/cmaps/'), cMapPacked: true,
  standardFontDataUrl: asset('./vendor/pdfjs/standard_fonts/'),
  wasmUrl: asset('./vendor/pdfjs/wasm/'), iccUrl: asset('./vendor/pdfjs/iccs/'),
  isEvalSupported: false,
};

const $ = (s) => document.querySelector(s);
const root = document.documentElement;
const el = {
  library: $('#library'), shelf: $('#shelf'), empty: $('#empty'), fileInput: $('#file-input'), drop: $('#drop'),
  installBtn: $('#install-btn'),
  reader: $('#reader'), title: $('#book-title'), scroller: $('#scroller'), pages: $('#pages'), flow: $('#flow'),
  status: $('#status'), fill: $('#progress-fill'), pageBtn: $('#page-btn'),
  ttsBtn: $('#tts-btn'), ttsBar: $('#tts-bar'), ttsPlay: $('#tts-play'), ttsRate: $('#tts-rate'), ttsVoice: $('#tts-voice'), ttsVoice2: $('#tts-voice2'),
  search: $('#search-panel'), searchInput: $('#search-input'), searchList: $('#search-list'), searchCount: $('#search-count'),
  toc: $('#toc-panel'), tocList: $('#toc-list'), settings: $('#settings-panel'), scrim: $('#scrim'), toast: $('#toast'),
};

// ---------------------------------------------------------------- ตั้งค่า
const ZOOMS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 2.5, 3];
const DEFAULTS = { mode: 'flow', theme: 'sepia', fontSize: 19, lineHeight: '1.9', font: 'sarabun', zoom: 3, invert: true };
const settings = { ...DEFAULTS, ...safeJSON(localStorage.getItem('settings')) };

function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
function saveSettings() { localStorage.setItem('settings', JSON.stringify(settings)); }

function applySettings() {
  root.dataset.theme = settings.theme;
  root.dataset.font = settings.font;
  root.style.setProperty('--read-size', settings.fontSize + 'px');
  root.style.setProperty('--read-lh', settings.lineHeight);
  root.classList.toggle('invert-pdf', settings.invert);
  el.pages.style.setProperty('--zoom', ZOOMS[settings.zoom]);
  $('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--bg').trim();
  for (const seg of document.querySelectorAll('.seg[data-setting]')) {
    const v = String(seg.dataset.setting === 'mode' && R ? R.mode : settings[seg.dataset.setting]);
    for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.value === v));
  }
  $('#font-size-out').textContent = settings.fontSize + ' px';
  $('#zoom-out').textContent = Math.round(ZOOMS[settings.zoom] * 100) + '%';
  $('#invert-input').checked = settings.invert;
}

// ---------------------------------------------------------------- ข้อความแจ้ง
let toastTimer;
function toast(msg, action) {
  clearTimeout(toastTimer);
  el.toast.replaceChildren(document.createTextNode(msg));
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { el.toast.hidden = true; action.run(); };
    el.toast.append(b);
  }
  el.toast.hidden = false;
  toastTimer = setTimeout(() => (el.toast.hidden = true), action ? 12000 : 3500);
}

// ---------------------------------------------------------------- เส้นทาง
window.addEventListener('hashchange', route);
async function route() {
  const m = location.hash.match(/^#\/read\/([\w-]+)/);
  closeSheets();
  if (m) await openReader(m[1]);
  else { await closeReader(); showLibrary(); }
}

// ---------------------------------------------------------------- ชั้นหนังสือ
let coverUrls = [];
async function showLibrary() {
  el.reader.hidden = true;
  el.library.hidden = false;
  document.title = 'ชั้นหนังสือ — อ่านเรื่องเล่า';
  await renderShelf();
}

async function renderShelf() {
  const books = await db.listBooks();
  coverUrls.forEach(URL.revokeObjectURL);
  coverUrls = [];
  el.empty.hidden = books.length > 0;
  el.shelf.replaceChildren(...books.map(bookCard));
}

function bookCard(b) {
  const li = document.createElement('li');
  li.className = 'book';
  const pct = b.numPages > 1 ? Math.round(((b.progress ?? (b.page - 1) / (b.numPages - 1)) || 0) * 100) : 0;
  const open = document.createElement('button');
  open.className = 'book-open';
  open.onclick = () => (location.hash = '#/read/' + b.id);
  const cover = document.createElement('div');
  cover.className = 'cover';
  if (b.thumb) {
    const img = new Image();
    img.alt = '';
    img.src = URL.createObjectURL(b.thumb);
    coverUrls.push(img.src);
    cover.append(img);
  } else {
    cover.innerHTML = `<span class="ph">${FORMAT_LABEL[b.format || 'pdf'] || ''}</span>`;
  }
  const title = document.createElement('div');
  title.className = 'book-title';
  title.textContent = b.title;
  const meta = document.createElement('div');
  meta.className = 'book-meta';
  meta.textContent = b.openedAt ? `หน้า ${b.page}/${b.numPages} · ${pct}%` : `${b.numPages} หน้า · ยังไม่ได้อ่าน`;
  const bar = document.createElement('div');
  bar.className = 'book-bar';
  bar.innerHTML = `<i style="width:${pct}%"></i>`;
  open.append(cover, title, bar, meta);

  const actions = document.createElement('div');
  actions.className = 'book-actions';
  actions.append(
    iconButton('แก้ชื่อเรื่อง', '<path d="M4 20h4L19 9l-4-4L4 16z"/>', async () => {
      const t = prompt('ชื่อเรื่อง', b.title);
      if (t && t.trim()) { await db.updateBook(b.id, { title: t.trim() }); renderShelf(); }
    }),
    iconButton('ลบออกจากชั้น', '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>', async () => {
      if (confirm(`ลบ “${b.title}” ออกจากเครื่องนี้?`)) { await db.deleteBook(b.id); renderShelf(); }
    }),
  );
  li.append(open, actions);
  return li;
}

function iconButton(label, path, onclick) {
  const b = document.createElement('button');
  b.setAttribute('aria-label', label);
  b.title = label;
  b.innerHTML = `<svg viewBox="0 0 24 24">${path}</svg>`;
  b.onclick = (e) => { e.stopPropagation(); onclick(); };
  return b;
}

el.fileInput.accept = ACCEPT;
el.fileInput.addEventListener('change', () => {
  importFiles([...el.fileInput.files]);
  el.fileInput.value = '';
});

let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => { if (!el.library.hidden && hasFiles(e)) { dragDepth++; el.drop.hidden = false; } });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; el.drop.hidden = true; } });
window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  el.drop.hidden = true;
  if (!el.library.hidden) importFiles([...e.dataTransfer.files]);
});

async function sha(buf) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function importFiles(files) {
  let lastId = null, added = 0;
  for (const file of files) {
    const format = detectFormat(file);
    if (!format) { toast(`ข้าม “${file.name}” — ยังไม่รองรับไฟล์ชนิดนี้`); continue; }
    toast(`กำลังเพิ่ม “${file.name}”…`);
    try {
      const buf = await file.arrayBuffer();
      const id = await sha(buf);
      if (await db.getBook(id)) { lastId = id; toast(`“${file.name}” อยู่บนชั้นแล้ว`); continue; }
      const baseName = file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ');
      if (format !== 'pdf') {
        const res = await convert(format, file);
        const book = { id, title: res.title || baseName, author: res.author || '', format, fileName: file.name, size: file.size,
                       numPages: res.numPages, addedAt: Date.now(), openedAt: 0, page: 1, thumb: res.cover ? await imageThumb(res.cover) : null };
        await db.putText(id, textRecord(res));
        await db.addBook(book, file);
        lastId = id;
        added++;
        continue;
      }
      const doc = await pdfjsLib.getDocument({ ...PDF_OPTS, data: new Uint8Array(buf.slice(0)) }).promise;
      let title = '';
      try { title = ((await doc.getMetadata()).info?.Title || '').trim(); } catch {}
      if (!title || /^untitled|^microsoft word|\.docx?$/i.test(title)) title = baseName;
      const thumb = await renderThumb(doc).catch(() => null);
      const book = { id, title, format: 'pdf', fileName: file.name, size: file.size, numPages: doc.numPages, addedAt: Date.now(), openedAt: 0, page: 1, thumb };
      await doc.destroy();
      await db.addBook(book, new Blob([buf], { type: 'application/pdf' }));
      lastId = id;
      added++;
    } catch (err) {
      console.error(err);
      const msg = err?.name === 'PasswordException' ? 'ไฟล์ติดรหัสผ่าน ยังเปิดไม่ได้' : err?.name === 'QuotaExceededError' ? 'พื้นที่ในเครื่องไม่พอ' : (err?.message && /[ก-๙]/.test(err.message) ? err.message : 'เปิดไฟล์ไม่ได้');
      toast(`“${file.name}”: ${msg}`);
    }
  }
  if (added) {
    navigator.storage?.persist?.().catch(() => {});
    toast(added === 1 ? 'เพิ่มเรื่องแล้ว' : `เพิ่ม ${added} เรื่องแล้ว`);
  }
  if (files.length === 1 && lastId) location.hash = '#/read/' + lastId;
  else if (!el.library.hidden) renderShelf();
}

function textRecord(res) {
  return { version: CONVERT_VERSION, blocks: res.blocks, images: res.images || {}, toc: res.toc || [], pages: res.pages || null, dims: res.dims || null, numPages: res.numPages };
}

async function imageThumb(blob) {
  try {
    const bmp = await createImageBitmap(blob);
    const w = 360, h = Math.round((bmp.height / bmp.width) * w);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
    bmp.close();
    return await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
  } catch { return null; }
}

async function renderThumb(doc) {
  const page = await doc.getPage(1);
  const vp1 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: 360 / vp1.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  await page.render({ canvas, viewport: vp }).promise;
  return new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
}

// ---------------------------------------------------------------- ตัวอ่าน
let R = null;     // สถานะของเล่มที่เปิดอยู่
let openSeq = 0;  // กันผลลัพธ์จากการเปิดเล่มก่อนหน้ามาทับ

async function openReader(id) {
  if (R?.book.id === id) return;
  await closeReader();
  const seq = ++openSeq;
  const book = await db.getBook(id);
  if (!book) { toast('ไม่พบเรื่องนี้ในเครื่อง'); location.hash = ''; return; }
  el.library.hidden = true;
  el.reader.hidden = false;
  el.reader.classList.remove('chrome-hidden');
  el.title.textContent = book.title;
  document.title = book.title;
  el.pages.hidden = el.flow.hidden = true;
  showStatus('กำลังเปิด…');
  try {
    const format = book.format || 'pdf';
    if (format !== 'pdf') return await openConverted(book, seq);
    const blob = await db.getFile(id);
    const data = new Uint8Array(await blob.arrayBuffer());
    const doc = await pdfjsLib.getDocument({ ...PDF_OPTS, data }).promise;
    if (seq !== openSeq) { doc.destroy(); return; }
    const vp = (await doc.getPage(1)).getViewport({ scale: 1 });
    R = { book, doc, format: 'pdf', urls: [], seq, n: doc.numPages, baseW: vp.width, baseH: vp.height, page: book.page || 1, block: book.block ?? null,
          blocks: null, mode: null, tasks: new Map(), pagesBuilt: false, flowBuilt: false, observer: null, toc: null };
    const cached = await db.getText(id);
    if (cached?.version === REFLOW_VERSION) R.blocks = cached.blocks;
    db.updateBook(id, { openedAt: Date.now() });
    await setMode(book.noText ? 'pages' : settings.mode, R.page, R.block);
    if (!R.blocks && !book.noText) extractText().catch(() => {}); // เตรียมโหมดอ่าน/สารบัญไว้เบื้องหลัง
  } catch (err) {
    console.error(err);
    if (seq === openSeq) showStatus('เปิดไฟล์นี้ไม่ได้', { label: 'กลับชั้นหนังสือ', run: () => (location.hash = '') });
  }
}

// ฟอร์แมตอื่นที่แปลงไว้ตอนนำเข้าแล้ว
async function openConverted(book, seq) {
  let rec = await db.getText(book.id);
  if (rec?.version !== CONVERT_VERSION) {
    showStatus('กำลังเตรียมไฟล์…');
    const res = await convert(book.format, await db.getFile(book.id));
    rec = textRecord(res);
    await db.putText(book.id, rec);
  }
  if (seq !== openSeq) return;
  const cbz = book.format === 'cbz';
  const d0 = rec.dims?.[0] || [1000, 1414];
  R = { book, doc: null, format: book.format, urls: [], seq, n: rec.numPages, baseW: d0[0], baseH: d0[1], page: Math.min(book.page || 1, rec.numPages),
        block: book.block ?? null, blocks: cbz ? null : rec.blocks, images: rec.images, imgPages: rec.pages, dims: rec.dims,
        mode: null, tasks: new Map(), pagesBuilt: false, flowBuilt: false, observer: null,
        toc: rec.toc?.length ? rec.toc.map((t) => ({ ...t, page: rec.blocks[t.block]?.page || 1 })) : null };
  db.updateBook(book.id, { openedAt: Date.now() });
  await setMode(cbz ? 'pages' : 'flow', R.page, R.block);
}

function imageUrl(r, key) {
  const blob = r.images?.[key];
  if (!blob) return '';
  const u = URL.createObjectURL(blob);
  r.urls.push(u);
  return u;
}

async function closeReader() {
  if (!R) return;
  const r = R;
  R = null;
  openSeq++;
  savePosition.flush(r);
  speaker?.stop();
  r.urls.forEach(URL.revokeObjectURL);
  r.observer?.disconnect();
  for (const t of r.tasks.values()) t.cancel();
  el.pages.replaceChildren();
  el.flow.replaceChildren();
  el.tocList.replaceChildren();
  el.searchList.replaceChildren();
  el.searchCount.textContent = '';
  el.searchInput.value = '';
  search = { q: '', hits: [], cur: -1 };
  markedEl = null;
  document.body.classList.remove('mode-pages', 'mode-flow', 'fmt-pdf');
  await r.doc?.destroy().catch(() => {});
}

function showStatus(text, action) {
  el.status.replaceChildren(document.createTextNode(text));
  if (action) {
    const b = document.createElement('button');
    b.className = 'btn';
    b.textContent = action.label;
    b.onclick = action.run;
    el.status.append(document.createElement('br'), b);
  }
  el.status.hidden = false;
}

async function setMode(mode, page = R.page, block = null) {
  const r = R;
  if (mode === 'flow' && !r.blocks) {
    el.pages.hidden = true;
    el.flow.hidden = true;
    showStatus('กำลังจัดหน้าสำหรับโหมดอ่าน…');
    try { await extractText(); } catch (err) { console.error(err); }
    if (r !== R) return;
    if (!r.blocks?.length) {
      toast('ไฟล์นี้ไม่มีข้อความให้ดึง (อาจเป็นภาพสแกน) จึงแสดงเป็นหน้า PDF');
      r.book.noText = true;
      db.updateBook(r.book.id, { noText: true });
      mode = 'pages';
    }
  }
  if (r.mode !== mode) speaker?.stop();
  r.mode = mode;
  document.body.classList.toggle('fmt-pdf', r.format === 'pdf');
  el.ttsBtn.hidden = !ttsSupported || mode !== 'flow';
  $('#search-btn').hidden = r.format === 'cbz' || !!r.book.noText;
  if (mode !== 'flow') el.ttsBar.hidden = true;
  document.body.classList.toggle('mode-pages', mode === 'pages');
  document.body.classList.toggle('mode-flow', mode === 'flow');
  el.status.hidden = true;
  el.pages.hidden = mode !== 'pages';
  el.flow.hidden = mode !== 'flow';
  if (mode === 'pages') buildPages();
  else buildFlow();
  applySettings();
  // รอให้ layout เสร็จก่อนเลื่อน
  await new Promise(requestAnimationFrame);
  scrollToPage(page, block);
  updatePosition();
}

async function extractText() {
  const r = R;
  r.extracting ??= (async () => {
    const pages = [];
    for (let i = 1; i <= r.n; i++) {
      if (r !== R) throw new Error('closed');
      const page = await r.doc.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      pages.push({ width: vp.width, height: vp.height, items: tc.items });
      page.cleanup();
      if (i % 5 === 0 && !el.status.hidden) showStatus(`กำลังจัดหน้าสำหรับโหมดอ่าน… ${i}/${r.n}`);
    }
    const blocks = reflowPages(pages);
    const chars = blocks.reduce((s, b) => s + b.text.length, 0);
    r.blocks = chars >= r.n * 15 ? blocks : [];
    await db.putText(r.book.id, { version: REFLOW_VERSION, blocks: r.blocks });
    r.toc = null;
  })();
  return r.extracting;
}

// ---------- โหมดหน้า PDF
function buildPages() {
  const r = R;
  if (r.pagesBuilt) return;
  r.pagesBuilt = true;
  el.pages.style.setProperty('--page-w', Math.round(Math.min(900, r.baseW * 1.45)) + 'px');
  const frag = document.createDocumentFragment();
  for (let i = 1; i <= r.n; i++) {
    const d = document.createElement('div');
    d.className = 'page';
    d.dataset.page = i;
    d.style.aspectRatio = `${r.baseW} / ${r.baseH}`;
    d.innerHTML = `<span class="pno">${i}</span>`;
    frag.append(d);
  }
  el.pages.replaceChildren(frag);
  if (r.format === 'cbz') {
    [...el.pages.children].forEach((d, i) => {
      const [w, h] = r.dims?.[i] || [r.baseW, r.baseH];
      d.style.aspectRatio = `${w} / ${h}`;
      const img = new Image();
      img.loading = 'lazy';
      img.decoding = 'async';
      img.alt = `หน้า ${i + 1}`;
      img.src = imageUrl(r, r.imgPages[i]);
      d.append(img);
    });
    return;
  }
  r.observer = new IntersectionObserver((entries) => {
    for (const e of entries) e.isIntersecting ? renderPage(e.target) : releasePage(e.target);
  }, { root: el.scroller, rootMargin: '120% 0px' });
  for (const d of el.pages.children) r.observer.observe(d);
}

async function renderPage(div) {
  const r = R;
  const n = +div.dataset.page;
  const cssW = div.clientWidth;
  if (!cssW || div.dataset.w === String(cssW)) return;
  r.tasks.get(n)?.cancel();
  try {
    const page = await r.doc.getPage(n);
    if (r !== R) return;
    const vp1 = page.getViewport({ scale: 1 });
    if (Math.abs(vp1.width / vp1.height - r.baseW / r.baseH) > 0.01) div.style.aspectRatio = `${vp1.width} / ${vp1.height}`;
    let scale = (cssW / vp1.width) * Math.min(window.devicePixelRatio || 1, 2);
    const maxPx = 12e6; // จำกัดขนาด canvas กันหน่วยความจำมือถือเต็ม
    if (vp1.width * vp1.height * scale * scale > maxPx) scale = Math.sqrt(maxPx / (vp1.width * vp1.height));
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    const task = page.render({ canvas, viewport: vp });
    r.tasks.set(n, task);
    await task.promise;
    r.tasks.delete(n);
    if (r !== R || !div.isConnected) return;
    div.querySelector('canvas')?.remove();
    div.append(canvas);
    div.dataset.w = cssW;
  } catch (err) {
    if (err?.name !== 'RenderingCancelledException') console.error(err);
  }
}

function releasePage(div) {
  const n = +div.dataset.page;
  R?.tasks.get(n)?.cancel();
  R?.tasks.delete(n);
  const c = div.querySelector('canvas');
  if (c) { c.width = c.height = 0; c.remove(); }
  delete div.dataset.w;
}

function rerenderPages() {
  if (!R?.observer) return;
  R.observer.disconnect();
  for (const d of el.pages.children) R.observer.observe(d); // observe ใหม่จะเรียก callback ทุกหน้าอีกครั้ง
}

// ---------- โหมดอ่าน
function buildFlow() {
  const r = R;
  if (r.flowBuilt) return;
  r.flowBuilt = true;
  const frag = document.createDocumentFragment();
  r.blocks.forEach((b, i) => {
    const node = document.createElement(b.type === 'h' ? 'h2' : b.type === 's' ? 'hr' : b.type === 'img' ? 'figure' : 'p');
    if (b.type === 'c') node.className = 'c';
    if (b.type === 'img') {
      const img = new Image();
      img.loading = 'lazy';
      img.alt = b.text || '';
      img.src = imageUrl(r, b.key);
      node.append(img);
    } else if (b.html) node.innerHTML = b.html; // สร้างโดย formats.js: มีเฉพาะแท็กจัดรูปแบบพื้นฐานกับข้อความที่ escape แล้ว
    else if (b.text) node.textContent = b.text;
    node.dataset.page = b.page;
    node.dataset.i = i;
    frag.append(node);
  });
  el.flow.replaceChildren(frag);
}

// ---------- ตำแหน่งการอ่าน
function scrollToPage(page, block = null) {
  const r = R;
  page = Math.min(Math.max(1, page | 0), r.n);
  let target;
  if (r.mode === 'pages') {
    target = el.pages.children[page - 1];
  } else {
    if (block != null && r.blocks[block]?.page === page) target = el.flow.children[block];
    target ??= [...el.flow.children].find((c) => +c.dataset.page >= page) || el.flow.lastElementChild;
  }
  if (target) el.scroller.scrollTop = target.offsetTop - (r.mode === 'pages' ? 10 : 16);
}

function currentElement() {
  const rect = el.scroller.getBoundingClientRect();
  const x = rect.left + Math.min(rect.width / 2, 200);
  for (const dy of [24, 48, 80, 120]) {
    const hit = document.elementFromPoint(x, rect.top + dy)?.closest('[data-page]');
    if (hit && el.scroller.contains(hit)) return hit;
  }
  return null;
}

function updatePosition() {
  const r = R;
  if (!r || !r.mode) return;
  const s = el.scroller;
  const max = s.scrollHeight - s.clientHeight;
  const progress = max > 0 ? s.scrollTop / max : 0;
  const hit = currentElement();
  if (hit) {
    r.page = +hit.dataset.page;
    r.block = hit.dataset.i != null ? +hit.dataset.i : null;
  }
  r.progress = progress;
  el.fill.style.width = (progress * 100).toFixed(1) + '%';
  el.pageBtn.textContent = `หน้า ${r.page} / ${r.n}`;
  savePosition(r);
}

const savePosition = (() => {
  let timer = null;
  const write = (r) => {
    const patch = { page: r.page, progress: r.progress ?? 0 };
    if (r.mode === 'flow') patch.block = r.block; // เก็บย่อหน้าไว้กลับมาตรงจุดเดิมในโหมดอ่าน
    Object.assign(r.book, patch);
    return db.updateBook(r.book.id, patch);
  };
  const fn = (r) => { clearTimeout(timer); timer = setTimeout(() => write(r), 800); };
  fn.flush = (r) => { clearTimeout(timer); if (r?.mode) write(r); };
  return fn;
})();

let ticking = false;
el.scroller.addEventListener('scroll', () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { ticking = false; updatePosition(); });
}, { passive: true });

document.addEventListener('visibilitychange', () => { if (document.hidden && R) savePosition.flush(R); });
window.addEventListener('pagehide', () => R && savePosition.flush(R));

// เปลี่ยนขนาดตัวอักษร/หน้าจอแล้วยังอยู่ย่อหน้าเดิม
function keepAnchor(change) {
  const anchor = R && currentElement();
  const off = anchor ? anchor.getBoundingClientRect().top : 0;
  change();
  if (anchor) el.scroller.scrollTop += anchor.getBoundingClientRect().top - off;
}

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (R?.mode === 'pages') keepAnchor(rerenderPages); }, 250);
});

// แตะกลางจอเพื่อซ่อน/แสดงแถบ
el.scroller.addEventListener('click', (e) => {
  if (e.target.closest('a, button') || String(getSelection())) return;
  if (speaker && !el.ttsBar.hidden && R?.mode === 'flow') {
    const p = e.target.closest('#flow [data-i]');
    if (p) { speaker.start(+p.dataset.i); return; } // แถบเสียงเปิดอยู่: แตะย่อหน้า = อ่านจากตรงนั้น
  }
  el.reader.classList.toggle('chrome-hidden');
});

el.pageBtn.addEventListener('click', () => {
  if (!R) return;
  const v = prompt(`ไปหน้า (1–${R.n})`, R.page);
  const n = parseInt(v, 10);
  if (n) { scrollToPage(n); updatePosition(); ttsFollow(); }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return closeSheets();
  if (R && (e.key === 'f' && (e.ctrlKey || e.metaKey) || e.key === '/' && !e.target.closest('input, textarea')) && R.format !== 'cbz') {
    e.preventDefault();
    return openSearch();
  }
  if (!R || !el.scrim.hidden || e.target.closest('input, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
  const s = el.scroller;
  if (R.mode === 'pages' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    e.preventDefault();
    scrollToPage(R.page + (e.key === 'ArrowRight' ? 1 : -1));
  } else if (R.mode === 'flow' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    e.preventDefault();
    s.scrollBy({ top: (e.key === 'ArrowRight' ? 1 : -1) * s.clientHeight * 0.9, behavior: 'smooth' });
  }
});

$('#back-btn').addEventListener('click', () => { location.hash = ''; });

// ---------------------------------------------------------------- สารบัญ
async function buildToc() {
  const r = R;
  if (r.toc) return r.toc;
  let items = [];
  const outline = r.doc ? await r.doc.getOutline().catch(() => null) : null;
  if (outline?.length) {
    const walk = async (nodes, level) => {
      for (const it of nodes) {
        items.push({ title: it.title, page: await resolveDest(r.doc, it.dest), level });
        if (level < 2 && it.items?.length) await walk(it.items, level + 1);
      }
    };
    await walk(outline, 0);
    items = items.filter((i) => i.page);
  }
  if (!items.length && !r.book.noText) {
    if (!r.blocks && r.doc) await extractText().catch(() => {});
    items = (r.blocks || []).flatMap((b, i) => (b.type === 'h' ? [{ title: b.text, page: b.page, block: i, level: 0 }] : []));
  }
  r.toc = items;
  return items;
}

async function resolveDest(doc, dest) {
  try {
    if (typeof dest === 'string') dest = await doc.getDestination(dest);
    if (!Array.isArray(dest)) return null;
    const ref = dest[0];
    return (typeof ref === 'object' ? await doc.getPageIndex(ref) : ref) + 1;
  } catch { return null; }
}

$('#toc-btn').addEventListener('click', async () => {
  if (!R) return;
  openSheet(el.toc);
  el.tocList.innerHTML = '<li class="toc-empty">กำลังโหลด…</li>';
  const r = R;
  const items = await buildToc();
  if (r !== R) return;
  if (!items.length) {
    el.tocList.innerHTML = '<li class="toc-empty">ไฟล์นี้ไม่มีสารบัญ และหาหัวเรื่องไม่พบ</li>';
    return;
  }
  let cur = -1;
  items.forEach((it, i) => { if (it.page <= r.page) cur = i; });
  el.tocList.replaceChildren(...items.map((it, i) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.className = `lv${it.level}` + (i === cur ? ' cur' : '');
    const t = document.createElement('span');
    t.textContent = it.title;
    const pg = document.createElement('span');
    pg.className = 'pg';
    pg.textContent = it.page;
    b.append(t, pg);
    b.onclick = () => {
      closeSheets();
      scrollToPage(it.page, r.mode === 'flow' ? it.block : null);
      updatePosition();
      ttsFollow(it.block);
    };
    li.append(b);
    return li;
  }));
  el.tocList.querySelector('.cur')?.scrollIntoView({ block: 'center' });
});

// ---------------------------------------------------------------- ค้นหา
// ไม่สนช่องว่างระหว่างตัวอักษร (ข้อความไทยจาก PDF มักมีช่องว่างไม่สม่ำเสมอ) และไม่สนตัวพิมพ์เล็ก/ใหญ่
function searchRegex(q) {
  const chars = [...normalizeThai(q).replace(/\s+/g, '')];
  if (!chars.length) return null;
  return new RegExp(chars.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'), 'gi');
}

const MAX_HITS = 500;
let search = { q: '', hits: [], cur: -1 };
let markedEl = null;

async function openSearch() {
  if (!R || R.format === 'cbz') return;
  openSheet(el.search);
  el.searchInput.focus();
  el.searchInput.select();
  if (!R.blocks && R.doc) {
    el.searchCount.textContent = 'กำลังเตรียมข้อความ…';
    await extractText().catch(() => {});
    el.searchCount.textContent = '';
    if (search.q) runSearch(search.q);
  }
}

function runSearch(q) {
  search = { q, hits: [], cur: -1 };
  el.searchList.replaceChildren();
  const re = searchRegex(q);
  if (!re || !R?.blocks) { el.searchCount.textContent = R?.blocks || !q ? '' : 'ไฟล์นี้ไม่มีข้อความให้ค้น'; return; }
  for (const [i, b] of R.blocks.entries()) {
    if (!b.text) continue;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(b.text)) && search.hits.length < MAX_HITS) {
      search.hits.push({ block: i, page: b.page, start: m.index, end: m.index + m[0].length });
      if (!m[0].length) re.lastIndex++;
    }
    if (search.hits.length >= MAX_HITS) break;
  }
  const n = search.hits.length;
  el.searchCount.textContent = n ? (n >= MAX_HITS ? `พบมากกว่า ${MAX_HITS} ที่ (แสดง ${MAX_HITS} แรก)` : `พบ ${n} ที่`) : 'ไม่พบ';
  el.searchList.replaceChildren(...search.hits.map((h, k) => {
    const text = R.blocks[h.block].text;
    const a = Math.max(0, h.start - 40), z = Math.min(text.length, h.end + 60);
    const li = document.createElement('li');
    const btn = document.createElement('button');
    const pg = document.createElement('span');
    pg.className = 'pg';
    pg.textContent = `หน้า ${h.page}`;
    const snip = document.createElement('span');
    snip.className = 'snip';
    const mark = document.createElement('mark');
    mark.textContent = text.slice(h.start, h.end);
    snip.append((a > 0 ? '…' : '') + text.slice(a, h.start), mark, text.slice(h.end, z) + (z < text.length ? '…' : ''));
    btn.append(snip, pg);
    btn.onclick = () => gotoHit(k);
    li.append(btn);
    return li;
  }));
}

function gotoHit(k) {
  const h = search.hits[k];
  if (!h || !R) return;
  search.cur = k;
  closeSheets();
  unmarkHit();
  if (R.mode === 'flow') {
    const node = el.flow.children[h.block];
    if (node) {
      // ไฮไลต์คำในย่อหน้า (ใช้ข้อความล้วนชั่วคราว แล้วคืนรูปเดิมเมื่อค้นครั้งถัดไป)
      const text = R.blocks[h.block].text;
      markedEl = node;
      const mark = document.createElement('mark');
      mark.className = 'hit';
      mark.textContent = text.slice(h.start, h.end);
      node.replaceChildren(text.slice(0, h.start), mark, text.slice(h.end));
      mark.scrollIntoView({ block: 'center' });
    }
  } else {
    scrollToPage(h.page);
  }
  updatePosition();
  ttsFollow(R.mode === 'flow' ? h.block : undefined);
  toast(`ผลที่ ${k + 1}/${search.hits.length}`, k + 1 < search.hits.length ? { label: 'ถัดไป', run: () => gotoHit(k + 1) } : null);
}

function unmarkHit() {
  if (!markedEl || !R?.blocks) return;
  const b = R.blocks[+markedEl.dataset.i];
  if (b?.html) markedEl.innerHTML = b.html; else markedEl.textContent = b?.text || '';
  markedEl = null;
}

let searchTimer;
el.searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch(el.searchInput.value), 250);
});
$('#search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  clearTimeout(searchTimer);
  if (el.searchInput.value !== search.q) runSearch(el.searchInput.value);
  if (search.hits.length) gotoHit(search.cur + 1 < search.hits.length ? search.cur + 1 : 0);
});
$('#search-btn').addEventListener('click', openSearch);

// ---------------------------------------------------------------- แผงตั้งค่า
$('#settings-btn').addEventListener('click', () => { applySettings(); openSheet(el.settings); });

el.settings.addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const seg = btn.closest('.seg[data-setting]');
  if (seg) {
    const key = seg.dataset.setting, v = btn.dataset.value;
    if (key === 'mode') {
      settings.mode = v;
      saveSettings();
      if (R && R.mode !== v) { const { page, block } = R; await setMode(v, page, v === 'flow' ? block : null); }
    } else {
      keepAnchor(() => { settings[key] = v; saveSettings(); applySettings(); });
    }
    applySettings();
  } else if (btn.dataset.step) {
    const d = +btn.dataset.delta;
    if (btn.dataset.step === 'fontSize') {
      keepAnchor(() => { settings.fontSize = Math.min(32, Math.max(14, settings.fontSize + d)); applySettings(); });
    } else {
      keepAnchor(() => {
        settings.zoom = Math.min(ZOOMS.length - 1, Math.max(0, settings.zoom + d));
        applySettings();
        rerenderPages();
      });
    }
    saveSettings();
  }
});

$('#invert-input').addEventListener('change', (e) => { settings.invert = e.target.checked; saveSettings(); applySettings(); });

function openSheet(sheet) {
  closeSheets();
  sheet.hidden = false;
  el.scrim.hidden = false;
}
function closeSheets() {
  el.toc.hidden = el.settings.hidden = el.search.hidden = el.scrim.hidden = true;
}
el.scrim.addEventListener('click', closeSheets);
for (const b of document.querySelectorAll('[data-close]')) b.addEventListener('click', closeSheets);

// ---------------------------------------------------------------- อ่านออกเสียง
let speaker = null;
let speakingEl = null;
if (ttsSupported) {
  speaker = new Speaker({
    texts: () => (R?.mode === 'flow' && R.blocks) || [],
    onBlock: (i) => {
      speakingEl?.classList.remove('speaking');
      speakingEl = el.flow.children[i] || null;
      if (!speakingEl) return;
      speakingEl.classList.add('speaking');
      const box = speakingEl.getBoundingClientRect(), view = el.scroller.getBoundingClientRect();
      if (box.top < view.top + 40 || box.bottom > view.bottom - 40) speakingEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
    },
    onState: (st) => {
      el.ttsPlay.classList.toggle('playing', st === 'playing');
      el.ttsPlay.setAttribute('aria-label', st === 'playing' ? 'หยุด' : 'เล่น');
      if (st !== 'playing') { speakingEl?.classList.remove('speaking'); speakingEl = null; }
    },
  });
  const option = (value, label) => { const o = document.createElement('option'); o.value = value; o.textContent = label; return o; };
  const fillVoices = () => {
    const voices = listVoices();
    const find = (re) => voices.find((v) => re.test(v.name));
    // ค่าเริ่มต้น: บรรยาย Niwat, บทพูด Premwadee (ถ้าเครื่องมี)
    const savedN = localStorage.getItem('ttsVoice'), savedD = localStorage.getItem('ttsVoice2');
    const narrator = voices.find((v) => v.voiceURI === savedN) || find(/niwat/i) || voices[0];
    const dialogue = savedD != null ? (voices.find((v) => v.voiceURI === savedD) || null) : find(/premwadee/i) || null;
    el.ttsVoice.replaceChildren(...voices.map((v) => option(v.voiceURI, voiceLabel(v))));
    el.ttsVoice2.replaceChildren(option('', 'เหมือนบรรยาย'), ...voices.map((v) => option(v.voiceURI, voiceLabel(v))));
    if (narrator) { el.ttsVoice.value = narrator.voiceURI; speaker.voiceURI = narrator.voiceURI; }
    el.ttsVoice2.value = dialogue?.voiceURI || '';
    speaker.dialogueURI = dialogue?.voiceURI || '';
  };
  fillVoices();
  speechSynthesis.addEventListener?.('voiceschanged', fillVoices);
  speaker.rate = +(localStorage.getItem('ttsRate') || 1);
  el.ttsRate.value = String(speaker.rate);

  el.ttsBtn.addEventListener('click', () => {
    el.ttsBar.hidden = !el.ttsBar.hidden;
    if (!el.ttsBar.hidden && !listVoices().some((v) => /^th\b/i.test(v.lang))) toast('เครื่องนี้ไม่พบเสียงภาษาไทย ลองติดตั้งเสียงไทยในตั้งค่าของระบบ');
    if (el.ttsBar.hidden) speaker.stop();
  });
  el.ttsPlay.addEventListener('click', () => {
    if (!R?.blocks) return;
    if (speaker.playing) return speaker.stop();
    // ถ้าย่อหน้าที่อ่านค้างยังอยู่บนจอ อ่านต่อจากเดิม ไม่งั้นเริ่มจากที่กำลังดูอยู่
    const last = el.flow.children[speaker.index];
    const view = el.scroller.getBoundingClientRect();
    const box = last?.getBoundingClientRect();
    const visible = box && box.bottom > view.top && box.top < view.bottom;
    speaker.start(visible ? speaker.index : viewIndex());
  });
  $('#tts-here').addEventListener('click', () => { if (R?.blocks) speaker.start(viewIndex()); });
  $('#tts-prev').addEventListener('click', () => speaker.skip(-1));
  $('#tts-next').addEventListener('click', () => speaker.skip(1));
  $('#tts-close').addEventListener('click', () => { speaker.stop(); el.ttsBar.hidden = true; });
  el.ttsRate.addEventListener('change', () => { localStorage.setItem('ttsRate', el.ttsRate.value); speaker.setRate(+el.ttsRate.value); });
  el.ttsVoice.addEventListener('change', () => { localStorage.setItem('ttsVoice', el.ttsVoice.value); speaker.setVoice(el.ttsVoice.value); });
  el.ttsVoice2.addEventListener('change', () => { localStorage.setItem('ttsVoice2', el.ttsVoice2.value); speaker.setDialogueVoice(el.ttsVoice2.value); });
}

// ย่อหน้าที่กำลังดูอยู่บนจอ
function viewIndex() {
  const cur = currentElement();
  return cur?.dataset.i != null ? +cur.dataset.i : 0;
}

// กระโดดไปที่อื่น (สารบัญ/เลขหน้า) ระหว่างอ่านออกเสียง → อ่านต่อจากที่ใหม่
function ttsFollow(block) {
  if (!speaker?.playing || R?.mode !== 'flow') return;
  speaker.start(block ?? viewIndex());
}

// ---------------------------------------------------------------- PWA
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; el.installBtn.hidden = false; });
el.installBtn.addEventListener('click', async () => {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice;
  installEvent = null;
  el.installBtn.hidden = true;
});

if ('serviceWorker' in navigator) {
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloading) location.reload(); });
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const offer = (w) => toast('มีเวอร์ชันใหม่', { label: 'อัปเดต', run: () => { reloading = true; w.postMessage('skipWaiting'); } });
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
    });
  }).catch((err) => console.warn('service worker', err));
}

// เปิด PDF จากระบบ (ติดตั้งแอปแล้วเลือก "เปิดด้วย")
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    if (!params.files?.length) return;
    const files = await Promise.all(params.files.map((h) => h.getFile()));
    importFiles(files);
  });
}

applySettings();
route();
