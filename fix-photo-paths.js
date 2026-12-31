// Run once: node fix-photo-paths.js  (matches photo names in the database to the real files)
const fs = require('fs');
const path = require('path');
process.chdir(__dirname);
require('dotenv').config();
const db = require('./db');
const real = Object.fromEntries(fs.readdirSync(path.join('public', 'images')).map((f) => [f.toLowerCase(), f]));
let n = 0;
for (const { id, photo } of db.prepare("SELECT id, photo FROM product_colors WHERE photo LIKE 'images/%'").all()) {
  const good = 'images/' + (real[photo.slice(7).toLowerCase()] || photo.slice(7));
  if (good !== photo) { db.prepare('UPDATE product_colors SET photo=? WHERE id=?').run(good, id); n++; }
}
console.log(`${n} photo paths fixed`);
