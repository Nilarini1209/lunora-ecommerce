// Database: SQLite (one file, zero setup). The SQL below also works on PostgreSQL
// with tiny changes, so you can move later without redesigning anything.
const Database = require('better-sqlite3');
const db = new Database(process.env.DB_FILE || 'lunora.db');
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer',          -- customer | admin
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL,                          -- casual | office | party | ethnic
  price INTEGER NOT NULL,                          -- in rupees
  style TEXT NOT NULL,                             -- boho | minimal | glam | classic
  occasion TEXT NOT NULL,                          -- work | brunch | party | festive
  rating REAL NOT NULL DEFAULT 4.5,
  is_new INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- one row per colour of a product, with that colour's photo
CREATE TABLE IF NOT EXISTS product_colors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  colour TEXT NOT NULL,
  photo TEXT,
  UNIQUE(product_id, colour)
);

-- stock lives here: one row per product + colour + size
CREATE TABLE IF NOT EXISTS variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  colour TEXT NOT NULL,
  size TEXT NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  UNIQUE(product_id, colour, size)
);

CREATE TABLE IF NOT EXISTS coupons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,                              -- percent | flat
  value INTEGER NOT NULL,
  min_order INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  usage_limit INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT UNIQUE,
  user_id INTEGER REFERENCES users(id),            -- null for guest checkout
  name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL,
  city TEXT NOT NULL, pincode TEXT NOT NULL,
  payment_method TEXT NOT NULL,                    -- cod | online
  subtotal INTEGER NOT NULL, discount INTEGER NOT NULL,
  shipping INTEGER NOT NULL, total INTEGER NOT NULL,
  coupon_code TEXT,
  status TEXT NOT NULL,                            -- awaiting_payment | placed | packed | shipped | delivered | cancelled
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- price is copied here, so later price changes never alter old orders
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL, colour TEXT NOT NULL, size TEXT NOT NULL,
  price INTEGER NOT NULL, qty INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS wishlist (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, product_id)
);
`);

module.exports = db;
