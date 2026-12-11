// อ่านออกเสียงด้วยเสียงที่มีในเครื่อง (Web Speech API)
// พูดทีละย่อหน้า และแบ่งย่อหน้ายาวเป็นช่วงสั้น ๆ เพราะ Chrome มักหยุดเองเมื่อพูดยาวเกิน ~15 วินาที

export const ttsSupported = 'speechSynthesis' in globalThis && 'SpeechSynthesisUtterance' in globalThis;

function chunks(text, max = 180) {
  const parts = text.split(/(?<=[\s.!?。…"”’)])/);
  const out = [];
  let cur = '';
  for (const p of parts) {
    if ((cur + p).length > max && cur.trim()) { out.push(cur.trim()); cur = ''; }
    cur += p;
    while (cur.length > max * 1.5) { out.push(cur.slice(0, max)); cur = cur.slice(max); } // ข้อความไทยยาวไม่มีช่องว่าง
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function listVoices() {
  if (!ttsSupported) return [];
  const all = speechSynthesis.getVoices();
  const th = all.filter((v) => /^th\b/i.test(v.lang));
  return [...th, ...all.filter((v) => !th.includes(v))];
}

export class Speaker {
  /** opts.texts: () => [{text, type}],  opts.onBlock(i),  opts.onState('playing'|'stopped') */
  constructor(opts) {
    this.opts = opts;
    this.index = -1;
    this.playing = false;
    this.rate = 1;
    this.voiceURI = null;
    this.gen = 0;
    this.lock = null;
  }

  start(index) {
    this.stop(true);
    this.index = index;
    this.playing = true;
    this.opts.onState?.('playing');
    this.keepAwake(true);
    this.speakBlock();
  }

  stop(silent = false) {
    this.gen++;
    speechSynthesis.cancel();
    if (this.playing && !silent) this.opts.onState?.('stopped');
    this.playing = false;
    this.keepAwake(false);
  }

  toggle(fromIndex) {
    if (this.playing) this.stop();
    else this.start(this.index >= 0 ? this.index : fromIndex);
  }

  skip(delta) {
    const blocks = this.opts.texts();
    let i = this.index + delta;
    while (blocks[i] && !blocks[i].text) i += delta;
    if (!blocks[i]) return;
    if (this.playing) this.start(i);
    else { this.index = i; this.opts.onBlock?.(i); }
  }

  setRate(r) { this.rate = r; if (this.playing) this.start(this.index); }
  setVoice(uri) { this.voiceURI = uri; if (this.playing) this.start(this.index); }

  speakBlock() {
    const blocks = this.opts.texts();
    while (blocks[this.index] && !blocks[this.index].text) this.index++;
    const b = blocks[this.index];
    if (!b) { this.stop(); this.index = -1; return; }
    this.opts.onBlock?.(this.index);
    const gen = this.gen;
    const parts = chunks(b.text);
    const voice = listVoices().find((v) => v.voiceURI === this.voiceURI) || listVoices().find((v) => /^th\b/i.test(v.lang));
    let k = 0;
    const next = () => {
      if (gen !== this.gen) return;
      if (k >= parts.length) { this.index++; this.speakBlock(); return; }
      const u = new SpeechSynthesisUtterance(parts[k++]);
      u.lang = voice?.lang || 'th-TH';
      if (voice) u.voice = voice;
      u.rate = this.rate;
      u.onend = next;
      u.onerror = (e) => { if (e.error !== 'interrupted' && e.error !== 'canceled') next(); };
      speechSynthesis.speak(u);
    };
    next();
  }

  async keepAwake(on) {
    try {
      if (on && !this.lock && navigator.wakeLock) this.lock = await navigator.wakeLock.request('screen');
      else if (!on && this.lock) { await this.lock.release(); this.lock = null; }
    } catch {}
  }
}
