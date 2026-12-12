(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var cfg = window.ATHAR_CONFIG || {};
  var db = null, chan = null;

  /* ---------- ثوابت ---------- */
  var STATUSES = [
    ["new", "طلب جديد"], ["confirmed", "تم التأكيد"], ["preparing", "قيد التجهيز"],
    ["ready_to_ship", "جاهز للشحن"], ["shipped", "تم الشحن"],
    ["delivered", "تم التسليم"], ["cancelled", "ملغي"]
  ];
  var SL = {}; STATUSES.forEach(function (s) { SL[s[0]] = s[1]; });
  var CATS = [["materials", "خامات"], ["ink_paper", "حبر وورق"], ["printer_maintenance", "صيانة طابعة"],
              ["ads", "إعلانات"], ["packaging", "تغليف"], ["other", "أخرى"]];
  var CL = {}; CATS.forEach(function (c) { CL[c[0]] = c[1]; });
  var TABLES = ["customers", "products", "orders", "order_items", "materials", "expenses", "stock_movements"];
  var TABS = [["dash", "لوحة التحكم", "📊"], ["orders", "الأوردرات", "🧾"], ["expenses", "المصروفات", "💸"],
              ["products", "المنتجات", "👕"], ["materials", "الخامات", "🧵"], ["system", "النظام", "⚙️"]];

  /* أسماء الأعمدة المحتملة: التطبيق يكتشف الاسم الفعلي من البيانات الموجودة */
  var CAND = {
    customers:   { name: ["name", "full_name"], phone: ["phone", "mobile"], address: ["address"] },
    products:    { name: ["name", "product_name"], category: ["product_type", "category"], price: ["default_price", "price", "sell_price", "unit_price"],
                   cost: ["default_cost", "cost", "production_cost", "unit_cost"], active: ["is_active", "active"] },
    orders:      { customer_id: ["customer_id"], number: ["order_code", "order_number", "number", "order_no"], status: ["status"],
                   subtotal: ["subtotal", "sub_total"], shipping: ["shipping_cost", "shipping", "shipping_fee"],
                   total: ["total", "total_amount"], paid: ["paid", "paid_amount", "deposit"],
                   remaining: ["remaining"], profit: ["profit"],
                   prod_cost: ["production_cost", "total_cost", "cost"], waste: ["wastage_cost", "waste_cost", "waste"],
                   notes: ["notes", "note"], created: ["created_at"], updated: ["updated_at"] },
    order_items: { order_id: ["order_id"], product_id: ["product_id"], name: ["product_name", "name"],
                   qty: ["quantity", "qty"], price: ["unit_price", "price"], cost: ["unit_cost", "cost"],
                   waste: ["wastage_cost", "waste_cost", "waste"], details: ["details", "attributes", "notes"] },
    materials:   { name: ["name", "material_name"], unit: ["unit"], qty: ["quantity", "current_quantity", "qty", "stock"],
                   alert: ["minimum_quantity", "alert_level", "min_quantity", "alert_threshold", "low_stock_threshold", "reorder_level"],
                   cost: ["unit_cost", "cost"] },
    expenses:    { desc: ["description", "title", "name", "note"], amount: ["amount"], category: ["category"],
                   date: ["expense_date", "date", "created_at"] }
  };

  var S = {}; TABLES.forEach(function (t) { S[t] = []; });
  var sample = {}, errors = {};
  var M = { cust: {}, items: {} };
  var state = { tab: "dash", filter: "all", q: "", period: "all" };
  var dirty = false, uid = null;

  /* ---------- أدوات ---------- */
  /* الأعمدة الفعلية في قاعدة البيانات (تُستخدم لو الجدول فاضي ومفيش صف نكتشف منه) */
  var KNOWN = {
    customers: ["id", "owner_id", "name", "phone", "address", "notes", "created_at"],
    expenses: ["id", "owner_id", "category", "description", "amount", "expense_date", "notes", "created_at"],
    materials: ["id", "owner_id", "name", "unit", "quantity", "minimum_quantity", "unit_cost", "created_at"],
    order_items: ["id", "owner_id", "order_id", "product_id", "product_name", "quantity", "unit_price", "unit_cost", "wastage_cost", "attributes", "created_at"],
    products: ["id", "owner_id", "name", "product_type", "default_price", "default_cost", "image_url", "attributes", "is_active", "created_at"],
    orders: ["id", "owner_id", "customer_id", "order_code", "status", "subtotal", "shipping_cost", "total", "paid", "remaining", "production_cost", "wastage_cost", "profit", "custom_image_url", "notes", "created_at", "updated_at"],
    stock_movements: ["id", "owner_id", "material_id", "movement_type", "quantity", "notes", "created_at"]
  };
  function C(t, k) {
    var list = CAND[t][k], cols = sample[t] ? Object.keys(sample[t]) : KNOWN[t];
    if (cols) for (var i = 0; i < list.length; i++) if (cols.indexOf(list[i]) !== -1) return list[i];
    return list[0];
  }
  function g(t, row, k) { return row ? row[C(t, k)] : undefined; }
  function mk(t, obj) {
    var o = {};
    Object.keys(obj).forEach(function (k) { if (obj[k] !== undefined) o[C(t, k)] = obj[k]; });
    return o;
  }
  function n(v) { return Number(v) || 0; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(v) { return n(v).toLocaleString("ar-EG", { maximumFractionDigits: 0 }) + " ج.م"; }
  function fdate(d) { if (!d) return "—"; var x = new Date(d); return isNaN(x) ? "—" : x.toLocaleDateString("ar-EG"); }
  function today() { return new Date().toISOString().slice(0, 10); }
  function digits(s) { return String(s || "").replace(/\D/g, ""); }
  function toast(msg, isErr) {
    var t = $("toast"); t.textContent = msg; t.className = "toast" + (isErr ? " err" : "");
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.add("hidden"); }, isErr ? 6000 : 2500);
  }
  function errMsg(e) {
    var m = (e && e.message) || String(e);
    if (/column|schema cache/i.test(m)) m += " — راجع أسماء الأعمدة في تبويب النظام";
    if (/row-level security|permission/i.test(m)) m += " — المشكلة في سياسات RLS";
    return m;
  }
  function byDateDesc(a, b) {
    var da = new Date(g("orders", a, "created") || 0), db_ = new Date(g("orders", b, "created") || 0);
    return db_ - da;
  }

  /* ---------- الاتصال ---------- */
  function connect() {
    if (!window.supabase) throw new Error("مكتبة Supabase لم تُحمَّل. تأكد من الإنترنت.");
    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_KEY || cfg.SUPABASE_KEY.indexOf("ضع_") === 0) {
      throw new Error("ضع الـ Publishable Key داخل config.js");
    }
    db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "athar-orders-auth" }
    });
  }

  function show(view) {
    $("loginView").classList.toggle("hidden", view !== "login");
    $("appView").classList.toggle("hidden", view !== "app");
  }

  async function onLogin(e) {
    e.preventDefault();
    var btn = $("loginBtn"); $("loginError").textContent = ""; btn.disabled = true;
    try {
      var res = await db.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
      if (res.error) throw res.error;
      await enterApp();
    } catch (err) { $("loginError").textContent = "فشل الدخول: " + (err.message || err); }
    finally { btn.disabled = false; }
  }

  async function logout() {
    if (chan) { db.removeChannel(chan); chan = null; }
    await db.auth.signOut();
    show("login");
  }

  /* ---------- تحميل البيانات ---------- */
  async function loadAll() {
    var res = await Promise.all(TABLES.map(function (t) { return db.from(t).select("*"); }));
    TABLES.forEach(function (t, i) {
      var r = res[i];
      if (r.error) { errors[t] = r.error.message; S[t] = []; }
      else { delete errors[t]; S[t] = r.data || []; if (S[t][0]) sample[t] = S[t][0]; }
    });
    M.cust = {}; M.items = {};
    S.customers.forEach(function (c) { M.cust[String(c.id)] = c; });
    S.order_items.forEach(function (it) {
      var k = String(g("order_items", it, "order_id"));
      (M.items[k] = M.items[k] || []).push(it);
    });
  }

  async function refresh() { await loadAll(); dirty = false; render(); }

  function subscribe() {
    if (chan) return;
    var timer;
    chan = db.channel("athar-live").on("postgres_changes", { event: "*", schema: "public" }, function () {
      clearTimeout(timer);
      timer = setTimeout(async function () {
        await loadAll();
        if (canRerender()) { dirty = false; render(); } else { dirty = true; }
      }, 400);
    }).subscribe();
  }
  function canRerender() {
    if (!$("modal").classList.contains("hidden")) return false;
    var a = document.activeElement;
    return !(a && /INPUT|SELECT|TEXTAREA/.test(a.tagName) && $("content").contains(a));
  }

  async function enterApp() {
    var u = await db.auth.getUser();
    uid = u.data && u.data.user ? u.data.user.id : null;
    show("app");
    await loadAll();
    render();
    subscribe();
  }

  /* ---------- التفاصيل (المقاس / اللون / التصميم) ---------- */
  function fmtDetails(d) {
    if (!d) return "";
    if (typeof d === "string") { try { var j = JSON.parse(d); if (j && typeof j === "object") d = j; else return d; } catch (e) { return d; } }
    if (Array.isArray(d)) return d.join(" | ");
    return Object.keys(d).map(function (k) { return k + ": " + d[k]; }).join(" | ");
  }
  function detailsFor(o) {
    if (!o || !Object.keys(o).length) return null;
    return C("order_items", "details") === "attributes" ? o : fmtDetails(o);
  }

  /* ---------- كتابة آمنة ---------- */
  var FALLBACK = /generated|DEFAULT|column|schema cache/i;
  // إدراج مع owner_id تلقائيًا (لو الجدول بيستخدمه) وإعادة المحاولة من غيره لو الجدول مالوش العمود
  async function ins(t, payload, single) {
    var useOwner = uid && (sample[t] ? ("owner_id" in sample[t]) : (KNOWN[t] || []).indexOf("owner_id") !== -1);
    var add = function (p) { return Array.isArray(p) ? p.map(function (x) { return Object.assign({ owner_id: uid }, x); }) : Object.assign({ owner_id: uid }, p); };
    var go = function (b) { var q = db.from(t).insert(b); return single ? q.select().single() : q; };
    var r = await go(useOwner ? add(payload) : payload);
    if (r.error && useOwner && /owner_id/.test(r.error.message)) r = await go(payload);
    return r;
  }
  // تحديث أوردر: الحقول الإضافية (المتبقي/الربح/التحديث) تتشال تلقائيًا لو العمود محسوب في قاعدة البيانات
  async function updOrder(id, base, extra) {
    var r = await db.from("orders").update(Object.assign(mk("orders", base), mk("orders", extra || {}))).eq("id", id);
    if (r.error && extra && FALLBACK.test(r.error.message)) r = await db.from("orders").update(mk("orders", base)).eq("id", id);
    return r;
  }

  /* ---------- العرض ---------- */
  function render() {
    $("nav").innerHTML = '<div class="brand">أثر<small>ATHAR Orders</small></div>' +
      TABS.map(function (t) {
        return '<button class="nav-btn' + (state.tab === t[0] ? " active" : "") + '" data-action="nav" data-tab="' + t[0] + '"><span>' + t[2] + "</span><span>" + t[1] + "</span></button>";
      }).join("") + '<div class="nav-spacer"></div><button class="nav-btn" data-action="refresh"><span>🔄</span><span>تحديث</span></button>';
    var v = { dash: viewDash, orders: viewOrders, expenses: viewExpenses, products: viewProducts, materials: viewMaterials, system: viewSystem }[state.tab];
    $("content").innerHTML = v();
  }

  function inPeriod(d) {
    if (state.period === "all") return true;
    if (!d) return false;
    var x = new Date(d), now = new Date();
    if (isNaN(x)) return false;
    if (state.period === "month") return x.getMonth() === now.getMonth() && x.getFullYear() === now.getFullYear();
    return (now - x) / 864e5 <= 30;
  }
  function bars(items, f) {
    var max = Math.max.apply(null, items.map(function (i) { return i.value; }).concat([1]));
    return items.map(function (i) {
      return '<div class="bar"><span>' + esc(i.label) + '</span><div class="bt"><i style="width:' + Math.round(i.value / max * 100) + '%"></i></div><span class="bv">' + f(i.value) + "</span></div>";
    }).join("") || '<p class="muted">لا توجد بيانات</p>';
  }
  function stat(label, val, cls) { return '<div class="card stat ' + (cls || "") + '"><small>' + label + "</small><b>" + val + "</b></div>"; }
  function productsText(o) {
    return (M.items[String(o.id)] || []).map(function (it) {
      return esc(g("order_items", it, "name")) + " ×" + n(g("order_items", it, "qty"));
    }).join("، ") || "—";
  }
  function custOf(o) { return M.cust[String(g("orders", o, "customer_id"))] || {}; }
  function statusSelect(id, cur) {
    return '<select data-change="status" data-id="' + esc(id) + '" class="st-' + esc(cur) + '">' +
      STATUSES.map(function (s) { return '<option value="' + s[0] + '"' + (s[0] === cur ? " selected" : "") + ">" + s[1] + "</option>"; }).join("") + "</select>";
  }

  /* ----- لوحة التحكم ----- */
  function viewDash() {
    var os = S.orders.filter(function (o) { return inPeriod(g("orders", o, "created")); });
    var live = os.filter(function (o) { return g("orders", o, "status") !== "cancelled"; });
    var active = os.filter(function (o) { var s = g("orders", o, "status"); return s !== "cancelled" && s !== "delivered"; });
    var sum = function (arr, f) { return arr.reduce(function (a, x) { return a + n(f(x)); }, 0); };
    var sales = sum(live, function (o) { return g("orders", o, "total"); });
    var paid = sum(live, function (o) { return g("orders", o, "paid"); });
    var prod = sum(live, function (o) { return g("orders", o, "prod_cost"); });
    var waste = sum(live, function (o) { return g("orders", o, "waste"); });
    var exps = S.expenses.filter(function (e) { return inPeriod(g("expenses", e, "date")); });
    var expTotal = sum(exps, function (e) { return g("expenses", e, "amount"); });
    var profit = sales - prod - waste - expTotal;

    var byStatus = STATUSES.map(function (s) {
      return { label: s[1], value: os.filter(function (o) { return g("orders", o, "status") === s[0]; }).length };
    });
    var months = [], now = new Date();
    for (var i = 5; i >= 0; i--) {
      var d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      var key = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2);
      months.push({ key: key, label: d.toLocaleDateString("ar-EG", { month: "long" }), value: 0 });
    }
    S.orders.forEach(function (o) {
      if (g("orders", o, "status") === "cancelled") return;
      var k = String(g("orders", o, "created") || "").slice(0, 7);
      months.forEach(function (m) { if (m.key === k) m.value += n(g("orders", o, "total")); });
    });
    var byCat = CATS.map(function (c) {
      return { label: c[1], value: sum(exps.filter(function (e) { return (g("expenses", e, "category") || "other") === c[0]; }), function (e) { return g("expenses", e, "amount"); }) };
    }).filter(function (x) { return x.value > 0; });
    var low = S.materials.filter(function (m) { return n(g("materials", m, "qty")) <= n(g("materials", m, "alert")); });
    var last = S.orders.slice().sort(byDateDesc).slice(0, 6);

    return '<div class="page-head"><h2>لوحة التحكم</h2><div class="actions">' +
      '<select data-change="period"><option value="all"' + (state.period === "all" ? " selected" : "") + '>كل الوقت</option><option value="month"' + (state.period === "month" ? " selected" : "") + '>هذا الشهر</option><option value="30"' + (state.period === "30" ? " selected" : "") + '>آخر 30 يوم</option></select>' +
      '<button class="btn" data-action="new-order">+ أوردر جديد</button></div></div>' +
      '<div class="grid">' + stat("إجمالي الأوردرات", os.length) + stat("أوردرات نشطة", active.length, "gold") +
      stat("إجمالي المبيعات", money(sales)) + stat("المحصّل", money(paid), "good") + stat("المتبقي عند العملاء", money(sales - paid), sales - paid > 0 ? "bad" : "") +
      stat("تكلفة الإنتاج", money(prod)) + stat("الهالك", money(waste)) + stat("المصروفات", money(expTotal)) +
      stat("صافي الربح التقديري", money(profit), profit >= 0 ? "good" : "bad") + "</div>" +
      '<div class="cols"><div class="card"><h2>الأوردرات حسب الحالة</h2>' + bars(byStatus, String) + "</div>" +
      '<div class="card"><h2>المبيعات آخر 6 شهور</h2>' + bars(months, money) + "</div>" +
      '<div class="card"><h2>المصروفات حسب التصنيف</h2>' + bars(byCat, money) + "</div>" +
      '<div class="card"><h2>تنبيه المخزون</h2>' + (low.length ? low.map(function (m) {
        return '<p><span class="badge low">منخفض</span> ' + esc(g("materials", m, "name")) + " — " + n(g("materials", m, "qty")) + " " + esc(g("materials", m, "unit") || "") + "</p>";
      }).join("") : '<p class="muted">كل الخامات فوق حد التنبيه ✅</p>') + "</div></div>" +
      '<h2>آخر الأوردرات</h2><div class="card table-wrap"><table><thead><tr><th>رقم</th><th>العميل</th><th>المنتجات</th><th>الحالة</th><th>الإجمالي</th></tr></thead><tbody>' +
      (last.map(function (o) {
        var st = g("orders", o, "status");
        return '<tr><td>' + esc(g("orders", o, "number") || o.id) + "</td><td>" + esc(g("customers", custOf(o), "name") || "—") + "</td><td>" + productsText(o) +
          '</td><td class="st-' + esc(st) + '">' + esc(SL[st] || st) + "</td><td>" + money(g("orders", o, "total")) + "</td></tr>";
      }).join("") || '<tr><td colspan="5" class="muted">لا توجد أوردرات</td></tr>') + "</tbody></table></div>";
  }

  /* ----- الأوردرات ----- */
  function viewOrders() {
    var counts = { all: S.orders.length };
    STATUSES.forEach(function (s) { counts[s[0]] = 0; });
    S.orders.forEach(function (o) { var s = g("orders", o, "status"); counts[s] = (counts[s] || 0) + 1; });
    var chips = [["all", "الكل"]].concat(STATUSES).map(function (s) {
      return '<button class="chip' + (state.filter === s[0] ? " active" : "") + '" data-action="filter" data-st="' + s[0] + '">' + s[1] + " (" + (counts[s[0]] || 0) + ")</button>";
    }).join("");
    var q = state.q.trim().toLowerCase();
    var list = S.orders.slice().sort(byDateDesc).filter(function (o) {
      if (state.filter !== "all" && g("orders", o, "status") !== state.filter) return false;
      if (!q) return true;
      var c = custOf(o);
      var hay = [g("orders", o, "number"), g("customers", c, "name"), g("customers", c, "phone"), productsText(o)].join(" ").toLowerCase();
      return hay.indexOf(q) !== -1;
    });
    return '<div class="page-head"><h2>الأوردرات</h2><div class="actions"><input id="search" placeholder="بحث: رقم / اسم / موبايل / منتج" value="' + esc(state.q) + '" style="min-width:230px">' +
      '<button class="btn" data-action="new-order">+ أوردر جديد</button></div></div><div class="chips">' + chips + "</div>" +
      '<div class="card table-wrap"><table><thead><tr><th>رقم</th><th>العميل</th><th>المنتجات</th><th>التاريخ</th><th>الحالة</th><th>الإجمالي</th><th>المتبقي</th><th></th></tr></thead><tbody>' +
      (list.map(function (o) {
        var c = custOf(o), rem = n(g("orders", o, "total")) - n(g("orders", o, "paid"));
        return "<tr><td>" + esc(g("orders", o, "number") || o.id) + "</td><td>" + esc(g("customers", c, "name") || "—") + "<br><small>" + esc(g("customers", c, "phone") || "") + "</small></td><td>" + productsText(o) +
          "</td><td>" + fdate(g("orders", o, "created")) + "</td><td>" + statusSelect(o.id, g("orders", o, "status")) + "</td><td>" + money(g("orders", o, "total")) +
          '</td><td class="' + (rem > 0 ? "neg" : "pos") + '">' + money(rem) + '</td><td><button class="btn ghost sm" data-action="view-order" data-id="' + esc(o.id) + '">تفاصيل</button></td></tr>';
      }).join("") || '<tr><td colspan="8" class="muted">لا توجد أوردرات مطابقة</td></tr>') + "</tbody></table></div>";
  }

  /* ----- المصروفات ----- */
  function viewExpenses() {
    var list = S.expenses.slice().sort(function (a, b) { return new Date(g("expenses", b, "date") || 0) - new Date(g("expenses", a, "date") || 0); });
    var total = list.reduce(function (a, e) { return a + n(g("expenses", e, "amount")); }, 0);
    var monthTotal = list.filter(function (e) { var d = new Date(g("expenses", e, "date")), x = new Date(); return d.getMonth() === x.getMonth() && d.getFullYear() === x.getFullYear(); })
      .reduce(function (a, e) { return a + n(g("expenses", e, "amount")); }, 0);
    return '<div class="page-head"><h2>المصروفات</h2></div><div class="grid">' + stat("إجمالي المصروفات", money(total)) + stat("مصروفات الشهر", money(monthTotal), "gold") + "</div>" +
      '<form class="card form-grid" data-form="expense" style="margin-bottom:1rem"><label>الوصف<input name="desc" required></label>' +
      '<label>المبلغ<input name="amount" type="number" min="0" step="any" required></label>' +
      '<label>التصنيف<select name="category">' + CATS.map(function (c) { return '<option value="' + c[0] + '">' + c[1] + "</option>"; }).join("") + "</select></label>" +
      '<label>التاريخ<input name="date" type="date" value="' + today() + '" required></label><button class="btn" type="submit">+ تسجيل مصروف</button></form>' +
      '<div class="card table-wrap"><table><thead><tr><th>التاريخ</th><th>الوصف</th><th>التصنيف</th><th>المبلغ</th><th></th></tr></thead><tbody>' +
      (list.map(function (e) {
        return "<tr><td>" + fdate(g("expenses", e, "date")) + "</td><td>" + esc(g("expenses", e, "desc")) + "</td><td>" + esc(CL[g("expenses", e, "category")] || g("expenses", e, "category") || "—") +
          "</td><td>" + money(g("expenses", e, "amount")) + '</td><td><button class="link danger" data-action="del-expense" data-id="' + esc(e.id) + '">حذف</button></td></tr>';
      }).join("") || '<tr><td colspan="5" class="muted">لا توجد مصروفات</td></tr>') + "</tbody></table></div>";
  }

  /* ----- المنتجات ----- */
  function viewProducts() {
    return '<div class="page-head"><h2>المنتجات</h2></div>' +
      '<form class="card form-grid" data-form="product" style="margin-bottom:1rem"><label>اسم المنتج<input name="name" required placeholder="هودي / تيشيرت / مج..."></label>' +
      '<label>نوع المنتج<input name="category" list="ptypes" required></label><datalist id="ptypes">' +
      S.products.map(function (p) { return g("products", p, "category"); }).filter(function (v, i, a) { return v && a.indexOf(v) === i; })
        .map(function (v) { return '<option value="' + esc(v) + '">'; }).join("") + '</datalist><label>سعر البيع<input name="price" type="number" min="0" step="any" value="0"></label>' +
      '<label>تكلفة الإنتاج<input name="cost" type="number" min="0" step="any" value="0"></label><button class="btn" type="submit">+ إضافة منتج</button></form>' +
      '<div class="card table-wrap"><table><thead><tr><th>المنتج</th><th>التصنيف</th><th>سعر البيع</th><th>التكلفة</th><th>الربح</th><th>الحالة</th></tr></thead><tbody>' +
      (S.products.map(function (p) {
        var act = g("products", p, "active"), on = act === undefined || act === null || act !== false;
        return "<tr><td>" + esc(g("products", p, "name")) + "</td><td>" + esc(g("products", p, "category") || "—") + "</td><td>" + money(g("products", p, "price")) + "</td><td>" + money(g("products", p, "cost")) +
          "</td><td>" + money(n(g("products", p, "price")) - n(g("products", p, "cost"))) + '</td><td><button class="chip' + (on ? " active" : "") + '" data-action="toggle-product" data-id="' + esc(p.id) + '">' + (on ? "مفعّل" : "متوقف") + "</button></td></tr>";
      }).join("") || '<tr><td colspan="6" class="muted">لا توجد منتجات</td></tr>') + "</tbody></table></div>";
  }

  /* ----- الخامات ----- */
  function viewMaterials() {
    return '<div class="page-head"><h2>مخزون الخامات</h2></div>' +
      '<form class="card form-grid" data-form="material" style="margin-bottom:1rem"><label>اسم الخامة<input name="name" required></label><label>الوحدة<input name="unit" placeholder="متر / كيلو / قطعة"></label>' +
      '<label>الكمية الحالية<input name="qty" type="number" min="0" step="any" value="0"></label><label>حد التنبيه<input name="alert" type="number" min="0" step="any" value="0"></label>' +
      '<label>تكلفة الوحدة<input name="cost" type="number" min="0" step="any" value="0"></label><button class="btn" type="submit">+ إضافة خامة</button></form>' +
      '<div class="card table-wrap"><table><thead><tr><th>الخامة</th><th>الكمية</th><th>حد التنبيه</th><th>تكلفة الوحدة</th><th>الحالة</th><th></th></tr></thead><tbody>' +
      (S.materials.map(function (m) {
        var q = n(g("materials", m, "qty")), low = q <= n(g("materials", m, "alert"));
        return "<tr><td>" + esc(g("materials", m, "name")) + "</td><td>" + q + " " + esc(g("materials", m, "unit") || "") + "</td><td>" + n(g("materials", m, "alert")) + "</td><td>" + money(g("materials", m, "cost")) +
          '</td><td><span class="badge ' + (low ? "low" : "ok") + '">' + (low ? "منخفض" : "جيد") + '</span></td><td><button class="btn ghost sm" data-action="edit-qty" data-id="' + esc(m.id) + '">تعديل الكمية</button></td></tr>';
      }).join("") || '<tr><td colspan="6" class="muted">لا توجد خامات</td></tr>') + "</tbody></table></div>";
  }

  /* ----- النظام ----- */
  function viewSystem() {
    return '<div class="page-head"><h2>فحص النظام</h2><button class="btn ghost" data-action="logout">تسجيل خروج</button></div><div class="card table-wrap"><table><thead><tr><th>الجدول</th><th>عدد الصفوف</th><th>الأعمدة المكتشفة</th></tr></thead><tbody>' +
      TABLES.map(function (t) {
        return "<tr><td>" + t + "</td><td>" + (errors[t] ? '<span class="neg">خطأ: ' + esc(errors[t]) + "</span>" : S[t].length) + "</td><td><small>" + (sample[t] ? esc(Object.keys(sample[t]).join(" ، ")) : "لا توجد صفوف لاكتشاف الأعمدة") + "</small></td></tr>";
      }).join("") + '</tbody></table></div><p class="muted">لو ظهر خطأ column أو RLS عند الحفظ، انسخ الرسالة وابعتها.</p>';
  }

  /* ---------- النوافذ ---------- */
  function openModal(html) { $("modal").innerHTML = '<div class="modal-box">' + html + "</div>"; $("modal").classList.remove("hidden"); }
  function closeModal() { $("modal").classList.add("hidden"); $("modal").innerHTML = ""; if (dirty) refresh(); }

  function itemRow() {
    var prods = S.products.filter(function (p) { var a = g("products", p, "active"); return a === undefined || a === null || a !== false; });
    return '<div class="item-row"><div class="row2"><select class="i-prod"><option value="">منتج يدوي</option>' +
      prods.map(function (p) {
        return '<option value="' + esc(p.id) + '" data-name="' + esc(g("products", p, "name")) + '" data-price="' + n(g("products", p, "price")) + '" data-cost="' + n(g("products", p, "cost")) + '">' + esc(g("products", p, "name")) + "</option>";
      }).join("") + '</select><input class="i-name" placeholder="اسم المنتج" required></div>' +
      '<div class="row4"><label>الكمية<input class="i-qty" type="number" min="1" value="1"></label><label>سعر الوحدة<input class="i-price" type="number" min="0" step="any" value="0"></label>' +
      '<label>تكلفة الوحدة<input class="i-cost" type="number" min="0" step="any" value="0"></label><label>هالك (إجمالي)<input class="i-waste" type="number" min="0" step="any" value="0"></label></div>' +
      '<div class="row3"><input class="i-size" placeholder="المقاس"><input class="i-color" placeholder="اللون"><input class="i-design" placeholder="التصميم / تفاصيل"></div>' +
      '<button type="button" class="link danger" data-action="rm-item">حذف هذا المنتج</button></div>';
  }

  function openOrderForm() {
    openModal('<div class="modal-head"><h3>أوردر جديد</h3><button class="link" data-action="close">✕ إغلاق</button></div>' +
      '<form data-form="order" class="stack"><div class="row2"><label>اسم العميل<input name="cname" required></label><label>رقم الموبايل<input name="cphone" type="tel" required></label></div>' +
      '<div class="row2"><label>المحافظة<input name="cgov"></label><label>العنوان<input name="caddr"></label></div>' +
      '<div id="items">' + itemRow() + '</div><button type="button" class="btn ghost" data-action="add-item">+ إضافة منتج آخر</button>' +
      '<div class="row3"><label>الشحن<input name="shipping" type="number" min="0" step="any" value="0"></label><label>المدفوع / العربون<input name="paid" type="number" min="0" step="any" value="0"></label>' +
      '<label>الحالة<select name="status">' + STATUSES.map(function (s) { return '<option value="' + s[0] + '">' + s[1] + "</option>"; }).join("") + "</select></label></div>" +
      '<label>ملاحظات<textarea name="notes"></textarea></label><div class="sumbox"><span>الإجمالي: <span id="sum-total">0</span></span><span>المتبقي: <span id="sum-rem">0</span></span></div>' +
      '<button class="btn" type="submit">حفظ الأوردر</button></form>');
  }

  function updateSum() {
    var f = document.querySelector('form[data-form="order"]'); if (!f) return;
    var sub = 0;
    [].forEach.call(f.querySelectorAll(".item-row"), function (r) { sub += n(r.querySelector(".i-qty").value) * n(r.querySelector(".i-price").value); });
    var total = sub + n(f.elements.shipping.value);
    $("sum-total").textContent = money(total); $("sum-rem").textContent = money(total - n(f.elements.paid.value));
  }

  function viewOrder(id) {
    var o = S.orders.find(function (x) { return String(x.id) === String(id); }); if (!o) return;
    var c = custOf(o), items = M.items[String(o.id)] || [], total = n(g("orders", o, "total")), paid = n(g("orders", o, "paid"));
    openModal('<div class="modal-head"><h3>أوردر ' + esc(g("orders", o, "number") || o.id) + '</h3><button class="link" data-action="close">✕ إغلاق</button></div>' +
      '<div class="kv"><span>العميل</span><span>' + esc(g("customers", c, "name") || "—") + "</span><span>الموبايل</span><span>" + esc(g("customers", c, "phone") || "—") +
      "</span><span>العنوان</span><span>" + esc(g("customers", c, "address") || "—") + "</span><span>التاريخ</span><span>" + fdate(g("orders", o, "created")) + "</span><span>الحالة</span><span>" + statusSelect(o.id, g("orders", o, "status")) + "</span></div>" +
      '<div class="table-wrap card"><table style="min-width:420px"><thead><tr><th>المنتج</th><th>الكمية</th><th>السعر</th><th>التفاصيل</th></tr></thead><tbody>' +
      items.map(function (it) {
        var d = fmtDetails(g("order_items", it, "details"));
        return "<tr><td>" + esc(g("order_items", it, "name")) + "</td><td>" + n(g("order_items", it, "qty")) + "</td><td>" + money(g("order_items", it, "price")) + "</td><td><small>" + esc(d || "") + "</small></td></tr>";
      }).join("") + "</tbody></table></div>" +
      '<div class="kv"><span>الشحن</span><span>' + money(g("orders", o, "shipping")) + "</span><span>الإجمالي</span><span>" + money(total) + "</span><span>المدفوع</span><span>" + money(paid) +
      '</span><span>المتبقي</span><span class="' + (total - paid > 0 ? "neg" : "pos") + '">' + money(total - paid) + "</span><span>ملاحظات</span><span>" + esc(g("orders", o, "notes") || "—") + "</span></div>" +
      '<form data-form="pay" data-id="' + esc(o.id) + '" class="form-grid"><label>تحديث إجمالي المدفوع<input name="paid" type="number" min="0" step="any" value="' + paid + '"></label><button class="btn" type="submit">حفظ المدفوع</button></form>' +
      '<p><button class="link danger" data-action="del-order" data-id="' + esc(o.id) + '">حذف الأوردر نهائيًا</button></p>');
  }

  /* ---------- العمليات ---------- */
  async function saveOrder(f) {
    var btn = f.querySelector("button[type=submit]"); btn.disabled = true;
    var oid = null;
    try {
      var name = f.elements.cname.value.trim(), phone = f.elements.cphone.value.trim();
      var addr = [f.elements.cgov.value.trim(), f.elements.caddr.value.trim()].filter(Boolean).join(" - ");
      var items = [].map.call(f.querySelectorAll(".item-row"), function (r) {
        return {
          prod: r.querySelector(".i-prod").value, name: r.querySelector(".i-name").value.trim(),
          qty: n(r.querySelector(".i-qty").value) || 1, price: n(r.querySelector(".i-price").value), cost: n(r.querySelector(".i-cost").value), waste: n(r.querySelector(".i-waste").value),
          attrs: (function () { var o = {}; [["المقاس", ".i-size"], ["اللون", ".i-color"], ["التصميم", ".i-design"]].forEach(function (p) { var v = r.querySelector(p[1]).value.trim(); if (v) o[p[0]] = v; }); return o; })()
        };
      }).filter(function (i) { return i.name; });
      if (!items.length) throw new Error("أضف منتجًا واحدًا على الأقل");

      var cust = S.customers.find(function (c) { return digits(g("customers", c, "phone")) === digits(phone); }), cid;
      if (cust) cid = cust.id;
      else {
        var cr = await ins("customers", mk("customers", { name: name, phone: phone, address: addr }), true);
        if (cr.error) throw cr.error; cid = cr.data.id;
      }
      var sub = 0, prod = 0, waste = 0;
      items.forEach(function (i) { sub += i.qty * i.price; prod += i.qty * i.cost; waste += i.waste; });
      var ship = n(f.elements.shipping.value);
      var paidNow = n(f.elements.paid.value), totalNow = sub + ship;
      var base = mk("orders", {
        customer_id: cid, number: nextNumber(), status: f.elements.status.value, subtotal: sub, shipping: ship, total: totalNow,
        paid: paidNow, prod_cost: prod, waste: waste, notes: f.elements.notes.value.trim() || null
      });
      var extra = mk("orders", { remaining: totalNow - paidNow, profit: totalNow - prod - waste });
      var or = await ins("orders", Object.assign({}, base, extra), true);
      if (or.error && FALLBACK.test(or.error.message)) or = await ins("orders", base, true);
      if (or.error) throw or.error; oid = or.data.id;

      var buildItems = function (asText) {
        return items.map(function (i) {
          return mk("order_items", { order_id: oid, product_id: i.prod || null, name: i.name, qty: i.qty, price: i.price, cost: i.cost, waste: i.waste, details: asText ? (fmtDetails(i.attrs) || null) : detailsFor(i.attrs) });
        });
      };
      var ir = await ins("order_items", buildItems(false));
      if (ir.error && /attributes|json|type/i.test(ir.error.message)) ir = await ins("order_items", buildItems(true));
      if (ir.error) { await db.from("orders").delete().eq("id", oid); throw ir.error; }
      closeModal(); state.tab = "orders"; state.filter = "all"; toast("تم حفظ الأوردر ✅"); await refresh();
    } catch (e) { toast("تعذر الحفظ: " + errMsg(e), true); btn.disabled = false; }
  }

  function nextNumber() {
    var max = 1000, numeric = false, col = C("orders", "number");
    if (sample.orders && typeof sample.orders[col] === "number") numeric = true;
    S.orders.forEach(function (o) { var m = String(o[col] || "").match(/(\d+)\s*$/); if (m) max = Math.max(max, +m[1]); });
    return numeric ? max + 1 : "ATH-" + (max + 1);
  }

  async function setStatus(id, st, reopen) {
    var r = await updOrder(id, { status: st }, { updated: new Date().toISOString() });
    if (r.error) { toast("تعذر تغيير الحالة: " + errMsg(r.error), true); return; }
    toast("تم تغيير الحالة إلى: " + SL[st]);
    await refresh(); if (reopen) viewOrder(id);
  }

  async function simple(promise, okMsg, closeFirst) {
    var r = await promise;
    if (r.error) { toast("خطأ: " + errMsg(r.error), true); return false; }
    if (closeFirst) closeModal();
    toast(okMsg); await refresh(); return true;
  }

  async function onSubmit(e) {
    var f = e.target, k = f.dataset && f.dataset.form; if (!k) return;
    e.preventDefault();
    var v = function (nm) { return f.elements[nm].value.trim(); };
    if (k === "order") return saveOrder(f);
    if (k === "expense") return simple(ins("expenses", mk("expenses", { desc: v("desc"), amount: n(v("amount")), category: v("category"), date: v("date") })), "تم تسجيل المصروف ✅");
    if (k === "product") return simple(ins("products", mk("products", { name: v("name"), category: v("category") || null, price: n(v("price")), cost: n(v("cost")), active: true })), "تمت إضافة المنتج ✅");
    if (k === "material") return simple(ins("materials", mk("materials", { name: v("name"), unit: v("unit") || null, qty: n(v("qty")), alert: n(v("alert")), cost: n(v("cost")) })), "تمت إضافة الخامة ✅");
    if (k === "pay") {
      var id = f.dataset.id;
      var ord = S.orders.find(function (x) { return String(x.id) === String(id); });
      var newPaid = n(v("paid"));
      var ok = await simple(updOrder(id, { paid: newPaid }, { remaining: n(g("orders", ord, "total")) - newPaid, updated: new Date().toISOString() }), "تم تحديث المدفوع ✅");
      if (ok) viewOrder(id);
    }
  }

  async function onClick(e) {
    var el = e.target.closest("[data-action]");
    if (!el) { if (e.target === $("modal")) closeModal(); return; }
    var a = el.dataset.action, id = el.dataset.id;
    if (a === "nav") { state.tab = el.dataset.tab; render(); window.scrollTo(0, 0); }
    else if (a === "refresh") { await refresh(); toast("تم التحديث"); }
    else if (a === "logout") logout();
    else if (a === "close") closeModal();
    else if (a === "new-order") openOrderForm();
    else if (a === "add-item") { $("items").insertAdjacentHTML("beforeend", itemRow()); }
    else if (a === "rm-item") { var rows = document.querySelectorAll(".item-row"); if (rows.length > 1) { el.closest(".item-row").remove(); updateSum(); } }
    else if (a === "filter") { state.filter = el.dataset.st; render(); }
    else if (a === "view-order") viewOrder(id);
    else if (a === "del-order") {
      if (confirm("حذف الأوردر نهائيًا؟ لا يمكن التراجع.")) {
        var r1 = await db.from("order_items").delete().eq(C("order_items", "order_id"), id);
        if (r1.error) { toast("خطأ: " + errMsg(r1.error), true); return; }
        await simple(db.from("orders").delete().eq("id", id), "تم حذف الأوردر", true);
      }
    }
    else if (a === "del-expense") { if (confirm("حذف المصروف؟")) simple(db.from("expenses").delete().eq("id", id), "تم الحذف"); }
    else if (a === "toggle-product") {
      var p = S.products.find(function (x) { return String(x.id) === String(id); }), act = g("products", p, "active");
      simple(db.from("products").update(mk("products", { active: act === false })).eq("id", id), "تم تحديث حالة المنتج");
    }
    else if (a === "edit-qty") {
      var m = S.materials.find(function (x) { return String(x.id) === String(id); });
      var val = prompt("الكمية الجديدة لـ " + g("materials", m, "name"), n(g("materials", m, "qty")));
      if (val !== null && val.trim() !== "" && !isNaN(Number(val))) simple(db.from("materials").update(mk("materials", { qty: Number(val) })).eq("id", id), "تم تحديث الكمية");
    }
  }

  function onChange(e) {
    var el = e.target, c = el.dataset && el.dataset.change;
    if (c === "status") { setStatus(el.dataset.id, el.value, !$("modal").classList.contains("hidden")); return; }
    if (c === "period") { state.period = el.value; render(); return; }
    if (el.classList.contains("i-prod")) {
      var opt = el.options[el.selectedIndex], row = el.closest(".item-row");
      if (opt.value) {
        row.querySelector(".i-name").value = opt.dataset.name;
        row.querySelector(".i-price").value = opt.dataset.price; row.querySelector(".i-cost").value = opt.dataset.cost;
      }
      updateSum();
    }
  }

  function onInput(e) {
    if (e.target.id === "search") {
      state.q = e.target.value; var pos = e.target.selectionStart;
      render(); var s = $("search"); s.focus(); s.setSelectionRange(pos, pos); return;
    }
    if (e.target.closest && e.target.closest('form[data-form="order"]')) updateSum();
  }

  /* ---------- البداية ---------- */
  async function init() {
    try { connect(); } catch (err) { $("fatal").textContent = err.message; return; }
    $("loginForm").addEventListener("submit", onLogin);
    document.addEventListener("submit", onSubmit);
    document.addEventListener("click", onClick);
    document.addEventListener("change", onChange);
    document.addEventListener("input", onInput);
    document.addEventListener("focusout", function () {
      setTimeout(function () { if (dirty && canRerender()) { dirty = false; render(); } }, 300);
    });
    var s = await db.auth.getSession();
    if (s.data && s.data.session) await enterApp(); else show("login");
    db.auth.onAuthStateChange(function (ev) { if (ev === "SIGNED_OUT") show("login"); });
  }
  document.addEventListener("DOMContentLoaded", init);
})();
