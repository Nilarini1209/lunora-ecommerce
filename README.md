# Lunora backend

Node.js + Express + SQLite. One server gives you the store API, the admin API and your website files.

## Run it (5 steps)

1. Install Node.js 20 or newer from nodejs.org.
2. Open a terminal in this folder and run `npm install`.
3. Copy `.env.example` to `.env`, then change `JWT_SECRET` (any long random text) and `ADMIN_PASSWORD`.
4. Run `npm run seed` (once). This creates the admin account, your 12 products with stock, and two coupons.
5. Run `npm start`, then open http://localhost:3000

## Put your website in

- Copy your `lunora.html` to `public/index.html`
- Copy your `images` folder to `public/images`

## Connect the website to the backend

Open `public/index.html`. In the script, **delete** the line `const P=PRODUCTS.map(...)` and the whole `const PRODUCTS=[ ... ];` list, then add this in their place:

```js
let P=[];
fetch('/api/products').then(r=>r.json()).then(list=>{
  P=list.map(p=>({id:p.id,n:p.name,cat:p.category,p:p.price,st:p.style,oc:p.occasion,
    c:p.colors.map(n=>COLOURS[n]),nw:p.isNew,r:p.rating,cn:p.colors,imgs:p.photos||{}}));
  render();
});
```

Then replace the `place()` function with this (it sends the order to the server):

```js
async function place(){
  const f=[...document.querySelectorAll('.box.form input:not([type=radio])')].map(i=>i.value);
  const body={
    items:cart.map(i=>({productId:i.id,colour:CN[i.c],size:i.s,qty:i.q})),
    coupon,
    paymentMethod:document.querySelectorAll('input[name=pm]')[1].checked?'cod':'online',
    customer:{name:f[0],phone:f[1],address:f[2],city:f[3],pincode:f[4]}
  };
  const r=await fetch('/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const d=await r.json();
  if(!r.ok){toast(d.error);return}
  cart=[];coupon=null;go('#/done/'+d.orderNo);
}
```

The coupon check in the cart can stay as it is for now. The server re-checks every coupon and price when the order is placed, so the browser cannot cheat.

## What is in each file

| File | What it does |
|---|---|
| `server.js` | All API routes (store + admin) |
| `db.js` | Creates the database tables |
| `seed.js` | Adds the admin, your 12 products and the coupons |
| `.env` | Your secret settings (never share or upload this file) |
| `uploads/` | Photos uploaded from the admin panel |
| `lunora.db` | The database file, created by the seed step |

## API

**Store (no login needed unless stated)**

| Method and path | Purpose |
|---|---|
| `GET /api/products?category=&q=&color=&size=&minPrice=&maxPrice=&sort=` | Search and filter. `category=new` gives new arrivals. `sort=lo` or `hi` |
| `GET /api/products/:id` | One product, with stock per colour and size |
| `GET /api/recommend?style=&occasion=&budget=a\|b\|c` | Find Your Style |
| `POST /api/auth/register` and `/api/auth/login` | Accounts. Returns a `token` |
| `GET /api/me` (login) | Who am I |
| `GET /api/wishlist`, `POST/DELETE /api/wishlist/:productId` (login) | Wishlist |
| `POST /api/coupons/validate` | `{code, subtotal}` returns the discount |
| `POST /api/orders` | Place an order. Works for guests and logged-in users |
| `GET /api/orders` (login) | My orders |

Send the token as the header `Authorization: Bearer <token>`.

**Admin (admin login needed)**

| Method and path | Purpose |
|---|---|
| `GET /api/admin/dashboard` | Revenue, last 7 days, best sellers, low stock, recent orders |
| `GET/POST /api/admin/products`, `PUT/DELETE /api/admin/products/:id` | Manage products and colours |
| `POST /api/admin/upload` | Upload a photo (form field `image`), returns its URL |
| `GET /api/admin/inventory`, `PATCH /api/admin/variants/:id` | View and edit stock |
| `GET /api/admin/orders`, `PATCH /api/admin/orders/:id/status` | Order flow: placed, packed, shipped, delivered, or cancelled (cancelling returns stock) |
| `GET/POST /api/admin/coupons`, `PATCH /api/admin/coupons/:id` | Create, switch on or off |

## Safety already built in

- Passwords are stored hashed, never as plain text.
- Prices and coupons are always checked on the server.
- Stock is taken inside one database transaction, so two buyers cannot take the last piece.
- Admin routes need an admin account. Customers get "Admins only".
- Login and register are rate-limited. Uploads accept only PNG, JPG or WebP up to 5 MB.
- Products are hidden when deleted, not erased, so old orders stay correct.

## Before going live

1. **Payments.** "Online" orders are saved as `awaiting_payment` and are not charged. Add Razorpay in `placeOrder` (the TODO comment marks the spot) and mark the order `placed` from Razorpay's webhook, not from the browser.
2. **Unpaid stock.** Online orders hold stock until paid. Add a job that cancels orders left unpaid after about 30 minutes.
3. **HTTPS.** Host behind HTTPS (for example on Render, Railway or a VPS with Nginx). Set a strong `JWT_SECRET`.
4. **Backups.** Copy `lunora.db` and `uploads/` regularly. If you outgrow SQLite, move to PostgreSQL; the tables carry over.
5. **Emails.** Order confirmation emails are not included yet.
6. **Admin screens.** The admin API is ready, but the admin web pages (dashboard, product form) still need to be built on top of it.
