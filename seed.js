// Run once:  npm run seed
// Creates the admin account, your 12 products (with stock) and two coupons.
require('dotenv').config();
const bcrypt = require('bcryptjs');
const db = require('./db');

const SIZES = ['XS', 'S', 'M', 'L', 'XL'];
const STOCK_PER_SIZE = 10;

// name, category, price, style, occasion, rating, isNew, [[colour, photo], ...]
const PRODUCTS = [
  ['Linen Wrap Dress', 'casual', 1899, 'minimal', 'brunch', 4.7, 1, [['Sand', 'images/sand-dress.png'], ['Blush', 'images/blush-dress.png'], ['Mocha', 'images/Mocha-dress.png']]],
  ['Floral Midi Dress', 'casual', 1499, 'boho', 'brunch', 4.5, 0, [['Peach', 'images/peach-midi.png'], ['Champagne', 'images/Champagne-midi.png'], ['Rosewood', 'images/Rosewood-midi.png']]],
  ['Tailored Sheath Dress', 'office', 3299, 'classic', 'work', 4.6, 0, [['Charcoal', 'images/charcol.png'], ['Taupe', 'images/taupe.png'], ['Stone', 'images/stone.png']]],
  ['Pleated Shirt Dress', 'office', 2799, 'minimal', 'work', 4.4, 1, [['Ivory', 'images/Ivory.png'], ['Blush', 'images/blush.png'], ['Mocha', 'images/mocha.png']]],
  ['Satin cowl-neck maxi dress', 'party', 2599, 'glam', 'party', 4.8, 1, [['Teal', 'images/teal.png'], ['Burgundy', 'images/Burgundy.png'], ['Champagne', 'images/Champagne.png']]],
  ['Long Sleeve Mesh Maxi Dress', 'party', 2899, 'glam', 'party', 4.6, 0, [['Sage', 'images/sagemesh.png'], ['Black', 'images/black.png'], ['Mocha', 'images/mochamesh.png']]],
  ['Embroidered Anarkali Kurta Set', 'ethnic', 5299, 'classic', 'festive', 4.9, 0, [['Mustard', 'images/Mustard.png'], ['Red', 'images/red.png'], ['Mauve', 'images/Mauve.png']]],
  ['Cotton Anarkali Kurta Set', 'ethnic', 1699, 'boho', 'festive', 4.3, 1, [['Plum', 'images/plum.png'], ['Mint', 'images/mint.png'], ['Coral', 'images/Coral.png'], ['Lavender', 'images/Lavender.png']]],
  ['Cotton Shirt Dress', 'casual', 1999, 'boho', 'brunch', 4.5, 0, [['Sage', 'images/sage.png'], ['Powder Blue', 'images/powderblue.png'], ['Dusty Rose', 'images/dustyrose.png']]],
  ['Linen Co-ord Set', 'office', 1799, 'classic', 'work', 4.4, 0, [['Navy', 'images/navy.png'], ['Olive', 'images/olive.png'], ['Raspberry', 'images/rass.png']]],
  ['Velvet Evening Gown', 'party', 6499, 'glam', 'party', 4.8, 1, [['Emerald', 'images/Emerald.png'], ['Midnight Navy', 'images/MidnightNavy.png'], ['Burgundy', 'images/Burgundyvel.png']]],
  ['Silk Brocade Lehenga', 'ethnic', 4299, 'classic', 'festive', 4.7, 0, [['Burgundy', 'images/Burgundysilk.png'], ['Emerald', 'images/Emeraldsilk.png'], ['Deep Teal', 'images/deepteal.png']]],
];

const run = db.transaction(() => {
  // admin user
  const email = (process.env.ADMIN_EMAIL || 'admin@lunora.com').toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'ChangeMe123';
  if (!db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) {
    db.prepare("INSERT INTO users (name,email,password_hash,role) VALUES ('Admin',?,?, 'admin')")
      .run(email, bcrypt.hashSync(password, 10));
    console.log(`Admin created: ${email}`);
  }

  // products
  if (db.prepare('SELECT COUNT(*) n FROM products').get().n === 0) {
    const addProduct = db.prepare('INSERT INTO products (name,category,price,style,occasion,rating,is_new) VALUES (?,?,?,?,?,?,?)');
    const addColour = db.prepare('INSERT INTO product_colors (product_id,colour,photo) VALUES (?,?,?)');
    const addVariant = db.prepare('INSERT INTO variants (product_id,colour,size,stock) VALUES (?,?,?,?)');
    for (const [name, cat, price, style, occ, rating, isNew, colours] of PRODUCTS) {
      const id = addProduct.run(name, cat, price, style, occ, rating, isNew).lastInsertRowid;
      for (const [colour, photo] of colours) {
        addColour.run(id, colour, photo);
        for (const size of SIZES) addVariant.run(id, colour, size, STOCK_PER_SIZE);
      }
    }
    console.log(`${PRODUCTS.length} products added`);
  }

  // coupons
  const addCoupon = db.prepare('INSERT OR IGNORE INTO coupons (code,type,value,min_order) VALUES (?,?,?,?)');
  addCoupon.run('LUNORA10', 'percent', 10, 0);
  addCoupon.run('WELCOME200', 'flat', 200, 1500);
});

run();
console.log('Seed finished.');
