// สร้าง dist/ สำหรับ deploy: คัดลอก public/ + ไลบรารี pdf.js + ฟอนต์ Sarabun
// แล้วใส่รายการไฟล์และเวอร์ชันลงใน sw.js
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIST = path.join(ROOT, 'dist');
const NM = path.join(ROOT, 'node_modules');
const PDFJS = path.join(NM, 'pdfjs-dist');
const FONTS = path.join(NM, '@fontsource', 'sarabun', 'files');

await rm(DIST, { recursive: true, force: true });
await cp(path.join(ROOT, 'public'), DIST, { recursive: true });

const vp = path.join(DIST, 'vendor', 'pdfjs');
await mkdir(vp, { recursive: true });
for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) await cp(path.join(PDFJS, 'build', f), path.join(vp, f));
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) await cp(path.join(PDFJS, d), path.join(vp, d), { recursive: true });
await cp(path.join(PDFJS, 'LICENSE'), path.join(vp, 'LICENSE'));

await cp(path.join(NM, 'fflate', 'esm', 'browser.js'), path.join(DIST, 'vendor', 'fflate.js'));
await cp(path.join(NM, 'mammoth', 'mammoth.browser.min.js'), path.join(DIST, 'vendor', 'mammoth.browser.min.js'));

const vf = path.join(DIST, 'vendor', 'fonts');
await mkdir(vf, { recursive: true });
for (const sub of ['thai', 'latin']) for (const w of [400, 600]) {
  const f = `sarabun-${sub}-${w}-normal.woff2`;
  await cp(path.join(FONTS, f), path.join(vf, f));
}
await cp(path.join(NM, '@fontsource', 'sarabun', 'LICENSE'), path.join(vf, 'LICENSE')).catch(() => {});

// รายการไฟล์ที่ service worker เก็บไว้ล่วงหน้า (ไม่รวมไฟล์เสริมของ pdf.js ที่โหลดเมื่อใช้)
// index.html เก็บในชื่อ './' เพราะ Workers redirect /index.html → / และ response ที่ผ่าน redirect ใช้ตอบการเปิดหน้าไม่ได้
async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}
const rel = (p) => path.relative(DIST, p).split(path.sep).join('/');
const files = (await walk(DIST)).map(rel).filter((f) =>
  !/^vendor\/pdfjs\/(cmaps|standard_fonts|wasm|iccs)\//.test(f) &&
  !['sw.js', '_headers', 'index.html'].includes(f) && !/LICENSE$/.test(f)).sort();

const hash = createHash('sha256');
for (const f of ['index.html', ...files]) hash.update(f).update(await readFile(path.join(DIST, f)));
const version = hash.digest('hex').slice(0, 10);
const precache = ['./', ...files.map((f) => './' + f)];

const swPath = path.join(DIST, 'sw.js');
const sw = (await readFile(swPath, 'utf8'))
  .replace("'__VERSION__'", JSON.stringify(version))
  .replace('__PRECACHE__', JSON.stringify(precache, null, 2));
await writeFile(swPath, sw);

const total = (await walk(DIST)).length;
console.log(`dist/ พร้อม: ${total} ไฟล์, precache ${precache.length} รายการ, เวอร์ชัน ${version}`);
