/* КБ Коктейли — логика приложения */
(function () {
  'use strict';

  const STORAGE_KEY = 'kb-cocktails-v1';
  const MAX_PEOPLE = 50;
  const MAX_SERVINGS = 10;
  const FILTER_IDS = ['all', 'strong', 'medium', 'light', 'sweet', 'sour', 'bitter', 'fresh'];
  const SORT_IDS = ['popular', 'cheap', 'pricey', 'strong', 'light', 'name'];

  const state = {
    people: 4,
    servings: 1,
    selected: [],
    have: [],
    query: '',
    filter: 'all',
    sort: 'popular'
  };

  let openId = null;
  let lastFocus = null;
  let toastTimer = null;
  let overlayTimer = null;

  /* ── DOM ─────────────────────────────────────────────────── */
  const $ = (sel, root = document) => root.querySelector(sel);
  const grid = $('#grid');
  const empty = $('#empty');
  const searchInput = $('#searchInput');
  const sortSelect = $('#sortSelect');
  const chips = $('#chips');
  const plan = $('#plan');
  const planOverlay = $('#planOverlay');
  const planClose = $('#planClose');
  const planCount = $('#planCount');
  const peopleValue = $('#peopleValue');
  const presets = $('#presets');
  const totals = $('#totals');
  const picked = $('#picked');
  const shop = $('#shop');
  const planActions = $('#planActions');
  const mobileBar = $('#mobileBar');
  const mbCount = $('#mbCount');
  const mbTotal = $('#mbTotal');
  const detailModal = $('#detailModal');
  const detailBody = $('#detailBody');
  const infoModal = $('#infoModal');
  const toastEl = $('#toast');

  /* ── Утилиты ─────────────────────────────────────────────── */
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

  function plural(n, one, few, many) {
    const a = Math.abs(n) % 100;
    const b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  }

  function rub(n) {
    return Math.round(n).toLocaleString('ru-RU') + ' ₽';
  }

  function num(n) {
    return (Math.round(n * 100) / 100).toString().replace('.', ',');
  }

  const FRACTIONS = { 0.25: '¼', 0.5: '½', 0.75: '¾', 0.33: '⅓', 0.67: '⅔' };

  function fmtQty(n) {
    const whole = Math.floor(n + 1e-9);
    const rest = Math.round((n - whole) * 100) / 100;
    if (rest === 0) return String(whole);
    if (FRACTIONS[rest]) return (whole ? whole : '') + FRACTIONS[rest];
    return num(n);
  }

  function fmtAmount(amount, unit) {
    if (unit === 'мл') return amount >= 1000 ? num(amount / 1000) + ' л' : Math.round(amount) + ' мл';
    if (unit === 'г') return amount >= 1000 ? num(amount / 1000) + ' кг' : Math.round(amount) + ' г';
    return fmtQty(amount) + ' ' + unit;
  }

  function fmtVolume(ml) {
    return ml >= 1000 ? num(ml / 1000) + ' л' : Math.round(ml) + ' мл';
  }

  function byId(id) {
    return COCKTAILS.find(c => c.id === id) || null;
  }

  function ingredientCost(id, amount) {
    const ing = CATALOG[id];
    return (ing.price * amount) / ing.pack;
  }

  function cocktailCost(c) {
    return c.recipe.reduce((sum, [id, amt]) => sum + ingredientCost(id, amt), 0);
  }

  function cocktailVolume(c) {
    return c.recipe.reduce((sum, [id, amt]) => {
      const ing = CATALOG[id];
      if (ing.home) return sum;
      if (ing.unit === 'мл') return sum + amt;
      if (ing.unit === 'шт') return sum + amt * (ing.mlPerUnit || 0);
      return sum;
    }, 0);
  }

  function cocktailAbv(c) {
    let alcohol = 0;
    let volume = 0;
    c.recipe.forEach(([id, amt]) => {
      const ing = CATALOG[id];
      if (ing.home) return;
      let ml = 0;
      if (ing.unit === 'мл') ml = amt;
      else if (ing.unit === 'шт') ml = amt * (ing.mlPerUnit || 0);
      volume += ml;
      if (ing.abv) alcohol += (ml * ing.abv) / 100;
    });
    return volume ? (alcohol / volume) * 100 : 0;
  }

  function strengthOf(abv) {
    if (abv >= 18) return { key: 'strong', label: 'Крепкий' };
    if (abv >= 8) return { key: 'medium', label: 'Средний' };
    return { key: 'light', label: 'Лёгкий' };
  }

  function packsNeeded(need, ing) {
    return Math.max(1, Math.ceil(need / ing.pack - 1e-9));
  }

  function packsText(row) {
    const ing = row.ing;
    const word = ing.packForms
      ? plural(row.packs, ing.packForms[0], ing.packForms[1], ing.packForms[2])
      : (row.packs === 1 ? ing.packName : ing.packMany);
    if (ing.unit === 'мл' && ing.sizeLabel) return `${row.packs} ${word} × ${ing.sizeLabel}`;
    return `${row.packs} ${word}`;
  }

  function capacity(c) {
    const limits = c.recipe
      .filter(([id]) => CATALOG[id].abv > 0)
      .map(([id, amt]) => ({ id, n: Math.floor(CATALOG[id].pack / amt) }));
    if (!limits.length) return null;
    const n = Math.min.apply(null, limits.map(l => l.n));
    const limiting = limits.find(l => l.n === n);
    return { n, count: limits.length, limiting: CATALOG[limiting.id].name };
  }

  function capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  /* ── Состояние ───────────────────────────────────────────── */
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (Number.isFinite(saved.people)) state.people = clamp(Math.round(saved.people), 1, MAX_PEOPLE);
      if (Number.isFinite(saved.servings)) state.servings = clamp(Math.round(saved.servings), 1, MAX_SERVINGS);
      if (Array.isArray(saved.selected)) {
        state.selected = [...new Set(saved.selected.filter(id => byId(id)))];
      }
      if (Array.isArray(saved.have)) state.have = [...new Set(saved.have.filter(id => CATALOG[id]))];
      if (typeof saved.query === 'string') state.query = saved.query;
      if (FILTER_IDS.includes(saved.filter)) state.filter = saved.filter;
      if (SORT_IDS.includes(saved.sort)) state.sort = saved.sort;
    } catch (err) { /* приватный режим — просто игнорируем */ }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        people: state.people,
        servings: state.servings,
        selected: state.selected,
        have: state.have,
        query: state.query,
        filter: state.filter,
        sort: state.sort
      }));
    } catch (err) { /* ignore */ }
  }

  /* ── Фильтрация и сортировка ─────────────────────────────── */
  function matchesFilter(c) {
    if (state.filter !== 'all') {
      if (['strong', 'medium', 'light'].includes(state.filter)) {
        if (strengthOf(cocktailAbv(c)).key !== state.filter) return false;
      } else if (!c.tags.includes(state.filter)) {
        return false;
      }
    }
    const q = state.query.trim().toLowerCase();
    if (q) {
      const haystack = [
        c.name,
        c.desc,
        c.glass,
        c.tags.join(' '),
        c.recipe.map(([id]) => CATALOG[id].name).join(' ')
      ].join(' ').toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  }

  function visibleCocktails() {
    const list = COCKTAILS.filter(matchesFilter);
    const withMeta = list.map(c => ({ c, abv: cocktailAbv(c), cost: cocktailCost(c) }));
    switch (state.sort) {
      case 'cheap': withMeta.sort((a, b) => a.cost - b.cost); break;
      case 'pricey': withMeta.sort((a, b) => b.cost - a.cost); break;
      case 'strong': withMeta.sort((a, b) => b.abv - a.abv); break;
      case 'light': withMeta.sort((a, b) => a.abv - b.abv); break;
      case 'name': withMeta.sort((a, b) => a.c.name.localeCompare(b.c.name, 'ru')); break;
      default: break;
    }
    return withMeta.map(x => x.c);
  }

  /* ── План ────────────────────────────────────────────────── */
  function buildPlan() {
    const people = state.people;
    const servings = state.servings;
    const portions = people * servings;
    const totalsMap = new Map();
    let volumeMl = 0;

    state.selected.forEach(id => {
      const c = byId(id);
      if (!c) return;
      volumeMl += cocktailVolume(c) * portions;
      c.recipe.forEach(([iid, amt]) => {
        const ing = CATALOG[iid];
        if (ing.home) return;
        totalsMap.set(iid, (totalsMap.get(iid) || 0) + amt * portions);
      });
    });

    const rows = [];
    let buyTotal = 0;
    let haveTotal = 0;

    totalsMap.forEach((need, id) => {
      const ing = CATALOG[id];
      const packs = packsNeeded(need, ing);
      const cost = packs * ing.price;
      const have = state.have.includes(id);
      if (have) haveTotal += cost;
      else buyTotal += cost;
      rows.push({ id, ing, need, packs, cost, have });
    });

    rows.sort((a, b) => {
      const ca = CATEGORY_ORDER.indexOf(a.ing.category);
      const cb = CATEGORY_ORDER.indexOf(b.ing.category);
      if (ca !== cb) return ca - cb;
      return a.ing.name.localeCompare(b.ing.name, 'ru');
    });

    return {
      rows,
      buyTotal,
      haveTotal,
      volumeMl,
      drinks: state.selected.length * portions,
      people,
      servings,
      portions
    };
  }

  /* ── Рендер карточек ─────────────────────────────────────── */
  function cardHTML(c) {
    const abv = cocktailAbv(c);
    const strength = strengthOf(abv);
    const cap = capacity(c);
    const selected = state.selected.includes(c.id);
    const tags = c.tags.slice(0, 2).map(t => `<span>${capitalize(t)}</span>`).join('');
    const volume = Math.round(cocktailVolume(c) / 10) * 10;

    return `<article class="card${selected ? ' is-selected' : ''}">
      <button class="card__open" type="button" data-open="${c.id}"
        aria-label="${c.name}: открыть рецепт"
        title="${cap ? `Хватит на ${cap.n} порций, если взять по бутылке каждого алкоголя` : 'Открыть рецепт'}"></button>
      <div class="card__head">
        <span class="card__emoji" aria-hidden="true">${c.emoji}</span>
        <span class="badge badge--${strength.key}">${strength.label} · ${Math.round(abv)}%</span>
      </div>
      <h3 class="card__title">${c.name}</h3>
      <p class="card__desc">${c.desc}</p>
      <div class="card__meta" title="Объём напитка без льда">${c.glass} · ≈ ${volume} мл / порция</div>
      <div class="card__tags">${tags}</div>
      <div class="card__foot">
        <div>
          <div class="card__price">${rub(cocktailCost(c))}<span> / порция</span></div>
          <div class="card__serve">🍾 Хватит на ${cap ? cap.n : 0} ${plural(cap ? cap.n : 0, 'порцию', 'порции', 'порций')}</div>
        </div>
        <button class="add-btn${selected ? ' is-on' : ''}" type="button" data-add="${c.id}"
          aria-pressed="${selected}">${selected ? 'В плане ✓' : 'В план'}</button>
      </div>
    </article>`;
  }

  function renderGrid() {
    const list = visibleCocktails();
    grid.innerHTML = list.map(cardHTML).join('');
    grid.hidden = list.length === 0;
    empty.hidden = list.length > 0;
    chips.querySelectorAll('.chip').forEach(chip => {
      chip.classList.toggle('is-active', chip.dataset.filter === state.filter);
    });
  }

  /* ── Рендер плана ────────────────────────────────────────── */
  function renderPlan() {
    const data = buildPlan();
    const hasItems = state.selected.length > 0;

    peopleValue.textContent = state.people;
    document.querySelectorAll('[data-people-value]').forEach(el => { el.textContent = state.people; });
    document.querySelectorAll('[data-servings-value]').forEach(el => { el.textContent = state.servings; });
    document.querySelectorAll('[data-people-summary]').forEach(el => {
      el.textContent = `${state.people} ${plural(state.people, 'гость', 'гостя', 'гостей')} · по ${state.servings} ${plural(state.servings, 'порции', 'порции', 'порций')} каждого`;
    });
    planCount.textContent = state.selected.length;
    presets.querySelectorAll('button').forEach(btn => {
      btn.classList.toggle('is-active', Number(btn.dataset.preset) === state.people);
    });

    totals.hidden = !hasItems;
    picked.hidden = !hasItems;
    planActions.hidden = !hasItems;

    if (!hasItems) {
      totals.innerHTML = '';
      picked.innerHTML = '';
      shop.innerHTML = `<div class="plan-empty">
        <div class="plan-empty__emoji" aria-hidden="true">🛒</div>
        <h3>Пока пусто</h3>
        <p>Нажмите «В план» на карточке — соберём список покупок и посчитаем чек.</p>
      </div>`;
      return;
    }

    const perPerson = data.buyTotal / state.people;
    totals.innerHTML = `
      <div class="totals__main">
        <span class="totals__label">Купить в «КБ»</span>
        <span class="totals__sum">${rub(data.buyTotal)}</span>
      </div>
      <div class="totals__row"><span>≈ на человека</span><b>${rub(perPerson)}</b></div>
      <div class="totals__row"><span>Порций · объём</span><b>${data.drinks} · ${fmtVolume(data.volumeMl)}</b></div>
      ${data.haveTotal ? `<div class="totals__row"><span>Уже есть дома</span><b class="minus">−${rub(data.haveTotal)}</b></div>` : ''}
      <p class="totals__hint">${data.people} ${plural(data.people, 'гость', 'гостя', 'гостей')} × ${data.servings} ${plural(data.servings, 'порция', 'порции', 'порций')} каждого коктейля. В чеке — целые бутылки, остатки останутся.</p>`;

    picked.innerHTML = state.selected.map(id => {
      const c = byId(id);
      return `<div class="pick-chip">
        <span>${c.emoji} ${c.name}</span><i>×${data.portions}</i>
        <button type="button" data-remove="${c.id}" aria-label="Убрать ${c.name}">✕</button>
      </div>`;
    }).join('');

    let currentCat = '';
    let rowsHTML = '';
    data.rows.forEach(row => {
      if (row.ing.category !== currentCat) {
        currentCat = row.ing.category;
        rowsHTML += `<div class="shop__cat">${currentCat}</div>`;
      }
      rowsHTML += `<label class="shop-row${row.have ? ' is-have' : ''}">
        <input type="checkbox" data-have="${row.id}" ${row.have ? 'checked' : ''}>
        <span class="shop-row__box" aria-hidden="true"></span>
        <span>
          <span class="shop-row__name">${row.ing.name}</span>
          <span class="shop-row__sub">нужно ${fmtAmount(row.need, row.ing.unit)} · купить ${packsText(row)}</span>
        </span>
        <span class="shop-row__price">${rub(row.cost)}</span>
      </label>`;
    });
    rowsHTML += `<p class="shop__note">Отметьте галочкой то, что уже есть дома, — вычтем из суммы. Лёд, соль и перец считаем домашними.</p>`;
    shop.innerHTML = rowsHTML;
  }

  function renderMobileBar() {
    if (!mobileBar) return;
    const data = buildPlan();
    if (!state.selected.length) {
      mbCount.textContent = 'План пуст';
      mbTotal.textContent = '0 ₽';
      return;
    }
    mbCount.textContent = `${state.selected.length} ${plural(state.selected.length, 'коктейль', 'коктейля', 'коктейлей')} · ${data.people} ${plural(data.people, 'гость', 'гостя', 'гостей')} · ${data.drinks} ${plural(data.drinks, 'порция', 'порции', 'порций')}`;
    mbTotal.textContent = rub(data.buyTotal);
  }

  /* ── Детали коктейля ─────────────────────────────────────── */
  function detailHTML(c) {
    const people = state.people;
    const servings = state.servings;
    const portions = people * servings;
    const abv = cocktailAbv(c);
    const strength = strengthOf(abv);
    const cap = capacity(c);
    const capPeople = cap ? Math.floor(cap.n / servings) : 0;
    const selected = state.selected.includes(c.id);

    let exact = 0;
    let store = 0;
    const recipeRows = c.recipe.map(([id, amt]) => {
      const ing = CATALOG[id];
      const need = amt * portions;
      const cost = ingredientCost(id, need);
      exact += cost;
      if (!ing.home) store += packsNeeded(need, ing) * ing.price;
      const amountText = ing.freeNote ? 'по вкусу' : fmtAmount(need, ing.unit);
      const priceText = ing.home ? 'дома' : `≈ ${rub(cost)}`;
      return `<li>
        <span class="recipe__name">${ing.name}${ing.home ? '<small>домашний ингредиент</small>' : ''}</span>
        <span class="recipe__amount">${amountText}<small>${priceText}</small></span>
      </li>`;
    }).join('');

    const volume = cocktailVolume(c) * portions;
    const servingVolume = Math.round(cocktailVolume(c) / 10) * 10;
    const perServing = exact / portions;

    return `<div class="detail">
      <div class="detail__head">
        <div class="detail__emoji" aria-hidden="true">${c.emoji}</div>
        <div class="detail__headtext">
          <h2 id="detailTitle">${c.name}</h2>
          <p>${c.desc}</p>
          <div class="detail__badges">
            <span class="badge badge--${strength.key}">${strength.label} · ${Math.round(abv)}%</span>
            <span class="badge">${c.glass}</span>
            <span class="badge">≈ ${Math.round(cocktailVolume(c) / 10) * 10} мл / порция</span>
          </div>
        </div>
      </div>

      <div class="detail__body">
        <div class="detail__cols">
          <div>
            <div class="detail__section-title">
              <div>
                <h3>Ингредиенты на ${portions} ${plural(portions, 'порцию', 'порции', 'порций')}</h3>
                <span class="detail__sub">${people} ${plural(people, 'гость', 'гостя', 'гостей')} × ${servings} ${plural(servings, 'порция', 'порции', 'порций')}</span>
              </div>
            </div>
            <div class="detail__controls">
              <div class="ctrl">
                <span>Гостей</span>
                <div class="stepper stepper--sm">
                  <button type="button" data-step="-1" aria-label="Меньше гостей">−</button>
                  <b>${people}</b>
                  <button type="button" data-step="1" aria-label="Больше гостей">+</button>
                </div>
              </div>
              <div class="ctrl">
                <span>Порций на гостя</span>
                <div class="stepper stepper--sm">
                  <button type="button" data-servings-step="-1" aria-label="Меньше порций на гостя">−</button>
                  <b>${servings}</b>
                  <button type="button" data-servings-step="1" aria-label="Больше порций на гостя">+</button>
                </div>
              </div>
            </div>
            <ul class="recipe">${recipeRows}</ul>
          </div>

          <div class="calc-card">
            <div class="calc-card__total">
              <span>По ингредиентам: ${portions} ${plural(portions, 'порция', 'порции', 'порций')}</span>
              <b>${rub(exact)}</b>
            </div>
            <div class="calc-card__row"><span>Чек с целыми бутылками</span><b>${rub(store)}</b></div>
            <div class="calc-card__row"><span>Одна порция</span><b>${rub(perServing)} · ${fmtVolume(servingVolume)}</b></div>
            <div class="calc-card__row"><span>Объём всех порций</span><b>${fmtVolume(volume)}</b></div>
            <p class="calc-card__hint">${people} ${plural(people, 'гость', 'гостя', 'гостей')} × ${servings} ${plural(servings, 'порция', 'порции', 'порций')}. Чек считаем за целые бутылки — остатки останутся.</p>
            ${cap ? `<div class="calc-card__serve">
              <span class="cap">🍾 Хватит на ${cap.n} ${plural(cap.n, 'порцию', 'порции', 'порций')}${servings > 1 ? ` · ≈ ${capPeople} ${plural(capPeople, 'гость', 'гостя', 'гостей')}` : ''}</span><br>
              ${cap.count > 1
                ? `Если взять по бутылке каждого алкоголя. Ограничивает: ${cap.limiting}.`
                : `Из одной бутылки. Ограничивает: ${cap.limiting}.`}
            </div>` : ''}
          </div>
        </div>

        <div>
          <div class="detail__section-title"><h3>Приготовление</h3></div>
          <ol class="steps">${c.steps.map(step => `<li>${step}</li>`).join('')}</ol>
        </div>

        <div class="tip"><span class="tip__icon" aria-hidden="true">💡</span><span><b>Совет.</b> ${c.tip}</span></div>
      </div>

      <div class="detail__actions">
        <button class="btn ${selected ? 'btn--outline' : 'btn--red'}" type="button" data-add="${c.id}">
          ${selected ? 'Убрать из плана' : 'Добавить в план'}
        </button>
      </div>
    </div>`;
  }

  function renderDetail(id) {
    const c = byId(id);
    if (!c) return;
    const card = detailModal.querySelector('.modal__card');
    const scroll = card ? card.scrollTop : 0;
    detailBody.innerHTML = detailHTML(c);
    if (card) card.scrollTop = scroll;
  }

  /* ── Модалки и шторка ────────────────────────────────────── */
  function syncScrollLock() {
    const modalOpen = !!document.querySelector('.modal.is-open');
    const planOpen = plan.classList.contains('is-open') && window.matchMedia('(max-width: 1080px)').matches;
    document.body.classList.toggle('modal-open', modalOpen || planOpen);
  }

  function openModal(modal) {
    if (!modal || modal.classList.contains('is-open')) return;
    lastFocus = document.activeElement;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    syncScrollLock();
    const closeBtn = modal.querySelector('.modal__close');
    if (closeBtn) setTimeout(() => closeBtn.focus({ preventScroll: true }), 40);
  }

  function closeModal(modal) {
    if (!modal) return;
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    if (modal === detailModal) openId = null;
    syncScrollLock();
    if (lastFocus && document.contains(lastFocus)) {
      lastFocus.focus({ preventScroll: true });
      lastFocus = null;
    }
  }

  function openDetail(id) {
    const c = byId(id);
    if (!c) return;
    openId = id;
    renderDetail(id);
    openModal(detailModal);
  }

  function syncPlanInert() {
    const isMobile = window.matchMedia('(max-width: 1080px)').matches;
    plan.inert = isMobile && !plan.classList.contains('is-open');
  }

  function openPlan() {
    plan.classList.add('is-open');
    if (planOverlay) {
      clearTimeout(overlayTimer);
      planOverlay.hidden = false;
      requestAnimationFrame(() => planOverlay.classList.add('is-open'));
    }
    syncScrollLock();
    syncPlanInert();
    if (planClose) setTimeout(() => planClose.focus({ preventScroll: true }), 60);
  }

  function closePlan() {
    plan.classList.remove('is-open');
    if (planOverlay) {
      planOverlay.classList.remove('is-open');
      overlayTimer = setTimeout(() => { planOverlay.hidden = true; }, 240);
    }
    syncScrollLock();
    syncPlanInert();
    if (window.matchMedia('(max-width: 1080px)').matches) {
      const opener = document.getElementById('openPlan');
      if (opener) opener.focus({ preventScroll: true });
    }
  }

  function toast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), 2100);
  }

  /* ── Действия ────────────────────────────────────────────── */
  function toggleSelected(id) {
    const c = byId(id);
    if (!c) return;
    const index = state.selected.indexOf(id);
    if (index >= 0) {
      state.selected.splice(index, 1);
      toast(`${c.name} убран из плана`);
    } else {
      state.selected.push(id);
      toast(`${c.name} — в плане`);
    }
    saveState();
    renderAll();
  }

  function setPeople(value) {
    state.people = clamp(Math.round(value), 1, MAX_PEOPLE);
    saveState();
    renderAll();
  }

  function setServings(value) {
    state.servings = clamp(Math.round(value), 1, MAX_SERVINGS);
    saveState();
    renderAll();
  }

  function toggleHave(id, checked) {
    const index = state.have.indexOf(id);
    if (checked && index < 0) state.have.push(id);
    if (!checked && index >= 0) state.have.splice(index, 1);
    saveState();
    renderPlan();
    renderMobileBar();
  }

  function resetFilters() {
    state.query = '';
    state.filter = 'all';
    state.sort = 'popular';
    searchInput.value = '';
    sortSelect.value = 'popular';
    saveState();
    renderGrid();
  }

  function copyList() {
    if (!state.selected.length) {
      toast('Сначала выберите коктейли');
      return;
    }
    const data = buildPlan();
    const lines = [];
    lines.push('Список покупок · КБ Коктейли');
    lines.push(`Гостей: ${state.people} · порций на гостя: ${state.servings} · коктейлей: ${state.selected.length} · всего порций: ${data.drinks}`);
    lines.push('');
    let cat = '';
    data.rows.forEach(row => {
      if (row.ing.category !== cat) {
        cat = row.ing.category;
        lines.push(`— ${cat} —`);
      }
      lines.push(`${row.have ? '✓' : '•'} ${row.ing.name}: нужно ${fmtAmount(row.need, row.ing.unit)}, купить ${packsText(row)} — ${rub(row.cost)}${row.have ? ' (есть дома)' : ''}`);
    });
    lines.push('');
    lines.push(`Итого к покупке: ${rub(data.buyTotal)} (~${rub(data.buyTotal / state.people)} на человека)`);
    if (data.haveTotal) lines.push(`Уже есть дома: ${rub(data.haveTotal)}`);
    lines.push('');
    lines.push('Цены — ориентир по «Красному & Белому». 18+');

    const text = lines.join('\n');
    const done = () => toast('Список скопирован');

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
      done();
    } catch (err) {
      toast('Не удалось скопировать');
    }
    document.body.removeChild(area);
  }

  function renderAll() {
    renderGrid();
    renderPlan();
    renderMobileBar();
    if (openId) renderDetail(openId);
  }

  /* ── События ─────────────────────────────────────────────── */
  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    saveState();
    renderGrid();
  });

  sortSelect.addEventListener('change', () => {
    state.sort = sortSelect.value;
    saveState();
    renderGrid();
  });

  chips.addEventListener('click', (event) => {
    const chip = event.target.closest('.chip');
    if (!chip) return;
    state.filter = chip.dataset.filter;
    saveState();
    renderGrid();
  });

  document.addEventListener('click', (event) => {
    const addBtn = event.target.closest('[data-add]');
    if (addBtn) {
      event.preventDefault();
      toggleSelected(addBtn.dataset.add);
      return;
    }

    const stepBtn = event.target.closest('[data-step]');
    if (stepBtn) {
      setPeople(state.people + Number(stepBtn.dataset.step));
      return;
    }

    const servingsBtn = event.target.closest('[data-servings-step]');
    if (servingsBtn) {
      setServings(state.servings + Number(servingsBtn.dataset.servingsStep));
      return;
    }

    const presetBtn = event.target.closest('[data-preset]');
    if (presetBtn) {
      setPeople(Number(presetBtn.dataset.preset));
      return;
    }

    const removeBtn = event.target.closest('[data-remove]');
    if (removeBtn) {
      toggleSelected(removeBtn.dataset.remove);
      return;
    }

    const openBtn = event.target.closest('[data-open]');
    if (openBtn) {
      openDetail(openBtn.dataset.open);
      return;
    }

    const closeEl = event.target.closest('[data-close]');
    if (closeEl) {
      const modal = closeEl.closest('.modal');
      if (modal) closeModal(modal);
      return;
    }
  });

  document.addEventListener('change', (event) => {
    const box = event.target.closest('[data-have]');
    if (box) toggleHave(box.dataset.have, box.checked);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      const openModalEl = document.querySelector('.modal.is-open');
      if (openModalEl) {
        closeModal(openModalEl);
        return;
      }
      if (plan.classList.contains('is-open')) closePlan();
      return;
    }
    if (event.key === '/' && document.activeElement !== searchInput) {
      event.preventDefault();
      searchInput.focus();
    }
  });

  $('#randomBtn').addEventListener('click', () => {
    const pool = visibleCocktails();
    if (!pool.length) {
      toast('Под этот фильтр коктейлей нет');
      return;
    }
    const pick = pool[Math.floor(Math.random() * pool.length)];
    openDetail(pick.id);
  });

  $('#resetBtn').addEventListener('click', resetFilters);
  $('#infoBtn').addEventListener('click', () => openModal(infoModal));
  $('#copyBtn').addEventListener('click', copyList);
  $('#printBtn').addEventListener('click', () => window.print());

  $('#clearBtn').addEventListener('click', () => {
    if (!state.selected.length) return;
    if (window.confirm('Убрать все коктейли из плана?')) {
      state.selected = [];
      saveState();
      renderAll();
      toast('План очищен');
    }
  });

  const openPlanBtn = $('#openPlan');
  if (openPlanBtn) openPlanBtn.addEventListener('click', openPlan);
  if (planClose) planClose.addEventListener('click', closePlan);
  if (planOverlay) planOverlay.addEventListener('click', closePlan);

  window.addEventListener('resize', () => {
    if (window.innerWidth > 1080 && plan.classList.contains('is-open')) closePlan();
    syncPlanInert();
  });

  /* ── Старт ───────────────────────────────────────────────── */
  loadState();
  searchInput.value = state.query;
  sortSelect.value = state.sort;
  chips.querySelectorAll('.chip').forEach(chip => {
    chip.classList.toggle('is-active', chip.dataset.filter === state.filter);
  });
  syncPlanInert();
  renderAll();
})();
