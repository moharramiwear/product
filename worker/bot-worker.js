// ══════════════════════════════════════════════════════════════════
// ربات تلگرام «پوشاک محرمی» — نسخهٔ Cloudflare Worker (پاسخ لحظه‌ای)
// ════════════════════ رابط دکمه‌های شیشه‌ای (اینلاین) ═══════════════
// کل رابط کاربری = دکمه‌های اینلاین زیر پیام‌ها؛ هیچ عملیاتی با دستور / نیست.
// تنها استثنا: /start برای شروع گفتگو (الزام تلگرام).
//
// callback_data ها (≤64 بایت):
//   menu|canc|noop|add|skip|back|list|edit|del|site|admin|ain|arem|yes|no
//   np:<vw|ed|dl>:<page>      ناوبری صفحه‌ها
//   vw:<id>:<page>            مشاهدهٔ محصول
//   ed:<id>                   انتخاب محصول برای ویرایش
//   dl:<id>:<page>            انتخاب محصول برای حذف
//   fld:<field>               انتخاب فیلد برای ویرایش
//   amz:1 | amz:0             شگفت‌انگیز بله/خیر
//   arm:<adminId>             حذف ادمین
//   dfy:<draftId>             تکمیل مشخصات پیش‌نویس روبیکا
//   dfr:<draftId>             رد کردن پیش‌نویس روبیکا
//
// داده‌ها: KV (state/products/admins) + پوش خودکار به گیت‌هاب
// (products.json و images/p<id>.jpg) → سایت GitHub Pages خودکار به‌روز.
// وبهوک تلگرام → جواب فوری (به‌جای هر ۵ دقیقه).
// ══════════════════════════════════════════════════════════════════
// متغیرهای لازم (Settings → Variables):
//   BOT_TOKEN      توکن ربات تلگرام
//   GH_TOKEN       توکن گیت‌هاب (Contents: read & write)
//   GH_REPO        moharramiwear/product
//   SITE_URL       https://moharramiwear.github.io/product/
//   WEBHOOK_SECRET رشتهٔ تصادفی برای تأیید وبهوک
//   RUBIKA_TOKEN   توکن بات روبیکا (poll کانال فروشگاه)
//   RUBIKA_CHANNEL chat_id کانال روبیکا (منبع عکس‌های محصول)
// اتصال KV namespace با نام BOT_KV لازم است.
// Cron Trigger هر دقیقه کانال روبیکا را poll می‌کند: عکس جدید کانال
// → پیش‌نویس محصول → اطلاع با خود عکس به ادمین‌ها در تلگرام →
// ادمین مشخصات (به‌جز عکس) را پر می‌کند → پوش به گیت‌هاب → سایت.
// ══════════════════════════════════════════════════════════════════

const OWNER_ID = 134996743;   // میلاد محرمی @Miladmoharramii — ادمین اصلی
const GH_API = 'https://api.github.com';

const CAT_KEYS = {
  'مانتو': 'manteau', 'شلوار': 'shalwar', 'بلوز': 'blouse', 'تونیک': 'blouse',
  'شال': 'hijab', 'محرابه': 'hijab', 'مقنعه': 'hijab', 'دامن': 'skirt',
  'ست': 'set',
};

// فیلدهای افزودن محصول — گام عکس فقط در افزودن دستی است؛
// در پیش‌نویس روبیکا عکس از قبل هست و فلوی ۸ گامی از «نام» شروع می‌شود.
const ADD_FIELDS = [
  ['photo', '🖼', 'عکس محصول', 'یک عکس از محصول بفرستید.\n(اگر عکس ندارید «⏭ رد کردن» را بزنید)', 'photo_or_skip'],
  ['name', '📝', 'نام محصول', 'مثال: <code>مانتو ترند کتی آستین‌بلند</code>\n\nنام محصول را بنویسید و بفرستید:', 'text'],
  ['cat', '🏷', 'دسته محصول', 'یکی از این‌ها را بنویسید:\n<code>مانتو</code> — <code>شلوار</code> — <code>بلوز</code> — <code>شال</code> — <code>دامن</code>\n\nیا «⏭ رد کردن» برای دستهٔ «سایر»', 'text_or_skip'],
  ['price', '💰', 'قیمت عمده هر عدد (تومان)', 'قیمتِ هر عدد در خرید پک/عمده. فقط عدد، مثال: <code>890000</code>\n(0 = استعلامی)', 'number'],
  ['single', '🛍', 'قیمت تکی (تومان)', 'اگر مشتری زیر حداقل سفارش (تکی) بخرد، قیمت هر عدد چقدر است؟\nفقط عدد بفرستید یا «⏭ رد کردن» اگر فروش تکی نداریم.', 'number_or_skip'],
  ['old', '📉', 'قیمت قبل از تخفیف (تومان)', 'قیمتِ عمده قبل از تخفیف. فقط عدد بفرستید یا «⏭ رد کردن» اگر تخفیف ندارد.', 'number_or_skip'],
  ['colors', '🎨', 'رنگ‌بندی', 'رنگ‌ها را با علامت <code>-</code> جدا کنید، مثال:\n<code>قرمز - مشکی - کرم</code>\n\nیا «⏭ رد کردن»', 'text_or_skip'],
  ['sizes', '📏', 'سایزبندی', 'سایزها را با علامت <code>-</code> جدا کنید، مثال:\n<code>S - M - L - XL</code>\n\nیا «⏭ رد کردن»', 'text_or_skip'],
  ['fabric', '🧵', 'جنس پارچه', 'مثال: <code>کرپ ضد چروک</code>\n\nیا «⏭ رد کردن»', 'text_or_skip'],
  ['pack', '📦', 'تعداد پک', 'هر بسته چندتایی است؟ فقط عدد بفرستید، مثال: <code>6</code>\n\nیا «⏭ رد کردن».', 'number_or_skip'],
  ['desc', '📖', 'توضیحات', 'توضیح کوتاه محصول را بنویسید یا «⏭ رد کردن»', 'text_or_skip'],
];
const TOTAL_MANUAL = ADD_FIELDS.length;      // ۱۱ گام (با عکس)
const TOTAL_DRAFT = ADD_FIELDS.length - 1;   // ۱۰ گام (عکس از کانال روبیکا)

function stepPrompt(i, dispNo, total) {
  const [, emoji, title, body] = ADD_FIELDS[i];
  return `${emoji} <b>گام ${fa(dispNo)} از ${fa(total)} — ${title}</b>\n\n${body}`;
}

const EDIT_FIELDS = {
  photo:   ['🖼 عکس', 'photo'],
  name:    ['📝 نام', 'text'],
  price:   ['💰 قیمت عمده', 'number'],
  single:  ['🛍 قیمت تکی', 'number'],
  pack:    ['📦 تعداد پک', 'number'],
  old:     ['📉 قیمت قبل از تخفیف', 'number'],
  colors:  ['🎨 رنگ‌بندی', 'text'],
  sizes:   ['📏 سایزبندی', 'text'],
  fabric:  ['🧵 جنس پارچه', 'text'],
  desc:    ['📖 توضیحات', 'text'],
  amazing: ['🔥 شگفت‌انگیز', 'bool'],
  cat:     ['🏷 دسته', 'text'],
};

// ─────────────────────────── دکمه‌های شیشه‌ای ───────────────────────────

function ib(text, data) { return { text, callback_data: data }; }
function kb(rows) { return { inline_keyboard: rows }; }

const BTN_MAIN = kb([
  [ib('➕ افزودن محصول', 'add'), ib('📋 لیست محصولات', 'list')],
  [ib('✏️ ویرایش محصول', 'edit'), ib('🗑 حذف محصول', 'del')],
  [ib('🌐 لینک سایت', 'site'), ib('🛡 ادمین‌ها', 'admin')],
]);
const BTN_CANCEL = kb([[ib('❌ انصراف', 'canc')]]);
const BTN_SKIP = kb([[ib('⏭ رد کردن', 'skip')], [ib('❌ انصراف', 'canc')]]);
const BTN_SKIP_BK = kb([[ib('⏭ رد کردن', 'skip'), ib('◀️ گام قبل', 'back')], [ib('❌ انصراف', 'canc')]]);
const BTN_BACK_CANCEL = kb([[ib('◀️ گام قبل', 'back')], [ib('❌ انصراف', 'canc')]]);
const BTN_DEL_YESNO = kb([[ib('🗑 بله، حذف کن', 'yes'), ib('❌ خیر', 'no')], [ib('🏠 منوی اصلی', 'menu')]]);
const BTN_AMZ = kb([[ib('✅ بله', 'amz:1'), ib('❌ خیر', 'amz:0')], [ib('❌ انصراف', 'canc')]]);

// صفحه‌بندی لیست: هر صفحه ۵ محصول + ناوبری
const PAGE_SIZE = 5;

// ─────────────────────────── ورودی‌ها ───────────────────────────

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // poll دستی کانال روبیکا: GET /rubika-poll?t=<BOT_TOKEN>
    // (همان کار Cron، برای تست فوری بدون انتظار)
    if (url.pathname === '/rubika-poll' && request.method === 'GET') {
      if (url.searchParams.get('t') !== env.BOT_TOKEN) return j({ ok: false, error: 'bad token' }, 401);
      const res = await pollRubika(env);
      return j({ ok: true, ...res });
    }

    if (url.pathname === '/webhook' && request.method === 'POST') {
      const secret = request.headers.get('x-telegram-bot-api-secret-token');
      if (secret !== (env.WEBHOOK_SECRET || 'moharami-hook-secret')) {
        return j({ ok: false, error: 'unauthorized' }, 401);
      }
      const update = await request.json();
      // جواب فوری به تلگرام؛ پردازش در پس‌زمینه تا وبهوک تایم‌اوت نشود
      ctx.waitUntil(handleUpdate(update, env).catch(e => console.error('handler', e)));
      return j({ ok: true });
    }

    // ثبت وبهوک: GET /setup?t=<BOT_TOKEN>  (بعد از استقرار یک‌بار صدا بزنید)
    if (url.pathname === '/setup' && request.method === 'GET') {
      if (url.searchParams.get('t') !== env.BOT_TOKEN) return j({ ok: false, error: 'bad token' }, 401);
      const hook = url.origin + '/webhook';
      const r = await tg('setWebhook', {
        url: hook,
        secret_token: env.WEBHOOK_SECRET || 'moharami-hook-secret',
        allowed_updates: ['message', 'callback_query'],
        drop_pending_updates: false,
      }, env);
      const me = await tg('getMe', {}, env);
      return j({ ok: true, webhook: hook, telegram: r, me });
    }

    // seed اولیه: محصولات KV را از products.json گیت‌هاب پر می‌کند
    if (url.pathname === '/seed' && request.method === 'GET') {
      if (url.searchParams.get('t') !== env.BOT_TOKEN) return j({ ok: false, error: 'bad token' }, 401);
      const file = await ghGetFile(env, 'products.json');
      if (!file) return j({ ok: false, error: 'products.json not found on GitHub' }, 500);
      let products;
      try { products = JSON.parse(file.content); } catch { return j({ ok: false, error: 'bad json' }, 500); }
      await env.BOT_KV.put('products', JSON.stringify(products));
      let seededAdmins = 0;
      const admFile = await ghGetFile(env, 'bot/admins.json');
      if (admFile) {
        try {
          const list = JSON.parse(admFile.content);
          if (Array.isArray(list) && list.length) {
            await env.BOT_KV.put('admins', JSON.stringify(list));
            seededAdmins = list.length;
          }
        } catch {}
      }
      return j({ ok: true, seeded: products.length, seeded_admins: seededAdmins });
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      return j({ ok: true, bot: 'MaharamiWear Worker', ui: 'inline-buttons', time: new Date().toISOString() });
    }

    // دیباگ: وضعیت KV — GET /state?t=<BOT_TOKEN>
    if (url.pathname === '/state' && request.method === 'GET') {
      if (url.searchParams.get('t') !== env.BOT_TOKEN) return j({ ok: false, error: 'bad token' }, 401);
      const lastUpdateId = await env.BOT_KV.get('last_update_id');
      const products = await getProducts(env);
      const admins = await getAdmins(env);
      const states = await getStates(env);
      return j({
        ok: true,
        products_count: products.length,
        admins_count: admins.length,
        last_update_id: lastUpdateId,
        active_flows: Object.keys(states).length,
      });
    }
    return j({ ok: false, error: 'not found' }, 404);
  },

  // Cron Trigger (هر دقیقه): poll کانال روبیکا → عکس جدید = پیش‌نویس محصول
  async scheduled(event, env, ctx) {
    ctx.waitUntil(pollRubika(env).catch(e => console.error('rubika poll', e)));
  },
};

function j(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

// ─────────────────────────── تلگرام ───────────────────────────

async function tg(method, params, env) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  });
  try { return await r.json(); } catch { return { ok: false, description: 'http ' + r.status }; }
}

async function send(chatId, text, env, extra = {}) {
  if (text && text.length > 4096) text = text.slice(0, 4000) + '\n…';
  return tg('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', ...extra }, env);
}

// ویرایش پیام موجود (برای دکمه‌های اینلاین) + fallback ارسال جدید
async function editOrSend(chatId, messageId, text, env, replyMarkup) {
  if (messageId) {
    const r = await tg('editMessageText', {
      chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML',
      reply_markup: replyMarkup || undefined,
    }, env);
    // «message is not modified» خطا واقعی نیست؛ پیام از قبل همین است
    if (r.ok || String(r.description || '').includes('not modified')) return r;
  }
  return send(chatId, text, env, { reply_markup: replyMarkup });
}

// ─────────────────────────── ابزارها ───────────────────────────

function fa(n) {
  try { return Number(n).toLocaleString('fa-IR'); } catch { return String(n); }
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function splitList(text) {
  return (text || '').split(/[-،,/\n]+/).map(s => s.trim()).filter(Boolean);
}

function toEnDigits(s) {
  return (s || '')
    .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
}

function findProduct(products, ref) {
  const rid = parseInt(String(ref).trim(), 10);
  if (Number.isNaN(rid)) return null;
  return products.find(p => parseInt(p.id, 10) === rid) || null;
}

function catName(key) {
  const map = { manteau: 'مانتو', shalwar: 'شلوار', blouse: 'بلوز', hijab: 'شال', skirt: 'دامن', set: 'ست', other: 'سایر' };
  return map[key] || key;
}

function productSummary(p) {
  const lines = [`<b>${parseInt(p.id, 10)}) ${esc(p.name)}</b>`];
  lines.push(p.price > 0 ? `💰 قیمت عمده: ${fa(p.price)} تومان` : '💰 قیمت عمده: استعلامی 📞');
  if (p.single > 0) lines.push(`🛍 قیمت تکی: ${fa(p.single)} تومان`);
  if (p.pack > 0) lines.push(`📦 پک: ${fa(p.pack)} تایی`);
  if (p.old) lines.push(`📉 قیمت قبل: ${fa(p.old)} تومان`);
  if (p.colors && p.colors.length) lines.push(`🎨 رنگ‌ها: ${esc(p.colors.join('، '))}`);
  if (p.sizes && p.sizes.length) lines.push(`📏 سایزها: ${esc(p.sizes.join('، '))}`);
  if (p.fabric) lines.push(`🧵 جنس: ${esc(p.fabric)}`);
  if (p.cat) lines.push(`🏷 دسته: ${esc(catName(p.cat))}`);
  if (p.amazing) lines.push('🔥 شگفت‌انگیز: بله');
  if (p.desc) lines.push(`📝 ${esc(String(p.desc).slice(0, 120))}`);
  lines.push(p.img ? '🖼 عکس: دارد' : '🖼 عکس: ندارد');
  return lines.join('\n');
}

// صفحه‌بندی: ردیف دکمه برای هر محصول + ناوبری + منو
function productsKeyboard(products, page, action) {
  const pages = Math.max(1, Math.ceil(products.length / PAGE_SIZE));
  page = Math.min(Math.max(0, page), pages - 1);
  const start = page * PAGE_SIZE;
  const rows = products.slice(start, start + PAGE_SIZE).map(p => [
    ib(`${parseInt(p.id, 10)}) ${String(p.name).slice(0, 26)}`, itemCb(action, p, page)),
  ]);
  if (pages > 1) {
    const nav = [];
    if (page > 0) nav.push(ib('◀️', `np:${action}:${page - 1}`));
    nav.push(ib(`📄 ${fa(page + 1)}/${fa(pages)}`, 'noop'));
    if (page < pages - 1) nav.push(ib('▶️', `np:${action}:${page + 1}`));
    rows.push(nav);
  }
  rows.push([ib('🏠 منوی اصلی', 'menu'), ib('❌ انصراف', 'canc')]);
  return kb(rows);
}

function itemCb(action, p, page) {
  if (action === 'vw') return `vw:${p.id}:${page}`;
  if (action === 'ed') return `ed:${p.id}`;
  return `dl:${p.id}:${page}`;
}

// ─────────────────────────── داده‌ها (KV) ───────────────────────────

async function getProducts(env) {
  const raw = await env.BOT_KV.get('products', { type: 'json' });
  return Array.isArray(raw) ? raw : [];
}

async function putProducts(env, products) {
  await env.BOT_KV.put('products', JSON.stringify(products));
}

async function getStates(env) {
  const raw = await env.BOT_KV.get('states', { type: 'json' });
  return raw && typeof raw === 'object' ? raw : {};
}

async function putStates(env, states) {
  await env.BOT_KV.put('states', JSON.stringify(states));
}

async function getAdmins(env) {
  let admins = await env.BOT_KV.get('admins', { type: 'json' });
  if (!Array.isArray(admins) || !admins.length) admins = [OWNER_ID];
  if (!admins.includes(OWNER_ID)) admins.push(OWNER_ID);
  return admins;
}

async function putAdmins(env, admins) {
  await env.BOT_KV.put('admins', JSON.stringify([...new Set(admins)]));
}

// حالت گفت‌وگوی هر چت
async function getState(env, chatId) {
  const states = await getStates(env);
  return states[String(chatId)] || null;
}
async function setState(env, chatId, st) {
  const states = await getStates(env);
  if (st) states[String(chatId)] = st; else delete states[String(chatId)];
  await putStates(env, states);
}

// ─────────────────────────── گیت‌هاب ───────────────────────────

async function ghHeaders(env) {
  return {
    'Authorization': `Bearer ${env.GH_TOKEN}`,
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'maharami-bot-worker',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function ghGetFile(env, path) {
  const r = await fetch(`${GH_API}/repos/${env.GH_REPO}/contents/${path}?ref=main`, {
    headers: await ghHeaders(env),
  });
  if (!r.ok) return null;
  const d = await r.json();
  const bin = atob((d.content || '').replace(/\n/g, ''));
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return { sha: d.sha, content: new TextDecoder('utf-8', { fatal: false }).decode(bytes) };
}

// کدگذاری باینری → base64 به‌صورت تکه‌ای (عکس‌های بزرگ بدون خطای stack)
function bytesToB64(bytes) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

// کدگذاری UTF-8 → base64 (برای متن فارسی)
function utf8ToB64(str) {
  return bytesToB64(new TextEncoder().encode(str));
}

async function ghPutText(env, path, content, message) {
  const cur = await ghGetFile(env, path);
  const body = { message, content: utf8ToB64(content), branch: 'main' };
  if (cur) body.sha = cur.sha;
  const r = await fetch(`${GH_API}/repos/${env.GH_REPO}/contents/${path}`, {
    method: 'PUT',
    headers: await ghHeaders(env),
    body: JSON.stringify(body),
  });
  return r.ok;
}

async function pushProductsToGitHub(env) {
  try {
    const products = await getProducts(env);
    const ok = await ghPutText(env, 'products.json', JSON.stringify(products, null, 1),
      'shop: update products via worker bot');
    console.log('push products →', ok);
    return ok;
  } catch (e) {
    console.error('pushProducts', e);
    return false;
  }
}

// ذخیرهٔ عکس: دانلود از تلگرام → آپلود باینری به گیت‌هاب images/p<id>.jpg
async function savePhoto(env, fileId, pid) {
  try {
    const fr = await tg('getFile', { file_id: fileId }, env);
    if (!fr.ok) return '';
    const r = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${fr.result.file_path}`);
    if (!r.ok) return '';
    const buf = new Uint8Array(await r.arrayBuffer());
    if (buf.length > 24 * 1024 * 1024) return ''; // محدودیت Contents API
    const b64 = bytesToB64(buf);
    const path = `images/p${pid}.jpg`;
    const cur = await ghGetFile(env, path);
    const body = { message: `shop: product image p${pid}`, content: b64, branch: 'main' };
    if (cur) body.sha = cur.sha;
    const put = await fetch(`${GH_API}/repos/${env.GH_REPO}/contents/${path}`, {
      method: 'PUT',
      headers: await ghHeaders(env),
      body: JSON.stringify(body),
    });
    return put.ok ? `images/p${pid}.jpg` : '';
  } catch (e) {
    console.error('savePhoto', e);
    return '';
  }
}

// ─────────────────────────── روبیکا (کانال فروشگاه) ───────────────────────────
// هر عکسی که در کانال روبیکا منتشر شود = پیش‌نویس محصول جدید.
// ادمین‌ها در تلگرام خود عکس + دکمه‌های «تکمیل مشخصات / رد» را می‌گیرند.

async function rubika(method, body, env) {
  const r = await fetch(`https://botapi.rubika.ir/v3/${env.RUBIKA_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  try { return await r.json(); } catch { return { status: 'HTTP_' + r.status }; }
}

// مقایسهٔ منعطف chat_id (پسوند @m/@c و بزرگی/کوچکی نادیده گرفته می‌شود)
function normChat(id) {
  return String(id || '').split('@')[0].toLowerCase();
}

// تشخیص نوع عکس از بایت‌های فایل (مستقل از file_name که ممکن است خالی باشد)
function sniffImage(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const b = bytes;
  if (b[0] === 0xFF && b[1] === 0xD8) return { mime: 'image/jpeg', ext: 'jpg' };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return { mime: 'image/png', ext: 'png' };
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { mime: 'image/gif', ext: 'gif' };
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { mime: 'image/webp', ext: 'webp' };
  return null;
}

// دانلود عکس کانال: file_id → download_url → بایت‌های فایل
async function rubikaDownload(env, fileId) {
  try {
    const g = await rubika('getFile', { file_id: fileId }, env);
    const url = g?.data?.download_url;
    if (!url) return null;
    const r = await fetch(url);
    if (!r.ok) return null;
    return new Uint8Array(await r.arrayBuffer());
  } catch (e) {
    console.error('rubikaDownload', e);
    return null;
  }
}

// پیش‌نویس‌ها: هر عکس کانال یک کلید KV جدا «rubika_draft_<msgId>»
// { photo_b64, name, time } — عکس‌ها بزرگ‌اند و در یک کلید مشترک جا نمی‌شوند.
async function getDraft(env, msgId) {
  return await env.BOT_KV.get('rubika_draft_' + msgId, { type: 'json' });
}

// poll: همهٔ پیام‌های جدید کانال با عکس → پیش‌نویس + اطلاع به ادمین‌ها
async function pollRubika(env) {
  if (!env.RUBIKA_TOKEN || !env.RUBIKA_CHANNEL) return { skipped: 'rubika not configured' };
  const offset = await env.BOT_KV.get('rubika_offset');
  const body = { limit: 20 };
  if (offset) body.offset_id = offset;
  const res = await rubika('getUpdates', body, env);
  if (res?.status !== 'OK') return { error: res?.status || 'no response' };

  const updates = res?.data?.updates || [];
  let newDrafts = 0;
  for (const u of updates) {
    if (u.type !== 'NewMessage' || !u.new_message) continue;
    if (String(u.chat_id) !== String(env.RUBIKA_CHANNEL)) continue;

    const m = u.new_message;
    const file = m.file || {};
    // عکس = file با پسوند تصویری (مستندات: تشخیص از file_name)
    const isImage = /\.(jpe?g|png|webp|gif|heic)$/i.test(file.file_name || '');
    if (!file.file_id || !isImage) continue;

    const msgId = String(m.message_id);
    if (await getDraft(env, msgId)) continue; // قبلاً پیش‌نویس شده

    const bytes = await rubikaDownload(env, file.file_id);
    if (!bytes || !bytes.length) {
      console.error('rubika photo download failed', msgId);
      continue;
    }

    // کپشن کانال (اگر باشد) به‌عنوان نام پیشنهادی محصول
    const caption = (m.text || '').trim();
    await env.BOT_KV.put('rubika_draft_' + msgId, JSON.stringify({
      photo_b64: bytesToB64(bytes),
      name: caption.slice(0, 60),
      time: m.time || 0,
    }));
    newDrafts++;
    await notifyAdminsRubikaDraft(msgId, caption.slice(0, 60), env);
  }
  // offset فقط بعد از پردازش موفق همهٔ آپدیت‌ها جلو می‌رود
  if (res.data.next_offset_id) await env.BOT_KV.put('rubika_offset', res.data.next_offset_id);
  return { updates: updates.length, new_drafts: newDrafts };
}

// اطلاع به ادمین‌ها: خود عکس + دکمه‌های تکمیل / رد
async function notifyAdminsRubikaDraft(msgId, suggestedName, env) {
  const draft = await getDraft(env, msgId);
  if (!draft) return;
  const b64 = draft.photo_b64 || '';
  const name = suggestedName ? `\n🏷 نام پیشنهادی (کپشن کانال): <b>${esc(suggestedName)}</b>` : '';
  const caption = '🖼 <b>عکس جدید در کانال روبیکا!</b>\n' +
    'این عکس به‌عنوان محصول جدید ثبت شود؟ مشخصاتش را همین‌جا از شما می‌پرسم.' + name;
  for (const admin of await getAdmins(env)) {
    try {
      if (b64) {
        // base64 → بایت‌ها → فرم multipart تلگرام
        const bin = atob(b64);
        const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
        const fd = new FormData();
        fd.append('chat_id', admin);
        fd.append('caption', caption);
        fd.append('parse_mode', 'HTML');
        fd.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'photo.jpg');
        await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendPhoto`, { method: 'POST', body: fd });
      }
      await send(admin, '👆 برای این عکس چه کنیم؟', env, {
        reply_markup: kb([[ib('📝 تکمیل مشخصات', `dfy:${msgId}`)], [ib('🗑 رد کردن', `dfr:${msgId}`)]]),
      });
    } catch (e) {
      console.error('notify admin', e);
    }
  }
}

// ─────────────────────────── پردازش آپدیت ───────────────────────────

async function handleUpdate(update, env) {
  // جلوگیری از پردازش تکراری (اگر تلگرام وبهوک را دوباره بفرستد)
  const lastId = parseInt(await env.BOT_KV.get('last_update_id') || '0', 10);
  if (update.update_id && update.update_id <= lastId) return;
  await env.BOT_KV.put('last_update_id', String(update.update_id || 0));

  if (update.callback_query) return handleCallback(update.callback_query, env);

  const msg = update.message || update.edited_message;
  if (!msg) return;
  const chatId = msg.chat?.id;
  const user = msg.from || {};
  const uid = user.id;
  if (!chatId || !uid) return;

  const text = (msg.text || '').trim();
  const admins = await getAdmins(env);

  // ── /start: تنها دستور باقی‌مانده (الزام تلگرام برای شروع) ──
  if (['/start', '/start@MoharamiWearbot'].includes(text)) {
    if (!admins.includes(uid)) {
      await send(chatId, 'این ربات خصوصی است.', env);
      await notifyAdminsNewUser(user, env);
      return;
    }
    await setState(env, chatId, null);
    // حذف کیبورد قدیمی (نسخه‌های قبلی ربات دکمهٔ ثابت پایین صفحه داشتند)
    await tg('sendMessage', { chat_id: chatId, text: '⌨️', reply_markup: { remove_keyboard: true } }, env);
    await send(chatId,
      'سلام! 👚\nربات مدیریت فروشگاه <b>پوشاک محرمی</b> آماده است.\n\n' +
      'همه‌چیز با دکمه‌های شیشه‌ای زیر همین پیام کار می‌کند — به هیچ دستوری نیاز نیست 👇', env,
      { reply_markup: BTN_MAIN });
    return;
  }

  // ── غیر ادمین‌ها ──
  if (!admins.includes(uid)) {
    await send(chatId, 'این ربات خصوصی است.', env);
    return;
  }

  const st = await getState(env, chatId);

  // ── حالت‌های گفت‌وگو (ورودی متنی/عکس وسط عملیات) ──
  if (st) {
    if (st.action === 'add') return handleAdd(chatId, msg, env);
    if (st.action === 'edit_value') return handleEditValue(chatId, msg, env, st);
    if (st.action === 'adm_add') return handleAdminAdd(chatId, text, env);
  }

  // ── ورودی آزاد (بدون عملیات در جریان) ──
  if (msg.photo) {
    return send(chatId, '🖼 برای افزودن عکس، اول «➕ افزودن محصول» را بزنید.', env, { reply_markup: BTN_MAIN });
  }
  if (text) {
    return send(chatId,
      'دستور لازم نیست 😊 همه‌چیز با دکمه‌های شیشه‌ای کار می‌کند:', env,
      { reply_markup: BTN_MAIN });
  }
}

// ─────────────────────────── callback دکمه‌ها ───────────────────────────

async function handleCallback(cb, env) {
  const data = cb.data || '';
  const chatId = cb.message?.chat?.id;
  const mid = cb.message?.message_id;
  const uid = cb.from?.id;
  if (!chatId || !uid) return tg('answerCallbackQuery', { callback_query_id: cb.id }, env);

  const admins = await getAdmins(env);
  if (!admins.includes(uid)) {
    return tg('answerCallbackQuery', {
      callback_query_id: cb.id, text: '⛔️ این ربات خصوصی است.',
    }, env);
  }

  // جواب فوری به تلگرام (نمایش ساعت شنی روی دکمه متوقف شود)
  await tg('answerCallbackQuery', { callback_query_id: cb.id }, env);

  // کلیک روی هر عملیات جدید = لغو عملیات نیمه‌کارهٔ قبلی
  const RESETTERS = ['add', 'list', 'edit', 'del', 'site', 'admin', 'ain', 'arem'];
  if (RESETTERS.includes(data)) await setState(env, chatId, null);

  const st = await getState(env, chatId);

  // ── دکمه‌های سراسری ──
  if (data === 'menu') {
    await setState(env, chatId, null);
    return editOrSend(chatId, mid, '🏠 <b>منوی اصلی — پوشاک محرمی</b>\n\nیک گزینه را انتخاب کنید:', env, BTN_MAIN);
  }
  if (data === 'canc') {
    await setState(env, chatId, null);
    return editOrSend(chatId, mid, '❌ عملیات لغو شد.', env, BTN_MAIN);
  }
  if (data === 'noop') return;

  // ── افزودن ──
  if (data === 'add') {
    await setState(env, chatId, { action: 'add', step: 0, startStep: 0, data: {} });
    return editOrSend(chatId, mid, '➕ <b>افزودن محصول جدید</b>\n\n' + stepPrompt(0, 1, TOTAL_MANUAL), env, BTN_SKIP);
  }
  if (data === 'skip') return addSkip(chatId, mid, env);
  if (data === 'back') return addBack(chatId, mid, env);

  // ── پیش‌نویس روبیکا: تکمیل / رد ──
  if (data.startsWith('dfy:')) return draftStart(chatId, mid, env, data.slice(4));
  if (data.startsWith('dfr:')) return draftReject(chatId, mid, env, data.slice(4));

  // ── لیست‌ها ──
  if (data === 'list') return showList(chatId, mid, env, 0);
  if (data === 'edit') return showEditList(chatId, mid, env, 0);
  if (data === 'del') return showDelList(chatId, mid, env, 0);
  if (data.startsWith('np:')) {
    const [, action, pg] = data.split(':');
    const page = parseInt(pg, 10) || 0;
    if (action === 'ed') return showEditList(chatId, mid, env, page);
    if (action === 'dl') return showDelList(chatId, mid, env, page);
    return showList(chatId, mid, env, page);
  }
  if (data.startsWith('vw:')) {
    const [id, pg] = data.slice(3).split(':');
    return showView(chatId, mid, env, id, parseInt(pg, 10) || 0);
  }

  // ── ویرایش ──
  if (data.startsWith('ed:')) return editChooseField(chatId, mid, env, data.slice(3));
  if (data.startsWith('fld:')) return editAskValue(chatId, mid, env, st, data.slice(4));
  if (data.startsWith('amz:')) return applyAmazing(chatId, mid, env, st, data.slice(4) === '1');

  // ── حذف ──
  if (data.startsWith('dl:')) {
    const [id, pg] = data.slice(3).split(':');
    return delConfirm(chatId, mid, env, id, parseInt(pg, 10) || 0);
  }
  if (data === 'yes' || data === 'no') {
    if (!st || st.action !== 'del_confirm') {
      await setState(env, chatId, null);
      return editOrSend(chatId, mid, '❌ عملیات لغو شد.', env, BTN_MAIN);
    }
    if (data === 'no') {
      await setState(env, chatId, null);
      return editOrSend(chatId, mid, '❌ حذف لغو شد.', env, BTN_MAIN);
    }
    return handleDelConfirm(chatId, env, st, mid);
  }

  // ── لینک سایت ──
  if (data === 'site') {
    if (!env.SITE_URL) return editOrSend(chatId, mid, '⚠️ لینک سایت تنظیم نشده است.', env, BTN_MAIN);
    return editOrSend(chatId, mid,
      '🌐 <b>لینک فروشگاه پوشاک محرمی:</b>\n\n' + esc(env.SITE_URL) + '‎\n\n' +
      'این لینک را برای مشتری‌ها بفرستید؛ هر تغییری اینجا بدهید، سایت خودکار به‌روز می‌شود.', env, BTN_MAIN);
  }

  // ── ادمین‌ها ──
  if (data === 'admin') return showAdmins(chatId, mid, env);
  if (data === 'ain') {
    await setState(env, chatId, { action: 'adm_add' });
    return editOrSend(chatId, mid,
      '➕ <b>افزودن ادمین</b>\n\nآیدی عددی کاربر را بفرستید (مثال: <code>123456789</code>):', env, BTN_CANCEL);
  }
  if (data === 'arem') return showAdminRemoveList(chatId, mid, env);
  if (data.startsWith('arm:')) {
    const target = parseInt(data.slice(4), 10);
    if (target === OWNER_ID) return editOrSend(chatId, mid, '⚠️ ادمین اصلی قابل حذف نیست.', env, BTN_MAIN);
    const list = (await getAdmins(env)).filter(a => a !== target);
    await putAdmins(env, list);
    return editOrSend(chatId, mid, `✅ ادمین حذف شد: <code>${target}</code>`, env, BTN_MAIN);
  }
}

// ─────────────────────────── لیست / مشاهده ───────────────────────────

async function showList(chatId, mid, env, page) {
  const products = await getProducts(env);
  if (!products.length) return editOrSend(chatId, mid, 'هنوز محصولی ثبت نشده است.', env, BTN_MAIN);
  const pages = Math.max(1, Math.ceil(products.length / PAGE_SIZE));
  page = Math.min(Math.max(0, page), pages - 1);
  const header = `📋 <b>محصولات فروشگاه (${fa(products.length)}) — صفحهٔ ${fa(page + 1)} از ${fa(pages)}</b>\n\nروی هر محصول بزنید تا جزئیاتش را ببینید:`;
  return editOrSend(chatId, mid, header, env, productsKeyboard(products, page, 'vw'));
}

async function showView(chatId, mid, env, id, page) {
  const products = await getProducts(env);
  const p = findProduct(products, id);
  if (!p) return editOrSend(chatId, mid, '⚠️ محصول پیدا نشد.', env, BTN_MAIN);
  const rows = [
    [ib('✏️ ویرایش', `ed:${p.id}`), ib('🗑 حذف', `dl:${p.id}:${page}`)],
    [ib('⬅️ بازگشت به لیست', `np:vw:${page}`), ib('🏠 منوی اصلی', 'menu')],
  ];
  return editOrSend(chatId, mid, productSummary(p), env, kb(rows));
}

async function showEditList(chatId, mid, env, page) {
  const products = await getProducts(env);
  if (!products.length) return editOrSend(chatId, mid, 'هنوز محصولی ثبت نشده است. اول با «➕ افزودن محصول» یکی بسازید.', env, BTN_MAIN);
  const pages = Math.max(1, Math.ceil(products.length / PAGE_SIZE));
  page = Math.min(Math.max(0, page), pages - 1);
  const header = `✏️ <b>کدام محصول را ویرایش می‌کنید؟ (صفحهٔ ${fa(page + 1)} از ${fa(pages)})</b>`;
  return editOrSend(chatId, mid, header, env, productsKeyboard(products, page, 'ed'));
}

async function showDelList(chatId, mid, env, page) {
  const products = await getProducts(env);
  if (!products.length) return editOrSend(chatId, mid, 'محصولی برای حذف وجود ندارد.', env, BTN_MAIN);
  const pages = Math.max(1, Math.ceil(products.length / PAGE_SIZE));
  page = Math.min(Math.max(0, page), pages - 1);
  const header = `🗑 <b>کدام محصول را حذف می‌کنید؟ (صفحهٔ ${fa(page + 1)} از ${fa(pages)})</b>`;
  return editOrSend(chatId, mid, header, env, productsKeyboard(products, page, 'dl'));
}

// ─────────────────────────── ویرایش ───────────────────────────

async function editChooseField(chatId, mid, env, ref) {
  const products = await getProducts(env);
  const p = findProduct(products, ref);
  if (!p) return editOrSend(chatId, mid, '⚠️ محصولی با این شماره پیدا نشد.', env, BTN_MAIN);
  const keys = Object.keys(EDIT_FIELDS);
  const rows = [];
  for (let i = 0; i < keys.length; i += 2) {
    rows.push(keys.slice(i, i + 2).map(k => ib(EDIT_FIELDS[k][0], `fld:${k}`)));
  }
  rows.push([ib('❌ انصراف', 'canc')]);
  await setState(env, chatId, { action: 'edit_pid', pid: parseInt(p.id, 10) });
  return editOrSend(chatId, mid,
    `✏️ ویرایش «<b>${esc(p.name)}</b>» (ID: ${parseInt(p.id, 10)})\n\nکدام فیلد را تغییر می‌دهید؟`, env, kb(rows));
}

async function editAskValue(chatId, mid, env, st, field) {
  if (!st || st.action !== 'edit_pid') {
    return editOrSend(chatId, mid, '⚠️ اول یک محصول انتخاب کنید.', env, BTN_MAIN);
  }
  if (!EDIT_FIELDS[field]) return editOrSend(chatId, mid, '⚠️ فیلد نامعتبر.', env, BTN_MAIN);
  st.action = 'edit_value';
  st.field = field;
  await setState(env, chatId, st);
  const [label, ftype] = EDIT_FIELDS[field];
  let hint = '';
  if (field === 'colors') hint = '\n\nمثال: <code>قرمز - مشکی - کرم</code>';
  else if (field === 'sizes') hint = '\n\nمثال: <code>S - M - L - XL</code>';
  else if (field === 'cat') hint = '\n\nیکی از: <code>مانتو، شلوار، بلوز، شال، دامن</code> (یا هر چیز دیگر = سایر)';
  else if (ftype === 'number') hint = field === 'single'
    ? '\n\nفقط عدد بفرستید — باید از قیمت عمده بیشتر باشد (یا «پاک»).'
    : '\n\nفقط عدد بفرستید (یا «پاک» برای صفر شدن).';
  else if (field === 'amazing') hint = '\n\nکدام؟ 👇';
  else if (field === 'photo') hint = '\n\nعکس جدید را بفرستید.';
  const markup = field === 'amazing' ? BTN_AMZ : BTN_CANCEL;
  return editOrSend(chatId, mid, `✏️ مقدار جدید «${label}» را تعیین کنید:${hint}`, env, markup);
}

async function handleEditValue(chatId, msg, env, st) {
  const text = (msg.text || '').trim();
  const field = st.field;
  const products = await getProducts(env);
  const p = findProduct(products, st.pid);
  if (!p) {
    await setState(env, chatId, null);
    return send(chatId, '⚠️ محصول پیدا نشد؛ دوباره از منو شروع کنید.', env, { reply_markup: BTN_MAIN });
  }
  const [, ftype] = EDIT_FIELDS[field] || ['?', 'text'];

  if (ftype === 'photo') {
    if (!msg.photo) return send(chatId, '⚠️ لطفاً یک عکس بفرستید (یا «❌ انصراف» را بزنید).', env);
    await send(chatId, '⏳ در حال ذخیرهٔ عکس…', env);
    const img = await savePhoto(env, msg.photo[msg.photo.length - 1].file_id, parseInt(p.id, 10));
    if (!img) return send(chatId, '⚠️ ذخیرهٔ عکس ناموفق بود؛ دوباره تلاش کنید.', env);
    p.img = img;
  } else if (ftype === 'bool') {
    // از مسیر دکمه‌ای amz مدیریت می‌شود؛ این شاخه فقط برای متن‌نویسی قدیمی است
    if (['بله', '✅ بله', 'yes', '1'].includes(text)) p.amazing = true;
    else if (['خیر', '❌ خیر', 'no', '0'].includes(text)) p.amazing = false;
    else return send(chatId, '⚠️ دکمه‌های «✅ بله / ❌ خیر» را بزنید.', env);
  } else if (ftype === 'number') {
    if (text === 'پاک') p[field] = 0;
    else {
      const cleaned = toEnDigits(text).replace(/[,٬\s]/g, '');
      // 0 فقط برای قیمت‌ها (استعلامی) مجاز است
      const allowZero = field === 'price' || field === 'single';
      if (!/^\d+$/.test(cleaned) || parseInt(cleaned, 10) < 0 || (!allowZero && parseInt(cleaned, 10) === 0)) {
        return send(chatId, '⚠️ فقط عدد مثبت بفرستید (یا «پاک» برای صفر شدن).', env);
      }
      p[field] = parseInt(cleaned, 10);
      // قیمت تکی نباید ارزان‌تر از عمده باشد — وگرنه خرید تکی ارزان‌تر می‌شود!
      if (field === 'single' && p.price > 0 && p.single <= p.price) {
        p.single = 0;
        return send(chatId, '⚠️ قیمت تکی باید از قیمت عمده بیشتر باشد. دوباره از ویرایش امتحان کنید.', env, { reply_markup: BTN_MAIN });
      }
    }
  } else {
    if (!text) return send(chatId, '⚠️ لطفاً یک متن بفرستید.', env);
    if (field === 'colors') p.colors = splitList(text);
    else if (field === 'sizes') p.sizes = splitList(text);
    else if (field === 'cat') {
      let matched = null;
      for (const [faName, key] of Object.entries(CAT_KEYS)) {
        if (text.includes(faName)) { matched = key; break; }
      }
      p.cat = matched || 'other';
    } else {
      p[field] = text;
    }
  }

  // هم‌خوانی old > price
  if (p.old && p.price && p.old <= p.price) { p.old = 0; p.amazing = false; }

  await putProducts(env, products);
  await setState(env, chatId, null);
  await send(chatId, '✅ <b>محصول به‌روزرسانی شد!</b>\n\n' + productSummary(p), env, { reply_markup: BTN_MAIN });
  await pushProductsToGitHub(env);
}

async function applyAmazing(chatId, mid, env, st, val) {
  if (!st || st.action !== 'edit_value' || st.field !== 'amazing') {
    return editOrSend(chatId, mid, '⚠️ اول محصول و فیلد را انتخاب کنید.', env, BTN_MAIN);
  }
  const products = await getProducts(env);
  const p = findProduct(products, st.pid);
  if (!p) {
    await setState(env, chatId, null);
    return editOrSend(chatId, mid, '⚠️ محصول پیدا نشد.', env, BTN_MAIN);
  }
  p.amazing = !!val;
  await putProducts(env, products);
  await setState(env, chatId, null);
  await editOrSend(chatId, mid, '✅ <b>محصول به‌روزرسانی شد!</b>\n\n' + productSummary(p), env, BTN_MAIN);
  await pushProductsToGitHub(env);
}

// ─────────────────────────── حذف ───────────────────────────

async function delConfirm(chatId, mid, env, ref, page) {
  const products = await getProducts(env);
  const p = findProduct(products, ref);
  if (!p) return editOrSend(chatId, mid, '⚠️ محصولی با این شماره پیدا نشد.', env, BTN_MAIN);
  await setState(env, chatId, { action: 'del_confirm', pid: parseInt(p.id, 10) });
  return editOrSend(chatId, mid,
    '⚠️ <b>محصول زیر حذف شود؟</b>\n\n' + productSummary(p), env, BTN_DEL_YESNO);
}

async function handleDelConfirm(chatId, env, st, mid) {
  const products = await getProducts(env);
  const p = findProduct(products, st.pid);
  if (p) {
    await putProducts(env, products.filter(x => parseInt(x.id, 10) !== parseInt(st.pid, 10)));
  }
  await setState(env, chatId, null);
  await editOrSend(chatId, mid,
    p ? `🗑 محصول «<b>${esc(p.name)}</b>» حذف شد.` : '⚠️ محصول پیدا نشد.', env, BTN_MAIN);
  if (p) await pushProductsToGitHub(env);
}

// ─────────────────────────── ادمین‌ها ───────────────────────────

async function showAdmins(chatId, mid, env) {
  const list = await getAdmins(env);
  const siteLine = env.SITE_URL ? `\n\n🌐 سایت: ${esc(env.SITE_URL)}` : '';
  const rows = [
    [ib('➕ افزودن ادمین', 'ain'), ib('➖ حذف ادمین', 'arem')],
    [ib('🏠 منوی اصلی', 'menu')],
  ];
  return editOrSend(chatId, mid,
    '🛡 <b>ادمین‌های ربات:</b>\n' +
    list.map(a => `• <code>${a}</code>${a === OWNER_ID ? ' (اصلی)' : ''}`).join('\n') + siteLine, env, kb(rows));
}

async function showAdminRemoveList(chatId, mid, env) {
  const list = (await getAdmins(env)).filter(a => a !== OWNER_ID);
  if (!list.length) return editOrSend(chatId, mid, 'ادمین دیگری برای حذف وجود ندارد.', env, BTN_MAIN);
  const rows = list.map(a => [ib(`❌ ${a}`, `arm:${a}`)]);
  rows.push([ib('⬅️ بازگشت', 'admin')]);
  return editOrSend(chatId, mid, 'کدام ادمین حذف شود؟', env, kb(rows));
}

async function handleAdminAdd(chatId, text, env) {
  const m = (text || '').match(/\d{5,}/);
  if (!m) return send(chatId, '⚠️ لطفاً آیدی عددی معتبر بفرستید (مثال: <code>123456789</code>).', env);
  const newAdmin = parseInt(m[0], 10);
  const list = await getAdmins(env);
  if (list.includes(newAdmin)) {
    await setState(env, chatId, null);
    return send(chatId, 'این آیدی از قبل ادمین است.', env, { reply_markup: BTN_MAIN });
  }
  list.push(newAdmin);
  await putAdmins(env, list);
  await setState(env, chatId, null);
  await send(chatId, `✅ ادمین جدید افزوده شد: <code>${newAdmin}</code>`, env, { reply_markup: BTN_MAIN });
  try {
    await send(newAdmin, '🎉 شما به عنوان ادمین ربات پوشاک محرمی اضافه شدید!\nربات را استارت کنید.', env);
  } catch {}
}

// ─────────────────────────── افزودن محصول (گام‌به‌گام) ───────────────────────────
// دو مسیر:
//   دستی  : ۹ گام (عکس + ۸ مشخصات) — از دکمهٔ «➕ افزودن محصول»
//   روبیکا: ۸ گام (عکس از قبل در پیش‌نویس هست) — از دکمهٔ «📝 تکمیل مشخصات»

function stepKb(st) {
  const stepType = ADD_FIELDS[st.step][4];
  if (stepType === 'photo_or_skip') return BTN_SKIP;       // گام عکس (فقط مسیر دستی)
  if (stepType.endsWith('_or_skip')) return BTN_SKIP_BK;   // قابل رد کردن
  return BTN_BACK_CANCEL;                                   // اجباری (نام/قیمت)
}

async function addSkip(chatId, mid, env) {
  const st = await getState(env, chatId);
  if (!st || st.action !== 'add') return;
  const stepType = ADD_FIELDS[st.step][4];
  if (stepType !== 'photo_or_skip' && !stepType.endsWith('_or_skip')) {
    return editOrSend(chatId, mid, 'این گام قابل رد کردن نیست.', env, stepKb(st));
  }
  st.step++;
  return advanceAdd(chatId, mid, env, st);
}

async function addBack(chatId, mid, env) {
  const st = await getState(env, chatId);
  if (!st || st.action !== 'add') return;
  if (st.step > st.startStep) st.step--;
  return advanceAdd(chatId, mid, env, st);
  // دادهٔ گام‌های بعدی پاک نمی‌شود؛ با ورود مقدار جدید بازنویسی می‌شود
}

async function handleAdd(chatId, msg, env) {
  const st = await getState(env, chatId);
  if (!st || st.action !== 'add') return;
  const [stepKey, , , , stepType] = ADD_FIELDS[st.step];
  const text = (msg.text || '').trim();
  const photo = msg.photo;

  let stepDone = false;

  if (stepType === 'photo_or_skip') {
    if (photo) {
      st.data.photo_file_id = photo[photo.length - 1].file_id;
      stepDone = true;
    } else if (text === '⏭ رد کردن') {
      stepDone = true;
    } else {
      return send(chatId, '🖼 لطفاً یک عکس بفرستید، یا «⏭ رد کردن» را بزنید.', env);
    }
  } else if (stepType === 'number' || stepType === 'number_or_skip') {
    if (text === '⏭ رد کردن' && stepType === 'number_or_skip') {
      stepDone = true;
    } else {
      const cleaned = toEnDigits(text).replace(/[,٬\s]/g, '');
      if (!/^\d+$/.test(cleaned)) {
        return send(chatId, '⚠️ لطفاً فقط عدد بفرستید (مثال: <code>890000</code>).', env);
      }
      // قیمت 0 = استعلامی (فقط برای قیمت‌ها؛ old/pack باید مثبت باشد)
      if (parseInt(cleaned, 10) < 0 || (parseInt(cleaned, 10) === 0 && stepKey !== 'price' && stepKey !== 'single')) {
        return send(chatId, '⚠️ قیمت باید عددی مثبت باشد (برای استعلام، 0 بفرستید).', env);
      }
      // قیمت تکی باید از عمده گران‌تر باشد (وگرنه خرید تکی ارزان‌تر می‌شود)
      if (stepKey === 'single' && st.data.price > 0 && parseInt(cleaned, 10) <= st.data.price) {
        return send(chatId, '⚠️ قیمت تکی باید از قیمت عمده (' + fa(st.data.price) + ') بیشتر باشد، یا «⏭ رد کردن».', env);
      }
      st.data[stepKey] = parseInt(cleaned, 10);
      stepDone = true;
    }
  } else { // text / text_or_skip
    if (text === '⏭ رد کردن' && stepType === 'text_or_skip') {
      stepDone = true;
    } else {
      if (!text) return send(chatId, '⚠️ لطفاً یک متن بفرستید.', env);
      if (stepKey === 'cat') {
        let matched = null;
        for (const [faName, key] of Object.entries(CAT_KEYS)) {
          if (text.includes(faName)) { matched = key; break; }
        }
        st.data.cat = matched || 'other';
      } else if (stepKey === 'colors') {
        st.data.colors = splitList(text);
      } else if (stepKey === 'sizes') {
        st.data.sizes = splitList(text);
      } else {
        st.data[stepKey] = text;
      }
      stepDone = true;
    }
  }

  if (!stepDone) return;
  st.step++;
  return advanceAdd(chatId, null, env, st);
}

async function advanceAdd(chatId, mid, env, st) {
  const total = st.draftId ? TOTAL_DRAFT : TOTAL_MANUAL;
  // شمارهٔ نمایشی: مسیر دستی از ۱؛ مسیر روبیکا گام عکس را ندارد (گام i → i)
  const dispNo = st.draftId ? st.step : st.step + 1;
  if (st.step < ADD_FIELDS.length) {
    // در مسیر روبیکا، گام عکس (اندیس ۰) رد می‌شود
    if (st.draftId && st.step === 0) st.step = 1;
    if (st.step >= ADD_FIELDS.length) return finishAdd(chatId, mid, env, st);
    await setState(env, chatId, st);
    const markup = stepKb(st);
    if (mid) return editOrSend(chatId, mid, stepPrompt(st.step, dispNo, total), env, markup);
    return send(chatId, stepPrompt(st.step, dispNo, total), env, { reply_markup: markup });
  }
  return finishAdd(chatId, mid, env, st);
}

// ── شروع فلوی تکمیل پیش‌نویس روبیکا ──
async function draftStart(chatId, mid, env, msgId) {
  const draft = await env.BOT_KV.get('rubika_draft_' + msgId, { type: 'json' });
  if (!draft) {
    return editOrSend(chatId, mid, '⚠️ این پیش‌نویس پیدا نشد (شاید قبلاً تکمیل یا رد شده باشد).', env, BTN_MAIN);
  }
  // اگر کپشن کانال به‌عنوان نام پیشنهادی هست، از گام نام شروع می‌کنیم
  await setState(env, chatId, { action: 'add', step: 1, startStep: 1, draftId: msgId, data: {} });
  const intro = draft.name
    ? stepPrompt(1, 1, TOTAL_DRAFT) +
      `\n\n💡 نام پیشنهادی از کپشن کانال: <b>${esc(draft.name)}</b>\n(اگر همین خوب است بفرستیدش، یا نام دیگری بنویسید)`
    : stepPrompt(1, 1, TOTAL_DRAFT);
  return editOrSend(chatId, mid, '👚 <b>تکمیل مشخصات محصول (عکس از کانال روبیکا)</b>\n\n' + intro, env, BTN_BACK_CANCEL);
}

async function draftReject(chatId, mid, env, msgId) {
  await env.BOT_KV.delete('rubika_draft_' + msgId);
  return editOrSend(chatId, mid, '🗑 عکس رد شد؛ محصولی ساخته نشد.', env, BTN_MAIN);
}

// ── ذخیرهٔ نهایی (مشترک بین مسیر دستی و روبیکا) ──
async function finishAdd(chatId, mid, env, st) {
  const data = st.data;
  const products = await getProducts(env);
  const pid = products.reduce((m, p) => Math.max(m, parseInt(p.id, 10) || 0), 0) + 1;
  let img = '';

  if (st.draftId) {
    // عکس از پیش‌نویس روبیکا: بایت‌های KV → آپلود مستقیم به گیت‌هاب
    const draft = await getDraft(env, st.draftId);
    if (!draft) {
      await setState(env, chatId, null);
      return send(chatId, '⚠️ پیش‌نویس پیدا نشد؛ دوباره تلاش کنید.', env, { reply_markup: BTN_MAIN });
    }
    await send(chatId, '⏳ در حال ذخیرهٔ عکس…', env);
    const bin = atob(draft.photo_b64);
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    img = await putImageToGitHub(env, bytes, pid);
    await env.BOT_KV.delete('rubika_draft_' + st.draftId);
    if (!img) await send(chatId, '⚠️ ذخیرهٔ عکس روبیکا ناموفق بود؛ بعداً از «ویرایش» عکس را جایگزین کنید.', env);
  } else if (data.photo_file_id) {
    await send(chatId, '⏳ در حال ذخیرهٔ عکس…', env);
    img = await savePhoto(env, data.photo_file_id, pid);
  }

  const price = data.price || 0;
  const old = data.old || 0;
  const p = {
    id: pid,
    cat: data.cat || 'other',
    name: data.name || 'محصول جدید',
    img,
    price,
    single: data.single || 0,
    pack: data.pack || 0,
    old: old && price && old > price ? old : 0,
    colors: data.colors || [],
    sizes: data.sizes || [],
    desc: data.desc || '',
    fabric: data.fabric || '',
    amazing: !!(old && price && old > price),
  };
  products.push(p);
  await putProducts(env, products);
  await setState(env, chatId, null);
  const doneMsg = '✅ <b>محصول با موفقیت افزوده شد!</b>\n\n' + productSummary(p);
  if (mid) await editOrSend(chatId, mid, doneMsg, env, BTN_MAIN);
  else await send(chatId, doneMsg, env, { reply_markup: BTN_MAIN });
  await pushProductsToGitHub(env);
}

// آپلود بایت‌های عکس مستقیم به گیت‌هاب (برای عکس‌های روبیکا)
async function putImageToGitHub(env, bytes, pid) {
  try {
    if (bytes.length > 24 * 1024 * 1024) return ''; // محدودیت Contents API
    const b64 = bytesToB64(bytes);
    const path = `images/p${pid}.jpg`;
    const cur = await ghGetFile(env, path);
    const body = { message: `shop: product image p${pid} (rubika)`, content: b64, branch: 'main' };
    if (cur) body.sha = cur.sha;
    const put = await fetch(`${GH_API}/repos/${env.GH_REPO}/contents/${path}`, {
      method: 'PUT',
      headers: await ghHeaders(env),
      body: JSON.stringify(body),
    });
    return put.ok ? path : '';
  } catch (e) {
    console.error('putImageToGitHub', e);
    return '';
  }
}

// ─────────────────────────── اطلاع به ادمین‌ها ───────────────────────────

async function notifyAdminsNewUser(user, env) {
  const name = ((user.first_name || '') + ' ' + (user.last_name || '')).trim() || 'بدون نام';
  const text = '🔔 <b>کاربر جدید ربات را استارت کرد!</b>\n\n' +
    `👤 نام: ${esc(name)}\n🔗 یوزرنیم: @${esc(user.username || '—')}\n🆔 آیدی: <code>${user.id}</code>`;
  for (const admin of await getAdmins(env)) {
    await send(admin, text, env).catch(() => {});
  }
}
