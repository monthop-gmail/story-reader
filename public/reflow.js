// แปลงข้อความจาก pdf.js (getTextContent) เป็นย่อหน้าสำหรับโหมดอ่าน
// เป็นฟังก์ชันล้วน ไม่แตะ DOM — ใช้ได้ทั้งในเบราว์เซอร์และใน node (test/)

export const REFLOW_VERSION = 1;

// แก้ลำดับอักขระไทยที่ PDF บางไฟล์เก็บมาผิด
export function normalizeThai(s) {
  return s
    // "ำ" ที่ถูกแยกเป็น นิคหิต + (วรรณยุกต์) + สระอา  เช่น สําหรับ, นํ้า
    .replace(/ํ([่-๋]?)า/g, '$1ำ')
    // วรรณยุกต์มาก่อนนิคหิต
    .replace(/([่-๋])ํา/g, '$1ำ')
    // สระ/วรรณยุกต์ซ้ำติดกัน (พบในไฟล์ส่งออกบางตัว)
    .replace(/([ัิ-ฺ็-๎])\1+/g, '$1')
    .replace(/[ \t ]+/g, ' ');
}

const THAI = /[฀-๿]/;
export const SEPARATOR = /^[.…\-_*~•·=○●◦#\s]{3,}$/;
const PAGE_NUM = /^[\s\-–—|•·.]*(?:หน้า\s*)?[\d๐-๙]{1,4}(?:\s*(?:\/|of|จาก)\s*[\d๐-๙]{1,4})?[\s\-–—|•·.]*$/i;

// รวม text items ของหนึ่งหน้าเป็นบรรทัด
export function itemsToLines(items) {
  const lines = [];
  let cur = null;
  const flush = () => {
    if (cur && cur.text.trim()) { cur.text = cur.text.replace(/\s+$/, ''); lines.push(cur); }
    cur = null;
  };
  for (const it of items) {
    const str = it.str ?? '';
    if (str) {
      const x = it.transform[4], y = it.transform[5];
      const h = Math.abs(it.height) || Math.hypot(it.transform[2], it.transform[3]) || 10;
      if (cur && Math.abs(y - cur.y) > 0.5 * Math.max(h, cur.h)) flush();
      if (!cur) {
        cur = { text: '', x, y, h, right: x };
      } else {
        const gap = x - cur.right;
        if (gap > 0.25 * h && !/\s$/.test(cur.text) && !/^\s/.test(str)) cur.text += ' ';
      }
      if (!cur.text) cur.x = x;
      cur.text += str;
      cur.h = Math.max(cur.h, h);
      cur.right = Math.max(cur.right, x + (it.width || 0));
    }
    if (it.hasEOL) flush();
  }
  flush();
  return lines;
}

function mode(values) {
  const m = new Map();
  let best = null, bestN = 0;
  for (const [v, w] of values) {
    const n = (m.get(v) || 0) + w;
    m.set(v, n);
    if (n > bestN) { bestN = n; best = v; }
  }
  return best;
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

export function joinLines(a, b) {
  if (!a) return b;
  if (/\s$/.test(a) || /^\s/.test(b)) return a + b;
  const last = a.slice(-1), first = b[0];
  // ภาษาไทยตัดบรรทัดที่ขอบคำโดยไม่มีช่องว่าง จึงต่อกันตรง ๆ
  if (THAI.test(last) || THAI.test(first)) return a + b;
  if (last === '-') return a.slice(0, -1) + b; // คำอังกฤษที่ตัดด้วยยัติภังค์
  return a + ' ' + b;
}

/**
 * pages: [{ width, height, items }]  (items จาก page.getTextContent())
 * คืนค่า: [{ type: 'h' | 'p' | 'c' | 's', text, page }]   page นับจาก 1
 *   h = หัวเรื่อง (ตัวใหญ่กว่าเนื้อหา), c = บรรทัดจัดกลาง, s = ตัวคั่นฉาก (บรรทัดจุด/ขีด), p = ย่อหน้า
 */
export function reflowPages(pages) {
  // 1) บรรทัดของแต่ละหน้า
  const perPage = pages.map((pg) => {
    const lines = itemsToLines(pg.items);
    return lines.filter((l) => {
      const nearEdge = l.y > pg.height * 0.9 || l.y < pg.height * 0.1;
      return !(nearEdge && PAGE_NUM.test(l.text));
    });
  });

  // 2) หัว/ท้ายกระดาษที่ซ้ำกันหลายหน้า
  const n = pages.length;
  if (n >= 4) {
    const key = (l) => l.text.replace(/[\d๐-๙]+/g, '#').trim();
    const count = new Map();
    for (const lines of perPage) {
      const ends = new Set([lines[0], lines[lines.length - 1]].filter(Boolean).map(key));
      for (const k of ends) count.set(k, (count.get(k) || 0) + 1);
    }
    const limit = Math.max(3, n * 0.3);
    perPage.forEach((lines, i) => {
      for (const idx of [lines.length - 1, 0]) {
        const l = lines[idx];
        if (l && (count.get(key(l)) || 0) >= limit) lines.splice(idx, 1);
      }
      perPage[i] = lines;
    });
  }

  // 3) ค่ากลางของเนื้อหา
  const all = perPage.flat();
  if (!all.length) return [];
  const bodyH = mode(all.map((l) => [Math.round(l.h), l.text.length])) || 12;
  const body = all.filter((l) => Math.abs(l.h - bodyH) < bodyH * 0.12);
  const bodyLeft = mode(body.map((l) => [Math.round(l.x), l.text.length])) ?? 0;
  const bodyRight = percentile(body.map((l) => l.right), 0.9);
  const bodyWidth = Math.max(1, bodyRight - bodyLeft);
  const gaps = [];
  for (const lines of perPage) {
    for (let i = 1; i < lines.length; i++) {
      const d = lines[i - 1].y - lines[i].y;
      if (d > 0 && Math.abs(lines[i].h - bodyH) < bodyH * 0.12) gaps.push(d);
    }
  }
  const lineGap = percentile(gaps, 0.5) || bodyH * 1.4;

  // 4) จัดประเภทบรรทัดแล้วรวมเป็นย่อหน้า
  const blocks = [];
  let open = null; // ย่อหน้าที่ยังต่อได้
  let prev = null;
  perPage.forEach((lines, pi) => {
    lines.forEach((l, li) => {
      const text = normalizeThai(l.text).trim();
      if (!text) return;
      const isHeading = l.h >= bodyH * 1.1 && text.length < 160;
      const leftPad = l.x - bodyLeft, rightPad = bodyRight - l.right;
      const centered = !isHeading && leftPad > bodyWidth * 0.12 && rightPad > bodyWidth * 0.12 &&
        Math.abs(leftPad - rightPad) < bodyWidth * 0.12;
      const indented = leftPad > bodyH * 0.6;

      if (SEPARATOR.test(text)) {
        blocks.push({ type: 's', text: '', page: pi + 1 });
        open = null;
      } else if (isHeading) {
        const last = blocks[blocks.length - 1];
        // หัวเรื่องหลายบรรทัดติดกัน → รวมเป็นอันเดียว
        if (last && last.type === 'h' && prev && prev.heading && li > 0) last.text = joinLines(last.text + ' ', text);
        else blocks.push({ type: 'h', text, page: pi + 1 });
        open = null;
      } else if (centered) {
        blocks.push({ type: 'c', text, page: pi + 1 });
        open = null;
      } else {
        let brk = !open || indented;
        if (!brk && prev) {
          const samePage = li > 0;
          if (samePage && prev.y - l.y > lineGap * 1.5) brk = true;
          if (prev.right < bodyRight - bodyH * 3) brk = true; // บรรทัดก่อนหน้าสั้น = จบย่อหน้า
        }
        if (brk) {
          open = { type: 'p', text, page: pi + 1 };
          blocks.push(open);
        } else {
          open.text = joinLines(open.text, text);
        }
      }
      prev = { y: l.y, right: l.right, heading: isHeading };
    });
  });
  for (const b of blocks) b.text = b.text.replace(/ {2,}/g, ' ');
  return blocks;
}
