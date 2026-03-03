// ===== EcoThread - Main JavaScript =====

const API_BASE = '';
let currentUser = null;
let authToken = null;
let productsData = [];
let notificationsData = [];

document.addEventListener('DOMContentLoaded', function() {
    restoreAuth();
    initNavigation();
    initScrollEffects();
    initCounterAnimation();
    initAuth();
    initNotifications();
    loadProducts();
    initCart();
    initForms();
    initDatePicker();
});

// ===== Navigation =====
function initNavigation() {
    const navToggle = document.querySelector('.nav-toggle');
    const navLinks = document.querySelector('.nav-links');

    if (!navToggle || !navLinks) return;

    navToggle.addEventListener('click', () => {
        navLinks.classList.toggle('open');
        navToggle.classList.toggle('active');
    });

    document.querySelectorAll('.nav-links a').forEach(link => {
        link.addEventListener('click', () => {
            navLinks.classList.remove('open');
            navToggle.classList.remove('active');
        });
    });

    window.addEventListener('scroll', () => {
        const navbar = document.querySelector('.navbar');
        if (window.scrollY > 50) {
            navbar.classList.add('scrolled');
        } else {
            navbar.classList.remove('scrolled');
        }
    });
}

// ===== Scroll Effects =====
function initScrollEffects() {
    const elements = document.querySelectorAll('.about-card, .product-card, .testimonial-card, .impact-card');
    if (!elements.length) return;

    const observer = new IntersectionObserver((entries, obs) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('animate-in');
                obs.unobserve(entry.target);
            }
        });
    }, { threshold: 0.1, rootMargin: '0px 0px -50px 0px' });

    elements.forEach(el => observer.observe(el));
}

// ===== Counter Animation =====
function initCounterAnimation() {
    const counters = document.querySelectorAll('.stat-number[data-count]');
    if (!counters.length) return;

    const counterObserver = new IntersectionObserver((entries, obs) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                animateCounter(entry.target);
                obs.unobserve(entry.target);
            }
        });
    }, { threshold: 0.5 });

    counters.forEach(counter => counterObserver.observe(counter));
}

function animateCounter(element) {
    const target = parseInt(element.getAttribute('data-count'), 10);
    const duration = 2000;
    const increment = target / (duration / 16);
    let current = 0;

    const updateCounter = () => {
        current += increment;
        if (current < target) {
            element.textContent = Math.floor(current).toLocaleString();
            requestAnimationFrame(updateCounter);
        } else {
            element.textContent = `${target.toLocaleString()}+`;
        }
    };

    updateCounter();
}

// ===== Product Filters =====
function initProductFilters() {
    const filterBtns = document.querySelectorAll('.filter-btn');
    const productCards = document.querySelectorAll('.product-card');
    if (!filterBtns.length || !productCards.length) return;

    filterBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            filterBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            const filter = btn.getAttribute('data-filter');

            productCards.forEach(card => {
                const category = card.getAttribute('data-category');

                if (filter === 'all' || category === filter) {
                    card.style.display = 'block';
                    setTimeout(() => {
                        card.style.opacity = '1';
                        card.style.transform = 'translateY(0)';
                    }, 50);
                } else {
                    card.style.opacity = '0';
                    card.style.transform = 'translateY(20px)';
                    setTimeout(() => {
                        card.style.display = 'none';
                    }, 300);
                }
            });
        });
    });
}

// ===== Cart Functionality =====
function initCart() {
    const floatingCart = document.getElementById('floatingCart');
    const cartSidebar = document.getElementById('cartSidebar');
    const cartClose = document.getElementById('cartClose');
    const cartOverlay = document.getElementById('cartOverlay');

    if (!floatingCart || !cartSidebar || !cartClose || !cartOverlay) return;

    const openCart = () => {
        cartSidebar.classList.add('open');
        cartOverlay.classList.add('open');
        document.body.style.overflow = 'hidden';
    };

    const closeCart = () => {
        cartSidebar.classList.remove('open');
        cartOverlay.classList.remove('open');
        document.body.style.overflow = '';
    };

    floatingCart.addEventListener('click', openCart);
    cartClose.addEventListener('click', closeCart);
    cartOverlay.addEventListener('click', closeCart);
    const checkoutButton = document.getElementById('checkoutButton');
    if (checkoutButton) {
        checkoutButton.addEventListener('click', handleCheckout);
    }

    loadCart();
}

async function addToCart(productId) {
    if (!currentUser || currentUser.role !== 'customer') {
        openAuthModal();
        return;
    }
    try {
        await apiFetch('/api/cart', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ productId, quantity: 1 })
        });
        showNotification('Added to cart!');
        await loadCart();
    } catch (err) {
        showNotification(err.message || 'Failed to add to cart');
    }
}

async function loadCart() {
    if (!currentUser || currentUser.role !== 'customer') {
        updateCartUI(null);
        return;
    }
    try {
        const data = await apiFetch('/api/cart');
        updateCartUI(data);
    } catch (err) {
        console.error('Failed to load cart', err);
    }
}

function updateCartUI(cartData) {
    const cartCount = document.getElementById('cartCount');
    const cartItems = document.getElementById('cartItems');
    const cartTotal = document.getElementById('cartTotal');

    if (!cartCount || !cartItems || !cartTotal) return;

    if (!cartData || !cartData.items || cartData.items.length === 0) {
        cartCount.textContent = '0';
        cartItems.innerHTML = `
            <div class="cart-empty">
                <span>🛒</span>
                <p>${currentUser && currentUser.role === 'customer' ? 'Your cart is empty' : 'Login as a customer to start shopping'}</p>
            </div>
        `;
        cartTotal.textContent = '₹0';
        return;
    }

    cartCount.textContent = cartData.items.length;

    cartItems.innerHTML = cartData.items.map((item) => {
        const lineTotal = item.price * item.quantity;
        return `
            <div class="cart-item" style="display:flex;justify-content:space-between;align-items:center;padding:1rem 0;border-bottom:1px solid #e8e4d9;">
                <div>
                    <strong style="display:block;color:#1a1a18;">${item.name}</strong>
                    <span style="font-size:0.85rem;color:#6b6b65;">Qty: ${item.quantity}</span>
                </div>
                <div style="display:flex;align-items:center;gap:1rem;">
                    <span style="font-weight:600;color:#2d5016;">₹${lineTotal}</span>
                    <button onclick="removeFromCart(${item.product_id})" style="background:none;border:none;cursor:pointer;font-size:1.2rem;color:#a8a8a0;">&times;</button>
                </div>
            </div>
        `;
    }).join('');

    cartTotal.textContent = `₹${cartData.total}`;
}

async function removeFromCart(productId) {
    if (!currentUser || currentUser.role !== 'customer') {
        openAuthModal();
        return;
    }
    try {
        await apiFetch(`/api/cart/${productId}`, {
            method: 'DELETE'
        });
        await loadCart();
    } catch (err) {
        showNotification(err.message || 'Failed to remove from cart');
    }
}

function showNotification(message) {
    const notification = document.createElement('div');
    notification.className = 'notification';
    notification.innerHTML = `<span>✓</span> ${message}`;
    notification.style.cssText = `
        position: fixed;
        bottom: 100px;
        right: 24px;
        background: #2d5016;
        color: white;
        padding: 12px 20px;
        border-radius: 50px;
        display: flex;
        align-items: center;
        gap: 8px;
        box-shadow: 0 8px 24px rgba(26, 26, 24, 0.15);
        z-index: 2000;
        animation: slideIn 0.3s ease;
    `;

    document.body.appendChild(notification);

    setTimeout(() => {
        notification.style.animation = 'slideOut 0.3s ease forwards';
        setTimeout(() => notification.remove(), 300);
    }, 2500);
}

// ===== Form Handling =====
function initForms() {
    const donateForm = document.getElementById('donateForm');
    const contactForm = document.getElementById('contactForm');

    if (donateForm) {
        donateForm.addEventListener('submit', (e) => {
            e.preventDefault();
            showModal('Donation Scheduled!', 'Thank you for your generosity! Our team will contact you to confirm the pickup details.');
            donateForm.reset();
        });
    }

    if (contactForm) {
        contactForm.addEventListener('submit', (e) => {
            e.preventDefault();
            showModal('Message Sent!', 'We\'ve received your message and will get back to you within 24 hours.');
            contactForm.reset();
        });
    }
}

function showModal(title, message) {
    const modal = document.getElementById('successModal');
    if (!modal) return;

    modal.querySelector('h3').textContent = title;
    document.getElementById('modalMessage').innerHTML = message;
    modal.classList.add('open');
    document.body.style.overflow = 'hidden';
}

function closeModal() {
    const modal = document.getElementById('successModal');
    if (!modal) return;

    modal.classList.remove('open');
    document.body.style.overflow = '';
}

document.getElementById('successModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'successModal') closeModal();
});

// ===== Date Picker =====
function initDatePicker() {
    const dateInput = document.getElementById('pickupDate');
    if (!dateInput) return;

    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const maxDate = new Date(today);
    maxDate.setDate(maxDate.getDate() + 30);

    dateInput.min = tomorrow.toISOString().split('T')[0];
    dateInput.max = maxDate.toISOString().split('T')[0];
}

const style = document.createElement('style');
style.textContent = `
    @keyframes slideIn {
        from { transform: translateX(100px); opacity: 0; }
        to { transform: translateX(0); opacity: 1; }
    }
    @keyframes slideOut {
        from { transform: translateX(0); opacity: 1; }
        to { transform: translateX(100px); opacity: 0; }
    }
    .animate-in {
        animation: fadeInUp 0.6s ease forwards;
    }
    .btn-wishlist {
        position: absolute;
        top: 10px;
        right: 10px;
        background: rgba(255, 255, 255, 0.9);
        border-radius: 999px;
        border: none;
        width: 32px;
        height: 32px;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        font-size: 1rem;
        color: #b1a28b;
        box-shadow: 0 4px 10px rgba(0, 0, 0, 0.08);
    }
    .btn-wishlist.active {
        color: #d9480f;
    }
    .product-img-real {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
    }
`;
document.head.appendChild(style);

window.removeFromCart = removeFromCart;
window.closeModal = closeModal;

// ===== Auth & API Helpers =====
function restoreAuth() {
    try {
        const storedUser = localStorage.getItem('ecothread_user');
        const storedToken = localStorage.getItem('ecothread_token');
        if (storedUser && storedToken) {
            currentUser = JSON.parse(storedUser);
            authToken = storedToken;
        }
    } catch (e) {
        currentUser = null;
        authToken = null;
    }
}

function saveAuth(user, token) {
    currentUser = user;
    authToken = token;
    if (user && token) {
        localStorage.setItem('ecothread_user', JSON.stringify(user));
        localStorage.setItem('ecothread_token', token);
    } else {
        localStorage.removeItem('ecothread_user');
        localStorage.removeItem('ecothread_token');
    }
}

async function apiFetch(path, options = {}) {
    const opts = { ...options };
    opts.headers = opts.headers ? { ...opts.headers } : {};
    if (authToken) {
        opts.headers.Authorization = `Bearer ${authToken}`;
    }
    const res = await fetch(API_BASE + path, opts);
    const text = await res.text();
    let data = null;
    try {
        data = text ? JSON.parse(text) : null;
    } catch (e) {
        data = null;
    }
    if (!res.ok) {
        const message = data && (data.error || data.message) ? (data.error || data.message) : `Request failed (${res.status})`;
        throw new Error(message);
    }
    return data;
}

function initAuth() {
    const openAuthBtn = document.getElementById('openAuth');
    const authModal = document.getElementById('authModal');
    const authClose = document.getElementById('authClose');
    const authForm = document.getElementById('authForm');
    const authTitle = document.getElementById('authTitle');
    const authNameGroup = document.getElementById('authNameGroup');
    const authToggleMode = document.getElementById('authToggleMode');
    const authToggleMessage = document.getElementById('authToggleMessage');
    const authError = document.getElementById('authError');
    const navUser = document.getElementById('navUser');
    const authSubmitBtn = document.getElementById('authSubmitBtn');
    const navSellerLink = document.getElementById('navSellerLink');
    const sellerSection = document.getElementById('sellerDashboard');
    const openNotificationsBtn = document.getElementById('openNotifications');
    const notificationCountEl = document.getElementById('notificationCount');

    if (!authModal || !authForm) return;

    let mode = 'login';

    function updateNavUser() {
        if (currentUser) {
            if (navUser) {
                navUser.style.display = 'inline-flex';
                navUser.textContent = `${currentUser.role === 'seller' ? 'Seller' : 'Hi'}, ${currentUser.name}`;
            }
            if (openAuthBtn) {
                openAuthBtn.textContent = 'Logout';
            }
            if (navSellerLink && sellerSection) {
                navSellerLink.style.display = currentUser.role === 'seller' ? 'inline-block' : 'none';
                sellerSection.style.display = currentUser.role === 'seller' ? 'block' : 'none';
            }
            if (openNotificationsBtn) {
                openNotificationsBtn.style.display = currentUser.role === 'seller' ? 'inline-flex' : 'none';
            }
        } else {
            if (navUser) {
                navUser.style.display = 'none';
            }
            if (openAuthBtn) {
                openAuthBtn.textContent = 'Login';
            }
            if (navSellerLink && sellerSection) {
                navSellerLink.style.display = 'none';
                sellerSection.style.display = 'none';
            }
            if (openNotificationsBtn) {
                openNotificationsBtn.style.display = 'none';
            }
            if (notificationCountEl) {
                notificationCountEl.style.display = 'none';
            }
        }
    }

    function openAuthModal() {
        authModal.classList.add('open');
        document.body.style.overflow = 'hidden';
        authError.style.display = 'none';
    }

    function closeAuthModal() {
        authModal.classList.remove('open');
        document.body.style.overflow = '';
    }

    window.openAuthModal = openAuthModal;

    updateNavUser();

    if (openAuthBtn) {
        openAuthBtn.addEventListener('click', () => {
            if (currentUser) {
                // logout
                saveAuth(null, null);
                updateNavUser();
                loadCart();
                showNotification('Logged out');
            } else {
                mode = 'login';
                authTitle.textContent = 'Login';
                authNameGroup.style.display = 'none';
                authSubmitBtn.textContent = 'Login';
                authToggleMessage.textContent = 'New here?';
                authToggleMode.textContent = 'Create an account';
                openAuthModal();
            }
        });
    }

    if (authClose) {
        authClose.addEventListener('click', closeAuthModal);
    }

    authModal.addEventListener('click', (e) => {
        if (e.target.id === 'authModal') {
            closeAuthModal();
        }
    });

    if (authToggleMode) {
        authToggleMode.addEventListener('click', () => {
            if (mode === 'login') {
                mode = 'register';
                authTitle.textContent = 'Create Account';
                authNameGroup.style.display = 'block';
                authSubmitBtn.textContent = 'Sign Up';
                authToggleMessage.textContent = 'Already have an account?';
                authToggleMode.textContent = 'Login';
            } else {
                mode = 'login';
                authTitle.textContent = 'Login';
                authNameGroup.style.display = 'none';
                authSubmitBtn.textContent = 'Login';
                authToggleMessage.textContent = 'New here?';
                authToggleMode.textContent = 'Create an account';
            }
            authError.style.display = 'none';
        });
    }

    authForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        authError.style.display = 'none';

        const roleSelect = document.getElementById('authRole');
        const emailInput = document.getElementById('authEmail');
        const passwordInput = document.getElementById('authPassword');
        const nameInput = document.getElementById('authName');

        const role = roleSelect ? roleSelect.value : 'customer';
        const email = emailInput ? emailInput.value.trim() : '';
        const password = passwordInput ? passwordInput.value : '';
        const name = nameInput ? nameInput.value.trim() : '';

        try {
            let data;
            if (mode === 'login') {
                data = await apiFetch('/api/auth/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, password })
                });
            } else {
                data = await apiFetch('/api/auth/register', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name, email, password, role })
                });
            }
            saveAuth(data.user, data.token);
            updateNavUser();
            closeAuthModal();
            authForm.reset();
            showNotification(mode === 'login' ? 'Logged in!' : 'Account created!');
            loadCart();
            if (currentUser && currentUser.role === 'customer') {
                markWishlistItems();
            }
            if (currentUser && currentUser.role === 'seller') {
                bindSellerForm();
                loadNotifications();
            }
        } catch (err) {
            authError.textContent = err.message || 'Something went wrong';
            authError.style.display = 'block';
        }
    });
}

// ===== Products, Wishlist, and Checkout Integration =====
async function loadProducts() {
    const grid = document.querySelector('.products-grid');
    if (!grid) return;

    grid.innerHTML = '<p>Loading products...</p>';
    try {
        const products = await apiFetch('/api/products');
        productsData = products || [];
        renderProducts(productsData);
        initProductFilters();
        if (currentUser && currentUser.role === 'customer') {
            markWishlistItems();
        }
        if (currentUser && currentUser.role === 'seller') {
            bindSellerForm();
        }
    } catch (err) {
        console.error('Failed to load products', err);
        grid.innerHTML = '<p>Failed to load products. Please try again later.</p>';
    }
}

function renderProducts(products) {
    const grid = document.querySelector('.products-grid');
    if (!grid) return;

    if (!products || products.length === 0) {
        grid.innerHTML = '<p>No products available yet. Sellers can add products from their dashboard.</p>';
        return;
    }

    grid.innerHTML = products.map((p) => {
        const category = p.category || 'accessories';
        const displayCategory = p.category || 'Accessory';
        const price = typeof p.price === 'number' ? p.price : parseInt(p.price, 10) || 0;
        const imageHtml = p.image_url
            ? `<img src="${p.image_url}" alt="${p.name}" class="product-img-real">`
            : `
                <div class="product-placeholder" style="background: linear-gradient(135deg, #c4a77d 0%, #8b7355 100%);">
                    <span>👜</span>
                </div>
            `;

        return `
            <div class="product-card" data-category="${category}" data-id="${p.id}">
                <div class="product-image">
                    ${imageHtml}
                    <div class="product-overlay">
                        <button class="btn-quick-view">Quick View</button>
                    </div>
                    <button class="btn-wishlist" type="button" title="Add to wishlist">♡</button>
                </div>
                <div class="product-info">
                    <span class="product-category">${displayCategory}</span>
                    <h4 class="product-name">${p.name}</h4>
                    <p class="product-desc">${p.description || ''}</p>
                    <div class="product-footer">
                        <span class="product-price">₹${price}</span>
                        <button class="btn-add-cart">Add to Cart</button>
                    </div>
                </div>
            </div>
        `;
    }).join('');

    bindProductActions();
}

function bindProductActions() {
    const productCards = document.querySelectorAll('.product-card');
    productCards.forEach(card => {
        const productId = card.getAttribute('data-id');
        const addCartBtn = card.querySelector('.btn-add-cart');
        const wishlistBtn = card.querySelector('.btn-wishlist');

        if (addCartBtn) {
            addCartBtn.addEventListener('click', async () => {
                await addToCart(parseInt(productId, 10));
                addCartBtn.textContent = 'Added!';
                addCartBtn.style.background = 'var(--accent)';
                setTimeout(() => {
                    addCartBtn.textContent = 'Add to Cart';
                    addCartBtn.style.background = '';
                }, 1500);
            });
        }

        if (wishlistBtn) {
            wishlistBtn.addEventListener('click', () => {
                toggleWishlist(parseInt(productId, 10), wishlistBtn);
            });
        }
    });
}

async function toggleWishlist(productId, button) {
    if (!currentUser || currentUser.role !== 'customer') {
        openAuthModal();
        return;
    }
    const isActive = button.classList.contains('active');
    try {
        if (!isActive) {
            await apiFetch(`/api/wishlist/${productId}`, { method: 'POST' });
            button.classList.add('active');
            showNotification('Added to wishlist');
        } else {
            await apiFetch(`/api/wishlist/${productId}`, { method: 'DELETE' });
            button.classList.remove('active');
            showNotification('Removed from wishlist');
        }
    } catch (err) {
        showNotification(err.message || 'Wishlist update failed');
    }
}

async function markWishlistItems() {
    try {
        const items = await apiFetch('/api/wishlist');
        const productIds = new Set((items || []).map((item) => String(item.id)));
        document.querySelectorAll('.product-card').forEach(card => {
            const pid = card.getAttribute('data-id');
            const btn = card.querySelector('.btn-wishlist');
            if (btn && productIds.has(pid)) {
                btn.classList.add('active');
            }
        });
    } catch (err) {
        console.warn('Failed to load wishlist', err);
    }
}

async function handleCheckout() {
    if (!currentUser || currentUser.role !== 'customer') {
        openAuthModal();
        return;
    }
    try {
        const data = await apiFetch('/api/checkout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paymentMethod: 'cod' })
        });
        showBill(data);
        await loadCart();
    } catch (err) {
        showNotification(err.message || 'Checkout failed');
    }
}

function showBill(data) {
    if (!data || !data.items) {
        showModal('Order Placed!', 'Your order has been placed successfully.');
        return;
    }
    const methodLabel =
        'Cash on Delivery';

    const itemsHtml = data.items
        .map(
            (item) =>
                `<li>${item.name} &times; ${item.quantity} <span style="float:right;">₹${item.lineTotal}</span></li>`
        )
        .join('');

    const message = `
        <strong>Order ID:</strong> #${data.orderId}<br>
        <strong>Payment:</strong> ${methodLabel} (${data.paymentStatus})<br>
        <strong>Total:</strong> ₹${data.total}<br><br>
        <strong>Items:</strong>
        <ul style="margin-top:0.5rem;padding-left:1.2rem;list-style:disc;">
            ${itemsHtml}
        </ul>
    `;
    showModal('Order Bill', message);
}

// ===== Seller Notifications UI =====
function initNotifications() {
    const openBtn = document.getElementById('openNotifications');
    const sidebar = document.getElementById('notificationsSidebar');
    const overlay = document.getElementById('notificationsOverlay');
    const closeBtn = document.getElementById('notificationsClose');
    const markReadBtn = document.getElementById('notificationsMarkRead');

    if (!openBtn || !sidebar || !overlay) return;

    const openPanel = () => {
        if (!currentUser || currentUser.role !== 'seller') {
            openAuthModal();
            return;
        }
        sidebar.classList.add('open');
        overlay.classList.add('open');
        document.body.style.overflow = 'hidden';
        loadNotifications();
    };

    const closePanel = () => {
        sidebar.classList.remove('open');
        overlay.classList.remove('open');
        document.body.style.overflow = '';
    };

    openBtn.addEventListener('click', openPanel);
    overlay.addEventListener('click', closePanel);
    if (closeBtn) closeBtn.addEventListener('click', closePanel);

    if (markReadBtn) {
        markReadBtn.addEventListener('click', async () => {
            try {
                await apiFetch('/api/notifications/mark-all-read', {
                    method: 'POST'
                });
                await loadNotifications();
            } catch (err) {
                showNotification(err.message || 'Failed to update notifications');
            }
        });
    }
}

async function loadNotifications() {
    if (!currentUser || currentUser.role !== 'seller') return;
    try {
        const data = await apiFetch('/api/notifications');
        notificationsData = data.notifications || [];
        updateNotificationsUI(data);
    } catch (err) {
        console.warn('Failed to load notifications', err);
    }
}

function updateNotificationsUI(data) {
    const listEl = document.getElementById('notificationsList');
    const badgeEl = document.getElementById('notificationCount');
    if (!listEl) return;

    const items = data.notifications || [];
    const unreadCount = data.unreadCount || 0;

    if (!items.length) {
        listEl.innerHTML = `
            <div class="cart-empty">
                <span>🔔</span>
                <p>No notifications yet</p>
            </div>
        `;
    } else {
        listEl.innerHTML = items
            .map(
                (n) => `
            <div class="cart-item" style="padding:1rem 0;border-bottom:1px solid #e8e4d9;">
                <div>
                    <strong style="display:block;color:#1a1a18;${n.read ? '' : 'font-weight:700;'}">${n.type.toUpperCase()}</strong>
                    <p style="font-size:0.85rem;color:#6b6b65;margin-top:0.25rem;">${n.message}</p>
                    <span style="font-size:0.75rem;color:#a8a8a0;">${new Date(n.created_at).toLocaleString()}</span>
                </div>
            </div>
        `
            )
            .join('');
    }

    if (badgeEl) {
        if (unreadCount > 0) {
            badgeEl.style.display = 'inline-flex';
            badgeEl.textContent = String(unreadCount);
        } else {
            badgeEl.style.display = 'none';
        }
    }
}

// ===== Seller Product Form =====
function bindSellerForm() {
    const form = document.getElementById('sellerProductForm');
    const messageEl = document.getElementById('sellerProductMessage');
    if (!form || !messageEl) return;

    // Only bind once
    if (form.dataset.bound === 'true') return;
    form.dataset.bound = 'true';

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!currentUser || currentUser.role !== 'seller') {
            openAuthModal();
            return;
        }

        messageEl.textContent = '';
        messageEl.style.color = '';

        const formData = new FormData(form);

        try {
            await apiFetch('/api/products', {
                method: 'POST',
                body: formData
            });
            messageEl.textContent = 'Product added successfully!';
            messageEl.style.color = '#2d5016';
            form.reset();
            // Refresh product list for everyone
            loadProducts();
        } catch (err) {
            messageEl.textContent = err.message || 'Failed to add product.';
            messageEl.style.color = '#b3261e';
        }
    });
}