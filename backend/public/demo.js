'use strict';

const TOKEN_STORAGE_KEY = 'sentez_demo_jwt';
const MAX_LOGS = 8;

const state = {
  token: sessionStorage.getItem(TOKEN_STORAGE_KEY) || '',
  products: [],
  cart: new Map(),
  shippingRates: [],
  shippingSource: null,
  selectedRate: null,
  logs: [],
};

const dom = {
  healthBadge: document.getElementById('health-badge'),
  tokenInput: document.getElementById('token-input'),
  btnSaveToken: document.getElementById('btn-save-token'),
  btnClearToken: document.getElementById('btn-clear-token'),
  authStatus: document.getElementById('auth-status'),
  btnReloadProducts: document.getElementById('btn-reload-products'),
  productsList: document.getElementById('products-list'),
  cartList: document.getElementById('cart-list'),
  cartWarning: document.getElementById('cart-warning'),
  summaryWeight: document.getElementById('summary-weight'),
  summarySubtotal: document.getElementById('summary-subtotal'),
  summaryShipping: document.getElementById('summary-shipping'),
  summaryTotal: document.getElementById('summary-total'),
  destInput: document.getElementById('dest-input'),
  courierInput: document.getElementById('courier-input'),
  btnCheckShipping: document.getElementById('btn-check-shipping'),
  shippingRates: document.getElementById('shipping-rates'),
  addressInput: document.getElementById('address-input'),
  btnCheckout: document.getElementById('btn-checkout'),
  checkoutResult: document.getElementById('checkout-result'),
  btnReloadOrders: document.getElementById('btn-reload-orders'),
  ordersList: document.getElementById('orders-list'),
  debugLog: document.getElementById('debug-log'),
  btnClearLog: document.getElementById('btn-clear-log'),
};

function formatRupiah(amount) {
  return `Rp${new Intl.NumberFormat('id-ID').format(amount)}`;
}

function safeHttpsUrl(raw) {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key === 'className') {
      node.className = value;
    } else if (key === 'text') {
      node.textContent = String(value);
    } else if (key === 'disabled') {
      node.disabled = Boolean(value);
    } else {
      node.setAttribute(key, String(value));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function pushLog(method, path, status, payload) {
  const time = new Date().toLocaleTimeString('id-ID');
  const entry = `[${time}] ${method} ${path} -> HTTP ${status}\n${JSON.stringify(payload, null, 2)}`;
  state.logs.unshift(entry);
  if (state.logs.length > MAX_LOGS) {
    state.logs.length = MAX_LOGS;
  }
  dom.debugLog.textContent = state.logs.join('\n\n---\n\n');
}

async function apiFetch(path, options = {}) {
  const headers = { Accept: 'application/json' };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.auth && state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }

  const response = await fetch(path, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = { raw: 'Respons bukan JSON valid' };
  }

  pushLog(options.method || 'GET', path, response.status, data);
  return { ok: response.ok, status: response.status, data };
}

function getCartTotals() {
  let subtotal = 0;
  let weightGram = 0;
  const mlByProduct = new Map();

  for (const item of state.cart.values()) {
    subtotal += item.price * item.quantity;
    weightGram += item.shippingWeightGram * item.quantity;
    mlByProduct.set(
      item.productId,
      (mlByProduct.get(item.productId) || 0) + item.volumeMl * item.quantity
    );
  }

  return { subtotal, weightGram, mlByProduct };
}

function resetShippingSelection() {
  state.shippingRates = [];
  state.shippingSource = null;
  state.selectedRate = null;
  renderShippingRates();
  renderSummaryAndActions();
}

function renderSummaryAndActions() {
  const { subtotal, weightGram, mlByProduct } = getCartTotals();
  const shippingCost = state.selectedRate ? Math.round(state.selectedRate.cost) : 0;

  dom.summaryWeight.textContent = `${weightGram} g`;
  dom.summarySubtotal.textContent = formatRupiah(subtotal);
  dom.summaryShipping.textContent = state.selectedRate
    ? `${formatRupiah(shippingCost)} (${state.selectedRate.code.toUpperCase()} ${state.selectedRate.service})`
    : '-';
  dom.summaryTotal.textContent = formatRupiah(subtotal + shippingCost);

  const warnings = [];
  for (const [productId, usedMl] of mlByProduct.entries()) {
    const product = state.products.find((p) => p.id === productId);
    if (product && usedMl > product.stockVolumeMl) {
      warnings.push(
        `${product.name}: butuh ${usedMl} ml, sisa botol induk ${product.stockVolumeMl} ml (backend akan menolak 409 INSUFFICIENT_STOCK).`
      );
    }
  }

  if (warnings.length > 0) {
    dom.cartWarning.textContent = warnings.join(' ');
    dom.cartWarning.classList.remove('hidden');
  } else {
    dom.cartWarning.textContent = '';
    dom.cartWarning.classList.add('hidden');
  }

  dom.btnCheckShipping.disabled = !state.token || state.cart.size === 0;
  dom.btnCheckout.disabled = !state.token || state.cart.size === 0 || !state.selectedRate;
}

function renderProducts() {
  dom.productsList.replaceChildren();
  if (state.products.length === 0) {
    dom.productsList.appendChild(el('p', { className: 'hint', text: 'Belum ada produk aktif.' }));
    return;
  }

  for (const product of state.products) {
    const stockBadgeClass = product.stockVolumeMl > 10 ? 'badge-ok' : product.stockVolumeMl > 0 ? 'badge-warn' : 'badge-err';
    const card = el('article', { className: 'product-card' }, [
      el('div', {}, [
        el('div', { className: 'product-brand', text: product.brand }),
        el('h3', { className: 'product-title', text: product.name }),
      ]),
      el('span', { className: `badge ${stockBadgeClass}`, text: `Botol Induk: ${product.stockVolumeMl} ml` }),
    ]);

    for (const variant of product.variants) {
      const addBtn = el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        disabled: !variant.inStock,
        text: variant.inStock ? '+ Keranjang' : 'Habis',
      });
      addBtn.addEventListener('click', () => addToCart(product, variant));

      card.appendChild(
        el('div', { className: 'variant-row' }, [
          el('div', { className: 'variant-meta' }, [
            el('strong', { text: `${variant.volumeMl} ml — ${formatRupiah(variant.price)}` }),
            el('span', {
              className: 'variant-sub',
              text: `${variant.shippingWeightGram} g · tersedia ${variant.availableUnits} unit`,
            }),
          ]),
          addBtn,
        ])
      );
    }

    dom.productsList.appendChild(card);
  }
}

function renderCart() {
  dom.cartList.replaceChildren();
  if (state.cart.size === 0) {
    dom.cartList.appendChild(
      el('p', { className: 'hint', text: 'Keranjang masih kosong. Pilih varian dari katalog di atas.' })
    );
    renderSummaryAndActions();
    return;
  }

  for (const item of state.cart.values()) {
    const btnDec = el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: '-' });
    const btnInc = el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: '+' });
    const btnDel = el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: 'Hapus' });

    btnDec.addEventListener('click', () => updateCartQty(item.variantId, -1));
    btnInc.addEventListener('click', () => updateCartQty(item.variantId, 1));
    btnDel.addEventListener('click', () => {
      state.cart.delete(item.variantId);
      resetShippingSelection();
      renderCart();
    });

    dom.cartList.appendChild(
      el('div', { className: 'cart-item' }, [
        el('div', {}, [
          el('strong', { text: `${item.productName} (${item.volumeMl} ml)` }),
          el('div', {
            className: 'variant-sub',
            text: `${item.quantity} × ${formatRupiah(item.price)} · ${item.volumeMl * item.quantity} ml · ${item.shippingWeightGram * item.quantity} g`,
          }),
        ]),
        el('div', { className: 'row' }, [btnDec, btnInc, btnDel]),
      ])
    );
  }

  renderSummaryAndActions();
}

function renderShippingRates() {
  dom.shippingRates.replaceChildren();
  if (state.shippingRates.length === 0) {
    return;
  }

  if (state.shippingSource) {
    dom.shippingRates.appendChild(
      el('span', {
        className: `badge ${state.shippingSource === 'cache' ? 'badge-info' : 'badge-ok'}`,
        text: `Sumber tarif: ${state.shippingSource}`,
      })
    );
  }

  for (const rate of state.shippingRates) {
    const isSelected =
      state.selectedRate &&
      state.selectedRate.code === rate.code &&
      state.selectedRate.service === rate.service;

    const btn = el(
      'button',
      {
        type: 'button',
        className: `rate-card${isSelected ? ' selected' : ''}`,
      },
      [
        el('div', {}, [
          el('strong', { text: `${rate.code.toUpperCase()} ${rate.service}` }),
          el('div', { className: 'variant-sub', text: `${rate.description || rate.name}${rate.etd ? ` · ${rate.etd}` : ''}` }),
        ]),
        el('strong', { text: formatRupiah(rate.cost) }),
      ]
    );

    btn.addEventListener('click', () => {
      state.selectedRate = rate;
      renderShippingRates();
      renderSummaryAndActions();
    });

    dom.shippingRates.appendChild(btn);
  }
}

function statusBadgeClass(status) {
  if (status === 'dibayar' || status === 'selesai') return 'badge-ok';
  if (status === 'pending') return 'badge-warn';
  if (status === 'dibatalkan' || status === 'kedaluwarsa') return 'badge-err';
  return 'badge-info';
}

function renderOrders(orders) {
  dom.ordersList.replaceChildren();
  if (!orders || orders.length === 0) {
    dom.ordersList.appendChild(el('p', { className: 'hint', text: 'Belum ada pesanan untuk akun ini.' }));
    return;
  }

  for (const order of orders) {
    const rightCol = el('div', { className: 'stack-sm' }, [
      el('strong', { text: formatRupiah(order.totalAmount) }),
    ]);

    const safeSnap = safeHttpsUrl(order.snapRedirectUrl);
    if (order.status === 'pending' && safeSnap) {
      rightCol.appendChild(
        el('a', {
          className: 'btn btn-secondary btn-sm',
          href: safeSnap,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: 'Buka Snap',
        })
      );
    }

    dom.ordersList.appendChild(
      el('div', { className: 'order-card' }, [
        el('div', {}, [
          el('div', { className: 'row' }, [
            el('strong', { text: order.orderNumber }),
            el('span', { className: `badge ${statusBadgeClass(order.status)}`, text: order.status }),
          ]),
          el('div', {
            className: 'variant-sub',
            text: `${String(order.courierCode || '').toUpperCase()} ${order.courierService} · ${order.totalWeightGram} g · ${new Date(order.createdAt).toLocaleString('id-ID')}`,
          }),
        ]),
        rightCol,
      ])
    );
  }
}

function addToCart(product, variant) {
  const existing = state.cart.get(variant.id);
  if (existing) {
    if (existing.quantity < 50) {
      existing.quantity += 1;
    }
  } else {
    state.cart.set(variant.id, {
      variantId: variant.id,
      productId: product.id,
      productName: product.name,
      volumeMl: variant.volumeMl,
      price: variant.price,
      shippingWeightGram: variant.shippingWeightGram,
      quantity: 1,
    });
  }
  resetShippingSelection();
  renderCart();
}

function updateCartQty(variantId, delta) {
  const existing = state.cart.get(variantId);
  if (!existing) return;
  const nextQty = existing.quantity + delta;
  if (nextQty <= 0) {
    state.cart.delete(variantId);
  } else if (nextQty <= 50) {
    existing.quantity = nextQty;
  }
  resetShippingSelection();
  renderCart();
}

function setAuthMessage(text, kind) {
  dom.authStatus.textContent = text;
  dom.authStatus.className = `status-line${kind ? ` status-${kind}` : ''}`;
}

async function loadHealth() {
  try {
    const res = await apiFetch('/api/health');
    if (res.ok && res.data?.database === 'connected') {
      dom.healthBadge.textContent = 'API & DB Terhubung';
      dom.healthBadge.className = 'badge badge-ok';
    } else {
      dom.healthBadge.textContent = 'API Bermasalah';
      dom.healthBadge.className = 'badge badge-err';
    }
  } catch {
    dom.healthBadge.textContent = 'Server Tidak Terjangkau';
    dom.healthBadge.className = 'badge badge-err';
  }
}

async function loadProfile() {
  if (!state.token) {
    setAuthMessage('Belum terautentikasi.', '');
    renderSummaryAndActions();
    return;
  }

  const res = await apiFetch('/api/auth/me', { auth: true });
  if (res.ok && res.data?.data) {
    const u = res.data.data;
    setAuthMessage(`Login aktif: ${u.fullName} (${u.email}) — role: ${u.role}`, 'ok');
    await loadOrders();
  } else {
    const msg = res.data?.error?.message || `HTTP ${res.status}`;
    setAuthMessage(`Token ditolak: ${msg}`, 'err');
  }
  renderSummaryAndActions();
}

async function loadProducts() {
  const res = await apiFetch('/api/products');
  if (res.ok && Array.isArray(res.data?.data)) {
    state.products = res.data.data;
    renderProducts();
    renderSummaryAndActions();
  }
}

async function loadOrders() {
  if (!state.token) {
    dom.ordersList.replaceChildren(
      el('p', { className: 'hint', text: 'Simpan token terlebih dahulu untuk memuat pesanan.' })
    );
    return;
  }

  const res = await apiFetch('/api/orders', { auth: true });
  if (res.ok && Array.isArray(res.data?.data)) {
    renderOrders(res.data.data);
  } else {
    dom.ordersList.replaceChildren(
      el('p', { className: 'status-err', text: res.data?.error?.message || 'Gagal memuat pesanan.' })
    );
  }
}

async function handleCheckShipping() {
  const { weightGram } = getCartTotals();
  if (weightGram <= 0) return;

  dom.btnCheckShipping.disabled = true;
  state.selectedRate = null;
  dom.shippingRates.replaceChildren(el('p', { className: 'hint', text: 'Mengambil tarif...' }));

  try {
    const res = await apiFetch('/api/shipping/cost', {
      method: 'POST',
      auth: true,
      body: {
        destination_id: dom.destInput.value.trim(),
        weight_gram: weightGram,
        courier: dom.courierInput.value.trim().toLowerCase(),
      },
    });

    if (res.ok && res.data?.data) {
      state.shippingRates = res.data.data.rates || [];
      state.shippingSource = res.data.data.source || null;
      if (state.shippingRates.length > 0) {
        state.selectedRate = state.shippingRates[0];
      }
      renderShippingRates();
    } else {
      state.shippingRates = [];
      state.shippingSource = null;
      const errMsg = res.data?.error?.message || `Gagal memuat ongkir (HTTP ${res.status})`;
      dom.shippingRates.replaceChildren(el('p', { className: 'status-err', text: errMsg }));
    }
  } finally {
    renderSummaryAndActions();
  }
}

async function handleCheckout() {
  if (!state.selectedRate || state.cart.size === 0) return;

  dom.btnCheckout.disabled = true;
  dom.checkoutResult.className = 'result-box hidden';
  dom.checkoutResult.replaceChildren();

  const payload = {
    items: Array.from(state.cart.values()).map((item) => ({
      variant_id: item.variantId,
      quantity: item.quantity,
    })),
    destination_city_id: dom.destInput.value.trim(),
    courier_code: state.selectedRate.code.toLowerCase(),
    courier_service: state.selectedRate.service,
    shipping_address: dom.addressInput.value.trim(),
  };

  try {
    const res = await apiFetch('/api/orders/checkout', {
      method: 'POST',
      auth: true,
      body: payload,
    });

    if (res.ok && res.data?.data) {
      const order = res.data.data;
      const safeSnap = safeHttpsUrl(order.snapRedirectUrl);

      const children = [
        el('strong', { text: `Pesanan dibuat: ${order.orderNumber} (${order.status})` }),
        el('span', {
          text: `Total: ${formatRupiah(order.totalAmount)} (ongkir ${formatRupiah(order.shippingCost)}, sumber: ${order.shippingSource})`,
        }),
      ];

      if (safeSnap) {
        children.push(
          el('a', {
            className: 'btn btn-primary',
            href: safeSnap,
            target: '_blank',
            rel: 'noopener noreferrer',
            text: 'Buka Halaman Pembayaran Midtrans Snap',
          })
        );
      }

      dom.checkoutResult.className = 'result-box';
      dom.checkoutResult.replaceChildren(...children);

      state.cart.clear();
      resetShippingSelection();
      renderCart();
      await Promise.all([loadProducts(), loadOrders()]);
    } else {
      const code = res.data?.error?.code || `HTTP_${res.status}`;
      const message = res.data?.error?.message || 'Checkout gagal.';
      dom.checkoutResult.className = 'result-box error';
      dom.checkoutResult.replaceChildren(el('strong', { text: `${code}: ${message}` }));
    }
  } finally {
    renderSummaryAndActions();
  }
}

dom.btnSaveToken.addEventListener('click', () => {
  state.token = dom.tokenInput.value.trim();
  if (state.token) {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, state.token);
  } else {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  }
  loadProfile();
});

dom.btnClearToken.addEventListener('click', () => {
  state.token = '';
  dom.tokenInput.value = '';
  sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  setAuthMessage('Token dihapus.', '');
  resetShippingSelection();
  loadOrders();
});

dom.btnReloadProducts.addEventListener('click', loadProducts);
dom.btnReloadOrders.addEventListener('click', loadOrders);
dom.btnCheckShipping.addEventListener('click', handleCheckShipping);
dom.btnCheckout.addEventListener('click', handleCheckout);
dom.btnClearLog.addEventListener('click', () => {
  state.logs = [];
  dom.debugLog.textContent = 'Log dibersihkan.';
});

if (state.token) {
  dom.tokenInput.value = state.token;
}

renderCart();
loadHealth();
loadProducts();
if (state.token) {
  loadProfile();
}
