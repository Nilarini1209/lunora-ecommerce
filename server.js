require('dotenv').config();
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const db = require('./db');

// ---------- settings ----------
const PORT = process.env.PORT || 3000;
const SECRET = process.env.JWT_SECRET || (console.warn('JWT_SECRET missing in .env: using a temporary one (logins reset on restart)'), crypto.randomBytes(32).toString('hex'));
const LOW_STOCK = +process.env.LOW_STOCK || 5;
const SIZES = ['XS', 'S', 'M', 'L', 'XL'];
const CATEGORIES = ['casual', 'office', 'party', 'ethnic'];
const STATUS_FLOW = {                       // which status can follow which
  awaiting_payment: ['placed', 'cancelled'],
  placed: ['packed', 'cancelled'],
  packed: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (msg, status = 400) => { throw new HttpError(status, msg); };

const app = express();
app.use(express.json({ limit: '100kb' }));

// ---------- login helpers ----------
app.use((req, _res, next) => {              // reads the login token if there is one
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) { try { req.user = jwt.verify(h.slice(7), SECRET); } catch { /* not logged in */ } }
  next();
});
const needUser = (req, _res, next) => next(req.user ? undefined : new HttpError(401, 'Please log in'));
const needAdmin = (req, _res, next) => next(req.user?.role === 'admin' ? undefined : new HttpError(req.user ? 403 : 401, req.user ? 'Admins only' : 'Please log in'));
const makeToken = (u) => jwt.sign({ id: u.id, name: u.name, role: u.role }, SECRET, { expiresIn: '7d' });
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role });

// ---------- products ----------
function shape(p) {                         // database row -> the same shape your front-end uses
  const cols = db.prepare('SELECT colour, photo FROM product_colors WHERE product_id=? ORDER BY id').all(p.id);
  const stock = db.prepare('SELECT COALESCE(SUM(stock),0) n FROM variants WHERE product_id=?').get(p.id).n;
  return {
    id: p.id, name: p.name, category: p.category, price: p.price, style: p.style,
    occasion: p.occasion, rating: p.rating, isNew: !!p.is_new, active: !!p.active,
    colors: cols.map((c) => c.colour),
    photos: Object.fromEntries(cols.filter((c) => c.photo).map((c) => [c.colour, c.photo])),
    inStock: stock > 0,
  };
}

app.get('/api/products', (req, res) => {
  const { category, q, color, size, minPrice, maxPrice, sort } = req.query;
  const where = ['p.active = 1'], args = [];
  if (category === 'new') where.push('p.is_new = 1');
  else if (category && category !== 'all') { where.push('p.category = ?'); args.push(category); }
  if (q) { where.push('(p.name LIKE ? OR p.category LIKE ? OR p.style LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (color) { where.push('EXISTS (SELECT 1 FROM product_colors c WHERE c.product_id=p.id AND c.colour=?)'); args.push(color); }
  if (size) { where.push('EXISTS (SELECT 1 FROM variants v WHERE v.product_id=p.id AND v.size=? AND v.stock>0)'); args.push(size); }
  if (minPrice) { where.push('p.price >= ?'); args.push(+minPrice); }
  if (maxPrice) { where.push('p.price <= ?'); args.push(+maxPrice); }
  const order = sort === 'lo' ? 'p.price ASC' : sort === 'hi' ? 'p.price DESC' : 'p.is_new DESC, p.rating DESC';
  const rows = db.prepare(`SELECT p.* FROM products p WHERE ${where.join(' AND ')} ORDER BY ${order}`).all(...args);
  res.json(rows.map(shape));
});

app.get('/api/products/:id', (req, res) => {
  const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(+req.params.id) || fail('Product not found', 404);
  const stock = db.prepare('SELECT colour, size, stock FROM variants WHERE product_id=?').all(p.id);
  res.json({ ...shape(p), stock });          // stock per colour and size
});

// "Find Your Style": /api/recommend?style=boho&occasion=brunch&budget=a   (a: <2500, b: 2500-4500, c: 4500+)
app.get('/api/recommend', (req, res) => {
  const { style, occasion, budget } = req.query;
  const range = { a: [0, 2500], b: [2500, 4500], c: [4500, 1e9] }[budget] || fail('budget must be a, b or c');
  if (!style || !occasion) fail('style and occasion are required');
  let rows = db.prepare('SELECT * FROM products WHERE active=1 AND occasion=? AND price>=? AND price<?').all(occasion, ...range);
  const fallback = rows.length === 0;
  if (fallback) rows = db.prepare('SELECT * FROM products WHERE active=1 AND price>=? AND price<?').all(...range);
  const out = rows.map((p) => ({
    ...shape(p), score: (p.style === style ? 2 : 0) + p.is_new,
    why: (p.style === style ? `Matches your ${style} style` : `Closest ${style} alternative`) + (fallback ? ' · nearest occasion' : ` · right for ${occasion}`),
  })).sort((a, b) => b.score - a.score).slice(0, 8);
  res.json(out);
});

// ---------- accounts ----------
const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });

app.post('/api/auth/register', authLimit, (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !/^\S+@\S+\.\S+$/.test(email || '')) fail('Enter your name and a valid email');
  if (!password || password.length < 8) fail('Password must be at least 8 characters');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email.toLowerCase())) fail('This email is already registered', 409);
  const id = db.prepare('INSERT INTO users (name,email,password_hash) VALUES (?,?,?)')
    .run(name.trim(), email.toLowerCase(), bcrypt.hashSync(password, 10)).lastInsertRowid;
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  res.status(201).json({ token: makeToken(user), user: publicUser(user) });
});

app.post('/api/auth/login', authLimit, (req, res) => {
  const { email, password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE email=?').get(String(email || '').toLowerCase());
  if (!user || !bcrypt.compareSync(String(password || ''), user.password_hash)) fail('Wrong email or password', 401);
  res.json({ token: makeToken(user), user: publicUser(user) });
});

app.get('/api/me', needUser, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id) || fail('Account not found', 404);
  res.json(publicUser(user));
});

// ---------- wishlist ----------
app.get('/api/wishlist', needUser, (req, res) => {
  res.json(db.prepare('SELECT product_id FROM wishlist WHERE user_id=?').all(req.user.id).map((r) => r.product_id));
});
app.post('/api/wishlist/:productId', needUser, (req, res) => {
  if (!db.prepare('SELECT 1 FROM products WHERE id=?').get(+req.params.productId)) fail('Product not found', 404);
  db.prepare('INSERT OR IGNORE INTO wishlist (user_id,product_id) VALUES (?,?)').run(req.user.id, +req.params.productId);
  res.status(201).json({ ok: true });
});
app.delete('/api/wishlist/:productId', needUser, (req, res) => {
  db.prepare('DELETE FROM wishlist WHERE user_id=? AND product_id=?').run(req.user.id, +req.params.productId);
  res.json({ ok: true });
});

// ---------- coupons + orders ----------
function couponDiscount(code, subtotal) {   // all coupon rules are checked here, on the server
  if (!code) return { discount: 0, coupon: null };
  const c = db.prepare('SELECT * FROM coupons WHERE code=? AND active=1').get(String(code).trim().toUpperCase()) || fail('Coupon code is not valid');
  if (c.expires_at && new Date(c.expires_at) < new Date()) fail('This coupon has expired');
  if (c.usage_limit && c.used_count >= c.usage_limit) fail('This coupon has been fully used');
  if (subtotal < c.min_order) fail(`Add items worth ₹${c.min_order} or more to use this coupon`);
  const discount = c.type === 'percent' ? Math.round((subtotal * c.value) / 100) : Math.min(c.value, subtotal);
  return { discount, coupon: c };
}
const shippingFor = (amountAfterDiscount) => (amountAfterDiscount >= 2999 ? 0 : 149);

app.post('/api/coupons/validate', (req, res) => {
  const subtotal = +req.body?.subtotal || 0;
  const { discount, coupon } = couponDiscount(req.body?.code, subtotal);
  res.json({ code: coupon?.code || null, discount });
});

// body: { items:[{productId,colour,size,qty}], coupon, paymentMethod:'cod'|'online',
//         customer:{name,phone,address,city,pincode} }
const placeOrder = db.transaction((body, userId) => {
  const { items, coupon, customer: c = {} } = body;
  const paymentMethod = body.paymentMethod === 'online' ? 'online' : 'cod';
  if (!Array.isArray(items) || !items.length || items.length > 50) fail('Your cart is empty');
  for (const f of ['name', 'phone', 'address', 'city', 'pincode']) if (!String(c[f] || '').trim()) fail(`Please fill in your ${f}`);

  let subtotal = 0; const lines = [];
  for (const it of items) {
    const qty = Math.floor(+it.qty);
    if (!(qty >= 1 && qty <= 10)) fail('Quantity must be between 1 and 10');
    // the price comes from the database, never from the browser
    const v = db.prepare(`SELECT v.id, p.id pid, p.name, p.price FROM variants v JOIN products p ON p.id=v.product_id
                          WHERE v.product_id=? AND v.colour=? AND v.size=? AND p.active=1`).get(+it.productId, String(it.colour), String(it.size));
    if (!v) fail('One of the items is no longer available');
    // take the stock; if two people buy the last piece, only one update succeeds
    const taken = db.prepare('UPDATE variants SET stock = stock - ? WHERE id=? AND stock >= ?').run(qty, v.id, qty);
    if (!taken.changes) fail(`Sorry, ${v.name} (${it.colour}, ${it.size}) is out of stock`, 409);
    subtotal += v.price * qty;
    lines.push({ pid: v.pid, name: v.name, colour: it.colour, size: it.size, price: v.price, qty });
  }

  const { discount, coupon: cp } = couponDiscount(coupon, subtotal);
  if (cp) db.prepare('UPDATE coupons SET used_count = used_count + 1 WHERE id=?').run(cp.id);
  const shipping = shippingFor(subtotal - discount);
  const total = subtotal - discount + shipping;
  // TODO (payments): for 'online', create a Razorpay order here and mark it 'placed' only
  // after Razorpay's webhook confirms payment. Until then it waits as 'awaiting_payment'.
  const status = paymentMethod === 'online' ? 'awaiting_payment' : 'placed';

  const id = db.prepare(`INSERT INTO orders (user_id,name,phone,address,city,pincode,payment_method,subtotal,discount,shipping,total,coupon_code,status)
                         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(userId || null, c.name.trim(), c.phone.trim(), c.address.trim(), c.city.trim(), c.pincode.trim(),
      paymentMethod, subtotal, discount, shipping, total, cp?.code || null, status).lastInsertRowid;
  const orderNo = `LN${10000 + Number(id)}`;
  db.prepare('UPDATE orders SET order_no=? WHERE id=?').run(orderNo, id);
  const addLine = db.prepare('INSERT INTO order_items (order_id,product_id,name,colour,size,price,qty) VALUES (?,?,?,?,?,?,?)');
  for (const l of lines) addLine.run(id, l.pid, l.name, l.colour, l.size, l.price, l.qty);
  return { orderNo, status, subtotal, discount, shipping, total };
});

app.post('/api/orders', (req, res) => res.status(201).json(placeOrder(req.body || {}, req.user?.id)));

const orderWithItems = (o) => ({ ...o, items: db.prepare('SELECT product_id, name, colour, size, price, qty FROM order_items WHERE order_id=?').all(o.id) });
app.get('/api/orders', needUser, (req, res) => {
  res.json(db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC').all(req.user.id).map(orderWithItems));
});

// ---------- admin ----------
const admin = express.Router();
admin.use(needAdmin);
app.use('/api/admin', admin);

admin.get('/dashboard', (_req, res) => {
  const q = (sql, ...a) => db.prepare(sql).all(...a);
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  res.json({
    totals: one(`SELECT COALESCE(SUM(total),0) revenue, COUNT(*) orders FROM orders WHERE status!='cancelled'`),
    today: one(`SELECT COALESCE(SUM(total),0) revenue, COUNT(*) orders FROM orders WHERE status!='cancelled' AND date(created_at)=date('now')`),
    salesLast7Days: q(`SELECT date(created_at) day, SUM(total) revenue, COUNT(*) orders FROM orders
                       WHERE status!='cancelled' AND date(created_at) >= date('now','-6 days') GROUP BY day ORDER BY day`),
    bestSellers: q(`SELECT oi.product_id id, oi.name, SUM(oi.qty) sold, SUM(oi.qty*oi.price) revenue FROM order_items oi
                    JOIN orders o ON o.id=oi.order_id WHERE o.status!='cancelled' GROUP BY oi.product_id ORDER BY sold DESC LIMIT 5`),
    lowStock: q(`SELECT v.id variantId, p.name, v.colour, v.size, v.stock FROM variants v JOIN products p ON p.id=v.product_id
                 WHERE p.active=1 AND v.stock <= ? ORDER BY v.stock, p.name LIMIT 30`, LOW_STOCK),
    recentOrders: q('SELECT order_no, name, total, status, created_at FROM orders ORDER BY id DESC LIMIT 10'),
    lowStockLimit: LOW_STOCK,
  });
});

// products
function cleanProduct(b, partial = false) {
  const out = {};
  const need = (k, ok, msg) => { if (b[k] !== undefined) { if (!ok(b[k])) fail(msg); out[k] = b[k]; } else if (!partial) fail(msg); };
  need('name', (v) => String(v).trim().length > 1, 'Product name is required');
  need('category', (v) => CATEGORIES.includes(v), `Category must be one of: ${CATEGORIES.join(', ')}`);
  need('price', (v) => Number.isInteger(+v) && +v > 0, 'Price must be a whole number above 0');
  need('style', (v) => String(v).length > 0, 'Style is required');
  need('occasion', (v) => String(v).length > 0, 'Occasion is required');
  if (b.rating !== undefined) out.rating = Math.min(5, Math.max(0, +b.rating || 4.5));
  if (b.isNew !== undefined) out.is_new = b.isNew ? 1 : 0;
  if (b.active !== undefined) out.active = b.active ? 1 : 0;
  return out;
}
function saveColours(productId, colors, stock) {   // colors: [{name, photo}]
  for (const c of colors) {
    if (!c?.name) fail('Each colour needs a name');
    const has = db.prepare('SELECT id FROM product_colors WHERE product_id=? AND colour=?').get(productId, c.name);
    if (has) { if (c.photo !== undefined) db.prepare('UPDATE product_colors SET photo=? WHERE id=?').run(c.photo || null, has.id); continue; }
    db.prepare('INSERT INTO product_colors (product_id,colour,photo) VALUES (?,?,?)').run(productId, c.name, c.photo || null);
    for (const s of SIZES) db.prepare('INSERT INTO variants (product_id,colour,size,stock) VALUES (?,?,?,?)').run(productId, c.name, s, stock);
  }
}
admin.get('/products', (_req, res) => res.json(db.prepare('SELECT * FROM products ORDER BY id DESC').all().map(shape)));
admin.post('/products', db.transaction((req, res) => {
  const d = cleanProduct(req.body || {});
  if (!Array.isArray(req.body.colors) || !req.body.colors.length) fail('Add at least one colour');
  const id = db.prepare('INSERT INTO products (name,category,price,style,occasion,rating,is_new) VALUES (?,?,?,?,?,?,?)')
    .run(d.name.trim(), d.category, +d.price, d.style, d.occasion, d.rating ?? 4.5, d.is_new ?? 1).lastInsertRowid;
  saveColours(id, req.body.colors, Math.max(0, Math.floor(+req.body.stockPerSize || 10)));
  res.status(201).json(shape(db.prepare('SELECT * FROM products WHERE id=?').get(id)));
}));
admin.put('/products/:id', db.transaction((req, res) => {
  const id = +req.params.id;
  if (!db.prepare('SELECT 1 FROM products WHERE id=?').get(id)) fail('Product not found', 404);
  const d = cleanProduct(req.body || {}, true);
  const keys = Object.keys(d);
  if (keys.length) db.prepare(`UPDATE products SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`).run(...keys.map((k) => d[k]), id);
  if (Array.isArray(req.body.colors)) saveColours(id, req.body.colors, Math.max(0, Math.floor(+req.body.stockPerSize || 10)));
  res.json(shape(db.prepare('SELECT * FROM products WHERE id=?').get(id)));
}));
admin.delete('/products/:id', (req, res) => {   // hidden, not erased, so old orders still make sense
  db.prepare('UPDATE products SET active=0 WHERE id=?').run(+req.params.id);
  res.json({ ok: true });
});

// photo upload: POST form-data field "image" -> { url }
const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(__dirname, 'uploads'),
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(/^image\/(png|jpe?g|webp)$/.test(file.mimetype) ? null : new HttpError(400, 'Only PNG, JPG or WebP images'), true),
});
admin.post('/upload', upload.single('image'), (req, res) => {
  if (!req.file) fail('Choose an image');
  res.status(201).json({ url: `/uploads/${req.file.filename}` });
});

// inventory
admin.get('/inventory', (_req, res) => res.json(db.prepare(
  `SELECT v.id, p.name, v.colour, v.size, v.stock FROM variants v JOIN products p ON p.id=v.product_id ORDER BY p.name, v.colour, v.size`).all()));
admin.patch('/variants/:id', (req, res) => {
  const stock = Math.floor(+req.body?.stock);
  if (!(stock >= 0)) fail('Stock must be 0 or more');
  const r = db.prepare('UPDATE variants SET stock=? WHERE id=?').run(stock, +req.params.id);
  if (!r.changes) fail('Item not found', 404);
  res.json({ ok: true, stock });
});

// orders
admin.get('/orders', (req, res) => {
  const rows = req.query.status
    ? db.prepare('SELECT * FROM orders WHERE status=? ORDER BY id DESC').all(req.query.status)
    : db.prepare('SELECT * FROM orders ORDER BY id DESC').all();
  res.json(rows.map(orderWithItems));
});
admin.patch('/orders/:id/status', db.transaction((req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(+req.params.id) || fail('Order not found', 404);
  const next = req.body?.status;
  if (!STATUS_FLOW[o.status].includes(next)) fail(`An order that is "${o.status}" can only move to: ${STATUS_FLOW[o.status].join(', ') || 'nothing (it is final)'}`);
  if (next === 'cancelled') {                      // put the stock back
    for (const i of db.prepare('SELECT * FROM order_items WHERE order_id=?').all(o.id))
      db.prepare('UPDATE variants SET stock = stock + ? WHERE product_id=? AND colour=? AND size=?').run(i.qty, i.product_id, i.colour, i.size);
  }
  db.prepare('UPDATE orders SET status=? WHERE id=?').run(next, o.id);
  res.json({ ok: true, status: next });
}));

// coupons
admin.get('/coupons', (_req, res) => res.json(db.prepare('SELECT * FROM coupons ORDER BY id DESC').all()));
admin.post('/coupons', (req, res) => {
  const b = req.body || {};
  if (!/^[A-Za-z0-9]{3,20}$/.test(b.code || '')) fail('Code must be 3 to 20 letters or numbers');
  if (!['percent', 'flat'].includes(b.type)) fail('Type must be percent or flat');
  if (!(+b.value > 0) || (b.type === 'percent' && +b.value > 90)) fail('Enter a valid value (percent can be at most 90)');
  try {
    const id = db.prepare('INSERT INTO coupons (code,type,value,min_order,expires_at,usage_limit) VALUES (?,?,?,?,?,?)')
      .run(b.code.toUpperCase(), b.type, +b.value, +b.minOrder || 0, b.expiresAt || null, b.usageLimit ? +b.usageLimit : null).lastInsertRowid;
    res.status(201).json(db.prepare('SELECT * FROM coupons WHERE id=?').get(id));
  } catch (e) { if (String(e.message).includes('UNIQUE')) fail('This coupon code already exists', 409); throw e; }
});
admin.patch('/coupons/:id', (req, res) => {
  db.prepare('UPDATE coupons SET active=? WHERE id=?').run(req.body?.active ? 1 : 0, +req.params.id);
  res.json({ ok: true });
});

// ---------- static files, 404, errors ----------
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) return res.status(400).json({ error: err.message });
  if (!(err instanceof HttpError)) { console.error(err); return res.status(err.status || 500).json({ error: 'Something went wrong' }); }
  res.status(err.status).json({ error: err.message });
});

app.listen(PORT, () => console.log(`Lunora is running at http://localhost:${PORT}`));
