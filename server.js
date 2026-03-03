const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const sqlite3 = require('sqlite3').verbose();
const Razorpay = require('razorpay');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'change_this_secret_in_production';

const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || '';
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || '';
const razorpayEnabled = !!RAZORPAY_KEY_ID && !!RAZORPAY_KEY_SECRET;
const razorpay = razorpayEnabled
  ? new Razorpay({ key_id: RAZORPAY_KEY_ID, key_secret: RAZORPAY_KEY_SECRET })
  : null;

// ---- Middleware ----
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static frontend and uploads
app.use(express.static(__dirname));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ---- Database Setup ----
const dbFile = path.join(__dirname, 'data.db');
const db = new sqlite3.Database(dbFile);

db.serialize(() => {
  // Users: customers and sellers
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('customer', 'seller')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Products
  db.run(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      seller_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      category TEXT,
      price INTEGER NOT NULL,
      image_url TEXT,
      discount_percent INTEGER NOT NULL DEFAULT 0,
      quality TEXT,
      details TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (seller_id) REFERENCES users(id)
    )
  `);
  // Try to add new columns for older databases; ignore errors if they already exist
  db.run(
    'ALTER TABLE products ADD COLUMN discount_percent INTEGER NOT NULL DEFAULT 0',
    () => {}
  );
  db.run('ALTER TABLE products ADD COLUMN quality TEXT', () => {});
  db.run('ALTER TABLE products ADD COLUMN details TEXT', () => {});

  // Wishlist
  db.run(`
    CREATE TABLE IF NOT EXISTS wishlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(customer_id, product_id),
      FOREIGN KEY (customer_id) REFERENCES users(id),
      FOREIGN KEY (product_id) REFERENCES products(id)
    )
  `);

  // Cart items
  db.run(`
    CREATE TABLE IF NOT EXISTS cart_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(customer_id, product_id),
      FOREIGN KEY (customer_id) REFERENCES users(id),
      FOREIGN KEY (product_id) REFERENCES products(id)
    )
  `);

  // Orders
  db.run(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL,
      total_amount INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'created',
      payment_method TEXT,
      payment_status TEXT NOT NULL DEFAULT 'pending',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (customer_id) REFERENCES users(id)
    )
  `);
  // Add new payment columns for older databases (ignore errors)
  db.run('ALTER TABLE orders ADD COLUMN payment_method TEXT', () => {});
  db.run(
    "ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'pending'",
    () => {}
  );

  // Order items
  db.run(`
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL,
      price_each INTEGER NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id),
      FOREIGN KEY (product_id) REFERENCES products(id)
    )
  `);

  // Notifications for sellers
  db.run(`
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      seller_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      product_id INTEGER,
      customer_id INTEGER,
      order_id INTEGER,
      message TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (seller_id) REFERENCES users(id),
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (customer_id) REFERENCES users(id),
      FOREIGN KEY (order_id) REFERENCES orders(id)
    )
  `);
});

// ---- Helper Functions ----
function generateToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, name: user.name, email: user.email },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function authRequired(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authorization header missing' });
  }
  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user || req.user.role !== role) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    next();
  };
}

function createNotification({
  sellerId,
  type,
  productId = null,
  customerId = null,
  orderId = null,
  message
}) {
  if (!sellerId || !type || !message) return;
  const stmt = db.prepare(
    'INSERT INTO notifications (seller_id, type, product_id, customer_id, order_id, message) VALUES (?, ?, ?, ?, ?, ?)'
  );
  stmt.run(sellerId, type, productId, customerId, orderId, message, () => {});
}

// ---- Online Payment (Razorpay) ----
app.post(
  '/api/payments/razorpay/create',
  authRequired,
  requireRole('customer'),
  (req, res) => {
    if (!razorpayEnabled) {
      return res.status(500).json({
        error: 'Online payments are not configured. Please contact the admin.'
      });
    }

    db.all(
      `SELECT c.product_id, c.quantity, p.price, p.seller_id, p.name as product_name
       FROM cart_items c
       JOIN products p ON c.product_id = p.id
       WHERE c.customer_id = ?`,
      [req.user.id],
      (err, items) => {
        if (err) return res.status(500).json({ error: 'Failed to read cart' });
        if (!items || items.length === 0) {
          return res.status(400).json({ error: 'Cart is empty' });
        }

        const total = items.reduce(
          (sum, item) => sum + item.price * item.quantity,
          0
        );

        db.run(
          'INSERT INTO orders (customer_id, total_amount, status, payment_method, payment_status) VALUES (?, ?, ?, ?, ?)',
          [req.user.id, total, 'created', 'razorpay', 'pending'],
          function (orderErr) {
            if (orderErr) {
              return res.status(500).json({ error: 'Failed to create order' });
            }
            const orderId = this.lastID;

            const insertItem = db.prepare(
              'INSERT INTO order_items (order_id, product_id, quantity, price_each) VALUES (?, ?, ?, ?)'
            );
            for (const item of items) {
              insertItem.run(orderId, item.product_id, item.quantity, item.price);
            }
            insertItem.finalize();

            const options = {
              amount: total * 100,
              currency: 'INR',
              receipt: `order_${orderId}`,
              notes: { ecoOrderId: String(orderId) }
            };

            razorpay.orders.create(options, (rpErr, rpOrder) => {
              if (rpErr) {
                return res
                  .status(500)
                  .json({ error: 'Failed to create payment order' });
              }
              res.json({
                success: true,
                orderId,
                total,
                razorpayOrderId: rpOrder.id,
                amount: rpOrder.amount,
                currency: rpOrder.currency,
                razorpayKeyId: RAZORPAY_KEY_ID,
                customer: { name: req.user.name, email: req.user.email }
              });
            });
          }
        );
      }
    );
  }
);

app.post(
  '/api/payments/razorpay/verify',
  authRequired,
  requireRole('customer'),
  (req, res) => {
    if (!razorpayEnabled) {
      return res.status(500).json({
        error: 'Online payments are not configured. Please contact the admin.'
      });
    }

    const { orderId, razorpay_order_id, razorpay_payment_id, razorpay_signature } =
      req.body;

    if (!orderId || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing payment details' });
    }

    const expectedSignature = crypto
      .createHmac('sha256', RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    if (expectedSignature !== razorpay_signature) {
      db.run(
        'UPDATE orders SET payment_status = ?, status = ? WHERE id = ? AND customer_id = ?',
        ['failed', 'payment_failed', orderId, req.user.id],
        () => {}
      );
      return res.status(400).json({ error: 'Payment verification failed' });
    }

    db.run(
      'UPDATE orders SET payment_status = ?, status = ? WHERE id = ? AND customer_id = ?',
      ['paid', 'paid', orderId, req.user.id],
      err => {
        if (err) {
          return res
            .status(500)
            .json({ error: 'Failed to update order payment status' });
        }

        db.all(
          `SELECT oi.product_id,
                  oi.quantity,
                  oi.price_each,
                  p.seller_id,
                  p.name as product_name
           FROM order_items oi
           JOIN products p ON oi.product_id = p.id
           WHERE oi.order_id = ?`,
          [orderId],
          (itemsErr, items) => {
            if (itemsErr) {
              return res
                .status(500)
                .json({ error: 'Failed to read order items' });
            }

            const total = items.reduce(
              (sum, item) => sum + item.price_each * item.quantity,
              0
            );

            // Seller notifications for paid order
            const sellerMap = new Map();
            for (const item of items) {
              if (!sellerMap.has(item.seller_id)) {
                sellerMap.set(item.seller_id, []);
              }
              sellerMap.get(item.seller_id).push(item);
            }
            sellerMap.forEach((sellerItems, sellerId) => {
              const names = sellerItems
                .map(si => `"${si.product_name}" x${si.quantity}`)
                .join(', ');
              const message = `Paid order #${orderId} for your product(s): ${names}.`;
              createNotification({
                sellerId,
                type: 'order',
                productId: null,
                customerId: req.user.id,
                orderId,
                message
              });
            });

            // Clear cart after successful payment
            db.run(
              'DELETE FROM cart_items WHERE customer_id = ?',
              [req.user.id],
              clearErr => {
                if (clearErr) {
                  return res.status(500).json({
                    error:
                      'Payment captured, but failed to clear cart. Please contact support.'
                  });
                }

                res.json({
                  success: true,
                  orderId,
                  total,
                  paymentMethod: 'razorpay',
                  paymentStatus: 'paid',
                  items: items.map(item => ({
                    productId: item.product_id,
                    name: item.product_name,
                    quantity: item.quantity,
                    priceEach: item.price_each,
                    lineTotal: item.price_each * item.quantity
                  }))
                });
              }
            );
          }
        );
      }
    );
  }
);

// ---- Multer Setup for Product Image Uploads ----
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname) || '';
    cb(null, `product-${uniqueSuffix}${ext}`);
  }
});

const upload = multer({ storage });

// ---- Auth Routes ----
app.post('/api/auth/register', (req, res) => {
  const { name, email, password, role } = req.body;
  if (!name || !email || !password || !role) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  if (!['customer', 'seller'].includes(role)) {
    return res.status(400).json({ error: 'Invalid role' });
  }

  const passwordHash = bcrypt.hashSync(password, 10);

  const stmt = db.prepare(
    'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)'
  );
  stmt.run(name, email, passwordHash, role, function (err) {
    if (err) {
      if (err.code === 'SQLITE_CONSTRAINT') {
        return res.status(400).json({ error: 'Email already registered' });
      }
      return res.status(500).json({ error: 'Failed to register user' });
    }
    const user = { id: this.lastID, name, email, role };
    const token = generateToken(user);
    res.json({ user, token });
  });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Missing email or password' });
  }

  db.get('SELECT * FROM users WHERE email = ?', [email], (err, user) => {
    if (err) return res.status(500).json({ error: 'Database error' });
    if (!user) return res.status(400).json({ error: 'Invalid credentials' });

    const valid = bcrypt.compareSync(password, user.password_hash);
    if (!valid) return res.status(400).json({ error: 'Invalid credentials' });

    const token = generateToken(user);
    res.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      token
    });
  });
});

// ---- Product Routes ----
// Public: list products
app.get('/api/products', (req, res) => {
  db.all(
    'SELECT p.*, u.name as seller_name FROM products p JOIN users u ON p.seller_id = u.id ORDER BY p.created_at DESC',
    [],
    (err, rows) => {
      if (err) return res.status(500).json({ error: 'Failed to fetch products' });
      res.json(rows);
    }
  );
});

// Public: get single product
app.get('/api/products/:id', (req, res) => {
  const id = req.params.id;
  db.get(
    'SELECT p.*, u.name as seller_name FROM products p JOIN users u ON p.seller_id = u.id WHERE p.id = ?',
    [id],
    (err, row) => {
      if (err) return res.status(500).json({ error: 'Failed to fetch product' });
      if (!row) return res.status(404).json({ error: 'Product not found' });
      res.json(row);
    }
  );
});

// Seller: create product with image upload
app.post(
  '/api/products',
  authRequired,
  requireRole('seller'),
  upload.single('image'),
  (req, res) => {
    const { name, description, category, price, discountPercent, quality, details } = req.body;
    if (!name || !price) {
      return res.status(400).json({ error: 'Name and price are required' });
    }

    const numericPrice = parseInt(price, 10);
    if (Number.isNaN(numericPrice) || numericPrice <= 0) {
      return res.status(400).json({ error: 'Invalid price' });
    }

    const discount = parseInt(discountPercent ?? 0, 10);
    const safeDiscount =
      Number.isNaN(discount) || discount < 0 ? 0 : discount > 90 ? 90 : discount;

    const imageUrl = req.file ? `/uploads/${req.file.filename}` : null;

    const stmt = db.prepare(
      'INSERT INTO products (seller_id, name, description, category, price, image_url, discount_percent, quality, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    stmt.run(
      req.user.id,
      name,
      description || '',
      category || '',
      numericPrice,
      imageUrl,
      safeDiscount,
      quality || '',
      details || '',
      function (err) {
        if (err) {
          return res.status(500).json({ error: 'Failed to create product' });
        }
        db.get('SELECT * FROM products WHERE id = ?', [this.lastID], (err2, row) => {
          if (err2) {
            return res.status(500).json({ error: 'Product created but fetch failed' });
          }
          res.status(201).json(row);
        });
      }
    );
  }
);

// ---- Wishlist Routes (Customer) ----
app.get('/api/wishlist', authRequired, requireRole('customer'), (req, res) => {
  db.all(
    `SELECT w.id as wishlist_id, p.*
     FROM wishlist w
     JOIN products p ON w.product_id = p.id
     WHERE w.customer_id = ?
     ORDER BY w.created_at DESC`,
    [req.user.id],
    (err, rows) => {
      if (err) return res.status(500).json({ error: 'Failed to fetch wishlist' });
      res.json(rows);
    }
  );
});

app.post(
  '/api/wishlist/:productId',
  authRequired,
  requireRole('customer'),
  (req, res) => {
    const productId = parseInt(req.params.productId, 10);
    if (Number.isNaN(productId)) {
      return res.status(400).json({ error: 'Invalid product id' });
    }

    const stmt = db.prepare(
      'INSERT OR IGNORE INTO wishlist (customer_id, product_id) VALUES (?, ?)'
    );
    stmt.run(req.user.id, productId, function (err) {
      if (err) return res.status(500).json({ error: 'Failed to add to wishlist' });
      const added = this.changes > 0;
      if (added) {
        db.get(
          'SELECT seller_id, name FROM products WHERE id = ?',
          [productId],
          (err2, product) => {
            if (!err2 && product) {
              const message = `${req.user.name} added your product "${product.name}" to their wishlist.`;
              createNotification({
                sellerId: product.seller_id,
                type: 'wishlist',
                productId,
                customerId: req.user.id,
                orderId: null,
                message
              });
            }
          }
        );
      }
      res.json({ success: true, added });
    });
  }
);

app.delete(
  '/api/wishlist/:productId',
  authRequired,
  requireRole('customer'),
  (req, res) => {
    const productId = parseInt(req.params.productId, 10);
    if (Number.isNaN(productId)) {
      return res.status(400).json({ error: 'Invalid product id' });
    }

    const stmt = db.prepare(
      'DELETE FROM wishlist WHERE customer_id = ? AND product_id = ?'
    );
    stmt.run(req.user.id, productId, function (err) {
      if (err) return res.status(500).json({ error: 'Failed to remove from wishlist' });
      const removed = this.changes > 0;
      res.json({ success: true, removed });
    });
  }
);

// ---- Cart Routes (Customer) ----
app.get('/api/cart', authRequired, requireRole('customer'), (req, res) => {
  db.all(
    `SELECT c.product_id, c.quantity, p.name, p.price, p.image_url
     FROM cart_items c
     JOIN products p ON c.product_id = p.id
     WHERE c.customer_id = ?
     ORDER BY c.created_at DESC`,
    [req.user.id],
    (err, rows) => {
      if (err) return res.status(500).json({ error: 'Failed to fetch cart' });
      const total = rows.reduce(
        (sum, item) => sum + item.price * item.quantity,
        0
      );
      res.json({ items: rows, total });
    }
  );
});

// Add or update cart item
app.post('/api/cart', authRequired, requireRole('customer'), (req, res) => {
  const { productId, quantity } = req.body;
  const pid = parseInt(productId, 10);
  const qty = parseInt(quantity ?? 1, 10);

  if (Number.isNaN(pid) || Number.isNaN(qty) || qty <= 0) {
    return res.status(400).json({ error: 'Invalid product or quantity' });
  }

  const stmt = db.prepare(
    `INSERT INTO cart_items (customer_id, product_id, quantity)
     VALUES (?, ?, ?)
     ON CONFLICT(customer_id, product_id)
     DO UPDATE SET quantity = excluded.quantity`
  );
  stmt.run(req.user.id, pid, qty, function (err) {
    if (err) return res.status(500).json({ error: 'Failed to update cart' });
    db.get(
      'SELECT seller_id, name FROM products WHERE id = ?',
      [pid],
      (err2, product) => {
        if (!err2 && product) {
          const message = `${req.user.name} added your product "${product.name}" to their cart.`;
          createNotification({
            sellerId: product.seller_id,
            type: 'cart',
            productId: pid,
            customerId: req.user.id,
            orderId: null,
            message
          });
        }
        res.json({ success: true });
      }
    );
  });
});

// Remove from cart
app.delete(
  '/api/cart/:productId',
  authRequired,
  requireRole('customer'),
  (req, res) => {
    const pid = parseInt(req.params.productId, 10);
    if (Number.isNaN(pid)) {
      return res.status(400).json({ error: 'Invalid product id' });
    }

    const stmt = db.prepare(
      'DELETE FROM cart_items WHERE customer_id = ? AND product_id = ?'
    );
    stmt.run(req.user.id, pid, function (err) {
      if (err) return res.status(500).json({ error: 'Failed to remove from cart' });
      const removed = this.changes > 0;
      res.json({ success: true, removed });
    });
  }
);

// ---- Checkout (Customer) ----
app.post('/api/checkout', authRequired, requireRole('customer'), (req, res) => {
  const { paymentMethod } = req.body;
  const selectedMethod = paymentMethod === 'cod' || !paymentMethod ? 'cod' : 'cod';
  const paymentStatus = 'pending';

  db.all(
    `SELECT c.product_id, c.quantity, p.price, p.seller_id, p.name as product_name
     FROM cart_items c
     JOIN products p ON c.product_id = p.id
     WHERE c.customer_id = ?`,
    [req.user.id],
    (err, items) => {
      if (err) return res.status(500).json({ error: 'Failed to read cart' });
      if (!items || items.length === 0) {
        return res.status(400).json({ error: 'Cart is empty' });
      }

      const total = items.reduce(
        (sum, item) => sum + item.price * item.quantity,
        0
      );

      db.run(
        'INSERT INTO orders (customer_id, total_amount, status, payment_method, payment_status) VALUES (?, ?, ?, ?, ?)',
        [req.user.id, total, 'created', selectedMethod, paymentStatus],
        function (orderErr) {
          if (orderErr) {
            return res.status(500).json({ error: 'Failed to create order' });
          }
          const orderId = this.lastID;

          const insertItem = db.prepare(
            'INSERT INTO order_items (order_id, product_id, quantity, price_each) VALUES (?, ?, ?, ?)'
          );
          for (const item of items) {
            insertItem.run(orderId, item.product_id, item.quantity, item.price);
          }
          insertItem.finalize();

          // Seller notifications for new order (COD)
          const sellerMap = new Map();
          for (const item of items) {
            if (!sellerMap.has(item.seller_id)) {
              sellerMap.set(item.seller_id, []);
            }
            sellerMap.get(item.seller_id).push(item);
          }
          sellerMap.forEach((sellerItems, sellerId) => {
            const names = sellerItems
              .map(si => `"${si.product_name}" x${si.quantity}`)
              .join(', ');
            const message = `New order #${orderId} for your product(s): ${names}.`;
            createNotification({
              sellerId,
              type: 'order',
              productId: null,
              customerId: req.user.id,
              orderId,
              message
            });
          });

          // Clear cart
          db.run(
            'DELETE FROM cart_items WHERE customer_id = ?',
            [req.user.id],
            clearErr => {
              if (clearErr) {
                return res
                  .status(500)
                  .json({ error: 'Order created but failed to clear cart' });
              }
              res.json({
                success: true,
                orderId,
                total,
                paymentMethod: selectedMethod,
                paymentStatus,
                items: items.map(item => ({
                  productId: item.product_id,
                  name: item.product_name,
                  quantity: item.quantity,
                  priceEach: item.price,
                  lineTotal: item.price * item.quantity
                }))
              });
            }
          );
        }
      );
    }
  );
});

// ---- Basic health check ----
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// ---- Seller Notifications ----
app.get(
  '/api/notifications',
  authRequired,
  requireRole('seller'),
  (req, res) => {
    db.all(
      `SELECT * FROM notifications
       WHERE seller_id = ?
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.user.id],
      (err, rows) => {
        if (err) {
          return res
            .status(500)
            .json({ error: 'Failed to fetch notifications' });
        }
        const unreadCount = rows.filter(n => !n.read).length;
        res.json({ notifications: rows, unreadCount });
      }
    );
  }
);

app.post(
  '/api/notifications/mark-all-read',
  authRequired,
  requireRole('seller'),
  (req, res) => {
    db.run(
      'UPDATE notifications SET read = 1 WHERE seller_id = ? AND read = 0',
      [req.user.id],
      function (err) {
        if (err) {
          return res
            .status(500)
            .json({ error: 'Failed to update notifications' });
        }
        res.json({ success: true, updated: this.changes });
      }
    );
  }
);

// ---- Start Server ----
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

