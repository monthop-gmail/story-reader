// เก็บหนังสือไว้ใน IndexedDB ของเบราว์เซอร์
//   books: ข้อมูลเล่ม (ไม่มีตัวไฟล์ เพื่อให้โหลดชั้นหนังสือได้เร็ว)
//   files: ตัวไฟล์ PDF (Blob)
//   texts: ผลจัดหน้าโหมดอ่านที่คำนวณไว้แล้ว

const DB_NAME = 'story-reader';
let dbp;

function open() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('books', { keyPath: 'id' });
      db.createObjectStore('files');
      db.createObjectStore('texts');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name, mode = 'readonly') {
  return (await open()).transaction(name, mode).objectStore(name);
}

export async function listBooks() {
  const books = await wrap((await store('books')).getAll());
  return books.sort((a, b) => (b.openedAt || b.addedAt) - (a.openedAt || a.addedAt));
}

export async function getBook(id) {
  return wrap((await store('books')).get(id));
}

export async function putBook(book) {
  return wrap((await store('books', 'readwrite')).put(book));
}

export async function updateBook(id, patch) {
  const db = await open();
  const tx = db.transaction('books', 'readwrite');
  const os = tx.objectStore('books');
  const book = await wrap(os.get(id));
  if (!book) return null;
  Object.assign(book, patch);
  os.put(book);
  return book;
}

export async function addBook(book, blob) {
  const db = await open();
  const tx = db.transaction(['books', 'files'], 'readwrite');
  tx.objectStore('books').put(book);
  tx.objectStore('files').put(blob, book.id);
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(book);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('บันทึกไม่สำเร็จ (พื้นที่อาจไม่พอ)'));
  });
}

export async function getFile(id) {
  return wrap((await store('files')).get(id));
}

export async function getText(id) {
  return wrap((await store('texts')).get(id));
}

export async function putText(id, value) {
  return wrap((await store('texts', 'readwrite')).put(value, id));
}

export async function deleteBook(id) {
  const db = await open();
  const tx = db.transaction(['books', 'files', 'texts'], 'readwrite');
  for (const s of ['books', 'files', 'texts']) tx.objectStore(s).delete(id);
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
