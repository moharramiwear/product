#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ربات تلگرام مدیریت محصولات فروشگاه «پوشاک محرمی»
====================================================
قابلیت‌ها (فقط برای ادمین‌ها):
  /start        — منوی اصلی + اعلام کاربر به ادمین‌ها
  /add          — افزودن محصول گام‌به‌گام (عکس، نام، دسته، قیمت، قیمت قبل، رنگ، سایز، جنس، توضیح، شگفت‌انگیز)
  /products     — لیست محصولات با شماره
  /edit <id>    — ویرایش فیلدهای محصول
  /del <id>     — حذف محصول
  /site         — نمایش لینک سایت
  /addadmin <id>— افزودن ادمین جدید
  /deladmin <id>— حذف ادمین
  /admins       — لیست ادمین‌ها
  /cancel       — لغو عملیات جاری

غیر ادمین‌ها فقط پیام «این ربات خصوصی است.» را می‌بینند.

اجرا:
  python3 bot.py            → حالت دائمی (polling بی‌پایان) — مناسب سرور/کامپیوتر روشن
  BOT_ONCE=1 python3 bot.py → فقط یک‌بار پیام‌های رسیده را پردازش و خارج شو — مناسب GitHub Actions

توکن از متغیر محیطی BOT_TOKEN خوانده می‌شود (در فایل نمی‌نویسیم چون ریپو عمومی است).
"""
import json
import os
import re
import sys
import time
import urllib.request
import urllib.parse
import urllib.error

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
# اگر bot.py داخل پوشه bot/ باشد، ریشه ریپو (و فایل‌های سایت) یک سطح بالاتر است
REPO_ROOT = os.path.dirname(BASE_DIR) if os.path.basename(BASE_DIR) == 'bot' else BASE_DIR
PRODUCTS_FILE = os.path.join(REPO_ROOT, 'products.json')
ADMINS_FILE = os.path.join(BASE_DIR, 'admins.json')
IMAGES_DIR = os.path.join(REPO_ROOT, 'images')
SITE_URL_FILE = os.path.join(BASE_DIR, 'site_url.txt')
STATE_FILE = os.path.join(BASE_DIR, '.bot_states.json')

# آیدی تلگرام ادمین اصلی (خود صاحب فروشگاه)
OWNER_ID = 154596511

TOKEN = os.environ.get('BOT_TOKEN', '')
API = 'https://api.telegram.org/bot' + TOKEN
SITE_URL = (os.environ.get('SITE_URL') or
            (open(SITE_URL_FILE, encoding='utf-8').read().strip()
             if os.path.exists(SITE_URL_FILE) else ''))

CAT_KEYS = {
    'مانتو': 'manteau', 'شلوار': 'shalwar', 'بلوز': 'blouse', 'تونیک': 'blouse',
    'شال': 'hijab', 'محرابه': 'hijab', 'مقنعه': 'hijab', 'دامن': 'skirt',
}


# ─────────────────────────── ابزارهای پایه ───────────────────────────

def tg(method, **params):
    """فراخوانی متد API تلگرام؛ خروجی همیشه dict است."""
    if not TOKEN:
        raise RuntimeError('BOT_TOKEN تنظیم نشده است')
    data = json.dumps(params).encode('utf-8')
    req = urllib.request.Request(API + '/' + method, data=data,
                                 headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        body = e.read().decode('utf-8', 'replace')
        try:
            return json.loads(body)
        except Exception:
            return {'ok': False, 'description': body}
    except Exception as e:
        return {'ok': False, 'description': str(e)}


def send(chat_id, text, **kw):
    return tg('sendMessage', chat_id=chat_id, text=text,
              parse_mode='HTML', **kw)


def send_photo_by_id(chat_id, file_id, caption=''):
    return tg('sendPhoto', chat_id=chat_id, photo=file_id, caption=caption)


def download_file(file_id, dest_path):
    """دانلود فایل از سرور تلگرام به دیسک."""
    res = tg('getFile', file_id=file_id)
    if not res.get('ok'):
        return False
    url = 'https://api.telegram.org/file/bot{}/{}'.format(
        TOKEN, res['result']['file_path'])
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
        with urllib.request.urlopen(req, timeout=120) as r, open(dest_path, 'wb') as f:
            f.write(r.read())
        return True
    except Exception:
        return False


# ─────────────────────────── داده‌ها ───────────────────────────

def load_json(path, default):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return default


def save_json(path, data):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)


def load_admins():
    admins = load_json(ADMINS_FILE, [])
    if not isinstance(admins, list):
        admins = []
    admins = [int(a) for a in admins if str(a).strip().isdigit()]
    if OWNER_ID not in admins:
        admins.append(OWNER_ID)
    return admins


def save_admins(admins):
    save_json(ADMINS_FILE, sorted(set(admins)))


def load_products():
    return load_json(PRODUCTS_FILE, [])


def save_products(products):
    save_json(PRODUCTS_FILE, products)


def next_id(products):
    return max([int(p.get('id', 0)) for p in products], default=0) + 1


def find_product(products, ref):
    """یافتن محصول با آیدی عددی."""
    try:
        rid = int(str(ref).strip())
    except (ValueError, TypeError):
        return None
    for p in products:
        if int(p.get('id', -1)) == rid:
            return p
    return None


def save_states():
    save_json(STATE_FILE, STATES)


def load_states():
    global STATES
    STATES = load_json(STATE_FILE, {})


# وضعیت گفت‌وگوی هر کاربر: {chat_id: {'action':..., 'step':..., 'data':{...}}}
STATES = {}


# ─────────────────────────── نمایش محصول ───────────────────────────

def fa(n):
    """تبدیل عدد به رقم فارسی با جداکننده."""
    try:
        s = '{:,}'.format(int(n))
    except (ValueError, TypeError):
        return str(n)
    return s.replace(',', '٬').translate(str.maketrans('0123456789', '۰۱۲۳۴۵۶۷۸۹'))


def product_summary(p, idx=None):
    head = ('<b>{}. {}</b>'.format(idx, p['name']) if idx
            else '<b>{}) {}</b>'.format(p['id'], p['name']))
    lines = [head]
    lines.append('💰 قیمت: {} تومان'.format(fa(p.get('price', 0))))
    if p.get('old'):
        lines.append('📉 قیمت قبل: {} تومان'.format(fa(p['old'])))
    if p.get('colors'):
        lines.append('🎨 رنگ‌ها: {}'.format('، '.join(p['colors'])))
    if p.get('sizes'):
        lines.append('📏 سایزها: {}'.format('، '.join(p['sizes'])))
    if p.get('fabric'):
        lines.append('🧵 جنس: {}'.format(p['fabric']))
    if p.get('cat'):
        lines.append('🏷 دسته: {}'.format(p['cat']))
    if p.get('amazing'):
        lines.append('🔥 شگفت‌انگیز: بله')
    if p.get('desc'):
        lines.append('📝 {}'.format(p['desc'][:120]))
    if p.get('img'):
        lines.append('🖼 عکس: دارد')
    else:
        lines.append('🖼 عکس: ندارد')
    return '\n'.join(lines)


# ─────────────────────────── منوها ───────────────────────────

MAIN_KB = {'keyboard': [
    [{'text': '➕ افزودن محصول'}, {'text': '📋 لیست محصولات'}],
    [{'text': '✏️ ویرایش محصول'}, {'text': '🗑 حذف محصول'}],
    [{'text': '🌐 لینک سایت'}, {'text': '🛡 ادمین‌ها'}],
], 'resize_keyboard': True}


def cancel_kb():
    return {'keyboard': [[{'text': '❌ انصراف'}]], 'resize_keyboard': True}


def yesno_kb():
    return {'keyboard': [[{'text': '✅ بله'}, {'text': '❌ خیر'}]],
            'resize_keyboard': True}


def skip_kb():
    return {'keyboard': [[{'text': '⏭ رد کردن'}], [{'text': '❌ انصراف'}]],
            'resize_keyboard': True}


# ─────────────────────────── منطق گفت‌وگو ───────────────────────────

ADD_STEPS = [
    ('photo', '🖼 <b>گام ۱ از ۹ — عکس محصول</b>\n\nیک عکس از محصول بفرستید.\n(اگر عکس ندارید «⏭ رد کردن» را بزنید)', 'photo_or_skip'),
    ('name', '📝 <b>گام ۲ از ۹ — نام محصول</b>\n\nمثال: <code>مانتو ترند کتی آستین‌بلند</code>\n\nنام محصول را بنویسید و بفرستید:', 'text'),
    ('cat', '🏷 <b>گام ۳ از ۹ — دسته محصول</b>\n\nیکی از این‌ها را بنویسید:\n<code>مانتو</code> — <code>شلوار</code> — <code>بلوز</code> — <code>شال</code> — <code>دامن</code>\n\nیا «⏭ رد کردن» برای دسته «سایر»', 'text_or_skip'),
    ('price', '💰 <b>گام ۴ از ۹ — قیمت عمده (تومان)</b>\n\nفقط عدد بفرستید، مثال: <code>890000</code>', 'number'),
    ('old', '📉 <b>گام ۵ از ۹ — قیمت قبل از تخفیف (تومان)</b>\n\nفقط عدد بفرستید یا «⏭ رد کردن» اگر تخفیف ندارد.', 'number_or_skip'),
    ('colors', '🎨 <b>گام ۶ از ۹ — رنگ‌بندی</b>\n\nرنگ‌ها را با علامت <code>-</code> جدا کنید، مثال:\n<code>قرمز - مشکی - کرم</code>\n\nیا «⏭ رد کردن»', 'text_or_skip'),
    ('sizes', '📏 <b>گام ۷ از ۹ — سایزبندی</b>\n\nسایزها را با علامت <code>-</code> جدا کنید، مثال:\n<code>S - M - L - XL</code>\n\nیا «⏭ رد کردن»', 'text_or_skip'),
    ('fabric', '🧵 <b>گام ۸ از ۹ — جنس پارچه</b>\n\nمثال: <code>کرپ ضد چروک</code>\n\nیا «⏭ رد کردن»', 'text_or_skip'),
    ('desc', '📖 <b>گام ۹ از ۹ — توضیحات</b>\n\nتوضیح کوتاه محصول را بنویسید یا «⏭ رد کردن»', 'text_or_skip'),
]

EDIT_FIELDS = {
    'photo': ('🖼 عکس', 'photo'),
    'name': ('📝 نام', 'text'),
    'price': ('💰 قیمت عمده', 'number'),
    'old': ('📉 قیمت قبل از تخفیف', 'number_or_empty'),
    'colors': ('🎨 رنگ‌بندی', 'text'),
    'sizes': ('📏 سایزبندی', 'text'),
    'fabric': ('🧵 جنس پارچه', 'text'),
    'desc': ('📖 توضیحات', 'text'),
    'amazing': ('🔥 شگفت‌انگیز (بله/خیر)', 'bool'),
    'cat': ('🏷 دسته', 'text'),
}


def start_add(chat_id):
    STATES[str(chat_id)] = {'action': 'add', 'step': 0, 'data': {}}
    save_states()
    step_key, step_text, step_type = ADD_STEPS[0]
    send(chat_id, '➕ <b>افزودن محصول جدید</b>\n\n' + step_text,
         reply_markup=cancel_kb() if step_type != 'photo_or_skip' else skip_kb())


def handle_add(chat_id, msg):
    st = STATES[str(chat_id)]
    step_idx = st['step']
    step_key, step_text, step_type = ADD_STEPS[step_idx]
    text = (msg.get('text') or '').strip()
    photo = msg.get('photo')

    # انصراف
    if text == '❌ انصراف':
        del STATES[str(chat_id)]
        save_states()
        send(chat_id, '❌ عملیات لغو شد.', reply_markup=MAIN_KB)
        return

    # اعتبارسنجی ورودی گام جاری
    if step_type == 'photo_or_skip':
        if photo:
            file_id = photo[-1]['file_id']
            st['data']['photo_file_id'] = file_id
        elif text == '⏭ رد کردن':
            pass
        else:
            send(chat_id, '🖼 لطفاً یک عکس بفرستید، یا «⏭ رد کردن» را بزنید.')
            return
    elif step_type in ('text', 'text_or_skip', 'number', 'number_or_skip',
                       'number_or_empty'):
        if not text:
            send(chat_id, '⚠️ لطفاً یک متن بفرستید.')
            return
        if step_type in ('number', 'number_or_skip', 'number_or_empty'):
            if text == '⏭ رد کردن' and step_type != 'number':
                pass
            else:
                cleaned = re.sub(r'[۰-۹]', lambda m: str('۰۱۲۳۴۵۶۷۸۹'.index(m.group())), text)
                cleaned = re.sub(r'[,٬\s]', '', cleaned)
                if not re.fullmatch(r'\d+', cleaned):
                    send(chat_id, '⚠️ لطفاً فقط عدد بفرستید (مثال: <code>890000</code>).')
                    return
                if int(cleaned) <= 0:
                    send(chat_id, '⚠️ قیمت باید عددی مثبت باشد.')
                    return
                st['data'][step_key] = int(cleaned)
                # ذخیره مستقیم برای گام‌های عددی انجام می‌شود؛ از ادامه جلوگیری
                st['step'] += 1
                _advance_add(chat_id, st)
                return
        if text == '⏭ رد کردن' and step_type in ('text_or_skip', 'number_or_skip'):
            pass
        else:
            if step_key == 'cat':
                # دسته را به کلید انگلیسی تبدیل کن
                matched = None
                for fa_name, key in CAT_KEYS.items():
                    if fa_name in text:
                        matched = key
                        break
                st['data']['cat'] = matched or 'other'
            elif step_key == 'colors':
                st['data']['colors'] = [c.strip() for c in re.split(r'[-،,/\n]+', text) if c.strip()]
            elif step_key == 'sizes':
                st['data']['sizes'] = [s.strip() for s in re.split(r'[-،,/\n]+', text) if s.strip()]
            else:
                st['data'][step_key] = text

    st['step'] += 1
    _advance_add(chat_id, st)


def _advance_add(chat_id, st):
    """نمایش گام بعدی یا ذخیره نهایی محصول."""
    if st['step'] < len(ADD_STEPS):
        step_key, step_text, step_type = ADD_STEPS[st['step']]
        kb = skip_kb() if 'skip' in step_type or step_type == 'photo_or_skip' else cancel_kb()
        send(chat_id, step_text, reply_markup=kb)
        save_states()
        return

    # ذخیره نهایی
    data = st['data']
    products = load_products()
    pid = next_id(products)
    img_url = ''
    if data.get('photo_file_id'):
        os.makedirs(IMAGES_DIR, exist_ok=True)
        ext = '.jpg'
        dest = os.path.join(IMAGES_DIR, 'p{}.jpg'.format(pid))
        if download_file(data['photo_file_id'], dest):
            img_url = 'images/p{}.jpg'.format(pid)
    price = data.get('price', 0)
    old = data.get('old', 0)
    p = {
        'id': pid,
        'cat': data.get('cat', 'other'),
        'name': data.get('name', 'محصول جدید'),
        'img': img_url,
        'price': price,
        'old': old if old and price and old > price else 0,
        'colors': data.get('colors', []),
        'sizes': data.get('sizes', []),
        'desc': data.get('desc', ''),
        'fabric': data.get('fabric', ''),
        'amazing': bool(old and price and old > price),
    }
    products.append(p)
    save_products(products)
    del STATES[str(chat_id)]
    save_states()
    text = '✅ <b>محصول با موفقیت افزوده شد!</b>\n\n' + product_summary(p)
    send(chat_id, text, reply_markup=MAIN_KB)
    notify_site_changed()


def start_edit(chat_id, ref=''):
    if ref:
        _edit_choose_field(chat_id, ref)
    else:
        products = load_products()
        if not products:
            send(chat_id, 'هنوز محصولی ثبت نشده است. اول با «➕ افزودن محصول» یکی بسازید.',
                 reply_markup=MAIN_KB)
            return
        STATES[str(chat_id)] = {'action': 'edit_id'}
        save_states()
        listing = '\n\n'.join(product_summary(p, idx=i + 1)
                              for i, p in enumerate(products[:30]))
        send(chat_id, '✏️ <b>شماره (ID) محصولی که می‌خواهید ویرایش کنید را بفرستید:</b>\n\n' + listing,
             reply_markup=cancel_kb())


def _edit_choose_field(chat_id, ref):
    products = load_products()
    p = find_product(products, ref)
    if not p:
        send(chat_id, '⚠️ محصولی با این شماره پیدا نشد. دوباره تلاش کنید.')
        return
    STATES[str(chat_id)] = {'action': 'edit_field', 'pid': p['id']}
    save_states()
    rows = []
    keys = list(EDIT_FIELDS.keys())
    for i in range(0, len(keys), 2):
        row = [{'text': EDIT_FIELDS[k][0] + ' (' + k + ')'} for k in keys[i:i + 2]]
        rows.append(row)
    rows.append([{'text': '❌ انصراف'}])
    kb = {'keyboard': rows, 'resize_keyboard': True}
    send(chat_id, '✏️ ویرایش «<b>{}</b>» (ID: {})\n\nکدام فیلد را تغییر می‌دهید؟ دکمهٔ مربوطه را بزنید:'.format(p['name'], p['id']),
         reply_markup=kb)


def handle_edit(chat_id, msg):
    st = STATES.get(str(chat_id)) or {}
    text = (msg.get('text') or '').strip()

    if text == '❌ انصراف':
        del STATES[str(chat_id)]
        save_states()
        send(chat_id, '❌ عملیات لغو شد.', reply_markup=MAIN_KB)
        return

    if st.get('action') == 'edit_id':
        if not re.fullmatch(r'\d+', text or ''):
            send(chat_id, '⚠️ فقط شمارهٔ محصول (مثلاً <code>3</code>) را بفرستید.')
            return
        _edit_choose_field(chat_id, text)
        return

    if st.get('action') == 'edit_field':
        # تشخیص فیلد از روی متن دکمه یا کلید خام
        field = None
        m = re.search(r'\((\w+)\)$', text or '')
        if m and m.group(1) in EDIT_FIELDS:
            field = m.group(1)
        elif text in EDIT_FIELDS:
            field = text
        if not field:
            send(chat_id, '⚠️ دکمهٔ مربوط به فیلد را بزنید.')
            return
        st['action'] = 'edit_value'
        st['field'] = field
        save_states()
        label, ftype = EDIT_FIELDS[field]
        hint = ''
        if field == 'colors':
            hint = '\n\nمثال: <code>قرمز - مشکی - کرم</code>'
        elif field == 'sizes':
            hint = '\n\nمثال: <code>S - M - L - XL</code>'
        elif field == 'cat':
            hint = '\n\nیکی از: <code>مانتو، شلوار، بلوز، شال، دامن</code>'
        elif ftype.startswith('number'):
            hint = '\n\nفقط عدد بفرستید (یا «پاک» برای حذف مقدار).'
        elif field == 'amazing':
            hint = '\n\nبنویسید: <code>بله</code> یا <code>خیر</code>'
        elif field == 'photo':
            hint = '\n\nعکس جدید را بفرستید.'
        send(chat_id, '✏️ مقدار جدید برای «{}» را بفرستید:{}'.format(label, hint),
             reply_markup=cancel_kb())
        return

    if st.get('action') == 'edit_value':
        field = st.get('field')
        pid = st.get('pid')
        products = load_products()
        p = find_product(products, pid)
        if not p:
            del STATES[str(chat_id)]
            save_states()
            send(chat_id, '⚠️ محصول پیدا نشد؛ دوباره از /edit شروع کنید.', reply_markup=MAIN_KB)
            return
        label, ftype = EDIT_FIELDS.get(field, ('?', 'text'))

        if ftype == 'photo':
            photo = msg.get('photo')
            if not photo:
                send(chat_id, '⚠️ لطفاً یک عکس بفرستید.')
                return
            os.makedirs(IMAGES_DIR, exist_ok=True)
            dest = os.path.join(IMAGES_DIR, 'p{}.jpg'.format(p['id']))
            if not download_file(photo[-1]['file_id'], dest):
                send(chat_id, '⚠️ دانلود عکس ناموفق بود؛ دوباره تلاش کنید.')
                return
            p['img'] = 'images/p{}.jpg'.format(p['id'])
        elif ftype == 'bool':
            t = (text or '').strip()
            if t in ('بله', '✅ بله', 'yes', '1'):
                p['amazing'] = True
            elif t in ('خیر', '❌ خیر', 'no', '0'):
                p['amazing'] = False
            else:
                send(chat_id, '⚠️ فقط بنویسید: <code>بله</code> یا <code>خیر</code>')
                return
        elif ftype.startswith('number'):
            if (text or '').strip() == 'پاک':
                p[field] = 0
            else:
                cleaned = re.sub(r'[۰-۹]', lambda m: str('۰۱۲۳۴۵۶۷۸۹'.index(m.group())), text or '')
                cleaned = re.sub(r'[,٬\s]', '', cleaned)
                if not re.fullmatch(r'\d+', cleaned) or int(cleaned) <= 0:
                    send(chat_id, '⚠️ فقط عدد مثبت بفرستید (یا «پاک» برای حذف).')
                    return
                p[field] = int(cleaned)
        else:
            if field == 'colors':
                p['colors'] = [c.strip() for c in re.split(r'[-،,/\n]+', text or '') if c.strip()]
            elif field == 'sizes':
                p['sizes'] = [s.strip() for s in re.split(r'[-،,/\n]+', text or '') if s.strip()]
            elif field == 'cat':
                matched = None
                for fa_name, key in CAT_KEYS.items():
                    if fa_name in (text or ''):
                        matched = key
                        break
                p['cat'] = matched or 'other'
            else:
                p[field] = text

        # هم‌خوانی old > price
        if p.get('old') and p.get('price') and p['old'] <= p['price']:
            p['old'] = 0
            p['amazing'] = False

        save_products(products)
        del STATES[str(chat_id)]
        save_states()
        send(chat_id, '✅ <b>محصول به‌روزرسانی شد!</b>\n\n' + product_summary(p),
             reply_markup=MAIN_KB)
        notify_site_changed()
        return


def start_del(chat_id, ref=''):
    products = load_products()
    if not products:
        send(chat_id, 'محصولی برای حذف وجود ندارد.', reply_markup=MAIN_KB)
        return
    if ref:
        _del_confirm(chat_id, ref)
    else:
        STATES[str(chat_id)] = {'action': 'del_id'}
        save_states()
        listing = '\n\n'.join(product_summary(p, idx=i + 1)
                              for i, p in enumerate(products[:30]))
        send(chat_id, '🗑 <b>شماره (ID) محصولی که می‌خواهید حذف کنید را بفرستید:</b>\n\n' + listing,
             reply_markup=cancel_kb())


def _del_confirm(chat_id, ref):
    products = load_products()
    p = find_product(products, ref)
    if not p:
        send(chat_id, '⚠️ محصولی با این شماره پیدا نشد.')
        return
    STATES[str(chat_id)] = {'action': 'del_confirm', 'pid': p['id']}
    save_states()
    send(chat_id, '⚠️ محصول زیر حذف شود؟\n\n' + product_summary(p) +
              '\n\nبرای تأیید <code>بله</code>، برای انصراف <code>خیر</code> بفرستید.',
         reply_markup=yesno_kb())


def handle_del(chat_id, msg):
    st = STATES.get(str(chat_id)) or {}
    text = (msg.get('text') or '').strip()

    if text in ('❌ انصراف', 'خیر', '❌ خیر'):
        del STATES[str(chat_id)]
        save_states()
        send(chat_id, '❌ حذف لغو شد.', reply_markup=MAIN_KB)
        return

    if st.get('action') == 'del_id':
        if not re.fullmatch(r'\d+', text or ''):
            send(chat_id, '⚠️ فقط شمارهٔ محصول (مثلاً <code>3</code>) را بفرستید.')
            return
        _del_confirm(chat_id, text)
        return

    if st.get('action') == 'del_confirm':
        if text not in ('بله', '✅ بله'):
            send(chat_id, '⚠️ فقط <code>بله</code> یا <code>خیر</code> بفرستید.')
            return
        products = load_products()
        pid = st.get('pid')
        p = find_product(products, pid)
        if p:
            products = [x for x in products if int(x.get('id', -1)) != int(pid)]
            save_products(products)
            # حذف عکس محصول از دیسک
            img = (p.get('img') or '')
            if img.startswith('images/'):
                try:
                    os.remove(os.path.join(REPO_ROOT, img))
                except OSError:
                    pass
            send(chat_id, '🗑 محصول «<b>{}</b>» حذف شد.'.format(p['name']),
                 reply_markup=MAIN_KB)
            notify_site_changed()
        else:
            send(chat_id, '⚠️ محصول پیدا نشد.', reply_markup=MAIN_KB)
        del STATES[str(chat_id)]
        save_states()
        return


def notify_admins_new_user(user):
    """اعلام کاربر جدید /start به همهٔ ادمین‌ها."""
    uid = user.get('id', '?')
    first = user.get('first_name') or ''
    last = user.get('last_name') or ''
    username = user.get('username')
    name = (first + ' ' + last).strip() or 'بدون نام'
    text = ('🔔 <b>کاربر جدید ربات را استارت کرد!</b>\n\n'
            '👤 نام: {}\n'
            '🔗 یوزرنیم: @{}\n'
            '🆔 آیدی: <code>{}</code>').format(name, username or '—', uid)
    for admin in load_admins():
        send(admin, text)


def handle_update(upd):
    """پردازش یک آپدیت تلگرام."""
    msg = upd.get('message') or upd.get('edited_message') or {}
    if not msg:
        return
    chat_id = msg.get('chat', {}).get('id')
    user = msg.get('from', {})
    uid = user.get('id')
    if not chat_id or not uid:
        return

    text = (msg.get('text') or '').strip()
    admins = load_admins()

    # ── هر کسی /start بزند: اعلان به ادمین‌ها ──
    if text in ('/start', '/start@MoharamiWearbot', 'شروع'):
        if uid not in admins:
            send(chat_id, 'این ربات خصوصی است.')
            notify_admins_new_user(user)
            return
        STATES.pop(str(chat_id), None)
        save_states()
        send(chat_id,
             'سلام حاجی! 👚\nربات مدیریت فروشگاه <b>پوشاک محرمی</b> آماده است.\n\n'
             'از منوی پایین استفاده کنید یا:\n'
             '➕ افزودن محصول\n📋 لیست محصولات\n✏️ ویرایش محصول\n🗑 حذف محصول\n🌐 لینک سایت\n\n'
             'دستورها: /add — /products — /edit — /del — /site — /admins — /addadmin — /cancel',
             reply_markup=MAIN_KB)
        return

    # ── غیر ادمین‌ها ──
    if uid not in admins:
        send(chat_id, 'این ربات خصوصی است.')
        return

    st = STATES.get(str(chat_id))

    # ── دستورهای سراسری ──
    if text == '/cancel' or text == '❌ انصراف' and not st:
        STATES.pop(str(chat_id), None)
        save_states()
        send(chat_id, '✅ عملیاتی در جریان نبود.', reply_markup=MAIN_KB)
        return
    if text == '/cancel':
        STATES.pop(str(chat_id), None)
        save_states()
        send(chat_id, '❌ عملیات لغو شد.', reply_markup=MAIN_KB)
        return

    if text.startswith('/addadmin'):
        m = re.search(r'\d{5,}', text)
        if not m:
            send(chat_id, 'استفاده: <code>/addadmin 123456789</code>')
            return
        new_admin = int(m.group())
        admins = load_admins()
        if new_admin in admins:
            send(chat_id, 'این آیدی از قبل ادمین است.')
            return
        admins.append(new_admin)
        save_admins(admins)
        send(chat_id, '✅ ادمین جدید افزوده شد: <code>{}</code>'.format(new_admin))
        try:
            send(new_admin, '🎉 شما به عنوان ادمین ربات پوشاک محرمی اضافه شدید!\n/start را بزنید.')
        except Exception:
            pass
        return

    if text.startswith('/deladmin'):
        m = re.search(r'\d{5,}', text)
        if not m:
            send(chat_id, 'استفاده: <code>/deladmin 123456789</code>')
            return
        target = int(m.group())
        if target == OWNER_ID:
            send(chat_id, '⚠️ ادمین اصلی قابل حذف نیست.')
            return
        admins = [a for a in load_admins() if a != target]
        save_admins(admins)
        send(chat_id, '✅ ادمین حذف شد: <code>{}</code>'.format(target))
        return

    if text == '/admins' or text == '🛡 ادمین‌ها':
        admins = load_admins()
        if SITE_URL:
            site_line = '\n🌐 سایت: {}'.format(SITE_URL)
        else:
            site_line = ''
        send(chat_id, '🛡 <b>ادمین‌های ربات:</b>\n' +
              '\n'.join('• <code>{}</code>{}'.format(a, ' (اصلی)' if a == OWNER_ID else '')
                        for a in admins) + site_line)
        return

    if text in ('/site', '🌐 لینک سایت'):
        if SITE_URL:
            send(chat_id, '🌐 <b>لینک فروشگاه پوشاک محرمی:</b>\n\n{}‎\n\n'
                  'این لینک را برای مشتری‌ها بفرستید؛ هر تغییری اینجا بدهید، سایت خودکار به‌روز می‌شود.'.format(SITE_URL))
        else:
            send(chat_id, '⚠️ لینک سایت هنوز تنظیم نشده است.\n'
                  'در فایل <code>site_url.txt</code> کنار ربات، آدرس سایت را بنویسید یا متغیر SITE_URL را تنظیم کنید.')
        return

    # ── حالت‌های گفت‌وگو ──
    if st:
        action = st.get('action')
        if action == 'add':
            handle_add(chat_id, msg)
            return
        if action in ('edit_id', 'edit_field', 'edit_value'):
            handle_edit(chat_id, msg)
            return
        if action in ('del_id', 'del_confirm'):
            handle_del(chat_id, msg)
            return

    # ── دکمه‌ها و دستورهای منو ──
    if text in ('/add', '➕ افزودن محصول'):
        start_add(chat_id)
        return
    if text in ('/products', '/list', '📋 لیست محصولات'):
        products = load_products()
        if not products:
            send(chat_id, 'هنوز محصولی ثبت نشده است.', reply_markup=MAIN_KB)
            return
        listing = '\n\n'.join(product_summary(p) for p in products[:40])
        more = ('\n\n… و {} محصول دیگر'.format(len(products) - 40)) if len(products) > 40 else ''
        send(chat_id, '📋 <b>محصولات فروشگاه ({})</b>\n\n'.format(len(products)) + listing + more)
        return
    if text.startswith('/edit'):
        start_edit(chat_id, text.split()[-1] if len(text.split()) > 1 else '')
        return
    if text == '✏️ ویرایش محصول':
        start_edit(chat_id)
        return
    if text.startswith('/del'):
        start_del(chat_id, text.split()[-1] if len(text.split()) > 1 else '')
        return
    if text == '🗑 حذف محصول':
        start_del(chat_id)
        return

    # ── پیام آزاد ادمین بدون حالت ──
    send(chat_id, 'دستور را متوجه نشدم 🤔\nاز منوی پایین استفاده کنید یا /start را بزنید.')


# ─────────────────────────── همگام‌سازی سایت ───────────────────────────

def notify_site_changed():
    """بعد از هر تغییر محصول:
    - در حالت گیت (GitHub Actions یا سرور با گیت): commit و push خودکار
    - در حالت عادی: فقط لاگ
    """
    msg = '🔄 products.json تغییر کرد'
    print(msg)
    if os.environ.get('BOT_NO_GIT'):
        return
    git_dir = os.path.join(REPO_ROOT, '.git')
    if not os.path.isdir(git_dir):
        return
    cmds = [
        ['git', 'add', '-A'],
        ['git', '-c', 'user.name=MaharamiWear Bot', '-c',
         'user.email=bot@mahramiwear.local',
         'commit', '-m', 'shop: update products via bot'],
    ]
    import subprocess
    for c in cmds:
        try:
            subprocess.run(c, cwd=REPO_ROOT, check=False,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except Exception:
            pass
    # پوش فقط اگر ریموت و توکن موجود باشد
    push_url = os.environ.get('GIT_PUSH_URL')
    if push_url:
        try:
            subprocess.run(['git', 'push', push_url, 'HEAD'],
                           cwd=REPO_ROOT, check=False,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except Exception:
            pass
    else:
        try:
            subprocess.run(['git', 'push'], cwd=REPO_ROOT, check=False,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except Exception:
            pass


# ─────────────────────────── حلقهٔ اصلی ───────────────────────────

def process_once(long_poll=False):
    """یک دور پردازش آپدیت‌ها (برای BOT_ONCE) — برمی‌گرداند چند پیام پردازش شد."""
    # offset را در فایل نگه می‌داریم تا بین اجراها حفظ شود
    try:
        with open(os.path.join(BASE_DIR, '.offset'), encoding='utf-8') as f:
            offset = int(f.read().strip() or 0)
    except Exception:
        offset = 0
    # long_poll: تا ۲۵ ثانیه منتظر پیام می‌ماند (بهینه برای پنجرهٔ اجرای GitHub Actions)
    res = tg('getUpdates', offset=offset, timeout=25 if long_poll else 0,
             limit=30, allowed_updates=['message'])
    if not res.get('ok'):
        print('getUpdates error:', res.get('description'))
        return 0
    count = 0
    max_upd = offset
    for upd in res.get('result', []):
        uid = upd.get('update_id', 0)
        if uid >= offset:
            try:
                handle_update(upd)
                count += 1
            except Exception as e:
                print('handler error:', e)
        max_upd = max(max_upd, uid)
    if res.get('result'):
        with open(os.path.join(BASE_DIR, '.offset'), 'w', encoding='utf-8') as f:
            f.write(str(max_upd + 1))
    return count


def main():
    if not TOKEN:
        print('خطا: متغیر محیطی BOT_TOKEN تنظیم نشده است.')
        print('مثال: BOT_TOKEN=123456:ABC... python3 bot.py')
        sys.exit(1)
    me = tg('getMe')
    if not me.get('ok'):
        print('خطا در اتصال به تلگرام:', me.get('description'))
        sys.exit(1)
    print('ربات @{} شروع به کار کرد'.format(me['result'].get('username')))
    load_states()

    if os.environ.get('BOT_ONCE'):
        # در GitHub Actions: چند دور long-poll پشت سر هم تا پنجرهٔ اجرا پر شود
        rounds = int(os.environ.get('BOT_ROUNDS', '1'))
        total = 0
        for _ in range(max(1, rounds)):
            total += process_once(long_poll=True)
        print('{} پیام پردازش شد'.format(total))
        return

    # حلقهٔ polling دائمی
    offset = 0
    while True:
        try:
            res = tg('getUpdates', offset=offset, timeout=25, limit=30,
                     allowed_updates=['message'])
            if res.get('ok'):
                for upd in res.get('result', []):
                    offset = max(offset, upd.get('update_id', 0) + 1)
                    try:
                        handle_update(upd)
                    except Exception as e:
                        print('handler error:', e)
            else:
                print('getUpdates error:', res.get('description'))
                time.sleep(3)
        except KeyboardInterrupt:
            print('خروج با Ctrl+C')
            break
        except Exception as e:
            print('poll error:', e)
            time.sleep(5)


if __name__ == '__main__':
    main()
