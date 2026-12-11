// แปลงไฟล์ฟอร์แมตต่าง ๆ (ที่ไม่ใช่ PDF) เป็นรายการบล็อกสำหรับโหมดอ่าน
//   EPUB, DOCX, HTML, FB2, TXT, Markdown → { blocks, images, toc }
//   CBZ → { pages: [คีย์ภาพ], dims, images }
// บล็อก: { type: 'h'|'p'|'c'|'s'|'img', text, html?, key?, page }
//   html (ถ้ามี) สร้างจากตัวแปลงนี้เอง มีแค่แท็ก b i u sup sub br และข้อความที่ escape แล้ว

import { normalizeThai, joinLines, SEPARATOR, repairBlocks } from './reflow.js';

export const CONVERT_VERSION = 2;
const PAGE_CHARS = 1800; // ความยาวต่อ "หน้า" สมมติของฟอร์แมตที่ไม่มีหน้า

const EXT = {
  pdf: 'pdf', epub: 'epub', txt: 'txt', text: 'txt', md: 'md', markdown: 'md', docx: 'docx',
  html: 'html', htm: 'html', xhtml: 'html', fb2: 'fb2', cbz: 'cbz',
};
const MIME = {
  'application/pdf': 'pdf', 'application/epub+zip': 'epub', 'text/plain': 'txt', 'text/markdown': 'md',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'text/html': 'html',
  'application/xhtml+xml': 'html', 'application/x-fictionbook+xml': 'fb2', 'application/vnd.comicbook+zip': 'cbz',
};
export const FORMAT_LABEL = { pdf: 'PDF', epub: 'EPUB', txt: 'TXT', md: 'MD', docx: 'DOCX', html: 'HTML', fb2: 'FB2', cbz: 'CBZ' };
export const ACCEPT = [...Object.keys(EXT).map((e) => '.' + e), ...Object.keys(MIME)].join(',');

export function detectFormat(file) {
  const ext = (file.name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  return EXT[ext] || MIME[file.type] || null;
}

export async function convert(format, blob) {
  const buf = await blob.arrayBuffer();
  const fn = { epub: fromEpub, docx: fromDocx, html: fromHtml, fb2: fromFb2, txt: fromTxt, md: fromMarkdown, cbz: fromCbz }[format];
  if (!fn) throw new Error('ไม่รองรับฟอร์แมตนี้');
  const out = await fn(buf);
  if (format !== 'cbz') {
    if (!out.blocks.length) throw new Error('ไม่พบเนื้อหาในไฟล์');
    repairBlocks(out.blocks); // ข้อความที่คัดลอกมาจาก PDF ที่ "ำ" หาย
    out.numPages = paginate(out.blocks);
    out.toc = (out.toc?.length ? out.toc : headingsToc(out.blocks)).filter((t) => t.block < out.blocks.length);
  }
  return out;
}

// ------------------------------------------------------------ ตัวช่วย
function paginate(blocks) {
  let chars = 0;
  for (const b of blocks) {
    b.page = Math.floor(chars / PAGE_CHARS) + 1;
    chars += b.type === 'img' ? 400 : b.text.length + 40;
  }
  return blocks.at(-1).page;
}

function headingsToc(blocks) {
  return blocks.flatMap((b, i) => (b.type === 'h' ? [{ title: b.text, block: i, level: 0 }] : []));
}

export function decodeText(buf, hint) {
  const b = new Uint8Array(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  if (hint) { try { return new TextDecoder(hint).decode(b); } catch {} }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch {}
  return new TextDecoder('windows-874').decode(b); // TIS-620 / ไทยแบบเก่า
}

const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

class Builder {
  blocks = [];
  images = {};
  anchors = {};
  add(type, text, html = null) {
    text = normalizeThai(text || '').replace(/\s+/g, ' ').trim();
    if (type === 's') return this.blocks.push({ type: 's', text: '' });
    if (!text) return;
    if (SEPARATOR.test(text) && text.replace(/\s/g, '').length <= 40) return this.blocks.push({ type: 's', text: '' });
    const b = { type, text };
    if (html) {
      html = normalizeThai(html).replace(/^(\s|<br>)+|(\s|<br>)+$/g, '').replace(/\s+/g, ' ');
      if (html !== esc(text)) b.html = html;
    }
    this.blocks.push(b);
  }
  image(blob, alt = '') {
    if (!blob || !blob.size) return;
    const key = 'i' + Object.keys(this.images).length;
    this.images[key] = blob;
    this.blocks.push({ type: 'img', text: alt, key });
  }
}

const IMG_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp' };
const imgType = (name) => IMG_TYPES[(name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase()];

function b64ToBlob(b64, type) {
  const bin = atob(b64.replace(/\s+/g, ''));
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type });
}

function dataUrlToBlob(url) {
  const m = url.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
  if (!m) return null;
  return m[2] ? b64ToBlob(m[3], m[1] || 'application/octet-stream') : new Blob([decodeURIComponent(m[3])], { type: m[1] || 'text/plain' });
}

function resolvePath(base, rel) {
  if (/^[a-z]+:/i.test(rel)) return null;
  const u = new URL(rel, 'https://x/' + base);
  return decodeURIComponent(u.pathname.slice(1));
}

function parseXml(text, type = 'application/xml') {
  const doc = new DOMParser().parseFromString(text, type);
  if (type !== 'text/html' && doc.getElementsByTagName('parsererror').length) return null;
  return doc;
}

const byTag = (node, name) => [...node.getElementsByTagName('*')].filter((e) => e.localName === name);
const firstTag = (node, name) => byTag(node, name)[0] || null;

let fflateP;
async function unzip(buf) {
  fflateP ??= import('./vendor/fflate.js');
  const { unzipSync } = await fflateP;
  return unzipSync(new Uint8Array(buf));
}

// ------------------------------------------------------------ DOM → บล็อก
const SKIP = new Set(['script', 'style', 'head', 'noscript', 'template', 'nav', 'button', 'form', 'input', 'select', 'textarea', 'iframe', 'object', 'audio', 'video', 'math', 'binary', 'description']);
const INLINE = { b: 'b', strong: 'b', i: 'i', em: 'i', emphasis: 'i', cite: 'i', u: 'u', sup: 'sup', sub: 'sub' };
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'title']);
const BLOCKS = new Set(['p', 'div', 'li', 'blockquote', 'pre', 'section', 'article', 'header', 'footer', 'main', 'figure',
  'figcaption', 'table', 'tbody', 'thead', 'tr', 'ul', 'ol', 'dl', 'dt', 'dd', 'aside', 'address', 'center', 'body',
  'subtitle', 'epigraph', 'poem', 'stanza', 'v', 'text-author', 'annotation', 'date']);

/**
 * เดิน DOM แล้วสร้างบล็อก
 * opts.image(src, el) → Promise<Blob|null>   หาไฟล์ภาพจาก src
 * opts.anchorKey(id) → string               คีย์สำหรับลิงก์สารบัญ
 */
async function domToBlocks(root, b, opts = {}) {
  let cur = { text: '', html: '' }, curType = 'p';
  const flush = () => {
    if (cur.text.trim()) b.add(curType, cur.text, cur.html);
    cur = { text: '', html: '' };
    curType = 'p';
  };
  const isCentered = (el) => {
    const st = (el.getAttribute?.('style') || '') + ' ' + (el.getAttribute?.('align') || '') + ' ' + (el.getAttribute?.('class') || '');
    return /text-align\s*:\s*center|\bcent(er|re)\b|^\s*center/i.test(st) || el.localName === 'center';
  };
  const visit = async (node, inHeading) => {
    for (const ch of node.childNodes) {
      if (ch.nodeType === 3 || ch.nodeType === 4) {
        const t = ch.data.replace(/\s+/g, ' ');
        cur.text += t;
        cur.html += esc(t);
        continue;
      }
      if (ch.nodeType !== 1) continue;
      const name = ch.localName.toLowerCase();
      if (SKIP.has(name)) continue;
      const id = ch.getAttribute('id');
      if (id && opts.anchorKey && !inHeading) {
        if (BLOCKS.has(name) || HEADINGS.has(name)) flush();
        b.anchors[opts.anchorKey(id)] ??= b.blocks.length;
      }
      if (name === 'br') { cur.text += ' '; cur.html += '<br>'; continue; }
      if (name === 'img' || name === 'image') {
        const src = ch.getAttribute('src') || ch.getAttribute('l:href') || ch.getAttribute('xlink:href') ||
          ch.getAttributeNS?.('http://www.w3.org/1999/xlink', 'href') || ch.getAttribute('href');
        if (!src || !opts.image) continue;
        const blob = await opts.image(src, ch).catch(() => null);
        if (blob) { flush(); b.image(blob, ch.getAttribute('alt') || ''); }
        continue;
      }
      if (name === 'svg') { await visit(ch, inHeading); continue; } // <svg><image href=…>
      if (name === 'hr' || name === 'empty-line') {
        if (inHeading) continue;
        flush();
        b.add('s');
        continue;
      }
      if (INLINE[name]) {
        const tag = INLINE[name];
        cur.html += `<${tag}>`;
        await visit(ch, inHeading);
        cur.html += `</${tag}>`;
        continue;
      }
      if (name === 'td' || name === 'th') { await visit(ch, inHeading); cur.text += ' '; cur.html += ' '; continue; }
      if (HEADINGS.has(name) && !inHeading) {
        flush();
        await visit(ch, true);
        curType = 'h';
        flush();
        continue;
      }
      if (BLOCKS.has(name)) {
        if (inHeading) { cur.text += ' '; cur.html += ' '; await visit(ch, true); continue; }
        flush();
        await visit(ch, false);
        if (cur.text.trim()) {
          if (name === 'subtitle' || isCentered(ch)) curType = 'c';
          flush();
        }
        continue;
      }
      await visit(ch, inHeading); // span, a, font ฯลฯ
    }
  };
  await visit(root, false);
  flush();
}

// ------------------------------------------------------------ EPUB
async function fromEpub(buf) {
  const files = await unzip(buf);
  const text = (p) => (files[p] ? decodeText(files[p]) : null);
  const container = parseXml(text('META-INF/container.xml') || '');
  const opfPath = container && firstTag(container, 'rootfile')?.getAttribute('full-path');
  const opf = opfPath && parseXml(text(opfPath) || '');
  if (!opf) throw new Error('ไฟล์ EPUB ไม่สมบูรณ์');

  const meta = (n) => firstTag(opf, n)?.textContent.trim() || '';
  const manifest = {};
  for (const it of byTag(opf, 'item')) {
    manifest[it.getAttribute('id')] = { href: resolvePath(opfPath, it.getAttribute('href')), type: it.getAttribute('media-type') || '', props: it.getAttribute('properties') || '' };
  }
  const spine = byTag(opf, 'itemref').map((r) => manifest[r.getAttribute('idref')]).filter((m) => m && /html|xml/.test(m.type));

  const imageBlob = (path) => (path && files[path] ? new Blob([files[path]], { type: imgType(path) || 'image/*' }) : null);
  let coverId = byTag(opf, 'meta').find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content');
  let coverItem = Object.values(manifest).find((m) => /cover-image/.test(m.props)) || manifest[coverId];
  const cover = coverItem && /^image\//.test(coverItem.type) ? imageBlob(coverItem.href) : null;

  const b = new Builder();
  const starts = {};
  for (const item of spine) {
    const src = text(item.href);
    if (!src) continue;
    const doc = parseXml(src, 'application/xhtml+xml') || parseXml(src, 'text/html');
    const body = doc && (firstTag(doc, 'body') || doc.documentElement);
    if (!body) continue;
    starts[item.href] = b.blocks.length;
    await domToBlocks(body, b, {
      image: async (s) => {
        if (s.startsWith('data:')) return dataUrlToBlob(s);
        const p = resolvePath(item.href, s);
        // ข้ามภาพหน้าปกที่ซ้ำกับปก ถ้าเป็นหน้าแรก
        return imageBlob(p);
      },
      anchorKey: (id) => item.href + '#' + id,
    });
  }

  // สารบัญ: nav ของ EPUB3 หรือ NCX ของ EPUB2
  const toc = [];
  const target = (base, href) => {
    const [p, frag] = (resolvePath(base, href) || '').split('#');
    const at = frag != null ? b.anchors[p + '#' + frag] : undefined;
    return at ?? starts[p];
  };
  const navItem = Object.values(manifest).find((m) => /\bnav\b/.test(m.props));
  const navDoc = navItem && parseXml(text(navItem.href) || '', 'application/xhtml+xml');
  const tocNav = navDoc && (byTag(navDoc, 'nav').find((n) => /toc/.test(n.getAttribute('epub:type') || n.getAttributeNS?.('http://www.idpf.org/2007/ops', 'type') || '')) || firstTag(navDoc, 'nav'));
  if (tocNav) {
    const walk = (ol, level) => {
      for (const li of [...ol.children].filter((c) => c.localName === 'li')) {
        const a = [...li.children].find((c) => c.localName === 'a' || c.localName === 'span');
        const blk = a?.getAttribute('href') ? target(navItem.href, a.getAttribute('href')) : undefined;
        if (a && blk != null) toc.push({ title: normalizeThai(a.textContent.replace(/\s+/g, ' ').trim()), block: blk, level });
        const sub = [...li.children].find((c) => c.localName === 'ol');
        if (sub && level < 2) walk(sub, level + 1);
      }
    };
    const ol = [...tocNav.children].find((c) => c.localName === 'ol');
    if (ol) walk(ol, 0);
  }
  if (!toc.length) {
    const ncxItem = Object.values(manifest).find((m) => /ncx/.test(m.type));
    const ncx = ncxItem && parseXml(text(ncxItem.href) || '');
    if (ncx) {
      const walk = (node, level) => {
        for (const np of [...node.children].filter((c) => c.localName === 'navPoint')) {
          const label = firstTag(np, 'text')?.textContent.trim();
          const src = [...np.children].find((c) => c.localName === 'content')?.getAttribute('src');
          const blk = src ? target(ncxItem.href, src) : undefined;
          if (label && blk != null) toc.push({ title: normalizeThai(label), block: blk, level });
          if (level < 2) walk(np, level + 1);
        }
      };
      const map = firstTag(ncx, 'navMap');
      if (map) walk(map, 0);
    }
  }
  const seen = new Set();
  return {
    title: meta('title'), author: meta('creator'), cover, blocks: b.blocks, images: b.images,
    toc: toc.filter((t) => t.title && !seen.has(t.block + t.title) && seen.add(t.block + t.title)),
  };
}

// ------------------------------------------------------------ DOCX
let mammothP;
function loadMammoth() {
  mammothP ??= new Promise((resolve, reject) => {
    if (globalThis.mammoth) return resolve(globalThis.mammoth);
    const s = document.createElement('script');
    s.src = new URL('./vendor/mammoth.browser.min.js', import.meta.url).href;
    s.onload = () => resolve(globalThis.mammoth);
    s.onerror = () => { mammothP = null; reject(new Error('โหลดตัวแปลง Word ไม่สำเร็จ')); };
    document.head.append(s);
  });
  return mammothP;
}

async function fromDocx(buf) {
  const mammoth = await loadMammoth();
  const { value } = await mammoth.convertToHtml({ arrayBuffer: buf });
  return fromHtmlString(value, { title: '' });
}

// ------------------------------------------------------------ HTML
async function fromHtml(buf) {
  const head = new TextDecoder('latin1').decode(new Uint8Array(buf).slice(0, 2048));
  const charset = head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1];
  return fromHtmlString(decodeText(buf, charset && !/utf-?8/i.test(charset) ? charset : undefined));
}

async function fromHtmlString(html, extra = {}) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const b = new Builder();
  await domToBlocks(doc.body || doc.documentElement, b, { image: async (s) => (s.startsWith('data:') ? dataUrlToBlob(s) : null) });
  const title = extra.title ?? (doc.querySelector('title')?.textContent.trim() || '');
  return { title, author: '', cover: null, blocks: b.blocks, images: b.images, toc: [] };
}

// ------------------------------------------------------------ FB2
async function fromFb2(buf) {
  const head = new TextDecoder('latin1').decode(new Uint8Array(buf).slice(0, 200));
  const enc = head.match(/encoding=["']([\w-]+)/i)?.[1];
  const doc = parseXml(decodeText(buf, enc && !/utf-?8/i.test(enc) ? enc : undefined));
  if (!doc) throw new Error('ไฟล์ FB2 ไม่สมบูรณ์');
  const bin = {};
  for (const x of byTag(doc, 'binary')) bin[x.getAttribute('id')] = () => b64ToBlob(x.textContent, x.getAttribute('content-type') || 'image/jpeg');
  const href = (el) => (el.getAttribute('l:href') || el.getAttribute('xlink:href') || el.getAttributeNS?.('http://www.w3.org/1999/xlink', 'href') || '').replace(/^#/, '');
  const info = firstTag(doc, 'title-info');
  const title = info && firstTag(info, 'book-title')?.textContent.trim();
  const authorEl = info && firstTag(info, 'author');
  const author = authorEl ? ['first-name', 'middle-name', 'last-name'].map((n) => firstTag(authorEl, n)?.textContent.trim()).filter(Boolean).join(' ') : '';
  const coverImg = info && firstTag(info, 'coverpage') && firstTag(firstTag(info, 'coverpage'), 'image');
  const cover = coverImg && bin[href(coverImg)]?.();
  const b = new Builder();
  for (const body of byTag(doc, 'body')) {
    await domToBlocks(body, b, { image: async (_s, el) => bin[href(el)]?.() || null });
  }
  return { title: title || '', author, cover, blocks: b.blocks, images: b.images, toc: [] };
}

// ------------------------------------------------------------ TXT
const TXT_HEADING = /^(ตอนที่|บทที่|ภาคที่|บทนำ|บทส่งท้าย|คำนำ|ปฐมบท|อารัมภบท|ปัจฉิมบท|chapter\b|part\b|prologue|epilogue)/i;

export function textToBlocks(text) {
  text = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const nonEmpty = lines.filter((l) => l.trim()).length;
  const blankRuns = (text.match(/\n[ \t]*\n/g) || []).length;
  const b = new Builder();
  const lineBlock = (l) => {
    const t = l.trim();
    if (t.length < 80 && TXT_HEADING.test(t)) b.add('h', t);
    else b.add('p', t);
  };
  if (blankRuns >= nonEmpty * 0.3) {
    // ย่อหน้าคั่นด้วยบรรทัดว่าง: บรรทัดที่อยู่ติดกันคือย่อหน้าเดียวกัน
    for (const chunk of text.split(/\n[ \t]*\n/)) {
      const ls = chunk.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!ls.length) continue;
      if (ls.length === 1) { lineBlock(ls[0]); continue; }
      b.add('p', ls.reduce((a, l) => joinLines(a, l), ''));
    }
  } else {
    for (const l of lines) if (l.trim()) lineBlock(l); // หนึ่งบรรทัด = หนึ่งย่อหน้า
  }
  return b.blocks;
}

async function fromTxt(buf) {
  return { title: '', author: '', cover: null, blocks: textToBlocks(decodeText(buf)), images: {}, toc: [] };
}

// ------------------------------------------------------------ Markdown
function mdInline(s) {
  let h = esc(s);
  h = h.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '<b>$2</b>')
    .replace(/(^|[^*\w])\*(?=\S)(.+?)(?<=\S)\*(?!\*)/g, '$1<i>$2</i>')
    .replace(/(^|[^_\w])_(?=\S)(.+?)(?<=\S)_(?!_)/g, '$1<i>$2</i>');
  const text = h.replace(/<\/?[bi]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return { text, html: h };
}

export function markdownToBlocks(md) {
  md = md.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, ''); // ตัด front matter
  const b = new Builder();
  let para = [];
  let fence = false;
  const flushPara = () => {
    if (!para.length) return;
    const { text, html } = mdInline(para.reduce((a, l) => joinLines(a, l), ''));
    b.add('p', text, html);
    para = [];
  };
  for (const raw of md.split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) { flushPara(); fence = !fence; continue; }
    if (fence) { if (raw.trim()) b.add('p', raw); continue; }
    const line = raw.trim();
    if (!line) { flushPara(); continue; }
    let m;
    if ((m = line.match(/^#{1,6}\s+(.*?)\s*#*$/))) { flushPara(); const { text, html } = mdInline(m[1]); b.add('h', text, html); continue; }
    if (/^([-*_])(\s*\1){2,}$/.test(line)) { flushPara(); b.add('s'); continue; }
    if ((m = line.match(/^(?:[-*+]|\d+[.)])\s+(.*)$/))) { flushPara(); const { text, html } = mdInline(m[1]); b.add('p', text, html); continue; }
    para.push(line.replace(/^>\s?/, ''));
  }
  flushPara();
  return b.blocks;
}

async function fromMarkdown(buf) {
  const blocks = markdownToBlocks(decodeText(buf));
  const title = blocks[0]?.type === 'h' ? blocks[0].text : '';
  return { title, author: '', cover: null, blocks, images: {}, toc: [] };
}

// ------------------------------------------------------------ CBZ
async function fromCbz(buf) {
  const files = await unzip(buf);
  const names = Object.keys(files).filter((n) => imgType(n) && !n.startsWith('__MACOSX/') && !/(^|\/)\./.test(n))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!names.length) throw new Error('ไม่พบภาพในไฟล์ CBZ');
  const images = {}, pages = [], dims = [];
  for (const [i, n] of names.entries()) {
    const key = 'p' + i;
    images[key] = new Blob([files[n]], { type: imgType(n) });
    pages.push(key);
    let d = [1000, 1414];
    try {
      const bmp = await createImageBitmap(images[key]);
      d = [bmp.width, bmp.height];
      bmp.close();
    } catch {}
    dims.push(d);
  }
  return { title: '', author: '', cover: images.p0, pages, dims, images, numPages: pages.length, blocks: [], toc: [] };
}
