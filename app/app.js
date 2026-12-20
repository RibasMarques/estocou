/* Estocou — estoque para lojas de moda (roupas, calçados e acessórios), com leitura de código de barras.
 * Os dados ficam salvos no próprio aparelho (IndexedDB). Use "Mais > Backup" para copiar.
 */
'use strict';

// ---------- Utilidades ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const num = (v) => { const n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? 0 : n; };
const int = (v) => Math.max(0, parseInt(v, 10) || 0);
const normCode = (c) => String(c || '').replace(/\s+/g, '').trim();
const fmtDate = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const initials = (s) => (s || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

const SIZES = ['PP', 'P', 'M', 'G', 'GG', 'XG', 'XGG', 'G1', 'G2', 'G3', '34', '36', '38', '40', '42', '44', '46', '48', '50', 'Único'];
const SIZES_CALCADO = ['33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44'];
const SIZES_ACESSORIO = ['Único', 'P', 'M', 'G'];
const TIPOS_PECA = { roupa: 'Roupa', calcado: 'Calçado', acessorio: 'Acessório' };
const sizesDoTipo = (t) => (t === 'calcado' ? SIZES_CALCADO : t === 'acessorio' ? SIZES_ACESSORIO : SIZES);
// Adivinha o tipo pela categoria (só sugestão; a loja pode trocar)
function tipoPorCategoria(cat) {
  const c = String(cat || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (/(sapat|tenis|sandal|rasteir|chinel|bota|scarpin|mocassim|tamanc|calcad|mule|salto|anabela|oxford|slide)/.test(c)) return 'calcado';
  if (/(bolsa|cinto|colar|brinc|pulseir|anel|bijou|biju|oculos|chapeu|bone|lenco|echarpe|carteir|necessaire|acessori|relogio|tiara|presilh|mochila)/.test(c)) return 'acessorio';
  return '';
}
// Ordem dos tamanhos: letras (PP…G3), depois números em ordem crescente, depois o resto
function cmpTam(a, b) {
  const L = ['PP', 'P', 'M', 'G', 'GG', 'XG', 'XGG', 'G1', 'G2', 'G3'];
  const k = (x) => { const u = String(x).toUpperCase(); const i = L.indexOf(u); if (i > -1) return [0, i]; if (/^\d+([.,]\d+)?$/.test(u)) return [1, parseFloat(u.replace(',', '.'))]; return [2, 0]; };
  const ka = k(a), kb = k(b);
  return ka[0] - kb[0] || ka[1] - kb[1] || String(a).localeCompare(String(b));
}
const COLORS = {
  preto: '#111', branco: '#fff', 'off white': '#f4efe6', cinza: '#9a9a9a', 'cinza mescla': '#b5b5b5', grafite: '#4a4a4a',
  azul: '#2a5bd7', 'azul marinho': '#1c2a4d', 'azul claro': '#9cc3f0', jeans: '#4d6a92', verde: '#2f8a4c', 'verde militar': '#4b5320',
  'verde água': '#7fd1c1', vermelho: '#c62828', vinho: '#6d1a2c', bordô: '#6d1a2c', rosa: '#f09ab8', 'rosa claro': '#f8cfdc', pink: '#e91e8c',
  lilás: '#b79ad6', roxo: '#6a3d9a', amarelo: '#f5c518', mostarda: '#c99a1b', laranja: '#ef7d22', terracota: '#b5552f', marrom: '#6b4226',
  caramelo: '#b7763b', bege: '#d8c3a5', nude: '#e3bc9a', creme: '#f3e7c9', dourado: '#c9a227', prata: '#c0c0c0', estampado: 'linear-gradient(135deg,#e91e8c,#f5c518,#2a5bd7)',
};
const colorHex = (name) => COLORS[(name || '').trim().toLowerCase()] || '#ddd';
const swatch = (name) => `<span class="swatch" style="background:${colorHex(name)}"></span>`;

// ---------- Armazenamento (IndexedDB) ----------
const DB_NAME = 'estocou';
const blank = () => ({ version: 1, currentBrandId: null, brands: [], products: [], variants: [], moves: [], customers: [], sales: [], condicionais: [], cart: null });
let S = blank();

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function loadState() {
  try {
    const db = await idb();
    const data = await new Promise((res, rej) => {
      const q = db.transaction('kv').objectStore('kv').get('state');
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
    if (data) S = Object.assign(blank(), data);
  } catch (e) {
    const raw = localStorage.getItem(DB_NAME);
    if (raw) S = Object.assign(blank(), JSON.parse(raw));
  }
}
let saveTimer;
function save(daNuvem = false) {
  if (!daNuvem && typeof nuvemAgendar === 'function') nuvemAgendar();
  if (typeof catalogoAgendar === 'function') catalogoAgendar();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      const db = await idb();
      db.transaction('kv', 'readwrite').objectStore('kv').put(S, 'state');
    } catch (e) {
      try { localStorage.setItem(DB_NAME, JSON.stringify(S)); } catch (_) { toast('Não foi possível salvar os dados!'); }
    }
  }, 150);
}

// ---------- Consultas ----------
const brand = () => S.brands.find((b) => b.id === S.currentBrandId);
const productsOf = (bid = S.currentBrandId) => S.products.filter((p) => p.brandId === bid);
const variantsOf = (pid) => S.variants.filter((v) => v.productId === pid);
const getProduct = (id) => S.products.find((p) => p.id === id);
const getVariant = (id) => S.variants.find((v) => v.id === id);
const stockOf = (pid) => variantsOf(pid).reduce((a, v) => a + v.qty, 0);
function findByBarcode(code, bid = S.currentBrandId) {
  code = normCode(code);
  if (!code) return null;
  const pids = new Set(productsOf(bid).map((p) => p.id));
  const v = S.variants.find((x) => pids.has(x.productId) && normCode(x.barcode) === code);
  return v ? { variant: v, product: getProduct(v.productId) } : null;
}
function variantStatus(v) {
  if (v.qty <= 0) return { cls: 'bad', label: 'Esgotado' };
  if (v.qty <= (v.min || 0)) return { cls: 'warn', label: 'Estoque baixo' };
  return { cls: '', label: 'Em estoque' };
}
function productStatus(p) {
  const vs = variantsOf(p.id);
  if (!vs.length) return { cls: 'neutral', label: 'Sem variações' };
  const total = vs.reduce((a, v) => a + v.qty, 0);
  if (total <= 0) return { cls: 'bad', label: 'Esgotado' };
  const zeros = vs.filter((v) => v.qty <= 0).length;
  const low = vs.filter((v) => v.qty > 0 && v.qty <= (v.min || 0)).length;
  if (zeros) return { cls: 'warn', label: `${zeros} esgotada${zeros > 1 ? 's' : ''}` };
  if (low) return { cls: 'warn', label: 'Estoque baixo' };
  return { cls: '', label: 'Em estoque' };
}
function addMove(type, v, qty, unitPrice, note = '') {
  const p = getProduct(v.productId);
  const m = {
    id: uid(), brandId: p.brandId, productId: p.id, variantId: v.id, type, qty, unitPrice: unitPrice || 0,
    date: new Date().toISOString(), note,
    snap: { name: p.name, ref: p.ref || '', color: v.color, size: v.size, barcode: v.barcode },
  };
  S.moves.push(m);
  return m;
}

// ---------- UI helpers ----------
const app = $('#app');
function toast(msg, ms = 2400) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
function vibrate(p = 60) { try { navigator.vibrate && navigator.vibrate(p); } catch (_) {} }
function beep() {
  try {
    const ctx = beep.ctx || (beep.ctx = new (window.AudioContext || window.webkitAudioContext)());
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 1200; g.gain.value = 0.08; o.connect(g); g.connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + 0.09);
  } catch (_) {}
}
let sheetBeforeClose = null; // chamada antes de a janela fechar (para guardar o que foi digitado)
function openSheet(html, onMount) {
  const sh = $('#sheet');
  if (!sh.hidden && sheetBeforeClose) { try { sheetBeforeClose(); } catch (_) {} }
  sheetBeforeClose = null;
  sh.innerHTML = html; sh.hidden = false; $('#sheetBackdrop').hidden = false;
  document.body.classList.add('sheet-open');
  fitSheet();
  sh.scrollTop = 0;
  onMount && onMount(sh);
}
function closeSheet() {
  if (sheetBeforeClose) { const f = sheetBeforeClose; sheetBeforeClose = null; try { f(); } catch (_) {} }
  if (typeof NUVEM !== 'undefined' && NUVEM.redesenharDepois) { NUVEM.redesenharDepois = false; setTimeout(() => { if ($('#sheet').hidden) render(); }, 50); }
  $('#sheet').hidden = true; $('#sheetBackdrop').hidden = true; $('#sheet').innerHTML = '';
  document.body.classList.remove('sheet-open');
}
// No celular, o teclado ocupa parte da tela: a janela se ajusta à área visível
// para o campo que está sendo digitado não ficar cortado.
function fitSheet() {
  const sh = $('#sheet'); const vv = window.visualViewport;
  if (!vv || sh.hidden) return;
  sh.style.top = Math.round(vv.offsetTop + vv.height / 2) + 'px'; // meio da área visível (acima do teclado)
  sh.style.maxHeight = Math.round(vv.height * 0.92) + 'px';
}
if (window.visualViewport) {
  visualViewport.addEventListener('resize', fitSheet);
  visualViewport.addEventListener('scroll', fitSheet);
}
document.addEventListener('focusin', (e) => {
  const sh = $('#sheet');
  if (sh.hidden || !sh.contains(e.target) || !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  setTimeout(() => { fitSheet(); e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 300);
});
// Toque fora da janela: só fecha se não houver nada digitado (senão perderia o cadastro)
function sheetTemDados() {
  const sh = $('#sheet');
  if (sh.querySelector('.photo-strip .ph img')) return true;
  if (sh.querySelector('form .chip.active')) return true;
  return [...sh.querySelectorAll('input, textarea')].some((i) => !['search', 'file', 'hidden', 'checkbox', 'radio', 'date', 'number'].includes(i.type) && i.value.trim());
}
$('#sheetBackdrop').addEventListener('click', () => {
  if (sheetTemDados()) { toast('Para não perder o que foi digitado, use os botões da janela: Salvar ou Cancelar.', 3500); return; }
  closeSheet();
});

function confirmSheet(title, text, okLabel, danger = false) {
  return new Promise((resolve) => {
    openSheet(`
      <h2>${esc(title)}</h2>
      <p class="muted">${text}</p>
      <div class="btn-row"><button class="btn ghost" data-r="0">Cancelar</button>
      <button class="btn ${danger ? 'danger' : ''}" data-r="1">${esc(okLabel)}</button></div>`, (sh) => {
      $$('[data-r]', sh).forEach((b) => b.onclick = () => { closeSheet(); resolve(b.dataset.r === '1'); });
    });
  });
}
function thumbHTML(p, cls = '') {
  return p && p.photo
    ? `<img class="thumb ${cls}" src="${p.photo}" alt="">`
    : `<div class="thumb ${cls}">${esc(initials(p ? p.name : '?'))}</div>`;
}
// Fotos: cada peça pode ter várias (p.photos); p.photo continua sendo a primeira (capa)
const MAX_FOTOS = 6;
function photosOf(p) { return p ? (p.photos && p.photos.length ? p.photos : (p.photo ? [p.photo] : [])) : []; }
function setPhotos(p, arr) { p.photos = arr.slice(0, MAX_FOTOS); p.photo = p.photos[0] || ''; }
function bindPhotoStrip(box, list, onChange, big = false) {
  const draw = () => {
    box.innerHTML = `<div class="photo-strip${big ? ' big' : ''}">${list.map((ph, i) => `<div class="ph"><img src="${ph}" alt="Foto ${i + 1}">${i === 0 ? `<span class="cap">${big ? 'Principal' : 'Capa'}</span>` : ''}<button type="button" data-rmph="${i}" aria-label="Remover foto">×</button></div>`).join('')}
      ${list.length < MAX_FOTOS ? `<label class="ph add">${ic('camera')}<small>${list.length ? '+ Foto' : 'Tirar foto'}</small><input type="file" accept="image/*" capture="environment" data-addph hidden></label>
      <label class="ph add">${ic('imagePlus')}<small>${big ? 'Adicionar da galeria' : 'Galeria'}</small><input type="file" accept="image/*" multiple data-addph hidden></label>` : ''}</div>`;
    $$('[data-rmph]', box).forEach((b) => b.onclick = () => { list.splice(+b.dataset.rmph, 1); draw(); onChange && onChange(); });
    $$('[data-addph]', box).forEach((inp) => inp.onchange = async (e) => {
      const files = [...e.target.files].slice(0, MAX_FOTOS - list.length);
      for (const f of files) list.push(await resizeImage(f, 600));
      draw(); onChange && onChange();
    });
  };
  draw();
  return draw;
}

// Rascunho: o cadastro em andamento fica guardado a cada toque. Se o celular fechar o app
// (acontece ao abrir a câmera, por falta de memória), nada do que foi digitado se perde.
const DRAFT_KEY = 'estocou-rascunho';
let pendingDraft = null;
let formSujo = false; // cadastro completo com algo digitado e ainda não salvo
function draftSave(d) {
  const rec = { ...d, at: Date.now(), owner: (S.sync && S.sync.owner) || '', brandId: S.currentBrandId };
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(rec)); }
  catch (_) { try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...rec, photos: (rec.photos || []).slice(0, 2) })); } catch (__) {} }
}
function draftGet() {
  try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); return d && Date.now() - d.at < 7 * 864e5 ? d : null; } catch (_) { return null; }
}
function draftClear() { try { localStorage.removeItem(DRAFT_KEY); } catch (_) {} }
function offerDraft() {
  const d = draftGet(); if (!d || !$('#sheet').hidden || !$('#scanOverlay').hidden) return;
  if (d.owner && S.sync && S.sync.owner && d.owner !== S.sync.owner) return;
  if (!S.brands.some((b) => b.id === d.brandId)) return;
  const nome = (d.kind === 'quick' ? d.name : d.fields && d.fields.name) || '';
  openSheet(`<h3>Cadastro em andamento</h3>
    <p class="muted">Você estava cadastrando ${nome ? `<b>${esc(nome)}</b>` : 'uma peça'} e ainda não salvou. Está tudo guardado aqui.</p>
    <button class="btn big block" id="drOk">Continuar de onde parei</button>
    <button class="btn ghost block" style="margin-top:8px" id="drNo">Descartar</button>`, (sh) => {
    $('#drNo', sh).onclick = () => { draftClear(); closeSheet(); };
    $('#drOk', sh).onclick = () => {
      S.currentBrandId = d.brandId;
      if (d.kind === 'quick') { notFoundSheet(d.code, d.mode, d); return; }
      closeSheet(); pendingDraft = d;
      const h = `#/form/${d.id || 'novo'}`;
      if (location.hash === h) render(); else location.hash = h;
    };
  });
}


// ---------- Ícones de traço fino (Lucide, licença ISC) ----------
const ICONS = {
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  crown: '<path d="M11.56 3.27a.5.5 0 0 1 .88 0l2.95 5.6a1 1 0 0 0 1.52.29L21.18 5.5a.5.5 0 0 1 .8.52l-2.83 10.25a1 1 0 0 1-.96.73H5.81a1 1 0 0 1-.96-.73L2.02 6.02a.5.5 0 0 1 .8-.52l4.27 3.66a1 1 0 0 0 1.52-.29z"/><path d="M5 21h14"/>',
  star: '<path d="M11.52 2.3a.53.53 0 0 1 .96 0l2.31 4.68a2.12 2.12 0 0 0 1.6 1.16l5.16.76a.53.53 0 0 1 .3.9l-3.74 3.64a2.12 2.12 0 0 0-.61 1.88l.88 5.14a.53.53 0 0 1-.77.56l-4.62-2.43a2.12 2.12 0 0 0-1.97 0L6.4 21.02a.53.53 0 0 1-.77-.56l.88-5.14a2.12 2.12 0 0 0-.61-1.88L2.16 9.8a.53.53 0 0 1 .3-.9l5.16-.76a2.12 2.12 0 0 0 1.6-1.16z"/>',
  chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M8 17v-3"/><path d="M13 17V9"/><path d="M18 17V5"/>',
  store: '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"/>',
  report: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="14" rx="1.5"/><rect width="7" height="7" x="3" y="14" rx="1.5"/>',
  package: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="m7.5 4.27 9 5.15"/>',
  packagePlus: '<path d="M16 16h6"/><path d="M19 13v6"/><path d="M21 10V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l2-1.14"/><path d="m7.5 4.27 9 5.15"/><path d="M3.29 7 12 12l8.71-5"/><path d="M12 22V12"/>',
  packageX: '<path d="M21 10V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l2-1.14"/><path d="m7.5 4.27 9 5.15"/><path d="M3.29 7 12 12l8.71-5"/><path d="M12 22V12"/><path d="m17 13 5 5m-5 0 5-5"/>',
  cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M8 7v10"/><path d="M12 7v10"/><path d="M16 7v10"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  arrow: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  coins: '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  chev: '<path d="m6 9 6 6 6-6"/>',
  chevr: '<path d="m9 6 6 6-6 6"/>',
  tick: '<path d="m5 12 5 5 9-10"/>',
  imagePlus: '<path d="M16 5h6M19 2v6M21 11.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7.5"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/><circle cx="9" cy="9" r="2"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  minus: '<path d="M5 12h14"/>',
  pix: '<path d="m12 2 4.2 4.2a3 3 0 0 0 2.1.9H20l-6 6a2.8 2.8 0 0 1-4 0l-6-6h1.7a3 3 0 0 0 2.1-.9z"/><path d="M4 17h1.7a3 3 0 0 1 2.1.9L12 22l4.2-4.1a3 3 0 0 1 2.1-.9H20l-6-6a2.8 2.8 0 0 0-4 0z"/>',
  card: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
  cash: '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
  ticket: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2M13 17v2M13 11v2"/>',
  shirt: '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
  user: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  qr: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><path d="M15 15h2v2h-2zM19 19h2M19 15h2M15 19v2"/>',
  swap: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  barcode: '<path d="M4 6v12"/><path d="M7.5 6v12"/><path d="M11 6v12"/><path d="M14.5 6v12"/><path d="M18 6v12"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.5v.5"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  basket: '<path d="m15 11-1 9"/><path d="m19 11-4-7"/><path d="M2 11h20"/><path d="m3.5 11 1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4"/><path d="M4.5 15.5h15"/><path d="m5 11 4-7"/><path d="m9 11 1 9"/>',
};
const ic = (n) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;
const fillIcons = (root = document) => root.querySelectorAll('[data-ic]').forEach((el) => { if (!el.firstChild) el.innerHTML = ic(el.dataset.ic); });
fillIcons();

function setHeader(title, { back = false, sub = '' } = {}) {
  $('#pageTitle').textContent = title;
  $('#pageSub').textContent = sub;
  const b = brand();
  $('#brandName').textContent = b ? b.name : '';
  $('#backBtn').hidden = !back;
  $('#switchBrandBtn').hidden = !b;
  $('#moreBtn').hidden = !b;
  const rb = $('#repBtn'); if (rb) rb.hidden = !b;
  const cb = $('#catBtn'); if (cb) cb.hidden = !b;
  $('#bottomNav').hidden = !b;
  $('#tbNav').hidden = true;
  $('#sideNav').hidden = !b;
  document.body.classList.toggle('has-side', !!b);
}
$('#backBtn').onclick = () => history.length > 1 ? history.back() : (location.hash = '#/inicio');
$('#switchBrandBtn').onclick = () => (location.hash = '#/marcas');

// ---------- Roteamento ----------
const routes = {
  marcas: viewBrands,
  inicio: viewHome,
  produtos: viewProducts,
  produto: viewProduct,
  form: viewForm,
  vendas: viewSales,
  mais: viewMore,
  clientes: viewCustomers,
  relatorios: viewReports,
  catalogo: viewCatalogo,
  plano: () => viewPlano(),
  cliente: viewCustomer,
};
function render() {
  if (typeof nuvemLiberado === 'function' && !nuvemLiberado()) { viewLogin(); return; }
  if (typeof abrirPlanoQuerido === 'function' && abrirPlanoQuerido()) return;
  const [name, arg] = location.hash.replace(/^#\/?/, '').split('/');
  let r = name || 'inicio';
  // Só uma loja na conta e nenhuma escolhida: abre ela direto
  if (r !== 'marcas' && !brand() && S.brands.length === 1) S.currentBrandId = S.brands[0].id;
  if (r !== 'marcas' && r !== 'plano' && !brand()) r = 'marcas';
  if (r !== 'form') resumeScanAfterForm = null;
  if (r !== 'form' && formSujo) { formSujo = false; setTimeout(offerDraft, 350); }
  $$('.bottom-nav a, .sb-nav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === r || (r === 'produto' && a.dataset.nav === 'produtos') || (r === 'cliente' && a.dataset.nav === 'clientes')));
  closeSheet();
  window.scrollTo(0, 0);
  (routes[r] || viewHome)(arg ? decodeURIComponent(arg) : undefined);
  drawCartBar();
}
window.addEventListener('hashchange', render);

// ---------- Tela: Marcas ----------
function viewBrands() {
  setHeader('Marcas');
  $('#bottomNav').hidden = true; $('#tbNav').hidden = true; $('#switchBrandBtn').hidden = true; $('#sideNav').hidden = true; document.body.classList.remove('has-side');
  $('#brandName').textContent = 'Escolha ou cadastre uma marca';
  // Conta recém-conectada neste aparelho: espera baixar as lojas antes de oferecer criar uma nova
  if (typeof NUVEM !== 'undefined' && NUVEM.logado && !S.brands.length && !(S.sync && S.sync.baixou)) {
    app.innerHTML = '<div class="empty">Baixando os dados da sua conta…<br><span class="small muted">Só um instante.</span></div>';
    return;
  }
  const items = S.brands.map((b) => {
    const ps = productsOf(b.id);
    const pcs = ps.reduce((a, p) => a + stockOf(p.id), 0);
    return `<button class="list-item" data-id="${b.id}">
      <div class="thumb">${esc(initials(b.name))}</div>
      <div class="grow"><strong>${esc(b.name)}</strong><div class="small muted">${ps.length} produtos · ${pcs} peças em estoque</div></div>
      <span class="muted">›</span></button>`;
  }).join('');
  app.innerHTML = `
    ${S.brands.length ? `<div class="list">${items}</div>` : `<div class="empty"><span class="big-emoji">${ic('shirt')}</span>Nenhuma marca ainda.<br>Cadastre a primeira para começar o inventário.</div>`}
    <div class="section-title">Nova marca</div>
    <form class="card" id="newBrand">
      <label class="field"><span>Nome da marca / loja</span><input name="name" required placeholder="Ex.: Minha Loja"></label>
      <button class="btn block">Cadastrar marca</button>
    </form>`;
  $$('[data-id]', app).forEach((el) => el.onclick = () => { S.currentBrandId = el.dataset.id; save(); location.hash = '#/inicio'; render(); });
  $('#newBrand').onsubmit = (e) => {
    e.preventDefault();
    const name = e.target.name.value.trim(); if (!name) return;
    const b = { id: uid(), name, createdAt: new Date().toISOString() };
    S.brands.push(b); S.currentBrandId = b.id; save();
    toast(`Marca "${name}" criada`);
    location.hash = '#/inicio'; render();
  };
}

// ---------- Tela: Início ----------
function viewHome() {
  setHeader('Visão geral', { sub: (() => { const d = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }); return d[0].toUpperCase() + d.slice(1); })() });
  const ps = productsOf();
  const pids = new Set(ps.map((p) => p.id));
  const vs = S.variants.filter((v) => pids.has(v.productId));
  const pieces = vs.reduce((a, v) => a + v.qty, 0);
  const value = vs.reduce((a, v) => a + v.qty * (getProduct(v.productId).price || 0), 0);
  const zero = vs.filter((v) => v.qty <= 0);
  const low = vs.filter((v) => v.qty > 0 && v.qty <= (v.min || 0));
  const today = new Date().toDateString();
  const salesToday = S.moves.filter((m) => m.brandId === S.currentBrandId && m.type === 'venda' && !m.reversed && new Date(m.date).toDateString() === today);
  const soldPieces = salesToday.reduce((a, m) => a + m.qty, 0);
  const soldValue = salesToday.reduce((a, m) => a + m.qty * m.unitPrice, 0);

  const alertRow = (v) => {
    const p = getProduct(v.productId); const st = variantStatus(v);
    return `<a class="list-item" href="#/produto/${p.id}">${thumbHTML(p)}
      <div class="grow"><div class="ellipsis"><strong>${esc(p.name)}</strong></div>
      <div class="small muted">${swatch(v.color)}${esc(v.color || '—')} · Tam. ${esc(v.size || '—')}</div></div>
      <span class="badge ${st.cls}">${v.qty} un.</span></a>`;
  };
  const alerts = [...zero, ...low].slice(0, 8);
  const debtors = customersOf().filter((c) => debtOf(c.id) > 0).sort((a, b) => Number(salesOf(b.id).some(isOverdue)) - Number(salesOf(a.id).some(isOverdue)) || debtOf(b.id) - debtOf(a.id));
  const toReceive = debtors.reduce((a, c) => a + debtOf(c.id), 0);

  app.innerHTML = `${typeof planoAviso === 'function' ? planoAviso() : ''}
    <div class="acts">
      <button class="act main" id="heroScan"><span class="act-ico">${ic('scan')}</span><div><strong>Vender peça</strong><small>Bipe o código de barras</small></div><span class="act-go">${ic('arrow')}</span></button>
      <button class="act" id="heroQuick"><span class="act-ico">${ic('zap')}</span><div><strong>Venda rápida</strong><small>Registre pelo valor</small></div><span class="act-go">${ic('arrow')}</span></button>
      <button class="act" id="heroIn"><span class="act-ico">${ic('packagePlus')}</span><div><strong>Entrada de mercadoria</strong><small>Atualize seu estoque</small></div><span class="act-go">${ic('arrow')}</span></button>
    </div>
    ${pendentes().length ? `<section class="panel"><div class="panel-head"><h3>Vendas rápidas para conferir (${pendentes().length})</h3></div>
      <p class="small muted" style="margin:-6px 0 10px">Toque e diga qual peça foi: o estoque é atualizado.</p>
      <div class="list flat">${pendentes().slice(0, 6).map((m) => `<button class="list-item" data-pend="${m.id}"><div class="thumb">${ic('zap')}</div>
        <div class="grow"><div class="ellipsis"><b>${esc(m.snap.name)}</b></div><div class="small muted">${[m.snap.color, m.snap.size && 'Tam. ' + m.snap.size].filter(Boolean).map(esc).join(' · ')}${m.snap.color || m.snap.size ? ' · ' : ''}${fmtDate(m.date)}</div></div>
        <span class="small"><b>${money(m.qty * m.unitPrice)}</b></span></button>`).join('')}</div></section>` : ''}
    ${condAbertas().length ? `<section class="panel"><div class="panel-head"><h3>Consignados em aberto (${condAbertas().length})</h3></div>
      <p class="small muted" style="margin:-6px 0 10px">Peças na casa da cliente. Quando ela voltar, toque e marque o que comprou e o que devolveu.</p>
      <div class="list flat">${condAbertas().map(condRowHTML).join('')}</div></section>` : ''}
    <section class="panel">
      <div class="panel-head"><h3>Resumo da loja</h3><span class="pill-soft">Hoje</span></div>
      <div class="stats">
        <div class="stat hero"><span class="st-ico">${ic('wallet')}</span><div><span>Vendido hoje</span><b>${money(soldValue)}</b><small>${soldPieces} peça${soldPieces == 1 ? '' : 's'} vendida${soldPieces == 1 ? '' : 's'} hoje</small></div></div>
        <a class="stat" href="#/produtos"><span class="st-ico">${ic('package')}</span><div><span>Peças em estoque</span><b>${pieces}</b></div></a>
        <div class="stat"><span class="st-ico">${ic('coins')}</span><div><span>Valor do estoque</span><b>${money(value)}</b></div></div>
        <a class="stat" href="#/produtos"><span class="st-ico">${ic('packageX')}</span><div><span>Variações esgotadas</span><b>${zero.length}</b></div></a>
        <a class="stat" href="#/produtos"><span class="st-ico">${ic('alert')}</span><div><span>Estoque baixo</span><b>${low.length}</b></div></a>
        <a class="stat" href="#/clientes"><span class="st-ico">${ic('clock')}</span><div><span>Fiado a receber${debtors.some((c) => salesOf(c.id).some(isOverdue)) ? ' · tem vencido' : ''}</span><b>${money(toReceive)}</b></div></a>
        <a class="stat" href="#/clientes"><span class="st-ico">${ic('users')}</span><div><span>Clientes cadastradas</span><b>${customersOf().length}</b></div></a>
      </div>
    </section>
    ${debtors.length ? `<section class="panel"><div class="panel-head"><h3>Quem está devendo</h3><a class="link-go" href="#/clientes">Ver clientes ${ic('arrow')}</a></div><div class="list flat">${debtors.slice(0, 5).map((c) => `
      <a class="list-item" href="#/cliente/${c.id}"><div class="thumb">${esc(initials(c.name))}</div>
        <div class="grow"><strong>${esc(c.name)}</strong><div class="small muted">${salesOf(c.id).some(isOverdue) ? 'pagamento vencido' : 'a vencer'}</div></div>
        <span class="badge ${salesOf(c.id).some(isOverdue) ? 'bad' : 'warn'}">${money(debtOf(c.id))}</span></a>`).join('')}</div></section>` : ''}
    <div class="two-col">
      <section class="panel">
        <div class="panel-head"><h3>Atenção ao estoque</h3><a class="link-go" href="#/produtos">Ver estoque ${ic('arrow')}</a></div>
        ${alerts.length ? `<div class="list flat">${alerts.map(alertRow).join('')}</div>` : `<div class="okline"><span class="st-ico">${ic('check')}</span><div><b>Tudo certo por aqui!</b><span>Nenhuma peça esgotada ou com estoque baixo.</span></div></div>`}
      </section>
      <section class="panel">
        <div class="panel-head"><h3>Movimentar estoque</h3></div>
        <div class="okline"><span class="st-ico">${ic('packagePlus')}</span><div><span>Registre os produtos recebidos e cadastre peças novas.</span></div></div>
        <div class="row-btns"><button class="btn" id="heroIn2">Registrar entrada</button><a class="btn ghost" href="#/form/novo">Novo produto</a></div>
      </section>
    </div>`;
  $('#heroIn2').onclick = () => openScanner({ mode: 'in' });
  $('#heroScan').onclick = () => openScanner({ mode: 'sell' });
  $('#heroIn').onclick = () => openScanner({ mode: 'in' });
  $('#heroQuick').onclick = () => quickSaleSheet();
  $$('[data-cond]').forEach((b) => b.onclick = () => condicionalAcertoSheet(S.condicionais.find((x) => x.id === b.dataset.cond)));
  $$('[data-pend]').forEach((b) => b.onclick = () => conferirSheet(S.moves.find((m) => m.id === b.dataset.pend)));
}

// ---------- Tela: Produtos ----------
let prodFilter = { q: '', tab: 'todos', cat: '' };
function viewProducts() {
  setHeader('Produtos');
  const cats = [...new Set(productsOf().map((p) => p.category).filter(Boolean))].sort();
  app.innerHTML = `
    <div class="search">
      <input id="q" type="search" placeholder="Buscar peça, cor ou código" value="${esc(prodFilter.q)}">
      <div class="chips" style="margin-top:8px">
        ${[['todos', 'Todos'], ['estoque', 'Em estoque'], ['baixo', 'Estoque baixo'], ['esgotado', 'Esgotados']].map(([k, l]) => `<button class="chip ${prodFilter.tab === k ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('')}
      </div>
      ${cats.length ? `<select id="cat"><option value="">Todas as categorias</option>${cats.map((c) => `<option ${c === prodFilter.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>` : ''}
    </div>
    <div id="plist"></div>
    <a class="btn block" style="margin-top:12px" href="#/form/novo">+ Cadastrar produto</a>`;
  const draw = () => {
    const q = normTxt(prodFilter.q.trim());
    let ps = productsOf().filter((p) => {
      if (prodFilter.cat && p.category !== prodFilter.cat) return false;
      const vs = variantsOf(p.id);
      if (prodFilter.tab === 'estoque' && !vs.some((v) => v.qty > 0)) return false;
      if (prodFilter.tab === 'baixo' && !vs.some((v) => v.qty > 0 && v.qty <= (v.min || 0))) return false;
      if (prodFilter.tab === 'esgotado' && !vs.some((v) => v.qty <= 0)) return false;
      if (!q) return true;
      const hay = normTxt([p.name, p.ref, p.category, p.supplier, p.maker, p.fabric, p.description, ...(p.tags || []), ...vs.flatMap((v) => [v.color, v.size, v.barcode])].join(' '));
      return q.split(/\s+/).every((w) => hay.includes(w));
    }).sort((a, b) => a.name.localeCompare(b.name));
    $('#plist').innerHTML = ps.length ? `<div class="list">${ps.map((p) => {
      const vs = variantsOf(p.id); const st = productStatus(p);
      const colors = [...new Set(vs.map((v) => v.color).filter(Boolean))];
      const sizes = [...new Set(vs.map((v) => v.size).filter(Boolean))];
      return `<a class="list-item" href="#/produto/${p.id}">${thumbHTML(p)}
        <div class="grow"><div class="ellipsis"><strong>${esc(p.name)}</strong>${p.maker ? ` <span class="small muted">· ${esc(p.maker)}</span>` : ''}</div>
        ${p.category || (p.tags || []).length ? `<div class="small ellipsis" style="color:var(--primary)">${esc([p.category, ...(p.tags || [])].filter(Boolean).join(' · '))}</div>` : ''}
        <div class="small muted ellipsis">${colors.map(swatch).join('')} ${sizes.join(' · ')}</div>
        <div class="small muted">${money(p.price)} · ${stockOf(p.id)} un.</div></div>
        ${st.label !== 'Em estoque' ? `<span class="badge ${st.cls}">${esc(st.label)}</span>` : ''}</a>`;
    }).join('')}</div>` : `<div class="empty"><span class="big-emoji">${ic('package')}</span>${productsOf().length ? 'Nenhum produto encontrado.' : 'Nenhum produto cadastrado ainda.'}</div>`;
  };
  draw();
  $('#q').oninput = (e) => { prodFilter.q = e.target.value; draw(); };
  $$('[data-tab]').forEach((b) => b.onclick = () => { prodFilter.tab = b.dataset.tab; $$('[data-tab]').forEach((x) => x.classList.toggle('active', x === b)); draw(); });
  const cat = $('#cat'); if (cat) cat.onchange = () => { prodFilter.cat = cat.value; draw(); };
}

// ---------- Tela: Produto ----------
function gradeTable(p) {
  const vs = variantsOf(p.id);
  const colors = [...new Set(vs.map((v) => v.color || '—'))];
  const sizes = [...new Set(vs.map((v) => v.size || '—'))].sort(cmpTam);
  const cell = (c, s) => {
    const list = vs.filter((v) => (v.color || '—') === c && (v.size || '—') === s);
    if (!list.length) return '<td class="qempty">·</td>';
    const q = list.reduce((a, v) => a + v.qty, 0);
    const min = Math.max(...list.map((v) => v.min || 0));
    return `<td class="${q <= 0 ? 'q0' : q <= min ? 'qlow' : ''}">${q}</td>`;
  };
  return `<div class="grid-wrap"><table class="grade">
    <tr><th>Cor \\ Tam.</th>${sizes.map((s) => `<th>${esc(s)}</th>`).join('')}<th>Total</th></tr>
    ${colors.map((c) => `<tr><td>${swatch(c)}${esc(c)}</td>${sizes.map((s) => cell(c, s)).join('')}
      <td><b>${vs.filter((v) => (v.color || '—') === c).reduce((a, v) => a + v.qty, 0)}</b></td></tr>`).join('')}
    <tr><td><b>Total</b></td>${sizes.map((s) => `<td><b>${vs.filter((v) => (v.size || '—') === s).reduce((a, v) => a + v.qty, 0)}</b></td>`).join('')}
      <td><b>${stockOf(p.id)}</b></td></tr>
  </table></div>`;
}

function viewProduct(id) {
  const p = getProduct(id);
  if (!p) { location.hash = '#/produtos'; return; }
  setHeader('Produto', { back: true });
  const vs = variantsOf(p.id);
  const sold = S.moves.filter((m) => m.productId === p.id && m.type === 'venda' && !m.reversed).reduce((a, m) => a + m.qty, 0);
  const total = stockOf(p.id);
  const st = productStatus(p);
  const colors = [...new Set(vs.map((v) => v.color || ''))];
  const sizes = [...new Set(vs.map((v) => v.size || ''))].sort(cmpTam);
  const nLow = vs.filter((v) => v.qty > 0 && v.qty <= (v.min || 0)).length;
  const nOut = vs.filter((v) => v.qty <= 0).length;
  const margem = p.cost && p.price ? Math.round(((p.price - p.cost) / p.price) * 1000) / 10 : null;
  const extra = [['Fornecedor', p.supplier], ['Tecido / composição', p.fabric], ['Coleção', p.collection]].filter(([, v]) => v);
  const vOf = (c, sz) => vs.find((v) => (v.color || '') === c && (v.size || '') === sz);
  const cell = (c, sz) => {
    const v = vOf(c, sz); if (!v) return '<td class="pg-none">·</td>';
    const cls = v.qty <= 0 ? 'q0' : v.qty <= (v.min || 0) ? 'qlow' : '';
    return `<td><span class="pg-step ${cls}"><button type="button" data-pd="-1" data-v="${v.id}" aria-label="Menos">−</button><input type="number" min="0" inputmode="numeric" value="${v.qty}" data-pv="${v.id}"><button type="button" data-pd="1" data-v="${v.id}" aria-label="Mais">+</button></span></td>`;
  };
  const porCor = colors.map((c) => { const l = vs.filter((v) => (v.color || '') === c).sort((a, b) => cmpTam(a.size || '', b.size || '')); return { c, l, q: l.reduce((a, v) => a + v.qty, 0) }; });

  app.innerHTML = `<div class="pdv">
    <section class="pd-card pd-head">
      <div class="pd-fotos"><div class="pd-foto" id="hero">${thumbHTML(p, 'lg')}</div><div id="prodPhotos"></div></div>
      <div class="pd-info">
        <div class="pd-title"><h2>${esc(p.name)}</h2><span class="badge ${st.cls}">${esc(st.label)}</span></div>
        <div class="pd-meta">${p.maker ? `<span>Marca: <b>${esc(p.maker)}</b></span>` : ''}${p.category ? `<span>Categoria: <b>${esc(p.category)}</b></span>` : ''}${p.ref ? `<span>Ref.: <b>${esc(p.ref)}</b></span>` : ''}</div>
        ${p.description ? `<p class="pd-desc">${esc(p.description)}</p>` : ''}
        ${p.audio ? `<audio controls src="${p.audio}" style="width:100%;margin-top:6px"></audio>` : ''}
        ${(p.tags || []).length ? `<div class="chips wrap tagview">${(p.tags || []).map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>` : ''}
      </div>
      <div class="pd-total"><div class="pd-total-n"><span class="muted">Estoque total</span><b>${total} un.</b></div>
        <span class="pd-pill ${st.cls}">${ic(st.cls === 'bad' ? 'packageX' : st.cls === 'warn' ? 'alert' : 'check')} ${esc(st.label)}</span>
        <span class="small muted">${sold} vendida${sold === 1 ? '' : 's'} no total</span></div>
    </section>
    ${p.quick ? `<a class="alert warn" style="display:block;text-decoration:none" href="#/form/${p.id}">Cadastro rápido. <b>Toque aqui para completar</b> com ${p.photo ? '' : 'foto, '}fornecedor, custo e outros detalhes quando tiver tempo.</a>` : ''}
    <div class="pd-cols">
      <div class="pd-main">
        <section class="pd-card">
          <div class="pd-h"><h3>Grade de estoque <span class="muted">(cor × tamanho)</span></h3></div>
          ${vs.length ? `<div class="pg-wrap"><table class="pg">
            <tr><th>Cor</th>${sizes.map((sz) => `<th>${esc(sz || '—')}</th>`).join('')}<th>Total</th></tr>
            ${colors.map((c) => `<tr><td class="pg-cor">${c ? swatch(c) : ''}${esc(c || 'Sem cor')}</td>${sizes.map((sz) => cell(c, sz)).join('')}<td class="pg-t" data-tc="${esc(c)}">0</td></tr>`).join('')}
            <tr class="pg-foot"><td>Total</td>${sizes.map((sz) => `<td data-ts="${esc(sz)}">0</td>`).join('')}<td data-tt>0</td></tr>
          </table></div>
          <div class="pg-save" id="pgSave" hidden><span class="small">Você mudou a contagem. Salvar como ajuste de estoque?</span><div><button class="btn ghost" id="pgUndo">Desfazer</button><button class="btn" id="pgOk">Salvar ajuste</button></div></div>`
          : '<span class="muted small">Nenhuma variação cadastrada.</span>'}
        </section>
        <section class="pd-card">
          <div class="pd-h"><h3>Variações cadastradas</h3><button class="btn" id="addVarIn">${ic('plus')} Nova variação</button></div>
          <div class="pv-list">${porCor.map(({ c, l, q }) => `<details class="pv">
            <summary>${swatch(c) || ''}<span class="grow"><b>${esc(c || 'Sem cor')}</b> <span class="muted">· ${l.map((v) => esc(v.size || '—')).join(', ')}</span></span><span class="badge ${q <= 0 ? 'bad' : ''}">${q} un.</span>${ic('chev')}</summary>
            ${l.map((v) => `<div class="pv-row"><span class="grow">Tam. <b>${esc(v.size || '—')}</b> <span class="code">${v.barcode ? esc(v.barcode) : 'sem código'}</span></span>
              <span class="badge ${variantStatus(v).cls}">${v.qty} un.</span>
              <span class="pv-btns"><button class="btn ok" data-sell="${v.id}" ${v.qty <= 0 ? 'disabled' : ''}>Vender</button><button class="btn secondary" data-in="${v.id}">Entrada</button></span></div>`).join('')}
          </details>`).join('') || '<div class="muted small">Nenhuma.</div>'}</div>
        </section>
      </div>
      <aside class="pd-side">
        <section class="pd-card"><div class="pd-h"><h3>Resumo</h3></div>
          <div class="pd-kv"><span>${ic('layers')} Estoque total</span><b>${total} un.</b></div>
          <div class="pd-kv"><span>${ic('check')} Vendidas no total</span><b>${sold} un.</b></div>
          <div class="pd-kv"><span class="warn-text">${ic('alert')} Estoque baixo</span><b>${nLow} ${nLow === 1 ? 'variação' : 'variações'}</b></div>
          <div class="pd-kv"><span class="danger-text">${ic('packageX')} Sem estoque</span><b>${nOut} ${nOut === 1 ? 'variação' : 'variações'}</b></div>
        </section>
        <section class="pd-card"><div class="pd-h"><h3>Informações de venda</h3></div>
          <div class="pd-kv"><span>Preço de venda</span><b>${money(p.price)}</b></div>
          ${p.cost ? `<div class="pd-kv"><span>Custo</span><b>${money(p.cost)}</b></div>` : ''}
          ${margem !== null ? `<div class="pd-kv"><span>Margem</span><b class="pd-margem">${String(margem).replace('.', ',')}%</b></div>` : ''}
          ${extra.map(([k, v]) => `<div class="pd-kv"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}
        </section>
      </aside>
    </div>
    <div class="pd-bar">
      <button class="btn big" id="pdSell" ${total ? '' : 'disabled'}>${ic('cart')} Vender</button>
      <button class="btn secondary big" id="pdIn">${ic('plus')} Entrada</button>
      <a class="btn secondary big" href="#/form/${p.id}">Editar produto</a>
      <button class="btn secondary big pd-more" id="pdMore" aria-label="Mais opções">⋮</button>
    </div></div>`;

  const fotos = [...photosOf(p)];
  bindPhotoStrip($('#prodPhotos'), fotos, () => {
    setPhotos(p, fotos); p.updatedAt = new Date().toISOString(); save(); toast('Fotos salvas');
    $('#hero').innerHTML = thumbHTML(p, 'lg');
  });
  $('#prodPhotos').addEventListener('click', (e) => {
    const img = e.target.closest('.ph img'); if (img) $('#hero').innerHTML = `<img class="thumb lg" src="${img.src}" alt="">`;
  });

  // Grade editável: muda a contagem e salva como ajuste
  const novo = new Map(vs.map((v) => [v.id, v.qty]));
  const somar = () => {
    $$('[data-tc]').forEach((td) => { td.textContent = vs.filter((v) => (v.color || '') === td.dataset.tc).reduce((a, v) => a + novo.get(v.id), 0); });
    $$('[data-ts]').forEach((td) => { const n = vs.filter((v) => (v.size || '') === td.dataset.ts).reduce((a, v) => a + novo.get(v.id), 0); td.textContent = n; td.classList.toggle('q0', !n); });
    const tt = $('[data-tt]'); if (tt) tt.textContent = vs.reduce((a, v) => a + novo.get(v.id), 0);
    $$('[data-pv]').forEach((i) => { const v = getVariant(i.dataset.pv); const n = novo.get(v.id); i.closest('.pg-step').className = 'pg-step ' + (n <= 0 ? 'q0' : n <= (v.min || 0) ? 'qlow' : '') + (n !== v.qty ? ' mudou' : ''); });
    const box = $('#pgSave'); if (box) box.hidden = !vs.some((v) => novo.get(v.id) !== v.qty);
  };
  const setN = (id, n) => { novo.set(id, Math.max(0, int(n))); const i = $(`[data-pv="${id}"]`); if (i) i.value = novo.get(id); somar(); };
  $$('[data-pd]').forEach((b) => b.onclick = () => setN(b.dataset.v, novo.get(b.dataset.v) + +b.dataset.pd));
  $$('[data-pv]').forEach((i) => i.oninput = () => setN(i.dataset.pv, i.value));
  somar();
  if ($('#pgUndo')) $('#pgUndo').onclick = () => { vs.forEach((v) => setN(v.id, v.qty)); };
  if ($('#pgOk')) $('#pgOk').onclick = () => {
    let n = 0;
    vs.forEach((v) => { const d = novo.get(v.id) - v.qty; if (d) { v.qty = novo.get(v.id); addMove('ajuste', v, d, 0, 'Ajuste na grade'); n++; } });
    save(); toast(`Estoque ajustado (${n} ${n === 1 ? 'variação' : 'variações'})`); viewProduct(p.id);
  };

  $('#addVarIn').onclick = () => gradeSheet(p, 'in', { volta: 'produto' });
  $('#pdIn').onclick = () => gradeSheet(p, 'in', { volta: 'produto' });
  $('#pdSell').onclick = () => gradeSheet(p, 'sell', { volta: 'produto' });
  $$('[data-sell]').forEach((b) => b.onclick = () => showSellSheet(getVariant(b.dataset.sell)));
  $$('[data-in]').forEach((b) => b.onclick = () => showStockSheet(getVariant(b.dataset.in), 'entrada'));
  $('#pdMore').onclick = () => openSheet(`<h3>${esc(p.name)}</h3>
      <div class="list">
        <button class="list-item" id="mQr">${ic('qr')}<span class="grow">Imprimir etiquetas QR</span>${ic('chevr')}</button>
        <a class="list-item" href="#/form/${p.id}">${ic('settings')}<span class="grow">Editar produto</span>${ic('chevr')}</a>
        <button class="list-item danger-text" id="mDel">${ic('x')}<span class="grow">Excluir produto</span></button>
      </div>
      <button class="btn ghost block" style="margin-top:10px" id="mClose">Fechar</button>`, (sh) => {
    $('#mClose', sh).onclick = closeSheet;
    $('#mQr', sh).onclick = () => etiquetasSheet(p);
    $('#mDel', sh).onclick = async () => {
      if (!(await confirmSheet('Excluir produto?', `"${esc(p.name)}" e todas as suas variações serão removidos. O histórico de vendas é mantido.`, 'Excluir', true))) return;
      S.variants = S.variants.filter((v) => v.productId !== p.id);
      S.products = S.products.filter((x) => x.id !== p.id);
      save(); toast('Produto excluído'); location.hash = '#/produtos';
    };
  });
}

// ---------- Venda ----------
function showSellSheet(v, { fromScan = false } = {}) {
  const p = getProduct(v.productId);
  const others = variantsOf(p.id).filter((x) => x.id !== v.id);
  let qty = v.qty > 0 ? 1 : 0;
  const st = variantStatus(v);
  openSheet(`
    <div class="row">${thumbHTML(p)}
      <div class="grow"><h3>${esc(p.name)}</h3>
      <div class="small">${swatch(v.color)}${esc(v.color || 'Sem cor')} · Tamanho <b>${esc(v.size || '—')}</b></div>
      <div class="code">${esc(v.barcode || '')}</div></div></div>
    <div class="kpis" style="margin-top:12px">
      <div class="kpi ${st.cls}"><b>${v.qty}</b><span>Em estoque</span></div>
      <div class="kpi"><b>${money(p.price)}</b><span>Preço de venda</span></div>
    </div>
    ${v.qty <= 0 ? `<div class="alert bad"><b>Peça esgotada.</b> Não há estoque desta cor/tamanho para vender.</div>`
      : v.qty <= (v.min || 0) ? `<div class="alert warn">Atenção: estoque baixo nesta variação.</div>` : ''}
    ${v.qty > 0 ? `
      <div class="stepper"><button id="minus" aria-label="Menos">−</button><output id="qty">1</output><button id="plus" aria-label="Mais">+</button></div>
      <label class="field"><span>Preço unitário (pode dar desconto)</span><input id="price" inputmode="decimal" value="${(p.price || 0).toFixed(2).replace('.', ',')}"></label>
      <button class="btn sell big block" id="confirmSell">Pôr na sacola · <span id="tot"></span></button>
      ${cartCount() ? `<p class="small muted" style="text-align:center;margin:6px 0 0">Já tem ${cartCount()} peça${cartCount() > 1 ? 's' : ''} na sacola.</p>` : ''}` : ''}
    ${others.length ? `<div class="section-title">Outras cores / tamanhos deste modelo</div>
      <div class="list">${others.map((o) => `<button class="list-item" data-other="${o.id}">
        <div class="grow small">${swatch(o.color)}${esc(o.color || '—')} · Tam. <b>${esc(o.size || '—')}</b></div>
        <span class="badge ${variantStatus(o).cls}">${o.qty} un.</span></button>`).join('')}</div>` : ''}
    <div class="btn-row" style="margin-top:12px">
      <a class="btn ghost" href="#/produto/${p.id}">Ver produto</a>
      ${fromScan ? '<button class="btn secondary" id="scanAgain">Escanear outra</button>' : '<button class="btn secondary" id="closeS">Fechar</button>'}
    </div>`, (sh) => {
    const upd = () => {
      if (!$('#qty', sh)) return;
      $('#qty', sh).textContent = qty;
      $('#tot', sh).textContent = money(qty * num($('#price', sh).value));
      $('#minus', sh).disabled = qty <= 1; $('#plus', sh).disabled = qty >= v.qty;
    };
    if ($('#minus', sh)) {
      $('#minus', sh).onclick = () => { qty = Math.max(1, qty - 1); upd(); };
      $('#plus', sh).onclick = () => { qty = Math.min(v.qty, qty + 1); upd(); };
      $('#price', sh).oninput = upd;
      $('#confirmSell', sh).onclick = () => {
        const fresh = getVariant(v.id);
        if (!fresh) return;
        if (!cartAdd(fresh, qty, round2(num($('#price', sh).value)))) return;
        vibrate(40);
        checkoutSheet();
      };
      upd();
    }
    $$('[data-other]', sh).forEach((b) => b.onclick = () => showSellSheet(getVariant(b.dataset.other), { fromScan }));
    const again = $('#scanAgain', sh); if (again) again.onclick = () => { closeSheet(); openScanner({ mode: 'sell' }); };
    const cl = $('#closeS', sh); if (cl) cl.onclick = closeSheet;
  });
}

// Entrada de mercadoria / ajuste de inventário
function showStockSheet(v, type) {
  const p = getProduct(v.productId);
  const isIn = type === 'entrada';
  openSheet(`
    <h3>${isIn ? 'Entrada de mercadoria' : 'Ajustar estoque (contagem)'}</h3>
    <p class="small muted">${esc(p.name)} — ${swatch(v.color)}${esc(v.color || '—')} · Tam. ${esc(v.size || '—')} · atual: <b>${v.qty}</b></p>
    <label class="field"><span>${isIn ? 'Quantidade que chegou' : 'Quantidade real contada na loja'}</span>
      <input id="n" type="number" inputmode="numeric" min="0" value="${isIn ? 1 : v.qty}"></label>
    <label class="field"><span>Observação (opcional)</span><input id="note" placeholder="${isIn ? 'Ex.: NF 1234' : 'Ex.: peça com defeito'}"></label>
    <div class="btn-row"><button class="btn ghost" id="c">Cancelar</button><button class="btn" id="ok">Salvar</button></div>`, (sh) => {
    $('#n', sh).focus(); $('#n', sh).select();
    $('#c', sh).onclick = closeSheet;
    $('#ok', sh).onclick = () => {
      const n = int($('#n', sh).value);
      const fresh = getVariant(v.id);
      if (isIn) {
        if (!n) return toast('Informe a quantidade.');
        fresh.qty += n; addMove('entrada', fresh, n, p.cost || 0, $('#note', sh).value);
      } else {
        const diff = n - fresh.qty;
        if (!diff) { closeSheet(); return; }
        fresh.qty = n; addMove('ajuste', fresh, diff, 0, $('#note', sh).value);
      }
      save(); closeSheet(); toast('Estoque atualizado'); render();
    };
  });
}

// ---------- Tela: Cadastro / edição de produto ----------
let mudou = null;
const p0name = (id) => { const x = getProduct(id); return x ? esc(x.name) : ''; };
function viewForm(id) {
  const editing = id && id !== 'novo' && !id.startsWith('code:') ? getProduct(id) : null;
  const presetCode = id && id.startsWith('code:') ? id.slice(5) : '';
  setHeader(editing ? 'Editar produto' : 'Cadastrar produto', { back: true, sub: `Produtos / ${editing ? p0name(id) : 'Novo cadastro'}` });
  const p = editing || { name: '', ref: '', category: '', maker: '', supplier: '', collection: '', fabric: '', cost: '', price: '', description: '', photo: '', tags: [], audio: '' };
  let vars = editing ? variantsOf(editing.id).map((v) => ({ ...v })) : [];
  let photos = [...photosOf(p)];
  const dr = pendingDraft && pendingDraft.kind === 'form' && (pendingDraft.id || 'novo') === (id || 'novo') ? pendingDraft : null;
  pendingDraft = null;
  if (dr) { photos = dr.photos || photos; if (dr.vars && dr.vars.length) vars = dr.vars; }
  const cats = [...new Set([...productsOf().map((x) => x.category), 'Blusa', 'Pijama', 'Camisa', 'Camiseta', 'Vestido', 'Saia', 'Calça', 'Short', 'Macacão', 'Conjunto', 'Casaco', 'Jaqueta', 'Body', 'Moda praia', 'Acessório'].filter(Boolean))];
  const suppliers = [...new Set(productsOf().map((x) => x.supplier).filter(Boolean))];
  const makers = [...new Set(productsOf().map((x) => x.maker).filter(Boolean))];

  const tags = new Set(dr && dr.tags ? dr.tags : (p.tags || []));
  const fgroups = featGroups(tags);
  // Cores e tamanhos escolhidos vêm das variações que já existem
  const uniq = (arr) => arr.filter((x, i) => arr.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);
  let selC = uniq(vars.map((v) => v.color || ''));
  let selS = uniq(vars.map((v) => v.size || ''));
  if (selC.length === 1 && selC[0] === '') selC = [];
  if (selS.length === 1 && selS[0] === '') selS = [];
  const cache = new Map(vars.map((v) => [`${(v.color || '').toLowerCase()}|${(v.size || '').toLowerCase()}`, v]));
  let minDefault = vars.length ? (vars[0].min ?? 1) : 1;
  const colorList = () => uniq([...Object.keys(COLORS).map((c) => c[0].toUpperCase() + c.slice(1)), ...selC]);
  let tipo = p.tipo || tipoPorCategoria(p.category) || 'roupa';
  let tipoEscolhido = !!p.tipo;
  const sizeList = () => uniq([...sizesDoTipo(tipo), ...selS]);

  app.innerHTML = `
    <form id="pform" class="pform">
      <datalist id="dl-cat">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <datalist id="dl-sup">${suppliers.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <datalist id="dl-mak">${makers.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>

      <section class="fstep">
        <h2><span class="n">01</span> — Fotos do produto</h2>
        <p class="hint">Adicione até ${MAX_FOTOS} fotos para identificar melhor a peça. A primeira é a principal.</p>
        <div id="fPhotos"></div>
      </section>

      <section class="fstep">
        <h2><span class="n">02</span> — Informações do produto</h2>
        <label class="field"><span>Nome do produto *</span><input name="name" required value="${esc(p.name)}" placeholder="Ex.: Camisa de linho manga longa"></label>
        <div class="two">
          <label class="field"><span>Referência / SKU</span><input name="ref" value="${esc(p.ref)}" placeholder="Ex.: CL-204"></label>
          <label class="field"><span>Marca</span><input name="maker" list="dl-mak" value="${esc(p.maker)}" placeholder="Ex.: marca da peça"></label>
        </div>
        <div class="two">
          <label class="field"><span>Categoria</span><input name="category" list="dl-cat" value="${esc(p.category)}" placeholder="Ex.: Blusa"></label>
          <label class="field"><span>Fornecedor</span><input name="supplier" list="dl-sup" value="${esc(p.supplier)}" placeholder="Opcional"></label>
        </div>
        <div class="two">
          <label class="field"><span>Coleção</span><input name="collection" value="${esc(p.collection)}" placeholder="Ex.: Verão 2027"></label>
          <label class="field"><span>Tecido / material</span><input name="fabric" value="${esc(p.fabric)}" placeholder="Ex.: 100% linho"></label>
        </div>
        <div class="two">
          <label class="field"><span>Preço de venda *</span><div class="money"><b>R$</b><input name="price" required inputmode="decimal" placeholder="0,00" value="${p.price ? String(p.price).replace('.', ',') : ''}"></div></label>
          <label class="field"><span>Preço de custo</span><div class="money"><b>R$</b><input name="cost" inputmode="decimal" placeholder="0,00" value="${p.cost ? String(p.cost).replace('.', ',') : ''}"></div></label>
        </div>
      </section>

      <section class="fstep">
        <h2><span class="n">03</span> — Cores, tamanhos e quantidades</h2>
        <p class="hint">Toque nas cores e nos tamanhos que essa peça tem. Depois diga quantas peças há de cada.</p>
        <div class="sub">Tipo de peça</div>
        <div class="chips wrap" id="fTipo"></div>
        <div class="sub">Cores</div>
        <div class="chips wrap" id="fColors"></div>
        <div class="sub">Tamanhos</div>
        <div class="chips wrap" id="fSizes"></div>
        <div class="sub" style="margin-top:14px">Quantidade de cada cor e tamanho</div>
        <div class="qgrid" id="qgrid"></div>
        <div class="qtotal"><span>Total de peças</span><b id="qtot">0</b></div>
        <label class="field" style="margin-top:14px"><span>Avisar “estoque baixo” quando tiver até</span><div class="money unit"><input id="fMin" type="number" min="0" inputmode="numeric" value="${minDefault}"><b>peça(s)</b></div></label>
      </section>

      <section class="fstep">
        <h2><span class="n">04</span> — Código de identificação</h2>
        <p class="hint">Cada cor + tamanho costuma ter o seu código de barras do fornecedor. Bipe com a câmera ou digite.</p>
        <div id="fCodes"></div>
      </section>

      <section class="fstep">
        <h2><span class="n">05</span> — Características da peça</h2>
        <p class="hint">Toque nos grupos para abrir as opções. Pode marcar várias: isso ajuda a achar a peça na busca.</p>
        <div id="fFeat">${featAccHTML(fgroups)}</div>
        <div id="detBox" style="margin-top:16px">${detailsHTML({ withType: false, withTags: false, description: p.description, audio: p.audio || '' })}</div>
      </section>

      <div class="savebar">
        <button type="button" class="btn ghost" id="fCancel">Cancelar</button>
        <button class="btn big" id="fSave">${editing ? 'Salvar alterações' : 'Salvar produto'}</button>
      </div>
    </form>`;

  const keyOf = (c, sz) => `${(c || '').toLowerCase()}|${(sz || '').toLowerCase()}`;
  const sync = () => {
    const cs = selC.length ? selC : ['']; const ss = selS.length ? selS : [''];
    const order = sizeList();
    const ssSorted = [...ss].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const next = [];
    for (const c of cs) for (const sz of ssSorted) {
      const k = keyOf(c, sz);
      let v = cache.get(k);
      if (!v) { v = { id: uid(), color: c, size: sz, barcode: '', qty: 0, min: minDefault, _new: true }; cache.set(k, v); }
      next.push(v);
    }
    vars = next;
    if (presetCode && vars.length && !vars.some((v) => normCode(v.barcode) === normCode(presetCode))) vars[0].barcode = presetCode;
  };
  const lose = (pred) => vars.filter((v) => pred(v) && !v._new && v.qty > 0).reduce((a, v) => a + v.qty, 0);
  const drawChips = () => {
    $('#fTipo').innerHTML = Object.entries(TIPOS_PECA).map(([k, l]) => `<button type="button" class="chip ${k === tipo ? 'active' : ''}" data-tipo="${k}">${l}</button>`).join('');
    $$('#fTipo [data-tipo]').forEach((b) => b.onclick = () => {
      tipo = b.dataset.tipo; tipoEscolhido = true;
      if (tipo === 'acessorio' && !selS.length) selS = ['Único'];
      drawAllVars();
    });
    $('#fColors').innerHTML = colorList().map((c) => `<button type="button" class="chip ${selC.some((x) => x.toLowerCase() === c.toLowerCase()) ? 'active' : ''}" data-c="${esc(c)}">${c ? swatch(c) : ''}${esc(c || 'Sem cor')}</button>`).join('') + '<button type="button" class="chip outro" id="fNewC">＋ Outra cor</button>';
    $('#fSizes').innerHTML = sizeList().map((sz) => `<button type="button" class="chip ${selS.some((x) => x.toLowerCase() === sz.toLowerCase()) ? 'active' : ''}" data-s="${esc(sz)}">${esc(sz || 'Sem tamanho')}</button>`).join('') + '<button type="button" class="chip outro" id="fNewS">＋ Outro</button>';
    $$('#fColors [data-c]').forEach((b) => b.onclick = () => {
      const c = b.dataset.c; const on = selC.some((x) => x.toLowerCase() === c.toLowerCase());
      if (on) {
        const n = lose((v) => (v.color || '').toLowerCase() === c.toLowerCase());
        if (n && !confirm(`A cor ${c} tem ${n} peça(s) em estoque. Tirar essa cor do produto?`)) return;
        selC = selC.filter((x) => x.toLowerCase() !== c.toLowerCase());
      } else selC.push(c);
      drawAllVars();
    });
    $$('#fSizes [data-s]').forEach((b) => b.onclick = () => {
      const sz = b.dataset.s; const on = selS.some((x) => x.toLowerCase() === sz.toLowerCase());
      if (on) {
        const n = lose((v) => (v.size || '').toLowerCase() === sz.toLowerCase());
        if (n && !confirm(`O tamanho ${sz} tem ${n} peça(s) em estoque. Tirar esse tamanho do produto?`)) return;
        selS = selS.filter((x) => x.toLowerCase() !== sz.toLowerCase());
      } else selS.push(sz);
      drawAllVars();
    });
    $('#fNewC').onclick = () => { const c = (prompt('Nome da cor') || '').trim(); if (c && !selC.some((x) => x.toLowerCase() === c.toLowerCase())) { selC.push(c); drawAllVars(); } };
    $('#fNewS').onclick = () => { const sz = (prompt(tipo === 'calcado' ? 'Numeração (ex.: 32, 45, 36/37)' : tipo === 'acessorio' ? 'Tamanho (ex.: 90 cm, Ajustável)' : 'Tamanho (ex.: 52, XXG, 10 anos)') || '').trim(); if (sz && !selS.some((x) => x.toLowerCase() === sz.toLowerCase())) { selS.push(sz); drawAllVars(); } };
  };
  const drawGrid = () => {
    const cs = selC.length ? selC : ['']; const ss = [...new Set(vars.map((v) => v.size))];
    const cell = (v) => `<span class="qstep"><button type="button" data-qd="-1" data-id="${v.id}" aria-label="Menos">−</button><input data-qi="${v.id}" type="number" min="0" inputmode="numeric" value="${v.qty}"><button type="button" data-qd="1" data-id="${v.id}" aria-label="Mais">+</button></span>`;
    $('#qgrid').innerHTML = !selC.length && !selS.length
      ? `<div class="qempty">Escolha pelo menos uma cor ou um tamanho acima.</div>`
      : `<table><tr><th>Cor / tamanho</th>${ss.map((sz) => `<th>${esc(sz || '—')}</th>`).join('')}</tr>
        ${cs.map((c) => `<tr><td><span class="cname">${c ? swatch(c) : ''}${esc(c || 'Sem cor')}</span></td>${ss.map((sz) => { const v = vars.find((x) => keyOf(x.color, x.size) === keyOf(c, sz)); return `<td>${v ? cell(v) : ''}</td>`; }).join('')}</tr>`).join('')}</table>`;
    const tot = () => { $('#qtot').textContent = vars.reduce((a, v) => a + int(v.qty), 0); };
    $$('#qgrid [data-qd]').forEach((b) => b.onclick = () => { const v = vars.find((x) => x.id === b.dataset.id); v.qty = Math.max(0, int(v.qty) + +b.dataset.qd); $(`[data-qi="${v.id}"]`).value = v.qty; tot(); });
    $$('#qgrid [data-qi]').forEach((i) => i.oninput = () => { const v = vars.find((x) => x.id === i.dataset.qi); v.qty = Math.max(0, int(i.value)); tot(); });
    tot();
  };
  const drawCodes = () => {
    $('#fCodes').innerHTML = vars.length ? vars.map((v) => `<div class="code-row">
        <span class="code-lbl">${v.color ? swatch(v.color) : ''}${esc([v.color, v.size].filter(Boolean).join(' · ') || 'Peça')}</span>
        <div class="code-in"><input data-code="${v.id}" inputmode="numeric" value="${esc(v.barcode || '')}" placeholder="Digite o código">
        <button type="button" class="btn secondary" data-scanc="${v.id}" aria-label="Ler com a câmera">${ic('scan')}</button></div></div>`).join('')
      : '<div class="qempty">Escolha as cores e os tamanhos no passo 03 para colocar os códigos.</div>';
    $$('#fCodes [data-code]').forEach((i) => i.oninput = () => { vars.find((x) => x.id === i.dataset.code).barcode = i.value; });
    $$('#fCodes [data-scanc]').forEach((b) => b.onclick = () => {
      const v = vars.find((x) => x.id === b.dataset.scanc);
      openScanner({ mode: 'field', onCode: (code) => { v.barcode = code; drawCodes(); if (mudou) mudou(); } });
    });
  };
  const drawAllVars = () => { sync(); drawChips(); drawGrid(); drawCodes(); if (mudou) mudou(); };
  const catIn = document.querySelector('#pform [name="category"]');
  if (catIn) catIn.addEventListener('change', () => { const t = tipoPorCategoria(catIn.value); if (t && !tipoEscolhido && t !== tipo) { tipo = t; if (tipo === 'acessorio' && !selS.length) selS = ['Único']; drawAllVars(); } });
  sync(); drawChips(); drawGrid(); drawCodes();
  $('#fMin').oninput = () => { minDefault = int($('#fMin').value); cache.forEach((v) => { v.min = minDefault; }); };
  $('#fCancel').onclick = () => (history.length > 1 ? history.back() : (location.hash = '#/produtos'));

  const det = bindDetails($('#detBox'), { audio: p.audio || '' });
  const pf = $('#pform');
  const CAMPOS = ['name', 'ref', 'category', 'maker', 'supplier', 'collection', 'fabric', 'cost', 'price'];
  let mexeu = !!dr;
  var guardar = () => {
    if (!mexeu) return;
    const fields = {}; CAMPOS.forEach((k) => { fields[k] = pf[k].value; });
    draftSave({ kind: 'form', id: id || 'novo', fields, vars, photos, tags: [...tags], desc: $('[data-desc]', pf).value });
  };
  mudou = () => { mexeu = true; formSujo = true; setTimeout(guardar, 0); };
  pf.addEventListener('input', mudou);
  pf.addEventListener('click', (e) => { if (e.target.closest('button,.chip')) mudou(); });
  bindPhotoStrip($('#fPhotos'), photos, mudou, true);
  bindFeatAcc($('#fFeat'), fgroups, tags, mudou);
  if (dr) {
    CAMPOS.forEach((k) => { if (dr.fields && dr.fields[k] != null) pf[k].value = dr.fields[k]; });
    if (dr.desc) $('[data-desc]', pf).value = dr.desc;
    toast('Cadastro recuperado');
  }

  $('#pform').onsubmit = (e) => {
    e.preventDefault();
    const f = e.target;
    if (!vars.length) return toast('Escolha pelo menos uma cor ou um tamanho (passo 03).');
    // Códigos de barras duplicados
    const codes = vars.map((v) => normCode(v.barcode)).filter(Boolean);
    const dupInForm = codes.find((c, i) => codes.indexOf(c) !== i);
    if (dupInForm) return toast(`O código ${dupInForm} aparece em duas variações.`, 3500);
    for (const c of codes) {
      const hit = findByBarcode(c);
      if (hit && (!editing || hit.product.id !== editing.id)) return toast(`O código ${c} já pertence a "${hit.product.name}".`, 3500);
    }
    const data = {
      name: f.name.value.trim(), ref: f.ref.value.trim(), category: f.category.value.trim(), maker: f.maker.value.trim(),
      supplier: f.supplier.value.trim(), collection: f.collection.value.trim(), fabric: f.fabric.value.trim(),
      tipo, cost: num(f.cost.value), price: num(f.price.value), description: det.description(), tags: [...tags], audio: det.audio, photos: photos.slice(0, MAX_FOTOS), photo: photos[0] || '', quick: false,
      updatedAt: new Date().toISOString(),
    };
    let prod;
    if (editing) {
      Object.assign(editing, data); prod = editing;
      const keep = new Set(vars.map((v) => v.id));
      S.variants = S.variants.filter((v) => v.productId !== prod.id || keep.has(v.id));
    } else {
      prod = { id: uid(), brandId: S.currentBrandId, createdAt: new Date().toISOString(), ...data };
      S.products.push(prod);
    }
    for (const v of vars) {
      const clean = { id: v.id, productId: prod.id, color: v.color.trim(), size: v.size.trim(), barcode: normCode(v.barcode), qty: int(v.qty), min: int(v.min) };
      const existing = getVariant(v.id);
      if (existing) {
        const diff = clean.qty - existing.qty;
        Object.assign(existing, clean);
        if (diff) addMove('ajuste', existing, diff, 0, 'Edição do produto');
      } else {
        S.variants.push(clean);
        if (clean.qty) addMove('entrada', clean, clean.qty, prod.cost, 'Estoque inicial');
      }
    }
    save(); draftClear(); formSujo = false;
    toast(editing ? 'Produto atualizado' : 'Produto cadastrado');
    const resume = resumeScanAfterForm; resumeScanAfterForm = null;
    location.replace(`#/produto/${prod.id}`);
    if (resume) {
      const v = S.variants.find((x) => x.productId === prod.id && x.barcode === normCode(resume.code));
      if (v) setTimeout(() => afterNewCode(v, resume.mode, resume.mode === 'in'), 350);
    }
  };
}

function resizeImage(file, max) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const r = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.75));
    };
    img.src = URL.createObjectURL(file);
  });
}

// ---------- Tela: Vendas / histórico ----------
let salesFilter = { period: 'hoje', type: 'venda' };
function viewSales() {
  setHeader('Vendas', { sub: 'Vendas e movimentações' });
  const now = new Date();
  const start = {
    hoje: new Date(now.getFullYear(), now.getMonth(), now.getDate()),
    '7d': new Date(now.getTime() - 7 * 864e5),
    mes: new Date(now.getFullYear(), now.getMonth(), 1),
    tudo: new Date(0),
  }[salesFilter.period];
  const ms = S.moves.filter((m) => m.brandId === S.currentBrandId && new Date(m.date) >= start && (salesFilter.type === 'todas' || m.type === salesFilter.type))
    .sort((a, b) => b.date.localeCompare(a.date));
  const sales = ms.filter((m) => m.type === 'venda' && !m.reversed);
  const pcs = sales.reduce((a, m) => a + m.qty, 0);
  const total = sales.reduce((a, m) => a + m.qty * m.unitPrice, 0);
  const nVendas = new Set(sales.map((m) => m.saleId || m.id)).size;
  // Mais vendidos
  const top = {};
  sales.forEach((m) => { const k = `${m.snap.name}|${m.snap.color}|${m.snap.size}`; top[k] = (top[k] || 0) + m.qty; });
  const topList = Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const label = { venda: 'Venda', entrada: 'Entrada', ajuste: 'Ajuste', estorno: 'Devolução', condicional: 'Saiu em consignado' };

  app.innerHTML = `
    <div class="sfilters">
      <div class="chips">${[['hoje', 'Hoje'], ['7d', '7 dias'], ['mes', 'Este mês'], ['tudo', 'Tudo']].map(([k, l]) => `<button class="chip ${salesFilter.period === k ? 'active' : ''}" data-p="${k}">${l}</button>`).join('')}</div>
      <div class="chips">${[['venda', 'Vendas'], ['entrada', 'Entradas'], ['ajuste', 'Ajustes'], ['todas', 'Todas']].map(([k, l]) => `<button class="chip ${salesFilter.type === k ? 'active' : ''}" data-t="${k}">${l}</button>`).join('')}</div>
    </div>
    <section class="panel">
      <div class="panel-head"><h3>Resumo do período</h3></div>
      <div class="stats three">
        <div class="stat"><span class="st-ico">${ic('bag')}</span><div><span>Peças vendidas</span><b>${pcs}</b></div></div>
        <div class="stat"><span class="st-ico">${ic('wallet')}</span><div><span>Total vendido</span><b>${money(total)}</b></div></div>
        <div class="stat"><span class="st-ico">${ic('ticket')}</span><div><span>Ticket médio</span><b>${money(nVendas ? total / nVendas : 0)}</b></div></div>
      </div>
    </section>
    ${topList.length ? `<section class="panel"><div class="panel-head"><h3>Mais vendidos</h3></div><ol class="toplist">${topList.map(([k, q], i) => {
      const [n, c, sz] = k.split('|'); return `<li><span class="rank">${i + 1}</span><span class="grow">${esc(n)} — ${swatch(c)}${esc(c)} / ${esc(sz)}</span><b>${q}</b></li>`;
    }).join('')}</ol></section>` : ''}
    <div class="section-title">Movimentações</div>
    ${ms.length ? `<div class="list flat movelist">${ms.map((m) => `
      <div class="list-item move ${m.reversed ? 'estornada' : ''}">
        <div class="grow">
          <div class="ellipsis"><strong>${esc(m.snap.name)}</strong></div>
          <div class="small muted">${swatch(m.snap.color)}${esc(m.snap.color || '—')} · Tam. ${esc(m.snap.size || '—')} · ${fmtDate(m.date)}</div>
          ${m.customerId && getCustomer(m.customerId) ? `<div class="small"><a href="#/cliente/${m.customerId}">${esc(getCustomer(m.customerId).name)}</a>${m.payment ? ` · ${PAY[m.payment] || ''}` : ''}</div>` : m.note ? `<div class="small muted">${esc(m.note)}</div>` : ''}
          ${m.type === 'venda' && !m.reversed && trocaDias() ? `<div class="small ${trocaAte(m) < new Date() ? 'muted' : ''}">${trocaAte(m) < new Date() ? 'prazo de troca vencido' : `troca até ${fmtDay(trocaAte(m).toISOString())}`}</div>` : ''}
        </div>
        <div style="text-align:right">
          <span class="badge ${m.type === 'venda' ? '' : m.type === 'ajuste' ? 'warn' : 'neutral'}">${label[m.type]} ${m.type === 'ajuste' && m.qty > 0 ? '+' : ''}${m.qty}</span>
          ${m.type === 'venda' ? `<div class="small">${money(m.qty * m.unitPrice)}</div>` : ''}
          ${m.type === 'venda' && !m.reversed && m.pending ? `<button class="btn sell" style="padding:4px 8px;font-size:12px;margin-top:4px" data-pend="${m.id}">Conferir</button>` : ''}
          ${m.type === 'venda' && !m.reversed ? `<button class="btn secondary" style="padding:4px 8px;font-size:12px;margin-top:4px" data-troca="${m.id}">Trocar</button>` : ''}
          ${m.type === 'venda' && !m.reversed ? `<button class="btn ghost" style="padding:4px 8px;font-size:12px;margin-top:4px" data-rev="${m.id}">Desfazer</button>` : ''}
        </div>
      </div>`).join('')}</div>` : '<div class="empty">Nada registrado neste período.</div>'}`;
  $$('[data-p]').forEach((b) => b.onclick = () => { salesFilter.period = b.dataset.p; viewSales(); });
  $$('[data-t]').forEach((b) => b.onclick = () => { salesFilter.type = b.dataset.t; viewSales(); });
  $$('[data-pend]').forEach((b) => b.onclick = () => conferirSheet(S.moves.find((x) => x.id === b.dataset.pend)));
  $$('[data-troca]').forEach((b) => b.onclick = () => trocaSheet(S.moves.find((x) => x.id === b.dataset.troca)));
  $$('[data-rev]').forEach((b) => b.onclick = async () => {
    const m = S.moves.find((x) => x.id === b.dataset.rev);
    if (!(await confirmSheet('Desfazer venda?', `As ${m.qty} peça(s) de "${esc(m.snap.name)}" voltam para o estoque.`, 'Desfazer venda'))) return;
    m.reversed = true;
    const sale = m.saleId && S.sales.find((x) => x.id === m.saleId);
    if (sale) {
      sale.total = round2(Math.max(0, sale.total - m.qty * m.unitPrice));
      let over = round2(paidOf(sale) - sale.total); // se já estava pago, o valor volta (estorno) e sai dos pagamentos
      for (let i = sale.payments.length - 1; over > 0 && i >= 0; i--) { const cut = Math.min(over, sale.payments[i].amount); sale.payments[i].amount = round2(sale.payments[i].amount - cut); over = round2(over - cut); }
    }
    const v = getVariant(m.variantId);
    if (v) { v.qty += m.qty; addMove('estorno', v, m.qty, m.unitPrice, 'Venda desfeita'); }
    save(); toast('Venda desfeita — estoque devolvido'); viewSales();
  });
}

// ---------- Tela: Mais ----------
function viewMore() {
  setHeader('Mais opções');
  const b = brand();
  app.innerHTML = `
    <div class="section-title">Marca</div>
    <form class="card" id="renameF">
      <label class="field"><span>Nome da marca</span><input name="name" value="${esc(b.name)}"></label>
      <button class="btn secondary block">Salvar nome</button>
    </form>
    <a class="btn ghost block" href="#/marcas">Trocar de marca / cadastrar outra</a>

    <div class="section-title">Mensagens (WhatsApp e e-mail)</div>
    <form class="card" id="msgF">
      <div class="two">
        <label class="field"><span>Instagram da loja</span><input name="instagram" value="${esc(b.instagram || '')}" placeholder="@minhaloja" autocapitalize="off"></label>
        <label class="field"><span>Chave Pix</span><input name="pix" value="${esc(b.pix || '')}" placeholder="CNPJ, e-mail ou celular"></label>
      </div>
      <div class="two">
        <label class="field"><span>Cidade da loja (vai no Pix)</span><input name="cidade" value="${esc(b.cidade || '')}" placeholder="Ex.: Curitiba"></label>
        <label class="field"><span>Prazo para troca (dias)</span><input name="trocaDias" type="number" min="0" inputmode="numeric" value="${trocaDias()}"></label>
      </div>
      <label class="row" style="gap:10px;align-items:center;margin:0 0 14px"><input type="checkbox" name="autoWa" ${b.autoWa !== false ? 'checked' : ''} style="width:20px;height:20px"><span>Abrir o WhatsApp com o agradecimento sozinho ao finalizar a venda</span></label>
      <label class="row" style="gap:10px;align-items:center;margin:0 0 14px"><input type="checkbox" name="autoEmail" ${b.autoEmail !== false ? 'checked' : ''} style="width:20px;height:20px"><span>Enviar o agradecimento por e-mail sozinho, quando a cliente tiver e-mail cadastrado</span></label>
      <label class="field"><span>E-mail para as clientes responderem</span><input name="replyEmail" type="email" value="${esc(b.replyEmail || '')}" placeholder="O e-mail da sua conta" autocapitalize="off"></label>
      <label class="field"><span>Agradecimento pela compra</span><textarea name="msgThanks" rows="16">${esc(b.msgThanks || DEFAULT_THANKS)}</textarea></label>
      <label class="field"><span>Lembrete de pagamento (fiado)</span><textarea name="msgDebt" rows="7">${esc(b.msgDebt || DEFAULT_DEBT)}</textarea></label>
      <p class="small muted" style="margin:0 0 10px">Palavras entre chaves são trocadas sozinhas: <b>{nome}</b> (primeiro nome), <b>{loja}</b>, <b>{pecas}</b> (o que levou hoje), <b>{total}</b>, <b>{pagamento}</b> (forma de pagamento), <b>{troca}</b> (data limite da troca), <b>{instagram}</b>, <b>{valor}</b> (quanto deve), <b>{vencimento}</b>, <b>{pix}</b>.</p>
      <div class="btn-row"><button type="button" class="btn ghost" id="msgReset">Voltar ao padrão</button><button class="btn">Salvar</button></div>
    </form>


    <div class="section-title">Conta</div>
    <div class="card stack">
      ${NUVEM.logado ? '<a class="btn block" href="#/plano">Meu plano e pagamento</a>' : ''}
      <p class="small" style="margin:0">${NUVEM.logado ? `Conectada como <b>${esc((NUVEM.user && NUVEM.user.email) || (S.sync && S.sync.email) || '')}</b>.<br><span class="muted">${NUVEM.estado === 'offline' ? 'Sem internet agora: o que você fizer fica no aparelho e vai para a nuvem quando a internet voltar.' : 'Tudo fica salvo na nuvem. Entre com o mesmo e-mail em outro celular para ver o mesmo estoque.'}</span>` : 'Não conectada.'}</p>
      ${NUVEM.logado ? '<button class="btn secondary block" id="syncNow">Sincronizar agora</button><button class="btn ghost block" id="logout">Sair da conta</button>' : ''}
    </div>

    <div class="section-title">Backup</div>
    <div class="card stack">
      <p class="small muted" style="margin:0">Além da nuvem, você pode guardar uma cópia. Faça backup de vez em quando e guarde o arquivo (Drive, e-mail, WhatsApp). Para passar os dados para outro celular, importe o backup nele.</p>
      <button class="btn block" id="exp">Fazer backup (todas as marcas)</button>
      <label class="btn ghost block">Restaurar backup<input type="file" accept=".json,application/json" id="imp" hidden></label>
    </div>

    <div class="section-title">Zona de perigo</div>
    <button class="btn danger block" id="delBrand">Excluir esta marca e todo o seu estoque</button>
    <p class="small muted" style="text-align:center;margin-top:24px">Estocou</p>`;

  const sn = $('#syncNow'); if (sn) sn.onclick = async () => { sn.disabled = true; sn.textContent = 'Sincronizando…'; const ok = await nuvemSincronizar(); toast(ok ? 'Tudo salvo na nuvem' : 'Sem internet agora. Tentamos de novo sozinhos.'); viewMore(); };
  const lo = $('#logout'); if (lo) lo.onclick = () => nuvemSair();
  $('#renameF').onsubmit = (e) => { e.preventDefault(); const n = e.target.name.value.trim(); if (!n) return; b.name = n; save(); toast('Nome atualizado'); setHeader('Mais opções'); };
  $('#msgF').onsubmit = (e) => {
    e.preventDefault(); const f = e.target;
    b.instagram = f.instagram.value.trim(); b.pix = f.pix.value.trim(); b.cidade = f.cidade.value.trim(); b.trocaDias = Math.max(0, int(f.trocaDias.value)); b.autoWa = f.autoWa.checked; b.autoEmail = f.autoEmail.checked; b.replyEmail = f.replyEmail.value.trim();
    b.msgThanks = f.msgThanks.value.trim() === DEFAULT_THANKS.trim() ? '' : f.msgThanks.value;
    b.msgDebt = f.msgDebt.value.trim() === DEFAULT_DEBT.trim() ? '' : f.msgDebt.value;
    save(); toast('Mensagens salvas');
  };
  $('#msgReset').onclick = () => { const f = $('#msgF'); f.msgThanks.value = DEFAULT_THANKS; f.msgDebt.value = DEFAULT_DEBT; };
  $('#exp').onclick = () => download(`backup-estoque-${today()}.json`, JSON.stringify(S), 'application/json');
  $('#imp').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.brands) || !Array.isArray(data.products)) throw new Error();
      if (!(await confirmSheet('Restaurar backup?', `O backup tem ${data.brands.length} marca(s) e ${data.products.length} produto(s). <b>Os dados atuais deste aparelho serão substituídos.</b>`, 'Restaurar', true))) return;
      const sync = S.sync; S = Object.assign(blank(), data); S.sync = sync; save(); toast('Backup restaurado'); location.hash = '#/inicio'; render();
    } catch (_) { toast('Arquivo de backup inválido.'); }
  };
  $('#delBrand').onclick = async () => {
    if (!(await confirmSheet('Excluir marca?', `Isso apaga <b>${esc(b.name)}</b>, todos os produtos e o histórico de vendas dela. Não dá para desfazer (a não ser que você tenha um backup).`, 'Excluir tudo', true))) return;
    const pids = new Set(productsOf(b.id).map((p) => p.id));
    S.variants = S.variants.filter((v) => !pids.has(v.productId));
    S.products = S.products.filter((p) => p.brandId !== b.id);
    S.moves = S.moves.filter((m) => m.brandId !== b.id);
    S.customers = S.customers.filter((c) => c.brandId !== b.id);
    S.sales = S.sales.filter((x) => x.brandId !== b.id);
    S.brands = S.brands.filter((x) => x.id !== b.id);
    S.currentBrandId = null; save(); location.hash = '#/marcas';
  };
}
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-');
const today = () => new Date().toISOString().slice(0, 10);
const toCSV = (rows) => '﻿' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
function download(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- Tela: Relatórios ----------
const REP_PER = [['mes', 'Este mês'], ['7d', 'Últimos 7 dias'], ['mespassado', 'Mês passado'], ['ano', 'Este ano'], ['tudo', 'Tudo']];
let repPer = 'mes';
function repRange(k) {
  const n = new Date(), y = n.getFullYear(), mo = n.getMonth();
  if (k === '7d') { const a = new Date(n); a.setHours(0, 0, 0, 0); a.setDate(a.getDate() - 6); return [a, null]; }
  if (k === 'mes') return [new Date(y, mo, 1), null];
  if (k === 'mespassado') return [new Date(y, mo - 1, 1), new Date(y, mo, 1)];
  if (k === 'ano') return [new Date(y, 0, 1), null];
  return [null, null];
}
const inRange = (iso, [a, z]) => { const d = new Date(iso); return (!a || d >= a) && (!z || d < z); };
const REPORTS = [
  { id: 'vendas', ic: 'cart', title: 'Vendas', desc: 'Cada peça vendida: data, cliente, cor, tamanho, valor e forma de pagamento.', period: true,
    build(b, r) {
      const ms = S.moves.filter((m) => m.brandId === b.id && m.type === 'venda' && !m.reversed && inRange(m.date, r));
      const rows = [['Data', 'Cliente', 'Produto', 'Referência', 'Cor', 'Tamanho', 'Quantidade', 'Preço unitário', 'Total', 'Pagamento', 'Parcelas']];
      ms.forEach((m) => { const c = m.customerId ? getCustomer(m.customerId) : null; const sl = m.saleId ? S.sales.find((x) => x.id === m.saleId) : null;
        rows.push([fmtDate(m.date), c ? c.name : '', m.snap.name, m.snap.ref, m.snap.color, m.snap.size, m.qty, m.unitPrice, round2(m.qty * m.unitPrice), PAY[m.payment] || '', sl && sl.installments > 1 ? sl.installments : '']); });
      return { rows, info: `${ms.reduce((a, m) => a + m.qty, 0)} peças · ${money(ms.reduce((a, m) => a + m.qty * m.unitPrice, 0))}` };
    } },
  { id: 'estoque', ic: 'package', title: 'Estoque atual', desc: 'Todos os produtos com cor, tamanho, código, quantidade, custo e preço.',
    build(b) {
      const rows = [['Produto', 'Referência', 'Categoria', 'Marca', 'Fornecedor', 'Coleção', 'Tecido', 'Cor', 'Tamanho', 'Código de barras', 'Quantidade', 'Alerta mínimo', 'Custo', 'Preço venda']];
      let pcs = 0; productsOf().forEach((p) => variantsOf(p.id).forEach((v) => { pcs += v.qty; rows.push([p.name, p.ref, p.category, p.maker, p.supplier, p.collection, p.fabric, v.color, v.size, v.barcode, v.qty, v.min, p.cost, p.price]); }));
      return { rows, info: `${productsOf().length} produtos · ${pcs} peças` };
    } },
  { id: 'repor', ic: 'packageX', title: 'Peças para repor', desc: 'O que acabou ou está abaixo do alerta mínimo. Bom para levar ao fornecedor.',
    build() {
      const rows = [['Produto', 'Referência', 'Fornecedor', 'Cor', 'Tamanho', 'Quantidade', 'Alerta mínimo', 'Custo']];
      productsOf().forEach((p) => variantsOf(p.id).filter((v) => v.qty <= 0 || (v.min > 0 && v.qty <= v.min)).forEach((v) => rows.push([p.name, p.ref, p.supplier, v.color, v.size, v.qty, v.min, p.cost])));
      return { rows, info: `${rows.length - 1} ${rows.length === 2 ? 'item' : 'itens'}` };
    } },
  { id: 'clientes', ic: 'users', title: 'Clientes', desc: 'Contatos, tamanho, aniversário, quanto já compraram e o que devem.',
    build() {
      const rows = [['Nome', 'WhatsApp', 'E-mail', 'Instagram', 'Tamanho', 'Aniversário', 'Peças compradas', 'Total comprado', 'Em aberto (fiado)', 'Última compra', 'Observações']];
      customersOf().forEach((c) => { const ms = customerMoves(c.id); const last = ms.map((m) => m.date).sort().pop();
        rows.push([c.name, c.phone, c.email, c.instagram, c.size, c.birthday, ms.reduce((a, m) => a + m.qty, 0), ms.reduce((a, m) => a + m.qty * m.unitPrice, 0).toFixed(2), debtOf(c.id).toFixed(2), last ? fmtDay(last) : '', c.notes]); });
      return { rows, info: `${customersOf().length} clientes` };
    } },
  { id: 'fiado', ic: 'clock', title: 'Fiado a receber', desc: 'Quem está devendo, quanto falta e quando vence.',
    build(b) {
      const open = S.sales.filter((x) => x.brandId === b.id && balanceOf(x) > 0).sort((a, z) => (a.dueDate || '9').localeCompare(z.dueDate || '9'));
      const rows = [['Cliente', 'WhatsApp', 'Data da compra', 'Total', 'Já pagou', 'Falta pagar', 'Vencimento', 'Situação']];
      open.forEach((x) => { const c = getCustomer(x.customerId); rows.push([c ? c.name : '', c ? c.phone : '', fmtDay(x.date), x.total, round2(paidOf(x)), balanceOf(x), x.dueDate ? fmtDay(x.dueDate + 'T12:00:00') : '', isOverdue(x) ? 'Vencido' : 'Em dia']); });
      return { rows, info: `${open.length} ${open.length === 1 ? 'compra' : 'compras'} · ${money(open.reduce((a, x) => a + balanceOf(x), 0))}` };
    } },
  { id: 'movs', ic: 'swap', title: 'Todas as movimentações', desc: 'Vendas, entradas, ajustes e trocas, com data e observação.', period: true,
    build(b, r) {
      const ms = S.moves.filter((m) => m.brandId === b.id && inRange(m.date, r));
      const rows = [['Data', 'Tipo', 'Produto', 'Referência', 'Cor', 'Tamanho', 'Código de barras', 'Quantidade', 'Preço unitário', 'Total', 'Desfeita', 'Observação']];
      ms.forEach((m) => rows.push([fmtDate(m.date), m.type, m.snap.name, m.snap.ref, m.snap.color, m.snap.size, m.snap.barcode, m.qty, m.unitPrice, m.qty * m.unitPrice, m.reversed ? 'sim' : '', m.note]));
      return { rows, info: `${ms.length} ${ms.length === 1 ? 'registro' : 'registros'}` };
    } },
];
function viewReports() {
  setHeader('Relatórios', { sub: 'Escolha o relatório e baixe a planilha' });
  const b = brand(); const r = repRange(repPer);
  const perName = REP_PER.find((x) => x[0] === repPer)[1];
  app.innerHTML = `
    <div class="sfilters rep-per"><span class="small muted">Período:</span>${REP_PER.map(([k, t]) => `<button class="chip ${k === repPer ? 'on' : ''}" data-per="${k}">${t}</button>`).join('')}</div>
    <div class="rep-grid">${REPORTS.map((x) => { const { info } = x.build(b, r); return `
      <div class="rep-card">
        <span class="st-ico">${ic(x.ic)}</span>
        <div class="grow"><b>${x.title}</b><p>${x.desc}</p><span class="rep-info">${x.period ? `${perName} · ` : ''}${info}</span></div>
        <button class="btn rep-dl" data-rep="${x.id}">${ic('download')} Baixar</button>
      </div>`; }).join('')}</div>
    <p class="small muted" style="text-align:center;margin-top:14px">As planilhas abrem no Excel, Google Planilhas ou Numbers.</p>`;
  $$('[data-per]').forEach((el) => (el.onclick = () => { repPer = el.dataset.per; viewReports(); }));
  $$('[data-rep]').forEach((el) => (el.onclick = () => {
    const x = REPORTS.find((y) => y.id === el.dataset.rep); const { rows } = x.build(b, r);
    if (rows.length < 2) return toast('Não há nada para esse relatório ainda.');
    download(`${x.id}-${slug(b.name)}${x.period ? '-' + repPer : ''}-${today()}.csv`, toCSV(rows), 'text/csv');
    toast('Planilha baixada');
  }));
}

// ---------- Clientes, sacola, fiado e WhatsApp ----------
const PAY = { pix: 'Pix', credito: 'Crédito', debito: 'Débito', dinheiro: 'Dinheiro', fiado: 'Fiado (a prazo)' };
const DEFAULT_THANKS = `Oi, {nome}! 💛

Que alegria ter você aqui na {loja}! Muito obrigada pela confiança e pela compra.

🛍️ O que você levou:
{pecas}

💰 Total: {total}
💳 Pago via: {pagamento}

🔄 Se precisar trocar, fica tranquilo(a): você tem até {troca}. É só trazer a peça com etiqueta e sem uso.

🤍 Para a peça durar bastante, siga as instruções da etiqueta na hora de lavar. Danos por lavagem ou uso inadequado não entram na troca, mas se aparecer qualquer defeito de fabricação, é só me chamar que a gente resolve.

📸 E se postar com a peça, marca a gente no {instagram}! Vamos adorar ver você usando. ✨

Um beijo e até a próxima! 😘`;
const DEFAULT_DEBT = `Oi, {nome}! Tudo bem? 😊

Aqui é da {loja}. Passando para lembrar do valor em aberto de {valor}, com vencimento em {vencimento}.

Você pode pagar por Pix: {pix}

Qualquer dúvida, é só chamar. Agradecemos a parceria! 💛`;

const round2 = (n) => Math.round(n * 100) / 100;
const dayKey = (iso) => new Date(iso).toDateString();
const fmtDay = (iso) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const customersOf = () => S.customers.filter((c) => c.brandId === S.currentBrandId);
const getCustomer = (id) => S.customers.find((c) => c.id === id);
const salesOf = (cid) => S.sales.filter((s) => s.customerId === cid);
const paidOf = (sale) => (sale.payments || []).reduce((a, p) => a + p.amount, 0);
const balanceOf = (sale) => round2(Math.max(0, sale.total - paidOf(sale)));
const debtOf = (cid) => round2(salesOf(cid).reduce((a, s) => a + balanceOf(s), 0));
const isOverdue = (sale) => balanceOf(sale) > 0 && sale.dueDate && new Date(sale.dueDate + 'T23:59:59') < new Date();
const customerMoves = (cid) => S.moves.filter((m) => m.customerId === cid && m.type === 'venda' && !m.reversed);

function phoneDigits(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('0')) d = d.replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  return d;
}
function openWhatsApp(phone, text) {
  const d = phoneDigits(phone);
  if (d.length < 12) { toast('Cadastre o WhatsApp da cliente com DDD.'); return false; }
  window.open(`https://wa.me/${d}?text=${encodeURIComponent(text)}`, '_blank');
  return true;
}
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim());
function openEmail(email, subject, text) {
  if (!validEmail(email)) { toast('Cadastre um e-mail válido da cliente.'); return false; }
  location.href = `mailto:${encodeURIComponent(email.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  return true;
}
// Envia o agradecimento por e-mail pelo servidor (sem abrir nada no aparelho)
async function emailAutomatico(c, sale) {
  const b = brand();
  if (!c || !validEmail(c.email) || b.autoEmail === false || !NUVEM.logado || !NUVEM.sb) return false;
  if (!navigator.onLine) { falhou(); return false; }
  try {
    const { data, error } = await NUVEM.sb.functions.invoke('enviar-email', { body: {
      para: c.email.trim(), assunto: `Obrigada pela sua compra na ${b.name}! 💛`, texto: thanksText(c, sale.date, sale),
      loja: b.name, responderPara: (b.replyEmail || '').trim() || undefined,
    } });
    if (error || !data || !data.ok) { falhou(); return false; }
    sale.emailSent = new Date().toISOString(); c.lastThanks = sale.emailSent; save();
    const el = document.getElementById('mailAuto'); if (el) el.innerHTML = `Agradecimento enviado por e-mail para <b>${esc(c.email.trim())}</b>`;
    return true;
  } catch (_) { falhou(); return false; }
}
function falhou() { const el = document.getElementById('mailAuto'); if (el) el.textContent = 'Não deu para enviar o e-mail sozinho agora. Use o botão de e-mail abaixo.'; }
// Botões de envio: WhatsApp e/ou e-mail, conforme o que a cliente tem cadastrado
function sendButtons(c, id, label, big = false) {
  const b = [];
  if (c.phone) b.push(`<button class="btn wa ${big ? 'big' : ''}" id="${id}Wa">${ic('chat')} ${label} no WhatsApp</button>`);
  if (validEmail(c.email)) b.push(`<button class="btn mail ${big ? 'big' : ''}" id="${id}Mail">${ic('mail')} ${label} por e-mail</button>`);
  return b.length ? `<div class="stack-btns">${b.join('')}</div>` : '';
}
function bindSend(root, c, id, subject, textFn, onSent) {
  const wa = $(`#${id}Wa`, root); if (wa) wa.onclick = () => { if (openWhatsApp(c.phone, textFn())) onSent && onSent(); };
  const ml = $(`#${id}Mail`, root); if (ml) ml.onclick = () => { if (openEmail(c.email, subject, textFn())) onSent && onSent(); };
}
function fillTpl(tpl, vars) {
  return tpl.split('\n')
    .filter((line) => !Object.keys(vars).some((k) => !vars[k] && line.includes(`{${k}}`))) // tira linhas sem dado (ex.: sem Instagram)
    .join('\n')
    .replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m))
    .replace(/\n{3,}/g, '\n\n').trim();
}
function payLabel(sale) {
  if (!sale || !sale.payment) return '';
  if (sale.payment === 'credito') return sale.installments > 1 ? `Cartão de crédito em ${sale.installments}×` : 'Cartão de crédito';
  if (sale.payment === 'debito') return 'Cartão de débito';
  return PAY[sale.payment] || '';
}
function thanksText(c, dayIso = new Date().toISOString(), sale = null) {
  const b = brand();
  if (!sale) { const m0 = customerMoves(c.id).find((m) => m.saleId && dayKey(m.date) === dayKey(dayIso)); sale = m0 ? S.sales.find((x) => x.id === m0.saleId) : null; }
  const ms = sale ? sale.items.map((id) => S.moves.find((m) => m.id === id)).filter(Boolean)
    : customerMoves(c.id).filter((m) => dayKey(m.date) === dayKey(dayIso));
  const pecas = ms.map((m) => `• ${m.snap.name}${m.snap.size ? ` ${m.snap.size}` : ''}${m.snap.color ? ` da cor ${m.snap.color}` : ''}${m.qty > 1 ? ` (${m.qty} un.)` : ''}`).join('\n');
  const base = sale ? sale.date : dayIso;
  return fillTpl(b.msgThanks || DEFAULT_THANKS, {
    nome: firstName(c.name), loja: b.name, pecas, instagram: b.instagram || '', pagamento: payLabel(sale),
    total: money(sale ? sale.total : ms.reduce((a, m) => a + m.qty * m.unitPrice, 0)),
    troca: trocaDias() ? fmtDay(new Date(new Date(base).getTime() + trocaDias() * 864e5).toISOString()) : '',
  });
}
function debtText(c) {
  const b = brand();
  const open = salesOf(c.id).filter((s) => balanceOf(s) > 0).sort((a, z) => (a.dueDate || '').localeCompare(z.dueDate || ''));
  const due = open[0] && open[0].dueDate ? fmtDay(open[0].dueDate + 'T12:00:00') : '';
  return fillTpl(b.msgDebt || DEFAULT_DEBT, {
    nome: firstName(c.name), loja: b.name, valor: money(debtOf(c.id)), vencimento: due,
    data: open[0] ? fmtDay(open[0].date) : '', pix: b.pix || '', instagram: b.instagram || '',
  });
}

// ----- Sacola -----
const cart = () => (S.cart && S.cart.brandId === S.currentBrandId ? S.cart : (S.cart = { brandId: S.currentBrandId, items: [], customerId: null }));
const cartCount = () => cart().items.reduce((a, i) => a + i.qty, 0);
const cartSubtotal = () => round2(cart().items.reduce((a, i) => a + i.qty * i.price, 0));
function cartAdd(v, qty, price) {
  const inCart = cart().items.filter((i) => i.variantId === v.id).reduce((a, i) => a + i.qty, 0);
  if (v.qty < inCart + qty) { toast(`Só há ${v.qty} em estoque (${inCart} já na sacola).`, 3000); return false; }
  const same = cart().items.find((i) => i.variantId === v.id && i.price === price);
  if (same) same.qty += qty; else cart().items.push({ variantId: v.id, qty, price });
  save(); drawCartBar(); return true;
}
function drawCartBar() {
  const bar = $('#cartBar'); if (!bar) return;
  const n = brand() ? cartCount() : 0;
  bar.hidden = !n;
  document.body.classList.toggle('has-cart', !!n);
  if (n) bar.innerHTML = `<span>${ic('bag')} Sacola: <b>${n}</b> peça${n > 1 ? 's' : ''} · <b>${money(cartSubtotal())}</b></span><span class="go">Finalizar ›</span>`;
}

function checkoutSheet(opts = {}) {
  const c = cart();
  if (!c.items.length) { closeSheet(); drawCartBar(); return; }
  let pay = opts.pay || 'pix';
  const cust = c.customerId ? getCustomer(c.customerId) : null;
  const dueDefault = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const nPcs = c.items.reduce((a, it) => a + it.qty, 0);
  openSheet(`
    <div class="vhead"><h3>Finalizar venda</h3><span class="pill">${nPcs} peça${nPcs === 1 ? '' : 's'}</span></div>
    <section class="vstep">
      <h2><span class="n">01</span> — Peças na sacola</h2>
      <div class="vitems">${c.items.map((it, i) => {
        let thumb, name, info, max = 999;
        if (it.quick) { thumb = `<div class="thumb">${ic('zap')}</div>`; name = `${esc(it.name)} <span class="pill warn">conferir depois</span>`; info = `${it.color ? swatch(it.color) + esc(it.color) + ' · ' : ''}${it.size ? 'Tam. ' + esc(it.size) : ''}`; }
        else {
          const v = getVariant(it.variantId); const p = v && getProduct(v.productId);
          if (!p) return '';
          thumb = thumbHTML(p); name = esc(p.name); info = `${swatch(v.color)}${esc(v.color || '—')} · Tam. ${esc(v.size || '—')}`; max = v.qty;
        }
        return `<div class="vitem">${thumb}
          <div class="grow"><b class="ellipsis">${name}</b><small>${info}</small></div>
          <span class="qstep"><button type="button" data-qq="${i}" data-d="-1" aria-label="Menos">−</button><span>${it.qty}</span><button type="button" data-qq="${i}" data-d="1" data-max="${max}" aria-label="Mais">+</button></span>
          <b class="vprice">${money(it.qty * it.price)}</b>
          <button type="button" class="vrm" data-rm="${i}" aria-label="Tirar da sacola">${ic('x')}</button></div>`;
      }).join('')}</div>
      <div class="two cart-add" style="margin-top:12px"><button class="btn secondary" id="addMore">${ic('scan')} Bipar outra</button><button class="btn secondary" id="addQuick">${ic('zap')} Sem etiqueta</button></div>
    </section>

    <section class="vstep">
      <h2><span class="n">02</span> — Cliente</h2>
      <div id="custBox">${cust ? `
        <div class="vcust"><div class="thumb round">${esc(initials(cust.name))}</div>
          <div class="grow"><b>${esc(cust.name)}</b><div class="small muted">${esc(cust.phone || cust.email || 'sem contato')}</div></div>
          <button class="btn ghost" style="padding:6px 12px" id="custClear">Trocar</button></div>` : `
        <p class="hint">Opcional. Com cliente, a compra fica no histórico dela e dá para mandar o agradecimento no WhatsApp.</p>
        <input id="custQ" type="search" placeholder="Buscar cliente pelo nome ou WhatsApp" autocomplete="off">
        <div class="list" id="custRes" style="margin-top:6px" hidden></div>
        <button class="btn ghost block" style="margin-top:8px" id="custNew">+ Cadastrar cliente nova</button>`}
      </div>
    </section>

    <section class="vstep">
      <h2><span class="n">03</span> — Pagamento</h2>
      <div class="pays" id="payChips">${Object.entries(PAY).map(([k, l]) => `<button type="button" class="pay ${k === pay ? 'active' : ''}" data-pay="${k}">${ic({ pix: 'pix', credito: 'card', debito: 'card', dinheiro: 'cash', fiado: 'clock' }[k])}${k === 'fiado' ? 'Fiado' : l}</button>`).join('')}</div>
      <div id="payExtra"></div>
      ${cust && cust.credito > 0 ? `<label class="credit-row"><input type="checkbox" id="useCred" checked> Usar o crédito de <b>${money(cust.credito)}</b> que ${esc(firstName(cust.name))} tem na loja</label>` : ''}
    </section>

    <section class="vstep">
      <h2><span class="n">04</span> — Resumo</h2>
      <label class="field"><span>Desconto na compra</span><div class="money"><b>R$</b><input id="disc" inputmode="decimal" placeholder="0,00"></div></label>
      <div class="vsum"><div><span>Subtotal</span><span>${money(cartSubtotal())}</span></div><div id="discRow" hidden><span>Desconto</span><span id="discV"></span></div>
        <div class="t"><span>Total</span><b id="tot"></b></div></div>
    </section>
    <div class="vbar">
      <button class="btn big block" id="confirmSale">Confirmar venda</button>
      <div class="two"><button class="btn secondary" id="condBtn">${ic('bag')} Levar em consignado</button><button class="btn ghost" id="clearCart">Esvaziar sacola</button></div>
    </div>`, (sh) => {
    const total = () => round2(Math.max(0, cartSubtotal() - num($('#disc', sh).value)));
    const vale = () => (cust && cust.credito > 0 && $('#useCred', sh) && $('#useCred', sh).checked ? round2(Math.min(cust.credito, total())) : 0);
    const drawPay = () => {
      $$('[data-pay]', sh).forEach((b) => b.classList.toggle('active', b.dataset.pay === pay));
      const box = $('#payExtra', sh);
      if (pay === 'dinheiro') {
        box.innerHTML = `<label class="field"><span>Valor recebido (para calcular o troco)</span><input id="recv" inputmode="decimal" placeholder="0,00"></label><p class="small" id="troco"></p>`;
        $('#recv', sh).oninput = upd;
      } else if (pay === 'fiado') {
        box.innerHTML = `${cust ? '' : '<div class="alert warn">Para vender fiado, escolha ou cadastre a cliente acima.</div>'}
          <div class="two"><label class="field"><span>Entrada paga hoje (R$)</span><input id="entry" inputmode="decimal" placeholder="0,00"></label>
          <label class="field"><span>Vencimento</span><input id="due" type="date" value="${dueDefault}"></label></div>
          <label class="field"><span>Entrada paga com</span><select id="entryMethod"><option value="pix">Pix</option><option value="dinheiro">Dinheiro</option><option value="debito">Débito</option><option value="credito">Crédito</option></select></label>`;
        $('#entry', sh).oninput = upd;
      } else if (pay === 'credito') {
        box.innerHTML = `<label class="field" style="margin-top:14px"><span>Parcelas</span><select id="inst">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${i + 1}×${i ? ' de ' + money(total() / (i + 1)) : ' (à vista)'}</option>`).join('')}</select></label>`;
      } else if (pay === 'pix') {
        const bb = brand();
        box.innerHTML = bb.pix ? `<div class="pixbox">
            <div class="pixqr" id="pixQr"><span class="small muted">Gerando QR Code…</span></div>
            <div class="pixinfo">
              <div class="small muted">Pix para a cliente pagar</div>
              <b class="pixval" id="pixVal"></b>
              <div class="small muted" style="word-break:break-all">Chave: ${esc(bb.pix)}</div>
              <button type="button" class="btn secondary block" id="pixCopy">${ic('pix')} Copiar Pix copia e cola</button>
            </div></div>
          <p class="small muted" style="margin:8px 0 0">A cliente aponta a câmera do app do banco para o QR Code. Confirme a venda depois que o Pix cair.</p>`
          : `<p class="small muted" style="margin:12px 0 0">Quer mostrar o QR Code do Pix com o valor da compra? <a href="#/mais">Cadastre a chave Pix da loja em Mais</a>.</p>`;
        if (bb.pix) $('#pixCopy', sh).onclick = () => {
          const code = pixPayload(bb, round2(total() - vale()));
          (navigator.clipboard ? navigator.clipboard.writeText(code) : Promise.reject()).then(() => toast('Pix copia e cola copiado. Cole no WhatsApp da cliente.', 3000), () => toast('Não deu para copiar neste aparelho.'));
        };
      } else box.innerHTML = '';
      upd();
    };
    let pixT = 0, pixLast = '';
    const drawPix = () => {
      const el = $('#pixQr', sh); if (!el) return;
      const v = round2(total() - vale());
      $('#pixVal', sh).textContent = money(v);
      clearTimeout(pixT);
      pixT = setTimeout(async () => {
        const code = pixPayload(brand(), v);
        if (code === pixLast && el.querySelector('svg')) return;
        pixLast = code;
        try { el.innerHTML = await qrSvg(code); } catch (_) { el.innerHTML = '<span class="small muted">Sem internet para gerar o QR Code. Use o copia e cola.</span>'; }
      }, 250);
    };
    const upd = () => {
      const t = total();
      $('#tot', sh).textContent = money(t);
      const dsc = round2(cartSubtotal() - t); $('#discRow', sh).hidden = !dsc; $('#discV', sh).textContent = '− ' + money(dsc);
      const tr = $('#troco', sh);
      if (tr) { const r = num($('#recv', sh).value); tr.textContent = r ? (r >= t ? `Troco: ${money(r - t)}` : `Faltam ${money(t - r)}`) : ''; }
      const vl = vale();
      if (pay === 'fiado' && $('#entry', sh)) {
        const e = num($('#entry', sh).value);
        $('#confirmSale', sh).textContent = `Confirmar · fica devendo ${money(Math.max(0, t - vl - e))}`;
      } else $('#confirmSale', sh).textContent = vl ? `Confirmar · ${money(t - vl)} + crédito ${money(vl)}` : `Confirmar venda · ${money(t)}`;
      if (pay === 'pix') drawPix();
    };
    $$('[data-pay]', sh).forEach((b) => b.onclick = () => { pay = b.dataset.pay; drawPay(); });
    $$('[data-qq]', sh).forEach((b) => b.onclick = () => {
      const it = c.items[+b.dataset.qq]; const d = +b.dataset.d;
      if (d > 0 && it.qty + 1 > +(b.dataset.max || 999)) return toast('Não tem mais peças dessa no estoque.');
      it.qty = Math.max(1, it.qty + d); save(); drawCartBar(); checkoutSheet({ pay });
    });
    $('#disc', sh).oninput = upd;
    if ($('#useCred', sh)) $('#useCred', sh).onchange = upd;
    $$('[data-rm]', sh).forEach((b) => b.onclick = () => { c.items.splice(+b.dataset.rm, 1); save(); drawCartBar(); checkoutSheet({ pay }); });
    $('#addMore', sh).onclick = () => { closeSheet(); openScanner({ mode: 'sell' }); };
    $('#addQuick', sh).onclick = () => quickSaleSheet();
    $('#condBtn', sh).onclick = () => {
      if (c.items.some((it) => it.quick)) return toast('Peças sem etiqueta (venda rápida) não entram no consignado. Tire da sacola ou bipe a peça.', 4500);
      if (!cust) { toast('Escolha ou cadastre a cliente que vai levar as peças.', 3500); const q = $('#custQ', sh); if (q) { q.scrollIntoView({ behavior: 'smooth', block: 'center' }); q.focus(); } return; }
      condicionalNovaSheet(() => checkoutSheet({ pay }));
    };
    $('#clearCart', sh).onclick = async () => {
      if (!(await confirmSheet('Esvaziar a sacola?', 'As peças continuam no estoque; só sai da sacola.', 'Esvaziar'))) return checkoutSheet({ pay });
      c.items = []; c.customerId = null; save(); drawCartBar(); closeSheet();
    };
    // Cliente
    if (cust) $('#custClear', sh).onclick = () => { c.customerId = null; save(); checkoutSheet({ pay }); };
    else {
      $('#custQ', sh).oninput = () => {
        const q = normTxt($('#custQ', sh).value.trim()); const res = $('#custRes', sh);
        const qd = q.replace(/\D/g, '');
        const hits = q.length < 2 ? [] : customersOf().filter((x) => normTxt(x.name).includes(q) || (qd.length >= 3 && String(x.phone || '').replace(/\D/g, '').includes(qd))).slice(0, 6);
        res.hidden = !hits.length;
        res.innerHTML = hits.map((x) => `<button class="list-item" data-cust="${x.id}"><div class="thumb" style="width:40px;height:40px;font-size:15px">${esc(initials(x.name))}</div>
          <div class="grow"><b>${esc(x.name)}</b><div class="small muted">${esc(x.phone || '')}</div></div>
          ${debtOf(x.id) ? `<span class="badge warn">deve ${money(debtOf(x.id))}</span>` : ''}</button>`).join('');
        $$('[data-cust]', res).forEach((b) => b.onclick = () => { c.customerId = b.dataset.cust; save(); checkoutSheet({ pay }); });
      };
      $('#custNew', sh).onclick = () => customerFormSheet(null, (nc) => { c.customerId = nc.id; save(); checkoutSheet({ pay }); }, () => checkoutSheet({ pay }), $('#custQ', sh).value);
    }
    // Confirmar
    $('#confirmSale', sh).onclick = () => {
      if (typeof exigirPlano === 'function' && !exigirPlano()) return;
      if (pay === 'fiado' && !cust) return toast('Escolha a cliente para vender fiado.', 3000);
      for (const it of c.items) {
        if (it.quick) continue;
        const v = getVariant(it.variantId);
        const need = c.items.filter((x) => x.variantId === it.variantId).reduce((a, x) => a + x.qty, 0);
        if (!v || v.qty < need) return toast(`Estoque insuficiente: ${v ? getProduct(v.productId).name : 'peça removida'}.`, 3500);
      }
      const sub = cartSubtotal(); const t = total();
      const factor = sub ? t / sub : 1;
      const sale = { id: uid(), brandId: S.currentBrandId, customerId: cust ? cust.id : null, date: new Date().toISOString(),
        items: [], payment: pay, discount: round2(sub - t), total: 0, payments: [], dueDate: null };
      for (const it of c.items) {
        let m;
        if (it.quick) {
          m = { id: uid(), brandId: S.currentBrandId, productId: null, variantId: null, type: 'venda', qty: it.qty, unitPrice: round2(it.price * factor),
            date: new Date().toISOString(), note: 'Venda rápida', pending: true, snap: { name: it.name, ref: '', color: it.color || '', size: it.size || '', barcode: '', type: it.type || '' } };
          S.moves.push(m);
        } else {
          const v = getVariant(it.variantId);
          v.qty -= it.qty;
          m = addMove('venda', v, it.qty, round2(it.price * factor), cust ? `Cliente: ${cust.name}` : '');
        }
        m.saleId = sale.id; m.customerId = sale.customerId; m.payment = pay;
        sale.items.push(m.id);
        sale.total += m.qty * m.unitPrice;
      }
      sale.total = round2(sale.total);
      const vl = cust && cust.credito > 0 && $('#useCred', sh) && $('#useCred', sh).checked ? round2(Math.min(cust.credito, sale.total)) : 0;
      if (vl) { sale.payments.push({ date: sale.date, amount: vl, method: 'vale' }); cust.credito = round2(cust.credito - vl); }
      if (pay === 'fiado') {
        const e = Math.min(sale.total - vl, num($('#entry', sh).value));
        if (e > 0) sale.payments.push({ date: sale.date, amount: round2(e), method: $('#entryMethod', sh).value });
        sale.dueDate = $('#due', sh).value || null;
      } else if (sale.total - vl > 0) sale.payments.push({ date: sale.date, amount: round2(sale.total - vl), method: pay });
      if (pay === 'credito' && $('#inst', sh)) sale.installments = int($('#inst', sh).value) || 1;
      S.sales.push(sale);
      c.items = []; c.customerId = null;
      save(); vibrate([40, 40, 40]); drawCartBar();
      if (cust && cust.phone && brand().autoWa !== false && phoneDigits(cust.phone).length >= 12) {
        if (openWhatsApp(cust.phone, thanksText(cust, sale.date, sale))) { cust.lastThanks = new Date().toISOString(); save(); }
      }
      saleDoneSheet(sale);
      if (cust) emailAutomatico(cust, sale);
    };
    drawPay();
  });
}

function saleDoneSheet(sale) {
  const c = sale.customerId ? getCustomer(sale.customerId) : null;
  const pcs = sale.items.map((id) => S.moves.find((m) => m.id === id)).filter(Boolean).reduce((a, m) => a + m.qty, 0);
  const bal = balanceOf(sale);
  openSheet(`
    <div class="done-check">${ic('check')}</div>
    <h2 style="text-align:center">Venda registrada!</h2>
    <p class="center muted" style="text-align:center">${pcs} peça${pcs > 1 ? 's' : ''} · <b>${money(sale.total)}</b> · ${PAY[sale.payment]}${sale.discount ? ` · desconto ${money(sale.discount)}` : ''}</p>
    ${trocaDias() ? `<p class="small" style="text-align:center;margin:0 0 10px">Troca até <b>${fmtDay(new Date(Date.now() + trocaDias() * 864e5).toISOString())}</b></p>` : ''}
    ${bal ? `<div class="alert warn">${esc(c.name)} fica devendo <b>${money(bal)}</b>${sale.dueDate ? ` até ${fmtDay(sale.dueDate + 'T12:00:00')}` : ''}.</div>` : ''}
    ${c && validEmail(c.email) && brand().autoEmail !== false && NUVEM.logado && NUVEM.sb ? `<p class="small" id="mailAuto" style="text-align:center;margin:0 0 10px">✉️ Enviando o agradecimento por e-mail…</p>` : ''}
    ${c ? (sendButtons(c, 'thanks', 'Mandar agradecimento', true) ? `
      ${sendButtons(c, 'thanks', 'Mandar agradecimento', true)}
      <p class="small muted" style="text-align:center;margin:6px 0 0">Abre com a mensagem pronta para ${esc(firstName(c.name))}: agradecimento, as peças de hoje, convite para postar o look e seguir no Instagram.</p>`
      : `<div class="alert warn">${esc(c.name)} não tem WhatsApp nem e-mail cadastrado. <a href="#/cliente/${c.id}">Adicionar</a></div>`) : ''}
    <div class="btn-row" style="margin-top:14px">
      ${c ? `<a class="btn ghost" href="#/cliente/${c.id}">Ver ${esc(firstName(c.name))}</a>` : ''}
      <button class="btn secondary" id="newSale">Nova venda</button>
    </div>
    <button class="btn ghost block" style="margin-top:8px" id="doneClose">Fechar</button>`, (sh) => {
    if (c) bindSend(sh, c, 'thanks', `Obrigada pela sua compra na ${brand().name}! 💛`, () => thanksText(c, sale.date, sale), () => { c.lastThanks = new Date().toISOString(); save(); });
    $('#newSale', sh).onclick = () => { closeSheet(); openScanner({ mode: 'sell' }); };
    $('#doneClose', sh).onclick = () => { closeSheet(); render(); };
  });
}

// ----- Cadastro / edição de cliente -----
let custDraft = null; // cadastro de cliente começado e não salvo
function customerFormSheet(c, onSave, onCancel, preName = '') {
  const typed = String(preName || '').trim();
  const fromDraft = !c && !!custDraft && custDraft.brandId === S.currentBrandId && (!typed || custDraft.name.toLowerCase().startsWith(typed.toLowerCase()) || (/\d/.test(typed) && phoneDigits(custDraft.phone).includes(typed.replace(/\D/g, ''))));
  const x = c || (fromDraft ? custDraft : null) || { name: /[a-zA-ZÀ-ú]/.test(typed) ? typed : '', phone: /[a-zA-ZÀ-ú]/.test(typed) ? '' : typed, email: '', instagram: '', size: '', birthday: '', notes: '' };
  openSheet(`
    <h3>${c ? 'Editar cliente' : 'Cliente nova'}</h3>
    ${fromDraft ? `<div class="alert" id="cfDraftNote" style="display:flex;justify-content:space-between;gap:10px;align-items:center;background:var(--primary-soft)"><span>Continuando o cadastro que você começou.</span><button type="button" class="linkbtn" id="cfDraftClear" style="border:0;background:none;color:var(--primary);font:inherit;font-weight:700;cursor:pointer">Começar do zero</button></div>` : ''}
    <form id="cf" style="margin-top:10px">
      <label class="field"><span>Nome *</span><input name="cname" required value="${esc(x.name)}" placeholder="Ex.: Lucas Marques" autocapitalize="words"></label>
      <label class="field"><span>WhatsApp (com DDD)</span><input name="phone" type="tel" inputmode="tel" value="${esc(x.phone)}" placeholder="(11) 98765-4321"></label>
      <label class="field"><span>E-mail</span><input name="email" type="email" inputmode="email" autocapitalize="off" value="${esc(x.email || '')}" placeholder="nome@email.com"></label>
      <div class="two">
        <label class="field"><span>Instagram</span><input name="instagram" value="${esc(x.instagram)}" placeholder="@usuario" autocapitalize="off"></label>
        <label class="field"><span>Aniversário</span><input name="birthday" value="${esc(x.birthday)}" placeholder="dd/mm" inputmode="numeric"></label>
      </div>
      <label class="field"><span>Tamanho que costuma usar</span>
        <div class="chips wrap" id="cfSize">${QUICK_SIZES.map((s) => `<button type="button" class="chip big ${x.size === s ? 'active' : ''}" data-s="${s}">${s}</button>`).join('')}</div></label>
      <label class="field"><span>Número do calçado</span><input name="shoe" value="${esc(x.shoe || '')}" placeholder="Ex.: 36" inputmode="numeric" style="max-width:140px"></label>
      <label class="field"><span>Observações</span><textarea name="notes" rows="2" placeholder="Ex.: prefere peças soltinhas, não gosta de amarelo">${esc(x.notes)}</textarea></label>
      <div class="btn-row"><button type="button" class="btn ghost" id="cfCancel">Voltar</button><button class="btn">Salvar</button></div>
    </form>`, (sh) => {
    let size = x.size || '';
    $$('#cfSize [data-s]', sh).forEach((b) => b.onclick = () => { size = size === b.dataset.s ? '' : b.dataset.s; $$('#cfSize [data-s]', sh).forEach((y) => y.classList.toggle('active', y.dataset.s === size)); });
    let salvo = false;
    sheetBeforeClose = () => {
      if (c || salvo) return;
      const f = $('#cf', sh); if (!f) return;
      const d = { brandId: S.currentBrandId, name: f.cname.value.trim(), phone: f.phone.value.trim(), email: f.email.value.trim(), instagram: f.instagram.value.trim(), birthday: f.birthday.value.trim(), size, shoe: f.shoe.value.trim(), notes: f.notes.value.trim() };
      custDraft = (d.name || d.phone || d.email || d.instagram || d.birthday || d.notes) ? d : null;
    };
    const dc = $('#cfDraftClear', sh);
    if (dc) dc.onclick = () => {
      custDraft = null; const f = $('#cf', sh);
      ['cname', 'phone', 'email', 'instagram', 'birthday', 'shoe', 'notes'].forEach((k) => { f[k].value = ''; });
      if (typed) { if (/[a-zA-ZÀ-ú]/.test(typed)) f.cname.value = typed; else f.phone.value = typed; }
      size = ''; $$('#cfSize [data-s]', sh).forEach((y) => y.classList.remove('active'));
      const n = $('#cfDraftNote', sh); if (n) n.hidden = true; f.cname.focus();
    };
    $('#cfCancel', sh).onclick = () => (onCancel ? onCancel() : closeSheet());
    $('#cf', sh).onsubmit = (e) => {
      e.preventDefault(); const f = e.target;
      const data = { name: f.cname.value.trim(), phone: f.phone.value.trim(), email: f.email.value.trim(), instagram: f.instagram.value.trim(), birthday: f.birthday.value.trim(), size, shoe: f.shoe.value.trim(), notes: f.notes.value.trim() };
      if (!data.name) return;
      if (data.email && !validEmail(data.email)) return toast('Esse e-mail parece incompleto. Confira, por favor.', 3000);
      const dup = data.phone && customersOf().find((y) => y.id !== (c && c.id) && phoneDigits(y.phone) === phoneDigits(data.phone));
      if (dup) return toast(`Esse WhatsApp já é de ${dup.name}.`, 3500);
      let saved = c;
      if (c) Object.assign(c, data);
      else { saved = { id: uid(), brandId: S.currentBrandId, createdAt: new Date().toISOString(), ...data }; S.customers.push(saved); }
      salvo = true; if (!c) custDraft = null;
      save(); toast(c ? 'Cliente atualizada' : 'Cliente cadastrada');
      onSave ? onSave(saved) : (closeSheet(), render());
    };
  });
}

// ----- Tela: Clientes -----
let custFilter = { q: '', tab: 'todos' };
function viewCustomers() {
  setHeader('Clientes');
  const month = new Date().getMonth() + 1;
  app.innerHTML = `
    <div class="search">
      <input id="cq" type="search" placeholder="Buscar pelo nome ou WhatsApp" value="${esc(custFilter.q)}">
      <div class="chips" style="margin-top:8px">${[['todos', 'Todas'], ['devendo', 'Devendo'], ['vencido', 'Vencidas'], ['aniver', 'Aniversário no mês']].map(([k, l]) => `<button class="chip ${custFilter.tab === k ? 'active' : ''}" data-ct="${k}">${l}</button>`).join('')}</div>
    </div>
    <div id="clist"></div>
    <button class="btn block" style="margin-top:12px" id="newCust">+ Cadastrar cliente</button>`;
  const draw = () => {
    const q = normTxt(custFilter.q.trim()); const qd = q.replace(/\D/g, '');
    const list = customersOf().filter((c) => {
      if (custFilter.tab === 'devendo' && !debtOf(c.id)) return false;
      if (custFilter.tab === 'vencido' && !salesOf(c.id).some(isOverdue)) return false;
      if (custFilter.tab === 'aniver' && parseInt((c.birthday || '').split('/')[1], 10) !== month) return false;
      if (!q) return true;
      return normTxt(c.name).includes(q) || normTxt(c.email || '').includes(q) || (qd.length >= 3 && String(c.phone || '').replace(/\D/g, '').includes(qd));
    }).sort((a, b) => a.name.localeCompare(b.name));
    $('#clist').innerHTML = list.length ? `<div class="list">${list.map((c) => {
      const ms = customerMoves(c.id); const spent = ms.reduce((a, m) => a + m.qty * m.unitPrice, 0); const d = debtOf(c.id);
      return `<a class="list-item" href="#/cliente/${c.id}"><div class="thumb">${esc(initials(c.name))}</div>
        <div class="grow"><div class="ellipsis"><strong>${esc(c.name)}</strong></div>
          <div class="small muted">${(() => { const n = ms.reduce((a, m) => a + m.qty, 0); return n ? `${n} peça${n > 1 ? 's' : ''} · ${money(spent)}` : 'Ainda não comprou'; })()}${c.size ? ` · usa ${esc(c.size)}` : ''}</div></div>
        ${d ? `<span class="badge ${salesOf(c.id).some(isOverdue) ? 'bad' : 'warn'}">deve ${money(d)}</span>` : ''}</a>`;
    }).join('')}</div>` : `<div class="empty"><span class="big-emoji">${ic('users')}</span>${customersOf().length ? 'Nenhuma cliente encontrada' : 'Nenhuma cliente cadastrada ainda.<br>Cadastre na hora da venda ou aqui.'}</div>`;
  };
  draw();
  $('#cq').oninput = (e) => { custFilter.q = e.target.value; draw(); };
  $$('[data-ct]').forEach((b) => b.onclick = () => { custFilter.tab = b.dataset.ct; $$('[data-ct]').forEach((x) => x.classList.toggle('active', x === b)); draw(); });
  $('#newCust').onclick = () => customerFormSheet(null, (c) => { closeSheet(); location.hash = `#/cliente/${c.id}`; });
}

// ----- Tela: pasta da cliente -----
function rankBars(entries, total, withSwatch) {
  return entries.slice(0, 6).map(([k, q]) => `
    <div class="bar-row"><span class="bar-label">${withSwatch ? swatch(k) : ''}${esc(k)}</span>
      <span class="bar"><i style="width:${Math.max(6, Math.round((q / total) * 100))}%"></i></span><b>${q}</b></div>`).join('');
}
function viewCustomer(id) {
  const c = getCustomer(id);
  if (!c) { location.hash = '#/clientes'; return; }
  setTimeout(() => $$('[data-cond]').forEach((b) => b.onclick = () => condicionalAcertoSheet(S.condicionais.find((x) => x.id === b.dataset.cond))), 0);
  setHeader('Cliente', { back: true });
  const ms = customerMoves(c.id).sort((a, b) => b.date.localeCompare(a.date));
  const pcs = ms.reduce((a, m) => a + m.qty, 0);
  const spent = ms.reduce((a, m) => a + m.qty * m.unitPrice, 0);
  const visits = new Set(ms.map((m) => dayKey(m.date))).size;
  const count = (fn) => { const o = {}; ms.forEach((m) => { const k = fn(m); if (k) o[k] = (o[k] || 0) + m.qty; }); return Object.entries(o).sort((a, b) => b[1] - a[1]); };
  const colors = count((m) => m.snap.color);
  const sizes = count((m) => m.snap.size);
  const types = count((m) => (getProduct(m.productId) || {}).category);
  const debt = debtOf(c.id);
  const open = salesOf(c.id).filter((s) => balanceOf(s) > 0).sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
  // Histórico agrupado por dia
  const byDay = {};
  ms.forEach((m) => { (byDay[dayKey(m.date)] = byDay[dayKey(m.date)] || []).push(m); });

  app.innerHTML = `
    <div class="card">
      <div class="row"><div class="thumb">${esc(initials(c.name))}</div>
        <div class="grow"><h2>${esc(c.name)}</h2>
          <div class="small muted">${[c.phone, c.email, c.instagram, c.size ? `usa ${c.size}` : '', c.shoe ? `calça ${c.shoe}` : '', c.birthday ? `aniv. ${c.birthday}` : ''].filter(Boolean).map(esc).join(' · ') || 'sem contato'}</div></div></div>
      ${c.notes ? `<p class="small" style="margin:10px 0 0">${esc(c.notes)}</p>` : ''}
      ${c.credito > 0 ? `<div class="alert ok" style="margin:10px 0 0">Crédito na loja: <b>${money(c.credito)}</b>. Aparece para usar na próxima compra dela.</div>` : ''}
      ${condHistoricoHTML(c.id)}
      <div class="btn-row compact" style="margin-top:12px">
        ${c.phone ? `<button class="btn wa" id="chat">${ic('chat')} WhatsApp</button>` : ''}
        ${validEmail(c.email) ? `<button class="btn mail" id="mailC">${ic('mail')} E-mail</button>` : ''}
        <button class="btn secondary" id="editC">Editar</button>
      </div>
    </div>
    <div class="kpis">
      <div class="kpi ok"><b>${money(spent)}</b><span>Total comprado</span></div>
      <div class="kpi"><b>${pcs}</b><span>Peças · ${visits} visita${visits === 1 ? '' : 's'}</span></div>
      <div class="kpi ${debt ? (open.some(isOverdue) ? 'bad' : 'warn') : ''}"><b>${money(debt)}</b><span>Em aberto (fiado)</span></div>
      <div class="kpi"><b>${ms[0] ? fmtDay(ms[0].date).slice(0, 5) : '—'}</b><span>Última compra</span></div>
    </div>

    ${debt ? `<div class="section-title">Fiado em aberto</div>
      <div class="card">
        ${open.map((s) => `<div class="row between" style="padding:6px 0;border-bottom:1px solid var(--line)">
          <div class="small">Compra de ${fmtDay(s.date)}<br><span class="muted">Total ${money(s.total)} · pago ${money(paidOf(s))}</span></div>
          <div style="text-align:right"><b>${money(balanceOf(s))}</b><br>${s.dueDate ? `<span class="badge ${isOverdue(s) ? 'bad' : 'warn'}">${isOverdue(s) ? 'venceu' : 'vence'} ${fmtDay(s.dueDate + 'T12:00:00').slice(0, 5)}</span>` : ''}</div></div>`).join('')}
        <div class="btn-row" style="margin-top:12px">
          <button class="btn ok" id="payDebt">Registrar pagamento</button>
        </div>
        ${sendButtons(c, 'charge', 'Lembrar do pagamento')}
      </div>` : ''}

    ${ms.length ? `
      <div class="section-title">O que ${esc(firstName(c.name))} mais compra</div>
      <div class="card">
        <div class="small muted" style="margin-bottom:4px">Cores</div>${rankBars(colors, pcs, true)}
        <div class="small muted" style="margin:12px 0 4px">Tamanhos</div>${rankBars(sizes, pcs, false)}
        ${types.length ? `<div class="small muted" style="margin:12px 0 4px">Tipos de peça</div>${rankBars(types, pcs, false)}` : ''}
      </div>
      ${sendButtons(c, 'thanksLast', 'Agradecer a última compra')}
      <div class="section-title">Histórico de compras</div>
      ${Object.entries(byDay).map(([d, list]) => `
        <div class="day-head">${fmtDay(list[0].date)} · ${money(list.reduce((a, m) => a + m.qty * m.unitPrice, 0))}${list[0].payment ? ` · ${PAY[list[0].payment] || ''}` : ''}</div>
        <div class="list">${list.map((m) => { const p = getProduct(m.productId); return `
          <a class="list-item" ${p ? `href="#/produto/${p.id}"` : ''}>${thumbHTML(p || { name: m.snap.name })}
            <div class="grow"><div class="ellipsis"><b>${esc(m.snap.name)}</b></div>
              <div class="small muted">${swatch(m.snap.color)}${esc(m.snap.color || '—')} · Tam. ${esc(m.snap.size || '—')}${m.qty > 1 ? ` · ${m.qty} un.` : ''}</div></div>
            <span class="small"><b>${money(m.qty * m.unitPrice)}</b></span></a>`; }).join('')}</div>`).join('')}`
    : '<div class="empty"><span class="big-emoji">' + ic('bag') + '</span>Nenhuma compra registrada ainda</div>'}
    <button class="btn danger block" style="margin-top:20px" id="delC">Excluir cliente</button>`;

  const chat = $('#chat'); if (chat) chat.onclick = () => openWhatsApp(c.phone, `Oi, ${firstName(c.name)}! Aqui é da ${brand().name} 😊`);
  $('#editC').onclick = () => customerFormSheet(c, () => { closeSheet(); viewCustomer(c.id); });
  const mc = $('#mailC'); if (mc) mc.onclick = () => openEmail(c.email, `${brand().name}`, `Oi, ${firstName(c.name)}! Aqui é da ${brand().name} 😊`);
  bindSend(app, c, 'charge', `Lembrete de pagamento — ${brand().name}`, () => debtText(c), () => { c.lastCharge = new Date().toISOString(); save(); });
  if (ms.length) bindSend(app, c, 'thanksLast', `Obrigada pela sua compra na ${brand().name}! 💛`, () => thanksText(c, ms[0].date));
  const pd = $('#payDebt'); if (pd) pd.onclick = () => payDebtSheet(c);
  $('#delC').onclick = async () => {
    if (!(await confirmSheet('Excluir cliente?', `${esc(c.name)} sai da lista. As vendas continuam no histórico da loja.${debt ? ` <b>Atenção: ela ainda deve ${money(debt)}.</b>` : ''}`, 'Excluir', true))) return;
    S.customers = S.customers.filter((x) => x.id !== c.id);
    save(); toast('Cliente excluída'); location.hash = '#/clientes';
  };
}

function payDebtSheet(c) {
  const debt = debtOf(c.id);
  openSheet(`
    <h3>Pagamento de ${esc(firstName(c.name))}</h3>
    <p class="small muted">Em aberto: <b>${money(debt)}</b></p>
    <label class="field"><span>Valor pago (R$)</span><input id="pv" inputmode="decimal" value="${debt.toFixed(2).replace('.', ',')}"></label>
    <label class="field"><span>Pago com</span><div class="chips wrap" id="pm">${['pix', 'dinheiro', 'debito', 'credito'].map((k, i) => `<button type="button" class="chip big ${i ? '' : 'active'}" data-m="${k}">${PAY[k]}</button>`).join('')}</div></label>
    <div class="btn-row"><button class="btn ghost" id="pc">Cancelar</button><button class="btn ok" id="pok">Registrar</button></div>`, (sh) => {
    let method = 'pix';
    $$('#pm [data-m]', sh).forEach((b) => b.onclick = () => { method = b.dataset.m; $$('#pm [data-m]', sh).forEach((x) => x.classList.toggle('active', x === b)); });
    $('#pc', sh).onclick = closeSheet;
    $('#pok', sh).onclick = () => {
      let left = Math.min(num($('#pv', sh).value), debt);
      if (left <= 0) return toast('Informe o valor pago.');
      const paidNow = left;
      // abate das compras mais antigas primeiro
      salesOf(c.id).filter((s) => balanceOf(s) > 0).sort((a, b) => a.date.localeCompare(b.date)).forEach((s) => {
        if (left <= 0) return;
        const part = Math.min(left, balanceOf(s));
        s.payments.push({ date: new Date().toISOString(), amount: round2(part), method });
        left = round2(left - part);
      });
      save(); closeSheet();
      const rest = debtOf(c.id);
      toast(rest ? `Pagamento de ${money(paidNow)} registrado. Ainda deve ${money(rest)}.` : `Tudo pago. ${firstName(c.name)} não deve mais nada.`, 3500);
      viewCustomer(c.id);
    };
  });
}


// ---------- Scanner de código de barras ----------
// Dois modos: "sell" (Venda: abre a peça para registrar a venda) e
// "in" (Entrada: cada bipe soma +1 no estoque, sem fechar a câmera).
let scanner = null, scanCtx = null, scanBusy = false;
let scanMode = 'sell';
let entradaLog = [];             // [{ variantId, moveIds: [] }] da entrada em andamento
let lastIn = { code: '', seen: 0 }; // a mesma etiqueta parada na frente da câmera conta só uma vez
let resumeScanAfterForm = null;  // volta ao scanner depois de cadastrar um código novo
const SAME_CODE_GAP = 1200; // a etiqueta precisa sair da câmera por esse tempo para contar de novo
const logCount = (e) => e.moveIds.reduce((a, id) => a + ((S.moves.find((m) => m.id === id) || {}).qty || 0), 0);

function setScanMode(mode) {
  scanMode = mode;
  const field = scanCtx && scanCtx.mode === 'field';
  $('#modeToggle').hidden = field;
  $$('#modeToggle [data-mode]').forEach((b) => {
    b.classList.toggle('on', b.dataset.mode === mode);
    b.setAttribute('aria-selected', b.dataset.mode === mode);
  });
  const isIn = !field && mode === 'in';
  $('.scan-box').classList.toggle('mode-in', isIn);
  $('#scanOverlay').classList.toggle('sc-in', isIn);
  $('#scanTileSell').hidden = field || isIn; $('#scanTileIn').hidden = !isIn; $('#scanTileField').hidden = !field;
  $('#scanTitle').textContent = field ? 'Ler código' : isIn ? 'Entrada' : 'Venda';
  $('#scanSub').textContent = field ? 'Bipe a etiqueta para preencher o código da peça.'
    : isIn ? 'Bipe as peças que chegaram para somar no estoque.' : 'Registre os produtos que a cliente está levando.';
  $('#scanHint').textContent = field ? 'Aponte a câmera para o código de barras da etiqueta.'
    : 'Aponte a câmera para o código de barras ou QR Code. Cada bipe soma 1; para outra peça igual, tire a etiqueta da câmera e aponte de novo.';
  const qk = $('#scanQuick'); if (qk) qk.hidden = field || mode !== 'sell';
  const pk = $('#scanPick'); if (pk) pk.hidden = field;
  $('#scanFlash').hidden = true;
  drawEntradaLog();
}

async function openScanner(ctx = {}) {
  if (typeof exigirPlano === 'function' && !exigirPlano()) return;
  scanCtx = ctx.mode === 'field' ? ctx : null;
  scanBusy = false;
  document.body.classList.toggle('scan-top', !!ctx.overSheet);
  $('#scanOverlay').hidden = false;
  $('#manualCode').value = '';
  setScanMode(ctx.mode === 'in' ? 'in' : 'sell');
  ligarCamera();
}

// Liga a câmera dentro do quadro "Escaneie o produto". Tocar no quadro tenta de novo.
let cameraLigando = false;
async function ligarCamera() {
  if (scanner || cameraLigando) return; // já ligada ou ligando
  const hint = $('#scanHint');
  if (!window.Html5Qrcode) {
    hint.textContent = 'Leitor indisponível (sem internet na primeira abertura). Digite o código abaixo.';
    return;
  }
  cameraLigando = true;
  $('#scanCard').classList.add('ligando');
  hint.textContent = 'Ligando a câmera… Se o navegador perguntar, toque em Permitir.';
  try {
    const F = window.Html5QrcodeSupportedFormats;
    scanner = new Html5Qrcode('reader', {
      verbose: false,
      useBarCodeDetectorIfSupported: true,
      formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.CODE_93, F.ITF, F.CODABAR, F.QR_CODE],
    });
    await scanner.start(
      { facingMode: 'environment' },
      { fps: 12, qrbox: (w, h) => ({ width: Math.min(w * 0.85, 360), height: Math.max(150, Math.min(h * 0.7, w * 0.85, 280)) }), aspectRatio: 1.333 },
      (text) => handleCode(text, 'camera'),
      () => {}
    );
    if ($('#scanOverlay').hidden) { closeScanner(); return; } // fechou enquanto ligava
    hint.textContent = scanCtx && scanCtx.mode === 'field' ? 'Aponte a câmera para o código de barras da etiqueta.'
      : 'Aponte para o código de barras ou QR Code. Cada bipe soma 1; para outra peça igual, tire a etiqueta da câmera e aponte de novo.';
  } catch (err) {
    const s = scanner; scanner = null;
    try { if (s) s.clear(); } catch (_) {}
    $('#reader').innerHTML = '';
    hint.textContent = 'Não foi possível abrir a câmera. Toque aqui para tentar de novo, permita a câmera no navegador ou digite o código abaixo.';
  } finally {
    cameraLigando = false;
    $('#scanCard').classList.remove('ligando');
  }
}

async function closeScanner() {
  $('#scanOverlay').hidden = true;
  document.body.classList.remove('scan-top');
  if (scanner) {
    const s = scanner; scanner = null;
    try { if (s.isScanning) await s.stop(); s.clear(); } catch (_) {}
  }
}

// Fecha a entrada em andamento e mostra o resumo.
async function finishEntrada() {
  const total = entradaLog.reduce((a, e) => a + logCount(e), 0);
  entradaLog = [];
  await closeScanner();
  if (total) toast(`Entrada concluída: ${total} peça${total > 1 ? 's' : ''} somada${total > 1 ? 's' : ''} ao estoque`, 3000);
  render();
}

async function handleCode(raw, source = 'camera') {
  if (typeof exigirPlano === 'function' && !planoLiberado()) { closeScanner(); exigirPlano(); return; }
  const code = normCode(raw); if (!code) return;

  // Ler código para preencher um campo do cadastro
  if (scanCtx && scanCtx.mode === 'field') {
    if (scanBusy) return; scanBusy = true; beep(); vibrate();
    const ctx = scanCtx; scanCtx = null;
    await closeScanner(); scanBusy = false;
    ctx.onCode(code); toast(`Código lido: ${code}`);
    return;
  }

  // ENTRADA: soma +1 e continua com a câmera aberta
  if (scanMode === 'in' && !$('#scanOverlay').hidden) {
    const now = Date.now();
    if (source === 'camera' && code === lastIn.code && now - lastIn.seen < SAME_CODE_GAP) { lastIn.seen = now; return; }
    lastIn = { code, seen: now };
    const hit = findByBarcode(code);
    if (hit) {
      addEntrada(hit.variant, 1);
      beep(); vibrate();
      return;
    }
    if (scanBusy) return; scanBusy = true;
    vibrate([80, 60, 80]);
    await closeScanner(); scanBusy = false;
    notFoundSheet(code, 'in');
    return;
  }

  // VENDA: cada bipe põe 1 peça na lista da venda, sem fechar a câmera
  if (!$('#scanOverlay').hidden) {
    const now = Date.now();
    if (source === 'camera' && code === lastIn.code && now - lastIn.seen < SAME_CODE_GAP) { lastIn.seen = now; return; }
    lastIn = { code, seen: now };
    const hit = findByBarcode(code);
    if (hit) { addVendaScan(hit.variant); return; }
    if (scanBusy) return; scanBusy = true;
    vibrate([80, 60, 80]);
    await closeScanner(); scanBusy = false;
    notFoundSheet(code, 'sell');
    return;
  }
  const hit = findByBarcode(code);
  if (hit) { showSellSheet(hit.variant, { fromScan: true }); return; }
  notFoundSheet(code, 'sell');
}

// Bipe na venda: 1 peça na sacola, pelo preço da etiqueta (desconto vai no fechamento).
function addVendaScan(v) {
  const p = getProduct(v.productId);
  const fl = $('#scanFlash');
  if (!cartAdd(v, 1, round2(p.price || 0))) {
    vibrate([80, 60, 80]);
    fl.className = 'scan-flash warn'; fl.hidden = false;
    fl.textContent = v.qty <= 0 ? `${p.name} — ${v.color || '—'} · ${v.size || '—'} está esgotada.` : `Só há ${v.qty} em estoque desta peça.`;
    return;
  }
  beep(); vibrate();
  fl.className = 'scan-flash'; fl.hidden = false;
  fl.innerHTML = `${esc(p.name)} — ${esc(v.color || '—')} · ${esc(v.size || '—')} · ${money(p.price || 0)}`;
  void fl.offsetWidth;
  drawEntradaLog();
}
function vendaQtd(idx, delta) {
  const it = cart().items[idx]; if (!it) return;
  if (delta > 0 && !it.quick) {
    const v = getVariant(it.variantId); if (!v) return;
    const inCart = cart().items.filter((i) => i.variantId === v.id).reduce((a, i) => a + i.qty, 0);
    if (v.qty < inCart + 1) { toast(`Só há ${v.qty} em estoque.`); return; }
  }
  it.qty += delta;
  if (it.qty <= 0) cart().items.splice(idx, 1);
  save(); drawCartBar(); drawEntradaLog();
}

// Soma peças no estoque de uma variação e registra na lista da entrada atual.
function addEntrada(v, qty, note = 'Entrada por bipe') {
  const p = getProduct(v.productId);
  v.qty += qty;
  const m = addMove('entrada', v, qty, p.cost || 0, note);
  save();
  let e = entradaLog.find((x) => x.variantId === v.id);
  if (!e) { e = { variantId: v.id, moveIds: [] }; entradaLog.unshift(e); }
  else { entradaLog.splice(entradaLog.indexOf(e), 1); entradaLog.unshift(e); }
  e.moveIds.push(m.id);
  const fl = $('#scanFlash');
  fl.className = 'scan-flash'; fl.hidden = false;
  fl.innerHTML = `+${qty} ${esc(p.name)} — ${esc(v.color || '—')} · ${esc(v.size || '—')}<br><small>Agora: ${v.qty} em estoque</small>`;
  void fl.offsetWidth; // reinicia a animação
  drawEntradaLog();
}

function undoEntrada(variantId) {
  const e = entradaLog.find((x) => x.variantId === variantId); if (!e) return;
  const mid = e.moveIds[e.moveIds.length - 1];
  const m = S.moves.find((x) => x.id === mid);
  const v = getVariant(variantId);
  if (v) v.qty = Math.max(0, v.qty - 1);
  if (m) m.qty -= 1;
  if (!m || m.qty <= 0) { e.moveIds.pop(); S.moves = S.moves.filter((x) => x.id !== mid); }
  if (!e.moveIds.length) entradaLog = entradaLog.filter((x) => x !== e);
  save();
  const fl = $('#scanFlash');
  fl.className = 'scan-flash warn'; fl.hidden = false;
  fl.textContent = v ? `−1 desfeito. Agora: ${v.qty} em estoque` : '−1 desfeito';
  drawEntradaLog();
}

function drawEntradaLog() {
  const field = !!(scanCtx && scanCtx.mode === 'field');
  $('#scanLog').hidden = field; $('#finishIn').hidden = field;
  if (field) return;
  const vazio = (t) => `<div class="sc-empty">${ic('info')}<span>${t}</span></div>`;
  const qtyBtns = (a, b, n) => `<div class="sc-qty"><button type="button" ${a} aria-label="Menos uma">${ic('minus')}</button><b>${n}</b><button type="button" ${b} aria-label="Mais uma">${ic('plus')}</button></div>`;
  const itens = (n) => `${n} ${n === 1 ? 'item' : 'itens'}`;
  if (scanMode === 'in') {
    const total = entradaLog.reduce((a, e) => a + logCount(e), 0);
    $('#logTitle').textContent = 'Itens da entrada';
    $('#logSub').textContent = 'Peças que vão somar no estoque.';
    $('#logTotal').textContent = itens(total);
    $('#logList').innerHTML = entradaLog.length ? entradaLog.map((e) => {
      const v = getVariant(e.variantId); if (!v) return '';
      const p = getProduct(v.productId);
      return `<div class="sc-item">${thumbHTML(p)}
        <div class="sc-it"><b>${esc(p.name)}</b><span>${swatch(v.color)}${esc(v.color || '—')} / ${esc(v.size || '—')} · agora ${v.qty}</span>
          <button type="button" class="sc-more" data-morevar="${p.id}">+ outra cor ou tamanho</button></div>
        ${qtyBtns(`data-undo="${v.id}"`, `data-again="${v.id}"`, logCount(e))}</div>`;
    }).join('') : vazio('Nenhuma peça bipada ainda.');
    $$('#logList [data-undo]').forEach((b) => b.onclick = () => undoEntrada(b.dataset.undo));
    $$('#logList [data-again]').forEach((b) => b.onclick = () => { const v = getVariant(b.dataset.again); if (v) addEntrada(v, 1, 'Entrada manual'); });
    $$('#logList [data-morevar]').forEach((b) => b.onclick = async () => { await closeScanner(); gradeSheet(getProduct(b.dataset.morevar), 'in'); });
    $('#finishTxt').textContent = total ? 'Concluir entrada' : 'Fechar';
    $('#finishIn').disabled = false;
    return;
  }
  const its = brand() ? cart().items : [];
  const n = its.reduce((a, i) => a + i.qty, 0);
  $('#logTitle').textContent = 'Itens da venda';
  $('#logSub').textContent = 'Produtos que serão vendidos.';
  $('#logTotal').textContent = itens(n);
  $('#logList').innerHTML = its.length ? its.map((it, idx) => {
    const v = it.quick ? null : getVariant(it.variantId);
    const p = v ? getProduct(v.productId) : null;
    const nome = p ? p.name : (it.name || 'Peça');
    const cor = v ? v.color : it.color, tam = v ? v.size : it.size;
    return `<div class="sc-item">${thumbHTML(p || { name: nome })}
      <div class="sc-it"><b>${esc(nome)}</b><span>${cor ? swatch(cor) : ''}${esc(cor || '—')} / ${esc(tam || '—')} · ${money(it.price)}</span></div>
      ${qtyBtns(`data-vq="${idx}" data-d="-1"`, `data-vq="${idx}" data-d="1"`, it.qty)}</div>`;
  }).join('') + `<div class="sc-total"><span>Total</span><b>${money(cartSubtotal())}</b></div>` : vazio('Nenhum produto adicionado ainda.');
  $$('#logList [data-vq]').forEach((b) => b.onclick = () => vendaQtd(+b.dataset.vq, +b.dataset.d));
  $('#finishTxt').textContent = 'Finalizar venda';
  $('#finishIn').disabled = !n;
}

// Depois de cadastrar/vincular um código novo: segue o fluxo do modo em que estava.
function afterNewCode(v, mode, alreadyCounted = false) {
  if (mode === 'in') {
    lastIn = { code: v.barcode, seen: Date.now() }; // não contar de novo a etiqueta que acabou de ser cadastrada
    if (alreadyCounted) {
      // a quantidade já entrou no estoque pelo cadastro: só registra na lista da entrada
      const m = S.moves.filter((x) => x.variantId === v.id && x.type === 'entrada').pop();
      if (m) entradaLog.unshift({ variantId: v.id, moveIds: [m.id] });
    }
    closeSheet();
    openScanner({ mode: 'in' }).then(() => { if (!alreadyCounted) addEntrada(v, 1); });
  } else {
    lastIn = { code: v.barcode, seen: Date.now() };
    closeSheet();
    openScanner({ mode: 'sell' }).then(() => addVendaScan(v));
  }
}

// ----- Tipo e características da peça -----
const PIECE_TYPES = ['Blusa', 'Camiseta', 'Camisa', 'Regata', 'Body', 'Cropped', 'Moletom', 'Casaco', 'Jaqueta', 'Vestido', 'Saia', 'Calça', 'Short', 'Macacão', 'Conjunto', 'Pijama'];
const FEATURE_GROUPS = [
  ['Fechamento', ['Botão', 'Zíper', 'Amarração']],
  ['Capuz', ['Com touca/capuz', 'Sem touca', 'Com gorro']],
  ['Estação', ['Verão', 'Outono', 'Inverno', 'Primavera', 'Meia-estação', 'Todas as estações']],
  ['Tecido', ['Malha', 'Algodão', 'Viscose', 'Sarja', 'Jeans', 'Linho', 'Tricô', 'Moletom', 'Seda', 'Couro', 'Peluciado por dentro', 'Forrado']],
  ['Estampa', ['Lisa', 'Estampada', 'Listrada', 'Xadrez', 'Floral', 'Poá', 'Animal print', 'Bordada', 'Com brilho']],
  ['Manga', ['Sem manga', 'Manga curta', 'Manga 3/4', 'Manga longa']],
  ['Modelo', ['Gola careca', 'Gola alta', 'Gola V', 'Ombro a ombro', 'Oversized', 'Com bolso', 'Com fenda', 'Plus size']],
];
const normTxt = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Grupos completos de características (cadastro de produto, em sanfona com busca)
const FEATURE_GROUPS_FULL = [
  ['Fechamento', ['Botão', 'Zíper', 'Amarração', 'Elástico', 'Colchete', 'Velcro', 'Sem fechamento']],
  ['Capuz', ['Com touca/capuz', 'Sem touca', 'Com gorro']],
  ['Tecido', ['Malha', 'Algodão', 'Linho', 'Viscose', 'Sarja', 'Jeans', 'Crepe', 'Seda', 'Cetim', 'Tricô', 'Moletom', 'Couro', 'Tule', 'Renda']],
  ['Estampa', ['Lisa', 'Estampada', 'Listrada', 'Xadrez', 'Floral', 'Poá', 'Animal print', 'Geométrica', 'Abstrata', 'Tie-dye', 'Bordada', 'Com brilho']],
  ['Manga', ['Sem manga', 'Alça fina', 'Alça larga', 'Manga curta', 'Manga 3/4', 'Manga longa', 'Bufante', 'Princesa', 'Sino', 'Morcego']],
  ['Gola e decote', ['Gola careca', 'Gola V', 'Gola alta', 'Gola polo', 'Gola camisa', 'Canoa', 'Quadrada', 'Coração', 'Tomara que caia', 'Ombro a ombro', 'Frente única']],
  ['Modelagem', ['Justa', 'Slim', 'Reta', 'Solta', 'Oversized', 'Acinturada', 'Evasê', 'Wide leg', 'Flare', 'Pantalona', 'Cropped', 'Plus size']],
  ['Comprimento', ['Cropped', 'Curto', 'Regular', 'Alongado', 'Midi', 'Longo', 'Maxi']],
  ['Acabamento', ['Bordado', 'Renda', 'Babado', 'Franzido', 'Plissado', 'Pala', 'Aplicações', 'Recortes', 'Franjas', 'Com bolso', 'Com fenda']],
  ['Forro e transparência', ['Forrado', 'Sem forro', 'Parcialmente forrado', 'Peluciado por dentro', 'Transparente', 'Sem transparência', 'Semitransparente']],
  ['Estação', ['Verão', 'Outono', 'Inverno', 'Primavera', 'Meia-estação', 'Todas as estações']],
];
function featGroups(tags) {
  const known = new Set(FEATURE_GROUPS_FULL.flatMap(([, l]) => l));
  return [...FEATURE_GROUPS_FULL.map(([g, l]) => [g, [...l]]), ['Outras características', [...tags].filter((t) => !known.has(t))]];
}
function featAccHTML(groups) {
  return groups.map(([g], gi) => `<div class="grp" data-g="${gi}">
    <button type="button" class="grp-h"><div><b>${esc(g)}</b><small data-cnt></small></div>${ic('chev')}</button>
    <div class="grp-sel" data-sel></div>
    <div class="grp-b"><input type="search" data-q placeholder="Pesquisar opção…" autocomplete="off"><div class="grp-opts" data-opts></div>
    <button type="button" class="grp-add" data-add>＋ Adicionar outra opção</button></div></div>`).join('');
}
function bindFeatAcc(root, groups, tags, onChange) {
  $$('.grp', root).forEach((el) => {
    const list = groups[+el.dataset.g][1];
    const head = () => {
      const sel = list.filter((o) => tags.has(o));
      $('[data-cnt]', el).textContent = sel.length ? `${sel.length} selecionada${sel.length > 1 ? 's' : ''}` : 'Toque para escolher';
      $('[data-sel]', el).innerHTML = sel.map((o) => `<span class="pill">${esc(o)}</span>`).join('');
    };
    const draw = () => {
      const q = normTxt($('[data-q]', el).value);
      $('[data-opts]', el).innerHTML = list.filter((o) => normTxt(o).includes(q)).map((o) => `<button type="button" class="grp-opt ${tags.has(o) ? 'on' : ''}" data-o="${esc(o)}"><span class="ck">${ic('tick')}</span>${esc(o)}</button>`).join('') || '<p class="small muted" style="margin:6px 2px">Nenhuma opção. Use “Adicionar outra opção”.</p>';
      $$('[data-o]', el).forEach((b) => b.onclick = () => { const o = b.dataset.o; if (tags.has(o)) tags.delete(o); else tags.add(o); head(); draw(); onChange && onChange(); });
    };
    $('.grp-h', el).onclick = () => el.classList.toggle('open');
    $('[data-q]', el).oninput = draw;
    $('[data-add]', el).onclick = () => {
      const o = (prompt(`Nova opção para "${groups[+el.dataset.g][0]}"`) || '').trim(); if (!o) return;
      if (!list.includes(o)) list.push(o);
      tags.add(o); head(); draw(); onChange && onChange();
    };
    head(); draw();
  });
}

// HTML do bloco de detalhes. withType: mostra a escolha do tipo (no cadastro rápido).
function detailsHTML({ type = '', tags = [], description = '', audio = '', withType = true, withTags = true } = {}) {
  const extra = tags.filter((t) => !FEATURE_GROUPS.some(([, l]) => l.includes(t)));
  return `
    ${withType ? `<label class="field"><span>Tipo de peça</span>
      <div class="chips wrap" data-type>${PIECE_TYPES.map((t) => `<button type="button" class="chip ${t === type ? 'active' : ''}" data-val="${esc(t)}">${esc(t)}</button>`).join('')}</div></label>` : ''}
    ${withTags ? `    <div class="field"><span class="flabel">Características <small class="muted">(toque em quantas quiser)</small></span>
      ${FEATURE_GROUPS.map(([g, list]) => `<div class="fgroup"><small>${g}</small>
        <div class="chips wrap" data-tags>${list.map((t) => `<button type="button" class="chip ${tags.includes(t) ? 'active' : ''}" data-val="${esc(t)}">${esc(t)}</button>`).join('')}
          <button type="button" class="chip outro" data-outro>+ Outro</button></div>
        <div class="input-with-btn mini" data-outrobox hidden><input placeholder="Outro (${esc(g.toLowerCase())})"><button type="button" class="btn secondary">OK</button></div></div>`).join('')}
      <div class="fgroup"><small>Outras</small>
        <div class="chips wrap" data-tags data-extra>${extra.map((t) => `<button type="button" class="chip active" data-val="${esc(t)}">${esc(t)}</button>`).join('')}</div>
        <div class="input-with-btn"><input data-newtag placeholder="Outra característica (ex.: Com cinto)"><button type="button" class="btn secondary" data-addtag>+</button></div></div>
    </div>` : ''}
    <label class="field"><span>Descrição</span>
      <textarea data-desc rows="2" placeholder="Fale ou escreva detalhes da peça">${esc(description)}</textarea></label>
    <div class="voice">
      <button type="button" class="btn secondary block" data-voice>Descrever por voz</button>
      <p class="small muted" data-voice-status hidden></p>
      <div data-audio-box ${audio ? '' : 'hidden'}>${audio ? `<audio controls src="${audio}"></audio><button type="button" class="btn ghost" data-audio-rm>Apagar áudio</button>` : ''}</div>
    </div>`;
}

// Liga os toques e a voz. Retorna um objeto com o estado atual.
function bindDetails(root, init = {}) {
  const st = { type: init.type || '', tags: new Set(init.tags || []), audio: init.audio || '' };
  const desc = $('[data-desc]', root);
  const typeBox = $('[data-type]', root);
  if (typeBox) $$('[data-val]', typeBox).forEach((b) => b.onclick = () => {
    st.type = st.type === b.dataset.val ? '' : b.dataset.val;
    $$('[data-val]', typeBox).forEach((x) => x.classList.toggle('active', x.dataset.val === st.type));
  });
  const bindTag = (b) => b.onclick = () => {
    const t = b.dataset.val;
    if (st.tags.has(t)) st.tags.delete(t); else st.tags.add(t);
    b.classList.toggle('active', st.tags.has(t));
  };
  $$('[data-tags] [data-val]', root).forEach(bindTag);
  // "+ Outro" em cada grupo: escreve e vira uma característica marcada naquele grupo
  $$('[data-outro]', root).forEach((ob) => {
    const grp = ob.closest('.fgroup'); const box = $('[data-outrobox]', grp); const inp = $('input', box);
    ob.onclick = () => { box.hidden = !box.hidden; if (!box.hidden) inp.focus(); };
    const add = () => {
      const t = inp.value.trim(); if (!t) return;
      inp.value = ''; box.hidden = true;
      if (st.tags.has(t)) return;
      st.tags.add(t);
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'chip active'; b.dataset.val = t; b.textContent = t;
      bindTag(b); ob.before(b);
    };
    $('button', box).onclick = add;
    inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  });
  const addTag = () => {
    const inp = $('[data-newtag]', root); const t = inp.value.trim(); if (!t) return;
    inp.value = '';
    if (st.tags.has(t)) return;
    st.tags.add(t);
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip active'; b.dataset.val = t; b.textContent = t;
    bindTag(b); $('[data-extra]', root).appendChild(b);
  };
  if ($('[data-addtag]', root)) $('[data-addtag]', root).onclick = addTag;
  if ($('[data-newtag]', root)) $('[data-newtag]', root).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } };
  const bindAudioRm = () => { const rm = $('[data-audio-rm]', root); if (rm) rm.onclick = () => { st.audio = ''; $('[data-audio-box]', root).hidden = true; $('[data-audio-box]', root).innerHTML = ''; }; };
  bindAudioRm();
  setupVoice(root, desc, st, bindAudioRm);
  st.description = () => desc.value.trim();
  return st;
}

// Voz: se o celular transforma fala em texto, escreve na descrição.
// Se não, grava um áudio que fica salvo na peça.
function setupVoice(root, desc, st, onAudio) {
  const btn = $('[data-voice]', root); const status = $('[data-voice-status]', root);
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, recorder = null, chunks = [];
  const say = (t) => { status.hidden = !t; status.textContent = t; };
  const stopUI = () => { btn.textContent = 'Descrever por voz'; btn.classList.remove('rec'); };

  btn.onclick = async () => {
    // parar o que estiver gravando
    if (rec) { rec.stop(); return; }
    if (recorder) { recorder.stop(); return; }

    if (SR) {
      rec = new SR();
      rec.lang = 'pt-BR'; rec.continuous = true; rec.interimResults = true;
      const base = desc.value.trim();
      let finalTxt = '';
      rec.onresult = (e) => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = e.results[i][0].transcript;
          if (e.results[i].isFinal) finalTxt += t + ' '; else interim += t;
        }
        desc.value = [base, (finalTxt + interim).trim()].filter(Boolean).join(base ? '. ' : '');
        desc.dispatchEvent(new Event('input'));
      };
      rec.onerror = (e) => {
        say(e.error === 'not-allowed' ? 'Permita o uso do microfone nas configurações do navegador.' : 'Não entendi. Tente de novo, falando perto do celular.');
      };
      rec.onend = () => { rec = null; stopUI(); if (!status.textContent.startsWith('Permita')) say(desc.value ? 'Pronto. Confira o texto acima' : ''); };
      try {
        rec.start();
        btn.textContent = '⏹ Parar'; btn.classList.add('rec');
        say('Ouvindo… descreva a peça. Ex.: “moletom com touca, peluciado por dentro, zíper na frente”.');
      } catch (_) { rec = null; say('Não foi possível usar o microfone.'); }
      return;
    }

    // Sem reconhecimento de fala: grava um áudio
    if (!navigator.mediaDevices || !window.MediaRecorder) { say('Este celular não permite gravar áudio aqui. Use o microfone do teclado para ditar.'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunks = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        recorder = null; stopUI();
        const r = new FileReader();
        r.onload = () => {
          st.audio = r.result;
          const box = $('[data-audio-box]', root);
          box.hidden = false;
          box.innerHTML = `<audio controls src="${st.audio}"></audio><button type="button" class="btn ghost" data-audio-rm>Apagar áudio</button>`;
          onAudio && onAudio();
          say('Áudio gravado. Ele fica salvo junto com a peça.');
        };
        r.readAsDataURL(blob);
      };
      recorder.start();
      btn.textContent = '⏹ Parar gravação'; btn.classList.add('rec');
      say('Gravando… descreva a peça e toque em Parar. (Até 1 minuto.)');
      setTimeout(() => recorder && recorder.state === 'recording' && recorder.stop(), 60000);
    } catch (_) { recorder = null; stopUI(); say('Permita o uso do microfone nas configurações do navegador.'); }
  };
}

// ----- Cadastro rápido de código novo -----
const QUICK_COLORS = ['Preto', 'Branco', 'Off white', 'Bege', 'Cinza', 'Azul marinho', 'Jeans', 'Rosa', 'Vermelho', 'Verde'];
const QUICK_SIZES = ['PP', 'P', 'M', 'G', 'GG'];

// Cores mais usadas na marca primeiro, depois as cores comuns.
function colorOptions(extra = []) {
  const count = {};
  S.variants.forEach((v) => {
    const p = getProduct(v.productId);
    if (p && p.brandId === S.currentBrandId && v.color) count[v.color] = (count[v.color] || 0) + 1;
  });
  const used = Object.keys(count).sort((a, b) => count[b] - count[a]);
  const seen = new Set(); const out = [];
  for (const c of [...extra, ...used, ...QUICK_COLORS]) {
    const k = c.toLowerCase(); if (seen.has(k)) continue; seen.add(k); out.push(c);
  }
  return out.slice(0, 14);
}

// Bloco de escolha de cor e tamanho com toques (chips) + campo "outra".
function pickerHTML(colors) {
  return `
    <label class="field"><span>Cor</span>
      <div class="chips wrap" data-pick="color">${colors.map((c) => `<button type="button" class="chip" data-val="${esc(c)}">${swatch(c)}${esc(c)}</button>`).join('')}</div>
      <input data-other="color" list="dl-color2" placeholder="Outra cor">
      <datalist id="dl-color2">${Object.keys(COLORS).map((c) => `<option value="${esc(c[0].toUpperCase() + c.slice(1))}">`).join('')}</datalist></label>
    <label class="field"><span>Tamanho</span>
      <div class="chips wrap" data-pick="size">${[...QUICK_SIZES, 'XG', 'Único'].map((s) => `<button type="button" class="chip big" data-val="${s}">${s}</button>`).join('')}</div>
      <input data-other="size" placeholder="Outro tamanho"></label>`;
}
function bindPicker(sh) {
  const val = { color: '', size: '' };
  ['color', 'size'].forEach((k) => {
    const chips = $$(`[data-pick="${k}"] [data-val]`, sh);
    const other = $(`[data-other="${k}"]`, sh);
    chips.forEach((b) => b.onclick = () => {
      val[k] = b.dataset.val; other.value = '';
      chips.forEach((x) => x.classList.toggle('active', x === b));
    });
    other.oninput = () => { val[k] = other.value.trim(); chips.forEach((x) => x.classList.remove('active')); };
  });
  return val;
}

// Produtos cujo código de barras é "vizinho" deste: fornecedores costumam numerar
// em sequência as cores/tamanhos do mesmo modelo (ex.: ...4501 P, ...4502 M).
function familySuggestions(code) {
  code = normCode(code);
  const pids = new Set(productsOf().map((p) => p.id));
  const best = {};
  const numeric = /^\d{8,14}$/.test(code);
  const body = numeric ? Number(code.slice(0, -1)) : 0; // ignora o dígito verificador
  for (const v of S.variants) {
    if (!pids.has(v.productId) || !v.barcode || v.barcode === code) continue;
    let score = null;
    if (numeric && /^\d+$/.test(v.barcode) && v.barcode.length === code.length) {
      const d = Math.abs(Number(v.barcode.slice(0, -1)) - body);
      if (d <= 60) score = d;
    } else if (!numeric) {
      let i = 0; while (i < code.length && code[i] === v.barcode[i]) i++;
      if (i >= Math.max(4, code.length - 4)) score = code.length - i;
    }
    if (score !== null && (best[v.productId] === undefined || score < best[v.productId])) best[v.productId] = score;
  }
  return Object.entries(best).sort((a, b) => a[1] - b[1]).slice(0, 3).map(([pid]) => getProduct(pid));
}

function notFoundSheet(code, mode, draft = null) {
  const other = S.brands.filter((b) => b.id !== S.currentBrandId).map((b) => ({ b, hit: findByBarcode(code, b.id) })).find((x) => x.hit);
  const sugg = familySuggestions(code);
  const names = [...new Set(productsOf().map((p) => p.name))];
  const marcas = [...new Set(productsOf().map((p) => (p.maker || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  openSheet(`
    <h3>Código novo</h3><div class="code" style="font-size:14px;margin:2px 0 10px;word-break:break-all">${esc(code)}</div>
    ${other ? `<div class="alert warn">Esse código está cadastrado na marca <b>${esc(other.b.name)}</b> ("${esc(other.hit.product.name)}").</div>` : ''}
    ${sugg.length ? `
      <div class="suggest">
        <div class="small"><b>Parece ser a mesma peça de:</b> <span class="muted">(código parecido)</span></div>
        ${sugg.map((p) => `<button class="list-item" data-same="${p.id}">${thumbHTML(p)}
          <div class="grow"><b>${esc(p.name)}</b><div class="small muted">${[...new Set(variantsOf(p.id).map((v) => v.color).filter(Boolean))].slice(0, 4).map((c) => swatch(c) + esc(c)).join(' ')}</div></div>
          <span class="btn secondary" style="padding:6px 10px;font-size:13px">É esta</span></button>`).join('')}
      </div>
      <div class="section-title" style="margin-top:14px">Ou é um produto novo</div>` : '<p class="small muted" style="margin:4px 0 12px">Diga uma vez o que é esta peça. Nas próximas vezes o Estocou reconhece sozinho.</p>'}
    ${S.lastQuick && S.lastQuick.brandId === S.currentBrandId && !draft ? `<button type="button" class="btn repeat block" id="qRepeat">↻ Repetir a última: <b>${esc(S.lastQuick.name)}</b>${S.lastQuick.price ? ` · R$ ${esc(S.lastQuick.price)}` : ''}<small>Já preenche nome, marca, preço, tipo e características. Você só escolhe cor e tamanho.</small></button>` : ''}
    <form id="quickF">
      <span class="flabel">Fotos da peça <small class="muted">(opcional, até ${MAX_FOTOS})</small></span>
      <div id="qPhotos" style="margin-bottom:12px"></div>
      ${/^https?:\/\//i.test(code) ? '<p class="small muted" id="qrFotoMsg" style="margin:-6px 0 10px">Buscando a foto do QR code…</p>' : ''}
      <label class="field"><span>Nome da peça</span>
        <textarea name="name" required rows="1" class="autogrow" placeholder="Ex.: Blusa canelada" autocomplete="off" autocapitalize="sentences"></textarea>
        ${names.length ? `<div class="chips" id="nameSugg" hidden></div>` : ''}
      </label>
      <label class="field"><span>Marca</span>
        <input name="maker" placeholder="Ex.: Farm, Colcci, marca própria" autocomplete="off" autocapitalize="words">
        ${marcas.length ? `<div class="chips wrap" id="makerSugg">${marcas.slice(0, 8).map((m) => `<button type="button" class="chip" data-maker="${esc(m)}">${esc(m)}</button>`).join('')}</div>` : ''}
      </label>
      ${pickerHTML(colorOptions())}
      <div class="two">
        <label class="field"><span>Preço de venda (R$)</span><input name="price" inputmode="decimal" placeholder="0,00"></label>
        ${mode === 'in' ? '' : '<label class="field"><span>Quantas tem na loja?</span><input name="qty" type="number" min="1" value="1" inputmode="numeric"></label>'}
      </div>
      <details class="more"><summary>+ Detalhes da peça <small>tipo, botão, zíper, touca, estampa, descrição por voz…</small></summary>
        ${detailsHTML({ withType: true })}
      </details>
      ${mode === 'in' ? '<button class="btn big block ok" value="in">Salvar e somar +1</button>'
        : `<button class="btn big block ok" value="so">Só salvar (cadastrar a peça)</button>
           <button class="btn block sell" value="vender" style="margin-top:8px">Salvar e já vender</button>`}
    </form>
    <div class="stack" style="margin-top:10px">
      <button class="btn ghost block" id="nfAttach">É outra cor/tamanho de um produto que já tenho</button>
      <button class="btn ghost block" id="nfFull">Cadastro completo (foto, fornecedor, tecido…)</button>
      <button class="btn danger block" id="nfBack">Cancelar este cadastro</button>
    </div>`, (sh) => {
    const pick = bindPicker(sh);
    const f = $('#quickF', sh);
    const det = bindDetails(f);
    const photos = [];
    const guardar = () => draftSave({ kind: 'quick', code, mode, name: f.name.value, maker: f.maker.value, price: f.price.value, qty: f.qty ? f.qty.value : '',
      color: pick.color, size: pick.size, type: det.type, tags: [...det.tags], desc: $('[data-desc]', f).value, photos });
    const mudou = () => setTimeout(guardar, 0);
    const drawPh = bindPhotoStrip($('#qPhotos', sh), photos, mudou);
    // QR code com link: busca a foto (e o nome/preço, se houver) e já coloca na peça
    if (/^https?:\/\//i.test(code) && !(draft && (draft.photos || []).length)) qrFoto(code).then((r) => {
      const msg = $('#qrFotoMsg', sh); if (!sh.isConnected || !$('#quickF', sh)) return;
      if (r && r.foto) { photos.unshift(r.foto); drawPh(); mudou(); if (msg) msg.textContent = 'Foto do QR code adicionada'; }
      else if (msg) msg.textContent = 'O QR code não trouxe foto. Tire uma foto da peça, se quiser.';
      if (r && r.titulo && !f.name.value.trim()) { f.name.value = r.titulo; grow(); }
      if (r && r.preco && !f.price.value.trim()) f.price.value = String(r.preco).replace('.', ',');
    });
    // Se digitar o nome de um produto que já existe, usa o preço dele
    const grow = () => { f.name.style.height = 'auto'; f.name.style.height = f.name.scrollHeight + 'px'; };
    f.name.onkeydown = (e) => { if (e.key === 'Enter') e.preventDefault(); };
    f.name.oninput = () => {
      f.name.value = f.name.value.replace(/\n/g, ' ');
      grow();
      const typed = f.name.value.trim().toLowerCase();
      const p = productsOf().find((x) => x.name.toLowerCase() === typed);
      if (p && !f.price.value) f.price.value = (p.price || 0).toFixed(2).replace('.', ',');
      // sugestões de nomes já cadastrados (substitui a lista do navegador, que corta no celular)
      const box = $('#nameSugg', sh); if (!box) return;
      const hits = typed.length >= 2 ? names.filter((n) => n.toLowerCase().includes(typed) && n.toLowerCase() !== typed).slice(0, 4) : [];
      box.hidden = !hits.length;
      box.innerHTML = hits.map((n) => `<button type="button" class="chip" data-name="${esc(n)}">${esc(n)}</button>`).join('');
      $$('[data-name]', box).forEach((b) => b.onclick = () => { f.name.value = b.dataset.name; f.name.oninput(); });
    };
    // Marca: toque numa marca já usada para preencher; filtra enquanto digita
    const mkBox = $('#makerSugg', sh);
    const marcaChips = () => { if (!mkBox) return; const t = normTxt(f.maker.value.trim()); $$('[data-maker]', mkBox).forEach((b) => { b.classList.toggle('active', normTxt(b.dataset.maker) === t); }); };
    if (mkBox) {
      $$('[data-maker]', mkBox).forEach((b) => b.onclick = () => { f.maker.value = f.maker.value.trim() === b.dataset.maker ? '' : b.dataset.maker; marcaChips(); mudou(); });
      f.maker.addEventListener('input', marcaChips);
    }
    f.addEventListener('input', mudou);
    f.addEventListener('click', (e) => { if (e.target.closest('button,.chip')) mudou(); });
    const preencher = (d) => {
      f.name.value = d.name || ''; grow();
      if (d.maker && !f.maker.value.trim()) { f.maker.value = d.maker; marcaChips(); }
      f.price.value = d.price || '';
      if (d.type && det.type !== d.type) { const b = $$('[data-type] [data-val]', f).find((x) => x.dataset.val === d.type); if (b) b.click(); }
      (d.tags || []).forEach((t) => {
        if (det.tags.has(t)) return;
        const b = $$('[data-tags] [data-val]', f).find((x) => x.dataset.val === t);
        if (b) b.click(); else { $('[data-newtag]', f).value = t; $('[data-addtag]', f).click(); }
      });
    };
    const rpt = $('#qRepeat', sh);
    if (rpt) rpt.onclick = () => { preencher(S.lastQuick); rpt.remove(); mudou(); toast('Agora toque na cor e no tamanho'); $('[data-pick="color"]', sh).scrollIntoView({ behavior: 'smooth', block: 'center' }); };
    if (draft) {
      f.name.value = draft.name || ''; grow();
      f.maker.value = draft.maker || ''; marcaChips();
      f.price.value = draft.price || '';
      if (f.qty && draft.qty) f.qty.value = draft.qty;
      ['color', 'size'].forEach((k) => {
        const v = draft[k]; if (!v) return;
        const chip = $$(`[data-pick="${k}"] [data-val]`, sh).find((b) => b.dataset.val === v);
        if (chip) chip.click(); else { const o = $(`[data-other="${k}"]`, sh); o.value = v; o.oninput(); }
      });
      if (draft.type) { const b = $$('[data-type] [data-val]', f).find((x) => x.dataset.val === draft.type); if (b) b.click(); }
      (draft.tags || []).forEach((t) => {
        const b = $$('[data-tags] [data-val]', f).find((x) => x.dataset.val === t);
        if (b) b.click(); else { $('[data-newtag]', f).value = t; $('[data-addtag]', f).click(); }
      });
      $('[data-desc]', f).value = draft.desc || '';
      photos.push(...(draft.photos || [])); drawPh();
      if (draft.type || (draft.tags || []).length || draft.desc) $('details.more', sh).open = true;
      toast('Cadastro recuperado');
    }
    f.onsubmit = (e) => {
      e.preventDefault();
      const soSalvar = e.submitter && e.submitter.value === 'so';
      const name = f.name.value.trim();
      if (!name) return toast('Informe o nome da peça.');
      if (!pick.color && !pick.size) return toast('Escolha a cor e o tamanho.');
      const price = num(f.price.value);
      const maker = f.maker.value.trim();
      let p = productsOf().find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (p && variantsOf(p.id).some((v) => v.color.toLowerCase() === pick.color.toLowerCase() && v.size.toLowerCase() === pick.size.toLowerCase())) {
        return toast(`${p.name} ${pick.color} ${pick.size} já existe. Use “É outra cor/tamanho…” para vincular o código.`, 4000);
      }
      if (!p) {
        p = { id: uid(), brandId: S.currentBrandId, name, ref: '', maker, supplier: '', collection: '', fabric: '',
          cost: 0, price, description: det.description(), category: det.type, tags: [...det.tags], audio: det.audio, photos: photos.slice(0, MAX_FOTOS), photo: photos[0] || '', quick: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        S.products.push(p);
      } else {
        if (price && !p.price) p.price = price;
        if (maker && !p.maker) p.maker = maker;
        if (photos.length) setPhotos(p, [...photosOf(p), ...photos]);
        if (det.type && !p.category) p.category = det.type;
        if (det.tags.size) p.tags = [...new Set([...(p.tags || []), ...det.tags])];
        if (det.description() && !p.description) p.description = det.description();
        if (det.audio && !p.audio) p.audio = det.audio;
      }
      const v = { id: uid(), productId: p.id, color: pick.color, size: pick.size, barcode: normCode(code), qty: 0, min: 1 };
      S.variants.push(v);
      if (mode !== 'in') {
        const q = Math.max(1, int(f.qty.value));
        v.qty = q; addMove('entrada', v, q, 0, 'Cadastro rápido');
      }
      S.lastQuick = { brandId: S.currentBrandId, name: p.name, maker: p.maker || '', price: f.price.value.trim(), type: det.type, tags: [...det.tags] };
      save(); draftClear(); toast('Peça cadastrada');
      if (soSalvar) { closeSheet(); toast(`${p.name} cadastrada. Pode bipar a próxima.`, 3000); openScanner({ mode: 'in' }).then(() => { lastIn = { code: v.barcode, seen: Date.now() }; }); return; }
      afterNewCode(v, mode);
    };
    $$('[data-same]', sh).forEach((b) => b.onclick = () => newVariantSheet(getProduct(b.dataset.same), code, mode));
    $('#nfAttach', sh).onclick = () => attachCodeSheet(code, mode);
    $('#nfFull', sh).onclick = () => { resumeScanAfterForm = { mode, code }; location.hash = `#/form/code:${encodeURIComponent(code)}`; };
    $('#nfBack', sh).onclick = () => { draftClear(); closeSheet(); openScanner({ mode }); };
  });
}

function attachCodeSheet(code, mode = 'sell') {
  const ps = productsOf().sort((a, b) => a.name.localeCompare(b.name));
  openSheet(`
    <h3>Qual peça tem o código ${esc(code)}?</h3>
    <p class="small muted">Toque na cor/tamanho certo. Se a cor ou o tamanho ainda não existe no produto, use “+ Nova cor/tamanho”.</p>
    <input id="aq" type="search" placeholder="Buscar produto" style="margin-bottom:10px">
    <div id="alist"></div>
    <button class="btn ghost block" style="margin-top:12px" id="aqBack">Voltar</button>`, (sh) => {
    $('#aqBack', sh).onclick = () => notFoundSheet(code, mode);
    const draw = () => {
      const q = $('#aq', sh).value.toLowerCase();
      const list = ps.filter((p) => !q || [p.name, p.ref].join(' ').toLowerCase().includes(q));
      $('#alist', sh).innerHTML = list.map((p) => `
        <div class="section-title" style="margin-top:12px">${esc(p.name)}</div>
        <div class="list">
          ${variantsOf(p.id).map((v) => `<button class="list-item" data-v="${v.id}">
            <div class="grow small">${swatch(v.color)}${esc(v.color || '—')} · Tam. <b>${esc(v.size || '—')}</b>
            ${v.barcode ? `<div class="code">já tem o código ${esc(v.barcode)}</div>` : '<div class="code">sem código</div>'}</div>
            <span class="badge ${variantStatus(v).cls}">${v.qty} un.</span></button>`).join('')}
          <button class="list-item" data-newvar="${p.id}"><b style="color:var(--primary)">+ Nova cor/tamanho</b></button>
        </div>`).join('') || '<div class="card muted small">Nenhum produto encontrado.</div>';
      $$('[data-v]', sh).forEach((b) => b.onclick = async () => {
        const v = getVariant(b.dataset.v);
        if (v.barcode && v.barcode !== code &&
          !(await confirmSheet('Trocar o código?', `Esta variação já tem o código ${esc(v.barcode)}. Substituir por ${esc(code)}?`, 'Substituir'))) return attachCodeSheet(code, mode);
        v.barcode = code; save(); toast('Código vinculado');
        afterNewCode(v, mode);
      });
      $$('[data-newvar]', sh).forEach((b) => b.onclick = () => newVariantSheet(getProduct(b.dataset.newvar), code, mode));
    };
    $('#aq', sh).oninput = draw; draw();
  });
}

// Nova cor/tamanho de um produto que já existe: só dois toques.
function newVariantSheet(p, code, mode) {
  const vs = variantsOf(p.id);
  const own = [...new Set(vs.map((v) => v.color).filter(Boolean))];
  openSheet(`
    <div class="row">${thumbHTML(p)}<div class="grow"><h3>${esc(p.name)}</h3>
      <div class="small muted">Código novo <span class="code">${esc(code)}</span> · qual cor e tamanho?</div></div></div>
    <div style="margin-top:12px">${pickerHTML(colorOptions(own))}</div>
    ${mode === 'in' ? '' : `<label class="field"><span>Quantas peças dessa cor/tamanho há na loja (contando esta)?</span><input id="nvQty" type="number" min="1" value="1" inputmode="numeric"></label>`}
    <div class="btn-row"><button class="btn ghost" id="nvCancel">Voltar</button><button class="btn" id="nvOk">${mode === 'in' ? 'Salvar e somar +1' : 'Salvar e vender'}</button></div>`, (sh) => {
    const pick = bindPicker(sh);
    $('#nvCancel', sh).onclick = () => notFoundSheet(code, mode);
    $('#nvOk', sh).onclick = () => {
      if (!pick.color && !pick.size) return toast('Escolha a cor e o tamanho.');
      const dup = vs.find((v) => v.color.toLowerCase() === pick.color.toLowerCase() && v.size.toLowerCase() === pick.size.toLowerCase());
      if (dup) {
        if (dup.barcode) return toast(`${p.name} ${pick.color} ${pick.size} já tem outro código (${dup.barcode}).`, 4000);
        dup.barcode = normCode(code); save(); toast('Código vinculado'); afterNewCode(dup, mode); return;
      }
      const v = { id: uid(), productId: p.id, color: pick.color, size: pick.size, barcode: normCode(code), qty: 0, min: 1 };
      S.variants.push(v);
      if (mode !== 'in') { const q = Math.max(1, int($('#nvQty', sh).value)); v.qty = q; addMove('entrada', v, q, p.cost || 0, 'Cadastro pelo scanner'); }
      save(); toast('Nova cor/tamanho cadastrada');
      afterNewCode(v, mode);
    };
  });
}

$('#scanFab').onclick = () => openScanner({ mode: 'sell' });
$('#scanClose').onclick = () => (scanMode === 'in' && !(scanCtx && scanCtx.mode === 'field') ? finishEntrada() : closeScanner());
$('#finishIn').onclick = async () => {
  if (scanMode === 'in') return finishEntrada();
  if (!cartCount()) return;
  await closeScanner(); checkoutSheet();
};
$$('#modeToggle [data-mode]').forEach((b) => b.onclick = () => setScanMode(b.dataset.mode));
$('#scanCard').onclick = () => { if (scanner) { toast('A câmera já está ligada: aponte para a etiqueta.'); return; } ligarCamera(); };
$('#scanCard').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#scanCard').click(); } };
$('#manualForm').onsubmit = (e) => { e.preventDefault(); handleCode($('#manualCode').value, 'manual'); $('#manualCode').value = ''; };

// Leitor USB/Bluetooth (funciona como teclado): digita rápido e termina com Enter.
// Com o scanner fechado, conta como venda; com o scanner aberto, segue o modo escolhido.
let kbBuf = '', kbLast = 0;
document.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || !brand()) return;
  const now = Date.now();
  if (now - kbLast > 80) kbBuf = '';
  kbLast = now;
  if (e.key === 'Enter' && kbBuf.length >= 6) {
    const code = kbBuf; kbBuf = '';
    if ($('#scanOverlay').hidden) scanMode = 'sell';
    handleCode(code, 'keyboard');
    return;
  }
  if (/^[0-9A-Za-z]$/.test(e.key)) kbBuf += e.key;
});

// ---------- Atualização automática ----------
// Procura versão nova ao abrir e ao voltar para o app. Quando chega, mostra
// uma faixa amarela "Atualizar" no topo; ao reabrir o app, atualiza sozinho
// num momento seguro (sem formulário, janela ou câmera abertos).
function avisoAtualizar() {
  if (document.getElementById('updBar')) return;
  const bar = document.createElement('div');
  bar.id = 'updBar'; bar.className = 'upd-bar'; bar.setAttribute('role', 'status');
  bar.innerHTML = '<span class="upd-ic">↻</span><span class="upd-tx"><b>Tem versão nova do Estocou.</b> Atualize para usar as novidades.</span><button type="button" id="updGo">Atualizar</button>';
  document.body.appendChild(bar);
  $('#updGo').onclick = () => {
    if (document.body.classList.contains('sheet-open') || location.hash.startsWith('#/form')) {
      if (!confirm('Você tem algo aberto que ainda não foi salvo. Atualizar mesmo assim?')) return;
    }
    location.reload();
  };
}
function autoAtualizar() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  const tinhaVersao = !!navigator.serviceWorker.controller;
  let pendente = false, recarregou = false;
  const seguro = () => !document.body.classList.contains('sheet-open') && !location.hash.startsWith('#/form') && !(document.getElementById('scanOverlay') && !document.getElementById('scanOverlay').hidden);
  const tentar = () => { if (pendente && !recarregou && seguro()) { recarregou = true; location.reload(); } };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (tinhaVersao) { pendente = true; avisoAtualizar(); } });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    const checar = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { tentar(); checar(); } });
    setInterval(checar, 30 * 60 * 1000);
  }).catch(() => {});
}

// ---------- Início ----------
(async function init() {
  await loadState();
  if (typeof nuvemIniciar === 'function') await nuvemIniciar();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  autoAtualizar();
  $('#cartBar').onclick = () => checkoutSheet();
  const qk = $('#scanQuick'); if (qk) qk.onclick = async () => { await closeScanner(); quickSaleSheet(); };
  const pk = $('#scanPick'); if (pk) pk.onclick = async () => { const m = scanMode; await closeScanner(); escolherProduto(m); };
  if (!location.hash) location.hash = brand() ? '#/inicio' : '#/marcas';
  render();
  if (typeof nuvemLiberado !== 'function' || nuvemLiberado()) setTimeout(offerDraft, 400);
})();


// ---------- Venda rápida (sem bipar) ----------
const pendentes = () => S.moves.filter((m) => m.brandId === S.currentBrandId && m.type === 'venda' && m.pending && !m.reversed).sort((a, b) => b.date.localeCompare(a.date));
function quickSaleSheet() {
  if (typeof exigirPlano === 'function' && !exigirPlano()) return;
  openSheet(`<div class="vhead"><h3>Venda rápida</h3><span class="pill">sem etiqueta</span></div>
    <form id="qsF">
      <section class="vstep">
        <h2><span class="n">01</span> — Valor</h2>
        <p class="hint">Para quando não dá tempo de bipar. Depois, com calma, você diz qual peça foi e o estoque é atualizado.</p>
        <label class="field"><span>Valor da peça *</span><div class="money big-money"><b>R$</b><input name="price" inputmode="decimal" placeholder="0,00" autocomplete="off"></div></label>
        <label class="field"><span>Quantidade</span><span class="qstep"><button type="button" data-qd="-1">−</button><input name="qty" type="number" min="1" value="1" inputmode="numeric"><button type="button" data-qd="1">+</button></span></label>
      </section>
      <section class="vstep">
        <h2><span class="n">02</span> — Que peça é? <small class="muted" style="font-weight:500">(opcional)</small></h2>
        <p class="hint">Ajuda a conferir depois.</p>
        <div class="chips wrap" data-qtype>${PIECE_TYPES.map((t) => `<button type="button" class="chip" data-val="${esc(t)}">${esc(t)}</button>`).join('')}</div>
        <input name="name" placeholder="Ou escreva (ex.: Blusa listrada)" autocomplete="off" style="margin-top:10px">
        ${pickerHTML(colorOptions())}
      </section>
      <div class="vbar">
        <button class="btn big block">Pôr na sacola e finalizar</button>
        <div class="two"><button type="button" class="btn secondary" id="qsMore">+ Lançar outra</button><button type="button" class="btn ghost" id="qsCancel">Cancelar</button></div>
      </div>
    </form>`, (sh) => {
    const f = $('#qsF', sh); const pick = bindPicker(sh); let tipo = '';
    $$('[data-qd]', sh).forEach((b) => b.onclick = () => { f.qty.value = Math.max(1, int(f.qty.value) + +b.dataset.qd); });
    $$('[data-qtype] [data-val]', sh).forEach((b) => b.onclick = () => {
      tipo = tipo === b.dataset.val ? '' : b.dataset.val;
      $$('[data-qtype] [data-val]', sh).forEach((x) => x.classList.toggle('active', x.dataset.val === tipo));
    });
    const add = () => {
      const price = num(f.price.value);
      if (!price) { toast('Digite o valor da peça.'); f.price.focus(); return false; }
      cart().items.push({ quick: true, id: uid(), name: f.name.value.trim() || tipo || 'Peça sem etiqueta', type: tipo, color: pick.color, size: pick.size, qty: Math.max(1, int(f.qty.value)), price });
      save(); drawCartBar(); return true;
    };
    f.onsubmit = (e) => { e.preventDefault(); if (add()) checkoutSheet(); };
    $('#qsMore', sh).onclick = () => { if (add()) { toast('Na sacola. Lance a próxima.'); quickSaleSheet(); } };
    $('#qsCancel', sh).onclick = () => (cartCount() ? checkoutSheet() : closeSheet());
    setTimeout(() => f.price.focus(), 150);
  });
}

// Lista de produtos para escolher uma cor/tamanho
function bindVariantPicker(sh, onPick) {
  const ps = productsOf().sort((a, b) => a.name.localeCompare(b.name));
  const draw = () => {
    const q = normTxt($('[data-vpq]', sh).value);
    const list = ps.filter((p) => !q || normTxt([p.name, p.ref, p.category].join(' ')).includes(q)).slice(0, 30);
    $('[data-vpl]', sh).innerHTML = list.map((p) => `
      <div class="section-title" style="margin-top:10px">${esc(p.name)} <small class="muted">${money(p.price)}</small></div>
      <div class="list">${variantsOf(p.id).map((v) => `<button class="list-item" data-pv="${v.id}">${thumbHTML(p)}
        <div class="grow small">${swatch(v.color)}${esc(v.color || '—')} · Tam. <b>${esc(v.size || '—')}</b></div>
        <span class="badge ${variantStatus(v).cls}">${v.qty} un.</span></button>`).join('')}</div>`).join('') || '<div class="card muted small">Nenhum produto encontrado.</div>';
    $$('[data-pv]', sh).forEach((b) => b.onclick = () => onPick(getVariant(b.dataset.pv)));
  };
  $('[data-vpq]', sh).oninput = draw; draw();
}

function conferirSheet(m) {
  if (!m) return;
  openSheet(`<h3>Qual peça foi vendida?</h3>
    <div class="card small" style="margin:0 0 10px"><b>${esc(m.snap.name)}</b>${m.snap.color ? ' · ' + esc(m.snap.color) : ''}${m.snap.size ? ' · Tam. ' + esc(m.snap.size) : ''} · ${m.qty} × ${money(m.unitPrice)}<div class="muted">${fmtDate(m.date)}</div></div>
    <button class="btn sell block" id="cfScan">Bipar a etiqueta da peça</button>
    <p class="small muted" style="margin:12px 0 6px">Ou escolha na lista:</p>
    <input data-vpq type="search" placeholder="Buscar produto">
    <div data-vpl style="margin-top:6px"></div>
    <button class="btn ghost block" style="margin-top:12px" id="cfSkip">Não sei qual foi (tirar da lista)</button>
    <button class="btn danger block" style="margin-top:8px" id="cfClose">Fechar</button>`, (sh) => {
    const ligar = (v) => {
      const p = getProduct(v.productId);
      const antes = v.qty;
      m.variantId = v.id; m.productId = p.id; m.pending = false;
      m.snap = { name: p.name, ref: p.ref || '', color: v.color, size: v.size, barcode: v.barcode };
      v.qty = Math.max(0, v.qty - m.qty);
      save(); closeSheet();
      toast(antes < m.qty ? `Conferida. O estoque dessa peça estava em ${antes} e ficou 0.` : 'Peça conferida e estoque atualizado', 3500);
      render();
    };
    $('#cfScan', sh).onclick = () => {
      closeSheet();
      openScanner({ mode: 'field', onCode: (code) => {
        const hit = findByBarcode(code);
        if (!hit) { toast('Esse código ainda não está cadastrado. Cadastre a peça e depois confira.', 4000); conferirSheet(m); return; }
        ligar(hit.variant);
      } });
    };
    bindVariantPicker(sh, ligar);
    $('#cfSkip', sh).onclick = async () => {
      if (!(await confirmSheet('Tirar da lista?', 'A venda continua no caixa, mas nenhuma peça sai do estoque.', 'Tirar da lista'))) return conferirSheet(m);
      m.pending = false; m.note = 'Venda rápida (peça não conferida)'; save(); closeSheet(); render();
    };
    $('#cfClose', sh).onclick = closeSheet;
  });
}

// ---------- Troca ----------
function trocaDias() { const b = brand(); return b && b.trocaDias != null && b.trocaDias !== '' ? Number(b.trocaDias) : 7; }
function trocaAte(m) { return new Date(new Date(m.date).getTime() + trocaDias() * 864e5); }
function trocaSheet(m) {
  if (!m) return;
  const ate = trocaAte(m); const vencido = ate < new Date();
  const c = m.customerId && getCustomer(m.customerId);
  openSheet(`<h3>Troca</h3>
    <div class="card small" style="margin:0 0 10px"><b>${esc(m.snap.name)}</b>${m.snap.color ? ' · ' + esc(m.snap.color) : ''}${m.snap.size ? ' · Tam. ' + esc(m.snap.size) : ''}
      <div>${m.qty} × ${money(m.unitPrice)} · vendida em ${fmtDay(m.date)}${c ? ` · ${esc(c.name)}` : ''}</div></div>
    ${vencido ? `<div class="alert warn">O prazo de troca venceu em ${fmtDay(ate.toISOString())}. Só continue se a loja aceitar.</div>` : `<div class="alert ok">Dentro do prazo: troca até ${fmtDay(ate.toISOString())}.</div>`}
    ${m.qty > 1 ? `<label class="field"><span>Quantas peças a cliente está trocando?</span><input id="tq" type="number" min="1" max="${m.qty}" value="1" inputmode="numeric"></label>` : ''}
    <button class="btn sell block" id="tScan">Bipar a peça nova</button>
    <p class="small muted" style="margin:12px 0 6px">Ou escolha a peça nova na lista:</p>
    <input data-vpq type="search" placeholder="Buscar produto">
    <div data-vpl style="margin-top:6px"></div>
    <button class="btn secondary block" style="margin-top:12px" id="tOnly">Só devolver (sem levar outra peça)</button>
    <button class="btn danger block" style="margin-top:8px" id="tCancel">Cancelar</button>`, (sh) => {
    const qn = () => (m.qty > 1 ? Math.min(m.qty, Math.max(1, int($('#tq', sh).value))) : 1);
    $('#tScan', sh).onclick = () => {
      const q = qn(); closeSheet();
      openScanner({ mode: 'field', onCode: (code) => {
        const hit = findByBarcode(code);
        if (!hit) { toast('Esse código não está cadastrado.', 3000); trocaSheet(m); return; }
        trocaResumo(m, q, hit.variant);
      } });
    };
    bindVariantPicker(sh, (v) => trocaResumo(m, qn(), v));
    $('#tOnly', sh).onclick = () => trocaResumo(m, qn(), null);
    $('#tCancel', sh).onclick = closeSheet;
  });
}
function trocaResumo(m, q, nv) {
  const np = nv && getProduct(nv.productId);
  const sale = m.saleId && S.sales.find((x) => x.id === m.saleId);
  const c = m.customerId && getCustomer(m.customerId);
  const devolvido = round2(q * m.unitPrice);
  openSheet(`<h3>Confirmar troca</h3>
    <div class="list">
      <div class="list-item"><div class="thumb">↩︎</div><div class="grow"><div class="small muted">Volta para o estoque</div><b>${esc(m.snap.name)}</b>
        <div class="small">${[m.snap.color, m.snap.size && 'Tam. ' + m.snap.size].filter(Boolean).map(esc).join(' · ')} · ${q} un.</div></div><b>${money(devolvido)}</b></div>
      ${nv ? `<div class="list-item">${thumbHTML(np)}<div class="grow"><div class="small muted">Cliente leva</div><b>${esc(np.name)}</b>
        <div class="small">${esc(nv.color || '—')} · Tam. ${esc(nv.size || '—')} · ${q} un.</div></div></div>` : ''}
    </div>
    ${nv ? `<label class="field" style="margin-top:10px"><span>Preço da peça nova (R$, cada)</span><input id="tp" inputmode="decimal" value="${(np.price || 0).toFixed(2).replace('.', ',')}"></label>` : ''}
    <div id="tDiff"></div>
    <div id="tPay"></div>
    <button class="btn ok big block" id="tOk">Confirmar troca</button>
    <button class="btn danger block" style="margin-top:8px" id="tBack">Cancelar</button>`, (sh) => {
    let metodo = 'pix', destino = c ? 'credito' : 'devolver';
    const calc = () => round2((nv ? q * num($('#tp', sh).value) : 0) - devolvido);
    const upd = () => {
      const d = calc();
      $('#tDiff', sh).innerHTML = d > 0 ? `<div class="total-row"><span>Cliente paga a mais</span><b>${money(d)}</b></div>`
        : d < 0 ? `<div class="total-row"><span>Sobra para a cliente</span><b>${money(-d)}</b></div>`
          : '<div class="total-row"><span>Sem diferença de valor</span><b>R$ 0,00</b></div>';
      const box = $('#tPay', sh);
      if (d > 0) box.innerHTML = `<label class="field"><span>Diferença paga com</span><div class="chips wrap">${['pix', 'dinheiro', 'debito', 'credito'].map((k) => `<button type="button" class="chip big ${k === metodo ? 'active' : ''}" data-tm="${k}">${PAY[k]}</button>`).join('')}</div></label>`;
      else if (d < 0) box.innerHTML = `<label class="field"><span>O que fazer com a sobra?</span><div class="chips wrap">
          ${c ? `<button type="button" class="chip big ${destino === 'credito' ? 'active' : ''}" data-td="credito">Fica de crédito para ${esc(firstName(c.name))}</button>` : ''}
          <button type="button" class="chip big ${destino === 'devolver' ? 'active' : ''}" data-td="devolver">Devolver o dinheiro</button></div></label>
          ${c ? '' : '<p class="small muted">Para deixar como crédito, a venda precisa ter cliente.</p>'}`;
      else box.innerHTML = '';
      $$('[data-tm]', sh).forEach((b) => b.onclick = () => { metodo = b.dataset.tm; upd(); });
      $$('[data-td]', sh).forEach((b) => b.onclick = () => { destino = b.dataset.td; upd(); });
    };
    if ($('#tp', sh)) $('#tp', sh).oninput = upd;
    upd();
    $('#tBack', sh).onclick = closeSheet;
    $('#tOk', sh).onclick = () => {
      if (nv && nv.qty < q) return toast(`Só há ${nv.qty} da peça nova em estoque.`, 3000);
      const d = calc(); const agora = new Date().toISOString();
      // 1) a peça devolvida volta ao estoque
      const ov = m.variantId && getVariant(m.variantId);
      if (ov) { ov.qty += q; const mv = addMove('estorno', ov, q, m.unitPrice, 'Troca: peça devolvida'); mv.customerId = m.customerId; }
      if (q >= m.qty) { m.reversed = true; m.trocada = true; m.pending = false; } else m.qty -= q;
      // 2) a peça nova sai do estoque
      let nm = null;
      if (nv) {
        nv.qty -= q;
        nm = addMove('venda', nv, q, num($('#tp', sh).value), 'Troca');
        nm.saleId = m.saleId || null; nm.customerId = m.customerId || null; nm.payment = m.payment || null; nm.trocaDe = m.id;
      }
      // 3) acerto de valores
      let sobra = d < 0 ? -d : 0;
      if (sale) {
        if (nm) sale.items.push(nm.id);
        sale.total = round2(Math.max(0, sale.total + d));
        if (d > 0) sale.payments.push({ date: agora, amount: d, method: metodo });
        // se já estava pago, o que sobra sai dos pagamentos (vira crédito ou volta para a cliente)
        let over = round2(paidOf(sale) - sale.total); sobra = Math.max(0, over);
        for (let i = sale.payments.length - 1; over > 0 && i >= 0; i--) { const cut = Math.min(over, sale.payments[i].amount); sale.payments[i].amount = round2(sale.payments[i].amount - cut); over = round2(over - cut); }
      }
      if (sobra > 0 && destino === 'credito' && c) c.credito = round2((c.credito || 0) + sobra);
      save(); closeSheet();
      toast(sobra > 0 ? (destino === 'credito' && c ? `Troca feita. ${firstName(c.name)} ficou com ${money(sobra)} de crédito.` : `Troca feita. Devolva ${money(sobra)} para a cliente.`) : d > 0 ? `Troca feita. Cliente pagou ${money(d)} a mais.` : 'Troca feita', 4500);
      render();
    };
  });
}

// ---------- Etiquetas com QR code (para peças sem código de barras) ----------
function loadScript(src) {
  return new Promise((ok, err) => { if ([...document.scripts].some((x) => x.src === src)) return ok(); const el = document.createElement('script'); el.src = src; el.onload = ok; el.onerror = err; document.head.appendChild(el); });
}
const QR_LIB = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';
// ---------- Pix: QR Code com valor (padrão BR Code do Banco Central) ----------
function cpfValido(d) {
  if (!/^\d{11}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += +d[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === +d[9] && dv(10) === +d[10];
}
function pixChave(raw) {
  const s = String(raw || '').trim(); if (!s) return '';
  if (s.includes('@')) return s.toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return s.toLowerCase();
  const d = s.replace(/\D/g, '');
  if (s.startsWith('+')) return '+' + d;
  if (d.length === 14) return d; // CNPJ
  if (d.length === 11 && (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(s) || (/^\d+$/.test(s) && cpfValido(d)))) return d; // CPF
  if (d.length === 10 || d.length === 11) return '+55' + d; // celular com DDD
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) return '+' + d;
  return s;
}
const pixTexto = (t, max) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, '').trim().toUpperCase().slice(0, max);
function crc16(s) {
  let c = 0xFFFF;
  for (let i = 0; i < s.length; i++) { c ^= s.charCodeAt(i) << 8; for (let j = 0; j < 8; j++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xFFFF : (c << 1) & 0xFFFF; }
  return c.toString(16).toUpperCase().padStart(4, '0');
}
function pixPayload(b, valor) {
  const f = (id, v) => id + String(v.length).padStart(2, '0') + v;
  const conta = f('00', 'br.gov.bcb.pix') + f('01', pixChave(b.pix));
  const p = f('00', '01') + f('26', conta) + f('52', '0000') + f('53', '986') + (valor > 0 ? f('54', valor.toFixed(2)) : '')
    + f('58', 'BR') + f('59', pixTexto(b.name, 25) || 'LOJA') + f('60', pixTexto(b.cidade, 15) || 'BRASIL') + f('62', f('05', '***')) + '6304';
  return p + crc16(p);
}
// ---------- Catálogo online (página pública com pedido pelo WhatsApp) ----------
const CATALOGO_URL = 'https://estocou.net.br/catalogo/?l=';
function catalogoCfg(b) { b.catalogo = b.catalogo || { ativo: false, slug: '', whats: '', ocultos: [] }; if (!b.catalogo.slug) b.catalogo.slug = slug(b.name).replace(/^-+|-+$/g, '') || 'loja'; return b.catalogo; }
const catalogoLink = (b) => CATALOGO_URL + catalogoCfg(b).slug;
function catalogoDados(b) {
  const cfg = catalogoCfg(b);
  const produtos = productsOf(b.id).filter((p) => !cfg.ocultos.includes(p.id) && Number(p.price) > 0).map((p) => {
    const cores = [];
    variantsOf(p.id).filter((v) => v.qty > 0).forEach((v) => {
      let c = cores.find((x) => x.nome === (v.color || '')); if (!c) cores.push(c = { nome: v.color || '', tamanhos: [] });
      if (v.size && !c.tamanhos.includes(v.size)) c.tamanhos.push(v.size);
      if (!v.size && !c.tamanhos.includes('Único')) c.tamanhos.push('Único');
    });
    return cores.length ? { id: p.id, nome: p.name, cat: p.category || '', preco: Number(p.price) || 0, desc: p.description || '', fotos: photosOf(p).slice(0, 3), cores } : null;
  }).filter(Boolean).sort((x, y) => x.nome.localeCompare(y.nome));
  return { v: 1, atualizado: new Date().toISOString(), loja: { nome: b.name, instagram: b.instagram || '', cidade: b.cidade || '', whats: cfg.whats || '' }, produtos };
}
function catalogoCard(b) {
  const cfg = catalogoCfg(b);
  if (!cfg.ativo) return `
    <p style="margin:0"><b>Sua vitrine no celular da cliente.</b></p>
    <p class="small muted" style="margin:0">Um link com as peças que têm em estoque, com fotos, preços, cores e tamanhos. A cliente escolhe e o pedido chega pronto no seu WhatsApp. O catálogo se atualiza sozinho quando você vende ou cadastra peças.</p>
    <button class="btn block" id="catLigar">Criar meu catálogo</button>`;
  const n = catalogoDados(b).produtos.length;
  return `
    <div class="row" style="gap:10px;align-items:center"><span class="pill ok" style="background:var(--ok-soft);color:var(--ok);border-radius:999px;padding:3px 10px;font-size:13px;font-weight:700">No ar</span><span class="small muted">${n} peça${n === 1 ? '' : 's'} no catálogo</span></div>
    <label class="field" style="margin:0"><span>Link do catálogo</span>
      <div class="input-with-btn"><input id="catLink" value="${esc(catalogoLink(b))}" readonly><button type="button" class="btn secondary" id="catCopiar">Copiar</button></div></label>
    <label class="field" style="margin:0"><span>WhatsApp que recebe os pedidos</span><input id="catWhats" inputmode="tel" value="${esc(cfg.whats)}" placeholder="(11) 99999-9999"></label>
    <div class="two"><button class="btn secondary" id="catVer">Ver como a cliente vê</button><button class="btn secondary" id="catPecas">Escolher peças</button></div>
    <button class="btn block" id="catEnviar">Mandar o link no WhatsApp</button>
    <button class="btn ghost block" id="catDesligar">Tirar o catálogo do ar</button>`;
}
function ligarCatalogo(b) {
  const box = $('#catCard'); if (!box) return;
  const redraw = () => { box.innerHTML = catalogoCard(b); ligarCatalogo(b); };
  const cfg = catalogoCfg(b);
  const on = (id, fn) => { const el = $('#' + id, box); if (el) el.onclick = fn; };
  on('catLigar', async () => {
    const bt = $('#catLigar', box); bt.disabled = true; bt.textContent = 'Criando…';
    cfg.ativo = true;
    const ok = await catalogoPublicar(b, true);
    if (!ok) { cfg.ativo = false; bt.disabled = false; bt.textContent = 'Criar meu catálogo'; return toast('Sem internet agora. Tente de novo conectada.', 3500); }
    save(); redraw(); toast('Catálogo criado');
  });
  on('catDesligar', async () => { if (!(await confirmSheet('Tirar o catálogo do ar?', 'O link para de mostrar as peças. Você pode ligar de novo quando quiser.', 'Tirar do ar'))) return; cfg.ativo = false; save(); catalogoPublicar(b, true); redraw(); });
  on('catCopiar', () => { (navigator.clipboard ? navigator.clipboard.writeText(catalogoLink(b)) : Promise.reject()).then(() => toast('Link copiado'), () => { $('#catLink', box).select(); }); });
  on('catVer', () => { try { localStorage.setItem('estocou.catalogoPrevia', JSON.stringify(catalogoDados(b))); } catch (_) { return toast('Fotos demais para a prévia neste aparelho.'); } window.open(`../catalogo/?l=${encodeURIComponent(cfg.slug)}&previa=1`, '_blank'); });
  on('catEnviar', () => {
    const t = `Oi! 💛 Olha as novidades da ${b.name}: ${catalogoLink(b)}\nEscolha as peças e me mande o pedido por lá.`;
    window.open(`https://wa.me/?text=${encodeURIComponent(t)}`, '_blank');
  });
  on('catPecas', () => catalogoPecasSheet(b, redraw));
  const w = $('#catWhats', box); if (w) w.onchange = () => { cfg.whats = w.value.trim(); save(); catalogoPublicar(b); toast('WhatsApp dos pedidos salvo'); };
}
function viewCatalogo() {
  setHeader('Catálogo');
  const b = brand();
  app.innerHTML = `
    <div class="card stack" id="catCard">${catalogoCard(b)}</div>
    <div class="section-title">Como funciona</div>
    <div class="card stack small">
      <div><b>1. Mande o link</b><div class="muted">No WhatsApp, no Instagram (na bio ou nos stories) ou no status.</div></div>
      <div><b>2. A cliente escolhe</b><div class="muted">Ela vê fotos, preços e só os tamanhos que você tem. Escolhe cor, tamanho e quantidade.</div></div>
      <div><b>3. O pedido chega no seu WhatsApp</b><div class="muted">Pronto, com as peças e o total. Você confirma, combina pagamento e entrega e registra a venda no app.</div></div>
      <div><b>Sempre atualizado</b><div class="muted">Vendeu ou cadastrou peça? O catálogo se atualiza sozinho. Peça esgotada some.</div></div>
    </div>`;
  ligarCatalogo(b);
}
function catalogoPecasSheet(b, depois) {
  const cfg = catalogoCfg(b);
  const lista = productsOf(b.id).slice().sort((x, y) => x.name.localeCompare(y.name));
  openSheet(`<h3>Peças no catálogo</h3>
    <p class="small muted" style="margin:0 0 10px">Peças sem estoque ou sem preço não aparecem, mesmo marcadas.</p>
    <div class="list">${lista.map((p) => { const st = stockOf(p.id); const f = photosOf(p)[0];
      return `<label class="row" style="gap:12px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)">
        <input type="checkbox" data-pc="${esc(p.id)}" ${cfg.ocultos.includes(p.id) ? '' : 'checked'} style="width:22px;height:22px">
        ${f ? `<img src="${esc(f)}" alt="" style="width:40px;height:50px;object-fit:cover;border-radius:8px">` : ''}
        <span class="grow"><b>${esc(p.name)}</b><span class="small muted" style="display:block">${st ? st + ' em estoque' : 'sem estoque'} · ${money(p.price)}</span></span></label>`; }).join('')}</div>
    <button class="btn block" id="pcOk" style="margin-top:14px">Salvar</button>`, (sh) => {
    $('#pcOk', sh).onclick = () => {
      cfg.ocultos = [...sh.querySelectorAll('[data-pc]')].filter((x) => !x.checked).map((x) => x.dataset.pc);
      save(); catalogoPublicar(b); closeSheet(); depois(); toast('Catálogo atualizado');
    };
  });
}
// Publica a vitrine na nuvem (tabela pública "catalogos"); só envia quando algo mudou
const catalogoUltimo = {};
async function catalogoPublicar(b, forcar = false) {
  if (typeof NUVEM === 'undefined' || !NUVEM.logado || !NUVEM.sb || !NUVEM.conta) return null;
  const cfg = catalogoCfg(b);
  if (!cfg.ativo && !cfg.publicado) return null;
  const dados = catalogoDados(b);
  const marca = JSON.stringify([cfg.ativo, cfg.slug, { ...dados, atualizado: '' }]);
  if (!forcar && catalogoUltimo[b.id] === marca) return cfg.slug;
  const { data, error } = await NUVEM.sb.rpc('publicar_catalogo', { p_conta: NUVEM.conta, p_brand: b.id, p_slug: cfg.slug, p_ativo: !!cfg.ativo, p_dados: dados });
  if (error) { console.warn('catálogo', error); return null; }
  catalogoUltimo[b.id] = marca;
  if (data && (data !== cfg.slug || !cfg.publicado)) {
    cfg.slug = data; cfg.publicado = true; save();
    const li = $('#catLink'); if (li) li.value = catalogoLink(b);
  }
  return data;
}
let catalogoTimer = 0;
function catalogoAgendar() {
  clearTimeout(catalogoTimer);
  catalogoTimer = setTimeout(() => { (S.brands || []).forEach((b) => { if (b.catalogo && (b.catalogo.ativo || b.catalogo.publicado)) catalogoPublicar(b); }); }, 8000);
}
function novoCodigoInterno() {
  for (;;) { const c = '2' + String(Math.floor(Math.random() * 1e11)).padStart(11, '0'); if (!findByBarcode(c)) return c; }
}
async function qrSvg(text) {
  if (!window.qrcode) await loadScript(QR_LIB);
  const q = window.qrcode(0, 'M'); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}
function etiquetasSheet(p) {
  const vs = variantsOf(p.id);
  openSheet(`<h3>Etiquetas QR · ${esc(p.name)}</h3>
    <p class="small muted" style="margin:0 0 10px">Para peças sem código de barras: imprima e cole a etiqueta. Ao bipar o QR code, o app reconhece a peça. Quem não tem código ganha um código novo automaticamente.</p>
    <div class="list">${vs.map((v) => `<div class="list-item"><div class="grow small">${swatch(v.color)}${esc(v.color || '—')} · Tam. <b>${esc(v.size || '—')}</b>
      <div class="code">${v.barcode ? esc(v.barcode) : 'sem código: vai ganhar um'}</div></div>
      <label class="small" style="display:flex;align-items:center;gap:6px">Qtd.<input type="number" min="0" value="${Math.max(1, v.qty)}" data-lq="${v.id}" style="width:64px"></label></div>`).join('') || '<div class="card muted small">Cadastre uma cor/tamanho primeiro.</div>'}</div>
    <button class="btn ok big block" style="margin-top:12px" id="lbPrint">Imprimir / salvar em PDF</button>
    <button class="btn danger block" style="margin-top:8px" id="lbClose">Fechar</button>`, (sh) => {
    $('#lbClose', sh).onclick = closeSheet;
    $('#lbPrint', sh).onclick = async () => {
      const btn = $('#lbPrint', sh); btn.disabled = true; btn.textContent = 'Preparando…';
      let mudou = false; const parts = [];
      try {
        for (const v of vs) {
          const n = int($(`[data-lq="${v.id}"]`, sh).value); if (!n) continue;
          if (!v.barcode) { v.barcode = novoCodigoInterno(); mudou = true; }
          const svg = await qrSvg(v.barcode);
          const one = `<div class="lbl">${svg}<div class="lt"><b>${esc(p.name)}</b><span>${esc([v.color, v.size].filter(Boolean).join(' · '))}</span><b>${money(p.price)}</b><small>${esc(v.barcode)}</small></div></div>`;
          for (let i = 0; i < Math.min(n, 200); i++) parts.push(one);
        }
      } catch (_) { btn.disabled = false; btn.textContent = 'Imprimir / salvar em PDF'; return toast('Sem internet para gerar o QR code. Tente de novo conectada.', 3500); }
      if (mudou) save();
      if (!parts.length) { btn.disabled = false; btn.textContent = 'Imprimir / salvar em PDF'; return toast('Escolha a quantidade de etiquetas.'); }
      let area = $('#printArea'); if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.appendChild(area); }
      area.innerHTML = parts.join('');
      closeSheet();
      setTimeout(() => { window.print(); }, 300);
      if (mudou) setTimeout(() => render(), 800);
    };
  });
}


// ---------- Escolher peça sem bipar: várias cores e tamanhos de uma vez (igual ao cadastro de produto) ----------
function escolherProdutoEntrada() { escolherProduto('in'); }
function escolherProduto(mode = 'in') {
  const isIn = mode === 'in';
  openSheet(`<h3>${isIn ? 'Entrada de mercadoria' : 'Vender peça'}</h3>
    <p class="small muted" style="margin:0 0 8px">Escolha o produto. Na próxima tela você marca as cores e os tamanhos e diz quantas peças de cada.</p>
    <input data-gq type="search" placeholder="Buscar produto">
    <div data-gl class="list" style="margin-top:8px"></div>
    ${isIn ? '<a class="btn secondary block" style="margin-top:12px" href="#/form/novo">+ É um produto novo</a>' : ''}
    <button class="btn ghost block" style="margin-top:8px" id="gBack">Voltar para o leitor</button>`, (sh) => {
    const ps = productsOf().sort((a, b) => a.name.localeCompare(b.name));
    const draw = () => {
      const q = normTxt($('[data-gq]', sh).value);
      const list = ps.filter((p) => !q || normTxt([p.name, p.ref, p.category].join(' ')).includes(q)).slice(0, 40);
      $('[data-gl]', sh).innerHTML = list.map((p) => {
        const vs = variantsOf(p.id); const tot = vs.reduce((a, v) => a + v.qty, 0);
        const cores = [...new Set(vs.map((v) => v.color).filter(Boolean))].length;
        const tams = [...new Set(vs.map((v) => v.size).filter(Boolean))].length;
        return `<button class="list-item" data-gp="${p.id}">${thumbHTML(p)}<div class="grow"><div class="ellipsis"><b>${esc(p.name)}</b></div>
          <div class="small muted">${cores} cor${cores === 1 ? '' : 'es'} · ${tams} tamanho${tams === 1 ? '' : 's'} · ${tot} em estoque</div></div>
          <span class="small"><b>${money(p.price)}</b></span></button>`;
      }).join('') || '<div class="card muted small">Nenhum produto encontrado.</div>';
      $$('[data-gp]', sh).forEach((b) => b.onclick = () => gradeSheet(getProduct(b.dataset.gp), mode));
    };
    $('[data-gq]', sh).oninput = draw; draw();
    $('#gBack', sh).onclick = () => { closeSheet(); openScanner({ mode }); };
  });
}
function gradeSheet(p, mode = 'in', opts = {}) {
  if (!p) return;
  const isIn = mode === 'in';
  const low = (x) => (x || '').toLowerCase();
  const keyOf = (c, sz) => `${low(c)}|${low(sz)}`;
  const uniq = (arr) => arr.filter((x, i) => arr.findIndex((y) => low(y) === low(x)) === i);
  const vs = variantsOf(p.id);
  const tipo = p.tipo || tipoPorCategoria(p.category) || 'roupa';
  const temC = uniq(vs.map((v) => v.color || '')); const temS = uniq(vs.map((v) => v.size || ''));
  const order = uniq([...sizesDoTipo(tipo), ...temS]);
  let extraC = [], extraS = [];
  const colorList = () => isIn ? uniq([...temC.filter(Boolean), ...Object.keys(COLORS).map((c) => c[0].toUpperCase() + c.slice(1)), ...extraC]) : temC;
  const sizeList = () => isIn ? uniq([...order, ...extraS]) : [...temS].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  // Na venda, se o produto só tem uma cor/um tamanho, já vem marcado
  let selC = !isIn && temC.length === 1 ? [...temC] : [];
  let selS = !isIn && temS.length === 1 ? [...temS] : [];
  if (isIn && temC.length === 1 && temC[0] === '') selC = [''];
  if (isIn && temS.length === 1 && temS[0] === '') selS = [''];
  const qty = new Map(); // chave cor|tamanho -> quantidade
  const varOf = (c, sz) => vs.find((v) => keyOf(v.color, v.size) === keyOf(c, sz));
  const noCart = (v) => cart().items.filter((i) => i.variantId === v.id).reduce((a, i) => a + i.qty, 0);
  const maxOf = (c, sz) => { if (isIn) return 9999; const v = varOf(c, sz); return v ? Math.max(0, v.qty - noCart(v)) : 0; };

  openSheet(`
    <div class="row">${thumbHTML(p)}<div class="grow"><h3>${esc(p.name)}</h3><div class="small muted">${isIn ? 'Quantas peças chegaram?' : `${money(p.price)} cada · quantas a cliente vai levar?`}</div></div></div>
    <div class="sub">Cores</div><div class="chips wrap" data-gc></div>
    <div class="sub">Tamanhos</div><div class="chips wrap" data-gs></div>
    <div class="sub" style="margin-top:14px">Quantidade de cada cor e tamanho</div>
    <div class="glist" data-gg></div>
    <div class="qtotal"><span>${isIn ? 'Total que vai somar' : 'Total de peças'}</span><b data-gt>0</b></div>
    <button class="btn ${isIn ? 'ok' : ''} big block" style="margin-top:14px" id="gOk">${isIn ? 'Somar no estoque' : 'Pôr na sacola'}</button>
    <button class="btn ghost block" style="margin-top:8px" id="gCancel">Voltar</button>`, (sh) => {
    const total = () => { let t = 0; qty.forEach((n, k) => { const [c, sz] = k.split('|'); if (selC.some((x) => low(x) === c) && selS.some((x) => low(x) === sz)) t += n; }); return t; };
    const drawTot = () => { $('[data-gt]', sh).textContent = total(); const ok = $('#gOk', sh); const t = total(); ok.textContent = (isIn ? 'Somar no estoque' : 'Pôr na sacola') + (t ? ` (${t} peça${t > 1 ? 's' : ''}${isIn ? '' : ' · ' + money(t * p.price)})` : ''); };
    const drawChips = () => {
      $('[data-gc]', sh).innerHTML = colorList().map((c) => `<button type="button" class="chip ${selC.some((x) => low(x) === low(c)) ? 'active' : ''}" data-c="${esc(c)}">${c ? swatch(c) : ''}${esc(c || 'Sem cor')}</button>`).join('') + (isIn ? '<button type="button" class="chip outro" data-newc>＋ Outra cor</button>' : '');
      $('[data-gs]', sh).innerHTML = sizeList().map((sz) => `<button type="button" class="chip ${selS.some((x) => low(x) === low(sz)) ? 'active' : ''}" data-s="${esc(sz)}">${esc(sz || 'Sem tamanho')}</button>`).join('') + (isIn ? '<button type="button" class="chip outro" data-news>＋ Outro</button>' : '');
      $$('[data-gc] [data-c]', sh).forEach((b) => b.onclick = () => { const c = b.dataset.c; selC = selC.some((x) => low(x) === low(c)) ? selC.filter((x) => low(x) !== low(c)) : [...selC, c]; draw(); });
      $$('[data-gs] [data-s]', sh).forEach((b) => b.onclick = () => { const sz = b.dataset.s; selS = selS.some((x) => low(x) === low(sz)) ? selS.filter((x) => low(x) !== low(sz)) : [...selS, sz]; draw(); });
      const nc = $('[data-newc]', sh); if (nc) nc.onclick = () => { const c = (prompt('Nome da cor') || '').trim(); if (c) { extraC.push(c); if (!selC.some((x) => low(x) === low(c))) selC.push(c); draw(); } };
      const ns = $('[data-news]', sh); if (ns) ns.onclick = () => { const sz = (prompt('Tamanho') || '').trim(); if (sz) { extraS.push(sz); if (!selS.some((x) => low(x) === low(sz))) selS.push(sz); draw(); } };
    };
    const drawGrid = () => {
      const ss = [...selS].sort((a, b) => sizeList().indexOf(a) - sizeList().indexOf(b));
      if (!selC.length || !selS.length) { $('[data-gg]', sh).innerHTML = `<div class="qempty">Marque pelo menos uma cor e um tamanho acima.</div>`; drawTot(); return; }
      const cell = (c, sz) => {
        const k = keyOf(c, sz); const max = maxOf(c, sz); const v = varOf(c, sz);
        if (!isIn && !max) return `<span class="small muted">${v ? 'esgotado' : '—'}</span>`;
        const n = Math.min(qty.get(k) || 0, max);
        return `<span class="qstep"><button type="button" data-gd="-1" data-k="${esc(k)}" aria-label="Menos">−</button><input data-gi="${esc(k)}" type="number" min="0" inputmode="numeric" value="${n}"><button type="button" data-gd="1" data-k="${esc(k)}" aria-label="Mais">+</button></span>
          <small class="muted g-tem">${v ? `tem ${v.qty}` : 'nova'}</small>`;
      };
      $('[data-gg]', sh).innerHTML = selC.map((c) => `<div class="g-cor">${c ? swatch(c) : ''}${esc(c || 'Sem cor')}</div>
        ${ss.map((sz) => `<div class="g-lin"><span class="g-tam">Tam. <b>${esc(sz || '—')}</b></span><span class="g-cel">${cell(c, sz)}</span></div>`).join('')}`).join('');
      const setQ = (k, n) => { const [c, sz] = k.split('|'); const max = maxOf(c, sz); n = Math.max(0, Math.min(int(n), max)); if (!isIn && int(n) >= max && max) {} qty.set(k, n); const i = $(`[data-gi="${CSS.escape(k)}"]`, sh); if (i) i.value = n; drawTot(); };
      $$('[data-gd]', sh).forEach((b) => b.onclick = () => { const k = b.dataset.k; const before = qty.get(k) || 0; setQ(k, before + +b.dataset.gd); if (!isIn && +b.dataset.gd > 0 && (qty.get(k) || 0) === before) toast('Não tem mais dessa cor e tamanho em estoque.'); });
      $$('[data-gi]', sh).forEach((i) => i.oninput = () => setQ(i.dataset.gi, i.value));
      drawTot();
    };
    const draw = () => { drawChips(); drawGrid(); };
    draw();
    const voltar = () => { if (opts.volta === 'produto') { closeSheet(); viewProduct(p.id); } else escolherProduto(mode); };
    $('#gCancel', sh).onclick = voltar;
    $('#gOk', sh).onclick = async () => {
      const lanc = [];
      qty.forEach((n, k) => {
        if (!n) return;
        const c = selC.find((x) => keyOf(x, '') === k.split('|')[0] + '|'); const sz = selS.find((x) => low(x) === k.split('|')[1]);
        if (c === undefined || sz === undefined) return;
        lanc.push([c, sz, n]);
      });
      if (!lanc.length) return toast('Coloque a quantidade em pelo menos uma cor e tamanho.', 3000);
      const t = lanc.reduce((a, [, , n]) => a + n, 0);
      if (!isIn) {
        for (const [c, sz, n] of lanc) { const v = varOf(c, sz); if (!v || !cartAdd(v, n, p.price)) return; }
        toast(`${t} peça${t > 1 ? 's' : ''} na sacola`);
        checkoutSheet();
        return;
      }
      const pares = lanc.map(([c, sz, n]) => {
        let v = variantsOf(p.id).find((x) => keyOf(x.color, x.size) === keyOf(c, sz));
        if (!v) { v = { id: uid(), productId: p.id, color: c, size: sz, barcode: '', qty: 0, min: (vs[0] && vs[0].min) ?? 1 }; S.variants.push(v); }
        return [v, n];
      });
      if (opts.volta === 'produto') {
        pares.forEach(([v, n]) => { v.qty += n; addMove('entrada', v, n, p.cost || 0, 'Entrada manual'); });
        save(); closeSheet(); toast(`+${t} peça${t > 1 ? 's' : ''} no estoque`); viewProduct(p.id);
        return;
      }
      closeSheet();
      await openScanner({ mode: 'in' });
      pares.forEach(([v, n]) => addEntrada(v, n, 'Entrada manual'));
    };
  });
}

function entradaManualSheet(p, opts = {}) {
  if (!p) return;
  const vs = variantsOf(p.id);
  const own = [...new Set(vs.map((v) => v.color).filter(Boolean))];
  openSheet(`
    <div class="row">${thumbHTML(p)}<div class="grow"><h3>${esc(p.name)}</h3><div class="small muted">Quantas peças chegaram?</div></div></div>
    ${vs.length ? `<div class="section-title">Cores e tamanhos que já existem</div>
      <div class="list">${vs.map((v) => `<div class="list-item"><div class="grow small">${swatch(v.color)}${esc(v.color || '—')} · Tam. <b>${esc(v.size || '—')}</b><div class="muted">tem ${v.qty}</div></div>
        <div class="stepper"><button type="button" data-dec="${v.id}">−</button><input type="number" min="0" value="0" inputmode="numeric" data-eq="${v.id}"><button type="button" data-inc="${v.id}">+</button></div></div>`).join('')}</div>` : ''}
    <div class="section-title">Outra cor ou outro tamanho</div>
    <div id="novas"></div>
    <button type="button" class="btn secondary block" id="addNova">+ Adicionar outra cor/tamanho</button>
    <button class="btn ok big block" style="margin-top:14px" id="emOk">Salvar entrada</button>
    <button class="btn danger block" style="margin-top:8px" id="emCancel">Cancelar</button>`, (sh) => {
    const novas = []; // { pick, el }
    const addNova = () => {
      const box = document.createElement('div');
      box.className = 'card nova-var';
      box.innerHTML = `${pickerHTML(colorOptions(own))}
        <div class="two"><label class="field"><span>Quantidade</span><input data-nq type="number" min="1" value="1" inputmode="numeric"></label>
        <label class="field"><span>Código da etiqueta <small class="muted">(opcional)</small></span>
          <div class="input-with-btn"><input data-nc placeholder="Bipe ou digite" autocomplete="off"><button type="button" class="btn sell" data-ncscan title="Ler QR code ou código de barras">${ic('camera')} Ler</button></div></label></div>
        <button type="button" class="btn ghost" data-rmn style="padding:4px 10px">Remover</button>`;
      $('#novas', sh).appendChild(box);
      const item = { pick: bindPicker(box), el: box };
      novas.push(item);
      $('[data-rmn]', box).onclick = () => { novas.splice(novas.indexOf(item), 1); box.remove(); };
      // lê QR code ou código de barras por cima desta janela, sem perder o que já foi preenchido
      $('[data-ncscan]', box).onclick = () => openScanner({ mode: 'field', overSheet: true, onCode: (c) => {
        const hit = findByBarcode(c);
        if (hit) return toast(`Esse código já é de "${hit.product.name}" (${hit.variant.color || '—'} ${hit.variant.size || ''}).`, 4000);
        $('[data-nc]', box).value = c;
      } });
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    $('#addNova', sh).onclick = addNova;
    if (!vs.length) addNova();
    $$('[data-inc]', sh).forEach((b) => b.onclick = () => { const i = $(`[data-eq="${b.dataset.inc}"]`, sh); i.value = int(i.value) + 1; });
    $$('[data-dec]', sh).forEach((b) => b.onclick = () => { const i = $(`[data-eq="${b.dataset.dec}"]`, sh); i.value = Math.max(0, int(i.value) - 1); });
    const voltar = () => { if (opts.volta === 'produto') { closeSheet(); viewProduct(p.id); } else { closeSheet(); openScanner({ mode: 'in' }); } };
    $('#emCancel', sh).onclick = voltar;
    $('#emOk', sh).onclick = async () => {
      const lanc = [];
      vs.forEach((v) => { const n = int($(`[data-eq="${v.id}"]`, sh).value); if (n > 0) lanc.push([v, n]); });
      for (const it of novas) {
        const { color, size } = it.pick;
        if (!color && !size) return toast('Escolha a cor e o tamanho da nova variação (ou remova).', 3500);
        const n = Math.max(1, int($('[data-nq]', it.el).value));
        const code = normCode($('[data-nc]', it.el).value);
        if (code) { const hit = findByBarcode(code); if (hit) return toast(`O código ${code} já é de "${hit.product.name}".`, 3500); }
        let v = variantsOf(p.id).find((x) => x.color.toLowerCase() === color.toLowerCase() && x.size.toLowerCase() === size.toLowerCase());
        if (!v) { v = { id: uid(), productId: p.id, color, size, barcode: code, qty: 0, min: 1 }; S.variants.push(v); }
        else if (code && !v.barcode) v.barcode = code;
        lanc.push([v, n]);
      }
      if (!lanc.length) return toast('Coloque a quantidade em pelo menos uma cor/tamanho.', 3000);
      const total = lanc.reduce((a, [, n]) => a + n, 0);
      if (opts.volta === 'produto') {
        lanc.forEach(([v, n]) => { v.qty += n; addMove('entrada', v, n, p.cost || 0, 'Entrada manual'); });
        save(); closeSheet(); toast(`+${total} peça${total > 1 ? 's' : ''} no estoque`); viewProduct(p.id);
        return;
      }
      closeSheet();
      await openScanner({ mode: 'in' });
      lanc.forEach(([v, n]) => addEntrada(v, n, 'Entrada manual'));
    };
  });
}


// Foto do produto a partir do link de um QR code (busca na nuvem, porque o navegador não deixa ler outros sites)
async function qrFoto(url) {
  try {
    if (typeof NUVEM === 'undefined' || !NUVEM.sb) return null;
    const { data, error } = await NUVEM.sb.functions.invoke('qr-foto', { body: { url } });
    if (error || !data) return null;
    if (data.foto) { try { const b = await (await fetch(data.foto)).blob(); data.foto = await resizeImage(b, 600); } catch (_) { data.foto = ''; } }
    return data;
  } catch (_) { return null; }
}


// ---------- Condicional: a cliente leva para casa e decide depois ----------
const condAbertas = () => (S.condicionais || []).filter((x) => x.brandId === S.currentBrandId && x.status === 'aberta').sort((a, b) => a.devolverAte.localeCompare(b.devolverAte));
const condPecas = (cd) => cd.items.reduce((a, it) => a + it.qty, 0);
const condValor = (cd) => round2(cd.items.reduce((a, it) => a + it.qty * it.price, 0));
function condRowHTML(cd) {
  const c = getCustomer(cd.customerId);
  const atrasada = new Date(cd.devolverAte + 'T23:59:59') < new Date();
  return `<button class="list-item" data-cond="${cd.id}"><div class="thumb">${ic('basket')}</div>
    <div class="grow"><div class="ellipsis"><b>${esc(c ? c.name : 'Cliente')}</b></div>
      <div class="small ${atrasada ? 'danger-text' : 'muted'}">${condPecas(cd)} peça${condPecas(cd) > 1 ? 's' : ''} · ${atrasada ? 'era para voltar' : 'volta até'} ${fmtDay(cd.devolverAte + 'T12:00:00')}</div></div>
    <span class="small"><b>${money(condValor(cd))}</b></span></button>`;
}
function condTexto(cd) {
  const c = getCustomer(cd.customerId); const b = brand();
  const linhas = cd.items.map((it) => `• ${it.snap.name} ${[it.snap.color, it.snap.size].filter(Boolean).join(' ')} (${it.qty}x) ${money(it.price)}`).join('\n');
  return `Oi, ${firstName(c ? c.name : '')}! 💕\nEssas são as peças que você levou em consignado (condicional) da ${b ? b.name : 'loja'}:\n${linhas}\n\nTotal: ${money(condValor(cd))}\nPode devolver o que não for ficar até ${fmtDay(cd.devolverAte + 'T12:00:00')}. Qualquer dúvida, é só chamar!`;
}

function condicionalNovaSheet(onBack) {
  const c = cart(); const cust = getCustomer(c.customerId);
  const padrao = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  openSheet(`<h3>Consignado para ${esc(firstName(cust.name))}</h3>
    <p class="small muted" style="margin:0 0 10px">As peças saem do estoque da loja e ficam <b>em espera</b> na casa da cliente. Nada é cobrado agora. Quando ela voltar, você marca o que comprou e o que devolveu.</p>
    <div class="card small" style="margin:0 0 10px">${c.items.length} item(ns) · ${c.items.reduce((a, it) => a + it.qty, 0)} peça(s) · <b>${money(cartSubtotal())}</b></div>
    <label class="field"><span>Devolver até</span><input id="cdAte" type="date" value="${padrao}"></label>
    <label class="field"><span>Observação <small class="muted">(opcional)</small></span><input id="cdObs" placeholder="Ex.: vai provar com o marido"></label>
    <button class="btn cond big block" id="cdOk">Confirmar consignado</button>
    <button class="btn danger block" style="margin-top:8px" id="cdBack">Voltar para a sacola</button>`, (sh) => {
    $('#cdBack', sh).onclick = onBack;
    $('#cdOk', sh).onclick = () => {
      for (const it of c.items) {
        const v = getVariant(it.variantId);
        const need = c.items.filter((x) => x.variantId === it.variantId).reduce((a, x) => a + x.qty, 0);
        if (!v || v.qty < need) return toast(`Estoque insuficiente: ${v ? getProduct(v.productId).name : 'peça removida'}.`, 3500);
      }
      const cd = { id: uid(), brandId: S.currentBrandId, customerId: cust.id, date: new Date().toISOString(), devolverAte: $('#cdAte', sh).value || padrao,
        obs: $('#cdObs', sh).value.trim(), status: 'aberta', items: [] };
      for (const it of c.items) {
        const v = getVariant(it.variantId);
        v.qty -= it.qty;
        const m = addMove('condicional', v, it.qty, it.price, `Condicional: ${cust.name}`);
        m.customerId = cust.id; m.condId = cd.id;
        cd.items.push({ id: uid(), variantId: v.id, productId: v.productId, qty: it.qty, price: it.price, moveId: m.id, snap: m.snap, resultado: null });
      }
      (S.condicionais = S.condicionais || []).push(cd);
      c.items = []; c.customerId = null;
      save(); drawCartBar(); vibrate([40, 40]);
      openSheet(`<div class="done-check">${ic('basket')}</div><h2 style="text-align:center">Consignado registrado!</h2>
        <p style="text-align:center" class="muted">${condPecas(cd)} peça(s) com ${esc(cust.name)} · volta até <b>${fmtDay(cd.devolverAte + 'T12:00:00')}</b></p>
        ${sendButtons(cust, 'cdSend', 'Mandar a lista', true)}
        <button class="btn secondary block" style="margin-top:10px" id="cdFim">Fechar</button>`, (s2) => {
        bindSend(s2, cust, 'cdSend', 'Peças em condicional', () => condTexto(cd));
        $('#cdFim', s2).onclick = () => { closeSheet(); render(); };
      });
    };
  });
}

function condicionalAcertoSheet(cd) {
  if (!cd) return;
  const cust = getCustomer(cd.customerId);
  let pay = 'pix';
  const res = {}; cd.items.forEach((it) => { res[it.id] = it.resultado || null; });
  const draw = () => openSheet(`<h3>Consignado de ${esc(cust ? cust.name : 'cliente')}</h3>
    <p class="small muted" style="margin:0 0 10px">Levou em ${fmtDay(cd.date)} · volta até ${fmtDay(cd.devolverAte + 'T12:00:00')}${cd.obs ? ` · ${esc(cd.obs)}` : ''}</p>
    <div class="btn-row" style="margin-bottom:8px"><button class="btn sell" id="allBuy">Comprou tudo</button><button class="btn ok" id="allBack">Devolveu tudo</button></div>
    <div class="list">${cd.items.map((it) => { const p = getProduct(it.productId); return `<div class="list-item cond-item">${p ? thumbHTML(p) : '<div class="thumb">' + ic('shirt') + '</div>'}
      <div class="grow"><div class="ellipsis"><b>${esc(it.snap.name)}</b></div><div class="small muted">${swatch(it.snap.color)}${esc(it.snap.color || '—')} · Tam. ${esc(it.snap.size || '—')} · ${it.qty} × ${money(it.price)}</div>
        <div class="btn-row" style="margin-top:6px">
          <button type="button" class="btn ${res[it.id] === 'vendida' ? 'sell' : 'ghost'}" data-r="${it.id}" data-v="vendida">Comprou</button>
          <button type="button" class="btn ${res[it.id] === 'devolvida' ? 'ok' : 'ghost'}" data-r="${it.id}" data-v="devolvida">↩ Devolveu</button></div></div></div>`; }).join('')}</div>
    <div id="cdPay"></div>
    <div class="total-row"><span>Total a cobrar</span><b id="cdTot"></b></div>
    <button class="btn sell big block" id="cdFinal">Finalizar consignado</button>
    ${cust ? sendButtons(cust, 'cdLemb', 'Lembrar a cliente') : ''}
    <button class="btn danger block" style="margin-top:8px" id="cdClose">Fechar (continua em espera)</button>`, (sh) => {
    const vendidas = () => cd.items.filter((it) => res[it.id] === 'vendida');
    const sub = () => round2(vendidas().reduce((a, it) => a + it.qty * it.price, 0));
    const tot = () => round2(Math.max(0, sub() - num(($('#cdDisc', sh) || {}).value)));
    const upd = () => {
      const falta = cd.items.filter((it) => !res[it.id]).length;
      $('#cdTot', sh).textContent = money(tot());
      $('#cdFinal', sh).textContent = falta ? `Marque as ${falta} peça(s) que faltam` : vendidas().length ? `Finalizar · cobrar ${money(tot())}` : 'Finalizar · devolveu tudo';
      $('#cdFinal', sh).disabled = !!falta;
    };
    const box = $('#cdPay', sh);
    if (vendidas().length) {
      box.innerHTML = `<div class="section-title">Pagamento do que ela comprou</div>
        <div class="chips wrap">${Object.entries(PAY).map(([k, l]) => `<button type="button" class="chip big ${k === pay ? 'active' : ''}" data-cp="${k}">${l}</button>`).join('')}</div>
        <label class="field"><span>Desconto (R$)</span><input id="cdDisc" inputmode="decimal" placeholder="0,00"></label>`;
      $$('[data-cp]', sh).forEach((b) => b.onclick = () => { pay = b.dataset.cp; $$('[data-cp]', sh).forEach((x) => x.classList.toggle('active', x.dataset.cp === pay)); });
      $('#cdDisc', sh).oninput = upd;
    }
    $$('[data-r]', sh).forEach((b) => b.onclick = () => { res[b.dataset.r] = b.dataset.v; draw(); });
    $('#allBuy', sh).onclick = () => { cd.items.forEach((it) => { res[it.id] = 'vendida'; }); draw(); };
    $('#allBack', sh).onclick = () => { cd.items.forEach((it) => { res[it.id] = 'devolvida'; }); draw(); };
    $('#cdClose', sh).onclick = () => { closeSheet(); render(); };
    if (cust) bindSend(sh, cust, 'cdLemb', 'Peças em condicional', () => condTexto(cd));
    $('#cdFinal', sh).onclick = () => {
      if (cd.items.some((it) => !res[it.id])) return;
      if (typeof exigirPlano === 'function' && !exigirPlano()) return;
      const agora = new Date().toISOString();
      // devolvidas voltam ao estoque
      cd.items.filter((it) => res[it.id] === 'devolvida').forEach((it) => {
        const v = getVariant(it.variantId);
        if (v) { v.qty += it.qty; const m = addMove('estorno', v, it.qty, it.price, 'Condicional devolvida'); m.customerId = cd.customerId; m.condId = cd.id; }
        it.resultado = 'devolvida';
      });
      let sale = null;
      const vs = vendidas();
      if (vs.length) {
        const s0 = sub(); const t = tot(); const factor = s0 ? t / s0 : 1;
        sale = { id: uid(), brandId: S.currentBrandId, customerId: cd.customerId, date: agora, items: [], payment: pay, discount: round2(s0 - t), total: 0, payments: [], dueDate: null, condId: cd.id };
        vs.forEach((it) => {
          const v = getVariant(it.variantId);
          const m = v && getProduct(v.productId) ? addMove('venda', v, it.qty, round2(it.price * factor), 'Comprou na condicional')
            : (S.moves.push({ id: uid(), brandId: S.currentBrandId, productId: it.productId, variantId: it.variantId, type: 'venda', qty: it.qty, unitPrice: round2(it.price * factor), date: agora, note: 'Comprou na condicional', snap: it.snap }), S.moves[S.moves.length - 1]);
          m.saleId = sale.id; m.customerId = cd.customerId; m.payment = pay; m.condId = cd.id;
          sale.items.push(m.id); sale.total += m.qty * m.unitPrice; it.resultado = 'vendida';
        });
        sale.total = round2(sale.total);
        if (pay === 'fiado') sale.dueDate = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
        else if (sale.total > 0) sale.payments.push({ date: agora, amount: sale.total, method: pay });
        S.sales.push(sale);
      }
      cd.status = 'fechada'; cd.fechadaEm = agora; cd.saleId = sale ? sale.id : null;
      S.moves.filter((m) => m.condId === cd.id && m.type === 'condicional').forEach((m) => { m.fechada = true; });
      save(); vibrate([40, 40, 40]);
      if (sale) saleDoneSheet(sale);
      else { closeSheet(); toast('Consignado finalizado: tudo voltou para o estoque.', 3500); render(); }
    };
    upd();
  });
  draw();
}

// Consignados no cadastro da cliente: os em aberto (para finalizar) e o histórico do que ela ficou e devolveu
function condHistoricoHTML(cid) {
  const todos = (S.condicionais || []).filter((x) => x.brandId === S.currentBrandId && x.customerId === cid).sort((a, b) => b.date.localeCompare(a.date));
  if (!todos.length) return '';
  const linha = (it) => `${esc(it.snap.name)} ${esc([it.snap.color, it.snap.size].filter(Boolean).join(' '))}${it.qty > 1 ? ` (${it.qty}x)` : ''}`;
  return `<div class="section-title" style="margin-top:12px">Consignados</div>
    <div class="list">${todos.map((cd) => cd.status === 'aberta' ? condRowHTML(cd) : `<div class="list-item"><div class="thumb">${ic('check')}</div><div class="grow small">
      <div><b>Finalizado</b> · levou em ${fmtDay(cd.date)}, voltou em ${fmtDay(cd.fechadaEm || cd.date)}</div>
      ${cd.items.some((it) => it.resultado === 'vendida') ? `<div><b>Ficou com:</b> ${cd.items.filter((it) => it.resultado === 'vendida').map(linha).join(', ')}</div>` : '<div>Não ficou com nenhuma peça</div>'}
      ${cd.items.some((it) => it.resultado === 'devolvida') ? `<div class="muted">↩ Devolveu: ${cd.items.filter((it) => it.resultado === 'devolvida').map(linha).join(', ')}</div>` : ''}
    </div><b class="small">${money(round2(cd.items.filter((it) => it.resultado === 'vendida').reduce((a, it) => a + it.qty * it.price, 0)))}</b></div>`).join('')}</div>`;
}
