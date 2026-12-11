// แปลงข้อความจาก pdf.js (getTextContent) เป็นย่อหน้าสำหรับโหมดอ่าน
// เป็นฟังก์ชันล้วน ไม่แตะ DOM — ใช้ได้ทั้งในเบราว์เซอร์และใน node (test/)

export const REFLOW_VERSION = 3;

// แก้ลำดับอักขระไทยที่ PDF บางไฟล์เก็บมาผิด
export function normalizeThai(s) {
  return s
    // "ำ" ที่ถูกแยกเป็น นิคหิต + (วรรณยุกต์) + สระอา  เช่น สําหรับ, นํ้า
    .replace(/ํ([่-๋]?)า/g, '$1ำ')
    // วรรณยุกต์มาก่อนนิคหิต
    .replace(/([่-๋])ํา/g, '$1ำ')
    // "ำ" ที่ฟอนต์ไม่ได้ผูก Unicode ไว้ กลายเป็นช่องว่าง + สระอา เช่น "ท าให้", "น ้า"
    // แก้ได้เสมอ เพราะไม่มีคำไทยขึ้นต้นด้วยสระอาหรือวรรณยุกต์
    .replace(/([\u0E01-\u0E2E]) ([\u0E48-\u0E4B]?)\u0E32/g, '$1$2\u0E33')
    // สระ/วรรณยุกต์ซ้ำติดกัน (พบในไฟล์ส่งออกบางตัว)
    .replace(/([ัิ-ฺ็-๎])\1+/g, '$1')
    .replace(/[ \t ]+/g, ' ');
}

const THAI = /[฀-๿]/;

// ---- ซ่อม "ำ" ที่หายไปทั้งตัว (เหลือแค่ "า") เช่น "ทาให้" → "ทำให้"
// ใช้เฉพาะคำ/วลีที่รูปที่ถูกตัดไม่ชนกับคำจริง และใช้เมื่อทั้งเอกสารมีอาการนี้เท่านั้น
const SARA_AM_WORDS = `สำคัญ สำเร็จ สำหรับ สำรวม สำรวจ สำนึก สำนัก สำเนา สำนวน สำเนียง สำราญ สำรอง สำแดง สำลัก สำเหนียก
ดำเนิน ดำรง ดำริ ดำรัส
กำลัง กำหนด กำเนิด กำไร กำจัด กำชับ กำแพง กำปั้น กำมือ กำกับ
จำเป็น จำนวน จำได้ จำไว้ จำแนก จำกัด จำเพาะ จำศีล จำพรรษา จำต้อง จดจำ ความจำ จำเริญ
ทำให้ ทำไม ทำงาน ทำการ ทำความ ทำบุญ ทำสมาธิ ทำใจ ทำอะไร ทำได้ ทำจิต ทำดี ทำชั่ว ทำกรรม ทำตาม ทำตัว ทำหน้าที่
ทำนอง ทำลาย ทำเป็น ทำอย่าง ทำแล้ว ทำกัน ทำเอง ทำทุก ทำเช่น ทำสิ่ง ทำต่อ กระทำ การทำ ทำนาย ทำเนียบ
คำว่า คำพูด คำสอน คำถาม คำตอบ คำสั่ง คำนวณ คำนึง คำนับ คำอธิบาย คำกล่าว คำบรรยาย คำภาวนา คำเตือน คำขอ
แนะนำ นำพา ผู้นำ นำเสนอ ชักนำ ชี้นำ นำเอา ประจำ
ลำบาก ลำดับ ลำพัง ลำไย ลำธาร ลำตัว ลำคอ อำนาจ อำนวย อำลา อำเภอ ชำนาญ ชำระ ชำรุด ชำเลือง
ตำแหน่ง ตำรา ตำรวจ ตำนาน ตำหนิ ตำบล บำเพ็ญ บำรุง บำบัด บำนาญ รำลึก รำคาญ รำพึง
น้ำใจ น้ำตา น้ำเสียง น้ำหนัก น้ำมัน น้ำฝน ซ้ำซ้อน ซ้ำเติม ซ้ำอีก ร่ำรวย ร่ำเรียน ร่ำไห้ ครอบงำ ย่ำแย่ ล้ำค่า ล้ำเลิศ
ชุ่มฉ่ำ พร่ำสอน อิ่มหนำ ขำขัน กล้ำกลืน ต่ำต้อย ต่ำช้า`.split(/\s+/);
const SARA_AM_MAP = new Map(SARA_AM_WORDS.map((w) => [w.replace(/\u0E33/g, '\u0E32'), w]));
const SARA_AM_RE = new RegExp([...SARA_AM_MAP.keys()].sort((a, b) => b.length - a.length).join('|'), 'g');

const SARA_AM_OK_RE = new RegExp(SARA_AM_WORDS.sort((a, b) => b.length - a.length).join('|'), 'g');

/** เอกสารนี้ "ำ" หายทั้งตัวหรือไม่: เทียบคำในรายการ รูปที่ถูกตัด vs รูปที่ถูก
 *  เอกสารปกติแทบไม่มีรูปที่ถูกตัดเลย (เช่น "สาคัญ", "ทาให้") */
export function missingSaraAm(texts) {
  let broken = 0, ok = 0;
  for (const t of texts) {
    broken += (t.match(SARA_AM_RE) || []).length;
    ok += (t.match(SARA_AM_OK_RE) || []).length;
  }
  return broken >= 5 && broken >= (broken + ok) * 0.1;
}

export function repairSaraAm(text) {
  return text.replace(SARA_AM_RE, (m) => SARA_AM_MAP.get(m));
}

/** ซ่อมทั้งชุดบล็อก ถ้าตรวจพบอาการ (แก้ text และ html) */
export function repairBlocks(blocks) {
  if (!missingSaraAm(blocks.map((b) => b.text || ''))) return false;
  for (const b of blocks) {
    if (b.text) b.text = repairSaraAm(b.text);
    if (b.html) b.html = repairSaraAm(b.html);
  }
  return true;
}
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

// ---- วรรณยุกต์ตัวสูงที่ฟอนต์ผูกไว้กับรหัสควบคุม (\x01–\x1F) แทนอักษรไทย
// พบในไฟล์ที่ export จาก Word ด้วยฟอนต์ Cordia/Angsana ฯลฯ: "ที่" ออกมาเป็น "ที\x1e", "นั้น" เป็น "นั \x17น"
// รหัสต่างกันไปตามฟอนต์ย่อยแต่ละตัว จึงเดาแยกทีละ (ฟอนต์, รหัส) โดยลองแทนด้วยวรรณยุกต์แต่ละตัว
// แล้วนับว่าแบบไหนทำให้เกิดคำที่ใช้บ่อยมากที่สุด
const CTRL = /[\x01-\x08\x0B\x0C\x0E-\x1F]/;
const TONES = ['\u0E48', '\u0E49', '\u0E4A', '\u0E4B', '\u0E4C'];
const TONE_WORDS = `ที่ นี่ นี้ นั่น นั้น ขึ้น เรื่อง หนึ่ง เมื่อ นั่ง เกี่ยว สิ่ง ยิ่ง เริ่ม ทั้ง ตั้ง ครั้ง ขั้น งั้น เนื่อง
เสื่อม เชื่อ เพื่อ ซึ่ง อื่น พื้น ดื่ม กี่ เดี๋ยว ครึ่ง พึ่ง บึ้ง ปั้น กั้น สั้น ชั้น อั้น มั่น หมั่น มั่ง ดั่ง สั่ง
คั่น ลื่น ตื่น ยื่น คลื่น เงื่อน เสื้อ เนื้อ เหนื่อย เบื่อ เลื่อน เลี่ยง เปลี่ยน เที่ยว เพี้ยน เสี่ยง ที่ จี๊ด ปี๊บ
ติ๊ก ชิ้น ลิ้น กลิ่น ดิ้น สิ้น ปิ่น ลิ่ม บริบูรณ์ ศักดิ์ สิทธิ์ ฤทธิ์`.split(/\s+/);

// วรรณยุกต์ที่หายไปทั้งตัว (ไม่มีแม้แต่รหัส) ในไฟล์ที่มีอาการข้างบน — เฉพาะรูปที่ไม่ชนกับคำจริง
const TONE_REPAIR = [[/ทีจะ/g, 'ที่จะ'], [/ทีสุด/g, 'ที่สุด'], [/เรือง/g, 'เรื่อง'], [/หนึง/g, 'หนึ่ง'], [/เพือ/g, 'เพื่อ'],
  [/เมือ(?!ง)/g, 'เมื่อ'], [/ขึน/g, 'ขึ้น'], [/เริม/g, 'เริ่ม'], [/ครัง/g, 'ครั้ง'], [/เกียว/g, 'เกี่ยว'],
  [/ทังหมด/g, 'ทั้งหมด'], [/ทังนี/g, 'ทั้งนี้'], [/ทังสิ/g, 'ทั้งสิ'], [/เนืองจาก/g, 'เนื่องจาก'], [/เชือ(?!ก|ม|ด)/g, 'เชื่อ']];

function fixControlTones(pages) {
  const prevThai = /[\u0E01-\u0E4E]/;
  // 1) รวบรวมบริบทของแต่ละ (ฟอนต์, รหัส)
  const ctx = new Map();
  for (const pg of pages) {
    for (const it of pg.items) {
      if (!it.str || !CTRL.test(it.str)) continue;
      const s = it.str;
      for (let i = 0; i < s.length; i++) {
        if (!CTRL.test(s[i])) continue;
        const key = (it.fontName || '') + '|' + s[i];
        let before = s.slice(Math.max(0, i - 4), i).replace(/ $/, '');
        const after = s.slice(i + 1, i + 3);
        const list = ctx.get(key) || [];
        if (list.length < 400) list.push([before, after]);
        ctx.set(key, list);
      }
    }
  }
  if (!ctx.size) return false;
  // 2) เลือกวรรณยุกต์ที่ให้คำที่รู้จักมากที่สุด
  const map = new Map();
  for (const [key, list] of ctx) {
    let best = null, bestScore = 0;
    for (const t of TONES) {
      let score = 0;
      for (const [b, a] of list) {
        const w = b + t + a;
        if (TONE_WORDS.some((x) => x.includes(t) && w.includes(x))) score++;
      }
      if (score > bestScore) { bestScore = score; best = t; }
    }
    if (best && bestScore >= Math.min(3, list.length)) map.set(key, best);
  }
  // 3) แทนที่ และตัดช่องว่างที่ pdf.js แทรกไว้หน้าวรรณยุกต์ (เพราะวรรณยุกต์ถูกวางย้อนกลับไปบนตัวก่อนหน้า)
  for (const pg of pages) {
    for (const it of pg.items) {
      if (!it.str || !CTRL.test(it.str)) continue;
      let out = '';
      for (const ch of it.str) {
        if (!CTRL.test(ch)) { out += ch; continue; }
        const tone = map.get((it.fontName || '') + '|' + ch);
        if (!tone) continue;
        if (out.endsWith(' ') && prevThai.test(out.at(-2) || '')) out = out.slice(0, -1);
        out += tone;
      }
      it.str = out;
    }
  }
  return map.size > 0;
}

/**
 * pages: [{ width, height, items }]  (items จาก page.getTextContent())
 * คืนค่า: [{ type: 'h' | 'p' | 'c' | 's', text, page }]   page นับจาก 1
 *   h = หัวเรื่อง (ตัวใหญ่กว่าเนื้อหา), c = บรรทัดจัดกลาง, s = ตัวคั่นฉาก (บรรทัดจุด/ขีด), p = ย่อหน้า
 */
export function reflowPages(pages) {
  const toneFont = fixControlTones(pages);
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
  if (toneFont) for (const b of blocks) for (const [re, to] of TONE_REPAIR) b.text = b.text.replace(re, to);
  repairBlocks(blocks);
  return blocks;
}
