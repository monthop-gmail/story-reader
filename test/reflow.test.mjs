import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { normalizeThai, reflowPages } from '../public/reflow.js';

const item = (str, x, y, h = 16, width = str.length * 7, hasEOL = true) => ({ str, transform: [h, 0, 0, h, x, y], width, height: h, hasEOL });

test('normalizeThai แก้ "ำ" ที่ถูกแยกเป็นนิคหิต + สระอา', () => {
  assert.equal(normalizeThai('สําหรับ'), 'สำหรับ');
  assert.equal(normalizeThai('นํ้า'), 'น้ำ');
  assert.equal(normalizeThai('น้ํา'), 'น้ำ');
  assert.equal(normalizeThai('ลำปาง'), 'ลำปาง');
});

test('แยกย่อหน้าจากการย่อหน้า และต่อบรรทัดไทยโดยไม่เติมช่องว่าง', () => {
  const page = { width: 595, height: 842, items: [
    item('1', 525, 796, 11),
    item('ตอนที่ 1 : ทดสอบ', 230, 740, 18),
    item('ย่อหน้าแรกบรรทัดหนึ่ง ยาวเต็มบรรทัดจนถึงขอบขวาของหน้ากระดาษนะ', 92, 700, 16, 430),
    item('ต่อบรรทัดสอง', 56, 678, 16, 120),
    item('ย่อหน้าที่สอง', 92, 656, 16, 200),
  ] };
  const blocks = reflowPages([page]);
  assert.deepEqual(blocks.map((b) => b.type), ['h', 'p', 'p']);
  assert.equal(blocks[0].text, 'ตอนที่ 1 : ทดสอบ');
  assert.equal(blocks[1].text, 'ย่อหน้าแรกบรรทัดหนึ่ง ยาวเต็มบรรทัดจนถึงขอบขวาของหน้ากระดาษนะต่อบรรทัดสอง');
  assert.ok(!blocks.some((b) => b.text === '1'), 'เลขหน้าต้องถูกตัดออก');
});

test('ย่อหน้าที่ข้ามหน้าถูกต่อเป็นย่อหน้าเดียว', () => {
  const full = 'ข้อความเต็มบรรทัด'.repeat(3);
  const p1 = { width: 595, height: 842, items: [item(full, 92, 700, 16, 430), item(full, 56, 678, 16, 470)] };
  const p2 = { width: 595, height: 842, items: [item('จบย่อหน้า', 56, 764, 16, 100), item('ย่อหน้าใหม่', 92, 742, 16, 100)] };
  const blocks = reflowPages([p1, p2]);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].page, 1);
  assert.ok(blocks[0].text.endsWith('จบย่อหน้า'));
  assert.equal(blocks[1].page, 2);
});

test('บรรทัดจุดกลายเป็นตัวคั่นฉาก', () => {
  const page = { width: 595, height: 842, items: [item('ย่อหน้า', 92, 700, 16, 100), item('...........................', 109, 678, 16, 370)] };
  assert.equal(reflowPages([page]).at(-1).type, 's');
});

// เทียบกับ PDF จริงที่มีข้อความอ้างอิงแยกบท (ไม่บังคับ)
//   SAMPLE_PDF=ไฟล์.pdf SAMPLE_CHAPTERS=โฟลเดอร์ที่มี *.md (หัวเรื่องขึ้นต้นด้วย #) npm test
const NOVEL = process.env.SAMPLE_PDF || '';
const CHAPTERS = process.env.SAMPLE_CHAPTERS || '';
test('PDF ตัวอย่าง: หัวเรื่องครบ และย่อหน้าตรงกับข้อความอ้างอิงอย่างน้อย 97%', { skip: !(NOVEL && existsSync(NOVEL) && existsSync(CHAPTERS)) && 'ไม่ได้ตั้ง SAMPLE_PDF / SAMPLE_CHAPTERS' }, async () => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ data: new Uint8Array(readFileSync(NOVEL)), isEvalSupported: false, verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    const vp = p.getViewport({ scale: 1 });
    pages.push({ width: vp.width, height: vp.height, items: (await p.getTextContent()).items });
  }
  const blocks = reflowPages(pages);
  const headings = blocks.filter((b) => b.type === 'h' && b.text.startsWith('ตอนที่'));
  if (process.env.SAMPLE_HEADINGS) assert.equal(headings.length, +process.env.SAMPLE_HEADINGS);
  assert.ok(!blocks.some((b) => /ํา/.test(b.text)), 'ต้องไม่เหลือ นิคหิต+สระอา');

  const strip = (s) => s.replace(/\s/g, '');
  const ours = new Set(blocks.map((b) => strip(b.text)));
  const ref = readdirSync(CHAPTERS).filter((f) => f.endsWith('.md')).flatMap((f) =>
    readFileSync(`${CHAPTERS}/${f}`, 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#')));
  const matched = ref.filter((l) => ours.has(strip(l))).length;
  assert.ok(matched / ref.length >= 0.97, `ตรง ${matched}/${ref.length}`);
  await doc.destroy();
});

test('TXT และ Markdown แปลงเป็นย่อหน้า/หัวเรื่อง', async () => {
  const { textToBlocks, markdownToBlocks } = await import('../public/formats.js');
  const t = textToBlocks('ตอนที่ 1 : เริ่ม\n\nบรรทัดหนึ่ง\nบรรทัดสอง\n\n***\n\nย่อหน้าใหม่');
  assert.deepEqual(t.map((b) => b.type), ['h', 'p', 's', 'p']);
  assert.equal(t[1].text, 'บรรทัดหนึ่งบรรทัดสอง');
  const m = markdownToBlocks('# ชื่อเรื่อง\n\nข้อความ **หนา** และ *เอียง*\n\n---\n\n- ข้อหนึ่ง');
  assert.deepEqual(m.map((b) => b.type), ['h', 'p', 's', 'p']);
  assert.equal(m[1].html, 'ข้อความ <b>หนา</b> และ <i>เอียง</i>');
  assert.equal(m[1].text, 'ข้อความ หนา และ เอียง');
});
