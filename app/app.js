/* =====================================================================
   SimplePOS Cloud — çox dükanlı brauzer proqramı
   Panel, Satışlar, Müştərilər. Məlumatlar Supabase bazasında saxlanır.
   ===================================================================== */
(function () {
'use strict';

const CFG = window.SAT_CONFIG || {};
if (!CFG.FIRMA_ADI) CFG.FIRMA_ADI = 'SimplePOS';
// İki üz, bir proqram: /app/ — SimplePOS (satış), /app/ledgera/ — Ledgera (mühasibat)
// Bir proqram, iki görünüş: mühasibat şirkəti Ledgera, dükan SimplePOS görünüşündə açılır.
// Giriş səhifəsinin görünüşü ünvana görədir (/app/ledgera/ — Ledgera, /app/ — SimplePOS).
const GIRIS_BREND = window.BREND === 'ledgera' ? 'ledgera' : '';
const POS_AD = CFG.FIRMA_ADI;
const BREND_AD = 'FACTS';   // mühasibat görünüşünün adı — dəyişmək üçün yalnız bu sətir (+ ledgera/index.html, manifest)
let BREND = GIRIS_BREND, SUAR = '';
function brendQur(b) {
  BREND = b ? 'ledgera' : '';
  CFG.FIRMA_ADI = BREND ? BREND_AD : POS_AD;
  SUAR = BREND ? 'Mühasibat uçotu' : 'Nisyə və kredit satışının uçotu';
  try { LOGO = BREND ? LOGO_LEDGERA : LOGO_POS; } catch (_) { /* ilk çağırışda loqolar hələ elan olunmayıb */ }
  document.body.classList.toggle('br-ledgera', !!BREND);
  const tc = document.querySelector('meta[name="theme-color"]'); if (tc) tc.content = BREND ? '#0f2c56' : '#3a2a1f';
}
brendQur(GIRIS_BREND);
// fayl yolları (kodlar.json və s.) app.js-in yanındadır
const ASSET = ((document.currentScript && document.currentScript.src) || '').replace(/app\.js[^/]*$/, '');
document.title = CFG.FIRMA_ADI;
const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
const S = { user: null, rol: null, ad: '', cache: {}, magaza: null, aktiv: false, admin: false, sistem: {} };
const AYLAR = ['Yanvar','Fevral','Mart','Aprel','May','İyun','İyul','Avqust','Sentyabr','Oktyabr','Noyabr','Dekabr'];
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
const app = $('#app');

/* ---------------- köməkçilər ---------------- */
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = v => (v == null || v === '' ? 0 : Number(v));
function fmt(v, dec) {
  const n = num(v);
  const s = Math.abs(n).toFixed(dec || (Math.round(n) === n ? 0 : 2));
  const [i, d] = s.split('.');
  return (n < 0 ? '−' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (d ? ',' + d : '');
}
const man = v => fmt(v) + ' ₼';
function fd(d) { if (!d) return ''; const [y, m, x] = String(d).slice(0, 10).split('-'); return `${x}.${m}.${y}`; }
function today() { const d = new Date(); return iso(d); }
function iso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function ayAdi(d) { const [y, m] = String(d).split('-'); return `${AYLAR[+m - 1]} ${y}`; }
function ayQisa(d) { const [y, m] = String(d).split('-'); return `${AYLAR[+m - 1].slice(0, 3)} ${y.slice(2)}`; }
function ayBasi(d) { return String(d).slice(0, 7) + '-01'; }
function aySonu(d) { const [y, m] = String(d).split('-').map(Number); return iso(new Date(y, m, 0)); }
const icaze = k => !!S.admin || (S.rol && !['bloklu', 'gozleyir'].includes(S.rol) && (S.icazeler && k in S.icazeler ? !!S.icazeler[k] : icazeDef(S.rol, k)));
const canWrite = () => (icaze('elave') || icaze('duzelis')) && S.aktiv;
const idareci = () => S.rol === 'admin' || S.rol === 'muhasib';
const firmaAdi = () => (S.magaza && S.magaza.ad) || CFG.FIRMA_ADI;
const gunFerqi = d => Math.round((new Date(d + 'T00:00:00') - new Date(today() + 'T00:00:00')) / 864e5);

function toast(msg, ms) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms || 2600);
}
// bazadan gələn köhnə mətnlərdə "müəssisə" → "şirkət"
const SIRKET_SOZ = { 'müəssisənin': 'şirkətin', 'müəssisədə': 'şirkətdə', 'müəssisə': 'şirkət' };
const sirketMetn = t => String(t).replace(/([Mm])üəssisə(nin|də)?/g, (w, b, k) => { const r = SIRKET_SOZ['müəssisə' + (k || '')]; return b === 'M' ? r[0].toUpperCase() + r.slice(1) : r; });
function fail(e) { console.error(e); const t = sirketMetn((e && (e.message || e.error_description)) || String(e)); toast(/row-level security|permission denied|violates row/i.test(t) ? 'Bu əməliyyat üçün icazəniz yoxdur' : 'Xəta: ' + t, 5000); }

async function q(builder) {
  const { data, error } = await builder;
  if (error) throw error;
  // bazaya yazılış alındısa — yadda saxlanıb, xəbərdarlıq lazım deyil
  if (builder && builder.method && !/^(GET|HEAD)$/i.test(builder.method) && !OXU_RPC.test(String(builder.url || ''))) temizle();
  return data;
}
/* ---------- yadda saxlanmamış dəyişiklik: səhifədən / pəncərədən çıxanda xəbərdarlıq ---------- */
const OXU_RPC = /\/rpc\/(admin_istifadeciler|admin_magazalar|devet_yoxla|firmalarim|idare_firmalarim|isci_siyahi|kassa_qaliq|uzvluklerim)\b/;
const KIRLI = { s: false, m: false };
let SON_HASH = '';
function temizle(yalnizModal) { KIRLI.m = false; if (!yalnizModal) KIRLI.s = false; }
function kirliSayilir(el) {
  if (!el || !el.closest || el.closest('[data-temiz]')) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName !== 'INPUT') return false;
  if (/^(search|month|date|week|checkbox|radio|file|color|range|password|hidden|button|submit)$/i.test(el.type)) return false;
  if (/axtar/i.test(el.placeholder || '') || el.classList.contains('fp-q')) return false;
  return true;
}
document.addEventListener('input', e => {
  if (!e.isTrusted || !kirliSayilir(e.target)) return;
  if (e.target.closest('#modal-root')) KIRLI.m = true; else if (e.target.closest('#app')) KIRLI.s = true;
}, true);
async function cixIcaze(yalnizModal) {
  if (!(yalnizModal ? KIRLI.m : (KIRLI.s || KIRLI.m))) return true;
  const ok = await sorus('Yazdıqlarınız yadda saxlanmayıb. Çıxsanız, doldurduğunuz məlumatlar itəcək. Həqiqətən çıxırsınız?', { ok: 'Bəli, çıx', legv: 'Qal', danger: true, fokusX: true });
  if (ok) temizle(yalnizModal);
  return ok;
}
async function modalBagla() { if (await cixIcaze(true)) closeModal(); }
window.addEventListener('beforeunload', e => { if (KIRLI.s || KIRLI.m) { e.preventDefault(); e.returnValue = ''; return ''; } });
// 1000 sətirdən çox olanda hissə-hissə oxu
async function all(make) {
  const out = []; const step = 1000;
  for (let from = 0; ; from += step) {
    const part = await q(make().range(from, from + step - 1));
    out.push(...part);
    if (part.length < step) break;
  }
  return out;
}

const ICON = {
  kassaI: '<path d="M21 18v1a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h14a2 2 0 012 2v1h-9a2 2 0 00-2 2v8a2 2 0 002 2h9zm-9-2h10V8H12v8zm4-2.5a1.5 1.5 0 110-3 1.5 1.5 0 010 3z"/>',
  chart: '<path d="M5 9.2h3V19H5V9.2zM10.6 5h2.8v14h-2.8V5zm5.6 8H19v6h-2.8v-6z"/>',
  cal: '<path d="M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2V6a2 2 0 00-2-2zm0 16H5V10h14v10zM7 12h5v5H7z"/>',
  trend: '<path d="M16 6l2.29 2.29-4.88 4.88-4-4L2 16.59 3.41 18l6-6 4 4 6.3-6.29L22 12V6z"/>',
  hist: '<path d="M13 3a9 9 0 00-9 9H1l3.89 3.89.07.14L9 12H6a7 7 0 112.05 4.95l-1.42 1.42A9 9 0 1013 3zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z"/>',
  gear: '<path d="M19.14 12.94a7.07 7.07 0 000-1.88l2.03-1.58a.48.48 0 00.12-.61l-1.92-3.32a.49.49 0 00-.59-.22l-2.39.96a7 7 0 00-1.62-.94l-.36-2.54A.48.48 0 0013.9 2h-3.84a.48.48 0 00-.48.41l-.36 2.54a7.3 7.3 0 00-1.62.94l-2.39-.96a.48.48 0 00-.59.22L2.7 8.47a.47.47 0 00.12.61l2.03 1.58a7.4 7.4 0 000 1.88l-2.03 1.58a.48.48 0 00-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.04.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54a7 7 0 001.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.47.47 0 00-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1112 8.4a3.6 3.6 0 010 7.2z"/>',
  doc: '<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"/>',
  clip: '<path d="M19 3h-4.18A3 3 0 0012 1a3 3 0 00-2.82 2H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2V5a2 2 0 00-2-2zm-7 0a1 1 0 110 2 1 1 0 010-2zm2 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z"/>',
  wallet: '<path d="M21 7.28V5a2 2 0 00-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-2.28A2 2 0 0022 15V9a2 2 0 00-1-1.72zM20 9v6h-7V9h7zM5 19V5h14v2h-6a2 2 0 00-2 2v6a2 2 0 002 2h6v2H5zm11-5.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3z"/>',
  grid: '<path d="M4 4h7v7H4V4zm9 0h7v7h-7V4zM4 13h7v7H4v-7zm9 0h7v7h-7v-7z"/>',
  down: '<path d="M5 20h14v-2H5v2zm7-4l5-5h-3V3h-4v8H7l5 5z"/>',
  up: '<path d="M5 20h14v-2H5v2zM12 2l-5 5h3v8h4V7h3l-5-5z"/>',
  box: '<path d="M20 7l-8-4-8 4v10l8 4 8-4V7zm-8-1.76L16.76 7.5 12 9.88 7.24 7.5 12 5.24zM6 9.12l5 2.5v6.76l-5-2.5V9.12zm7 9.26v-6.76l5-2.5v6.76l-5 2.5z"/>',
  panel: '<path d="M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z"/>',
  sale: '<path d="M7 18c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zM1 2v2h2l3.6 7.59-1.35 2.45C4.52 15.37 5.48 17 7 17h12v-2H7l1.1-2h7.45c.75 0 1.41-.41 1.75-1.03L21.7 4H5.21l-.94-2H1zm16 16c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/>',
  bina: '<path d="M3 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v5h5a1 1 0 0 1 1 1v11h-7v-4h-4v4H3zm3-15v2h2V6H6zm4 0v2h2V6h-2zm-4 4v2h2v-2H6zm4 0v2h2v-2h-2zm-4 4v2h2v-2H6zm11-2v2h2v-2h-2zm0 4v2h2v-2h-2z"/>',
  users: '<path d="M16 11c1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 3-1.34 3-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5C15 14.17 10.33 13 8 13zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/>',
  exp: '<path d="M20 4H4c-1.11 0-2 .89-2 2v12c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V6c0-1.11-.89-2-2-2zm0 14H4v-6h16v6zm0-10H4V6h16v2z"/>',
  worker: '<path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/>',
  cash: '<path d="M11.8 10.9c-2.27-.59-3-1.2-3-2.15 0-1.09 1.01-1.85 2.7-1.85 1.78 0 2.44.85 2.5 2.1h2.21c-.07-1.72-1.12-3.3-3.21-3.81V3h-3v2.16c-1.94.42-3.5 1.68-3.5 3.61 0 2.31 1.91 3.46 4.7 4.13 2.5.6 3 1.48 3 2.41 0 .69-.49 1.79-2.7 1.79-2.06 0-2.87-.92-2.98-2.1h-2.2c.12 2.19 1.76 3.42 3.68 3.83V21h3v-2.15c1.95-.37 3.5-1.5 3.5-3.55 0-2.84-2.43-3.81-4.7-4.4z"/>',
  plus: '<path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>',
  print: '<path d="M19 8H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3zm-3 11H8v-5h8v5zm3-7c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zm-1-9H6v4h12V3z"/>'
};
const LOGO_POS = `<svg class="logo-ico" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21v17h30V21"/><path d="M6 13l4-7h28l4 7v2a5 5 0 0 1-9 3 5 5 0 0 1-9 0 5 5 0 0 1-9 0 5 5 0 0 1-9-3z"/><path d="M20 38v-9h8v9"/></svg>`;
const LOGO_LEDGERA = `<svg class="logo-ico fx-logo" viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="fxg1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6db4ff"/><stop offset="1" stop-color="#1d6fe8"/></linearGradient><linearGradient id="fxg2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3d8bff"/><stop offset="1" stop-color="#0f4fbf"/></linearGradient></defs><path d="M15.5 6H45l-4.2 9.5H11.3z" fill="url(#fxg1)"/><path d="M11 20h22.5l-4.2 9.5H6.8z" fill="url(#fxg1)" opacity=".92"/><path d="M15.5 6h9.2L13.2 42H4z" fill="url(#fxg2)"/></svg>`;
const LEDGERA_ART = `<svg class="lg-art" viewBox="0 0 420 300" fill="none" aria-hidden="true">
  <defs><linearGradient id="lgb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5aa0ff"/><stop offset="1" stop-color="#1660d6" stop-opacity=".35"/></linearGradient></defs>
  <g opacity=".22" stroke="#9fc2f5" stroke-width="1"><path d="M20 260h380M20 200h380M20 140h380M20 80h380"/></g>
  ${[[40, 200], [110, 165], [180, 180], [250, 120], [320, 70]].map(([x, y]) => `<rect x="${x}" y="${y}" width="42" height="${260 - y}" rx="7" fill="url(#lgb)"/>`).join('')}
  <path d="M30 210 L100 170 L170 185 L240 120 L330 55" stroke="#8fc0ff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M312 50 L338 48 L332 74" stroke="#8fc0ff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
let LOGO = BREND ? LOGO_LEDGERA : LOGO_POS;
// Dükanın sahəsi: nümunə yazılar ona uyğun dəyişir
const SAHELER = [['muhasibat', 'Mühasibat uçotu (qaimə, ƏDV, əmək haqqı)'], ['mebel', 'Mebel'], ['elektronika', 'Elektronika və məişət texnikası'], ['telefon', 'Telefon və aksesuar'], ['geyim', 'Geyim və ayaqqabı'],
  ['tikinti', 'Tikinti materialları'], ['xalca', 'Xalça və ev tekstili'], ['zinet', 'Zərgərlik'], ['market', 'Market və ərzaq'], ['diger', 'Digər']];
const MEQSEDLER = [['muhasib', 'Mühasibatlıq', 'Bir neçə şirkətin uçotu', '📒'], ['mebel', 'Mebel', 'Mebel satışı', '🛋️'], ['elektronika', 'Elektronika', 'Məişət texnikası', '📺'],
  ['telefon', 'Telefon', 'Telefon və aksesuar', '📱'], ['geyim', 'Geyim', 'Geyim və ayaqqabı', '👕'], ['tikinti', 'Tikinti', 'Tikinti materialları', '🧱'],
  ['xalca', 'Xalça', 'Xalça və ev tekstili', '🧶'], ['zinet', 'Zərgərlik', 'Qızıl və zinət', '💍'], ['market', 'Market', 'Market və ərzaq', '🛒'], ['diger', 'Digər', 'Başqa satış sahəsi', '🏪']];
const meqsedKafel = () => `<div class="mqs">${MEQSEDLER.map(([k, t, a, e]) => `<button type="button" class="mq" data-mq="${k}"><span class="mq-e">${e}</span><b>${t}</b><small>${a}</small></button>`).join('')}</div>`;
const saheAd = k => (SAHELER.find(x => x[0] === k) || SAHELER[SAHELER.length - 1])[1];
const saheOpt = sec => SAHELER.map(([k, t]) => `<option value="${k}" ${k === sec ? 'selected' : ''}>${t}</option>`).join('');
const NUMUNE = {
  mebel: ['Künc divan Milano', 'Divanlar', 'Mətbəx mebeli', 'Mətbəx dəsti 2.4 m'], elektronika: ['Soyuducu Samsung RB34', 'Soyuducular', 'Paltaryuyan maşın', 'Televizor LG 55"'],
  telefon: ['iPhone 15 128 GB', 'Smartfonlar', 'Telefon', 'Samsung Galaxy A55'], geyim: ['Kişi kostyumu', 'Kostyumlar', 'Paltar', 'Qadın paltosu'],
  tikinti: ['Sement M400 (50 kq)', 'Sement', 'Tikinti materialı', 'Laminat 8 mm (m²)'], xalca: ['Xalça 2×3 m', 'Xalçalar', 'Xalça', 'Yorğan-döşək dəsti'],
  zinet: ['Qızıl üzük 585', 'Üzüklər', 'Qızıl əşya', 'Qızıl sırğa'], market: ['Un 25 kq', 'Ərzaq', 'Ərzaq', 'Şəkər 10 kq'], diger: ['Məhsulun adı', 'Kateqoriya', 'Mal', 'Başqa məhsul'] };
const numune = () => NUMUNE[S.magaza && S.magaza.sahe] || NUMUNE.diger;
const ico = k => `<svg class="ico" viewBox="0 0 24 24" fill="currentColor">${ICON[k]}</svg>`;

/* ---------------- modal ---------------- */
function modal(title, body, foot, wide) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="overlay"><div class="modal ${wide ? 'wide' : ''}">
    <div class="mh"><h3>${title}</h3><button class="x" data-close>×</button></div>
    <div class="mb">${body}</div>${foot ? `<div class="mf">${foot}</div>` : ''}</div></div>`;
  const ov = $('.overlay', root);
  temizle(true); document.body.classList.add('modal-acik');
  // telefonda geniş cədvəllər pəncərədən çıxmasın — öz içində sağa-sola sürüşsün
  $$('.mb table', root).forEach(t => { if (t.closest('.tbl-wrap,.m-tbl')) return; const r = t.rows[0]; if (r && r.cells.length <= 2) t.classList.add('kv'); const w = document.createElement('div'); w.className = 'm-tbl'; t.parentNode.insertBefore(w, t); w.appendChild(t); });
  ov.addEventListener('mousedown', e => { if (e.target === ov) modalBagla(); });
  $$('[data-close]', root).forEach(b => b.onclick = modalBagla);
  return $('.modal', root);
}
// Sayt daxilində təsdiq / sual pəncərəsi (brauzerin confirm/prompt əvəzinə)
function sorus(msg, o = {}) {
  return new Promise(res => {
    let root = document.getElementById('dlg-root'); if (!root) { root = document.createElement('div'); root.id = 'dlg-root'; document.body.appendChild(root); }
    const sil = o.danger != null ? o.danger : /silin|ləğv|həmişəlik/i.test(msg);
    root.innerHTML = `<div class="overlay dlg-ov"><div class="modal dlg"><div class="mb" style="padding-top:20px"><div class="dlg-t">${esc(msg)}</div>
      ${o.input != null ? `<input class="in" id="dlgi" type="${o.tip || 'text'}" style="margin-top:12px" value="${esc(o.input)}" autocomplete="off">` : ''}</div>
      <div class="mf"><button class="btn" id="dlgx">${o.legv || 'Xeyr'}</button><button class="btn ${sil ? 'danger-f' : 'primary'}" id="dlgo">${o.ok || (sil ? 'Bəli, sil' : 'Bəli')}</button></div></div></div>`;
    const inp = document.getElementById('dlgi');
    const bit = v => { document.removeEventListener('keydown', kb, true); root.innerHTML = ''; res(v); };
    const kb = e => { if (e.key === 'Escape') { e.stopPropagation(); bit(o.input != null ? null : false); } else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); bit(o.input != null ? inp.value : true); } };
    document.addEventListener('keydown', kb, true);
    document.getElementById('dlgx').onclick = () => bit(o.input != null ? null : false);
    document.getElementById('dlgo').onclick = () => bit(o.input != null ? inp.value : true);
    $('.dlg-ov', root).addEventListener('mousedown', e => { if (e.target.classList.contains('dlg-ov')) bit(o.input != null ? null : false); });
    setTimeout(() => (inp || document.getElementById(o.fokusX ? 'dlgx' : 'dlgo')).focus(), 30);
  });
}
const tesdiq = (msg, o) => sorus(msg, o);
function closeModal() { $('#modal-root').innerHTML = ''; temizle(true); document.body.classList.remove('modal-acik'); }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#modal-root').innerHTML) modalBagla(); });

/* ---------------- giriş / qeydiyyat ---------------- */
const SAYT = () => location.origin + location.pathname;
/* ---------- təhlükəsizlik: şifrə tələbi, uğursuz cəhd limiti, avtomatik çıxış ---------- */
const SADE_SIFRE = /^(12345678|123456789|1234567890|87654321|qwertyui|qwerty12|qwerty123|password|password1|parol123|abcd1234|abc12345|11111111|00000000|12341234|azerbaijan1|azerbaycan1)$/i;
function sifreXeta(p) {
  p = String(p || '');
  if (p.length < 8) return 'Şifrə ən azı 8 simvoldan ibarət olmalıdır.';
  if (!/[A-Za-zƏəÖöÜüĞğIıİÇçŞş]/.test(p) || !/\d/.test(p)) return 'Şifrədə həm hərf, həm də rəqəm olmalıdır.';
  if (SADE_SIFRE.test(p) || /^(.)\1+$/.test(p) || /^(.{1,3})\1+$/.test(p)) return 'Bu şifrə asan təxmin edilir. Daha mürəkkəb şifrə seçin.';
  return '';
}
function sifreGuc(p) {
  p = String(p || ''); if (!p) return 0; if (sifreXeta(p)) return 1;
  let b = 2; if (p.length >= 12) b++; if (/[A-ZƏÖÜĞIÇŞ]/.test(p) && /[a-zəöüğıçş]/.test(p) && /[^A-Za-z0-9ƏəÖöÜüĞğIıİÇçŞş]/.test(p)) b++; return Math.min(b, 4);
}
// yeni şifrə xanasının altında güc göstəricisi
function sifreOlcu(inp) {
  if (!inp || inp.dataset.olcu) return; inp.dataset.olcu = 1;
  const d = document.createElement('div'); d.className = 'sg-olcu'; d.innerHTML = '<div class="sg-x"><i></i></div><small>Ən azı 8 simvol, hərf və rəqəm</small>';
  (inp.closest('.field') || inp.parentNode).appendChild(d);
  inp.addEventListener('input', () => { const g = sifreGuc(inp.value), x = sifreXeta(inp.value);
    d.className = 'sg-olcu g' + g; $('small', d).textContent = !inp.value ? 'Ən azı 8 simvol, hərf və rəqəm' : x || ['', '', 'Qəbul edilir', 'Güclü', 'Çox güclü'][g]; });
}
const CEHD = {
  al() { try { return JSON.parse(localStorage.getItem('giris_cehd') || '{}'); } catch (_) { return {}; } },
  yaz(o) { try { localStorage.setItem('giris_cehd', JSON.stringify(o)); } catch (_) {} },
  kilid() { const o = CEHD.al(); return o.k && o.k > Date.now() ? Math.ceil((o.k - Date.now()) / 1000) : 0; },
  sehv() { const o = CEHD.al(); o.n = (o.n || 0) + 1; if (o.n >= 5) o.k = Date.now() + 60000 * Math.pow(2, Math.min(o.n - 5, 4)); CEHD.yaz(o); },
  sifirla() { CEHD.yaz({}); } };
const CIXIS_SECIM = [[15, '15 dəqiqə'], [30, '30 dəqiqə'], [60, '1 saat'], [120, '2 saat'], [240, '4 saat']];
const cixisDeq = () => { try { return +localStorage.getItem('cixis_deq') || 30; } catch (_) { return 30; } };
let AKT_SON = 0;
function aktivlik() { const t = Date.now(); if (t - AKT_SON < 10000) return; AKT_SON = t; try { localStorage.setItem('son_akt', t); } catch (_) {} }
const sonAkt = () => { try { return +localStorage.getItem('son_akt') || 0; } catch (_) { return 0; } };
['mousedown', 'keydown', 'touchstart', 'wheel', 'scroll'].forEach(ev => document.addEventListener(ev, () => { if (S.user && !$('#akt-xeb')) aktivlik(); }, { passive: true, capture: true }));
async function avtoCixis() {
  const x = $('#akt-xeb'); if (x) x.remove();
  try { await sb.auth.signOut(); } catch (_) {}
  S.user = null; S.magaza = null; S.cache = {}; YOL.length = 0; temizle(); closeModal();
  history.replaceState(null, '', SAYT()); loginView('', 'giris', 'Uzun müddət fəaliyyət olmadığı üçün təhlükəsizlik məqsədilə hesabdan çıxış edildi. Yenidən daxil olun.');
}
setInterval(() => {
  if (!S.user) return;
  const lim = cixisDeq() * 60000, bos = Date.now() - (sonAkt() || Date.now());
  if (bos >= lim) return avtoCixis();
  if (bos >= lim - 60000 && !$('#akt-xeb')) {
    const d = document.createElement('div'); d.id = 'akt-xeb'; d.className = 'overlay dlg-ov';
    d.innerHTML = `<div class="modal dlg"><div class="mb" style="padding-top:20px"><div class="dlg-t"><b>Sessiya başa çatır</b>\nUzun müddət fəaliyyət olmadığı üçün <b id="akt-san">60</b> saniyədən sonra hesabdan avtomatik çıxış ediləcək.</div></div>
      <div class="mf"><button class="btn" id="akt-cix">Çıxış</button><button class="btn primary" id="akt-dav">Davam et</button></div></div>`;
    document.body.appendChild(d);
    const t = setInterval(() => { if (!document.body.contains(d)) return clearInterval(t); const q = Math.max(0, Math.ceil((lim - (Date.now() - sonAkt())) / 1000)); $('#akt-san').textContent = q; }, 1000);
    $('#akt-dav').onclick = () => { d.remove(); AKT_SON = 0; aktivlik(); };
    $('#akt-cix').onclick = () => avtoCixis();
    setTimeout(() => $('#akt-dav').focus(), 30);
  }
}, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.user && Date.now() - (sonAkt() || Date.now()) >= cixisDeq() * 60000) avtoCixis(); });
// Təhlükəsizlik pəncərəsi: avtomatik çıxış müddəti və şifrənin dəyişdirilməsi
function tehlukesizlikModal() {
  const isci = (S.user.email || '').endsWith(ISCI_DOMEN);
  const m = modal('🔒 Təhlükəsizlik', `<div class="field"><label class="f">Fəaliyyət olmadıqda avtomatik çıxış</label><select class="in" id="tcx">${CIXIS_SECIM.map(([k, t]) => `<option value="${k}" ${cixisDeq() === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <div class="cell-sub" style="margin-top:4px">Bu cihaz üçün tətbiq olunur. Ümumi istifadə olunan kompüterlərdə qısa müddət seçin.</div></div>
    <h3 style="margin:16px 0 8px">Şifrəni dəyiş</h3>
    <form id="tsf"><div class="field"><label class="f">Yeni şifrə</label><input class="in" type="password" name="p" autocomplete="new-password" required></div>
      <div class="field"><label class="f">Yeni şifrə (təkrar)</label><input class="in" type="password" name="p2" autocomplete="new-password" required></div>
      ${isci ? '' : '<div class="cell-sub">Şifrəni unutduqda giriş səhifəsində "Şifrəni unutmusunuz?" vasitəsilə e-poçtla bərpa edə bilərsiniz.</div>'}</form>`,
    '<button class="btn" data-close>Bağla</button><button class="btn primary" id="tsok">Şifrəni yenilə</button>');
  sifreOlcu($('#tsf [name=p]', m));
  $('#tcx', m).onchange = e => { try { localStorage.setItem('cixis_deq', e.target.value); } catch (_) {} AKT_SON = 0; aktivlik(); toast('Yadda saxlanıldı'); };
  $('#tsok', m).onclick = async () => { const f = $('#tsf', m);
    if (!f.reportValidity()) return; const x = sifreXeta(f.p.value); if (x) return toast(x, 5000); if (f.p.value !== f.p2.value) return toast('Şifrələr eyni deyil');
    $('#tsok', m).disabled = true; const { error } = await sb.auth.updateUser({ password: f.p.value }); $('#tsok', m).disabled = false;
    if (error) return toast(authXeta(error), 6000); closeModal(); toast('Şifrə yeniləndi'); };
}
function authXeta(e) {
  const m = (e && e.message) || '';
  if (/already registered|already been registered/i.test(m)) return 'Bu e-poçt artıq qeydiyyatdan keçib. "Daxil ol" bölməsindən girin.';
  if (/Invalid login/i.test(m)) return 'E-poçt və ya şifrə yanlışdır.';
  if (/different from the old|should be different/i.test(m)) return 'Yeni şifrə köhnəsindən fərqli olmalıdır.';
  if (/Email not confirmed/i.test(m)) return 'E-poçtunuzu təsdiqləyin: gələn məktubdakı linkə basın.';
  if (/Database error/i.test(m)) return 'Qeydiyyat alınmadı. Dəvət kodunu yoxlayın.';
  if (/Password should be|at least 6/i.test(m)) return 'Şifrə ən azı 8 simvol olmalı, həm hərf, həm də rəqəm daxil etməlidir.';
  if (/same password|different from the old/i.test(m)) return 'Yeni şifrə köhnəsindən fərqli olmalıdır.';
  if (/rate limit|too many/i.test(m)) return 'Çox sayda cəhd edildi. Bir neçə dəqiqədən sonra yenidən cəhd edin.';
  if (/rate limit|too many/i.test(m)) return 'Çox cəhd edildi, bir az sonra yenidən yoxlayın.';
  if (/valid email|invalid format/i.test(m)) return 'E-poçt ünvanı düzgün deyil.';
  return m || 'Xəta baş verdi';
}
async function sistemOxu() {
  try { const r = await q(sb.from('sistem').select('*')); S.sistem = Object.fromEntries(r.map(x => [x.acar, x.deyer || ''])); } catch (_) {}
  return S.sistem;
}
// Qeydiyyatdan sonra e-poçta gələn kodla təsdiq — Supabase-də öz e-poçt göndəricisi (SMTP) qoşulub məktub şablonuna kod qoyulanda true edin
const KOD_TESDIQ = false;
function kodView(email, msg) {
  app.innerHTML = `<div class="login-wrap"><form class="login-card" id="kf">
    <div class="login-logo">${LOGO}</div><h1>${esc(CFG.FIRMA_ADI)}</h1><p>E-poçtun təsdiqi</p>
    <div class="muted" style="font-size:13.5px;line-height:1.55;margin:6px 0 14px"><b>${esc(email)}</b> ünvanına təsdiq kodu göndərildi. Kodu aşağıya yazın (məktub görünmürsə "Spam" qovluğuna baxın).</div>
    <div id="kmsg">${msg || ''}</div>
    <div class="field"><label class="f">Təsdiq kodu</label><input class="in" name="t" inputmode="numeric" autocomplete="one-time-code" maxlength="10" required style="font-size:22px;letter-spacing:6px;text-align:center;font-weight:700" placeholder="••••••"></div>
    <button class="btn primary" id="kok" style="width:100%;justify-content:center;padding:11px">Təsdiqlə və daxil ol</button>
    <div style="display:flex;justify-content:space-between;margin-top:12px;font-size:13px"><a href="#" id="kyen">Kodu yenidən göndər</a><a href="#" id="kgeri">← Girişə qayıt</a></div>
    <p class="muted" style="font-size:12px;margin:12px 0 0;text-align:center">Məktubda kod əvəzinə link varsa, linkə basmaq da kifayətdir — sonra burada daxil olun.</p></form></div>`;
  const f = $('#kf'), xeta = t => { $('#kmsg').innerHTML = `<div class="banner b-red-bg">${esc(t)}</div>`; }, ok = t => { $('#kmsg').innerHTML = `<div class="banner" style="background:#e8f5ec;color:#1e6b3a">${esc(t)}</div>`; };
  setTimeout(() => f.t.focus(), 50);
  f.onsubmit = async e => {
    e.preventDefault(); const t = f.t.value.replace(/\s/g, ''); if (t.length < 6) return xeta('Kodu tam yazın.');
    $('#kok').disabled = true;
    let { error } = await sb.auth.verifyOtp({ email, token: t, type: 'signup' });
    if (error) ({ error } = await sb.auth.verifyOtp({ email, token: t, type: 'email' }));
    $('#kok').disabled = false;
    if (error) return xeta(/expired|invalid/i.test(error.message || '') ? 'Kod yanlışdır və ya vaxtı keçib. "Kodu yenidən göndər" basın.' : authXeta(error));
    history.replaceState(null, '', SAYT()); start();
  };
  let gozle = 0;
  $('#kyen').onclick = async e => { e.preventDefault(); if (Date.now() < gozle) return xeta(`Yenidən göndərmək üçün ${Math.ceil((gozle - Date.now()) / 1000)} saniyə gözləyin.`);
    const { error } = await sb.auth.resend({ type: 'signup', email }); if (error) return xeta(authXeta(error)); gozle = Date.now() + 60000; ok('Yeni kod göndərildi.'); };
  $('#kgeri').onclick = e => { e.preventDefault(); loginView(''); };
}
function loginView(msg, rejim, bilgi) {
  brendQur('ledgera'); document.title = BREND_AD; document.body.classList.add('muh');   // giriş hamı üçün ümumidir; içəridə görünüş hesaba görə seçilir
  const MUH_YALNIZ = false;
  rejim = rejim || 'giris';
  const ilk = rejim === 'ilk'; if (ilk) rejim = 'yeni';   // işçinin ilk girişi: parolu özü təyin edir
  const sinaq = S.sistem.sinaq_gun || '14';
  const tabs = `<div class="seg" style="display:flex;margin:4px 0 16px">${[['giris', 'Daxil ol'], ['qeyd', 'Qeydiyyat']].map(([k, t]) =>
    `<button type="button" data-rj="${k}" class="${rejim === k || (rejim === 'unut' && k === 'giris') ? 'on' : ''}" style="flex:1">${t}</button>`).join('')}</div>`;
  let form = '';
  // işçi girişi: şirkət kodu + istifadəçi adı (linkdə ?k=123456 ola bilər)
  const urlKod = (new URLSearchParams(location.search).get('k') || '').replace(/\D/g, '').slice(0, 6);
  let isciRej = !!urlKod; try { if (!urlKod) isciRej = localStorage.getItem('giris_nov') === 'isci'; } catch (_) {}
  const kod0 = urlKod || (() => { try { return localStorage.getItem('giris_kodu') || ''; } catch (_) { return ''; } })();
  if (rejim === 'giris') form = `
    <div class="seg" id="gnov" style="display:none;margin:0 0 16px"><button type="button" data-gn="" class="${isciRej ? '' : 'on'}" style="flex:1">Şəxsi hesab</button><button type="button" data-gn="isci" class="${isciRej ? 'on' : ''}" style="flex:1">İşçi girişi</button></div>
    <div class="field" id="kodsah" ${isciRej ? '' : 'hidden'}><label class="f">Şirkət kodu</label><input class="in" name="sk" inputmode="numeric" maxlength="6" value="${esc(kod0)}" placeholder="6 rəqəm" style="letter-spacing:4px;font-weight:600;font-size:16px">
      <div class="cell-sub" style="margin-top:4px">Kodu şirkətin adminindən alın</div></div>
    <div class="field"><label class="f" id="elbl">${isciRej ? 'İstifadəçi adı' : 'E-poçt'}</label><input class="in" type="text" name="e" autocomplete="username" autocapitalize="off" required></div>
    <div class="field"><div style="display:flex;justify-content:space-between;align-items:baseline"><label class="f">Şifrə</label><a href="#" data-rj="unut" id="unutl" style="font-size:12.5px" ${isciRej ? 'hidden' : ''}>Şifrəni unutmusunuz?</a></div><input class="in" type="password" name="p" autocomplete="current-password" required></div>
    <button class="btn primary" style="width:100%;justify-content:center;padding:11px">Daxil ol</button>
    ${true ? `<div class="lg-isci"><a href="#" id="iscikec">${isciRej ? '← Şəxsi hesabla daxil olun' : 'Şirkət işçisisiniz? <b>İşçi girişi</b>'}</a></div>` : ''}`;
  else if (rejim === 'unut') form = `
    <p class="muted" style="font-size:13px;margin-top:0">E-poçtunuza şifrə yeniləmə linki göndəriləcək.</p>
    <div class="field"><label class="f">E-poçt</label><input class="in" type="text" name="e" autocapitalize="off" required></div>
    <button class="btn primary" style="width:100%;justify-content:center;padding:11px">Link göndər</button>
    <div style="text-align:center;margin-top:12px"><a href="#" data-rj="giris" style="font-size:13px">← Girişə qayıt</a></div>`;
  else if (rejim === 'yeni') form = `
    <p class="muted" style="font-size:13px;margin-top:0">${ilk ? (S.user && S.user.user_metadata && S.user.user_metadata.zeif_sifre ? 'Təhlükəsizlik tələbləri gücləndirilib. Davam etmək üçün yeni, daha güclü şifrə təyin edin.' : 'İlk giriş: özünüzə yeni şifrə təyin edin.') : 'Yeni şifrənizi yazın.'}</p>
    <div class="field"><label class="f">Yeni şifrə</label><input class="in" type="password" name="p" minlength="8" autocomplete="new-password" required></div>
    <div class="field"><label class="f">Yeni şifrə (təkrar)</label><input class="in" type="password" name="p2" minlength="8" autocomplete="new-password" required></div>
    <button class="btn primary" style="width:100%;justify-content:center;padding:11px">Şifrəni yadda saxla</button>
    ${ilk ? '<div style="text-align:center;margin-top:12px"><a href="#" id="ilkcix" style="font-size:13px">Çıxış</a></div>' : ''}`;
  else form = `
    <div id="addim1"><div class="mq-bas">Proqramdan nə üçün istifadə edəcəksiniz?</div>${meqsedKafel()}
      <div style="text-align:center;margin-top:12px"><a href="#" id="kodlink" style="font-size:13px">Dəvət kodum var →</a></div></div>
    <div id="addim2" style="display:none">
    <div class="mq-sec" id="mqsec"></div>
    <input type="hidden" name="sahe" value="mebel">
    <div id="yenidukan">
      <div class="field"><label class="f">Dükanın adı</label><input class="in" name="mg" placeholder="məs. Ulduz Mebel"></div></div>
    <div id="muhinfo" class="muted mq-info" style="display:none;font-size:13px;border-radius:10px;padding:10px 12px;margin-bottom:12px">Bir hesabla bir neçə şirkətin uçotu. Hər yeni şirkət ${esc(sinaq)} gün pulsuz.</div>
    <div id="kodlu" style="display:none">
      <div class="field"><label class="f">Dəvət kodu</label><input class="in" name="kod" maxlength="6" style="text-transform:uppercase;letter-spacing:3px;font-weight:600" placeholder="ABC123">
        <div class="cell-sub" id="kodinfo" style="margin-top:4px">Kodu şirkətin adminindən alın.</div></div></div>
    <div class="field"><label class="f">Ad Soyad</label><input class="in" name="ad" required></div>
    <div class="field" id="telsah"><label class="f">Telefon</label><input class="in" name="tel" type="tel" placeholder="050 000 00 00"></div>
    <div class="field"><label class="f">E-poçt</label><input class="in" type="email" name="e" autocomplete="username" required></div>
    <div class="field"><label class="f">Şifrə</label><input class="in" type="password" name="p" minlength="8" autocomplete="new-password" required></div>
    <button class="btn primary" style="width:100%;justify-content:center;padding:11px">Qeydiyyatdan keç</button>
    ${BREND ? '<div style="text-align:center;margin-top:12px"><a href="#" id="kodlink2" style="font-size:13px">Dəvət kodum var</a></div>' : ''}
    <p class="muted" style="font-size:12.5px;text-align:center;margin:10px 0 0" id="sinaqinfo">Yeni dükan ${esc(sinaq)} gün pulsuz işləyir.${S.sistem.qiymet ? ' Sonra: ' + esc(S.sistem.qiymet) + '.' : ''}</p></div>`;
  if (true) {
    const [bh, ba] = { giris: isciRej ? ['İşçi girişi', 'Şirkət kodu, istifadəçi adı və şifrə ilə daxil olun'] : ['Daxil olun', 'Hesabınıza daxil olmaq üçün məlumatlarınızı yazın'], qeyd: ['Hesab yaradın', `Sınaq müddəti ${S.sistem.sinaq_gun || 14} gün pulsuzdur`],
      unut: ['Şifrəni bərpa edin', ''], yeni: [ilk ? 'Yeni şifrə təyin edin' : 'Yeni şifrə', ''] }[rejim];
    const alt = rejim === 'giris' && isciRej ? '' : rejim === 'giris' ? 'Hesabınız yoxdur? <a href="#" data-rj="qeyd">Qeydiyyatdan keçin</a>' : rejim === 'qeyd' ? 'Artıq hesabınız var? <a href="#" data-rj="giris">Daxil olun</a>' : '';
    const KILID = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
    const QALXAN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/></svg>';
    app.innerHTML = fxSehife({ bh, ba, bilgi, form, msg, alt, KILID, tam: rejim !== 'yeni' });
    fxBagla();
  } else app.innerHTML = `<div class="login-wrap"><form class="login-card" id="lf">
    <div class="login-logo">${LOGO}</div><h1>${esc(CFG.FIRMA_ADI)}</h1><p>${esc(SUAR)}</p>
    ${rejim === 'yeni' ? '' : tabs}${bilgi ? `<div class="banner b-amber-bg" style="margin:0 0 14px;font-size:13px">${esc(bilgi)}</div>` : ''}${form}
    <div class="err">${esc(msg || '')}</div></form></div>`;
  const f = $('#lf');
  $$('[data-rj]', app).forEach(x => x.onclick = e => { e.preventDefault(); loginView('', x.dataset.rj); if (x.closest('.fx-nav') || x.closest('.fx-cta')) setTimeout(() => { const c = $('#lf'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 60); });
  const err = t => { $('.err', f).textContent = t; $('.err', f).style.color = ''; };
  const ok = t => { $('.err', f).textContent = t; $('.err', f).style.color = 'var(--green)'; };
  const btn = () => $('button.primary', f);
  if (f.p && f.p.autocomplete === 'new-password') sifreOlcu(f.p);
  if (rejim === 'qeyd') {
    let nv = 'yeni';
    const addim = (yeniNv, sahe) => {
      nv = yeniNv; if (sahe) f.sahe.value = sahe;
      $('#addim1').style.display = 'none'; $('#addim2').style.display = '';
      const M = MEQSEDLER.find(x => x[0] === (nv === 'muh' ? 'muhasib' : f.sahe.value));
      $('#mqsec').style.display = MUH_YALNIZ && nv === 'muh' ? 'none' : '';
      $('#mqsec').innerHTML = `<span>${nv === 'kod' ? '🔑 <b>Dəvət kodu ilə qoşulma</b>' : `${M[3]} <b>${esc(M[1])}</b> <small>${esc(M[2])}</small>`}</span><a href="#" id="mqdeyis">dəyiş</a>`;
      $('#mqdeyis').onclick = e => { e.preventDefault(); if (MUH_YALNIZ) return addim('muh'); $('#addim2').style.display = 'none'; $('#addim1').style.display = ''; };
      if ($('#kodlink2')) $('#kodlink2').style.display = MUH_YALNIZ && nv === 'muh' ? '' : 'none';
      $('#yenidukan').style.display = nv === 'yeni' ? '' : 'none'; $('#kodlu').style.display = nv === 'kod' ? '' : 'none';
      $('#muhinfo').style.display = nv === 'muh' && !MUH_YALNIZ ? '' : 'none'; $('#telsah').style.display = nv === 'kod' ? 'none' : '';
      $('#sinaqinfo').style.display = nv === 'yeni' ? '' : 'none';
      if (nv === 'yeni') f.mg.placeholder = 'məs. ' + ({ mebel: 'Ulduz Mebel', elektronika: 'Kamran Elektronika', telefon: 'Nur Telefon', geyim: 'Moda Geyim', tikinti: 'Usta Tikinti', xalca: 'Şirvan Xalça', zinet: 'Qızıl Dünyası', market: 'Bərəkət Market' }[f.sahe.value] || 'Dükanın adı');
      setTimeout(() => (nv === 'yeni' ? f.mg : nv === 'kod' ? f.kod : f.ad).focus(), 30);
    };
    $$('[data-mq]', f).forEach(b => b.onclick = () => b.dataset.mq === 'muhasib' ? addim('muh') : addim('yeni', b.dataset.mq));
    $('#kodlink').onclick = e => { e.preventDefault(); addim('kod'); };
    if (location.hash === '#muhasib' || (MUH_YALNIZ && GIRIS_BREND)) addim('muh');
    if ($('#kodlink2')) $('#kodlink2').onclick = e => { e.preventDefault(); addim('kod'); };
    let kodAd = null;
    f.kod.oninput = async () => {
      const k = f.kod.value.trim().toUpperCase(); kodAd = null;
      if (k.length < 6) { $('#kodinfo').textContent = 'Kodu şirkətin adminindən alın.'; return; }
      try { kodAd = await q(sb.rpc('devet_yoxla', { kod: k })); } catch (_) {}
      $('#kodinfo').innerHTML = kodAd ? '<span class="pos">✓ Kod düzgündür</span>' : '<span class="neg">Bu kod tapılmadı</span>';
    };
    f.onsubmit = async e => {
      e.preventDefault();
      if ($('#addim2').style.display === 'none') return err('Əvvəlcə sahəni seçin.');
      const data = { ad: f.ad.value.trim() };
      if (nv === 'yeni') { if (!f.mg.value.trim()) return err('Dükanın adını yazın.'); data.magaza_adi = f.mg.value.trim(); data.telefon = f.tel.value.trim(); data.sahe = f.sahe.value; }
      else if (nv === 'muh') { data.hesab = 'muhasib'; data.telefon = f.tel.value.trim(); }
      else { if (!kodAd) return err('Düzgün dəvət kodu yazın.'); data.devet_kodu = f.kod.value.trim().toUpperCase(); }
      const sx = sifreXeta(f.p.value); if (sx) return err(sx);
      btn().disabled = true;
      const { data: r, error } = await sb.auth.signUp({ email: f.e.value.trim(), password: f.p.value, options: { data, emailRedirectTo: SAYT() } });
      btn().disabled = false;
      if (error) return err(authXeta(error));
      if (r && r.session) return start();
      if (r && r.user && Array.isArray(r.user.identities) && r.user.identities.length === 0) return err('Bu e-poçt artıq qeydiyyatdan keçib.');
      if (KOD_TESDIQ) return kodView(f.e.value.trim());
      ok('Qeydiyyat alındı. E-poçtunuza təsdiq linki göndərildi (Spam qovluğunu da yoxlayın).');
    };
  } else if (rejim === 'unut') {
    f.onsubmit = async e => {
      e.preventDefault();
      if (!f.e.value.includes('@')) return err('İşçi hesabının şifrəsini şirkətin admini yeniləyir.');
      btn().disabled = true;
      const { error } = await sb.auth.resetPasswordForEmail(f.e.value.trim(), { redirectTo: SAYT() });
      btn().disabled = false;
      if (error) return err(authXeta(error));
      ok('Link göndərildi. E-poçtunuzu yoxlayın (spam qovluğunu da).');
    };
  } else if (rejim === 'yeni') {
    if ($('#ilkcix')) $('#ilkcix').onclick = async e => { e.preventDefault(); await sb.auth.signOut(); loginView(); };
    f.onsubmit = async e => {
      e.preventDefault();
      const sx = sifreXeta(f.p.value); if (sx) return err(sx);
      if (f.p.value !== f.p2.value) return err('Şifrələr eyni deyil.');
      btn().disabled = true;
      const { error } = await sb.auth.updateUser(ilk ? { password: f.p.value, data: { parol_deyis: false, zeif_sifre: false } } : { password: f.p.value });
      btn().disabled = false;
      if (error) return err(authXeta(error));
      toast('Şifrə yeniləndi'); history.replaceState(null, '', SAYT()); start();
    };
  } else {
    const isci = () => $('[data-gn="isci"]', f).classList.contains('on');
    // təhlükəsizlik: şirkətin adı yalnız uğurlu girişdən sonra görünür
    const YANLIS = 'Şirkət kodu, istifadəçi adı və ya şifrə yanlışdır.';
    f.sk.oninput = () => { f.sk.value = f.sk.value.replace(/\D/g, ''); };
    $$('[data-gn]', f).forEach(b => b.onclick = () => { $$('[data-gn]', f).forEach(x => x.classList.toggle('on', x === b));
      $('#kodsah').hidden = !isci(); $('#elbl').textContent = isci() ? 'İstifadəçi adı' : 'E-poçt'; try { localStorage.setItem('giris_nov', isci() ? 'isci' : ''); } catch (_) {}
      (isci() && f.sk.value.length < 6 ? f.sk : f.e).focus(); });
    if ($('#iscikec')) $('#iscikec').onclick = e => { e.preventDefault(); const ki = !isci(); try { localStorage.setItem('giris_nov', ki ? 'isci' : ''); } catch (_) {} loginView('', 'giris'); };
    f.onsubmit = async e => {
      e.preventDefault();
      const kl = CEHD.kilid(); if (kl) return err(`Çox sayda uğursuz cəhd edildi. ${kl} saniyədən sonra yenidən cəhd edin.`);
      if (isci() && f.sk.value.length !== 6) return err('Şirkət kodunu yazın (6 rəqəm).');
      btn().disabled = true;
      const gir = f.e.value.trim().toLowerCase(), email = gir.includes('@') ? gir : gir + ISCI_DOMEN;
      const { error } = await sb.auth.signInWithPassword({ email, password: f.p.value });
      btn().disabled = false;
      if (error && /Email not confirmed/i.test(error.message || '')) { const em = f.e.value.trim(); await sb.auth.resend({ type: 'signup', email: em });
        if (KOD_TESDIQ) return kodView(em, '<div class="banner b-amber-bg">E-poçtunuz hələ təsdiqlənməyib — yeni kod göndərdik.</div>');
        return err('E-poçtunuz hələ təsdiqlənməyib. Yeni təsdiq linki göndərdik — məktubdakı linkə basıb sonra daxil olun.'); }
      if (error) { if (/Invalid login/i.test(error.message || '')) CEHD.sehv(); const kl2 = CEHD.kilid();
        return err(kl2 ? `Çox sayda uğursuz cəhd edildi. ${kl2} saniyədən sonra yenidən cəhd edin.` : isci() && /Invalid login/i.test(error.message || '') ? YANLIS : authXeta(error)); }
      CEHD.sifirla(); AKT_SON = 0; aktivlik();
      if (isci()) {
        try { await q(sb.rpc('magaza_sec_kodla', { k: f.sk.value })); try { localStorage.setItem('giris_kodu', f.sk.value); } catch (_) {} }
        catch (er) { await sb.auth.signOut(); return err(sirketMetn((er && er.message) || er).replace(/^ERROR:\s*/, '')); }
      } else try { await sb.rpc('admin_cix'); } catch (_) {}   // admin həmişə admin paneldən başlasın
      // köhnə, zəif şifrə ilə girilibsə — yeni şifrə tələb olunur
      if (sifreXeta(f.p.value)) try { await sb.auth.updateUser({ data: { parol_deyis: true, zeif_sifre: true } }); } catch (_) {}
      history.replaceState(null, '', SAYT()); await start();
      if (isci() && S.magaza) toast('Xoş gəldiniz — ' + S.magaza.ad);
    };
  }
}

/* ---------- FACTS açılış (giriş) səhifəsi ---------- */
const FX_ART = `<svg class="fx-art" viewBox="0 0 560 420" fill="none" aria-hidden="true">
  <defs><linearGradient id="fa1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8cc6ff" stop-opacity=".55"/><stop offset="1" stop-color="#2d7ff0" stop-opacity=".12"/></linearGradient>
  <linearGradient id="fa2" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#1d6fe8"/><stop offset="1" stop-color="#7cc0ff"/></linearGradient>
  <linearGradient id="fa3" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9fd0ff"/><stop offset="1" stop-color="#2a76e6"/></linearGradient>
  <radialGradient id="fa4" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#4aa3ff" stop-opacity=".55"/><stop offset="1" stop-color="#4aa3ff" stop-opacity="0"/></radialGradient></defs>
  <ellipse cx="290" cy="345" rx="250" ry="62" fill="url(#fa4)"/>
  <path d="M60 330 L290 395 L520 330 L290 268 Z" fill="#1b4f9e" fill-opacity=".35" stroke="#6fb4ff" stroke-opacity=".45"/>
  <path d="M95 322 L290 377 L485 322 L290 270 Z" fill="none" stroke="#8fc6ff" stroke-opacity=".35"/>
  <g transform="translate(150 70) skewY(-12)"><rect width="250" height="190" rx="14" fill="url(#fa1)" stroke="#a8d4ff" stroke-opacity=".6"/>
    <rect x="18" y="20" width="70" height="8" rx="4" fill="#cfe6ff" fill-opacity=".7"/><rect x="18" y="36" width="44" height="6" rx="3" fill="#cfe6ff" fill-opacity=".45"/>
    ${[0, 1, 2, 3, 4, 5].map(i => `<rect x="${108 + i * 22}" y="${150 - [30, 44, 38, 62, 80, 104][i]}" width="14" height="${[30, 44, 38, 62, 80, 104][i]}" rx="3" fill="url(#fa2)"/>`).join('')}
    <path d="M104 112 L130 96 L152 104 L176 78 L198 70 L230 34" stroke="#d9efff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M216 34h14v14" stroke="#d9efff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="52" cy="122" r="30" fill="#2a76e6" fill-opacity=".55"/><path d="M52 92 A30 30 0 0 1 81 114 L52 122 Z" fill="#9fd0ff"/>
    <rect x="18" y="164" width="76" height="6" rx="3" fill="#cfe6ff" fill-opacity=".4"/></g>
  <g transform="translate(360 168)"><path d="M58 0 L112 20 V66 C112 104 88 130 58 142 C28 130 4 104 4 66 V20 Z" fill="url(#fa3)" fill-opacity=".9" stroke="#e3f2ff" stroke-opacity=".8" stroke-width="2"/>
    <rect x="38" y="62" width="40" height="34" rx="6" fill="#eaf5ff"/><path d="M45 62 V52 a13 13 0 0 1 26 0 V62" stroke="#eaf5ff" stroke-width="6" fill="none"/><circle cx="58" cy="77" r="5" fill="#2a76e6"/><rect x="56" y="78" width="4" height="10" rx="2" fill="#2a76e6"/></g>
</svg>`;
function fxIkon(k) {
  const P = { qalxan: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>', bina: '<rect x="4" y="3" width="11" height="18" rx="1"/><path d="M15 9h5v12h-5M8 7h3M8 11h3M8 15h3"/>',
    cihaz: '<rect x="2" y="4" width="15" height="11" rx="1.5"/><path d="M6 19h7M9.5 15v4"/><rect x="17" y="9" width="5" height="11" rx="1"/>', qaime: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 12h7M9 16h5"/>',
    vergi: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h3M13 12h3M8 16h3M13 16h3"/>', bank: '<path d="M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18"/>',
    maas: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 7h5M18.5 4.5v5"/>', satis: '<path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 8H6.2"/><circle cx="9" cy="20" r="1.5"/><circle cx="17" cy="20" r="1.5"/>',
    muqavile: '<path d="M7 3h8l4 4v14H7z"/><path d="M10 14l2 2 4-4"/>', bulud: '<path d="M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.5 1.5A3.5 3.5 0 0 0 7 18z"/>', qrafik: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    tel: '<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 12l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2"/>', poct: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/><path d="M9 9.5c.3 2 2.5 4.2 4.5 4.5l1-1.2 2 .8c-.3 1.3-1.4 2-2.6 1.8C10.8 15 8.9 13.1 8.5 10.2 8.3 9 9 7.8 10.3 7.6l.8 2z"/>', kilid: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    saat: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', jurnal: '<path d="M5 4h11l3 3v13H5z"/><path d="M9 9h6M9 13h6M9 17h3"/>', istifadeci: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M17 11l1.5 1.5L21 10"/>' }[k] || '';
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${P}</svg>`;
}
function fxSehife(o) {
  const sis = S.sistem || {}, gun = sis.sinaq_gun || 14, il = new Date().getFullYear();
  const tel = sis.elaqe_telefon, wa = (sis.elaqe_whatsapp || '').replace(/\D/g, ''), em = sis.elaqe_email;
  const kart = `<form class="fx-kart" id="lf"><h2>${o.bh}</h2>${o.ba ? `<p class="fx-kart-alt">${o.ba}</p>` : ''}${o.bilgi ? `<div class="banner b-amber-bg" style="margin:0 0 14px;font-size:13px">${esc(o.bilgi)}</div>` : ''}${o.form}
      <div class="err">${esc(o.msg || '')}</div>${o.alt ? `<div class="lg-alt">${o.alt}</div>` : ''}</form>
    <div class="fx-qoruma">${fxIkon('qalxan')}<div><b>Hesabınız qorunur</b><span>Güclü şifrə tələbi, səhv cəhdlərin məhdudlaşdırılması və fəaliyyət olmadıqda avtomatik çıxış</span></div></div>`;
  if (!o.tam) return `<div class="fx fx-sade"><header class="fx-nav"><div class="fx-brend">${LOGO}<span>${esc(BREND_AD)}</span></div></header><div class="fx-sade-ic">${kart}</div></div>`;
  const ACR = [['F', 'Finance', 'Maliyyə', 'Pul vəsaitlərinin hərəkəti, bank, kassa və maliyyə nəticələri'], ['A', 'Accounting', 'Mühasibat uçotu', 'Qaimə-fakturalar, əvəzləşmə, kontragentlər və uçot registrləri'],
    ['C', 'Commerce', 'Ticarət', 'Alış və satış əməliyyatları, müqavilələr və sənəd dövriyyəsi'], ['T', 'Taxes', 'Vergilər', 'ƏDV, mənfəət, ÖMV və digər bəyannamələrin hazırlanması'], ['S', 'Sales', 'Satış', 'Nağd, nisyə və kredit satışı, ödəniş qrafikləri, kassa']];
  const IMK = [['qaime', 'Elektron qaimə-fakturalar', 'e-taxes.gov.az faylının idxalı, qaimə yazılması və portala yükləmə paketinin hazırlanması.'],
    ['vergi', 'Vergi bəyannamələri', 'ƏDV, mənfəət (gəlir), ÖMV və illik bəyannamələr qaimə və ödəniş məlumatları əsasında avtomatik doldurulur.'],
    ['bank', 'Bank və ödənişlər', 'Bank çıxarışlarının idxalı, qaimələr üzrə ödənişlər, gözləyən ödənişlərin rəhbər tərəfindən təsdiqi.'],
    ['qrafik', 'ƏDV əvəzləşməsi', 'Ödənilmiş gələn qaimələr üzrə əvəzləşmə, depozit hesabının hərəkəti və aylıq cədvəllər.'],
    ['maas', 'Əmək haqqı və büdcə ödənişləri', 'Əmək haqqının hesablanması, DSMF, işsizlikdən sığorta, İTS və gəlir vergisi ödənişləri.'],
    ['muqavile', 'Müqavilələr', 'Alqı-satqı, xidmət, podrat və icarə müqavilələri şablonları; təhvil-təslim aktı, faktura və protokollar.'],
    ['satis', 'Satış və kassa', 'Nağd, nisyə və kredit satışı, ödəniş qrafikləri, müştəri borcları, çek və qəbz çapı.'],
    ['bina', 'Bir hesabda bütün şirkətlər', 'Mühasib bir hesabla bir neçə şirkətin uçotunu aparır; şirkətlər arasında keçid bir kliklə.']];
  const KIM = [['📒', 'Mühasiblər və mühasibat firmaları', 'Bir neçə şirkətin vergi və mühasibat uçotu bir yerdə: qaimələr, ödənişlər, bəyannamələr, xəbərdarlıqlar.'],
    ['🏪', 'Mağaza və ticarət müəssisələri', 'Mebel, elektronika, telefon, geyim, tikinti materialları, market və digər pərakəndə satış sahələri.'],
    ['💼', 'Sahibkarlar və rəhbərlər', 'Şirkətin vəziyyətinə istənilən yerdən baxış, gözləyən ödənişlərin təsdiqi, borcların və satışın izlənməsi.']];
  const TEH = [['kilid', 'Şifrələnmiş bağlantı', 'Brauzerlə server arasındakı bütün məlumat TLS ilə şifrələnir.'], ['bina', 'Şirkətlər üzrə ayrılıq', 'Hər şirkətin məlumatı verilənlər bazası səviyyəsində ayrıca qorunur; istifadəçi yalnız icazə verilmiş şirkəti görür.'],
    ['istifadeci', 'İstifadəçi hüquqları', 'İşçilərə yalnız lazım olan bölmələr açılır: baxış, yazma, silmə hüquqları ayrıca təyin edilir.'], ['jurnal', 'Dəyişiklik jurnalı', 'Kim, nə vaxt, hansı məlumatı daxil edib, dəyişib və ya silib — hamısı qeydə alınır.'],
    ['saat', 'Avtomatik çıxış', 'Proqram müəyyən müddət istifadə olunmadıqda hesabdan avtomatik çıxış edilir.'], ['qalxan', 'Şifrə siyasəti', 'Güclü şifrə tələbi və ardıcıl səhv cəhdlərdə girişin müvəqqəti bağlanması.']];
  const ela = [tel && `<a class="fx-ela-i" href="tel:${esc(tel.replace(/[^\d+]/g, ''))}">${fxIkon('tel')}<div><small>Telefon</small><b>${esc(tel)}</b></div></a>`,
    wa && `<a class="fx-ela-i" href="https://wa.me/${wa}" target="_blank" rel="noopener">${fxIkon('wa')}<div><small>WhatsApp</small><b>+${esc(wa)}</b></div></a>`,
    em && `<a class="fx-ela-i" href="mailto:${esc(em)}">${fxIkon('poct')}<div><small>E-poçt</small><b>${esc(em)}</b></div></a>`].filter(Boolean).join('');
  return `<div class="fx">
  <header class="fx-nav"><div class="fx-brend">${LOGO}<span>${esc(BREND_AD)}</span></div>
    <nav>${[['fx-ad', 'Platforma'], ['fx-imk', 'İmkanlar'], ['fx-kim', 'Kimlər üçün'], ['fx-teh', 'Təhlükəsizlik'], ['fx-ela', 'Əlaqə']].map(([k, t]) => `<button type="button" data-fxk="${k}">${t}</button>`).join('')}</nav>
    <div class="fx-nav-d"><button type="button" class="fx-nav-gir" data-fxk="lf">Daxil ol</button><button type="button" class="btn primary sm" data-rj="qeyd">Qeydiyyat</button></div></header>
  <section class="fx-hero">${FX_ART}
    <div class="fx-sol"><h1>Bütün biznesiniz,<br><span>bir platformada</span></h1>
      <p class="fx-tag">Mühasibatlıq <i>•</i> Satış <i>•</i> Vergi <i>•</i> İdarəetmə</p>
      <p class="fx-lead">${esc(BREND_AD)} — maliyyə, mühasibat uçotu, ticarət, vergi və satış əməliyyatlarını vahid sistemdə birləşdirən onlayn platformadır.</p>
      <ul class="fx-guven">${[['qalxan', 'Məlumatlarınız qorunur'], ['bina', 'Bütün şirkətləriniz bir hesabda'], ['cihaz', 'İstənilən cihazdan təhlükəsiz giriş']].map(([i, t]) => `<li><span>${fxIkon(i)}</span>${t}</li>`).join('')}</ul></div>
    <div class="fx-sag">${kart}</div></section>
  <section class="fx-bolme fx-acr" id="fx-ad"><div class="fx-bas"><small>Platforma</small><h2>${esc(BREND_AD)} nə deməkdir?</h2><p>Adın hər hərfi platformanın bir istiqamətini ifadə edir.</p></div>
    <div class="fx-acr-g">${ACR.map(([h, en, az, t]) => `<div class="fx-acr-k"><span class="fx-h">${h}</span><b>${en}</b><em>${az}</em><p>${t}</p></div>`).join('')}</div></section>
  <section class="fx-bolme" id="fx-imk"><div class="fx-bas"><small>İmkanlar</small><h2>Gündəlik işin hamısı bir yerdə</h2><p>Excel cədvəlləri, ayrı-ayrı proqramlar və əl ilə hesablamalar əvəzinə vahid, ardıcıl iş axını.</p></div>
    <div class="fx-imk-g">${IMK.map(([i, b, t]) => `<div class="fx-imk-k"><span class="fx-ik">${fxIkon(i)}</span><b>${b}</b><p>${t}</p></div>`).join('')}</div></section>
  <section class="fx-bolme fx-acr" id="fx-kim"><div class="fx-bas"><small>Kimlər üçün</small><h2>Hər istifadəçiyə öz iş sahəsi</h2><p>Giriş hamı üçün ümumidir; daxil olduqdan sonra hesabınızın növünə uyğun bölmələr açılır.</p></div>
    <div class="fx-kim-g">${KIM.map(([e, b, t]) => `<div class="fx-kim-k"><span>${e}</span><b>${b}</b><p>${t}</p></div>`).join('')}</div></section>
  <section class="fx-bolme" id="fx-bas"><div class="fx-bas"><small>Başlanğıc</small><h2>Üç addımda işə başlayın</h2></div>
    <div class="fx-add">${[['Qeydiyyatdan keçin', `Hesab yaradın — ilk ${esc(String(gun))} gün pulsuzdur, kart məlumatı tələb olunmur.`], ['Şirkətinizi əlavə edin', 'Şirkətin rekvizitlərini daxil edin; bir hesaba istənilən sayda şirkət əlavə etmək olar.'], ['Məlumatları yükləyin', 'e-taxes.gov.az-dan qaimə fayllarını və bank çıxarışlarını idxal edin — qalanını sistem hesablayır.']]
      .map(([b, t], i) => `<div class="fx-add-k"><span>${i + 1}</span><b>${b}</b><p>${t}</p></div>`).join('')}</div>
    <div class="fx-cta"><div><b>Sınaq müddəti ${esc(String(gun))} gün pulsuzdur</b>${sis.qiymet ? `<span>Sonra: ${esc(sis.qiymet)}</span>` : ''}</div><button type="button" class="btn primary" data-rj="qeyd">Pulsuz başlayın</button></div></section>
  <section class="fx-bolme fx-acr" id="fx-teh"><div class="fx-bas"><small>Təhlükəsizlik</small><h2>Məlumatlarınız etibarlı qorunur</h2><p>Maliyyə məlumatları həssasdır — sistem bunu nəzərə alınaraq qurulub.</p></div>
    <div class="fx-imk-g fx-teh-g">${TEH.map(([i, b, t]) => `<div class="fx-imk-k"><span class="fx-ik">${fxIkon(i)}</span><b>${b}</b><p>${t}</p></div>`).join('')}</div></section>
  <section class="fx-bolme" id="fx-ela"><div class="fx-bas"><small>Əlaqə</small><h2>Bizimlə əlaqə</h2><p>Sualınız, təklifiniz və ya təqdimat istəyiniz varsa, bizə yazın — qısa müddətdə cavab veririk.</p></div>
    ${ela ? `<div class="fx-ela">${ela}</div>` : '<p class="muted" style="text-align:center">Əlaqə məlumatları tezliklə əlavə olunacaq.</p>'}</section>
  <footer class="fx-alt"><div class="fx-brend">${LOGO}<span>${esc(BREND_AD)}</span></div><p>Finance · Accounting · Commerce · Taxes · Sales</p>
    <div>${o.KILID}<span>Təhlükəsiz bağlantı · © ${il} ${esc(BREND_AD)}. Bütün hüquqlar qorunur.</span></div></footer>
</div>`;
}
function fxBagla() {
  $$('[data-fxk]', app).forEach(b => b.onclick = () => { const t = document.getElementById(b.dataset.fxk); if (t) t.scrollIntoView({ behavior: 'smooth', block: b.dataset.fxk === 'lf' ? 'center' : 'start' }); });
}
async function start() {
  if (!S.sistem || !Object.keys(S.sistem).length) await sistemOxu();
  const { data } = await sb.auth.getSession();
  const ses = data && data.session;
  if (!ses) return loginView('', /^#(qeyd|muhasib)$/.test(location.hash) ? 'qeyd' : 'giris');
  { const son = sonAkt(), gir = Date.parse(ses.user.last_sign_in_at || '') || 0;
    if (son && gir < son && Date.now() - son >= cixisDeq() * 60000) { try { await sb.auth.signOut(); } catch (_) {}
      return loginView('', 'giris', 'Uzun müddət fəaliyyət olmadığı üçün təhlükəsizlik məqsədilə hesabdan çıxış edildi. Yenidən daxil olun.'); } }
  AKT_SON = 0; aktivlik();
  S.user = ses.user; S.cache = {};
  if (S.user.user_metadata && S.user.user_metadata.parol_deyis) return loginView('', 'ilk');
  if (/^#(qeyd|muhasib)$/.test(location.hash)) location.hash = '';
  try {
    // hamısı paralel: açıq dükanı RLS özü verir (magazalar yalnız açıq dükanı göstərir)
    const [uz, adm, pr, fl, mg] = await Promise.all([
      q(sb.from('uzvler').select('rol,ad,magaza_id,secili,yaradildi,admin_giris,icazeler').eq('user_id', S.user.id)),
      q(sb.from('adminler').select('user_id').eq('user_id', S.user.id).maybeSingle()),
      q(sb.from('profiller').select('*').eq('user_id', S.user.id).maybeSingle()).catch(() => null),
      q(sb.rpc('uzvluklerim')).catch(() => []),
      q(sb.from('magazalar').select('*')).catch(() => []),
    ]);
    S.admin = !!adm; S.profil = pr; S.muhasibHesab = !!(pr && pr.nov === 'muhasib');
    const aktivUz = uz.filter(x => !['bloklu', 'gozleyir'].includes(x.rol) && (!x.admin_giris || x.secili)).sort((a, b) => (b.secili - a.secili) || String(a.yaradildi).localeCompare(String(b.yaradildi)) || a.magaza_id - b.magaza_id);
    S.coxFirma = true;   // hər istifadəçi öz şirkətlərini açıb idarə edə bilər
    S.ozFirma = uz.some(x => !x.admin_giris && !['bloklu', 'gozleyir'].includes(x.rol));
    S.firmalar = S.coxFirma ? fl : [];
    const me = aktivUz[0];
    S.adminBaxir = !!(me && me.admin_giris);
    if (me) {
      S.rol = me.rol; S.icazeler = me.icazeler || null; S.ad = me.ad || (S.user.email || '').replace(ISCI_DOMEN, '');
      S.magaza = mg.find(x => x.id === me.magaza_id) || await q(sb.from('magazalar').select('*').eq('id', me.magaza_id).single());
      S.qalan = gunFerqi(S.magaza.abune_bitir);
      S.aktiv = !S.magaza.dayandirilib && S.qalan >= 0;
    } else { S.rol = null; S.magaza = null; S.aktiv = false; S.ad = (pr && pr.ad) || S.user.email; }
  } catch (e) { return loginView('Baza ilə əlaqə alınmadı: ' + e.message); }
  brendSec();
  document.title = firmaAdi() + ' · ' + CFG.FIRMA_ADI;
  // ünvanı hashchange-siz dəyiş, səhifə yalnız bir dəfə çəkilsin (iki dəfə çəkiləndə xəta çıxırdı)
  const get = h => { if (location.hash !== h) history.replaceState(null, '', h); };
  if (!S.magaza) get(S.admin && !S.muhasibHesab ? '#/admin' : '#/firmalar');
  else if (S.rol === 'kuryer') get('#/yigim');
  else if (!location.hash || /access_token|type=/.test(location.hash)) get(window.innerWidth <= 760 ? '#/menyu' : (muhFirma() ? '#/bugun' : '#/panel'));
  route();
  if (S.profil && !S.profil.meqsed && !S.admin && (idareci() || !S.magaza)) setTimeout(meqsedModal, 600);
}
function meqsedModal() {
  const m = modal('Proqramdan nə üçün istifadə edirsiniz?', `<p class="muted" style="margin-top:0;font-size:13.5px">Seçiminizə görə nümunələr və bölmələr uyğunlaşdırılacaq. Sonra Ayarlardan dəyişə bilərsiniz.</p>${meqsedKafel()}`,
    `<button class="btn" data-close>Sonra</button>`, true);
  $$('[data-mq]', m).forEach(b => b.onclick = async () => {
    const k = b.dataset.mq;
    try { await q(sb.rpc('meqsed_sec', { m: k })); S.profil.meqsed = k; closeModal();
      if (k === 'muhasib') { toast('Mühasib rejimi açıldı — şirkətlərinizi "Şirkətlər" bölməsindən əlavə edin', 4500); await start(); location.hash = '#/firmalar'; }
      else { if (S.magaza && idareci()) S.magaza.sahe = k; toast('Yadda saxlanıldı'); route(); }
    } catch (er) { fail(er); }
  });
}

function abuneBanner() {
  if (!S.magaza) return '';
  const el = [S.sistem.elaqe_telefon, S.sistem.elaqe_whatsapp && `<a href="https://wa.me/${S.sistem.elaqe_whatsapp.replace(/\D/g, '')}" target="_blank">WhatsApp</a>`].filter(Boolean).join(' · ');
  if (S.magaza.dayandirilib) return `<div class="banner b-red-bg">Hesabınız dayandırılıb. Məlumatlara baxa və Excel-ə yükləyə bilərsiniz.${el ? ' Əlaqə: ' + el : ''}</div>`;
  if (S.qalan < 0) return `<div class="banner b-red-bg"><b>Abunə müddəti ${fd(S.magaza.abune_bitir)} tarixində bitib.</b> Məlumatlara baxa və Excel-ə yükləyə bilərsiniz; yeni yazı üçün abunəni yeniləyin.${el ? ' Əlaqə: ' + el : ''}${S.sistem.qiymet ? ' · Qiymət: ' + esc(S.sistem.qiymet) : ''}</div>`;
  if (S.qalan <= 5) return `<div class="banner b-amber-bg">Abunənin bitməsinə <b>${S.qalan === 0 ? 'bu gün' : S.qalan + ' gün'}</b> qalıb (${fd(S.magaza.abune_bitir)}).${el ? ' Uzatmaq üçün: ' + el : ''}</div>`;
  return '';
}

/* ---------------- çərçivə ---------------- */
const NAV = [
  ['panel', 'Panel', 'panel'], ['sat', 'Satış et', 'sale'], ['satislar', 'Satışlar', 'doc'], ['musteriler', 'Müştərilər', 'users'], ['mehsullar', 'Məhsullar', 'box'],
  ['rasxodlar', 'Xərclər', 'exp'], ['isciler', 'İşçilər', 'worker'], ['odenisler', 'Ödənişlər', 'wallet'], ['cixaris', 'Çıxarış', 'doc'],
  ['kassa', 'Kassa', 'kassaI'], ['sifarisler', 'Sifarişlər', 'clip'], ['hesabat', 'Aylıq hesabat', 'chart'],
  ['teqvim', 'Ödəniş təqvimi', 'cal'], ['menfeet', 'Mənfəət', 'trend'], ['yigim', 'Yığım siyahısı', 'wallet'], ['saticilar', 'Satıcılar', 'chart'], ['jurnal', 'Jurnal', 'hist'], ['heyet', 'İstifadəçilər', 'users'], ['ayarlar', 'Ayarlar', 'gear'],
];
const MOBNAV = ['menyu', 'panel', 'satislar', 'musteriler', 'mehsullar'];

const NAVQISA = { menyu: 'Menyu', panel: 'Panel', satislar: 'Satış', musteriler: 'Müştəri', mehsullar: 'Məhsul', rasxodlar: 'Xərc', isciler: 'İşçi' };
const NAVBOLME = [['Satış', ['panel', 'sat', 'satislar', 'musteriler', 'mehsullar']], ['Xərclər və işçilər', ['rasxodlar', 'isciler']], ['Kassa və hesabatlar', ['kassa', 'yigim', 'sifarisler', 'hesabat', 'teqvim', 'menfeet', 'saticilar']], ['İdarəetmə', ['heyet', 'jurnal', 'ayarlar']]];

// İşçilər bölməsinin tabları: işçilər, onlara edilən ödənişlər, çıxarış
const iscTab = a => `<div class="seg" id="isctab">${[['isciler', 'İşçilər'], ['odenisler', 'Ödənişlər'], ['cixaris', 'Çıxarış']].map(([k, t]) => `<button data-h="${k}" class="${k === a ? 'on' : ''}">${t}</button>`).join('')}</div>`;
const iscTabBagla = a => {   // tablar həmişə eyni yerdə: başlığın üstündə, solda
  const t = $('.topbar'); if (!t) return; $$('#isctab').forEach(x => x.remove());
  const d = document.createElement('div'); d.className = 'isc-nav no-print'; d.innerHTML = iscTab(a); t.parentNode.insertBefore(d, t);
  $$('#isctab button').forEach(b => b.onclick = () => { location.hash = '#/' + b.dataset.h; });
};
const navGorunur = k => k !== 'heyet' || !!S.admin || icaze('istifadeciler');
const navKapali = () => { try { return JSON.parse(localStorage.getItem('lg_nav_kapali') || '[]'); } catch (_) { return []; } };
function navBolmeler(active) {
  const N = muhFirma() ? NAV_M : NAV, B = muhFirma() ? NAVBOLME_M : NAVBOLME;
  const link = k => { if (!navGorunur(k)) return ''; const n = N.find(x => x[0] === k); return n ? `<a href="#/${k}" class="${active === k ? 'active' : ''}">${ico(n[2])}${n[1]}</a>` : ''; };
  if (BREND) { const kap = navKapali();
    return B.map(([b, ks]) => { const ac = ks.includes(active), bag = kap.includes(b) && !ac;
      return `<div class="lg-sec ${bag ? 'bag' : ''}" data-sec="${esc(b)}"><span>${b}</span><svg viewBox="0 0 24 24" class="chev"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></div><div class="lg-sec-ic">${ks.map(link).join('')}</div>`; }).join(''); }
  return B.map(([b, ks], i) => `${i ? `<div class="sec">${b}</div>` : ''}${ks.map(link).join('')}`).join('');
}
// açıq şirkətə görə görünüş: mühasibat → Ledgera, dükan → SimplePOS; şirkət yoxdursa — hesabın növünə görə
function brendSec() { brendQur(S.magaza ? (muhFirma() ? 'ledgera' : '') : (S.muhasibHesab || GIRIS_BREND ? 'ledgera' : '')); }
function shell(active, title, sub, tools, body) {
  brendSec();
  const mbSec = (BREND && S.magaza && !S.adminBaxir) || (S.coxFirma && !(S.magaza && muhFirma()));   // mühasibatda şirkət seçimi yuxarı paneldədir
  document.body.classList.toggle('nohes', !!S.magaza && !icaze('hesabat'));
  const navSt = ($('.side nav') || {}).scrollTop || 0;   // menyu yerində qalsın
  const navA = (S.rol === 'kuryer' ? NAV.filter(n => n[0] === 'yigim') : NAV).map(([k, t, i]) => `<a href="#/${k}" class="${active === k ? 'active' : ''}">${ico(i)}${t}</a>`).join('');
  app.innerHTML = `<div class="shell">
   <aside class="side"><div class="logo">${LOGO}<div><span>${esc(CFG.FIRMA_ADI)}</span>${BREND ? '' : `<small>${S.magaza ? esc(S.magaza.ad) : S.admin ? 'Admin' : ''}</small>`}</div></div>
    ${BREND && S.magaza && !S.adminBaxir ? `<button class="lg-sirket" id="lgsir" type="button"><span class="lg-ini">${esc(basHerf(S.magaza.ad))}</span><div><b>${esc(S.magaza.ad)}</b><small>Aktiv şirkət</small></div><svg viewBox="0 0 24 24" class="chev"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>` : ''}
    ${S.coxFirma && S.firmalar.length > 1 && !S.adminBaxir && !(S.magaza && muhFirma()) ? `<div class="firma-sec"><select id="fsec" title="Firmanı dəyiş">${S.firmalar.map(x => `<option value="${x.id}" ${S.magaza && x.id === S.magaza.id ? 'selected' : ''}>${esc(x.ad)}</option>`).join('')}</select></div>` : ''}
    <nav>${(S.coxFirma || !S.magaza) && (!S.admin || S.ozFirma) && !(BREND && S.magaza) ? `<a href="#/firmalar" class="${active === 'firmalar' ? 'active' : ''}">${ico('bina')}Şirkətlər</a>` : ''}${S.rol === 'kuryer' ? navA : ''}${S.admin ? `<a href="#/admin" class="${active === 'admin' ? 'active' : ''}">${ico('panel')}Admin panel</a>${S.magaza && !BREND ? `<div class="sec">${muhFirma() ? 'Şirkət' : 'Dükan'}</div>` : ''}` : ''}${S.magaza && S.rol !== 'kuryer' ? navBolmeler(active) : ''}</nav>
    <div class="who"><b>${esc(S.ad)}</b>${esc((S.user.email || '').replace(ISCI_DOMEN, ''))}<br><span style="font-size:11.5px;opacity:.8">${S.admin && !S.magaza ? 'Super admin' : S.magaza && S.magaza.sahib_id === S.user.id ? 'Şirkət sahibi' : VEZIFE_AD[S.rol] || ''}</span><br><button id="out">Çıxış</button></div></aside>
   <div class="mobile-bar"><button id="geri" class="mb-geri" ${active === 'menyu' || (S.rol === 'kuryer' && active === 'yigim') ? 'style="visibility:hidden"' : ''}>‹ Geri</button><b ${mbSec ? 'id="mbfirma" style="cursor:pointer"' : ''}>${LOGO}${esc(firmaAdi())}${mbSec ? ' ▾' : ''}</b><button id="out2">Çıxış</button></div>
   <main class="main">${BREND ? lgUst() : ''}${S.adminBaxir ? `<div class="admin-bar no-print"><span>Admin rejimi: <b>${esc(S.magaza.ad)}</b> şirkətinə baxırsınız — hər şeyi görə və düzəldə bilərsiniz</span><button class="btn sm" id="admgeri">← Admin panelə qayıt</button></div>` : ''}${S.magaza && muhFirma() && S.rol !== 'kuryer' ? mUstPanel(active) : ''}${abuneBanner()}<div class="topbar"><div><h2>${title}</h2><div class="sub">${sub || ''}</div></div><div class="tools">${tools || ''}</div></div>
   <div id="page">${body || '<div class="empty"><div class="spinner" style="margin:auto"></div></div>'}</div></main>
   <nav class="bottom-nav" ${S.magaza && S.rol !== 'kuryer' ? '' : 'style="display:none"'}><a href="#/menyu" class="${active === 'menyu' ? 'active' : ''}">${ico('grid')}Menyu</a></nav>
  </div>`;
  const out = async () => { await sb.auth.signOut(); S.user = null; S.magaza = null; S.cache = {}; YOL.length = 0; history.replaceState(null, '', SAYT()); loginView(); };
  $('#out').onclick = out; $('#out2').onclick = out;
  $('#geri').onclick = geri;
  if ($('#admgeri')) $('#admgeri').onclick = adminPaneleQayit;
  document.body.classList.toggle('muh', !!BREND || muhFirma());
  mUstBagla();
  if ($('#fsec')) $('#fsec').onchange = e => firmaSec(+e.target.value);
  if ($('#mbfirma') && !BREND) $('#mbfirma').onclick = () => { location.hash = '#/firmalar'; };
  if (BREND) lgBagla();
  const nv = $('.side nav');
  if (nv) { nv.scrollTop = navSt; const ac = $('a.active', nv);
    if (ac) { const r = ac.getBoundingClientRect(), q = nv.getBoundingClientRect(); if (r.top < q.top || r.bottom > q.bottom) ac.scrollIntoView({ block: 'nearest' }); } }
}
// ---------- Ledgera: yuxarı panel (axtarış, xəbərdarlıq, istifadəçi) və şirkət seçimi ----------
const basHerf = t => String(t || '').replace(/["«»“”']/g, '').split(/\s+/).filter(w => w && !/^(MMC|ASC|QSC|MTK|FS)$/i.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '•';
const ZENG = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>';
const AXTAR = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
function lgUst() {
  const say = S.magaza && S.xeber && S.xeber.m === S.magaza.id ? S.xeber.n : 0;
  return `<div class="lg-ust no-print"><div class="lg-axtar">${AXTAR}<input id="lgax" placeholder="Bölmə axtar…" autocomplete="off"><div class="lg-pop" id="lgaxn" hidden></div></div><span style="flex:1"></span>
    ${S.magaza ? `<span class="mpill ${S.aktiv ? 'ok' : 'xeta'}">${S.magaza.dayandirilib ? 'Dayandırılıb' : S.aktiv ? `Abunə: ${S.qalan} gün` : 'Abunə bitib'}</span>${muhFirma() ? '<button class="btn sm" id="lgkart">Şirkət kartı</button>' : ''}` : ''}
    ${S.magaza && muhFirma() ? `<a class="lg-zeng" href="#/xeber" title="Xəbərdarlıqlar">${ZENG}<i id="lgzs" ${say ? '' : 'hidden'}>${say}</i></a>` : ''}
    <button class="lg-user" id="lguser" type="button"><span class="lg-ini">${esc(basHerf(S.ad))}</span><div><b>${esc(S.ad)}</b><small>${S.admin && !S.magaza ? 'Super admin' : S.magaza && S.magaza.sahib_id === S.user.id ? 'Şirkət sahibi' : VEZIFE_AD[S.rol] || ''}</small></div><svg viewBox="0 0 24 24" class="chev"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button></div>`;
}
function lgMenyu(btn, html) {
  // eyni düyməyə təkrar basanda menyu bağlanır
  const acan = lgMenyu.acan; $$('.lg-dd').forEach(x => x.remove()); lgMenyu.acan = null;
  if (acan === btn) return null;
  const d = document.createElement('div'); lgMenyu.acan = btn; d.className = 'lg-dd'; d.innerHTML = html; document.body.appendChild(d);
  const r = btn.getBoundingClientRect(); d.style.top = (r.bottom + 6 + window.scrollY) + 'px';
  d.style.minWidth = Math.min(Math.max(r.width, 220), window.innerWidth - 16) + 'px';
  d.style.left = Math.max(8, Math.min(r.left, window.innerWidth - d.offsetWidth - 8)) + 'px';
  setTimeout(() => document.addEventListener('click', function z(e) {
    if (!d.isConnected) return document.removeEventListener('click', z);
    if (!d.contains(e.target) && !btn.contains(e.target)) { d.remove(); if (lgMenyu.acan === btn) lgMenyu.acan = null; document.removeEventListener('click', z); }
  }), 0);
  const kec = () => { d.remove(); if (lgMenyu.acan === btn) lgMenyu.acan = null; };
  d.addEventListener('click', e => { if (e.target.closest('a,button')) setTimeout(kec, 0); });
  return d;
}
function lgBagla() {
  $$('.lg-sec').forEach(h => h.onclick = () => { h.classList.toggle('bag'); const k = new Set(navKapali()); h.classList.contains('bag') ? k.add(h.dataset.sec) : k.delete(h.dataset.sec);
    try { localStorage.setItem('lg_nav_kapali', JSON.stringify([...k])); } catch (_) {} });
  if ($('#lgkart')) $('#lgkart').onclick = () => sirketKarti().catch(fail);
  const sirMenyu = btn => {
    const d = lgMenyu(btn, `${(S.firmalar.length ? S.firmalar : [S.magaza]).map(x => `<button data-fs="${x.id}" class="${x.id === S.magaza.id ? 'on' : ''}"><span class="lg-ini sm">${esc(basHerf(x.ad))}</span>${esc(x.ad)}</button>`).join('')}
      <hr><a href="#/firmalar">Bütün şirkətlər</a><button data-fyeni>+ Yeni şirkət</button>`);
    if (!d) return;
    $$('[data-fs]', d).forEach(b => b.onclick = () => { d.remove(); firmaSec(+b.dataset.fs); });
    $('[data-fyeni]', d).onclick = () => { d.remove(); firmaYeniModal(); };
    $$('a', d).forEach(a => a.addEventListener('click', () => d.remove()));
  };
  if ($('#lgsir')) $('#lgsir').onclick = () => sirMenyu($('#lgsir'));
  if ($('#mbfirma')) $('#mbfirma').onclick = () => S.magaza ? sirMenyu($('#mbfirma')) : (location.hash = '#/firmalar');
  // mobil: "Çıxış" əvəzinə istifadəçi menyusu
  const o2 = $('#out2'); if (o2) { o2.innerHTML = `<span class="lg-ini">${esc(basHerf(S.ad))}</span>`; o2.classList.add('lg-mav'); o2.onclick = e => { e.stopPropagation(); userMenyu(o2); }; }
  $('#lguser').onclick = () => userMenyu($('#lguser'));
  function userMenyu(btn) {
    const say = S.magaza && S.xeber && S.xeber.m === S.magaza.id ? S.xeber.n : 0;
    const d = lgMenyu(btn, `<div class="lg-dd-bas"><b>${esc(S.ad)}</b><small>${esc(girisAd(S.user.email))}</small></div>
      ${S.magaza && muhFirma() ? `<a href="#/xeber">Xəbərdarlıqlar${say ? ` <span class="badge b-red" style="margin-left:auto">${say}</span>` : ''}</a>` : ''}${(S.magaza && navGorunur('heyet')) || S.admin ? '<a href="#/heyet">İstifadəçilər</a>' : ''}${S.magaza ? '<a href="#/ayarlar">Ayarlar</a>' : ''}<a href="#/firmalar">Şirkətlər</a><button data-teh>🔒 Təhlükəsizlik</button>${quraşdırılıb() ? '' : '<button data-qur>📲 Proqram kimi quraşdır</button>'}<hr><button data-cix>Çıxış</button>`);
    if (!d) return;
    $$('a', d).forEach(a => a.addEventListener('click', () => d.remove()));
    $('[data-cix]', d).onclick = () => { d.remove(); $('#out').click(); };
    if ($('[data-qur]', d)) $('[data-qur]', d).onclick = () => { d.remove(); proqramQur(); };
    if ($('[data-teh]', d)) $('[data-teh]', d).onclick = () => { d.remove(); tehlukesizlikModal(); };
  }
  const inp = $('#lgax'), pop = $('#lgaxn');
  const yerler = () => [...(S.magaza ? (muhFirma() ? NAV_M : NAV).filter(n => navGorunur(n[0])) : []), ['firmalar', 'Şirkətlər', 'bina']];
  const goster = () => { const t = azLow(inp.value.trim()); if (!t) { pop.hidden = true; return; }
    const l = yerler().filter(n => azLow(n[1]).includes(t)).slice(0, 8);
    pop.innerHTML = l.length ? l.map((n, i) => `<a href="#/${n[0]}" class="${i ? '' : 'on'}">${ico(n[2])}${esc(n[1])}</a>`).join('') : '<div class="muted" style="padding:8px 12px">Tapılmadı</div>'; pop.hidden = false; };
  inp.oninput = goster; inp.onfocus = goster;
  inp.onkeydown = e => { if (e.key === 'Enter') { const a = $('a', pop); if (a) { location.hash = a.getAttribute('href'); inp.value = ''; pop.hidden = true; } } if (e.key === 'Escape') { inp.value = ''; pop.hidden = true; } };
  inp.onblur = () => setTimeout(() => { pop.hidden = true; }, 150);
  // xəbərdarlıq sayı (şirkət üzrə bir dəfə, arxa planda)
  if (S.magaza && muhFirma() && !(S.xeber && S.xeber.m === S.magaza.id) && !S.xeberYuk) {
    const m = S.magaza.id; S.xeberYuk = true;
    xeberdarliqlar().then(X => { S.xeber = { m, n: X.length }; if ($('#lgzs') && S.magaza && S.magaza.id === m) { $('#lgzs').textContent = X.length; $('#lgzs').hidden = !X.length; } }).catch(() => {}).finally(() => { S.xeberYuk = false; });
  }
}
// Telefon "Geri" düyməsi: proqram daxilində gəzilən səhifələrin siyahısı
const YOL = [];
function yolQeyd() { const h = location.hash || '#/'; if (YOL[YOL.length - 1] !== h) YOL.push(h); if (YOL.length > 60) YOL.shift(); }
async function geri() { if (!await cixIcaze()) return; YOL.pop(); location.hash = YOL.pop() || '#/menyu'; }

function route() {
  if (!S.user) return;
  closeModal(); temizle(); SON_HASH = location.hash; yolQeyd();
  // tarix qeydinə sıra nömrəsi: "Geri" ilə yoxsa irəli keçidlə gəlindiyini bilmək üçün
  const st = history.state || {}; if (!st.n) history.replaceState({ ...st, n: Date.now() }, ''); TARIX_N = history.state.n;
  const h = location.hash.replace(/^#\/?/, '');
  const [path, qs] = h.split('?');
  const params = new URLSearchParams(qs || '');
  const [p, id] = path.split('/');
  const run = { heyet: () => pageHeyet(), yaz: () => pageYaz(params, id), malk: () => pageMalK(), cedvel: () => pageCedvel(params), panel: pagePanel, satislar: () => pageSatislar(params), musteriler: () => pageMusteriler(params), musteri: () => pageMusteri(id), menyu: () => pageMenyu(), sat: () => pageSat(params), mpanel: () => { location.replace('#/bugun'); }, vteqvim: () => pageVteqvim(params), esasv: () => pageEsasv(params), anbarm: () => pageAnbarM(params), muhuc: () => pageMuhuc(params), gozl: () => { location.replace('#/odenis?t=gozl'); }, gelen: () => { location.replace('#/qaime?ist=gelen'); }, geden: () => { location.replace('#/qaime?ist=geden'); },
    bugun: () => pageBugun(), qaime: () => pageQaime(params), akt: () => pageAkt(params), odenis: () => pageOdenis(params), edv: () => pageEdv(params), edvbeyan: () => pageEdvBeyan(params), omv: () => pageOmv(params), muqlar: () => pageMuqlar(params), depozit: () => pageDepozit(params), hesab: () => pageMHesabat(params), xeber: () => pageXeber(),
    gomruk: () => pageGomruk(params), bank: () => pageBank(params), evez: () => pageEvez(params), emek: () => pageEmek(params), msatis: () => pageSahibkarMdss(params), beyan: () => pageBeyan(params), budce: () => pageEmekOdenis(params), mz: () => pageMZ(params), kontragent: () => pageKontragent(params), firmalar: () => pageFirmalar(), yigim: () => pageYigim(params), saticilar: () => pageSaticilar(params), mehsullar: () => pageMehsullar(params), cek: () => pageCek(id), etiket: () => pageEtiket(),
    rasxodlar: () => pageRasxodlar(params), isciler: () => pageIsciler(params), odenisler: () => pageOdenisler(params), cixaris: () => pageCixaris(id, params),
    kassa: () => pageKassa(), sifarisler: () => pageSifarisler(params), hesabat: () => pageHesabat(params),
    teqvim: () => pageTeqvim(params), menfeet: () => pageMenfeet(), jurnal: () => pageJurnal(params), ayarlar: () => pageAyarlar(params),
    qebz: () => pageQebz(id), muqavile: () => pageMuqavile(id), admin: () => pageAdmin(params) }[p] || pagePanel;
  if (!S.magaza && !['admin', 'firmalar', ...(S.admin ? ['heyet'] : [])].includes(p)) { location.hash = S.admin && !S.muhasibHesab ? '#/admin' : '#/firmalar'; return; }
  if (S.rol === 'kuryer' && !['yigim', 'qebz', 'menyu', 'firmalar'].includes(p)) { location.hash = '#/yigim'; return; }
  if (S.magaza && muhFirma() && !MUH_SEHIFE.includes(p) && !['jurnal', 'ayarlar', 'menyu', 'firmalar', 'admin', 'heyet'].includes(p)) { location.hash = '#/cedvel'; return; }
  if (S.magaza && muhFirma() && p !== 'gozl') mTabQeyd(p, location.hash || '#/cedvel');
  if (S.magaza && !muhFirma() && MUH_SEHIFE.includes(p)) { location.hash = '#/panel'; return; }
  if (p === 'admin' && !S.admin) { location.hash = '#/panel'; return; }
  Promise.resolve(run()).catch(fail);
}
let TARIX_N = 0;
window.addEventListener('hashchange', async () => {
  if (SON_HASH && location.hash === SON_HASH) return;   // xəbərdarlıqdan sonra əvvəlki səhifəyə qayıdış — səhifə yerindədir
  // yazılmamış məlumat varsa: əvvəl əvvəlki səhifəyə qayıt, soruş, razı olsa get
  if ((KIRLI.s || KIRLI.m) && SON_HASH) {
    const yeni = location.hash, n = history.state && history.state.n, geriye = n && n < TARIX_N;
    if (geriye) history.forward(); else history.back();
    if (await cixIcaze()) { if (geriye) history.back(); else location.hash = yeni; }
    return;
  }
  route();
});

/* =====================================================================
   FİRMALARIM — bir hesabda bir neçə dükan (mühasib rejimi)
   ===================================================================== */
// Şifrə xanalarında "göstər" düyməsi — səhv yazılıbsa baxmaq üçün
const GOZ = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const GOZ_YOX = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.9 17.9A10.9 10.9 0 0 1 12 19c-7 0-11-7-11-7a20 20 0 0 1 5.1-5.9M9.9 4.2A10 10 0 0 1 12 4c7 0 11 7 11 7a20 20 0 0 1-3.2 4.2M1 1l22 22"/><path d="M14.1 14.1a3 3 0 1 1-4.2-4.2"/></svg>';
function sifreGozler(root) {
  (root || document).querySelectorAll('input[type=password]:not([data-goz])').forEach(inp => {
    inp.dataset.goz = '1'; const w = document.createElement('span'); w.className = 'sifre-w'; inp.parentNode.insertBefore(w, inp); w.appendChild(inp);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'sifre-goz'; b.title = 'Şifrəni göstər'; b.innerHTML = GOZ; w.appendChild(b);
    b.onclick = () => { const g = inp.type === 'password'; inp.type = g ? 'text' : 'password'; b.innerHTML = g ? GOZ_YOX : GOZ; b.title = g ? 'Şifrəni gizlət' : 'Şifrəni göstər'; inp.focus(); };
  });
}
new MutationObserver(() => sifreGozler()).observe(document.documentElement, { childList: true, subtree: true });
async function firmaSec(id) {
  if (S.magaza && S.magaza.id === id) { location.hash = window.innerWidth <= 760 ? '#/menyu' : (muhFirma() ? '#/bugun' : '#/panel'); return; }
  if (S.deyisir) return; S.deyisir = true;
  const ad = (S.firmalar.find(x => x.id === id) || {}).ad || '';
  const ov = document.createElement('div'); ov.className = 'firma-ov'; ov.innerHTML = `<div><div class="spinner"></div>${esc(ad)} açılır…</div>`; document.body.appendChild(ov);
  try { await q(sb.rpc('magaza_sec', { m: id })); S.cache = {}; S.pos = null; YOL.length = 0; history.replaceState(null, '', SAYT()); await start(); }
  catch (er) { fail(er); }
  finally { S.deyisir = false; ov.remove(); }
}
/* ---------- İstifadəçilər: işçi bir dəfə yaradılır (istifadəçi adı + parol), şirkətlərə bağlanır ---------- */
const VEZIFE_AD = { admin: 'Şirkət admini', muhasib: 'Mühasib', operator: 'Operator', sahibkar: 'Direktor', kuryer: 'Kuryer', bloklu: 'Bloklanıb', gozleyir: 'Təsdiq gözləyir' };
const VEZIFELER = ['admin', 'muhasib', 'operator', 'sahibkar', 'kuryer'];
const ICAZE_AD = [['elave', 'Əlavə etmək'], ['duzelis', 'Düzəliş etmək'], ['sil', 'Silmək'], ['hesabat', 'Hesabat, çıxarış, Excel / PDF'], ['ayarlar', 'Ayarlar'], ['istifadeciler', 'İstifadəçiləri idarə etmək']];
const icazeDef = (r, k) => r === 'admin' ? true : r === 'muhasib' ? ['elave', 'duzelis', 'sil', 'hesabat', 'ayarlar'].includes(k) : r === 'operator' ? ['elave', 'duzelis'].includes(k) : r === 'sahibkar' ? k === 'hesabat' : false;
const ISCI_DOMEN = '@isci.simplepos.az';
const girisAd = e => String(e || '').replace(ISCI_DOMEN, '');
const rolBadge = (r, sahib) => sahib ? '<span class="badge b-sahib">Şirkət sahibi</span>' : `<span class="badge ${r === 'admin' ? 'b-amber' : r === 'bloklu' || r === 'gozleyir' ? 'b-red' : 'b-blue'}">${VEZIFE_AD[r] || esc(r)}</span>`;
// vəzifə seçimi: "Şirkət admini" yalnız şirkət sahibinə (və super admin-ə) açıqdır
const vezifeler = sahib => sahib ? VEZIFELER : VEZIFELER.filter(k => k !== 'admin');
const rolSecim = (v, at, bloklu, sahib = true) => `<select class="in" ${at} style="padding:5px 8px;font-size:13px;width:auto">${[...vezifeler(sahib || v === 'admin'), ...(bloklu ? ['bloklu'] : [])].map(k => `<option value="${k}" ${v === k ? 'selected' : ''}>${VEZIFE_AD[k]}</option>`).join('')}</select>`;
async function pageHeyet() {
  shell('heyet', 'İstifadəçilər', '', `<button class="btn primary" id="isyeni">${ico('plus')}Yeni işçi</button>`);
  const [fl, il] = await Promise.all([q(sb.rpc('idare_firmalarim')), q(sb.rpc('isci_siyahi'))]);
  if (!fl.length) { $('#page').innerHTML = '<div class="card empty">İstifadəçiləri idarə etmək üçün şirkətdə admin olmalısınız.</div>'; $('#isyeni').style.display = 'none'; return; }
  $('#isyeni').onclick = () => hesabForm(null, fl);
  const gozl = [];
  il.forEach(x => (x.uzvluk || []).forEach(u => { if (u.rol === 'gozleyir') gozl.push({ x, u }); }));
  const siyahi = il.filter(x => !(x.uzvluk || []).length || x.uzvluk.some(u => u.rol !== 'gozleyir'));
  const kodVarMi = S.magaza && S.magaza.devet_kodu && fl.some(f => f.id === S.magaza.id);
  const fS = id => (fl.find(f => f.id === id) || {}).sahib;
  const kartKod = S.magaza && fl.find(f => f.id === S.magaza.id && f.giris_kodu);
  // çıxara biləcəyim üzvlüklər; super admin hər hesabı silə bilir
  const cixan = x => (x.uzvluk || []).filter(u => !u.sahib && (u.rol !== 'admin' || fS(u.m)));
  const silinerMi = x => S.admin || cixan(x).length > 0;
  $('#page').innerHTML = `<div class="iyer"><span class="badge b-red">Super admin</span><i>→</i><span class="badge b-sahib">Şirkət sahibi</span><i>→</i><span class="badge b-amber">Şirkət admini</span><i>→</i><span class="badge b-blue">Mühasib · Operator · Direktor · Kuryer</span>
      <span class="muted">${S.admin ? 'Super admin kimi bütün şirkətləri görürsünüz.' : fl.some(f => f.sahib) ? 'Adminləri yalnız şirkət sahibi təyin edir.' : 'Admin və şirkət sahibini yalnız şirkət sahibi dəyişə bilər.'}</span></div>
    
    ${gozl.length ? `<div class="card" style="padding:0;margin-bottom:16px"><h3 style="padding:16px 20px 4px">Qoşulma sorğuları <span class="badge b-red">${gozl.length}</span></h3>
      <table class="t" data-flt="0"><tbody>${gozl.map(({ x, u }, i) => `<tr><td><b>${esc(x.ad || '')}</b><div class="cell-sub">${esc(girisAd(x.login || x.email))}</div></td><td>${esc(u.ad)}</td>
        <td style="text-align:right;white-space:nowrap">${rolSecim('muhasib', `data-gr="${i}"`, false, fS(u.m))} <button class="btn sm primary" data-gt="${i}">Təsdiqlə</button> <button class="btn sm" data-gx="${i}">Rədd et</button></td></tr>`).join('')}</tbody></table></div>` : ''}
    ${siyahi.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Ad</th><th>Giriş</th><th>Şirkət və vəzifə</th><th class="hide-m">Son giriş</th><th class="hide-m"></th></tr></thead>
    <tbody>${siyahi.map(x => { const sv = silinerMi(x); const dg = `<button class="btn sm" data-hd="${x.user_id}">Düzəlt</button>${sv ? ` <button class="btn sm danger" data-hs="${x.user_id}">Sil</button>` : ''}`;
      return `<tr><td><b>${esc(x.ad || '')}</b>${x.isci ? '' : '<div class="cell-sub">öz e-poçtu ilə</div>'}<div class="only-m" style="gap:6px;margin-top:6px">${dg}</div></td><td>${esc(girisAd(x.login || x.email))}</td>
      <td>${(x.uzvluk || []).filter(u => u.rol !== 'gozleyir').map(u => `<div style="margin:2px 0">${esc(u.ad)} — ${rolBadge(u.rol, u.sahib)}${u.icazeler ? ' <span class="muted" style="font-size:12px">· xüsusi icazələr</span>' : ''}</div>`).join('') || '<span class="muted">bağlı şirkət yoxdur</span>'}</td>
      <td class="hide-m">${x.son_giris ? fd(String(x.son_giris).slice(0, 10)) : '—'}</td><td class="hide-m" style="text-align:right;white-space:nowrap">${dg}</td></tr>`; }).join('')}</tbody></table></div>`
      : '<div class="card empty">Hələ işçi yoxdur.</div>'}
    ${kartKod ? `<div class="card sk-kart" style="margin-top:16px"><div><h3 style="margin-bottom:4px">Şirkət kodu — ${esc(kartKod.ad)}</h3>
      <div class="muted" style="font-size:13px">İşçilər girişdə "İşçi girişi" seçib bu kodu yazır.</div></div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span class="dkod">${esc(kartKod.giris_kodu)}</span><button class="btn sm" id="skkop">Kodu kopyala</button><button class="btn sm" id="sklink">Giriş linkini kopyala</button></div></div>` : ''}
    ${kodVarMi ? `<div class="card" style="margin-top:16px"><h3 style="margin-bottom:4px">Dəvət kodu — ${esc(S.magaza.ad)}</h3>
      <div class="muted" style="font-size:13px;margin-bottom:10px">Kodla qeydiyyatdan keçən şəxs siz təsdiqləyəndən sonra qoşulur.</div>
      <div style="display:flex;align-items:center;gap:10px"><span class="dkod" id="kod">${esc(S.magaza.devet_kodu)}</span><button class="btn sm" id="kodkop">Kopyala</button><button class="btn sm" id="kodyen">Yeni kod</button></div></div>` : ''}`;
  $$('[data-hd]').forEach(b => b.onclick = () => hesabForm(il.find(x => x.user_id === b.dataset.hd), fl));
  $$('[data-hs]').forEach(b => b.onclick = async () => {
    const x = il.find(z => z.user_id === b.dataset.hs), ad = x.ad || girisAd(x.login || x.email);
    try {
      if (S.admin) {
        if (!await tesdiq(`${ad} (${girisAd(x.email)}) hesabı həmişəlik silinsin? Şirkətləri qalır.`)) return;
        await q(sb.rpc('admin_istifadeci_sil', { u: x.user_id, firmalar_da: false }));
      } else if (x.isci && cixan(x).length === (x.uzvluk || []).length) {
        if (!await tesdiq(`${ad} işçi hesabı həmişəlik silinsin?`)) return;
        await q(sb.rpc('isci_sil', { u: x.user_id }));
      } else {
        if (!await tesdiq(`${ad} şirkətlərinizdən çıxarılsın? Hesabı silinmir, sadəcə şirkətlərinizə daxil ola bilməyəcək.`)) return;
        for (const u of cixan(x)) await q(sb.rpc('isci_uzvluk_sil', { u: x.user_id, m: u.m }));
      }
      toast('Silindi'); pageHeyet();
    } catch (er) { fail(er); }
  });
  $$('[data-gt]').forEach(b => b.onclick = async () => {
    const { x, u } = gozl[+b.dataset.gt]; b.disabled = true;
    try { await q(sb.rpc('isci_uzvluk', { u: x.user_id, m: u.m, r: $(`[data-gr="${b.dataset.gt}"]`).value, ic: null })); toast('Təsdiqləndi'); pageHeyet(); } catch (er) { b.disabled = false; fail(er); }
  });
  $$('[data-gx]').forEach(b => b.onclick = async () => {
    const { x, u } = gozl[+b.dataset.gx];
    if (!await tesdiq(`${x.ad || girisAd(x.email)} — "${u.ad}" sorğusu rədd edilsin?`)) return;
    try { await q(sb.rpc('isci_uzvluk_sil', { u: x.user_id, m: u.m })); toast('Rədd edildi'); pageHeyet(); } catch (er) { fail(er); }
  });
  if ($('#skkop')) $('#skkop').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(kartKod.giris_kodu); toast('Şirkət kodu kopyalandı'); };
  if ($('#sklink')) $('#sklink').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(SAYT() + '?k=' + kartKod.giris_kodu); toast('Giriş linki kopyalandı'); };
  if ($('#kodkop')) $('#kodkop').onclick = () => { navigator.clipboard && navigator.clipboard.writeText($('#kod').textContent); toast('Kod kopyalandı'); };
  if ($('#kodyen')) $('#kodyen').onclick = async () => {
    if (!await tesdiq('Köhnə kod işləməyəcək. Yeni kod yaradılsın?')) return;
    try { const k = await q(sb.rpc('devet_yenile')); S.magaza.devet_kodu = k; $('#kod').textContent = k; toast('Yeni kod: ' + k); } catch (er) { fail(er); }
  };
}
// işçiyə göndəriləcək giriş məlumatları: link (şirkət kodu ilə), istifadəçi adı, müvəqqəti parol
function girisKarti(ad, login, parol, firmalar) {
  const f0 = firmalar.find(z => S.magaza && z.id === S.magaza.id) || firmalar[0] || {};
  const link = SAYT() + (f0.giris_kodu ? '?k=' + f0.giris_kodu : '');
  const metn = `Salam${ad ? ', ' + ad : ''}! ${firmalar.map(z => z.ad).join(', ') || CFG.FIRMA_ADI} — giriş məlumatlarınız:\n\nLink: ${link}\n${f0.giris_kodu ? `Şirkət kodu: ${f0.giris_kodu}\n` : ''}İstifadəçi adı: ${login}\nMüvəqqəti parol: ${parol}\n\nGiriş səhifəsində "İşçi girişi"ni seçin. İlk girişdə özünüzə yeni parol təyin edəcəksiniz.`;
  const sat = (l, v) => `<div class="gk-sat"><span>${l}</span><b>${esc(v)}</b></div>`;
  const m = modal('Giriş məlumatları hazırdır', `<p class="muted" style="margin-top:0;font-size:13.5px">Bunu ${esc(ad || 'işçiyə')} göndərin.</p>
    <div class="gk">${sat('Şirkət', firmalar.map(z => z.ad).join(', ') || '—')}${f0.giris_kodu ? sat('Şirkət kodu', f0.giris_kodu) : ''}${sat('İstifadəçi adı', login)}${sat('Müvəqqəti parol', parol)}${sat('Link', link)}</div>`,
    `<button class="btn" data-close>Bağla</button><button class="btn" id="gkkop">Kopyala</button><a class="btn green" id="gkwa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(metn)}">WhatsApp ilə göndər</a>`);
  $('#gkkop', m).onclick = () => { navigator.clipboard && navigator.clipboard.writeText(metn); toast('Kopyalandı'); };
}
function hesabForm(x, fl) {
  const uzl = (x && x.uzvluk) || [];
  const uz = new Map(uzl.map(u => [u.m, u]));
  const esas = uzl.find(u => VEZIFELER.includes(u.rol));
  let sonRol = esas ? esas.rol : 'muhasib';
  const icU = uzl.find(u => u.icazeler);
  const ic0 = k => icU && k in icU.icazeler ? !!icU.icazeler[k] : icazeDef(sonRol, k);
  const isci = !x || x.isci;
  // kilidli üzvlük: şirkət sahibi (yalnız super admin dəyişir) və ya admin (yalnız şirkət sahibi dəyişir)
  const kilid = u => !!u && !S.admin && (u.sahib || (u.rol === 'admin' && !(fl.find(f => f.id === u.m) || {}).sahib));
  const sahibKilid = u => !!u && u.sahib && !S.admin;
  const aktivVar = uzl.some(u => u.rol !== 'bloklu' && fl.some(f => f.id === u.m) && !kilid(u));
  const m = modal(x ? esc(x.ad || girisAd(x.login || x.email)) : 'Yeni işçi', `<form id="hf">
    <div class="row2"><div class="field"><label class="f">Ad Soyad</label><input class="in" name="ad" value="${esc((x && x.ad) || '')}" ${x ? 'disabled' : 'required'}></div>
      <div class="field"><label class="f">${isci ? 'İstifadəçi adı' : 'E-poçt'}</label><input class="in" name="login" value="${esc(x ? girisAd(x.login || x.email) : '')}" ${x ? 'disabled' : 'required'} placeholder="məs. elvin" autocapitalize="off"></div></div>
    ${isci ? `<div class="field"><label class="f">${x ? 'Yeni parol' : 'Müvəqqəti parol'}</label><input class="in" type="password" name="p" ${x ? 'placeholder="dəyişmirsə boş saxlayın"' : 'required'} minlength="8" autocomplete="new-password">
      <div class="muted" style="font-size:12px;margin-top:4px">İşçi ilk girişdə öz parolunu təyin edəcək.</div></div>` : ''}
    <div class="field"><label class="f">Şirkətlər və vəzifə</label><div style="display:flex;flex-direction:column;gap:6px;font-size:14px;max-height:240px;overflow:auto">${fl.map(f => { const u = uz.get(f.id), r = u && u.rol !== 'gozleyir' ? u.rol : (sonRol === 'admin' && !f.sahib ? 'muhasib' : sonRol), kl = kilid(u) || sahibKilid(u);
      return `<div style="display:flex;gap:8px;align-items:center;justify-content:space-between"><label style="display:flex;gap:8px;align-items:center;flex:1;min-width:0"><input type="checkbox" data-fm="${f.id}" ${u ? 'checked' : ''} ${kl ? 'disabled' : ''}><span>${esc(f.ad)}</span></label>${
        kl ? rolBadge(u.rol, u.sahib) : rolSecim(r, `data-fr="${f.id}" ${u ? '' : 'disabled'}`, true, f.sahib)}${f.sahib && u && !u.sahib && u.rol !== 'bloklu' && u.rol !== 'gozleyir' ? ` <button type="button" class="btn sm" data-sv="${f.id}" title="Şirkətin sahibliyini bu şəxsə ver">Sahib et</button>` : ''}</div>`; }).join('')}</div></div>
    <div class="field"><label style="display:flex;gap:8px;align-items:center;font-size:14px"><input type="checkbox" id="hxus" ${icU ? 'checked' : ''}>Xüsusi icazələr</label>
      <div id="hic" style="display:${icU ? 'grid' : 'none'};grid-template-columns:1fr 1fr;gap:6px 14px;font-size:14px;margin-top:8px;padding:10px 12px;border:1px solid var(--line);border-radius:10px">${ICAZE_AD.map(([k, t]) => `<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-ic="${k}" ${ic0(k) ? 'checked' : ''}>${t}</label>`).join('')}</div>
      <div class="muted" id="hicy" style="font-size:12px;margin-top:4px;display:${icU ? 'none' : ''}">İcazələr vəzifəyə görə verilir.</div></div>
  </form>`, `${x && aktivVar ? '<button class="btn danger" id="hblok" style="margin-right:auto">Hər yerdə blokla</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="hok">Yadda saxla</button>`, true);
  const f = $('#hf', m);
  $$('[data-fm]', m).forEach(c => c.onchange = () => { const s = $(`[data-fr="${c.dataset.fm}"]`, m); s.disabled = !c.checked; if (c.checked && !uz.has(+c.dataset.fm)) s.value = sonRol; });
  $$('[data-fr]', m).forEach(s => s.addEventListener('change', () => { if (s.value !== 'bloklu') sonRol = s.value; }));
  $$('[data-sv]', m).forEach(b => b.onclick = async () => {
    const fa = (fl.find(z => z.id === +b.dataset.sv) || {}).ad;
    if (!await tesdiq(`"${fa}" şirkətinin sahibi ${x.ad || girisAd(x.email)} olsun? Sahiblik ona keçir.`)) return;
    try { await q(sb.rpc('sahib_ver', { m: +b.dataset.sv, u: x.user_id })); closeModal(); toast('Şirkət sahibi dəyişdi'); pageHeyet(); } catch (er) { fail(er); }
  });
  $('#hxus', m).onchange = e => { $('#hic', m).style.display = e.target.checked ? 'grid' : 'none'; $('#hicy', m).style.display = e.target.checked ? 'none' : ''; };
  if ($('#hblok', m)) $('#hblok', m).onclick = async () => {
    if (!await tesdiq(`${x.ad || girisAd(x.email)} bütün şirkətlərinizdə bloklansın? Heç nəyə baxa bilməyəcək.`)) return;
    try { for (const u of uzl) if (fl.some(z => z.id === u.m) && u.rol !== 'bloklu' && !kilid(u) && !u.sahib) await q(sb.rpc('isci_uzvluk', { u: x.user_id, m: u.m, r: 'bloklu', ic: null }));
      closeModal(); toast('Bloklandı'); pageHeyet(); } catch (er) { fail(er); }
  };
  $('#hok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    let ic = null;
    if ($('#hxus', m).checked) { ic = {}; $$('[data-ic]', m).forEach(c => { ic[c.dataset.ic] = c.checked; }); }
    const sec = $$('[data-fm]', m).filter(c => c.checked && !c.disabled).map(c => +c.dataset.fm);
    if (f.p && f.p.value) { const sx = sifreXeta(f.p.value); if (sx) return toast(sx, 5000); }
    if (!sec.length && !await tesdiq('Heç bir şirkət seçilməyib — işçi heç nə görməyəcək. Davam edilsin?')) return;
    $('#hok', m).disabled = true;
    try {
      let u = x && x.user_id;
      if (!x) u = await q(sb.rpc('isci_yarat', { login: f.login.value.trim().toLowerCase(), parol: f.p.value, ad: f.ad.value.trim() }));
      else if (f.p && f.p.value) await q(sb.rpc('isci_parol', { u, parol: f.p.value }));
      for (const id of sec) {
        const r = $(`[data-fr="${id}"]`, m).value, o = uz.get(id), yIc = r === 'bloklu' ? null : ic;
        if (!o || o.rol !== r || JSON.stringify(o.icazeler || null) !== JSON.stringify(yIc)) await q(sb.rpc('isci_uzvluk', { u, m: id, r, ic: yIc }));
      }
      for (const id of fl.map(z => z.id)) { const c = $(`[data-fm="${id}"]`, m); if (c && !c.checked && !c.disabled && uz.has(id)) await q(sb.rpc('isci_uzvluk_sil', { u, m: id })); }
      const yeniParol = f.p && f.p.value, lg = x ? girisAd(x.login || x.email) : f.login.value.trim().toLowerCase(), isciAd = x ? x.ad : f.ad.value.trim();
      closeModal(); pageHeyet();
      if (isci && yeniParol) girisKarti(isciAd, lg, yeniParol, fl.filter(z => sec.includes(z.id)));
      else toast('Yadda saxlanıldı');
    } catch (er) { $('#hok', m).disabled = false; fail(er); }
  };
}
const QAIME_XSL_STIL = "<xsl:stylesheet id=\"stylesheet\" version=\"1.0\" xmlns:xsl=\"http://www.w3.org/1999/XSL/Transform\" > <xsl:template match=\"xsl:stylesheet\" /> <xsl:template match=\"/root\"> <html> <head> <style> body {background-color: white; font-family:  Arial, sans-serif; } .paper {padding:5px; } table {width: 100%; font-size: 16px; } table tr td {padding: 10px 15px; text-align: left; width:50%; } .products table {border-collapse: collapse; font-size: 14px; } .products table th, #products table td  {border: 1px solid #000; padding: 10px; } .products table td {width:auto; border: 1px solid #000; text-align:center; } .products table th {text-align:center; } .noPadding {padding: 40px 0px; } .total tr :nth-child(odd) {width:40%; } .total tr :nth-child(even) {width:10%; } </style> </head> <body> <table class=\"paper\"> <tr> <td>Alan tərəfin VÖEN-i:</td> <td><xsl:value-of select=\"qaimeKime\"/></td> </tr> <tr> <td>Alan tərəfin adı:</td> <td><xsl:value-of select=\"qaimeKimeAd\"/></td> </tr> <tr> <td>Satan tərəfin VÖEN-i:</td> <td><xsl:value-of select=\"qaimeKimden\"/></td> </tr> <tr> <td>Qeyd</td> <td><xsl:value-of select=\"des\"/></td> </tr> <tr> <td>Əlavə qeyd</td> <td><xsl:value-of select=\"des2\"/></td> </tr> <tr> <td>Obyektin adı</td> <td><xsl:value-of select=\"ma\"/></td> </tr> <tr> <td>Obyektin kodu</td> <td><xsl:value-of select=\"mk\"/></td> </tr> <tr> <td class=\"products noPadding\" colspan=\"2\"> <table> <thead> <th>Mal kodu</th> <th>Mal adı</th> <th>Bar kod</th> <th>Ölçü vahidi</th> <th>Malın miqdarı</th> <th>Malın buraxılış qiyməti</th> <th>Cəmi qiyməti</th> <th>Aksiz dərəcəsi</th> <th>Aksiz məbləği</th> <th>Cəmi məbləğ</th> <th>ƏDV-yə cəlb edilən məbləğ</th> <th>ƏDV-yə cəlb edilməyən məbləğ</th> <th>ƏDV-dən azad olunan</th> <th>ƏDV-yə 0 dərəcə ilə cəlb edilən məbləğ</th> <th>Ödənilməli ƏDV</th> <th>Yol vergisi məbləği</th> <th>Yekun məbləğ</th> </thead> <tbody class=\"productTable\"> <xsl:for-each select=\"product/qaimeTable/row\"> <tr> <td><xsl:value-of select=\"c1\"/></td> <td><xsl:value-of select=\"c2\"/></td> <td><xsl:value-of select=\"c17\"/></td> <td><xsl:value-of select=\"c3\"/></td> <td><xsl:value-of select=\"c4\"/></td> <td><xsl:value-of select=\"c5\"/></td> <td><xsl:value-of select=\"c6\"/></td> <td><xsl:value-of select=\"c7\"/></td> <td><xsl:value-of select=\"c8\"/></td> <td><xsl:value-of select=\"c9\"/></td> <td><xsl:value-of select=\"c10\"/></td> <td><xsl:value-of select=\"c11\"/></td> <td><xsl:value-of select=\"c12\"/></td> <td><xsl:value-of select=\"c13\"/></td> <td><xsl:value-of select=\"c14\"/></td> <td><xsl:value-of select=\"c15\"/></td> <td><xsl:value-of select=\"c16\"/></td> </tr> </xsl:for-each> </tbody> </table> </td> </tr> </table> <table class=\"total\"> <tr> <td>Malların cəmi qiyməti</td> <td><xsl:value-of select=\"product/qaimeYekunTable/row/c1\"/></td> <td>Malların cəmi məbləği</td> <td><xsl:value-of select=\"product/qaimeYekunTable/row/c3\"/></td> </tr> <tr> <td>Malların aksiz cəmi məbləği</td> <td><xsl:value-of select=\"product/qaimeYekunTable/row/c2\"/></td> <td>Malların ƏDV-yə cəlb edilən cəmi məbləği</td> <td><xsl:value-of select=\"product/qaimeYekunTable/row/c4\"/></td> </tr> <tr> <td>Malların cəmi ödənilməli ƏDV məbləği</td> <td><xsl:value-of select=\"product/qaimeYekunTable/row/c8\"/></td> <td>Malların  ƏDV-yə cəlb edilməyən cəmi məbləği </td> <td><xsl:value-of select=\"product/qaimeYekunTable/row/c5\"/></td> </tr> <tr> <td>ƏDV-dən azad olunan</td> <td><xsl:value-of select=\"product/qaimeYekunTable/row/c6\"/></td> <td>Malların  ƏDV-yə 0 dərəcə ilə cəlb edilən cəmi məbləği</td> <td><xsl:value-of select=\"product/qaimeYekunTable/row/c7\"/></td> </tr> <tr> <td>Yekun məbləğ</td> <td><xsl:value-of select=\"product/qaimeYekunTable/row/c9\"/></td> <td></td> <td></td> </tr> </table> </body> </html> </xsl:template> </xsl:stylesheet>";
/* =====================================================================
   QAİMƏ YAZ (EFP kimi): mal kataloqu, gedən qaimə forması, e-taxes paketi
   ===================================================================== */
const EDV_NOV = [['18', 'ƏDV 18%'], ['0', 'ƏDV 0%'], ['azad', 'ƏDV-dən azad'], ['celbsiz', 'ƏDV-yə cəlb edilməyən']];
const EDV_AD = Object.fromEntries(EDV_NOV);
const malKodu = k => { const s = String(k == null ? '' : k).replace(/\D/g, ''); return s && s.length < 10 ? s.padStart(10, '0') : s; };
// Dəqiq onluq hesab (EFP ilə qəpiyinə eyni): ədədlər 1e4 vahidində BigInt
const D4 = {
  al(v) { // "12.3456" → 123456n (4 rəqəmə yuvarlaq)
    let s = String(v == null ? '' : v).trim().replace(',', '.'); if (!s || isNaN(+s)) return 0n;
    const neg = s.startsWith('-'); if (neg) s = s.slice(1);
    let [a, b = ''] = s.split('.'); b = (b + '000000').slice(0, 6);
    let n = BigInt(a || '0') * 1000000n + BigInt(b); n = (n + 50n) / 100n; return neg ? -n : n;
  },
  vur(a, b) { const p = a * b; return p >= 0n ? (p + 5000n) / 10000n : -((-p + 5000n) / 10000n); }, // 1e4·1e4 → 1e4, yarıdan yuxarı
  faiz(a, f) { const p = a * BigInt(Math.round(f * 100)); return p >= 0n ? (p + 5000n) / 10000n : -((-p + 5000n) / 10000n); }, // a × f%
  y4(n) { const neg = n < 0n; if (neg) n = -n; const s = (n / 10000n) + '.' + String(n % 10000n).padStart(4, '0'); return (neg ? '-' : '') + s; },
  qisa(n) { if (n === 0n) return '0'; return D4.y4(n).replace(/0+$/, '').replace(/\.$/, ''); },
  k2(n) { if (n === 0n) return '0'; const neg = n < 0n; let m = neg ? -n : n; m = m / 100n; return (neg ? '-' : '') + (m / 100n) + '.' + String(m % 100n).padStart(2, '0'); }, // 2 rəqəmə KƏSİLİR (EFP kimi)
  ed(n) { return Number(n) / 10000; },
  // ixtiyari dəqiqlik: miqdar 6, qiymət 10 onluq rəqəm
  alS(v, sc) { let s = String(v == null ? '' : v).trim().replace(',', '.'); if (!s || isNaN(+s)) return 0n; if (/e/i.test(s)) s = (+s).toFixed(sc);
    const neg = s.startsWith('-'); if (neg) s = s.slice(1); let [a, b = ''] = s.split('.'); const ek = b.length > sc ? +b[sc] >= 5 : false; b = (b + '0'.repeat(sc)).slice(0, sc);
    let n = BigInt(a || '0') * 10n ** BigInt(sc) + BigInt(b || '0') + (ek ? 1n : 0n); return neg ? -n : n; },
  strS(n, sc) { if (n === 0n) return '0'; const neg = n < 0n; if (neg) n = -n; const d = 10n ** BigInt(sc); let s = (n / d) + '.' + String(n % d).padStart(sc, '0'); s = s.replace(/0+$/, '').replace(/\.$/, ''); return (neg ? '-' : '') + s; },
  rnd(n, k) { const d = 10n ** BigInt(k); return n >= 0n ? (n + d / 2n) / d : -((-n + d / 2n) / d); },
};
const deqiq = (v, sc = 10) => { const t = String(v == null ? '' : v).trim(); return t === '' ? '' : D4.strS(D4.alS(t, sc), sc); };
// e-qaimə mal kodları siyahısı (13 649 kod) və GTIN tələb olunan kodlar — kodlar.json (ayrıca fayl, lazım olanda yüklənir)
let KODLAR = null, _kodP = null;
function kodlarYukle() { if (!_kodP) _kodP = fetch(ASSET + 'kodlar.json?v=1').then(r => r.json()).then(d => (KODLAR = { k: d.k, g: new Set(d.g) })).catch(e => { _kodP = null; throw e; }); return _kodP; }
const kodVar = k => !KODLAR || Object.prototype.hasOwnProperty.call(KODLAR.k, malKodu(k));
const gtinLazimKod = k => KODLAR ? KODLAR.g.has(malKodu(k)) : /^(2203|2204|2205|2206|2208|240[1-4])/.test(malKodu(k));
const UNIKAL_RE = { test: k => gtinLazimKod(k) };
const unikalLazim = s => gtinLazimKod(s.kod) && !String(s.barkod || '').replace(/^0+$/, '').trim();
const kodSehv = s => !!String(s.ad || '').trim() && (malKodu(s.kod).length !== 10 || !kodVar(s.kod));
// Mal kodunu adla axtar (mal_adlari.json — yalnız axtarış açılanda yüklənir)
let _adP = null;
function kodAxtar(sec) {
  let root = document.getElementById('kod-root'); if (!root) { root = document.createElement('div'); root.id = 'kod-root'; document.body.appendChild(root); }
  root.innerHTML = `<div class="overlay dlg-ov" style="align-items:flex-start;padding-top:50px"><div class="modal wide"><div class="mh"><h3>Mal kodunu tap</h3><button class="x" id="kax">×</button></div><div class="mb"><input class="in" id="kaq" placeholder="Malın adı və ya kodun əvvəli: məs. çay, araq, 0902" autocomplete="off"><div id="kan" class="muted" style="font-size:12.5px;margin:6px 0">Yüklənir…</div><div id="kal" style="max-height:55vh;overflow:auto"></div></div></div></div>`;
  const m = root, bagla = () => { root.innerHTML = ''; document.removeEventListener('keydown', esk, true); }, esk = e => { if (e.key === 'Escape') { e.stopPropagation(); bagla(); } };
  document.addEventListener('keydown', esk, true); $('#kax', m).onclick = bagla; $('.overlay', m).addEventListener('mousedown', e => { if (e.target.classList.contains('overlay')) bagla(); });
  if (!_adP) _adP = fetch(ASSET + 'mal_adlari.json?v=1').then(r => r.json()).catch(e => { _adP = null; throw e; });
  Promise.all([_adP, kodlarYukle()]).then(([A]) => {
    const L = Object.entries(A).map(([k, ad]) => [k, ad, azLow(ad)]);
    $('#kan', m).textContent = `${fmt(L.length)} kod — yazmağa başlayın`;
    const goster = () => {
      const t = azLow($('#kaq', m).value.trim()); if (t.length < 2) { $('#kal', m).innerHTML = ''; return; }
      const sozler = t.split(/\s+/), R = (/^\d+$/.test(t) ? L.filter(x => x[0].startsWith(t)) : L.filter(x => sozler.every(w => x[2].includes(w)))).slice(0, 80);
      $('#kal', m).innerHTML = R.length ? `<table class="t" data-flt="0"><tbody>${R.map(x => `<tr class="click" data-kk="${x[0]}"><td class="nw"><b>${x[0]}</b>${KODLAR.g.has(x[0]) ? '<div class="cell-sub" style="color:#b45309">GTIN lazımdır</div>' : ''}</td><td style="font-size:13px">${esc(x[1])}</td><td class="muted">${esc(KODLAR.k[x[0]] || '')}</td></tr>`).join('')}</tbody></table>` : '<div class="muted">Tapılmadı</div>';
      $$('[data-kk]', m).forEach(tr => tr.onclick = () => { const k = tr.dataset.kk; bagla(); sec(k, KODLAR.k[k] || ''); });
    };
    let tt; $('#kaq', m).oninput = () => { clearTimeout(tt); tt = setTimeout(goster, 150); }; goster();
  }).catch(() => { $('#kan', m).textContent = 'Siyahı yüklənmədi — interneti yoxlayın'; });
  setTimeout(() => $('#kaq', m).focus(), 50);
}
const vahidAd = u => ({ 'əd': 'ədəd', 'l': 'litr', 'q': 'qram', 'kq': 'kq' }[u] || u);
// GTIN (barkod) yoxlaması: 8/12/13/14 rəqəm, sonuncu yoxlama rəqəmi
function gtinDuz(v) { const t = String(v || '').trim(); if (!/^\d+$/.test(t) || ![8, 12, 13, 14].includes(t.length)) return false;
  const d = t.split('').map(Number), son = d.pop(); let c = 0; d.reverse().forEach((x, i) => { c += x * (i % 2 === 0 ? 3 : 1); }); return (10 - c % 10) % 10 === son; }
const gtinSehv = s => { const t = String(s.barkod || '').trim(); return !!t && t !== '0' && !gtinDuz(t); };
const barkodXeta = s => unikalLazim(s) || gtinSehv(s);
// Bir sətrin EFP xanaları (c1..c17)
function setirHesab(s) {
  const q6 = D4.alS(s.miqdar, 6), p10 = D4.alS(s.qiymet, 10), q = D4.rnd(q6, 2), p = D4.rnd(p10, 6), c6 = D4.rnd(q6 * p10, 12), c8 = D4.faiz(c6, num(s.aksiz)), c9 = c6 + c8;
  const e = s.edv || '18'; let c10 = e === '18' ? c9 : 0n, c11 = e === 'celbsiz' ? c9 : 0n, c12 = e === 'azad' ? c9 : 0n, c13 = e === '0' ? c9 : 0n;
  if (e === 'qarisiq') { // hissələr saxlanılır; cəm dəyişibsə nisbətə görə bölünür
    const P = [s.celb, s.celbsiz, s.azad, s.sifir].map(v => D4.alS(v, 4)), cem = P.reduce((a, b) => a + b, 0n);
    if (cem > 0n) { const Q = cem === c9 ? P : P.map(v => D4.rnd(v * c9 * 10000n / cem, 4)); const ferq = c9 - Q.reduce((a, b) => a + b, 0n); const iMax = Q.indexOf(Q.reduce((a, b) => b > a ? b : a)); Q[iMax] += ferq; [c10, c11, c12, c13] = Q; }
    else c10 = c9;
  }
  const c14 = D4.faiz(c10, 18), c15 = 0n, c16 = c9 + c14 + c15;
  return { q, p, qS: D4.strS(q6, 6), pS: D4.strS(p10, 10), c6, c8, c9, c10, c11, c12, c13, c14, c15, c16 };
}
function qaimeYekun(setirler) {
  const T = { c6: 0n, c8: 0n, c9: 0n, c10: 0n, c11: 0n, c12: 0n, c13: 0n, c14: 0n, c15: 0n, c16: 0n };
  setirler.forEach(s => { const h = setirHesab(s); for (const k in T) T[k] += h[k]; });
  return T;
}
const XML_ESC = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&apos;').replace(/"/g, '&quot;');
const QAIME1_XSL = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet type="text/xsl" href="#stylesheet"?>
<!DOCTYPE root [
<!ATTLIST xsl:stylesheet
id ID #REQUIRED>
]>
<root version ="304" kod= "QAIME_1"  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation= "QAIME_1.xsd" >
__XSL__`;
// e-taxes (EFP) QAIME_1 XML
function qaimeXml(qm, setirler, satan) {
  const o = [QAIME1_XSL.replace('__XSL__', QAIME_XSL_STIL)];
  o.push(`\t<qaimeKime>${XML_ESC(qm.voen)}</qaimeKime>\n\t<qaimeKimden>${XML_ESC(satan)}</qaimeKimden>\n\t<ds></ds>\n\t<dn></dn>\n\t<des>${XML_ESC(qm.qeyd || '')}</des>\n\t<des2>${XML_ESC(qm.qeyd2 || '')}</des2>\n\t<ma>${XML_ESC(qm.obyekt_ad || '')}</ma>\n\t<mk>${XML_ESC(qm.obyekt_kod || '')}</mk>\n\t<product>\n\t\t<qaimeTable>\n`);
  setirler.forEach((s, i) => {
    const h = setirHesab(s), c = [malKodu(s.kod), s.ad, s.olcu || 'ədəd', h.qS, h.pS, D4.y4(h.c6), num(s.aksiz) ? String(num(s.aksiz)) : '0', h.c8 ? D4.y4(h.c8) : '0', D4.y4(h.c9),
      D4.qisa(h.c10), D4.qisa(h.c11), D4.qisa(h.c12), D4.qisa(h.c13), D4.y4(h.c14), '0', D4.y4(h.c16), s.barkod || '0'];
    o.push(`\t\t\t<row no = '${i}'>\n${c.map((v, k) => `\t\t\t\t<c${k + 1}>${XML_ESC(v)}</c${k + 1}>\n`).join('')}\t\t\t\t<productId>0</productId>\n\t\t\t</row>\n`);
  });
  const T = qaimeYekun(setirler), y = [T.c6, T.c8, T.c9, T.c10, T.c11, T.c12, T.c13, T.c14, T.c16, T.c15];
  o.push(`\t\t</qaimeTable>\n\t\t<qaimeYekunTable>\n\t\t\t<row>\n${y.map((v, k) => `\t\t\t\t<c${k + 1}>${D4.k2(v)}</c${k + 1}>\n`).join('')}\t\t\t</row>\n\t\t</qaimeYekunTable>\n\t</product>\n</root>\n`);
  return o.join('');
}
// ZIP (deflate, brauzer dəstəkləyirsə; yoxsa sıxılmadan)
async function zipYarat(files) {
  const enc = new TextEncoder();
  const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const sixla = async b => { if (typeof CompressionStream === 'undefined') return null; try { return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); } catch (_) { return null; } };
  const u16 = n => [n & 255, (n >> 8) & 255], u32 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
  const parts = [], cen = []; let off = 0;
  for (const [name, txt] of files) {
    const nb = enc.encode(name), db = typeof txt === 'string' ? enc.encode(txt) : txt, c = crc(db), z = await sixla(db), m = z ? 8 : 0, data = z || db;
    const lh = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(m), ...u16(dt), ...u16(dd), ...u32(c), ...u32(data.length), ...u32(db.length), ...u16(nb.length), ...u16(0)]);
    parts.push(lh, nb, data);
    cen.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(m), ...u16(dt), ...u16(dd), ...u32(c), ...u32(data.length), ...u32(db.length), ...u16(nb.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), nb);
    off += lh.length + nb.length + data.length;
  }
  const cenLen = cen.reduce((a, b) => a + b.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cenLen), ...u32(off), ...u16(0)]);
  return new Blob([...parts, ...cen, end], { type: 'application/zip' });
}
const faylEndir = (blob, ad) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = ad; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
// Seçilmiş yazılan qaimələrdən e-taxes paketi
async function qaimePaketi(ids) {
  const A = await ayarlar(), satan = String(A.firma_voen || '').replace(/\D/g, '');
  if (satan.length !== 10) { toast('Əvvəlcə Ayarlar → Rekvizitlər bölməsində şirkətin VÖEN-ini yazın', 6000); return false; }
  const [qm, st] = await Promise.all([q(sb.from('yazilan_qaimeler').select('*').in('id', ids).order('id')), all(() => sb.from('yazilan_setirler').select('*').in('yq_id', ids).order('yq_id').order('sira').order('id'))]);
  const bos = qm.filter(x => !st.some(s => s.yq_id === x.id)); if (bos.length) { toast(`${bos.length} qaimədə mal sətri yoxdur`, 5000); return false; }
  await kodlarYukle().catch(() => null);
  const ksz = qm.filter(x => st.some(s => s.yq_id === x.id && kodSehv(s))); if (ksz.length) { toast(`${ksz.length === 1 ? 'Qaimədə' : ksz.length + ' qaimədə'} təsnifatda olmayan və ya boş mal kodu var, qaimə paketə daxil edilə bilməz. Qaiməni açıb qırmızı ilə işarələnmiş kodları düzəldin.`, 8000); return false; }
  const unk = qm.filter(x => st.some(s => s.yq_id === x.id && barkodXeta(s))); if (unk.length) { toast(`${unk.length === 1 ? 'Qaimədə' : unk.length + ' qaimədə'} barkod (GTIN) göstərilməyib və ya səhvdir, qaimə paketə daxil edilə bilməz`, 7000); return false; }
  const qeydsiz = qm.filter(x => !String(x.qeyd || '').trim()); if (qeydsiz.length) { toast(`${qeydsiz.length === 1 ? 'Qaimədə' : qeydsiz.length + ' qaimədə'} "Əsas qeyd" yazılmayıb — paketləmək olmaz. Qaiməni açıb qeydi yazın.`, 7000); return false; }
  const gun = today().replace(/-/g, ''), files = [['vhf-inf/vhf.mf', 'VHF-Manifest-Version: 1.0\r\n\r\n']];
  qm.forEach((x, i) => files.push([`C_QAIME1_${i + 1}_${String(x.voen).replace(/\D/g, '')}_${satan}_${gun}_v_304${String(x.id % 1000).padStart(3, '0')}.xml`, qaimeXml(x, st.filter(s => s.yq_id === x.id), satan)]));
  const d = new Date(), ad = `paket_${gun}${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.zip`;
  faylEndir(await zipYarat(files), ad);
  await q(sb.from('yazilan_qaimeler').update({ status: 'Paketləndi', paket_vaxti: new Date().toISOString() }).in('id', ids).eq('status', 'Qaralama'));
  const qid = qm.map(x => x.qaime_id).filter(Boolean); if (qid.length) await q(sb.from('qaimeler').update({ status: 'Paketləndi' }).in('id', qid).eq('yazilib', true));
  toast(`${qm.length} qaimə paketə daxil edildi: ${ad}. Faylı e-taxes.gov.az portalında "Paket yüklə" bölməsi ilə göndərin`, 7000);
  return true;
}
// e-taxes-dən gedən qaimələr yüklənəndə yazılan qaiməni tap və bağla (VÖEN + yekun məbləğ)
async function yazilanBagla() {
  const yq = await all(() => sb.from('yazilan_qaimeler').select('id,qaime_id').neq('status', 'e-taxes-də').not('qaime_id', 'is', null).order('id'));
  if (!yq.length) return 0;
  const qm = await q(sb.from('qaimeler').select('id,seriya,nomre,yazilib').in('id', yq.map(x => x.qaime_id)));
  const ok = yq.filter(x => { const t = qm.find(z => z.id === x.qaime_id); return t && !t.yazilib && (t.seriya || t.nomre); });
  if (ok.length) await q(sb.from('yazilan_qaimeler').update({ status: 'e-taxes-də' }).in('id', ok.map(x => x.id)));
  return ok.length;
}

/* ---------- Mal kataloqu ---------- */
async function pageMalK() {
  const w = canWrite(); await kodlarYukle().catch(() => null);
  shell('malk', 'Mal kataloqu', 'Qaimə-fakturalarda istifadə olunan mal və xidmətlərin siyahısı', w ? `<button class="btn" id="mknum">${ico('down')}Şablon</button><button class="btn" id="mkidx" title="Excel faylı, e-taxes Excel çıxarışı və ya qaimələrin XML / paket (.zip) faylları">${ico('up')}İdxal</button><button class="btn primary" id="mkyeni">${ico('plus')}Yeni mal</button>` : '');
  const L = await all(() => sb.from('mal_kataloq').select('*').order('ad'));
  $('.topbar .sub').textContent = `${L.length} mal / xidmət`;
  if ($('#mkyeni')) { $('#mkyeni').onclick = () => malForm(null); $('#mkidx').onclick = malIdxal; $('#mknum').onclick = numuneFayl; }
  $('#page').innerHTML = L.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Mal kodu</th><th>Ad</th><th>Ölçü</th><th class="n">Qiymət (ƏDV-siz)</th><th>ƏDV</th><th class="n">Aksiz %</th><th>Barkod (GTIN)</th></tr></thead>
    <tbody>${L.map(x => `<tr class="${w ? 'click' : ''}" data-mk="${x.id}" style="${x.aktiv ? '' : 'opacity:.5'}"><td class="nw" style="${x.kod && !kodVar(x.kod) ? 'color:#c0392b;font-weight:600' : ''}" title="${x.kod && !kodVar(x.kod) ? 'Bu kod e-qaimə siyahısında yoxdur' : ''}">${esc(x.kod || '')}${KODLAR && x.kod && KODLAR.g.has(malKodu(x.kod)) ? '<div class="cell-sub" style="color:#b45309">GTIN lazımdır</div>' : ''}</td><td>${esc(x.ad)}</td><td>${esc(x.olcu)}</td><td class="n">${deqiq(x.qiymet)}</td><td>${EDV_AD[x.edv] || x.edv}</td><td class="n">${num(x.aksiz) || ''}</td><td class="muted">${esc(x.barkod || '')}</td></tr>`).join('')}</tbody></table></div>`
    : `<div class="card empty" style="padding:40px 20px"><div style="font-size:17px;font-weight:600;margin-bottom:6px">Kataloq boşdur</div><div class="muted">"İdxal" və ya "Yeni mal" ilə əlavə edin.</div></div>`;
  if (w) $$('[data-mk]').forEach(tr => tr.onclick = () => malForm(L.find(x => x.id === +tr.dataset.mk)));
}
function malForm(x, sonra) {
  const m = modal(x ? 'Malı düzəlt' : 'Yeni mal', `<form id="mf">
    <div class="field"><label class="f">Ad</label><input class="in" name="ad" value="${esc(x ? x.ad : '')}" required></div>
    <div class="row3"><div class="field"><label class="f">Mal kodu (10 rəqəm)</label><div style="display:flex;gap:4px"><input class="in" name="kod" value="${esc(x ? x.kod || '' : '')}" inputmode="numeric" maxlength="10"><button type="button" class="btn" id="mkt" title="Kodu adla tap">🔍</button></div></div>
      <div class="field"><label class="f">Ölçü vahidi</label><input class="in" name="olcu" value="${esc(x ? x.olcu : 'ədəd')}" list="olcular"><datalist id="olcular">${['ədəd', 'kq', 'q', 'litr', 'm', 'm2', 'm3', 'paket', 'qutu', 'xidmət', 'saat', 'ton'].map(o => `<option value="${o}">`).join('')}</datalist></div>
      <div class="field"><label class="f">Qiymət (ƏDV-siz)</label><input class="in" name="qiymet" inputmode="decimal" value="${x ? deqiq(x.qiymet) : ''}"></div></div>
    <div class="row3"><div class="field"><label class="f">ƏDV</label><select class="in" name="edv">${EDV_NOV.map(([k, t]) => `<option value="${k}" ${(x ? x.edv : '18') === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="field"><label class="f">Aksiz dərəcəsi, %</label><input class="in" name="aksiz" inputmode="decimal" value="${x && num(x.aksiz) ? num(x.aksiz) : ''}"></div>
      <div class="field"><label class="f">Barkod (GTIN)</label><input class="in" name="barkod" value="${esc(x ? x.barkod || '' : '')}"></div></div>
    ${x ? `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="aktiv" ${x.aktiv ? 'checked' : ''}> Aktivdir (qaimədə seçilir)</label>` : ''}</form>`,
    `${x ? '<button class="btn danger" id="msil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="mok">Yadda saxla</button>`);
  const f = $('#mf', m);
  $('#mkt', m).onclick = () => kodAxtar((k, u) => { f.kod.value = k; if (u && (!f.olcu.value || f.olcu.value === 'ədəd')) f.olcu.value = vahidAd(u); });
  $('#mok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    await kodlarYukle().catch(() => null);
    if (f.kod.value.trim() && !kodVar(f.kod.value)) { toast('Bu mal kodu e-qaimə mal kodları siyahısında yoxdur — 🔍 ilə adla axtarın', 6000); f.kod.focus(); return; }
    if (f.barkod.value.trim() && !gtinDuz(f.barkod.value)) { toast('Barkod (GTIN) səhvdir — rəqəmləri yoxlayın', 5000); f.barkod.focus(); return; }
    const v = { ad: f.ad.value.trim(), kod: malKodu(f.kod.value) || null, olcu: f.olcu.value.trim() || 'ədəd', qiymet: deqiq(f.qiymet.value) || '0', edv: f.edv.value, aksiz: num(f.aksiz.value) || 0, barkod: f.barkod.value.trim() || null, ...(x ? { aktiv: f.aktiv.checked } : {}) };
    try { const r = x ? await q(sb.from('mal_kataloq').update(v).eq('id', x.id).select().single()) : await q(sb.from('mal_kataloq').insert(v).select().single());
      closeModal(); toast('Yadda saxlanıldı'); if (sonra) sonra(r); else refresh(); } catch (er) { fail(/duplicate|unique/i.test(er.message || '') ? new Error('Bu adda mal artıq var') : er); }
  };
  if ($('#msil', m)) $('#msil', m).onclick = async () => { if (!await tesdiq(`"${x.ad}" kataloqdan silinsin? Yazılmış qaimələrə toxunulmur.`)) return; try { await q(sb.from('mal_kataloq').delete().eq('id', x.id)); closeModal(); toast('Silindi'); refresh(); } catch (er) { fail(er); } };
}
// EFP Excel formatı: № | 0 | Mal kodu | Ad | Ölçü | Miqdar | Qiymət | Cəmi | Aksiz % | Aksiz | Cəmi məbləğ | ƏDV-yə cəlb | cəlb edilməyən | azad | 0% | ƏDV | Yol | Yekun | Barkod
function efpSetirleri(rows) {
  const out = [];
  rows.forEach(r => {
    if (!r || r.length < 8) return;
    const ad = String(r[3] || '').trim(), q = ededle(r[5]), p = ededle(r[6]);
    if (!ad || q == null || p == null || ededle(r[0]) == null) return; // başlıq / boş sətirlər
    const e = n => ededle(r[n]) || 0;
    const hs = [e(11), e(12), e(13), e(14)], cox = hs.filter(Boolean).length > 1;
    const edv = cox ? 'qarisiq' : e(11) ? '18' : e(13) ? 'azad' : e(14) ? '0' : e(12) ? 'celbsiz' : '18';
    const bk = String(r[18] || '').trim();
    out.push({ kod: malKodu(r[2]), ad, olcu: String(r[4] || 'ədəd').trim() || 'ədəd', miqdar: String(r[5]).replace(',', '.'), qiymet: String(r[6]).replace(',', '.'), aksiz: e(8), edv, barkod: bk && bk !== '0' ? bk : null,
      ...(cox ? { celb: deqiq(hs[0], 4), celbsiz: deqiq(hs[1], 4), azad: deqiq(hs[2], 4), sifir: deqiq(hs[3], 4) } : {}) });
  });
  return out;
}
// Sadə Excel: başlıqlı sütunlar, ardıcıllıq fərq etmir. Vacib: Mal adı + Miqdar. Qalanı boşdursa kataloqdan götürülür.
const SADE_BASLIQ = ['Mal adı', 'Miqdar', 'Qiymət (ƏDV-siz)', 'Mal kodu', 'Ölçü vahidi', 'ƏDV', 'Barkod (GTIN)'];
function edvOxu(t) {
  const x = azLow(String(t == null ? '' : t)).replace(/\s|%/g, '');
  if (!x) return null; if (/azad/.test(x)) return 'azad'; if (/cəlb|celb/.test(x)) return 'celbsiz';
  if (x === '0' || x === '0.0') return '0'; if (/18|bəli|var|hə/.test(x)) return '18'; return null;
}
function excelSetirleri(rows, K) {
  // 1) EFP formatı (başlıqsız, 20 sütun)
  const efp = rows.filter(r => r && r.length >= 18 && ededle(r[0]) != null && ededle(r[5]) != null && ededle(r[6]) != null && String(r[3] || '').trim());
  if (efp.length && efp.length >= rows.filter(r => r && r.some(v => String(v).trim())).length / 2) return { setirler: efpSetirleri(rows), format: 'EFP' };
  // 2) sadə format: başlıq sətrini tap
  const tap = (h, re, not) => h.findIndex(v => re.test(azLow(v)) && !(not && not.test(azLow(v))));
  let hi = -1, M = null;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const h = (rows[i] || []).map(v => String(v || '').trim());
    const ad = tap(h, /(mal|məhsul|xidmət).*ad|^ad[ıi]?$|^mal$|^məhsul$|ad[ıi] *$/), mq = tap(h, /miqdar|^say[ıi]?$/);
    if (ad >= 0 && (mq >= 0 || K === null)) { hi = i; M = { ad, mq, qy: tap(h, /qiymət|qiymet/, /cəm/), cem: tap(h, /cəm|məbləğ|mebleg|yekun/, /ədv məbləğ/), kod: tap(h, /kod/, /bar|unikal|gtin/), olcu: tap(h, /ölçü|olcu|vahid/), edv: tap(h, /ədv|edv/, /məbləğ|siz/), bar: tap(h, /bar ?kod|unikal|gtin/) }; break; }
  }
  if (hi < 0) return { setirler: [], format: null };
  const out = [], qiymetsiz = [];
  rows.slice(hi + 1).forEach(r => {
    const g = i => i >= 0 && r ? String(r[i] == null ? '' : r[i]).trim() : '';
    const ad = g(M.ad), mq = M.mq >= 0 ? ededle(g(M.mq)) : 1; if (!ad || mq == null || mq <= 0) return;
    const k = K && K.get(azLow(ad));
    let qy = g(M.qy);
    if (!qy && g(M.cem) && ededle(g(M.cem)) != null) qy = deqiq(ededle(g(M.cem)) / mq); // yalnız cəm verilibsə
    if (!qy && k) qy = String(k.qiymet);
    if (!qy) qiymetsiz.push(ad);
    out.push({ mal_id: k ? k.id : null, kod: malKodu(g(M.kod)) || (k && k.kod) || '', ad: k ? k.ad : ad, olcu: g(M.olcu) || (k && k.olcu) || 'ədəd', miqdar: String(mq), qiymet: qy ? String(qy).replace(',', '.') : '',
      edv: edvOxu(g(M.edv)) || (k && k.edv) || '18', aksiz: k ? num(k.aksiz) : 0, barkod: g(M.bar) || (k && k.barkod) || null });
  });
  return { setirler: out, format: 'sadə', qiymetsiz };
}
function numuneFayl() {
  const blob = xlsxYarat([
    { ad: 'Qaimə', rows: [SADE_BASLIQ,
      ['Azərçay Astara 400GR', 2, 7.46, '0902300000', 'ədəd', '18', ''],
      ['Berqa Earl Grey 450GR', 13, 9.7462, '0902400001', 'ədəd', '18', ''],
      ['Sirab qazsız 19L PET', 3, 4.0667, '2201101100', 'ədəd', '18', ''],
      ['Fairy bulaşıq deterjanı Limon 650ML', 10, 2.288, '3402209000', 'ədəd', '18', ''],
      ['Kağız stəkan', 100, 0.0424, '4823699000', 'ədəd', '18', ''],
      ['KARMEN UN 10X1KQ (YENI)', 10, 1.4076, '1101001100', 'ədəd', 'azad', ''],
      ['Araq Aspekt 0.100 Lt', 60, 0.461244, '2208601100', 'ədəd', '18', '4760072001034']] },
    { ad: 'İzah', basliqsiz: true, rows: [['Qaimə üçün sadə Excel faylı'], [''],
      ['Vacib sütunlar: "Mal adı" və "Miqdar". Sütunların ardıcıllığı fərq etmir, başlıq adları kifayətdir.'],
      ['Mal kataloqda varsa, kodu, ölçüsü, qiyməti və ƏDV-si boş buraxıla bilər — kataloqdan götürülür.'],
      ['Qiymət ƏDV-siz bir vahidin qiymətidir (onluq hissə istənilən uzunluqda ola bilər). Qiymət əvəzinə "Məbləğ" (cəmi) sütunu da yazmaq olar.'],
      ['Mal kodu 10 rəqəmlidir (məs. 0902300000). Excel əvvəldəki sıfırı silərsə, proqram onu avtomatik bərpa edir.'],
      ['ƏDV sütunu: 18, 0, azad və ya "cəlb edilməyən". Boşdursa 18% sayılır.'],
      ['Barkod (GTIN): spirtli içkilər və pivə (mal kodu 2203–2208) üçün mütləqdir; göstərilmədikdə qaimə paketə daxil edilmir. Yoxlama rəqəmi düzgün olmayan GTIN də qəbul edilmir.'],
      ['Ölçü vahidi boşdursa "ədəd" sayılır.'], [''],
      ['e-taxes portalının 20 sütunlu Excel formatı və qaimə XML / paket faylları da qəbul olunur.']] }]);
  faylEndir(blob, 'Qaimə nümunəsi (sadə).xlsx');
}
// e-taxes qaimə XML-i (QAIME_1): mal sətirləri
function xmlSetirleri(t) {
  const d = new DOMParser().parseFromString(t.replace(/^﻿/, ''), 'application/xml');
  const tb = d.getElementsByTagName('qaimeTable')[0]; if (!tb) return { setirler: [], satan: '', alan: '' };
  const g = (r, k) => { const e = r.getElementsByTagName(k)[0]; return e ? e.textContent.trim() : ''; }, n = v => ededle(v) || 0;
  const setirler = Array.from(tb.getElementsByTagName('row')).map(r => { const hs = ['c10', 'c11', 'c12', 'c13'].map(k => n(g(r, k))), cox = hs.filter(Boolean).length > 1;
    return { kod: malKodu(g(r, 'c1')), ad: g(r, 'c2'), olcu: g(r, 'c3') || 'ədəd', miqdar: g(r, 'c4'), qiymet: g(r, 'c5'), aksiz: n(g(r, 'c7')),
      edv: cox ? 'qarisiq' : hs[0] ? '18' : hs[2] ? 'azad' : hs[3] ? '0' : hs[1] ? 'celbsiz' : '18', barkod: g(r, 'c17') && g(r, 'c17') !== '0' ? g(r, 'c17') : null,
      ...(cox ? { celb: deqiq(hs[0], 4), celbsiz: deqiq(hs[1], 4), azad: deqiq(hs[2], 4), sifir: deqiq(hs[3], 4) } : {}) }; }).filter(x => x.ad);
  const x = k => { const e = d.getElementsByTagName(k)[0]; return e ? e.textContent.trim() : ''; };
  return { setirler, satan: x('qaimeKimden'), alan: x('qaimeKime') };
}
// Excel (.xls/.xlsx/.csv), qaimə XML-i və ya paket (.zip) → mal sətirləri
async function faylSetirleri(f, K) {
  const buf = await f.arrayBuffer(), b = new Uint8Array(buf.slice(0, 5));
  const metn = () => new TextDecoder().decode(buf);
  if (/\.xml$/i.test(f.name) || (b[0] === 0x3C || (b[0] === 0xEF && b[3] === 0x3C))) { const r = xmlSetirleri(metn()); return { setirler: r.setirler, format: 'XML', fayl: 1 }; }
  if (b[0] === 0x50 && b[1] === 0x4B) {
    const z = await zipAc(buf), xmls = z.adlar.filter(a => /\.xml$/i.test(a) && !/^xl\/|^\[Content_Types\]|^docProps\//i.test(a));
    if (!z.adlar.includes('xl/workbook.xml') && xmls.length) { const out = []; for (const a of xmls) out.push(...xmlSetirleri(await z.oxu(a)).setirler); return { setirler: out, format: 'paket', fayl: xmls.length }; }
  }
  return excelSetirleri(await excelOxu(f), K);
}
async function excelSec(accept = '.xls,.xlsx,.csv,.xml,.zip') {
  return new Promise(res => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.onchange = () => res(i.files[0] || null); i.click(); });
}
async function katalogaYaz(setirler) {
  const var_ = await all(() => sb.from('mal_kataloq').select('id,ad').order('id'));
  const M = new Map(var_.map(x => [azLow(x.ad), x.id])), yeni = [], yen = []; const gor = new Set();
  setirler.forEach(s => { const k = azLow(s.ad); if (gor.has(k)) return; gor.add(k); const v = { kod: s.kod || null, ad: s.ad, olcu: s.olcu, qiymet: deqiq(s.qiymet) || '0', edv: s.edv === 'qarisiq' ? '18' : s.edv, aksiz: s.aksiz || 0, barkod: s.barkod || null };
    if (M.has(k)) yen.push([M.get(k), v]); else yeni.push(v); });
  for (const h of hisse(yeni, 300)) await q(sb.from('mal_kataloq').insert(h));
  for (const [id, v] of yen) await q(sb.from('mal_kataloq').update({ kod: v.kod, olcu: v.olcu, qiymet: v.qiymet, edv: v.edv, aksiz: v.aksiz, ...(v.barkod ? { barkod: v.barkod } : {}) }).eq('id', id));
  return [yeni.length, yen.length];
}
async function malIdxal() {
  const f = await excelSec(); if (!f) return;
  try {
    const R = await faylSetirleri(f, null), st = R.setirler.filter(s => D4.al(s.qiymet) >= 0n);
    if (!st.length) return toast('Faylda mal tapılmadı — "Mal adı" və "Miqdar" sütunları olmalıdır (nümunə fayla baxın)', 7000);
    const tekrar = new Set(st.map(s => azLow(s.ad))).size;
    if (!await tesdiq(`${R.format === 'paket' || R.format === 'XML' ? `${R.fayl} qaimədən ` : 'Faylda '}${tekrar} fərqli mal tapıldı. Kataloqa əlavə edilsin? (eyni adlı mallar yenilənəcək${R.format === 'paket' || R.format === 'XML' ? '; qiymət qaimədəki qiymətdir — lazım olsa dəyişin' : ''})`, { ok: 'Bəli, əlavə et', danger: false })) return;
    const [a, b] = await katalogaYaz(st); toast(`${a} yeni mal əlavə olundu${b ? `, ${b} mal yeniləndi` : ''}`, 5000); refresh();
  } catch (er) { fail(er); }
}

/* ---------- Qaimə yaz: siyahı ---------- */
async function pageYaz(params, id) {
  if (id) return qaimeYazForm(id === 'yeni' ? null : +id);
  const w = canWrite();
  shell('yaz', 'Qaimə yaz', 'Gedən elektron qaimə-fakturaların tərtibi və e-taxes.gov.az portalına yükləmə paketinin hazırlanması', w ? `${icaze('sil') ? '<button class="btn danger" id="ysilS" style="display:none">Sil</button>' : ''}<button class="btn" id="ypak" disabled>${ico('down')}Paketlə</button><button class="btn primary" id="yyeni">${ico('plus')}Yeni qaimə</button>` : '');
  await yazilanBagla().catch(() => 0);
  const L = await all(() => sb.from('yazilan_qaimeler').select('*').order('tarix', { ascending: false }).order('id', { ascending: false }));
  const bq = L.filter(x => x.qaime_id).map(x => x.qaime_id), QM = new Map();
  if (bq.length) (await q(sb.from('qaimeler').select('id,seriya,nomre,status,yazilib').in('id', bq))).forEach(x => QM.set(x.id, x));
  const say = await all(() => sb.from('yazilan_setirler').select('yq_id').order('id')); const SN = new Map(); say.forEach(s => SN.set(s.yq_id, (SN.get(s.yq_id) || 0) + 1));
  const stB = x => { const t = QM.get(x.qaime_id); return t && !t.yazilib ? `<span class="badge b-green">e-taxes: ${esc(qaimeNo(t))}</span><div class="cell-sub">${esc(t.status || '')}</div>` : x.status === 'Paketləndi' ? '<span class="badge b-amber">Paketləndi</span>' : '<span class="badge">Qaralama</span>'; };
  if ($('#yyeni')) $('#yyeni').onclick = () => { location.hash = '#/yaz/yeni'; };
  $('#page').innerHTML = L.length ? `<div class="tbl-wrap"><table class="t"><thead><tr>${w ? '<th class="cb"><input type="checkbox" id="yhep"></th>' : ''}<th>Tarix</th><th>Alıcı</th><th>VÖEN</th><th class="n">Mal</th><th class="n">ƏDV-yə cəlb</th><th class="n">ƏDV</th><th class="n">Yekun</th><th>Vəziyyət</th></tr></thead>
    <tbody>${L.map(x => `<tr class="click" data-yq="${x.id}">${w ? `<td class="cb"><input type="checkbox" data-ys="${x.id}"></td>` : ''}<td class="nw">${fd(x.tarix)}</td><td>${esc(qisaAd(x.kontragent || ''))}</td><td class="muted">${esc(x.voen)}</td><td class="n">${SN.get(x.id) || 0}</td><td class="n">${fmt(x.esas, 2)}</td><td class="n">${fmt(x.edv, 2)}</td><td class="n"><b>${fmt(x.yekun, 2)}</b></td><td>${stB(x)}</td></tr>`).join('')}</tbody></table></div>
    <p class="muted" style="font-size:12.5px">Seriya, nömrə və status gedən qaimələr portaldan idxal edildikdən sonra əks olunur.</p>`
    : `<div class="card empty" style="padding:40px 20px"><div style="font-size:17px;font-weight:600;margin-bottom:6px">Hələ qaimə yazılmayıb</div><div class="muted">Yeni qaimə-faktura tərtib etmək üçün "Yeni qaimə" düyməsini seçin.</div></div>`;
  $$('[data-yq]').forEach(tr => tr.onclick = e => { if (e.target.closest('.cb')) return; location.hash = '#/yaz/' + tr.dataset.yq; });
  const sec = () => $$('[data-ys]').filter(c => c.checked).map(c => +c.dataset.ys);
  const yenile = () => { const n = sec().length; if ($('#ypak')) { $('#ypak').disabled = !n; $('#ypak').innerHTML = `${ico('down')}${n ? `Paketlə (${n})` : 'Paketlə'}`; } if ($('#ysilS')) { $('#ysilS').style.display = n ? '' : 'none'; $('#ysilS').textContent = `Sil (${n})`; } };
  if ($('#ysilS')) $('#ysilS').onclick = async () => {
    const ids = sec(), X = L.filter(x => ids.includes(x.id)), kilidli = X.filter(x => { const t = QM.get(x.qaime_id); return t && !t.yazilib; }), silinen = X.filter(x => !kilidli.includes(x));
    if (!silinen.length) return toast('Seçilmiş qaimələr portalda qeydiyyatdan keçib və silinə bilməz', 6000);
    if (!await tesdiq(`${silinen.length} qaimə silinsin? Gedən qaimələrdən də silinəcək.${kilidli.length ? ` (${kilidli.length} qaimə portalda qeydiyyatdan keçdiyi üçün silinməyəcək)` : ''}`)) return;
    try {
      const qid = silinen.map(x => x.qaime_id).filter(id => id && QM.get(id) && QM.get(id).yazilib);
      await q(sb.from('yazilan_qaimeler').delete().in('id', silinen.map(x => x.id)));
      if (qid.length) await q(sb.from('qaimeler').delete().in('id', qid).eq('yazilib', true));
      toast(`${silinen.length} qaimə silindi`); refresh();
    } catch (er) { fail(er); }
  };
  $$('[data-ys]').forEach(c => c.onchange = yenile);
  if ($('#yhep')) $('#yhep').onchange = e => { $$('[data-ys]').forEach(c => { if (c.closest('tr').style.display !== 'none') c.checked = e.target.checked; }); yenile(); };
  if ($('#ypak')) $('#ypak').onclick = async () => { const ids = sec(); if (ids.length && await qaimePaketi(ids)) refresh(); };
}

/* ---------- Qaimə yaz: forma ---------- */
async function qaimeYazForm(id) {
  const w = canWrite();
  const [x, st0, kat, ktg] = await Promise.all([id ? q(sb.from('yazilan_qaimeler').select('*').eq('id', id).maybeSingle()) : null, id ? all(() => sb.from('yazilan_setirler').select('*').eq('yq_id', id).order('sira').order('id')) : [],
    all(() => sb.from('mal_kataloq').select('*').eq('aktiv', true).order('ad')), all(() => sb.from('kontragentler').select('voen,ad').order('ad'))]);
  if (id && !x) { toast('Qaimə tapılmadı'); location.hash = '#/yaz'; return; }
  await kodlarYukle().catch(() => null);
  const bq = x && x.qaime_id ? await q(sb.from('qaimeler').select('id,seriya,nomre,yazilib,status').eq('id', x.qaime_id).maybeSingle()) : null;
  const kilid = !!(bq && !bq.yazilib), oxu = !w || kilid;
  shell('yaz', x ? `Qaimə — ${esc(qisaAd(x.kontragent || x.voen))}` : 'Yeni qaimə', x ? `${fd(x.tarix)} · ${x.status}` : 'Malların təqdim edilməsi barədə elektron qaimə-faktura', `<button class="btn" id="qgeri">← Siyahı</button>`);
  $('#qgeri').onclick = () => { location.hash = '#/yaz'; };
  const K = new Map(kat.map(m => [azLow(m.ad), m]));
  let S_ = st0.map(s => ({ ...s })); if (!S_.length && !oxu) S_.push({ ad: '', kod: '', olcu: 'ədəd', miqdar: '', qiymet: '', edv: '18', aksiz: 0 });
  $('#page').innerHTML = `${kilid ? '<div class="banner b-amber-bg" style="margin-bottom:12px">Bu qaimə-faktura e-taxes.gov.az portalında qeydiyyatdan keçib və dəyişdirilə bilməz. Düzəliş üçün portalda düzəliş qaiməsi tərtib edin.</div>' : ''}
    <form id="yqf" class="card" style="padding:16px 18px;margin-bottom:14px"><div class="row3">
      <div class="field"><label class="f">Alıcının VÖEN-i</label><input class="in" name="voen" value="${esc(x ? x.voen : '')}" required maxlength="10" inputmode="numeric" list="ktgl" ${oxu ? 'disabled' : ''}><datalist id="ktgl">${ktg.filter(k => k.voen).map(k => `<option value="${esc(k.voen)}">${esc(qisaAd(k.ad || ''))}</option>`).join('')}</datalist></div>
      <div class="field" style="grid-column:span 2"><label class="f">Alıcının adı</label><input class="in" name="kontragent" value="${esc(x ? x.kontragent || '' : '')}" ${oxu ? 'disabled' : ''}></div></div>
    <div class="row3"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="tarix" value="${x ? x.tarix : today()}" ${oxu ? 'disabled' : ''}></div>
      <div class="field" style="grid-column:span 2"><label class="f">Əsas qeyd <span class="muted" style="font-weight:400">(paket üçün vacibdir)</span></label><input class="in" name="qeyd" value="${esc(x ? x.qeyd || '' : '')}" placeholder="məs. 01.11.2026 tarixli №1 saylı müqaviləyə əsasən" ${oxu ? 'disabled' : ''}></div></div>
    <details ${x && (x.qeyd2 || x.obyekt_ad || x.obyekt_kod) ? 'open' : ''}><summary class="muted" style="cursor:pointer;font-size:13px">Əlavə qeyd, obyekt</summary><div class="row3" style="margin-top:8px">
      <div class="field"><label class="f">Əlavə qeyd</label><input class="in" name="qeyd2" value="${esc(x ? x.qeyd2 || '' : '')}" ${oxu ? 'disabled' : ''}></div>
      <div class="field"><label class="f">Obyektin adı</label><input class="in" name="obyekt_ad" value="${esc(x ? x.obyekt_ad || '' : '')}" ${oxu ? 'disabled' : ''}></div>
      <div class="field"><label class="f">Obyektin kodu</label><input class="in" name="obyekt_kod" value="${esc(x ? x.obyekt_kod || '' : '')}" ${oxu ? 'disabled' : ''}></div></div></details></form>
    <div class="ust-filtr no-print">${oxu ? '' : `<button class="btn" id="ysetir">${ico('plus')}Sətir</button><button class="btn" id="yexcel">${ico('up')}İdxal</button><button class="btn" id="ynum">${ico('down')}Şablon</button>`}<span class="muted" id="ysay" style="font-size:13px"></span></div>
    <div class="tbl-wrap"><table class="t yaz-t" data-flt="0"><thead><tr><th>№</th><th style="min-width:230px">Mal / xidmət</th><th>Mal kodu</th><th>Ölçü</th><th title="GTIN — spirtli içkilər və pivə üçün vacibdir">Barkod (GTIN)</th><th class="n">Miqdar</th><th class="n">Qiymət</th><th>ƏDV</th><th class="n">Cəmi</th><th class="n">ƏDV məbləği</th><th class="n">Yekun</th>${oxu ? '' : '<th></th>'}</tr></thead><tbody id="ytb"></tbody><tfoot id="ytf"></tfoot></table></div>
    <datalist id="katl">${kat.map(m => `<option value="${esc(m.ad)}">`).join('')}</datalist>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">${x && w && !kilid ? '<button class="btn danger" id="ysil">Qaiməni sil</button>' : ''}<span style="flex:1"></span>
      ${oxu ? '' : `<button class="btn" id="ysax">Yadda saxla</button><button class="btn primary" id="ypaket">${ico('down')}Saxla və paketlə</button>`}${x && oxu ? `<button class="btn" id="ypaket2">${ico('down')}Paket</button>` : ''}</div>`;
  const f = $('#yqf'), tb = $('#ytb'), tf = $('#ytf');
  if (!oxu) f.voen.oninput = () => { const v = f.voen.value.replace(/\D/g, ''); const k = ktg.find(z => z.voen === v); if (k && !f.kontragent.value) f.kontragent.value = k.ad || ''; };
  const sat = (s, i) => { const h = setirHesab(s); return `<tr data-i="${i}"><td class="muted">${i + 1}</td>
      <td>${oxu ? esc(s.ad) : `<input class="in sm" data-k="ad" list="katl" value="${esc(s.ad)}" placeholder="Malın adını yazın və ya seçin">`}</td>
      <td class="nw">${oxu ? esc(s.kod || '') : `<input class="in sm${s.kod && kodSehv(s) ? ' xeta' : ''}" data-k="kod" value="${esc(s.kod || '')}" style="width:104px" inputmode="numeric" maxlength="10" title="${s.kod && kodSehv(s) ? 'Bu kod e-qaimə mal kodları siyahısında yoxdur' : 'Mal kodu (10 rəqəm)'}"><button type="button" class="btn sm" data-kt="${i}" title="Kodu adla tap" style="padding:4px 6px;margin-left:2px">🔍</button>`}</td>
      <td>${oxu ? esc(s.olcu) : `<input class="in sm" data-k="olcu" value="${esc(s.olcu || 'ədəd')}" style="width:58px">`}</td>
      <td>${oxu ? esc(s.barkod || '') : `<input class="in sm${barkodXeta(s) ? ' xeta' : ''}" data-k="barkod" value="${esc(s.barkod || '')}" style="width:118px" placeholder="${UNIKAL_RE.test(malKodu(s.kod)) ? 'vacibdir' : ''}" title="Barkod (GTIN, unikal ID) — spirtli içkilər və pivə üçün vacibdir">`}</td>
      <td class="n">${oxu ? h.qS : `<input class="in sm n" data-k="miqdar" value="${esc(s.miqdar === '' ? '' : deqiq(s.miqdar, 6))}" style="width:70px" inputmode="decimal">`}</td>
      <td class="n">${oxu ? h.pS : `<input class="in sm n" data-k="qiymet" value="${esc(s.qiymet === '' ? '' : deqiq(s.qiymet))}" style="width:84px" inputmode="decimal">`}</td>
      <td>${oxu ? (EDV_AD[s.edv] || 'Qarışıq') : `<select class="in sm" data-k="edv" title="${s.edv === 'qarisiq' ? esc(`Qarışıq: ƏDV-yə cəlb ${s.celb || 0}, cəlb edilməyən ${s.celbsiz || 0}, azad ${s.azad || 0}, 0% ${s.sifir || 0}`) : 'ƏDV növü'}">${[['18', '18%'], ['0', '0%'], ['azad', 'Azad'], ['celbsiz', 'Cəlb edilməyən'], ...(s.edv === 'qarisiq' ? [['qarisiq', 'Qarışıq']] : [])].map(([k, t]) => `<option value="${k}" ${s.edv === k ? 'selected' : ''}>${t}</option>`).join('')}</select>`}</td>
      <td class="n" data-c="c9">${fmt(D4.ed(h.c9), 2)}</td><td class="n" data-c="c14">${fmt(D4.ed(h.c14), 2)}</td><td class="n" data-c="c16"><b>${fmt(D4.ed(h.c16), 2)}</b></td>
      ${oxu ? '' : `<td><button type="button" class="btn sm danger" data-x="${i}" title="Sətri sil">×</button></td>`}</tr>`; };
  const cem = () => {
    const T = qaimeYekun(S_.filter(s => s.ad)), k2 = v => fmt(+D4.k2(v), 2);
    tf.innerHTML = `<tr><td></td><td colspan="6"><b>Cəmi ${S_.filter(s => s.ad).length} sətir</b>${T.c11 || T.c12 || T.c13 ? `<div class="cell-sub">${T.c11 ? 'cəlb edilməyən ' + k2(T.c11) + ' · ' : ''}${T.c12 ? 'azad ' + k2(T.c12) + ' · ' : ''}${T.c13 ? '0% ' + k2(T.c13) : ''}</div>` : ''}</td><td class="n"><b>${k2(T.c9)}</b></td><td class="n"><b>${k2(T.c14)}</b></td><td class="n"><b>${k2(T.c16)}</b></td>${oxu ? '' : '<td></td>'}</tr>`;
    $('#ysay').textContent = `ƏDV-yə cəlb edilən: ${k2(T.c10)} ₼ · ƏDV: ${k2(T.c14)} ₼ · Yekun: ${k2(T.c16)} ₼`;
    return T;
  };
  const ciz = () => { tb.innerHTML = S_.map(sat).join(''); cem(); bagla(); };
  const setirYenile = tr => { const i = +tr.dataset.i, h = setirHesab(S_[i]); $('[data-c=c9]', tr).textContent = fmt(D4.ed(h.c9), 2); $('[data-c=c14]', tr).textContent = fmt(D4.ed(h.c14), 2); $('[data-c=c16]', tr).innerHTML = `<b>${fmt(D4.ed(h.c16), 2)}</b>`; cem(); };
  const bagla = () => {
    if (oxu) return;
    $$('[data-k]', tb).forEach(inp => {
      const tr = inp.closest('tr'), i = +tr.dataset.i, k = inp.dataset.k;
      inp.oninput = inp.onchange = () => {
        S_[i][k] = inp.value;
        if (k === 'ad') { const m = K.get(azLow(inp.value.trim())); if (m && (inp.dataset.son !== m.ad)) { inp.dataset.son = m.ad; Object.assign(S_[i], { mal_id: m.id, kod: m.kod || '', olcu: m.olcu, qiymet: String(m.qiymet), edv: m.edv, aksiz: num(m.aksiz), barkod: m.barkod }); const fo = document.activeElement === inp; tr.outerHTML = sat(S_[i], i); bagla(); cem(); if (fo) { const n = $(`tr[data-i="${i}"] [data-k=miqdar]`, tb); if (n) n.focus(); } return; } }
        if (k === 'kod') { const kd = $('[data-k=kod]', tr), xs = malKodu(S_[i].kod).length >= 10 && kodSehv(S_[i]); kd.classList.toggle('xeta', xs); kd.title = xs ? 'Bu kod e-qaimə mal kodları siyahısında yoxdur' : 'Mal kodu (10 rəqəm)'; }
        if (k === 'kod' || k === 'barkod') { const b = $('[data-k=barkod]', tr); if (b) { b.classList.toggle('xeta', barkodXeta(S_[i])); b.title = gtinSehv(S_[i]) ? 'GTIN səhvdir — rəqəmləri yoxlayın' : 'Barkod (GTIN, unikal ID)'; b.placeholder = UNIKAL_RE.test(malKodu(S_[i].kod)) ? 'vacibdir' : ''; } }
        setirYenile(tr);
      };
      if (k === 'qiymet' || k === 'miqdar') inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); if (i === S_.length - 1) { $('#ysetir').click(); } else { const n = $(`tr[data-i="${i + 1}"] [data-k=ad]`, tb); if (n) n.focus(); } } };
    });
    $$('[data-x]', tb).forEach(b => b.onclick = () => { S_.splice(+b.dataset.x, 1); ciz(); });
    $$('[data-kt]', tb).forEach(b => b.onclick = () => { const i = +b.dataset.kt; kodAxtar((k, u) => { S_[i].kod = k; if (u && (!S_[i].olcu || S_[i].olcu === 'ədəd')) S_[i].olcu = vahidAd(u); const tr = $(`tr[data-i="${i}"]`, tb); tr.outerHTML = sat(S_[i], i); bagla(); cem(); }); });
  };
  ciz();
  if (!oxu) {
    $('#ysetir').onclick = () => { S_.push({ ad: '', kod: '', olcu: 'ədəd', miqdar: '', qiymet: '', edv: '18', aksiz: 0 }); ciz(); const n = $(`tr[data-i="${S_.length - 1}"] [data-k=ad]`, tb); if (n) n.focus(); };
    $('#ynum').onclick = numuneFayl;
    $('#yexcel').onclick = async () => {
      const fl = await excelSec(); if (!fl) return;
      try { const R = await faylSetirleri(fl, K), yeni = R.setirler; if (!yeni.length) return toast('Faylda mal sətri tapılmadı — "Mal adı" və "Miqdar" sütunları olmalıdır (nümunə fayla baxın)', 7000);
        S_ = S_.filter(s => s.ad).concat(yeni); ciz();
        const yox = yeni.filter(s => !K.has(azLow(s.ad)) && D4.al(s.qiymet) > 0n);
        toast(`${yeni.length} sətir əlavə olundu${R.qiymetsiz && R.qiymetsiz.length ? ` · ${R.qiymetsiz.length} sətirdə qiymət göstərilməyib, cədvəldə daxil edin` : ''}`, 6000);
        if (yox.length && w && await tesdiq(`${yox.length} mal kataloqda yoxdur. Kataloqa da əlavə edilsin? (sonrakı qaimələrdə seçmək üçün)`, { ok: 'Bəli, əlavə et', danger: false })) { const [a] = await katalogaYaz(yox); toast(`${a} mal kataloqa əlavə olundu`); }
      } catch (er) { fail(er); }
    };
    const saxla = async paket => {
      if (!f.reportValidity()) return null;
      if (paket && !f.qeyd.value.trim()) { toast('"Əsas qeyd" xanası doldurulmayıb. Qeydsiz qaimə paketə daxil edilə bilməz', 5000); f.qeyd.focus(); return null; }
      const voen = f.voen.value.replace(/\D/g, ''); if (voen.length !== 10) { toast('Alıcının VÖEN-i 10 rəqəm olmalıdır'); f.voen.focus(); return null; }
      const L = S_.filter(s => String(s.ad).trim());
      if (!L.length) { toast('Ən azı bir mal sətri yazın'); return null; }
      const pis = L.findIndex(s => D4.al(s.miqdar) <= 0n || D4.al(s.qiymet) < 0n); if (pis >= 0) { toast(`${pis + 1}-ci sətirdə miqdar və ya qiymət düzgün deyil`); return null; }
      const sehv = L.map((s, i) => gtinSehv(s) ? i + 1 : 0).filter(Boolean);
      if (sehv.length) { if (paket) { toast(`${sehv.length} sətirdə barkod (GTIN) səhvdir — rəqəmləri yoxlayın. Sətirlər: ${sehv.slice(0, 8).join(', ')}${sehv.length > 8 ? '…' : ''}`, 8000); return null; } toast(`Diqqət: ${sehv.length} sətirdə barkod (GTIN) səhvdir`, 6000); }
      const ids = L.map((s, i) => unikalLazim(s) ? i + 1 : 0).filter(Boolean);
      if (ids.length) { if (paket) { toast(`${ids.length} sətirdə barkod (GTIN) yazılmayıb — bu mal kodları üçün GTIN vacibdir, portal bu qaiməni qəbul etməyəcək. Sətirlər: ${ids.slice(0, 8).join(', ')}${ids.length > 8 ? '…' : ''}`, 8000); return null; } toast(`Diqqət: ${ids.length} sətirdə barkod (GTIN) yoxdur — paketləmədən əvvəl yazın`, 6000); }
      const kodsuz = L.map((s, i) => kodSehv(s) ? i + 1 : 0).filter(Boolean);
      if (kodsuz.length) { const m_ = `${kodsuz.length} sətirdə mal kodu boşdur və ya e-qaimə mal kodları siyahısında yoxdur. Sətirlər: ${kodsuz.slice(0, 10).join(', ')}${kodsuz.length > 10 ? '…' : ''}`;
        if (paket) { toast(m_ + '. Qaimə paketə daxil edilə bilməz', 9000); return null; } if (!await tesdiq(m_ + '. Belə qaimə paketlənməyəcək. Yenə də yadda saxlansın?', { ok: 'Bəli, saxla', danger: false })) return null; }
      const T = qaimeYekun(L), h = { voen, kontragent: f.kontragent.value.trim() || null, tarix: f.tarix.value, qeyd: f.qeyd.value.trim() || null, qeyd2: f.qeyd2.value.trim() || null, obyekt_ad: f.obyekt_ad.value.trim() || null, obyekt_kod: f.obyekt_kod.value.trim() || null,
        esas: +D4.k2(T.c10), edv: +D4.k2(T.c14), edvsiz: +D4.k2(T.c11 + T.c12 + T.c13), yekun: +D4.k2(T.c16) };
      const r = x ? await q(sb.from('yazilan_qaimeler').update(h).eq('id', x.id).select().single()) : await q(sb.from('yazilan_qaimeler').insert(h).select().single());
      if (x) await q(sb.from('yazilan_setirler').delete().eq('yq_id', x.id));
      for (const hh of hisse(L.map((s, i) => ({ yq_id: r.id, sira: i, mal_id: s.mal_id || null, kod: malKodu(s.kod) || null, ad: String(s.ad).trim(), olcu: s.olcu || 'ədəd', miqdar: deqiq(s.miqdar, 6), qiymet: deqiq(s.qiymet) || '0', edv: s.edv || '18', aksiz: num(s.aksiz) || 0, barkod: s.barkod || null,
        ...(s.edv === 'qarisiq' ? { celb: deqiq(s.celb, 4) || '0', celbsiz: deqiq(s.celbsiz, 4) || '0', azad: deqiq(s.azad, 4) || '0', sifir: deqiq(s.sifir, 4) || '0' } : { celb: null, celbsiz: null, azad: null, sifir: null }) })), 300))
        await q(sb.from('yazilan_setirler').insert(hh));
      await kontragentSaxla([{ voen, ad: h.kontragent }]).catch(() => 0);
      // Gedən qaimələrdə görünsün (e-taxes faylı yüklənəndə seriya-nömrə ilə yenilənəcək)
      const g = { voen, kontragent: h.kontragent, tarix: h.tarix, esas: h.esas, edv: h.edv, edvsiz: h.edvsiz, qeyd: h.qeyd };
      if (bq && bq.yazilib) await q(sb.from('qaimeler').update(g).eq('id', bq.id));
      else if (!bq) { const nq = await q(sb.from('qaimeler').insert({ ...g, istiqamet: 'geden', status: 'Saytda yazılıb', yazilib: true }).select('id').single()); await q(sb.from('yazilan_qaimeler').update({ qaime_id: nq.id }).eq('id', r.id)); r.qaime_id = nq.id; }
      return r;
    };
    $('#ysax').onclick = async () => { $('#ysax').disabled = true; try { const r = await saxla(false); if (r) { toast('Qaimə yadda saxlanıldı'); location.hash = '#/yaz/' + r.id; } } catch (er) { fail(er); } $('#ysax').disabled = false; };
    $('#ypaket').onclick = async () => { $('#ypaket').disabled = true; try { const r = await saxla(true); if (r && await qaimePaketi([r.id])) location.hash = '#/yaz'; } catch (er) { fail(er); } $('#ypaket').disabled = false; };
  }
  if ($('#ypaket2')) $('#ypaket2').onclick = () => qaimePaketi([x.id]);
  if ($('#ysil')) $('#ysil').onclick = async () => { if (!await tesdiq('Bu qaimə silinsin? Gedən qaimələrdən də silinəcək.')) return; try { await q(sb.from('yazilan_qaimeler').delete().eq('id', x.id)); if (bq && bq.yazilib) await q(sb.from('qaimeler').delete().eq('id', bq.id)); toast('Silindi'); location.hash = '#/yaz'; } catch (er) { fail(er); } };
}
async function pageFirmalar() {
  const bas = 'Şirkətlər';
  shell('firmalar', bas, '', `<input class="in" id="fax" placeholder="Axtar: şirkət adı" style="width:200px">
    <button class="btn" id="fheyet" style="display:none">${ico('users')}İstifadəçilər</button><button class="btn" id="fqos">${ico('users')}Kodla qoşul</button><button class="btn primary" id="fyeni">${ico('plus')}Yeni şirkət</button>`);
  $('#fyeni').onclick = firmaYeniModal; $('#fqos').onclick = firmaQosulModal;
  const list = await q(sb.rpc('firmalarim'));
  if (list.some(x => x.rol === 'admin')) { $('#fheyet').style.display = ''; $('#fheyet').onclick = () => { location.hash = '#/heyet'; }; }
  S.firmalar = list.map(x => ({ id: x.id, ad: x.ad, rol: x.rol })).sort((a, b) => a.ad.localeCompare(b.ad, 'az'));
  if (list.length > 1 || S.muhasibHesab) S.coxFirma = true;
  const rolAd = VEZIFE_AD;
  const abune = x => { const g = gunFerqi(x.abune_bitir);
    return x.dayandirilib ? '<span class="badge b-red">Dayandırılıb</span>' : g < 0 ? '<span class="badge b-red">Abunə bitib</span>'
      : g <= 7 ? `<span class="badge b-amber">Abunə: ${g} gün qalıb</span>` : `<span class="badge b-gray">Abunə: ${fd(x.abune_bitir)}</span>`; };
  const kart = x => x.rol === 'gozleyir' ? `<div class="firma-kart" style="opacity:.75;cursor:default" data-ad="${esc(azLow(x.ad))}"><div class="fk-bas"><div><b>${esc(x.ad)}</b><div class="cell-sub">${esc(saheAd(x.sahe))}</div></div><span class="badge b-amber">Təsdiq gözləyir</span></div>
    <div class="muted" style="font-size:13px;padding:10px 0">Sorğu göndərilib. Admin təsdiqləyəndən sonra açılacaq.</div></div>`
  : `<div class="firma-kart ${x.secili ? 'cari' : ''}" data-f="${x.id}" data-ad="${esc(azLow(x.ad))}">
    <div class="fk-bas"><div><b>${esc(x.ad)}</b><div class="cell-sub">${esc(saheAd(x.sahe))} · ${rolAd[x.rol] || esc(x.rol)}</div></div>${x.secili ? '<span class="badge b-green">Açıqdır</span>' : ''}</div>
    ${x.sahe === 'muhasibat' ? `<div class="fk-say"><div><span>Bu ay qaimə</span><b>${fmt(x.q_say)}</b></div><div><span>Təchizatçılara borc</span><b class="${num(x.kreditor) ? 'neg' : ''}">${man(x.kreditor)}</b></div>
      <div><span>Alıcıların borcu</span><b>${man(x.debitor)}</b></div><div><span></span><b></b></div></div>`
    : `<div class="fk-say"><div><span>Müştəri</span><b>${fmt(x.musteri)}</b></div><div><span>Qalıq borc</span><b>${man(x.borc)}</b></div>
      <div><span>Gecikən</span><b class="${num(x.gecikan) ? 'neg' : ''}">${fmt(x.gecikan)} nəfər · ${man(x.gecikmis_borc)}</b></div><div><span>Bu ay yığılıb</span><b>${man(x.bu_ay)}</b></div></div>`}
    <div class="fk-alt">${abune(x)}<span class="btn sm ${x.secili ? '' : 'primary'}">${x.secili ? 'Davam et' : 'Aç'} →</span></div></div>`;
  const cem = k => list.reduce((a, x) => a + num(x[k]), 0);
  $('.topbar .sub').textContent = list.length ? `${list.length} şirkət` : '';
  if (!list.length && (BREND || S.muhasibHesab)) return muhitSecimi();
  $('#page').innerHTML = list.length ? `
    <div class="firma-grid">${list.map(kart).join('')}</div>`
    : `<div class="card empty" style="padding:40px 20px"><div style="font-size:17px;font-weight:600;margin-bottom:6px">Hələ şirkətiniz yoxdur</div>
       <div class="muted" style="margin-bottom:14px">"Yeni şirkət" ilə öz şirkətinizi yaradın (${esc(S.sistem.sinaq_gun || '14')} gün pulsuz, sonra abunə). Başqa şirkətdə işləyirsinizsə, onun verdiyi dəvət kodu ilə qoşulma sorğusu göndərin.</div>
       <button class="btn primary" id="fyeni2">${ico('plus')}Yeni şirkət</button> <button class="btn" id="fqos2">Kodla qoşul</button></div>`;
  if ($('#fyeni2')) { $('#fyeni2').onclick = firmaYeniModal; $('#fqos2').onclick = firmaQosulModal; }
  $$('[data-f]').forEach(d => d.onclick = () => firmaSec(+d.dataset.f));
  $('#fax').oninput = e => { const t = azLow(e.target.value); $$('.firma-kart').forEach(d => d.style.display = !t || d.dataset.ad.includes(t) ? '' : 'none'); };
}
// İş mühiti: şirkət sahibi (öz şirkəti) və ya mühasibatlıq xidməti (müştəri şirkətləri) — ilk girişdə
const muhitAcar = () => 'ledgera_muhit_' + (S.user && S.user.id);
const muhitAl = () => { try { return localStorage.getItem(muhitAcar()) || ''; } catch (_) { return ''; } };
function muhitSecimi() {
  const ad = String(S.ad || '').split(/[\s@]/)[0];
  $('.topbar .sub').textContent = ''; if ($('#fax')) $('#fax').style.display = 'none';
  $('#page').innerHTML = `<div class="muhit"><h2>Xoş gəlmisiniz${ad ? ', ' + esc(ad) : ''}!</h2><p class="muted">İş mühitinizi seçin</p>
    <div class="muhit-kart">${[['sahib', 'bina', 'Şirkət sahibi', 'Öz şirkətimin uçotunu aparıram'], ['muhasib', 'doc', 'Mühasibatlıq xidməti', 'Müştəri şirkətlərinin uçotunu aparıram']].map(([k, i, t, d]) =>
      `<button type="button" data-mh="${k}" class="${muhitAl() === k ? 'on' : ''}"><span class="mh-ico">${ico(i)}</span><b>${t}</b><small>${d}</small></button>`).join('')}</div>
    <div class="muhit-alt"><a href="#" id="mhkod">Dəvət kodum var</a></div></div>`;
  $$('[data-mh]').forEach(b => b.onclick = () => { try { localStorage.setItem(muhitAcar(), b.dataset.mh); } catch (_) {} firmaYeniModal(b.dataset.mh === 'sahib' ? 'oz' : 'musteri'); });
  $('#mhkod').onclick = e => { e.preventDefault(); firmaQosulModal(); };
}
function firmaYeniModal(tip) {
  if (typeof tip !== 'string') tip = muhitAl() === 'sahib' ? 'oz' : 'musteri';
  const sinaq = S.sistem.sinaq_gun || '14', qiy = S.sistem.qiymet || '';
  const m = modal('Yeni şirkət', `<form id="nf">
    ${BREND ? `<div class="seg" id="ntip" style="display:flex;margin-bottom:16px">${[['oz', 'Öz şirkətim'], ['musteri', 'Müştəri şirkəti']].map(([k, t]) => `<button type="button" data-tp="${k}" class="${tip === k ? 'on' : ''}" style="flex:1">${t}</button>`).join('')}</div>` : ''}
    <div class="field"><label class="f">Şirkətin adı *</label><input class="in" name="ad" required placeholder="məs. Araz Trade MMC"></div>
    <div class="row2"><div class="field" ${BREND ? 'style="display:none"' : ''}><label class="f">Fəaliyyət sahəsi *</label><select class="in" name="sahe">${saheOpt(BREND || S.muhasibHesab ? 'muhasibat' : ((S.magaza && S.magaza.sahe) || 'mebel'))}</select></div>
      ${BREND ? `<div class="field"><label class="f">VÖEN</label><input class="in" name="voen" inputmode="numeric" maxlength="10" placeholder="10 rəqəm"></div>` : ''}
      <div class="field"><label class="f">Hüquqi forma</label><select class="in" name="hf"><option value="">—</option><option>Hüquqi şəxs</option><option>Fərdi sahibkar</option></select></div></div>
    <div class="row2">${BREND ? '' : `<div class="field"><label class="f">VÖEN</label><input class="in" name="voen" inputmode="numeric" maxlength="10" placeholder="10 rəqəm"></div>`}
      <div class="field"><label class="f">Telefon</label><input class="in" name="tel" type="tel" placeholder="050 000 00 00"></div>
      ${BREND ? '<div class="field"><label class="f">Direktor (rəhbər)</label><input class="in" name="dir" placeholder="Ad Soyad"></div>' : ''}</div>
    ${BREND ? '' : '<div class="row2"><div class="field"><label class="f">Direktor (rəhbər)</label><input class="in" name="dir" placeholder="Ad Soyad"></div>'}
      <div class="field"><label class="f">Ünvan</label><input class="in" name="unvan"></div>${BREND ? '' : '</div>'}
    <div class="muted" style="font-size:12.5px;margin-top:4px">İlk ${esc(sinaq)} gün pulsuz${qiy ? `, sonra ${esc(qiy)}` : ''}. Siz bu şirkətin admini olacaqsınız.</div></form>`,
    `<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yarat</button>`, true);
  const f = $('#nf', m); setTimeout(() => f.ad.focus(), 50);
  $$('[data-tp]', m).forEach(b => b.onclick = () => { tip = b.dataset.tp; $$('[data-tp]', m).forEach(x => x.classList.toggle('on', x === b)); });
  // VÖEN-in son rəqəmi: 1 — hüquqi şəxs, 2 — fərdi sahibkar
  f.voen.oninput = () => { const v = f.voen.value.replace(/\D/g, ''); if (v.length === 10 && !f.hf.dataset.el) f.hf.value = v[9] === '2' ? 'Fərdi sahibkar' : 'Hüquqi şəxs'; };
  f.hf.onchange = () => { f.hf.dataset.el = '1'; };
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const voen = f.voen.value.replace(/\D/g, '');
    if (voen && voen.length !== 10) return toast('VÖEN 10 rəqəmdən ibarət olmalıdır');
    $('#ok', m).disabled = true;
    try {
      const id = await q(sb.rpc('firma_yarat', { ad: f.ad.value.trim(), telefon: f.tel.value.trim() || null, sahe: f.sahe.value }));
      // yeni şirkət seçili olur — rekvizitləri onun ayarlarına yaz
      const R = { firma_adi: f.ad.value.trim(), firma_voen: voen, firma_telefon: f.tel.value.trim(), firma_unvan: f.unvan.value.trim(), direktor: f.dir.value.trim(), huquqi_forma: f.hf.value, ...(BREND ? { sirket_tipi: tip } : {}) };
      const yaz = Object.entries(R).filter(([, v]) => v);
      for (const [k, v] of yaz) { const r = await q(sb.from('ayarlar').update({ deyer: v }).eq('magaza_id', id).eq('acar', k).select('acar')); if (!r.length) await q(sb.from('ayarlar').insert({ magaza_id: id, acar: k, deyer: v })); }
      closeModal(); toast('Şirkət yaradıldı'); S.magaza = null; await firmaSec(id);
    } catch (er) { fail(er); $('#ok', m).disabled = false; }
  };
}
function firmaQosulModal() {
  const m = modal('Dəvət kodu ilə qoşul', `<form id="qf">
    <p class="muted" style="font-size:13px;margin-top:0">Kodu şirkətin admini verir. Admin təsdiqləyəndən sonra şirkət burada açılacaq.</p>
    <div class="field"><label class="f">Dəvət kodu</label><input class="in" name="kod" maxlength="6" required style="text-transform:uppercase;letter-spacing:3px;font-weight:600" placeholder="ABC123"></div></form>`,
    `<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Qoşul</button>`);
  const f = $('#qf', m); setTimeout(() => f.kod.focus(), 50);
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    try { const ad = await q(sb.rpc('firma_qosul', { kod: f.kod.value.trim().toUpperCase() }));
      closeModal(); toast(`"${ad}" şirkətinə qoşulma sorğusu göndərildi — təsdiqlənəndən sonra açılacaq`, 5000); pageFirmalar().catch(fail);
    } catch (er) { fail(er); }
  };
}

/* =====================================================================
   YIĞIM SİYAHISI — kuryer / pul yığan üçün: kimdən, nə qədər, hansı ünvanda
   ===================================================================== */
async function pageYigim(params) {
  const nov = params.get('n') || 'bugun';
  const odeyer = canWrite() || S.rol === 'kuryer';
  shell('yigim', 'Yığım siyahısı', fd(today()), `<div class="seg" id="yn">${[['bugun', 'Bu günə qədər'], ['hefte', 'Bu həftə'], ['hamisi', 'Bütün borclular']].map(([k, t]) => `<button data-n="${k}" class="${nov === k ? 'on' : ''}">${t}</button>`).join('')}</div>`);
  $$('#yn button').forEach(b => b.onclick = () => location.hash = '#/yigim?n=' + b.dataset.n);
  const [qr, mus] = await Promise.all([
    all(() => sb.from('v_qrafik').select('id,musteri_id,novbeti_tarix,novbeti_mebleg,gecikmis,qaliq').gt('qaliq', 0).order('id')),
    all(() => sb.from('v_musteriler').select('id,ad,unvan,telefon,qaliq,gecikme_gun').gt('qaliq', 0).order('id')),
  ]);
  const sat = await all(() => sb.from('v_satislar').select('id,satis_no,musteri_id,mal,qaliq,tarix').gt('qaliq', 0).order('id'));
  const hed = nov === 'hefte' ? iso(new Date(Date.now() + 7 * 864e5)) : today();
  const M = new Map(mus.map(x => [x.id, Object.assign({}, x, { gozlenen: 0, satislar: [] })]));
  qr.forEach(r => { if (!r.novbeti_tarix) return; const m = M.get(r.musteri_id); if (!m) return;
    if (nov === 'hamisi' || r.novbeti_tarix <= hed) { m.gozlenen += Math.max(num(r.gecikmis), num(r.novbeti_mebleg)); m.tarix = !m.tarix || r.novbeti_tarix < m.tarix ? r.novbeti_tarix : m.tarix; } });
  sat.forEach(x => { const m = M.get(x.musteri_id); if (m) m.satislar.push(x); });
  let list = [...M.values()].filter(m => nov === 'hamisi' || m.gozlenen > 0 || (m.gecikme_gun > 0 && !qr.some(r => r.musteri_id === m.id && r.novbeti_tarix)));
  list.sort((a, b) => azLow(a.unvan || 'zzz').localeCompare(azLow(b.unvan || 'zzz'), 'az') || (b.gozlenen - a.gozlenen));
  const cem = list.reduce((a, m) => a + (m.gozlenen || 0), 0);
  $('.topbar .sub').textContent = `${fd(today())} · ${list.length} müştəri · gözlənilən ${man(cem)}`;
  $('#page').innerHTML = list.length ? `<div class="yigim">${list.map(m => `<div class="card yg" data-m="${m.id}">
      <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
        <div><div class="cell-main" style="font-size:15.5px">${esc(m.ad)}</div><div class="muted" style="font-size:13px">${esc(m.unvan || 'ünvan yoxdur')}</div></div>
        <div style="text-align:right"><div style="font-size:18px;font-weight:700">${man(m.gozlenen || m.qaliq)}</div><div class="muted" style="font-size:12px">${m.gozlenen ? 'qalıq ' + man(m.qaliq) : 'ümumi borc'}</div></div></div>
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
        ${m.telefon ? `<a class="btn sm" href="tel:${esc(m.telefon.replace(/\s/g, ''))}">📞 ${esc(m.telefon)}</a>` : ''}
        ${m.unvan ? `<a class="btn sm" target="_blank" href="https://www.google.com/maps/search/${encodeURIComponent(m.unvan)}">Xəritə</a>` : ''}
        ${m.tarix ? `<span class="badge ${m.tarix < today() ? 'b-red' : 'b-amber'}" style="align-self:center">${m.tarix < today() ? 'gecikib · ' : ''}${fd(m.tarix)}</span>` : (m.gecikme_gun > 0 ? `<span class="badge b-red" style="align-self:center">${m.gecikme_gun} gün</span>` : '')}
        ${odeyer && m.satislar.length ? `<button class="btn sm green" data-al="${m.id}" style="margin-left:auto">${ico('cash')}Ödəniş al</button>` : ''}</div></div>`).join('')}</div>`
    : '<div class="card empty">Bu dövr üçün yığılacaq ödəniş yoxdur</div>';
  $$('[data-al]').forEach(b => b.onclick = () => { const m = M.get(+b.dataset.al); odenisAl({ ad: m.ad, qaliq: m.qaliq }, m.satislar); });
}

/* =====================================================================
   SATICILAR — kim nə qədər satıb və bonusu
   ===================================================================== */
async function pageSaticilar(params) {
  const ay = params.get('ay') || ayBasi(today());
  const aylar = await q(sb.from('v_aylar').select('ay').order('ay', { ascending: false }));
  shell('saticilar', 'Satıcılar', ay === 'hamisi' ? 'Bütün dövr' : ayAdi(ay),
    `<select class="in" id="ay" style="width:auto"><option value="hamisi">Bütün dövr</option>${aylar.map(a => `<option value="${a.ay}" ${a.ay === ay ? 'selected' : ''}>${ayAdi(a.ay)}</option>`).join('')}</select>
     <button class="btn" onclick="window.print()">${ico('print')}Çap / PDF</button>`);
  if (ay === 'hamisi') $('#ay').value = 'hamisi';
  $('#ay').onchange = e => location.hash = '#/saticilar?ay=' + e.target.value;
  const [isc, sat] = await Promise.all([
    q(sb.from('isciler').select('id,ad,vezife,satis_faizi').order('ad')),
    all(() => { let b = sb.from('satislar').select('id,isci_id,deyer,ilkin,tarix'); if (ay !== 'hamisi') b = b.gte('tarix', ay).lte('tarix', aySonu(ay)); return b.order('id'); }),
  ]);
  const G = new Map();
  sat.forEach(x => { const k = x.isci_id || 0; const g = G.get(k) || { say: 0, cem: 0, ilkin: 0 }; g.say++; g.cem += num(x.deyer); g.ilkin += num(x.ilkin); G.set(k, g); });
  const rows = [...G.entries()].map(([k, g]) => { const i = isc.find(x => x.id === k); return { ad: i ? i.ad : 'Satıcı göstərilməyib', vez: i ? i.vezife : '', faiz: i ? num(i.satis_faizi) : 0, ...g }; })
    .sort((a, b) => b.cem - a.cem);
  const T = rows.reduce((a, r) => ({ say: a.say + r.say, cem: a.cem + r.cem, bonus: a.bonus + r.cem * r.faiz / 100 }), { say: 0, cem: 0, bonus: 0 });
  $('#page').innerHTML = rows.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Satıcı</th><th class="n">Satış sayı</th><th class="n">Satış cəmi</th><th class="n">Pay %</th><th class="n hide-m">İlkin ödənişlər</th><th class="n">Bonus %</th><th class="n">Bonus</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td><div class="cell-main">${esc(r.ad)}</div><div class="cell-sub">${esc(r.vez || '')}</div></td><td class="n">${r.say}</td><td class="n"><b>${fmt(r.cem)}</b></td>
        <td class="n">${T.cem ? Math.round(r.cem / T.cem * 100) : 0}%</td><td class="n hide-m">${fmt(r.ilkin)}</td><td class="n">${r.faiz ? fmt(r.faiz) : '—'}</td><td class="n">${r.faiz ? `<b>${fmt(Math.round(r.cem * r.faiz) / 100)}</b>` : '—'}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Cəmi</td><td class="n">${T.say}</td><td class="n">${fmt(T.cem)}</td><td></td><td class="n hide-m"></td><td></td><td class="n">${fmt(Math.round(T.bonus * 100) / 100)}</td></tr></tfoot></table></div>
      <p class="muted" style="font-size:13px">Satıcını satış formasında seçirsiniz. Bonus faizi "İşçilər" bölməsində işçinin kartında yazılır; bonusu "Ödənişlər" bölməsindən "Bonus" kimi yaza bilərsiniz.</p>`
    : '<div class="card empty">Bu dövrdə satış yoxdur</div>';
}

/* ---------------- telefon üçün kafel menyu ---------------- */
function pageMenyu() {
  if (S.rol === 'kuryer') { location.hash = '#/yigim'; return; }
  shell('menyu', firmaAdi(), canWrite() ? '' : (S.rol === 'sahibkar' ? 'Direktor' : ''), '');
  const ad = Object.fromEntries((muhFirma() ? NAV_M : NAV).map(n => [n[0], n]));
  const kafel = k => { const n = ad[k]; return n && navGorunur(k) ? `<a class="kafel" href="#/${k}">${ico(n[2])}<span>${n[1]}</span></a>` : ''; };
  $('#page').innerHTML = `
    ${canWrite() ? (muhFirma() ? `<div class="kafel-tez"><a class="btn primary" href="#/gelen">${ico('down')}Gələn qaimələr</a><a class="btn" href="#/geden">${ico('up')}Gedən qaimələr</a></div>`
      : `<div class="kafel-tez"><button class="btn primary" id="ts">${ico('plus')}Yeni satış</button><button class="btn" id="tm">${ico('plus')}Yeni müştəri</button></div>`) : ''}
    ${S.coxFirma && (!S.admin || S.ozFirma) ? `<div class="kafel-bas">Şirkətlər</div><div class="kafeller"><a class="kafel" href="#/firmalar">${ico('bina')}<span>Şirkətlər</span></a></div>` : ''}
    ${S.admin ? `<div class="kafel-bas">Sistem</div><div class="kafeller"><a class="kafel" href="#/admin">${ico('panel')}<span>Admin panel</span></a></div>` : ''}
    ${(muhFirma() ? NAVBOLME_M : NAVBOLME).map(([b, ks]) => `<div class="kafel-bas">${b}</div><div class="kafeller">${ks.map(kafel).join('')}</div>`).join('')}`;
  if ($('#ts')) $('#ts').onclick = () => { location.hash = '#/sat'; };
  if ($('#tm')) $('#tm').onclick = () => yeniMusteri();
}

/* ---------------- status ---------------- */
function statusBadge(m) {
  if (num(m.qaliq) <= 0) return '<span class="badge b-green">Borcu yoxdur</span>';
  const g = m.gecikme_gun;
  if (g == null) return '';
  if (g > 0) return `<span class="badge b-red">${g} gün keçib</span>`;
  if (g === 0) return '<span class="badge b-amber">Ödəmə günü</span>';
  return `<span class="badge b-blue">${-g} gün qalıb</span>`;
}

/* =====================================================================
   PANEL
   ===================================================================== */
async function pagePanel() {
  shell('panel', 'Panel', 'Yenilənmə: ' + fd(today()), `<button class="btn" onclick="window.print()">${ico('print')}Çap / PDF</button>`);
  const [aylar, mus, isc] = await Promise.all([
    q(sb.from('v_kassa').select('*').order('ay')),
    all(() => sb.from('v_musteriler').select('id,ad,telefon,qaliq,gecikme_gun,son_tarix').order('id')),
    q(sb.from('v_isciler').select('nov,status,verilecek')),
  ]);
  const buAy = ayBasi(today());
  const kecen = iso(new Date(+buAy.slice(0, 4), +buAy.slice(5, 7) - 2, 1));
  const kat = await q(sb.from('v_rasxod_kateqoriya').select('*').eq('ay', buAy));
  const A = aylar.find(x => x.ay === buAy) || {};
  const B = aylar.find(x => x.ay === kecen) || {};
  const xalis = x => num(x.medaxil) - num(x.rasxod) - num(x.maas) - num(x.sahib) - num(x.diger_mexaric);
  const borc = mus.reduce((s, m) => s + num(m.qaliq), 0);
  const gec = mus.filter(m => num(m.qaliq) > 0 && m.gecikme_gun > 0);
  const gecCem = gec.reduce((s, m) => s + num(m.qaliq), 0);
  const isciVer = isc.filter(i => i.nov === 'İşçi' && i.status === 'İşləyir').reduce((s, i) => s + num(i.verilecek), 0);
  const kassa = aylar.length ? aylar[aylar.length - 1].ay_sonu_kassa : 0;
  const qrf = await all(() => sb.from('v_qrafik').select('id,novbeti_tarix,novbeti_mebleg,gecikmis').gt('qaliq', 0).order('id'));
  let azMeh = [];
  try { azMeh = (await q(sb.from('v_mehsullar').select('ad,anbar,min_qaliq').eq('anbar_izle', true).eq('aktiv', true))).filter(x => num(x.anbar) <= num(x.min_qaliq)); } catch (_) {}
  const hf = iso(new Date(Date.now() + 7 * 864e5));
  const hl = qrf.filter(r => r.novbeti_tarix && r.novbeti_tarix <= hf);
  const hefte = { say: hl.length, cem: hl.reduce((a, r) => a + num(r.novbeti_mebleg) + Math.max(0, num(r.gecikmis) - num(r.novbeti_mebleg)), 0) };

  const kpi = (lbl, v, prev, opt = {}) => `<div class="card kpi"><div class="lbl">${lbl}</div>
    <div class="val ${opt.sign && num(v) < 0 ? 'neg' : ''}">${opt.count ? fmt(v) : man(v)}</div>
    ${prev !== undefined ? `<div class="cmp">Keçən ay: ${opt.count ? fmt(prev) : man(prev)}</div>` : (opt.note ? `<div class="cmp">${opt.note}</div>` : '')}</div>`;

  const son12 = aylar.slice(-12);
  const mx = Math.max(1, ...son12.map(x => Math.max(num(x.satis), num(x.medaxil))));
  const chart = `<div class="bars">${son12.map(x => `<div class="col" title="${ayAdi(x.ay)}: satış ${man(x.satis)}, daxil olan ${man(x.medaxil)}">
      <div class="pair"><div class="bar" style="height:${num(x.satis) / mx * 100}%;background:var(--c1)"></div>
      <div class="bar" style="height:${num(x.medaxil) / mx * 100}%;background:var(--c2)"></div></div>
      <div class="lbl">${ayQisa(x.ay)}</div></div>`).join('')}</div>
      <div class="legend"><span><i style="background:var(--c1)"></i>Satış</span><span><i style="background:var(--c2)"></i>Kassaya daxil olan</span></div>`;

  const KATS = ['Material','Yanacaq','Nəqliyyat','Kirayə','Kommunal','Vergi','Digər'];
  const katCem = kat.reduce((s, k) => s + num(k.cem), 0);
  const katHtml = `<table class="t"><tbody>${KATS.map(k => { const r = kat.find(x => x.kateqoriya === k); return `<tr><td>${k}</td><td class="n">${man(r ? r.cem : 0)}</td></tr>`; }).join('')}</tbody>
    <tfoot><tr><td>Cəm</td><td class="n">${man(katCem)}</td></tr></tfoot></table>`;

  const top = gec.sort((a, b) => b.gecikme_gun - a.gecikme_gun).slice(0, 10);
  const topHtml = top.length ? `<table class="t"><thead><tr><th>Müştəri</th><th class="hide-m">Telefon</th><th class="n">Qalıq borc</th><th class="n">Gecikmə</th></tr></thead><tbody>
    ${top.map(m => `<tr class="click" data-m="${m.id}"><td class="cell-main">${esc(m.ad)}</td><td class="hide-m">${esc(m.telefon || '—')}</td><td class="n">${man(m.qaliq)}</td><td class="n"><span class="badge b-red">${m.gecikme_gun} gün</span></td></tr>`).join('')}</tbody></table>`
    : '<div class="empty">Gecikən müştəri yoxdur</div>';

  const cedvel = `<table class="t"><thead><tr><th>Ay</th><th class="n">Satış</th><th class="n">Kassaya daxil</th><th class="n hide-m">Xərclər</th><th class="n hide-m">Maaş</th><th class="n hide-m">Direktor</th><th class="n">Xalis</th></tr></thead>
    <tbody>${son12.slice().reverse().map(x => `<tr><td style="white-space:nowrap">${ayAdi(x.ay)}</td><td class="n">${fmt(x.satis)}</td><td class="n">${fmt(x.medaxil)}</td><td class="n hide-m">${fmt(x.rasxod)}</td><td class="n hide-m">${fmt(x.maas)}</td><td class="n hide-m">${fmt(x.sahib)}</td><td class="n ${xalis(x) < 0 ? 'neg' : ''}">${fmt(xalis(x))}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td>Cəm</td>${['satis','medaxil'].map(k => `<td class="n">${fmt(son12.reduce((s, x) => s + num(x[k]), 0))}</td>`).join('')}${['rasxod','maas','sahib'].map(k => `<td class="n hide-m">${fmt(son12.reduce((s, x) => s + num(x[k]), 0))}</td>`).join('')}<td class="n">${fmt(son12.reduce((s, x) => s + xalis(x), 0))}</td></tr></tfoot></table>`;

  $('#page').innerHTML = `
   ${azMeh.length ? `<div class="banner b-amber-bg"><b>${azMeh.length} məhsul bitmək üzrədir:</b> ${azMeh.slice(0, 5).map(x => `${esc(x.ad)} (${fmt(x.anbar)})`).join(', ')}${azMeh.length > 5 ? ' …' : ''} — <a href="#/mehsullar?az=1">bax</a></div>` : ''}
   <div class="grid kpis">
     ${kpi(`Satış — ${ayAdi(buAy)}`, A.satis, B.satis)}
     ${kpi('Satış sayı', A.satis_sayi, B.satis_sayi, { count: true })}
     ${kpi('Kassaya daxil olan pul', A.medaxil, B.medaxil)}
     ${kpi('Xərclər', A.rasxod, B.rasxod)}
     ${kpi('İşçilərə verilən maaş', A.maas, B.maas)}
     ${kpi('Direktor götürmələri', A.sahib, B.sahib)}
     ${kpi('Daxil olan − çıxan', xalis(A), xalis(B), { sign: true })}
     ${kpi('Hazırda kassada', kassa, undefined, { sign: true, note: 'Kassa hesabına görə' })}
     ${kpi('Ümumi müştəri borcu', borc, undefined, { note: mus.filter(m => num(m.qaliq) > 0).length + ' borclu müştəri' })}
     ${kpi('Gecikən borc (30+ gün)', gecCem, undefined, { note: gec.length + ' müştəri' })}
     ${kpi('İşçilərə veriləcək maaş', isciVer, undefined, { sign: true, note: 'İşləyən işçilər üzrə' })}
     ${kpi('Bu həftə gözlənilən ödəniş', hefte.cem, undefined, { note: `${hefte.say} satış · <a href="#/teqvim">təqvim</a>` })}
   </div>
   <div class="grid two" style="margin-top:16px">
     <div class="card"><h3>Son 12 ay</h3>${chart}</div>
     <div class="card"><h3>Bu ayın xərcləri</h3>${katHtml}</div>
   </div>
   <div class="card" style="padding:0;margin-top:16px"><h3 style="padding:18px 20px 0">Ən çox gecikən 10 müştəri</h3>${topHtml}</div>
   <div class="card" style="padding:0;overflow:auto;margin-top:16px"><h3 style="padding:18px 20px 0">Aylar üzrə (son 12 ay)</h3>${cedvel}</div>`;
  $$('[data-m]').forEach(tr => tr.onclick = () => location.hash = '#/musteri/' + tr.dataset.m);
}

/* =====================================================================
   SATIŞLAR
   ===================================================================== */
async function pageSatislar(params) {
  const ay = params.get('ay') || ayBasi(today());
  const aylar = await q(sb.from('v_aylar').select('ay').order('ay', { ascending: false }));
  const sel = `<select class="in" id="ay" style="width:auto">${'<option value="hamisi">Bütün aylar</option>' + aylar.map(a => `<option value="${a.ay}" ${a.ay === ay ? 'selected' : ''}>${ayAdi(a.ay)}</option>`).join('')}</select>`;
  shell('satislar', 'Satışlar', ay === 'hamisi' ? 'Bütün satışlar' : ayAdi(ay),
    `<input class="in search" id="axtar" placeholder="Axtar: müştəri, mal, telefon, №">${sel}
     ${canWrite() ? `<button class="btn" id="idx">${ico('up')}İdxal</button><button class="btn primary" id="yeni">${ico('plus')}Yeni satış</button>` : ''}
     <button class="btn" onclick="window.print()">${ico('print')}Çap</button>`);
  if (ay === 'hamisi') $('#ay').value = 'hamisi';
  if ($('#idx')) $('#idx').onclick = () => satisIdxal();
  $('#ay').onchange = e => location.hash = '#/satislar?ay=' + e.target.value;
  if ($('#yeni')) $('#yeni').onclick = () => { location.hash = '#/sat'; };

  const rows = await all(() => {
    let b = sb.from('v_satislar').select('*');
    if (ay !== 'hamisi') b = b.gte('tarix', ay).lte('tarix', aySonu(ay));
    return b.order('tarix').order('id');
  });
  const draw = () => {
    const s = ($('#axtar').value || '').toLocaleLowerCase('az');
    const list = s ? rows.filter(r => [r.satis_no, r.musteri, r.mal, r.telefon, r.unvan].join(' ').toLocaleLowerCase('az').includes(s)) : rows;
    const sum = k => list.reduce((a, r) => a + num(r[k]), 0);
    $('#page').innerHTML = list.length ? `<div class="tbl-wrap"><table class="t">
      <thead><tr><th>№</th><th>Tarix</th><th>Müştəri</th><th class="hide-m">Mal</th><th>Üsul</th><th class="n">Dəyəri</th><th class="n hide-m">İlkin</th><th class="n hide-m">Ödənilən</th><th class="n">Qalıq</th><th class="hide-m">Son ödəniş</th></tr></thead>
      <tbody>${list.map(r => `<tr class="click" data-s="${r.id}">
        <td class="muted">${esc(r.satis_no)}</td><td>${fd(r.tarix)}</td>
        <td><div class="cell-main">${esc(r.musteri)}</div><div class="cell-sub">${esc(r.unvan || '')}${r.telefon ? ' · ' + esc(r.telefon) : ''}</div></td>
        <td class="hide-m">${esc(r.mal || '')}</td><td>${usulBadge(r.odenis_usulu)}</td><td class="n">${fmt(r.deyer)}</td><td class="n hide-m">${fmt(r.ilkin)}</td>
        <td class="n hide-m">${fmt(r.odenilen)}</td><td class="n">${num(r.qaliq) > 0 ? `<b>${fmt(r.qaliq)}</b>` : '<span class="badge b-green">Bağlanıb</span>'}</td>
        <td class="hide-m">${fd(r.son_odenis)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="2">${list.length} satış</td><td></td><td class="hide-m"></td><td></td><td class="n">${fmt(sum('deyer'))}</td><td class="n hide-m">${fmt(sum('ilkin'))}</td><td class="n hide-m">${fmt(sum('odenilen'))}</td><td class="n">${fmt(sum('qaliq'))}</td><td class="hide-m"></td></tr></tfoot>
      </table></div>` : '<div class="card empty">Bu dövrdə satış yoxdur</div>';
    $$('[data-s]').forEach(tr => tr.onclick = () => satisModal(+tr.dataset.s));
  };
  $('#axtar').oninput = draw;
  draw();
}

async function satisModal(id) {
  const [s, pays, qr, z, cer, A] = await Promise.all([
    q(sb.from('v_satislar').select('*').eq('id', id).single()),
    q(sb.from('satis_odenisleri').select('*').eq('satis_id', id).order('tarix').order('id')),
    q(sb.from('v_qrafik').select('*').eq('id', id).maybeSingle()),
    q(sb.from('satislar').select('zamin_ad,zamin_tel,zamin_qeyd').eq('id', id).single()),
    q(sb.from('satis_cerimeleri').select('*').eq('satis_id', id).order('tarix')),
    ayarlar(),
  ]);
  const ch = cerimeHesabla(s, qr, A);
  const yazilib = cer.reduce((a, x) => a + num(x.mebleg), 0);
  const yeniCer = ch ? Math.round((ch.cem - yazilib) * 100) / 100 : 0;
  const w = canWrite();
  const cet = qr && qr.qrafikli ? qrafikCetveli(s, qr) : [];
  const m = modal(`Satış ${esc(s.satis_no)}`, `
    <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:14px">
      <div><div class="cell-main" style="font-size:16px">${esc(s.musteri)}</div><div class="cell-sub">${esc(s.unvan || '')}${s.telefon ? ' · ' + esc(s.telefon) : ''}</div></div>
      <div style="text-align:right"><div>${fd(s.tarix)} ${usulBadge(s.odenis_usulu)}</div><div class="cell-sub">${esc(s.mal || '')}</div></div></div>
    <div class="info"><div><span>Dəyəri</span><b>${man(s.deyer)}</b></div><div><span>İlkin ödəniş</span><b>${man(s.ilkin)}</b></div>
      <div><span>Kredit ödənişləri</span><b>${man(s.odenilen)}</b></div><div><span>Qalıq borc</span><b class="${num(s.qaliq) > 0 ? 'neg' : 'pos'}">${man(s.qaliq)}</b></div>
      <div><span>Ödəniş sayı</span><b>${s.odenis_sayi}</b></div><div><span>Son ödəniş</span><b>${fd(s.son_odenis) || '—'}</b></div></div>
    ${s.qeyd ? `<p class="muted">Qeyd: ${esc(s.qeyd)}</p>` : ''}
    <p id="qytlist" style="margin:6px 0"></p>
    ${z.zamin_ad ? `<p style="margin:6px 0"><span class="muted">Zamin:</span> <b>${esc(z.zamin_ad)}</b>${z.zamin_tel ? ' · <a href="tel:' + esc(z.zamin_tel) + '">' + esc(z.zamin_tel) + '</a>' : ''}${z.zamin_qeyd ? ' · ' + esc(z.zamin_qeyd) : ''}</p>` : ''}
    ${cer.length ? `<p style="margin:6px 0"><span class="muted">Yazılmış cərimə:</span> <b class="neg">${man(yazilib)}</b> ${cer.map(c => `<span class="badge b-red" title="${esc(c.qeyd || '')}">${fd(c.tarix)}: ${fmt(c.mebleg)}${w ? ` <a href="#" data-csil="${c.id}" style="color:inherit">✕</a>` : ''}</span>`).join(' ')}</p>` : ''}
    ${ch && yeniCer > 0.009 ? `<div class="banner b-amber-bg" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <span>Gecikmə cəriməsi: <b>${man(yeniCer)}</b> <span class="muted">(gecikən ${man(ch.gecikmis)}, ən çox ${ch.gun} gün)</span></span>
      ${w ? '<button class="btn sm" id="cyaz">Borca əlavə et</button>' : ''}</div>` : ''}
    ${qr && qr.maya != null ? `<p class="muted">Maya dəyəri: ${man(qr.maya)} · mənfəət: <b class="${num(s.deyer) - num(qr.maya) < 0 ? 'neg' : 'pos'}">${man(num(s.deyer) - num(qr.maya))}</b></p>` : ''}
    ${cet.length ? `<h4 style="margin:6px 0 8px">Ödəniş qrafiki <span class="muted" style="font-weight:400">· ayda ${man(qr.ayliq)}${num(qr.gecikmis) > 0 ? ` · <span class="neg">gecikən ${man(qr.gecikmis)}</span>` : ''}</span></h4>
      <div class="tbl-wrap" style="box-shadow:none;border:1px solid var(--line);max-height:260px;margin-bottom:14px"><table class="t"><thead><tr><th>#</th><th>Tarix</th><th class="n">Məbləğ</th><th>Vəziyyət</th></tr></thead><tbody>
      ${cet.map(c => `<tr><td class="muted">${c.no}</td><td>${fd(c.tarix)}</td><td class="n">${fmt(c.mebleg)}</td><td>${qrafikBadge(c.status)}</td></tr>`).join('')}</tbody></table></div>`
      : (num(s.qaliq) > 0 && w ? '<p class="muted">Ödəniş qrafiki yoxdur — "Satışı düzəlt" ilə aylıq məbləği və ilk ödəniş tarixini yazın.</p>' : '')}
    <h4 style="margin:6px 0 8px">Ödənişlər</h4>
    ${pays.length ? `<div class="tbl-wrap" style="box-shadow:none;border:1px solid var(--line)"><table class="t"><thead><tr><th>#</th><th>Tarix</th><th class="n">Məbləğ</th><th>Qeyd</th><th></th></tr></thead><tbody>
      ${pays.map((p, i) => `<tr><td class="muted">${i + 1}</td><td>${fd(p.tarix)} ${p.texmini ? '<span class="badge b-gray" title="Excel-də tarixi yazılmamışdı, təxmini qoyulub">təxmini</span>' : ''}${p.usul === 'POS' ? ' <span class="badge b-blue">POS</span>' : ''}</td><td class="n">${fmt(p.mebleg)}</td><td>${esc(p.qeyd || '')}</td>
      <td class="n" style="white-space:nowrap"><a class="btn sm" href="#/qebz/${p.id}">Qəbz</a> ${w ? `<button class="btn sm danger" data-del="${p.id}">Sil</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">Hələ ödəniş yoxdur.</div>'}
    ${w && num(s.qaliq) > 0 ? `<form id="pf" style="margin-top:16px;background:#faf4ea;border-radius:10px;padding:14px">
      <b style="display:block;margin-bottom:10px">Yeni ödəniş</b>
      <div class="row2"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${today()}" required></div>
      <div class="field"><label class="f">Məbləğ (qalıq ${fmt(s.qaliq)})</label><input class="in" type="number" step="0.01" min="0.01" name="m" required></div></div>
      <div class="row2"><div class="field"><label class="f">Üsul</label><select class="in" name="u"><option>Nağd</option><option>POS</option></select></div>
      <div class="field"><label class="f">Qeyd (istəyə bağlı)</label><input class="in" name="q"></div></div>
      <button class="btn green">Ödənişi yaz</button></form>` : ''}`,
    `${w ? '<button class="btn" id="qyt">Qaytarma</button>' : ''}<a class="btn" href="#/cek/${s.id}">${ico('print')}Çek</a><a class="btn" href="#/muqavile/${s.id}">Müqavilə (PDF)</a><a class="btn" href="#/musteri/${s.musteri_id}">Müştəriyə bax</a>${w ? '<button class="btn" id="ed">Satışı düzəlt</button>' : ''}<button class="btn" data-close>Bağla</button>`, true);
  $$('[data-close]', m).forEach(b => b.onclick = modalBagla);
  const pf = $('#pf', m);
  if (pf) pf.onsubmit = async e => {
    e.preventDefault();
    const mb = num(pf.m.value);
    if (mb > num(s.qaliq) + 0.001 && !await tesdiq(`Məbləğ qalıq borcdan (${fmt(s.qaliq)}) çoxdur. Yenə də yazılsın?`)) return;
    $('button', pf).disabled = true;
    try {
      const np = await q(sb.from('satis_odenisleri').insert({ satis_id: id, tarix: pf.t.value, mebleg: mb, usul: pf.u.value, qeyd: pf.q.value.trim() || null }).select().single());
      toast('Ödəniş yazıldı'); S.cache = {};
      if (await tesdiq('Ödəniş yazıldı. Müştəri üçün qəbz çap edilsin?')) location.hash = '#/qebz/' + np.id; else { refresh(); satisModal(id); }
    } catch (er) { fail(er); $('button', pf).disabled = false; }
  };
  if ($('#qyt', m)) $('#qyt', m).onclick = () => qaytarmaModal(s).catch(fail);
  q(sb.from('satis_qaytarmalari').select('*').eq('satis_id', id).order('tarix')).then(qs => {
    if (!qs.length || !$('#qytlist', m)) return;
    $('#qytlist', m).innerHTML = `<span class="muted">Qaytarmalar:</span> ${qs.map(x => `<span class="badge b-amber" title="${esc(x.qeyd || '')}">${fd(x.tarix)}: −${fmt(x.mebleg)}${num(x.geri_pul) ? ` (nağd ${fmt(x.geri_pul)})` : ''}${x.mallar ? ' · ' + esc(x.mallar) : ''}</span>`).join(' ')}`;
  }).catch(() => {});
  if ($('#cyaz', m)) $('#cyaz', m).onclick = async () => {
    if (!await tesdiq(`${man(yeniCer)} gecikmə cəriməsi müştərinin borcuna əlavə edilsin?`)) return;
    try { await q(sb.from('satis_cerimeleri').insert({ satis_id: id, tarix: today(), mebleg: yeniCer, qeyd: `${ch.gun} gün gecikmə, gecikən ${fmt(ch.gecikmis)} ₼` })); toast('Cərimə borca əlavə olundu'); refresh(); satisModal(id); } catch (er) { fail(er); }
  };
  $$('[data-csil]', m).forEach(b => b.onclick = async e => {
    e.preventDefault(); if (!await tesdiq('Bu cərimə silinsin?')) return;
    try { await q(sb.from('satis_cerimeleri').delete().eq('id', +b.dataset.csil)); toast('Cərimə silindi'); refresh(); satisModal(id); } catch (er) { fail(er); }
  });
  $$('[data-del]', m).forEach(b => b.onclick = async () => {
    if (!await tesdiq('Bu ödəniş silinsin?')) return;
    try { await q(sb.from('satis_odenisleri').delete().eq('id', +b.dataset.del)); toast('Ödəniş silindi'); refresh(); satisModal(id); } catch (er) { fail(er); }
  });
  if ($('#ed', m)) $('#ed', m).onclick = () => satisDuzelt(Object.assign({}, s, { ayliq: qr && qr.ayliq, ilk_odenis: qr && qr.ilk_odenis, maya: qr && qr.maya }));
}

async function satisDuzelt(s, birbasa) {
  const [z, kohne] = await Promise.all([
    q(sb.from('satislar').select('zamin_ad,zamin_tel,zamin_qeyd,isci_id,odenis_usulu,ilkin_pos').eq('id', s.id).single()),
    q(sb.from('satis_mallari').select('*').eq('satis_id', s.id).order('id')),
  ]);
  const m = modal(`Satışı düzəlt — ${esc(s.satis_no)}`, `<form id="ef">
    ${MEHSUL_SAHESI}
    <div class="row2"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${s.tarix}" required></div>
    <div class="field"><label class="f">Götürdüyü mal</label><input class="in" name="mal" value="${esc(s.mal || '')}"></div></div>
    <div class="field"><label class="f">Malın dəyəri</label><input class="in" type="number" step="0.01" min="0" name="d" value="${s.deyer}" required></div>
    ${USUL_SAHESI(z.odenis_usulu || 'Borc', s.ilkin, z.ilkin_pos)}
    ${SATICI_SAHESI}
    ${qrafikSaheleri(s.ayliq, s.ilk_odenis, s.maya)}
    ${zaminSaheleri(z)}
    <div class="field"><label class="f">Qeyd</label><input class="in" name="q" value="${esc(s.qeyd || '')}"></div></form>`,
    `<button class="btn danger" id="sil" style="margin-right:auto">Satışı sil</button><button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  $$('[data-close]', m).forEach(b => b.onclick = () => birbasa ? closeModal() : satisModal(s.id));
  const f = $('#ef', m);
  const setirler = kohne.map(x => ({ mehsul_id: x.mehsul_id, ad: x.ad, miqdar: num(x.miqdar), qiymet: num(x.qiymet), maya: x.maya == null ? null : num(x.maya) }));
  const ilkVeziyyet = JSON.stringify(setirler);
  saticiDoldur(f.sat, z.isci_id || null).catch(() => {});
  const usulAl = usulIzle(m, f);
  await setirRedaktor(m, f, setirler, null);
  qrafikIzle(f);
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    try {
      const U = usulAl(); if (U.xeta) return toast(U.xeta);
      await q(sb.from('satislar').update(Object.assign({ tarix: f.t.value, mal: f.mal.value.trim() || null, deyer: num(f.d.value), qeyd: f.q.value.trim() || null }, qrafikDeyerleri(f), zaminDeyerleri(f), { isci_id: f.sat.value ? +f.sat.value : null }, { odenis_usulu: U.odenis_usulu, ilkin: U.ilkin, ilkin_pos: U.ilkin_pos })).eq('id', s.id));
      if (JSON.stringify(setirler) !== ilkVeziyyet) {
        await q(sb.from('satis_mallari').delete().eq('satis_id', s.id));
        if (setirler.length) await q(sb.from('satis_mallari').insert(setirler.map(x => ({ satis_id: s.id, mehsul_id: x.mehsul_id, ad: x.ad, miqdar: x.miqdar, qiymet: x.qiymet, maya: x.maya }))));
      }
      toast('Satış yeniləndi'); refresh(); if (!birbasa) satisModal(s.id);
    } catch (er) { fail(er); }
  };
  $('#sil', m).onclick = async () => {
    if (!await tesdiq(`${s.satis_no} satışı və onun bütün ödənişləri silinsin? Bu geri qaytarılmır.`)) return;
    try { await q(sb.from('satislar').delete().eq('id', s.id)); closeModal(); toast('Satış silindi'); refresh(); } catch (er) { fail(er); }
  };
}

async function yeniSatis(musteriId, pref) {
  const mus = S.cache.mus || (S.cache.mus = await all(() => sb.from('v_musteriler').select('id,ad,telefon,unvan,qaliq').order('id')));
  let secilen = musteriId ? mus.find(x => x.id === musteriId) : null;
  const m = modal('Yeni satış', `<form id="sf">
    <div class="field"><label class="f">Müştəri</label>
      <div class="seg" id="mtip"><button type="button" data-t="kohne" class="on">Mövcud müştəri</button><button type="button" data-t="yeni">Yeni müştəri</button></div></div>
    <div id="mkohne" class="field">
      <div id="mchip"></div>
      <input class="in" id="max" placeholder="Ad, telefon və ya ünvan yazın…" autocomplete="off">
      <div class="suggest" id="msug" style="display:none"></div></div>
    <div id="myeni" style="display:none">
      <div class="field"><label class="f">Ad Soyad</label><input class="in" name="ad"></div>
      <div class="row2"><div class="field"><label class="f">Ünvan</label><input class="in" name="un"></div>
      <div class="field"><label class="f">Telefon</label><input class="in" name="tel" inputmode="tel"></div></div></div>
    ${MEHSUL_SAHESI}
    <div class="row2"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${today()}" required></div>
    <div class="field"><label class="f">Götürdüyü mal</label><input class="in" name="mal" placeholder="məs. ${esc(numune()[2])}"></div></div>
    <div class="field"><label class="f">Malın dəyəri <span class="muted" style="font-weight:400" id="endinfo"></span></label><input class="in" type="number" step="0.01" min="0" name="d" required></div>
    ${USUL_SAHESI(localStorage_usul(), 0, 0)}
    ${SATICI_SAHESI}
    ${qrafikSaheleri(null, null, null)}
    ${zaminSaheleri(null)}
    <div class="field"><label class="f">Qeyd (istəyə bağlı)</label><input class="in" name="q"></div>
    <div class="muted" id="qal"></div></form>`,
    `<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Satışı yaz</button>`);
  let tip = 'kohne';
  const chip = () => {
    $('#mchip', m).innerHTML = secilen ? `<div class="chip" style="margin-bottom:8px">${esc(secilen.ad)} ${secilen.telefon ? '· ' + esc(secilen.telefon) : ''}${num(secilen.qaliq) > 0 ? ` · borc ${fmt(secilen.qaliq)}` : ''} <a href="#" id="dəyiş" style="margin-left:4px">dəyiş</a></div>` : '';
    $('#max', m).style.display = secilen ? 'none' : '';
    const d = $('#dəyiş', m); if (d) d.onclick = e => { e.preventDefault(); secilen = null; chip(); $('#max', m).focus(); };
  };
  chip();
  $$('#mtip button', m).forEach(b => b.onclick = () => {
    tip = b.dataset.t; $$('#mtip button', m).forEach(x => x.classList.toggle('on', x === b));
    $('#mkohne', m).style.display = tip === 'kohne' ? '' : 'none'; $('#myeni', m).style.display = tip === 'yeni' ? '' : 'none';
  });
  const sug = $('#msug', m);
  $('#max', m).oninput = e => {
    const s = e.target.value.trim().toLocaleLowerCase('az');
    if (s.length < 2) { sug.style.display = 'none'; return; }
    const list = mus.filter(x => [x.ad, x.telefon, x.unvan].join(' ').toLocaleLowerCase('az').includes(s)).slice(0, 30);
    sug.style.display = '';
    sug.innerHTML = list.length ? list.map(x => `<div data-id="${x.id}"><b>${esc(x.ad)}</b> <span class="muted">${esc(x.unvan || '')} ${esc(x.telefon || '')}</span>${num(x.qaliq) > 0 ? ` <span class="badge b-amber">borc ${fmt(x.qaliq)}</span>` : ''}</div>`).join('')
      : '<div class="muted" style="cursor:default">Tapılmadı — "Yeni müştəri" seçin</div>';
    $$('[data-id]', sug).forEach(d => d.onclick = () => { secilen = mus.find(x => x.id === +d.dataset.id); sug.style.display = 'none'; e.target.value = ''; chip(); });
  };
  const f = $('#sf', m);
  const qal = () => { $('#qal', m).textContent = f.d.value ? `Kreditə qalan: ${man(num(f.d.value) - num(f.i.value))}` : '';
    const cem = setirler.reduce((a, x) => a + x.miqdar * x.qiymet, 0);
    $('#endinfo', m).textContent = setirler.length && f.d.value && num(f.d.value) < cem - 0.001 ? `· endirim ${fmt(cem - num(f.d.value))}` : ''; };
  f.d.oninput = qal; f.i.oninput = qal;
  saticiDoldur(f.sat).catch(() => {});
  // --- məhsul sətirləri ---
  const setirler = [];
  const yenileSetir = await setirRedaktor(m, f, setirler, qal);
  const usulAl = usulIzle(m, f);
  qrafikIzle(f, true);
  if (pref && pref.setirler) {
    pref.setirler.forEach(x => setirler.push(x)); yenileSetir();
    if (pref.deyer != null) { f.d.value = pref.deyer; f.d.dispatchEvent(new Event('input')); }
    if (pref.qeyd) f.q.value = pref.qeyd; if (pref.tarix) f.t.value = pref.tarix;
    if (pref.isci) setTimeout(() => { f.sat.value = pref.isci; }, 400);
    if (pref.usul) { const b = $(`#usul [data-u="${pref.usul}"]`, m); if (b) b.click(); }
    qal();
  } else if (pref) {
    $('#mtip button[data-t="yeni"]', m).click();
    f.ad.value = pref.ad || ''; f.un.value = pref.unvan || ''; f.tel.value = pref.tel || '';
    f.mal.value = pref.mal || ''; if (pref.deyer) f.d.value = pref.deyer; qal();
  }
  $$('[data-close]', m).forEach(b => b.onclick = modalBagla);
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    if (tip === 'kohne' && !secilen) { toast('Müştərini seçin və ya "Yeni müştəri" yazın'); return; }
    if (tip === 'yeni' && !f.ad.value.trim()) { toast('Müştərinin adını yazın'); return; }
    const U = usulAl(); if (U.xeta) { toast(U.xeta); return; }
    const btn = $('#ok', m); btn.disabled = true;
    try {
      let mid = secilen && secilen.id;
      if (tip === 'yeni') {
        const nm = await q(sb.from('musteriler').insert({ ad: f.ad.value.trim(), unvan: f.un.value.trim() || null, telefon: f.tel.value.trim() || null }).select().single());
        mid = nm.id;
      }
      const ns = await q(sb.from('satislar').insert(Object.assign({ musteri_id: mid, tarix: f.t.value, mal: f.mal.value.trim() || null, deyer: num(f.d.value), qeyd: f.q.value.trim() || null }, qrafikDeyerleri(f), zaminDeyerleri(f), { isci_id: f.sat.value ? +f.sat.value : null }, { odenis_usulu: U.odenis_usulu, ilkin: U.ilkin, ilkin_pos: U.ilkin_pos })).select().single());
      try { localStorage.setItem('son_usul', U.odenis_usulu); } catch (_) {}
      if (setirler.length) await q(sb.from('satis_mallari').insert(setirler.map(x => ({ satis_id: ns.id, mehsul_id: x.mehsul_id, ad: x.ad, miqdar: x.miqdar, qiymet: x.qiymet, maya: x.maya }))));
      if (pref && pref.sifarisId) await q(sb.from('sifarisler').update({ status: 'Təhvil verildi' }).eq('id', pref.sifarisId));
      if (pref && pref.onSaved) { closeModal(); S.cache = {}; return pref.onSaved(ns); }
      closeModal(); toast(`Satış yazıldı: ${ns.satis_no}`); S.cache = {};
      if (await tesdiq(`Satış yazıldı: ${ns.satis_no}. Müştəri üçün çek çap edilsin?`)) location.hash = '#/cek/' + ns.id; else refresh();
    } catch (er) { fail(er); btn.disabled = false; }
  };
}

function localStorage_usul() { try { const u = localStorage.getItem('son_usul'); return USULLAR.includes(u) ? u : 'Borc'; } catch (_) { return 'Borc'; } }
function refresh() { S.cache = {}; route(); }

/* =====================================================================
   SATIŞ EKRANI (POS) — solda səbət, sağda məhsul kafelləri, aşağıda ödəniş
   ===================================================================== */
const POS_SEBET_SAY = 8;
const PERAKENDE = 'Pərakəndə müştəri';
function posSebetler() {
  const k = 'sebet_' + (S.magaza && S.magaza.id);
  if (!S.pos || S.pos.k !== k) {
    let arr = null; try { arr = JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) {}
    if (!Array.isArray(arr) || arr.length !== POS_SEBET_SAY) arr = Array.from({ length: POS_SEBET_SAY }, () => ({ s: [], m: null, q: '', qn: 1, e: '', o: '' }));
    S.pos = { k, arr, i: 0 };
  }
  return S.pos;
}
function posSaxla() { try { localStorage.setItem(S.pos.k, JSON.stringify(S.pos.arr)); } catch (_) {} }
async function perakendeMusteri() {
  const r = await q(sb.from('musteriler').select('id,ad').eq('ad', PERAKENDE).limit(1));
  if (r.length) return r[0].id;
  const n = await q(sb.from('musteriler').insert({ ad: PERAKENDE, qeyd: 'Kassadan nağd/POS satışlar üçün' }).select().single());
  return n.id;
}

async function pageSat(params) {
  if (!canWrite()) { shell('sat', 'Satış', '', ''); $('#page').innerHTML = '<div class="card empty">Satış yazmaq üçün mühasib hüququ və aktiv abunə lazımdır.</div>'; return; }
  shell('sat', 'Satış', '', '');
  document.querySelector('.main').classList.add('pos-main');
  const [mehs, mus] = await Promise.all([
    all(() => sb.from('v_mehsullar').select('id,ad,kod,kateqoriya,qiymet,qiymet2,qiymet3,qiymet4,maya,anbar_izle,anbar').eq('aktiv', true).order('ad')),
    S.cache.mus || (S.cache.mus = await all(() => sb.from('v_musteriler').select('id,ad,telefon,unvan,qaliq').order('id'))),
    ayarlar(),
  ]);
  const QA = qAdlari();
  const P = posSebetler();
  if (params.get('m')) { const mm = mus.find(x => x.id === +params.get('m')); if (mm) { const b = P.arr.findIndex(x => !x.s.length); P.i = b < 0 ? P.i : b; P.arr[P.i].m = { id: mm.id, ad: mm.ad, telefon: mm.telefon }; } }
  const kats = [...new Set(mehs.map(x => x.kateqoriya).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'az'));
  let kat = '', axt = '';
  const C = () => P.arr[P.i];
  const qy = (x, n) => mQ(x, n) != null ? mQ(x, n) : num(x.qiymet);
  const cem = () => C().s.reduce((a, x) => a + x.miqdar * x.qiymet, 0);
  const endirim = () => { const e = String(C().e || '').trim(); if (!e) return 0; const c = cem();
    const v = e.endsWith('%') ? c * num(e.slice(0, -1)) / 100 : num(e); return Math.min(c, Math.max(0, Math.round(v * 100) / 100)); };
  const yekun = () => Math.round((cem() - endirim()) * 100) / 100;

  $('#page').innerHTML = `<div class="posek">
    <section class="pos-sol card">
      <div class="pos-axtar"><div class="pos-inp">${ico('box')}<input id="sbk" placeholder="Barkod oxudun və ya məhsul adı yazın" autocomplete="off"></div>
        <button class="btn" id="scam" title="Kamera ilə oxu">📷</button><div class="pos-sug" id="ssug" style="display:none"></div></div>
      <div class="pos-mus" id="smus"></div>
      <div class="pos-sahe">
        <div><label class="f">Qeyd</label><input class="in" id="sqeyd" placeholder="Satışa dair qeyd"></div>
        <div><label class="f">Qiymət növü (F2)</label><select class="in" id="sqn">${QA.map((a, i) => `<option value="${i + 1}">${esc(a)}</option>`).join('')}</select></div>
        <div><label class="f">Tarix</label><input class="in" type="date" id="starix" value="${today()}"></div>
        <div><label class="f">Satıcı</label><select class="in" id="ssat"><option value="">— seçilməyib —</option></select></div>
      </div>
      <div class="pos-tabs" id="stabs"></div>
      <div class="pos-sebet" id="ssebet"></div>
      <div class="pos-alt">
        <div class="pos-od">
          <div><label class="f">Endirim (₼ və ya %)</label><input class="in" id="send" placeholder="məs. 50 və ya 10%"></div>
          <div><label class="f">Ödənilən</label><input class="in" id="sode" type="number" min="0" step="0.01" placeholder="0,00"></div></div>
        <div class="pos-tez">${[5, 10, 20, 50, 100, 200].map(v => `<button class="btn sm" data-ps="${v}">${v} ₼</button>`).join('')}<button class="btn sm" data-ps="tam">Tam</button></div>
        <div class="pos-toplam"><div><span>TOPLAM</span><small id="sinfo"></small></div><b id="scem">0,00 ₼</b></div>
      </div>
    </section>
    <section class="pos-sag card">
      <div class="pos-kat" id="skat"></div>
      <div class="pos-kafeller" id="skaf"></div>
    </section>
    <div class="pos-odenis">
      <button class="pod nagd" data-od="Nağd">${ico('cash')}<span>Nağd<small>F8</small></span></button>
      <button class="pod kart" data-od="POS">${ico('exp')}<span>POS<small>F9</small></span></button>
      <button class="pod borc" data-od="Borc">${ico('doc')}<span>Kredit<small>F10 · borca yaz</small></span></button>
      <button class="pod parca" data-od="Parçalı">${ico('wallet')}<span>Parçalı<small>F6 · nağd + kart</small></span></button>
    </div></div>`;

  // --- müştəri
  const musCiz = () => {
    const m = C().m;
    $('#smus').innerHTML = `<div class="pos-mchip">${m ? `<b>${esc(m.ad)}</b><small>${esc(m.telefon || '')}${(() => { const r = mus.find(z => z.id === m.id); return r && num(r.qaliq) > 0 ? ` · borcu ${fmt(r.qaliq)} ₼` : ''; })()}</small>`
        : `<b class="muted">${PERAKENDE}</b><small>Nağd və POS satışda müştəri seçmək mütləq deyil</small>`}</div>
      ${m ? '<button class="btn sm" id="smsil" title="Müştərini götür">×</button>' : ''}<button class="btn" id="smsec">${ico('users')}Müştəri seç</button>
      <div class="suggest" id="smsug" style="display:none"></div>`;
    $('#smsec').onclick = musSec;
    if ($('#smsil')) $('#smsil').onclick = () => { C().m = null; posSaxla(); musCiz(); };
  };
  const musSec = () => {
    const mm = modal('Müştəri seç', `<input class="in" id="mx" placeholder="Ad, telefon və ya ünvan…" autocomplete="off"><div id="ml" class="pos-mlist"></div>
      <div style="margin-top:10px;border-top:1px solid var(--line);padding-top:10px"><b style="font-size:13.5px">Yeni müştəri</b>
        <div class="row2" style="margin-top:6px"><input class="in" id="nad" placeholder="Ad Soyad"><input class="in" id="ntel" placeholder="Telefon" inputmode="tel"></div>
        <button class="btn primary" id="nok" style="margin-top:8px">Əlavə et və seç</button></div>`);
    const ciz = () => { const t = azLow($('#mx', mm).value);
      const l = mus.filter(x => x.ad !== PERAKENDE && (!t || azLow([x.ad, x.telefon, x.unvan].join(' ')).includes(t))).slice(0, 40);
      $('#ml', mm).innerHTML = l.map(x => `<div data-id="${x.id}"><b>${esc(x.ad)}</b> <span class="muted">${esc(x.telefon || '')} ${esc(x.unvan || '')}</span>${num(x.qaliq) > 0 ? ` <span class="badge b-amber">borc ${fmt(x.qaliq)}</span>` : ''}</div>`).join('') || '<div class="muted">Tapılmadı</div>';
      $$('[data-id]', mm).forEach(d => d.onclick = () => { const x = mus.find(z => z.id === +d.dataset.id); C().m = { id: x.id, ad: x.ad, telefon: x.telefon }; posSaxla(); closeModal(); musCiz(); $('#sbk').focus(); }); };
    $('#mx', mm).oninput = ciz; ciz(); setTimeout(() => $('#mx', mm).focus(), 50);
    $('#nok', mm).onclick = async () => {
      const ad = $('#nad', mm).value.trim(); if (!ad) return toast('Müştərinin adını yazın');
      try { const n = await q(sb.from('musteriler').insert({ ad, telefon: $('#ntel', mm).value.trim() || null }).select().single());
        mus.push({ id: n.id, ad: n.ad, telefon: n.telefon, qaliq: 0 }); S.cache.musAll = null;
        C().m = { id: n.id, ad: n.ad, telefon: n.telefon }; posSaxla(); closeModal(); musCiz(); toast('Müştəri əlavə olundu');
      } catch (er) { fail(er); }
    };
  };

  // --- səbət
  const tabCiz = () => {
    $('#stabs').innerHTML = P.arr.map((x, i) => `<button class="${i === P.i ? 'on' : ''}" data-tb="${i}">${i + 1}${x.s.length ? `<i>${x.s.reduce((a, z) => a + z.miqdar, 0)}</i>` : ''}</button>`).join('');
    $$('[data-tb]').forEach(b => b.onclick = () => { P.i = +b.dataset.tb; hamisi(); });
  };
  const sebetCiz = () => {
    const s = C().s;
    $('#ssebet').innerHTML = s.length ? `<table class="pos-t"><tbody>${s.map((x, i) => `<tr>
        <td><div class="cell-main">${esc(x.ad)}</div>${x.uyari ? `<div class="cell-sub neg">${esc(x.uyari)}</div>` : ''}</td>
        <td class="pos-say"><button data-az="${i}">−</button><input type="number" min="1" step="1" value="${x.miqdar}" data-mq="${i}"><button data-ar="${i}">+</button></td>
        <td style="width:96px"><input class="in" type="number" min="0" step="0.01" value="${x.qiymet}" data-qy="${i}"></td>
        <td class="n" style="width:90px"><b>${fmt(x.miqdar * x.qiymet, 2)}</b></td>
        <td style="width:30px"><button class="btn sm danger" data-sl="${i}">×</button></td></tr>`).join('')}</tbody></table>`
      : `<div class="pos-bos">🛒<div>Səbət boşdur</div><small>Barkod oxudun və ya sağdan məhsula basın</small></div>`;
    const dey = (i, f) => { f(s[i]); posSaxla(); setTimeout(hesabla); };
    $$('[data-az]').forEach(b => b.onclick = () => dey(+b.dataset.az, x => { x.miqdar = Math.max(1, x.miqdar - 1); }));
    $$('[data-ar]').forEach(b => b.onclick = () => dey(+b.dataset.ar, x => { x.miqdar += 1; }));
    $$('[data-mq]').forEach(el => el.onchange = () => dey(+el.dataset.mq, x => { x.miqdar = Math.max(1, Math.round(num(el.value))); }));
    $$('[data-qy]').forEach(el => el.onchange = () => dey(+el.dataset.qy, x => { x.qiymet = Math.max(0, num(el.value)); }));
    $$('[data-sl]').forEach(b => b.onclick = () => { s.splice(+b.dataset.sl, 1); posSaxla(); hesabla(); });
  };
  const hesabla = () => {
    stokYoxla(); sebetCiz(); tabCiz();
    const c = cem(), e = endirim(), y = yekun(), od = num($('#sode').value);
    $('#scem').textContent = fmt(y, 2) + ' ₼';
    const say = C().s.reduce((a, x) => a + x.miqdar, 0);
    $('#sinfo').innerHTML = `${C().s.length} məhsul · ${fmt(say)} ədəd${e ? ` · endirim ${fmt(e, 2)} ₼` : ''}${od > y + 0.001 && y > 0 ? ` · <b class="pos">qaytarılacaq: ${fmt(od - y, 2)} ₼</b>` : od > 0 && od < y - 0.001 ? ` · <b class="neg">çatmır: ${fmt(y - od, 2)} ₼</b>` : ''}`;
  };
  const stokYoxla = () => C().s.forEach(x => { const p = mehs.find(z => z.id === x.mehsul_id);
    x.uyari = p && p.anbar_izle && x.miqdar > num(p.anbar) ? `Anbarda ${fmt(p.anbar)} ədəd var` : ''; });
  const elaveEt = p => {
    const s = C().s, v = s.find(z => z.mehsul_id === p.id);
    if (v) v.miqdar += 1; else s.push({ mehsul_id: p.id, ad: p.ad, miqdar: 1, qiymet: qy(p, C().qn || 1), maya: p.maya == null ? null : num(p.maya) });
    posSaxla(); hesabla();
    const tr = $$('#ssebet tr')[s.indexOf(v || s[s.length - 1])]; if (tr) { tr.classList.add('yeni'); tr.scrollIntoView({ block: 'nearest' }); }
  };

  // --- məhsul kafelləri
  const katCiz = () => {
    $('#skat').innerHTML = [['', `Hamısı <i>${mehs.length}</i>`], ...kats.map(k => [k, `${esc(k)} <i>${mehs.filter(x => x.kateqoriya === k).length}</i>`])]
      .map(([k, t]) => `<button class="${k === kat ? 'on' : ''}" data-kt="${esc(k)}">${t}</button>`).join('');
    $$('[data-kt]').forEach(b => b.onclick = () => { kat = b.dataset.kt; katCiz(); kafCiz(); });
  };
  const suzulmus = () => { const t = azLow(axt);
    return mehs.filter(x => (!kat || x.kateqoriya === kat) && (!t || azLow([x.ad, x.kod, x.kateqoriya].join(' ')).includes(t))); };
  const kafCiz = () => {
    const l = suzulmus(), n = C().qn || 1;
    $('#skaf').innerHTML = l.length ? l.slice(0, 300).map(x => `<button class="pkaf" data-p="${x.id}"><span class="pk-ad">${esc(x.ad)}</span>
        <span class="pk-alt">${x.anbar_izle ? `<i class="${num(x.anbar) > 0 ? '' : 'yox'}">${fmt(x.anbar)} əd.</i>` : '<i></i>'}<b>${fmt(qy(x, n), 2)}</b></span></button>`).join('')
      : `<div class="muted" style="padding:20px">${mehs.length ? 'Məhsul tapılmadı' : 'Hələ məhsul yoxdur — "Məhsullar" bölməsindən əlavə edin'}</div>`;
    $$('[data-p]', $('#skaf')).forEach(b => b.onclick = () => { elaveEt(mehs.find(z => z.id === +b.dataset.p)); $('#sbk').focus(); });
  };

  // --- sahələr
  const sahelerCiz = () => { $('#sqeyd').value = C().q || ''; $('#sqn').value = String(C().qn || 1); $('#send').value = C().e || ''; $('#sode').value = C().o || ''; };
  const hamisi = () => { sahelerCiz(); musCiz(); hesabla(); kafCiz(); };
  $('#sqeyd').oninput = e => { C().q = e.target.value; posSaxla(); };
  $('#send').oninput = e => { C().e = e.target.value; posSaxla(); hesabla(); };
  $('#sode').oninput = e => { C().o = e.target.value; posSaxla(); hesabla(); };
  const qnDeyis = n => {
    C().qn = n; $('#sqn').value = String(n);
    let yox = 0; C().s.forEach(x => { const p = mehs.find(z => z.id === x.mehsul_id); if (!p) return; if (mQ(p, n) == null && n > 1) yox++; x.qiymet = qy(p, n); });
    if (yox) toast(`${yox} məhsulda "${QA[n - 1]}" yoxdur — əsas qiymət qaldı`, 3000);
    posSaxla(); hesabla(); kafCiz();
  };
  $('#sqn').onchange = e => qnDeyis(+e.target.value);
  $$('[data-ps]').forEach(b => b.onclick = () => {
    const v = b.dataset.ps; C().o = v === 'tam' ? String(yekun()) : String(Math.round((num($('#sode').value) + num(v)) * 100) / 100);
    $('#sode').value = C().o; posSaxla(); hesabla();
  });
  saticiDoldur($('#ssat')).catch(() => {});

  // --- barkod / axtarış
  const bk = $('#sbk'), sug = $('#ssug');
  let sugL = [], sugI = 0;
  const sugGizle = () => { sug.style.display = 'none'; sugL = []; };
  const sugCiz = () => {
    const t = azLow(bk.value);
    if (!t) return sugGizle();
    sugL = mehs.filter(x => azLow([x.ad, x.kod, x.kateqoriya].join(' ')).includes(t))
      .sort((a, b) => (azLow(b.ad).startsWith(t) - azLow(a.ad).startsWith(t)) || a.ad.localeCompare(b.ad, 'az')).slice(0, 12);
    if (sugI >= sugL.length) sugI = 0;
    const n = C().qn || 1;
    sug.innerHTML = sugL.length ? sugL.map((x, i) => `<div class="${i === sugI ? 'on' : ''}" data-si="${i}"><span><b>${esc(x.ad)}</b><small>${esc([x.kateqoriya, x.kod].filter(Boolean).join(' · '))}</small></span>
        ${x.anbar_izle ? `<i class="${num(x.anbar) > 0 ? '' : 'yox'}">${fmt(x.anbar)} əd.</i>` : ''}<em>${fmt(qy(x, n), 2)} ₼</em></div>`).join('')
      : '<div class="bos">Məhsul tapılmadı</div>';
    sug.style.display = '';
    $$('[data-si]', sug).forEach(d => d.onmousedown = e => { e.preventDefault(); sec(sugL[+d.dataset.si]); });
  };
  const sec = x => { elaveEt(x); bk.value = ''; axt = ''; sugGizle(); kafCiz(); bk.focus(); };
  bk.oninput = () => { axt = bk.value; sugI = 0; sugCiz(); kafCiz(); };
  bk.onblur = () => setTimeout(() => { if (document.activeElement !== bk) sugGizle(); }, 150);
  bk.onfocus = () => { if (bk.value.trim()) sugCiz(); };
  const barkodla = t => {
    t = String(t || '').trim(); if (!t) return;
    const x = mehs.find(z => barkodBerabar(z, t)) || (sugL.length ? sugL[sugI] : null);
    if (x) return sec(x);
    toast(`"${t}" tapılmadı`, 2500); bk.select();
  };
  bk.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); barkodla(bk.value); }
    else if (e.key === 'ArrowDown' && sugL.length) { e.preventDefault(); sugI = (sugI + 1) % sugL.length; sugCiz(); }
    else if (e.key === 'ArrowUp' && sugL.length) { e.preventDefault(); sugI = (sugI - 1 + sugL.length) % sugL.length; sugCiz(); }
    else if (e.key === 'Escape') { bk.value = ''; axt = ''; sugGizle(); kafCiz(); }
  };
  $('#scam').onclick = () => kameraOxu(barkodla);

  // --- ödəniş
  const yoxla = () => { if (!C().s.length) { toast('Səbət boşdur'); return false; } return true; };
  const yaz = async (usul, ilkin, ipos) => {
    const c = C(), y = yekun();
    const mid = c.m ? c.m.id : await perakendeMusteri();
    const maya = c.s.every(x => x.maya != null) ? Math.round(c.s.reduce((a, x) => a + x.miqdar * num(x.maya), 0) * 100) / 100 : null;
    const ns = await q(sb.from('satislar').insert({ musteri_id: mid, tarix: $('#starix').value || today(), mal: c.s.map(x => x.ad + (x.miqdar > 1 ? ' ×' + x.miqdar : '')).join(', ').slice(0, 500),
      deyer: y, maya, qeyd: c.q.trim() || null, isci_id: $('#ssat').value ? +$('#ssat').value : null, odenis_usulu: usul, ilkin, ilkin_pos: ipos }).select().single());
    await q(sb.from('satis_mallari').insert(c.s.map(x => ({ satis_id: ns.id, mehsul_id: x.mehsul_id, ad: x.ad, miqdar: x.miqdar, qiymet: x.qiymet, maya: x.maya }))));
    return ns;
  };
  const bitdi = (ns, od) => {
    const y = yekun(), qay = od > y ? od - y : 0;
    P.arr[P.i] = { s: [], m: null, q: '', qn: 1, e: '', o: '' }; posSaxla(); S.cache = {};
    mehs.forEach(p => { const sat = ns._mallar && ns._mallar.find(z => z.mehsul_id === p.id); if (sat && p.anbar_izle) p.anbar = num(p.anbar) - sat.miqdar; });
    hamisi();
    const m = modal('Satış yazıldı', `<div class="pos-bitdi"><div class="muted">${esc(ns.satis_no || '')} · ${esc(ns.odenis_usulu)}</div><b>${fmt(y, 2)} ₼</b>
      ${qay > 0.001 ? `<div class="pos-qay">Qaytarılacaq: <b>${fmt(qay, 2)} ₼</b></div>` : ''}</div>`,
      `<button class="btn" id="bcek">${ico('print')}Çek çap et</button><button class="btn primary" id="byeni">Yeni satış (Enter)</button>`);
    $('#bcek', m).onclick = () => { closeModal(); location.hash = '#/cek/' + ns.id; };
    $('#byeni', m).onclick = () => { closeModal(); bk.focus(); };
    setTimeout(() => $('#byeni', m).focus(), 50);
  };
  let mesgul = false;
  const ode = async usul => {
    if (mesgul || !yoxla()) return;
    const y = yekun(), od = num($('#sode').value);
    if (usul === 'Borc') {
      return yeniSatis(C().m ? C().m.id : null, { setirler: C().s.map(x => ({ mehsul_id: x.mehsul_id, ad: x.ad, miqdar: x.miqdar, qiymet: x.qiymet, maya: x.maya })),
        deyer: y, qeyd: C().q, isci: $('#ssat').value, tarix: $('#starix').value, usul: 'Borc',
        onSaved: ns => { ns._mallar = C().s.map(x => ({ ...x })); bitdi(ns, 0); } });
    }
    if (usul === 'Parçalı') return parcaliModal(y);
    if (usul === 'Nağd' && od > 0 && od < y - 0.001) { toast(`Ödənilən ${fmt(od, 2)} ₼ azdır. Qalanı borca yazmaq üçün "Kredit / borc" seçin.`, 4500); return; }
    mesgul = true;
    try { const mal = C().s.map(x => ({ ...x })); const ns = await yaz(usul, y, usul === 'POS' ? y : 0); ns._mallar = mal; bitdi(ns, usul === 'Nağd' ? od : 0); }
    catch (er) { fail(er); } finally { mesgul = false; }
  };
  const parcaliModal = y => {
    const m = modal('Parçalı ödəniş', `<div class="pos-bitdi" style="margin-bottom:12px"><span class="muted">Ödəniləcək</span><b>${fmt(y, 2)} ₼</b></div>
      <div class="row2"><div class="field"><label class="f">Nağd</label><input class="in" type="number" min="0" step="0.01" id="pn"></div>
      <div class="field"><label class="f">Kartla (POS)</label><input class="in" type="number" min="0" step="0.01" id="pp"></div></div>
      <div class="muted" id="pinfo" style="font-size:13px"></div>`,
      `<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="pok">Satışı yaz</button>`);
    const pn = $('#pn', m), pp = $('#pp', m);
    const info = () => { const qal = Math.round((y - num(pn.value) - num(pp.value)) * 100) / 100;
      $('#pinfo', m).innerHTML = qal > 0.001 ? (C().m ? `Qalan <b class="neg">${fmt(qal, 2)} ₼</b> müştərinin borcuna yazılacaq` : `Qalan <b class="neg">${fmt(qal, 2)} ₼</b> — borca yazmaq üçün əvvəlcə müştəri seçin`)
        : qal < -0.001 ? `<b class="neg">${fmt(-qal, 2)} ₼ artıqdır</b>` : '<b class="pos">Tam ödənilir</b>'; };
    pn.oninput = () => { if (document.activeElement === pn && pp.value === '') {} info(); };
    pp.oninput = () => { if (pn.value === '') pn.value = Math.max(0, Math.round((y - num(pp.value)) * 100) / 100); info(); };
    info(); setTimeout(() => pp.focus(), 50);
    $('#pok', m).onclick = async () => {
      const n = num(pn.value), k = num(pp.value), cm = Math.round((n + k) * 100) / 100;
      if (cm > y + 0.001) return toast('Ödənilən məbləğ satışdan çoxdur');
      if (cm < y - 0.001 && !C().m) return toast('Borc qalırsa müştəri seçilməlidir');
      $('#pok', m).disabled = true;
      try { const mal = C().s.map(x => ({ ...x })); const ns = await yaz('Parçalı', cm, k); ns._mallar = mal; closeModal(); bitdi(ns, 0); }
      catch (er) { fail(er); $('#pok', m).disabled = false; }
    };
  };
  $$('[data-od]').forEach(b => b.onclick = () => ode(b.dataset.od));

  // --- klaviatura
  if (!S.posKlav) {
    S.posKlav = true;
    document.addEventListener('keydown', e => {
      if (!location.hash.startsWith('#/sat') || !S.posOde) return;
      if ($('#modal-root').innerHTML && !['Enter'].includes(e.key)) return;
      if (e.key === 'F8') { e.preventDefault(); S.posOde('Nağd'); }
      else if (e.key === 'F9') { e.preventDefault(); S.posOde('POS'); }
      else if (e.key === 'F10') { e.preventDefault(); S.posOde('Borc'); }
      else if (e.key === 'F6') { e.preventDefault(); S.posOde('Parçalı'); }
      else if (e.key === 'F2') { e.preventDefault(); S.posQn(); }
    });
  }
  S.posOde = ode; S.posQn = () => qnDeyis((C().qn || 1) % 4 + 1);

  katCiz(); hamisi(); bk.focus();
}

/* =====================================================================
   MÜHASİBAT FİRMASI — qaimələr, ƏDV əvəzləşməsi, idxal/ixrac, bank,
   əmək haqqı, mənfəət/zərər, kontragentlər (sahe = 'muhasibat')
   ===================================================================== */
const muhFirma = () => !!(S.magaza && S.magaza.sahe === 'muhasibat');
const NAV_M = [['cedvel', 'Əvəzləşmə', 'doc'], ['bugun', 'Panel', 'panel'], ['qaime', 'Qaimələr', 'doc'], ['akt', 'Alış aktları', 'clip'],
  ['odenis', 'Ödənişlər', 'exp'], ['gozl', 'Gözləyən ödənişlər', 'hist'], ['bank', 'Bank və kassa', 'kassaI'], ['kontragent', 'Kontragentlər', 'users'],
  ['gomruk', 'Gömrük', 'box'], ['beyan', 'İllik bəyannamə', 'doc'], ['msatis', 'Aylıq satış', 'chart'], ['budce', 'Büdcə ödənişləri', 'wallet'], ['edv', 'ƏDV hesabatı', 'chart'], ['edvbeyan', 'ƏDV bəyannaməsi', 'doc'], ['omv', 'ÖMV bəyannaməsi', 'doc'], ['depozit', 'ƏDV depozit', 'wallet'], ['emek', 'Əmək haqqı', 'worker'], ['hesab', 'Hesabatlar', 'trend'], ['xeber', 'Xəbərdarlıqlar', 'hist'],
  ['jurnal', 'Jurnal', 'hist'], ['heyet', 'İstifadəçilər', 'users'], ['ayarlar', 'Ayarlar', 'gear'], ['evez', 'ƏDV əvəzləşməsi', 'doc'], ['mz', 'Mənfəət / Zərər', 'trend'], ['yaz', 'Qaimə yaz', 'plus'], ['malk', 'Mal kataloqu', 'box'], ['muqlar', 'Müqavilələr', 'doc'], ['vteqvim', 'Vergi təqvimi', 'hist'], ['esasv', 'Əsas vəsaitlər', 'box'], ['anbarm', 'Mal ehtiyatları', 'box'], ['muhuc', 'Mühasibat uçotu', 'trend']];
const NAVBOLME_M = [['Əsas', ['bugun', 'xeber', 'vteqvim', 'cedvel', 'kontragent', 'bank']], ['Sənədlər', ['qaime', 'yaz', 'muqlar', 'malk', 'akt', 'gomruk']],
  ['Vergi və ödənişlər', ['odenis', 'gozl', 'budce', 'edv', 'edvbeyan', 'omv', 'evez', 'depozit']], ['Əmək haqqı və satış', ['emek', 'msatis']], ['Aktivlər', ['esasv', 'anbarm']], ['Hesabatlar', ['muhuc', 'hesab', 'mz', 'beyan']], ['Sistem', ['heyet', 'ayarlar', 'jurnal']]];
const MUH_SEHIFE = ['muhuc', 'esasv', 'anbarm', 'vteqvim', 'gozl', 'muqlar', 'omv', 'edvbeyan', 'beyan', 'msatis', 'budce', 'yaz', 'malk', 'cedvel', 'bugun', 'qaime', 'akt', 'odenis', 'bank', 'kontragent', 'gomruk', 'edv', 'depozit', 'emek', 'hesab', 'xeber', 'evez', 'mz', 'mpanel', 'gelen', 'geden'];
const r2 = v => Math.round((num(v) + Number.EPSILON) * 100) / 100;
const aylarSiyahi = (n = 24) => { const d = new Date(); d.setDate(1); const o = [];
  for (let i = 0; i < n; i++) { o.push(iso(d).slice(0, 7) + '-01'); d.setMonth(d.getMonth() - 1); } return o; };
const ayOpt = (sec, hamisi) => (hamisi ? `<option value="">Bütün aylar</option>` : '') + aylarSiyahi().map(a => `<option value="${a}" ${a === sec ? 'selected' : ''}>${ayAdi(a)}</option>`).join('');
const ayinSonu = a => { const d = new Date(a + 'T00:00:00'); d.setMonth(d.getMonth() + 1); d.setDate(0); return iso(d); };
const kecenAy = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return iso(d); };
const qisaAd = t => String(t || '').replace(/MƏHDUD MƏSULİYYƏTLİ CƏMİYYƏTİ/gi, 'MMC').replace(/AÇIQ SƏHMDAR CƏMİYYƏTİ/gi, 'ASC').replace(/QAPALI SƏHMDAR CƏMİYYƏTİ/gi, 'QSC').replace(/\s+/g, ' ').trim();
const qaimeNo = r => [r.seriya, r.nomre].filter(Boolean).join(' ') || '—';
const odenisBadge = r => num(r.qaliq) <= 0.005 ? '<span class="badge b-green">Ödənilib</span>' : num(r.odenilib) > 0 ? '<span class="badge b-amber">Qismən</span>' : '<span class="badge b-gray">Ödənilməyib</span>';
const xlsxEndir = (ad, sheets) => { const a = document.createElement('a'); a.href = URL.createObjectURL(xlsxYarat(sheets)); a.download = ad.replace(/[^\wəöüğıçşƏÖÜĞIÇŞ .-]/g, '') + '.xlsx'; document.body.appendChild(a); a.click(); a.remove(); };
async function bankHesablari() { return S.cache.bh || (S.cache.bh = await q(sb.from('bank_hesablari').select('*').order('id'))); }

/* ---------- Panel ---------- */
async function pageMPanel() {
  const ad0 = String(S.ad || '').split(/[\s@]/)[0];
  shell('bugun', 'İdarəetmə paneli', `${ad0 ? 'Xoş gəlmisiniz, ' + esc(ad0) + ' · ' : ''}${ayAdi(today())}`, '');
  const ay = ayBasi(today()), son = ayinSonu(ay), ayArt = (a, n) => { const [Y, M] = a.split("-").map(Number), t = Y * 12 + M - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, "0")}-01`; }, il0 = ayArt(ay, -11);
  const [qm, od, bh, be, qo, gm, eh, X] = await Promise.all([
    all(() => sb.from('v_qaimeler').select('id,istiqamet,tarix,esas,edv,edvsiz,cem,odenilib,qaliq,kontragent,voen,ilkin').order('id')),
    all(() => sb.from('v_qaime_odenisleri').select('istiqamet,tarix,mebleg,edv,hesab_id').gte('tarix', ay).lte('tarix', son).order('id')),
    bankHesablari(),
    all(() => sb.from('bank_emeliyyatlari').select('hesab_id,nov,mebleg').order('id')),
    all(() => sb.from('qaime_odenisleri').select('mebleg,hesab_id,qaime_id').order('id')),
    all(() => sb.from('gomruk').select('nov,tarix,edv').gte('tarix', ay).lte('tarix', son).order('id')),
    all(() => sb.from('emek_haqqi').select('hesablanan,dsmf_isveren,issizlik_isveren,tibbi_isveren').eq('ay', ay).order('id')),
    xeberdarliqlar().catch(() => []),
  ]);
  S.xeber = { m: S.magaza.id, n: X.length }; if ($('#lgzs')) { $('#lgzs').textContent = X.length; $('#lgzs').hidden = !X.length; }
  if (!location.hash.startsWith('#/bugun')) return;
  const qmH = qm.filter(x => !x.ilkin);   // ilkin qalıqlar dövriyyəyə yox, yalnız borclara daxildir
  const buAy = qmH.filter(x => x.tarix >= ay && x.tarix <= son);
  const sum = (l, k) => l.reduce((a, x) => a + num(x[k]), 0);
  const g = buAy.filter(x => x.istiqamet === 'gelen'), d = buAy.filter(x => x.istiqamet === 'geden');
  const hesablanmis = sum(d, 'edv'), evez = sum(od.filter(x => x.istiqamet === 'gelen'), 'edv') + sum(gm.filter(x => x.nov === 'idxal'), 'edv');
  const kred = qm.filter(x => x.istiqamet === 'gelen' && num(x.qaliq) > 0), deb = qm.filter(x => x.istiqamet === 'geden' && num(x.qaliq) > 0);
  const qIstiq = new Map(qm.map(x => [x.id, x.istiqamet]));
  const bankQ = h => { let s = num(h.ilkin_qaliq);
    be.filter(x => x.hesab_id === h.id).forEach(x => { s += x.nov === 'Mədaxil' ? num(x.mebleg) : -num(x.mebleg); });
    qo.filter(x => x.hesab_id === h.id).forEach(x => { s += qIstiq.get(x.qaime_id) === 'geden' ? num(x.mebleg) : -num(x.mebleg); });
    return s; };
  const edvF = hesablanmis - evez;
  const pk = (i, ton, l, v, c, href, cls = '') => `<a class="card pk" href="${href}"><span class="pk-ico pk-${ton}">${ico(i)}</span><div><div class="lbl">${l}</div><div class="val ${cls}">${v}</div><div class="cmp">${c}</div></div></a>`;
  const ki = (l, v, c) => `<div class="pk-k"><span>${l}</span><b>${v}</b><small>${c}</small></div>`;
  // aylar üzrə alış / satış (son 12 ay)
  const aylar = Array.from({ length: 12 }, (_, i) => ayArt(il0, i));
  const ayS = aylar.map(a => { const e = ayinSonu(a), l = qmH.filter(x => x.tarix >= a && x.tarix <= e);
    return { a, al: sum(l.filter(x => x.istiqamet === 'gelen'), 'cem'), sat: sum(l.filter(x => x.istiqamet === 'geden'), 'cem') }; });
  const son5 = [...qmH].sort((a, b) => String(b.tarix).localeCompare(String(a.tarix)) || b.id - a.id).slice(0, 6);
  $('#page').innerHTML = `<div class="pk-grid">
      ${pk('kassaI', 'mavi', 'Bank qalığı', man(bh.reduce((a, h) => a + bankQ(h), 0)), `${bh.length} hesab`, '#/bank')}
      ${pk('exp', 'qirmizi', 'Təchizatçılara borc', man(sum(kred, 'qaliq')), `${kred.length} ödənilməmiş qaimə`, '#/kontragent', 'neg')}
      ${pk('wallet', 'yasil', 'Alıcıların borcu', man(sum(deb, 'qaliq')), `${deb.length} ödənilməmiş qaimə`, '#/kontragent')}
      ${pk('chart', 'narinci', 'ƏDV — bu ay', man(edvF), `hesablanmış ${man(hesablanmis)} − əvəzləşən ${man(evez)}`, '#/edv', edvF > 0 ? 'neg' : '')}</div>
    <div class="card pk-sira">
      ${ki('Gələn qaimələr — bu ay', man(sum(g, 'cem')), `${g.length} qaimə · ƏDV ${man(sum(g, 'edv'))}`)}
      ${ki('Gedən qaimələr — bu ay', man(sum(d, 'cem')), `${d.length} qaimə · ƏDV ${man(sum(d, 'edv'))}`)}
      ${ki('Əmək haqqı fondu — bu ay', man(sum(eh, 'hesablanan')), `işəgötürən payı ${man(sum(eh, 'dsmf_isveren') + sum(eh, 'issizlik_isveren') + sum(eh, 'tibbi_isveren'))}`)}
      ${ki('Bu ay ödənilib (gələn)', man(sum(od.filter(x => x.istiqamet === 'gelen'), 'mebleg')), `o cümlədən ƏDV ${man(sum(od.filter(x => x.istiqamet === 'gelen'), 'edv'))}`)}</div>
    <div class="pk-iki">
      <div class="card"><div class="pk-bas"><h3>Aylar üzrə alış və satış</h3><div class="pk-leg"><span><i style="background:#1660d6"></i>Alış (gələn)</span><span><i style="background:#c96a0c"></i>Satış (gedən)</span></div></div>
        <div class="pk-chart" id="pkc">${ayQrafik(ayS)}<div class="pk-tip" id="pktip"></div></div>
        <details class="pk-cedvel"><summary>Cədvəl kimi</summary><table class="t" data-flt="0"><thead><tr><th>Ay</th><th class="n">Alış</th><th class="n">Satış</th></tr></thead>
          <tbody>${ayS.map(x => `<tr><td>${ayAdi(x.a)}</td><td class="n">${fmt(x.al, 2)}</td><td class="n">${fmt(x.sat, 2)}</td></tr>`).join('')}</tbody></table></details></div>
      <div class="card" style="padding:0"><div class="pk-bas" style="padding:18px 20px 0"><h3>Xəbərdarlıqlar</h3>${X.length > 6 ? `<a href="#/xeber">Hamısı (${X.length}) →</a>` : ''}</div>${X.length ? xeberSiyahi(X.slice(0, 6)) : '<div class="empty muted" style="padding:24px">Hər şey qaydasındadır</div>'}</div></div>
    <div class="pk-iki">
      <div class="card" style="padding:0"><div class="pk-bas" style="padding:18px 20px 0"><h3>Son qaimələr</h3><a href="#/qaime">Hamısı →</a></div>
        ${son5.length ? `<table class="t" data-flt="0"><tbody>${son5.map(x => `<tr><td><div class="cell-main">${esc(qisaAd(x.kontragent) || x.voen || '—')}</div><div class="cell-sub">${fd(x.tarix)} · ${x.istiqamet === 'gelen' ? 'Gələn' : 'Gedən'}</div></td>
          <td class="n"><b class="${x.istiqamet === 'gelen' ? 'neg' : 'pos'}">${x.istiqamet === 'gelen' ? '−' : '+'}${fmt(x.cem, 2)}</b></td></tr>`).join('')}</tbody></table>` : '<div class="empty muted" style="padding:24px">Hələ qaimə yoxdur</div>'}</div>
      <div class="card" style="padding:0"><div class="pk-bas" style="padding:18px 20px 0"><h3>Ən böyük borclar</h3><div class="seg" id="pkb"><button data-b="k" class="on">Təchizatçılar</button><button data-b="d">Alıcılar</button></div></div>
        <div id="pkbl">${kontrSiyahi(kred)}</div></div></div>`;
  $$('#pkb button').forEach(b => b.onclick = () => { $$('#pkb button').forEach(x => x.classList.toggle('on', x === b)); $('#pkbl').innerHTML = kontrSiyahi(b.dataset.b === 'k' ? kred : deb); });
  // qrafik üzərində ipucu
  const tip = $('#pktip'), box = $('#pkc');
  $$('[data-pm]', box).forEach(r => {
    r.onmouseenter = () => { const x = ayS[+r.dataset.pm]; tip.innerHTML = `<b>${ayAdi(x.a)}</b><div><i style="background:#1660d6"></i>Alış <span>${fmt(x.al, 2)}</span></div><div><i style="background:#c96a0c"></i>Satış <span>${fmt(x.sat, 2)}</span></div>`;
      tip.style.display = 'block'; const bb = r.getBoundingClientRect(), cb = box.getBoundingClientRect();
      let L = bb.left - cb.left + bb.width / 2 - tip.offsetWidth / 2; L = Math.max(0, Math.min(L, cb.width - tip.offsetWidth)); tip.style.left = L + 'px';
      $$('.pk-hov', box).forEach(z => z.classList.toggle('on', z === r)); };
    r.onmouseleave = () => { tip.style.display = 'none'; r.classList.remove('on'); };
  });
}
// 12 aylıq qruplaşdırılmış sütun qrafiki (SVG)
function ayQrafik(ayS) {
  const W = 640, H = 220, pl = 48, pr = 8, pt = 10, pb = 26, iw = W - pl - pr, ih = H - pt - pb;
  const mx = Math.max(1, ...ayS.map(x => Math.max(x.al, x.sat)));
  const p10 = 10 ** Math.floor(Math.log10(mx)), adim = [1, 2, 2.5, 5, 10].map(k => k * p10).find(s => mx / s <= 4) || p10 * 10, top = Math.ceil(mx / adim) * adim;
  const y = v => pt + ih - (v / top) * ih, slot = iw / ayS.length, bw = Math.min(16, (slot - 10) / 2);
  const qisa = v => v >= 1e6 ? fmt(v / 1e6, 1) + ' mln' : v >= 1e3 ? fmt(v / 1e3, v >= 1e4 ? 0 : 1) + ' min' : fmt(v, 0);
  const sut = (x, v, c) => { if (v <= 0) return ''; const yy = y(v), h = pt + ih - yy, r = Math.min(4, h);
    return `<path d="M${x} ${pt + ih}V${yy + r}Q${x} ${yy} ${x + r} ${yy}H${x + bw - r}Q${x + bw} ${yy} ${x + bw} ${yy + r}V${pt + ih}Z" fill="${c}"/>`; };
  const AY = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'İyn', 'İyl', 'Avq', 'Sen', 'Okt', 'Noy', 'Dek'];
  let s = `<svg viewBox="0 0 ${W} ${H}" class="pk-svg" role="img" aria-label="Son 12 ay üzrə alış və satış">`;
  for (let v = 0; v <= top + 1e-9; v += adim) s += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${v ? '#e8edf4' : '#c9d3e0'}"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end" class="pk-ax">${qisa(v)}</text>`;
  ayS.forEach((m, i) => { const x0 = pl + i * slot, c = x0 + slot / 2;
    s += `<rect class="pk-hov" data-pm="${i}" x="${x0 + 2}" y="${pt}" width="${slot - 4}" height="${ih}" rx="6"/>`;
    s += sut(c - bw - 1, m.al, '#1660d6') + sut(c + 1, m.sat, '#c96a0c');
    s += `<text x="${c}" y="${H - 8}" text-anchor="middle" class="pk-ax">${AY[+m.a.slice(5, 7) - 1]}</text>`; });
  return s + '</svg>';
}
function kontrSiyahi(l) {
  const m = new Map(); l.forEach(x => { const k = x.voen || x.kontragent; const o = m.get(k) || { ad: x.kontragent || x.voen, voen: x.voen, s: 0, n: 0 }; o.s += num(x.qaliq); o.n++; m.set(k, o); });
  const top = [...m.values()].sort((a, b) => b.s - a.s).slice(0, 8);
  return top.length ? `<table class="t"><tbody>${top.map(o => `<tr><td><div class="cell-main">${esc(qisaAd(o.ad) || '—')}</div><div class="cell-sub">${esc(o.voen || '')} · ${o.n} qaimə</div></td><td class="n"><b>${fmt(o.s, 2)}</b></td></tr>`).join('')}</tbody></table>`
    : '<div class="empty muted" style="padding:20px">Borc yoxdur</div>';
}

/* ---------- Qaimələr ---------- */
async function pageQaimeler(ist, params) {
  const gelen = ist === 'gelen', w = canWrite();
  const ay = params.has('ay') ? params.get('ay') : '', yalniz = params.get('q') === '1';
  shell(ist, gelen ? 'Gələn qaimələr' : 'Gedən qaimələr', '', `<select class="in" id="qay" style="width:auto">${ayOpt(ay, true)}</select>
    <label style="display:flex;align-items:center;gap:6px;font-size:13.5px;white-space:nowrap"><input type="checkbox" id="qyal" ${yalniz ? 'checked' : ''}> Ödənilməmiş</label>
    ${w ? `<button class="btn" id="qidx">${ico('up')}İdxal</button><button class="btn" id="qyeni" title="Portalda qeydiyyatda olan qaimə-fakturanı yekun məbləğlərlə əl ilə daxil etmək">${ico('plus')}Əl ilə əlavə et</button>` : ''}`);
  const yol = () => { const p = new URLSearchParams(); if ($('#qay').value) p.set('ay', $('#qay').value); if ($('#qyal').checked) p.set('q', '1'); location.hash = `#/${ist}?${p}`; };
  $('#qay').onchange = yol; $('#qyal').onchange = yol;
  if ($('#qidx')) $('#qidx').onclick = () => qaimeIdxal(ist);
  if ($('#qyeni')) $('#qyeni').onclick = () => qaimeForm(ist, null);
  const rows = await all(() => { let s = sb.from('v_qaimeler').select('*').eq('istiqamet', ist); if (ay) s = s.gte('tarix', ay).lte('tarix', ayinSonu(ay)); return s.order('tarix', { ascending: false }).order('id', { ascending: false }); });
  const list = yalniz ? rows.filter(r => num(r.qaliq) > 0.005) : rows;
  const sum = k => list.reduce((a, r) => a + num(r[k]), 0);
  $('.topbar .sub').textContent = `${list.length} qaimə · cəmi ${man(sum('cem'))} · qalıq ${man(sum('qaliq'))}`;
  $('#page').innerHTML = list.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Tarix</th><th>Seriya / №</th><th>VÖEN</th><th>${gelen ? 'Təchizatçı' : 'Alıcı'}</th>
      <th class="n">Əsas</th><th class="n">ƏDV</th><th class="n hide-m">ƏDV-siz</th><th class="n">Cəm</th><th class="n">Ödənilib</th><th class="n">Qalıq</th><th>Vəziyyət</th></tr></thead>
    <tbody>${list.map(r => `<tr class="click" data-q="${r.id}"><td>${fd(r.tarix)}</td><td>${esc(qaimeNo(r))}</td><td class="muted">${esc(r.voen || '')}</td><td>${esc(qisaAd(r.kontragent))}</td>
      <td class="n">${fmt(r.esas, 2)}</td><td class="n">${fmt(r.edv, 2)}</td><td class="n hide-m">${fmt(r.edvsiz, 2)}</td><td class="n"><b>${fmt(r.cem, 2)}</b></td>
      <td class="n">${fmt(r.odenilib, 2)}</td><td class="n"><b class="${num(r.qaliq) > 0.005 ? 'neg' : ''}">${fmt(r.qaliq, 2)}</b></td><td>${odenisBadge(r)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td>${list.length} qaimə</td><td></td><td></td><td></td><td class="n">${fmt(sum('esas'), 2)}</td><td class="n">${fmt(sum('edv'), 2)}</td><td class="n hide-m">${fmt(sum('edvsiz'), 2)}</td>
      <td class="n">${fmt(sum('cem'), 2)}</td><td class="n">${fmt(sum('odenilib'), 2)}</td><td class="n">${fmt(sum('qaliq'), 2)}</td><td></td></tr></tfoot></table></div>`
    : `<div class="card empty" style="padding:40px 20px"><div style="font-size:17px;font-weight:600;margin-bottom:6px">Qaimə yoxdur</div>
       <div class="muted">"İdxal" ilə e-taxes faylını yükləyin.</div></div>`;
  $$('[data-q]').forEach(tr => tr.onclick = () => qaimeKart(rows.find(r => r.id === +tr.dataset.q)));
}

function qaimeForm(ist, r) {
  const gelen = ist === 'gelen';
  const m = modal(r ? 'Qaiməni düzəlt' : (gelen ? 'Gələn qaiməni əl ilə əlavə et' : 'Gedən qaiməni əl ilə əlavə et'), `<form id="qf">
    ${!r && !gelen ? '<div class="banner b-amber-bg" style="margin:0 0 12px;font-size:13px">Mallarla qaimə yazmaq və e-taxes üçün paket almaq üçün <a href="#/yaz/yeni">Qaimə yaz</a> bölməsindən istifadə edin. Bu forma yalnız yekun məbləğləri qeyd edir.</div>' : ''}
    <div class="row2"><div class="field"><label class="f">${gelen ? 'Təchizatçının' : 'Alıcının'} VÖEN-i</label><input class="in" name="voen" value="${esc(r && r.voen || '')}" inputmode="numeric" maxlength="10"></div>
      <div class="field"><label class="f">${gelen ? 'Təchizatçı' : 'Alıcı'}</label><input class="in" name="kontr" value="${esc(r && r.kontragent || '')}" list="kontrlist"><datalist id="kontrlist"></datalist></div></div>
    <div class="row3"><div class="field"><label class="f">Seriya</label><input class="in" name="seriya" value="${esc(r && r.seriya || '')}"></div>
      <div class="field"><label class="f">Nömrə</label><input class="in" name="nomre" value="${esc(r && r.nomre || '')}"></div>
      <div class="field"><label class="f">Tarix</label><input class="in" type="date" name="tarix" value="${r ? r.tarix : today()}" required></div></div>
    <div class="row3"><div class="field"><label class="f">Əsas məbləğ (ƏDV-yə cəlb olunan)</label><input class="in" type="number" step="0.01" min="0" name="esas" value="${r ? r.esas : ''}" required></div>
      <div class="field"><label class="f">ƏDV <a href="#" id="edv18" style="font-weight:400;font-size:12px">18% hesabla</a></label><input class="in" type="number" step="0.01" min="0" name="edv" value="${r ? r.edv : ''}"></div>
      <div class="field"><label class="f">ƏDV-yə cəlb olunmayan</label><input class="in" type="number" step="0.01" min="0" name="edvsiz" value="${r && num(r.edvsiz) ? r.edvsiz : ''}"></div></div>
    <div class="field"><label class="f">Qeyd</label><input class="in" name="qeyd" value="${esc(r && r.qeyd || '')}"></div></form>`,
    `${r ? '<button class="btn danger" id="sil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#qf', m);
  q(sb.from('kontragentler').select('voen,ad').order('ad')).then(l => {
    $('#kontrlist', m).innerHTML = l.map(x => `<option value="${esc(x.ad)}">${esc(x.voen || '')}</option>`).join('');
    f.voen.onchange = () => { const k = l.find(x => x.voen === f.voen.value.trim()); if (k && !f.kontr.value) f.kontr.value = k.ad; };
    f.kontr.onchange = () => { const k = l.find(x => x.ad === f.kontr.value.trim()); if (k && !f.voen.value) f.voen.value = k.voen || ''; };
  }).catch(() => {});
  $('#edv18', m).onclick = e => { e.preventDefault(); f.edv.value = r2(num(f.esas.value) * 0.18); };
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const v = { istiqamet: ist, voen: f.voen.value.trim() || null, kontragent: f.kontr.value.trim() || null, seriya: f.seriya.value.trim() || null, nomre: f.nomre.value.trim() || null,
      tarix: f.tarix.value, esas: r2(f.esas.value), edv: r2(f.edv.value), edvsiz: r2(f.edvsiz.value), qeyd: f.qeyd.value.trim() || null };
    try {
      if (r) await q(sb.from('qaimeler').update(v).eq('id', r.id)); else await q(sb.from('qaimeler').insert(v));
      if (v.voen && v.kontragent) await kontragentSaxla([{ voen: v.voen, ad: v.kontragent }]);
      closeModal(); toast('Yadda saxlanıldı'); refresh();
    } catch (er) { fail(er); }
  };
  if ($('#sil', m)) $('#sil', m).onclick = async () => {
    if (!await tesdiq(`Qaimə ${qaimeNo(r)} və onun ödənişləri silinsin?`)) return;
    try { await q(sb.from('qaimeler').delete().eq('id', r.id)); closeModal(); toast('Silindi'); refresh(); } catch (er) { fail(er); }
  };
}
async function kontragentSaxla(list) {
  const var_ = await all(() => sb.from('kontragentler').select('voen').order('id'));
  const v = new Set(var_.map(x => x.voen)), yeni = [];
  list.forEach(x => { if (x.voen && !v.has(x.voen)) { v.add(x.voen); yeni.push({ voen: x.voen, ad: x.ad || x.voen }); } });
  for (const h of hisse(yeni, 500)) await q(sb.from('kontragentler').insert(h));
  return yeni.length;
}

// Bir və ya bir neçə qaiməni bir ödənişlə ödəmək: məbləğ köhnə qaimələrdən başlayaraq paylanır, sonuncu qismən ödənir.
// ƏDV hissəsi hər qaimənin öz ƏDV nisbəti ilə hesablanır (ƏDV-dən azad mal olan qaimədə ƏDV az, əsas çox olur).
// Gözləmədə olan ödənişlər: bankda yaradılıb, sahibkarın təsdiqini gözləyir. Təsdiqlənənədək qaiməni ödənilmiş saymır.
// Saxlanma: ayarlarda "gozl:<id>" açarı ilə — { ist, voen, kontragent, tarix, hesab_id, qeyd, setir: [{ qaime_id, mebleg, edv }], yaradan, vaxt }
const GOZL = {
  hamisi: async () => (await all(() => sb.from('ayarlar').select('acar,deyer').like('acar', 'gozl:%').order('acar'))).map(x => { try { return { ...JSON.parse(x.deyer), id: +x.acar.slice(5) }; } catch (_) { return null; } }).filter(Boolean),
  yaz: async g => { const id = g.id || Date.now(), v = { ...g }; delete v.id; await q(sb.from('ayarlar').insert({ acar: 'gozl:' + id, deyer: JSON.stringify(v) })); S.cache.ayar = null; S.gozlSay = null; return id; },
  sil: async id => { await q(sb.from('ayarlar').delete().eq('acar', 'gozl:' + id)); S.cache.ayar = null; S.gozlSay = null; },
  // tapşırıqdan yalnız bir qaiməni çıxar (qalanları gözləmədə qalır)
  cixar: async (g, qid) => { const qalan = (g.setir || []).filter(x => x.qaime_id !== qid);
    if (!qalan.length) return GOZL.sil(g.id);
    const v = { ...g, setir: qalan }; delete v.id;
    await q(sb.from('ayarlar').update({ deyer: JSON.stringify(v) }).eq('acar', 'gozl:' + g.id)); S.cache.ayar = null; S.gozlSay = null; },
  // qaimə üzrə gözləyən məbləğ (yeni ödəniş paylananda çıxılır)
  qaimeUzre: async () => { const M = new Map(); (await GOZL.hamisi()).forEach(g => (g.setir || []).forEach(x => { const o = M.get(x.qaime_id) || { m: 0, e: 0 }; o.m += num(x.mebleg); o.e += num(x.edv); M.set(x.qaime_id, o); })); return M; },
  // butov verilibsə: g tapşırığın bir hissəsidir — yalnız həmin qaimələr tapşırıqdan çıxarılır
  tesdiq: async (g, tarix, butov) => {
    await q(sb.from('qaime_odenisleri').insert((g.setir || []).map(x => ({ qaime_id: x.qaime_id, tarix, mebleg: r2(x.mebleg), edv: r2(x.edv), hesab_id: g.hesab_id || null, qeyd: g.qeyd || null }))));
    if (butov) { let b = butov; for (const x of g.setir) { await GOZL.cixar(b, x.qaime_id); b = { ...b, setir: b.setir.filter(y => y.qaime_id !== x.qaime_id) }; } } else await GOZL.sil(g.id);
    S.cache.bh = null; } };
async function gozlTesdiqModal(g, sonra, butov) {
  const cem = r2((g.setir || []).reduce((t, x) => t + num(x.mebleg), 0));
  const m = modal('Ödənişi təsdiqlə', `<p style="margin-top:0">${esc(qisaAd(g.kontragent || ''))} — <b>${fmt(cem, 2)} ₼</b>, ${(g.setir || []).length} qaimə.</p>
    <div class="field"><label class="f">Ödəniş tarixi (bankda təsdiq edildiyi tarix)</label><input class="in" type="date" id="gzt" value="${today()}"></div>
    <p class="muted" style="font-size:12.5px">Təsdiqdən sonra ödəniş qaimə-fakturalar üzrə uçota alınır, əvəzləşmə və qalıq hesabatlarında əks olunur.</p>`,
    '<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="gzok">Təsdiqlə</button>');
  $('#gzok', m).onclick = async () => { $('#gzok', m).disabled = true;
    try { await GOZL.tesdiq(g, $('#gzt', m).value || today(), butov); closeModal(); toast('Ödəniş təsdiqləndi'); sonra && sonra(); } catch (er) { fail(er); $('#gzok', m).disabled = false; } };
}
async function topluOdenis(ist, voen0, opt = {}) {
  ist = ist === 'geden' ? 'geden' : 'gelen';
  const [qm, od, bh] = await Promise.all([
    all(() => sb.from('v_qaimeler').select('id,voen,kontragent,seriya,nomre,tarix,cem,edv,qaliq').eq('istiqamet', ist).eq('qaytarma', false).gt('qaliq', 0).order('tarix').order('id')),
    all(() => sb.from('v_qaime_odenisleri').select('qaime_id,edv').eq('istiqamet', ist).order('id')), bankHesablari()]);
  const GZ = await GOZL.qaimeUzre();
  const pEdv = new Map(); od.forEach(o => pEdv.set(o.qaime_id, (pEdv.get(o.qaime_id) || 0) + num(o.edv)));
  qm.forEach(x => { const gz = GZ.get(x.id) || { m: 0, e: 0 }; x.gozl = gz.m; x.qal = Math.max(0, r2(x.qaliq - gz.m)); x.edvQal = Math.max(0, r2(num(x.edv) - (pEdv.get(x.id) || 0) - gz.e)); if (x.edvQal > x.qal) x.edvQal = x.qal; });
  for (let i = qm.length - 1; i >= 0; i--) if (qm[i].qal <= 0.004) qm.splice(i, 1);
  const K = new Map(); qm.forEach(x => { const o = K.get(x.voen) || { voen: x.voen, ad: x.kontragent, say: 0, qal: 0 }; o.say++; o.qal += x.qal; o.ad = x.kontragent || o.ad; K.set(x.voen, o); });
  const kl = [...K.values()].sort((a, b) => azLow(qisaAd(a.ad)).localeCompare(azLow(qisaAd(b.ad)), 'az'));
  if (!kl.length) return toast(ist === 'gelen' ? 'Ödənilməmiş gələn qaimə yoxdur' : 'Ödənilməmiş gedən qaimə yoxdur');
  const m = modal(ist === 'gelen' ? 'Təchizatçıya ödəniş' : 'Alıcıdan ödəniş', `<form id="tf">
    <div class="row2"><div class="field"><label class="f">${ist === 'gelen' ? 'Təchizatçı' : 'Alıcı'}</label><select class="in" name="k">${kl.map(k => `<option value="${esc(k.voen)}" ${k.voen === voen0 ? 'selected' : ''}>${esc(qisaAd(k.ad))} · ${esc(k.voen || '')} — ${fmt(k.qal, 2)} ₼ (${k.say})</option>`).join('')}</select></div>
      <div class="field"><label class="f">Ödəniş tarixi</label><input class="in" type="date" name="t" value="${today()}" required></div></div>
    <div class="row3"><div class="field"><label class="f">Ödənilən məbləğ (₼)</label><input class="in" name="m" inputmode="decimal" required style="font-weight:600"></div>
      <div class="field"><label class="f">Bank hesabı</label><select class="in" name="h"><option value="">— seçilməyib —</option>${bh.filter(h => h.aktiv !== false).map(h => `<option value="${h.id}">${esc(h.bank)}${h.hesab_no ? ' · ' + esc(h.hesab_no.slice(-4)) : ''}</option>`).join('')}</select></div>
      <div class="field"><label class="f">Qeyd</label><input class="in" name="q" placeholder="məs. ödəniş tapşırığı №"></div></div>
    ${ist === 'gelen' ? `<label style="display:flex;gap:8px;align-items:center;margin:2px 0 8px;font-size:13.5px"><input type="checkbox" name="gz" ${opt.gz ? 'checked' : ''}> <span><b>Gözləmədə</b> — ödəniş tapşırığı bankda tərtib edilib və rəhbərin təsdiqini gözləyir. Təsdiq edilənədək qaimə-faktura ödənilmiş hesab olunmur.</span></label>` : ''}
    <div id="tlist"></div></form>`,
    `<button class="btn" id="tbpdf" style="margin-right:0" title="Bank üçün ödənilən qaimələrin siyahısı">${ico('down')}PDF</button><button class="btn" id="tbxls" style="margin-right:auto" title="Bank üçün ödənilən qaimələrin siyahısı">Excel</button><button class="btn" data-close>Ləğv et</button><button class="btn primary" id="tok">Ödənişi yaz</button>`, true);
  const f = $('#tf', m); let secim = new Set(), list = [], plan = [];
  const elave = async tip => {
    paylas(); const P = plan.filter(p => p.a > 0); if (!P.length) return toast('Ödəniləcək qaimə seçilməyib');
    const A = await ayarlar(), k = list[0], bizAd = A.firma_adi || firmaAdi(), bizV = A.firma_voen || '';
    const sat = P.map((p, i) => [i + 1, p.x.seriya || '', p.x.nomre || '', fd(p.x.tarix), r2(num(p.x.cem)), p.a, p.e]);
    const cA = r2(P.reduce((t, p) => t + p.a, 0)), cE = r2(P.reduce((t, p) => t + p.e, 0));
    const tey = `${P.length} qaimə üzrə ödəniş (${P.slice(0, 3).map(p => qaimeNo(p.x)).join(', ')}${P.length > 3 ? ' və s.' : ''}), siyahı əlavədədir`;
    const bas = ['№', 'Seriya', 'Nömrə', 'Qaimə tarixi', 'Qaimənin məbləği', 'Ödənilən məbləğ', 'o cümlədən ƏDV'];
    const fayl = `Qaimələr - ${qisaAd(k.kontragent)} - ${f.t.value}`.replace(/[\\/:*?"<>|]/g, '');
    if (tip === 'xls') {
      const blob = xlsxYarat([{ ad: 'Qaimələr', rows: [[`Ödəyici: ${bizAd}${bizV ? ', VÖEN ' + bizV : ''}`], [`Alan: ${k.kontragent || ''}, VÖEN ${k.voen || ''}`], [`Ödəniş tarixi: ${fd(f.t.value)}`, '', '', '', '', `Məbləğ: ${fmt(cA, 2)} ₼`], [], bas, ...sat, ['', '', '', 'Cəmi', r2(P.reduce((t, p) => t + num(p.x.cem), 0)), cA, cE]] }]);
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fayl + '.xlsx'; document.body.appendChild(a); a.click(); a.remove(); return toast('Excel faylı yükləndi');
    }
    const w = window.open('', '_blank'); if (!w) return toast('Brauzer yeni pəncərənin açılmasına icazə vermir. Brauzer ayarlarında bu sayt üçün icazə verin', 5000);
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(fayl)}</title><style>body{font:13px/1.45 Arial,sans-serif;color:#111;margin:28px}h2{font-size:16px;text-align:center;margin:0 0 16px}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #444;padding:5px 7px}th{background:#eee;font-size:12px}td.n,th.n{text-align:right;white-space:nowrap}.r{display:flex;justify-content:space-between;gap:20px}.imza{margin-top:40px;display:flex;justify-content:space-between}@page{size:A4;margin:14mm}</style></head><body>
      <h2>Ödəniş tapşırığına əlavə<br><span style="font-weight:normal;font-size:13px">Ödənişin aid olduğu elektron qaimə-fakturaların siyahısı</span></h2>
      <div class="r"><div><b>Ödəyici:</b> ${esc(bizAd)}${bizV ? '<br><b>VÖEN:</b> ' + esc(bizV) : ''}</div><div style="text-align:right"><b>Ödəniş tarixi:</b> ${fd(f.t.value)}<br><b>Ödəniş məbləği:</b> ${fmt(cA, 2)} ₼</div></div>
      <div style="margin-top:8px"><b>Alan:</b> ${esc(k.kontragent || '')}<br><b>VÖEN:</b> ${esc(k.voen || '')}</div>
      <table><thead><tr>${bas.map((b, i) => `<th class="${i > 3 ? 'n' : ''}">${b}</th>`).join('')}</tr></thead><tbody>${sat.map(r => `<tr><td>${r[0]}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${r[3]}</td><td class="n">${fmt(r[4], 2)}</td><td class="n"><b>${fmt(r[5], 2)}</b></td><td class="n">${fmt(r[6], 2)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="5"><b>Cəmi: ${P.length} qaimə</b></td><td class="n"><b>${fmt(cA, 2)}</b></td><td class="n"><b>${fmt(cE, 2)}</b></td></tr></tfoot></table>
      <div class="imza"><div>Direktor: ______________ ${esc(A.direktor || '')}</div><div>M.Y.</div></div>
      <script>onload=()=>setTimeout(()=>print(),200)<\/script></body></html>`);
    w.document.close();
    try { await navigator.clipboard.writeText(tey); toast('Siyahı açıldı: çap pəncərəsində "PDF kimi saxla" seçimini edin. Ödənişin təyinatı mübadilə buferinə köçürüldü', 6000); } catch (e) { toast('Siyahı açıldı: çap pəncərəsində "PDF kimi saxla" seçimini edin', 5000); }
  };
  $('#tbpdf', m).onclick = () => elave('pdf'); $('#tbxls', m).onclick = () => elave('xls');
  const yukle = () => { list = qm.filter(x => x.voen === f.k.value); secim = new Set(list.map(x => x.id)); f.m.value = r2(list.reduce((a, x) => a + x.qal, 0)); paylas(); };
  const paylas = () => {
    let qalan = r2(idxalEded(f.m.value) || 0); plan = [];
    list.forEach(x => {
      let a = 0, e = 0;
      if (secim.has(x.id) && qalan > 0.004) { a = r2(Math.min(x.qal, qalan)); qalan = r2(qalan - a);
        e = Math.abs(a - x.qal) < 0.005 ? x.edvQal : r2(x.qal ? a * x.edvQal / x.qal : 0); }
      plan.push({ x, a, e });
    });
    const P = plan.filter(p => p.a > 0), cA = r2(P.reduce((s, p) => s + p.a, 0)), cE = r2(P.reduce((s, p) => s + p.e, 0));
    $('#tlist', m).innerHTML = `<div style="overflow-x:auto;max-height:46vh;overflow-y:auto;margin-top:6px;border:1px solid var(--line,#e6e8ee);border-radius:10px"><table class="t" data-flt="0" style="margin:0;font-size:13px"><thead><tr><th class="cb"></th><th>Tarix</th><th>Qaimə</th><th class="n">Qalıq</th><th class="n">Ödənilir</th><th class="n">o cümlədən ƏDV</th><th class="n">Əsas</th><th class="n">Sonra qalır</th></tr></thead>
      <tbody>${plan.map(p => `<tr style="${p.a > 0 ? '' : 'opacity:.55'}"><td class="cb"><input type="checkbox" data-t="${p.x.id}" ${secim.has(p.x.id) ? 'checked' : ''}></td><td>${fd(p.x.tarix)}</td><td style="white-space:nowrap">${esc(p.x.seriya || '')} ${esc(p.x.nomre || '')}</td>
        <td class="n">${fmt(p.x.qal, 2)}</td><td class="n"><b>${p.a ? fmt(p.a, 2) : '—'}</b>${p.a && p.a < p.x.qal - 0.004 ? ' <span class="badge b-amber">qismən</span>' : ''}</td><td class="n">${p.a ? fmt(p.e, 2) : ''}</td><td class="n">${p.a ? fmt(r2(p.a - p.e), 2) : ''}</td><td class="n">${fmt(r2(p.x.qal - p.a), 2)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td></td><td colspan="3">Cəmi ${P.length} qaimə</td><td class="n">${fmt(cA, 2)}</td><td class="n">${fmt(cE, 2)}</td><td class="n">${fmt(r2(cA - cE), 2)}</td><td></td></tr></tfoot></table></div>
      ${qalan > 0.004 ? `<div class="banner b-amber-bg" style="margin-top:8px">${fmt(qalan, 2)} ₼ seçilmiş qaimə-fakturaların ödənilməmiş qalığını üstələyir və uçota alınmayacaq.</div>` : ''}
      <div class="muted" style="font-size:12.5px;margin-top:6px">Məbləğ tarixi ən əvvəl olan qaimə-fakturadan başlayaraq bölüşdürülür; sonuncu qaimə qismən ödənilə bilər. ƏDV hissəsi hər qaimənin öz ƏDV nisbətinə əsasən hesablanır. Ödənilməyəcək qaimələrin işarəsini götürün.</div>`;
    $$('[data-t]', m).forEach(c => c.onchange = () => { c.checked ? secim.add(+c.dataset.t) : secim.delete(+c.dataset.t); paylas(); });
  };
  f.k.onchange = yukle; f.m.oninput = () => { clearTimeout(paylas.t); paylas.t = setTimeout(paylas, 250); };
  yukle();
  $('#tok', m).onclick = async () => {
    if (!f.reportValidity()) return; paylas();
    const P = plan.filter(p => p.a > 0); if (!P.length) return toast('Ödəniləcək məbləğ yoxdur');
    const qeyd = f.q.value.trim() || `Ödəniş ${fmt(r2(idxalEded(f.m.value)), 2)} ₼ — ${qisaAd(list[0].kontragent)}`;
    $('#tok', m).disabled = true;
    if (f.gz && f.gz.checked) {
      try { await GOZL.yaz({ ist, voen: list[0].voen, kontragent: list[0].kontragent, tarix: f.t.value, hesab_id: f.h.value ? +f.h.value : null, qeyd, setir: P.map(p => ({ qaime_id: p.x.id, mebleg: p.a, edv: p.e, seriya: p.x.seriya, nomre: p.x.nomre })),
          yaradan: S.user && S.user.email, vaxt: new Date().toISOString() });
        closeModal(); toast(`Gözləmədə: ${P.length} qaimə, ${fmt(r2(P.reduce((t, p) => t + p.a, 0)), 2)} ₼ — gözləmədə statusu ilə qeydə alındı`, 5000); refresh(); } catch (er) { fail(er); $('#tok', m).disabled = false; }
      return;
    }
    try { await q(sb.from('qaime_odenisleri').insert(P.map(p => ({ qaime_id: p.x.id, tarix: f.t.value, mebleg: p.a, edv: p.e, hesab_id: f.h.value ? +f.h.value : null, qeyd }))));
      closeModal(); S.cache.bh = null; toast(`${P.length} qaiməyə ${fmt(r2(P.reduce((s, p) => s + p.a, 0)), 2)} ₼ ödəniş yazıldı`); refresh();
    } catch (er) { fail(er); $('#tok', m).disabled = false; }
  };
}
async function qaimeKart(r) {
  const gelen = r.istiqamet === 'gelen', w = canWrite();
  const [od, bh, qn, kn, gzA] = await Promise.all([q(sb.from('qaime_odenisleri').select('*').eq('qaime_id', r.id).order('tarix')), bankHesablari(),
    gelen ? q(sb.from('qaimeler').select('nov').eq('id', r.id).maybeSingle()) : null, gelen && r.voen ? q(sb.from('kontragentler').select('nov').eq('voen', r.voen).maybeSingle()) : null, GOZL.hamisi().catch(() => [])]);
  const qNov = qn && qn.nov, kNov = kn && kn.nov;
  const qal = r2(num(r.cem) - od.reduce((a, x) => a + num(x.mebleg), 0)), edvQal = r2(num(r.edv) - od.reduce((a, x) => a + num(x.edv), 0));
  // bu qaimə üzrə gözləyən (bankda yaradılmış, təsdiq gözləyən) ödənişlər
  const gzL = gzA.filter(g => (g.setir || []).some(x => x.qaime_id === r.id)).map(g => { const s = g.setir.filter(x => x.qaime_id === r.id); return { g, m: r2(s.reduce((t, x) => t + num(x.mebleg), 0)), e: r2(s.reduce((t, x) => t + num(x.edv), 0)) }; });
  const gzM = r2(gzL.reduce((t, x) => t + x.m, 0)), gzE = r2(gzL.reduce((t, x) => t + x.e, 0));
  const yeniM = r2(Math.max(0, qal - gzM)), yeniE = r2(Math.max(0, edvQal - gzE));
  const gzHtml = gzL.length ? `<div class="banner b-amber-bg" style="margin:0 0 12px;display:block"><b>Gözləmədə: ${man(gzM)}</b> — ödəniş tapşırığı bankda tərtib edilib və təsdiq gözləyir.
      ${gzL.map((x, i) => `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px"><span style="flex:1;min-width:160px">${fd(x.g.tarix)} · ${fmt(x.m, 2)} ₼${x.g.setir.length > 1 ? ` <span class="muted">(tapşırıqda ${x.g.setir.length} qaimə, cəmi ${fmt(r2(x.g.setir.reduce((t, y) => t + num(y.mebleg), 0)), 2)} ₼)</span>` : ''}${x.g.qeyd ? `<div class="muted" style="font-size:12.5px">${esc(x.g.qeyd)}</div>` : ''}</span>
        ${w ? `<button class="btn sm primary" data-kgt="${i}">Təsdiqlə</button><button class="btn sm" data-kgs="${i}">Ləğv et</button>` : ''}</div>`).join('')}</div>` : '';
  const hAd = id => { const h = bh.find(x => x.id === id); return h ? `${h.bank}${h.hesab_no ? ' · ' + h.hesab_no.slice(-4) : ''}` : ''; };
  const m = modal(`Qaimə ${esc(qaimeNo(r))}`, `<div class="info"><div><span>${gelen ? 'Təchizatçı' : 'Alıcı'}</span><b>${esc(r.kontragent || '—')}</b><small class="muted">${esc(r.voen || '')}</small></div>
      <div><span>Tarix</span><b>${fd(r.tarix)}</b></div><div><span>Cəm</span><b>${man(r.cem)}</b><small class="muted">əsas ${fmt(r.esas, 2)} · ƏDV ${fmt(r.edv, 2)}${num(r.edvsiz) ? ' · ƏDV-siz ' + fmt(r.edvsiz, 2) : ''}</small></div></div>
    ${gelen ? `<div style="display:flex;align-items:center;gap:10px;margin:2px 0 12px;font-size:14px"><span>Növ:</span>${w ? `<select class="in" id="qnov" style="width:auto;padding:5px 8px">${(() => { const ef = qNov || (kNov && kNov !== 'qarisiq' ? kNov : novAvto(r.kontragent, r.qeyd)); return [['mal', 'Mal'], ['xidmet', 'Xidmət']].map(([k, t]) => `<option value="${k}" ${ef === k ? 'selected' : ''}>${t}</option>`).join(''); })()}</select>` : `<b>${NOV_AD[qNov || (kNov !== 'qarisiq' && kNov) || novAvto(r.kontragent, r.qeyd)]}</b>`}</div>` : ''}
    ${gzHtml}<h3 style="margin:6px 0 8px">Ödənişlər</h3>
    ${od.length ? `<table class="t"><thead><tr><th>Tarix</th><th class="n">Məbləğ</th><th class="n">o cümlədən ƏDV</th><th>Bank</th><th>Qeyd</th>${w ? '<th></th>' : ''}</tr></thead><tbody>
      ${od.map(x => `<tr><td>${fd(x.tarix)}</td><td class="n">${fmt(x.mebleg, 2)}</td><td class="n">${fmt(x.edv, 2)}</td><td>${esc(hAd(x.hesab_id))}</td><td>${esc(x.qeyd || '')}</td>${w ? `<td><button class="btn sm danger" data-os="${x.id}">×</button></td>` : ''}</tr>`).join('')}</tbody></table>` : '<div class="muted">Hələ ödəniş yoxdur</div>'}
    <div style="margin:10px 0;font-size:14px">Qalıq: <b class="${qal > 0 ? 'neg' : 'pos'}">${man(qal)}</b> · ödənilməmiş ƏDV: <b>${man(Math.max(0, edvQal))}</b></div>
    ${w && qal > 0.005 ? `<form id="of" style="background:#faf4ea;border-radius:12px;padding:12px">
      <b>${gelen ? 'Ödəniş et' : 'Ödəniş al'}</b>
      <div class="row3 r3t" style="margin-top:8px"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${today()}" required></div>
        <div class="field"><label class="f">Məbləğ</label><input class="in" type="number" step="0.01" min="0.01" name="m" value="${yeniM || qal}" required></div>
        <div class="field"><label class="f">o cümlədən ƏDV</label><input class="in" type="number" step="0.01" min="0" name="e" value="${yeniM ? yeniE : Math.max(0, edvQal)}"></div></div>
      <div class="row2"><div class="field"><label class="f">Bank hesabı</label><select class="in" name="h"><option value="">— nağd / seçilməyib —</option>${bh.filter(h => h.aktiv).map(h => `<option value="${h.id}">${esc(h.bank)}${h.hesab_no ? ' · ' + esc(h.hesab_no) : ''}${h.edv_depozit ? ' (ƏDV depozit)' : ''}</option>`).join('')}</select></div>
        <div class="field"><label class="f">Qeyd</label><input class="in" name="q"></div></div>
      ${gelen ? `<label style="display:flex;gap:8px;align-items:center;margin:0 0 8px;font-size:13.5px"><input type="checkbox" name="gz"> <span><b>Gözləmədə</b> — ödəniş tapşırığı bankda tərtib edilib və rəhbərin təsdiqini gözləyir.</span></label>` : ''}
      <div class="muted" style="font-size:12.5px">ƏDV hissəsi məbləğə mütənasib hesablanır; son ödənişdə ƏDV-nin qalığı tam əks olunur. Zərurət olduqda əl ilə düzəldin.</div></form>` : ''}`,
    `${w ? '<button class="btn" id="qed" style="margin-right:auto">Qaiməni düzəlt</button>' : ''}<button class="btn" data-close>Bağla</button>${w && qal > 0.005 ? '<button class="btn primary" id="oyaz">Ödənişi yaz</button>' : ''}`, true);
  const f = $('#of', m);
  if (f) f.m.oninput = () => { const v = num(f.m.value); f.e.value = Math.abs(v - qal) < 0.005 ? Math.max(0, edvQal) : r2(qal ? v * Math.max(0, edvQal) / qal : 0); };
  if ($('#qed', m)) $('#qed', m).onclick = () => { closeModal(); qaimeForm(r.istiqamet, r); };
  // qaimə kartında təsdiq və ləğv yalnız bu qaiməyə aiddir; tapşırığın digər qaimələri gözləmədə qalır
  $$('[data-kgt]', m).forEach(b => b.onclick = () => { const g = gzL[+b.dataset.kgt].g;
    gozlTesdiqModal({ ...g, setir: g.setir.filter(x => x.qaime_id === r.id) }, () => { S.cache.bh = null; refresh(); }, g); });
  $$('[data-kgs]', m).forEach(b => b.onclick = async () => { const g = gzL[+b.dataset.kgs].g;
    if (!await tesdiq(g.setir.length > 1 ? `Bu qaimə üzrə gözləyən ödəniş ləğv edilsin? Tapşırığın digər ${g.setir.length - 1} qaiməsi gözləmədə qalacaq.` : 'Bu qaimə üzrə gözləyən ödəniş ləğv edilsin?')) return;
    try { await GOZL.cixar(g, r.id); toast('Ləğv edildi'); closeModal(); refresh(); } catch (er) { fail(er); } });
  if ($('#qnov', m)) $('#qnov', m).onchange = async e => { try { await q(sb.from('qaimeler').update({ nov: e.target.value || null }).eq('id', r.id)); toast('Növ yadda saxlanıldı'); } catch (er) { fail(er); } };
  $$('[data-os]', m).forEach(b => b.onclick = async () => {
    if (!await tesdiq('Ödəniş silinsin?')) return;
    try { await q(sb.from('qaime_odenisleri').delete().eq('id', +b.dataset.os)); toast('Silindi'); closeModal(); qaimeKartYenile(r.id); } catch (er) { fail(er); }
  });
  if ($('#oyaz', m)) $('#oyaz', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const v = num(f.m.value); if (v > qal + 0.005) return toast('Məbləğ qalıqdan çoxdur');
    if (num(f.e.value) > v) return toast('ƏDV hissəsi ödənişdən çox ola bilməz');
    if (f.gz && f.gz.checked) {
      if (v > yeniM + 0.005 && !await tesdiq(`Bu qaimə üzrə artıq ${fmt(gzM, 2)} ₼ gözləyən ödəniş var. Məbləğ ödənilməmiş qalığı üstələyəcək. Davam edilsin?`, { danger: false })) return;
      try { await GOZL.yaz({ ist: 'gelen', voen: r.voen, kontragent: r.kontragent, tarix: f.t.value, hesab_id: f.h.value ? +f.h.value : null, qeyd: f.q.value.trim() || `Ödəniş ${fmt(v, 2)} ₼ — ${qisaAd(r.kontragent)}`,
          setir: [{ qaime_id: r.id, mebleg: r2(v), edv: r2(f.e.value), seriya: r.seriya, nomre: r.nomre }], yaradan: S.user && S.user.email, vaxt: new Date().toISOString() });
        toast('Ödəniş gözləmədə statusu ilə qeydə alındı'); closeModal(); refresh(); } catch (er) { fail(er); }
      return;
    }
    try { await q(sb.from('qaime_odenisleri').insert({ qaime_id: r.id, tarix: f.t.value, mebleg: r2(v), edv: r2(f.e.value), hesab_id: f.h.value ? +f.h.value : null, qeyd: f.q.value.trim() || null }));
      toast('Ödəniş yazıldı'); closeModal(); S.cache.bh = null; refresh();
    } catch (er) { fail(er); }
  };
}
async function qaimeKartYenile(id) { const r = await q(sb.from('v_qaimeler').select('*').eq('id', id).maybeSingle()); refresh(); if (r) setTimeout(() => qaimeKart(r), 300); }

const LEGV_RE = /passiv|ləğv edildi/i;
async function qaimeIdxal(ist) {
  const gelen = ist === 'gelen';
  // harada qalmışdıq: sonuncu yükləmə vaxtı və bazadakı ən son qaimənin tarixi
  const [A, son] = await Promise.all([ayarlar(), q(sb.from('qaimeler').select('tarix').eq('istiqamet', ist).order('tarix', { ascending: false }).limit(1))]);
  const sonT = son[0] && son[0].tarix, sonY = A['son_yukleme_' + ist];
  const yer = sonT ? `Son qaimə: <b>${fd(sonT)}</b>${sonY ? ` · son idxal: <b>${fd(sonY.slice(0, 10))} ${esc(sonY.slice(11, 16))}</b>` : ''}` : '';
  idxalPencere({
    basliq: gelen ? 'İdxal: gələn e-qaimələr' : 'İdxal: gedən e-qaimələr',
    izah: yer,
    saheler: [
      { k: 'voen', ad: gelen ? 'Təchizatçının VÖEN-i' : 'Alıcının VÖEN-i', lazim: true, ox: gelen ? ['vöen', 'voen', 'təqdimedəninvöeni', 'təqdimedənvöen', 'satıcınınvöeni', 'göndərəninvöeni'] : ['vöen', 'voen', 'alıcınınvöeni', 'alıcıvöen', 'qəbuledəninvöeni'] },
      { k: 'kontragent', ad: gelen ? 'Təchizatçının adı' : 'Alıcının adı', ox: gelen ? ['adı', 'ad', 'təqdimedəninadı', 'təqdimedən', 'satıcınınadı', 'satıcı'] : ['adı', 'ad', 'alıcınınadı', 'alıcı', 'qəbuledən'] },
      { k: 'seriya', ad: 'Seriya', ox: ['qaiməseriyası', 'seriya', 'seria', 'qaiməninseriyası', 'series'] },
      { k: 'nomre', ad: 'Nömrə', lazim: true, ox: ['qaimənömrəsi', 'nömrə', 'nomre', 'qaiməninnömrəsi', 'number'] },
      { k: 'tarix', ad: 'Tarix', lazim: true, tip: 'tarix', ox: ['qaimətarixi', 'tarix', 'qaiməntarixi', 'təqdimolunmatarixi', 'tarixi', 'date'] },
      { k: 'esas', ad: 'ƏDV-yə cəlb edilən', tip: 'eded', ox: ['ədvyəcəlbedilən', 'ədvyəcəlbedilənməbləğ', 'ədvyəcəlbolunanməbləğ', 'ədvyəcəlbolunan', 'əsasməbləğ', 'əsasdəyər'] },
      { k: 'edv', ad: 'ƏDV məbləği', tip: 'eded', ox: ['malınədvməbləği', 'ədvməbləği', 'ədvdəyəri', 'ədv'] },
      { k: 'umumi', ad: 'ƏDV-siz ümumi dəyər', tip: 'eded', ox: ['malınədvsizümumidəyəri', 'ədvsizümumidəyər', 'ədvsizdəyər', 'ədvsizməbləğ'] },
      { k: 'yekun', ad: 'Yekun məbləğ', tip: 'eded', ox: ['yekunməbləğ', 'yekun', 'cəmiməbləğ', 'cəmi'] },
      { k: 'status', ad: 'Status', ox: ['vəziyyəti', 'status', 'vəziyyət', 'qaiməninstatusu'] },
      { k: 'qeyd', ad: 'Əsas qeyd', ox: ['əsasqeyd', 'qeyd', 'açıqlama'] }],
    xam: true,
    numune: [['1300123451', 'Nümunə MMC', 'MT2611', '0012345', '05-11-2026', 1000, 180, 1000, 1180, 'Təsdiqləndi', 'Material'], ['9876543211', 'Test ASC', 'MT2611', '0012399', '12-11-2026', 2500, 450, 2600, 3050, 'Təsdiqləndi', '']],
    yaz: async (rows, ir) => {
      const var_ = await all(() => sb.from('qaimeler').select('id,voen,seriya,nomre,status,esas,edv,edvsiz,kontragent,tarix,xam,qaytarma,yazilib').eq('istiqamet', ist).order('id'));
      const acar = x => [x.voen || '', azLow(x.seriya || ''), azLow(String(x.nomre || '')).replace(/^0+/, '')].join('|');
      const ix = new Map(var_.filter(x => !x.yazilib).map(x => [acar(x), x])), gor = new Set(), yazGor = new Set();
      const yeni = [], yen = [], st = [], xamYaz = [], bag = []; let buraxildi = 0, eyni = 0;
      rows.forEach(r => {
        // məbləğlər: yekun = əsas (ƏDV-yə cəlb edilən) + ƏDV + qalan hissə (cəlb edilməyən, azad, 0%, aksiz, yol vergisi)
        const edv = r2(r.edv || 0); let esas = r2(r.esas || 0);
        if (!esas && edv > 0 && r.umumi) esas = r2(r.umumi);
        const yekun = r.yekun != null ? r2(r.yekun) : r2((r.umumi != null ? num(r.umumi) : esas) + edv);
        const edvsiz = Math.max(0, r2(yekun - esas - edv));
        if (esas + edv > yekun + 0.01) esas = Math.max(0, r2(yekun - edv));
        const v = { istiqamet: ist, voen: String(r.voen).replace(/\D/g, '') || r.voen, kontragent: r.kontragent, seriya: r.seriya, nomre: r.nomre, tarix: r.tarix,
          esas, edv, edvsiz, status: r.status, qeyd: r.qeyd ? String(r.qeyd).slice(0, 500) : null, xam: r.__xam || null,
          qaytarma: Object.entries(r.__xam || {}).some(([h, d]) => /növ/i.test(h) && /qaytarılması/i.test(String(d || ''))) };
        const k = acar(v); if (gor.has(k)) return; gor.add(k);
        const x = ix.get(k);
        if (!x) {
          if (LEGV_RE.test(r.status || '')) { buraxildi++; return; }
          // saytda yazılıb paketlənmiş qaimə: VÖEN + yekun məbləğə görə tap və onu yenilə (təkrar yaratma)
          const cem = r2(esas + edv + edvsiz), y = !gelen && var_.find(z => z.yazilib && !yazGor.has(z.id) && z.voen === v.voen && Math.abs(num(z.esas) + num(z.edv) + num(z.edvsiz) - cem) < 0.015);
          if (y) { yazGor.add(y.id); bag.push([y.id, { ...v, yazilib: false }]); return; }
          yeni.push(v); return;
        }
        const stDeyisib = (r.status || '') !== (x.status || '');
        const meblegDeyisib = Math.abs(num(x.esas) - esas) > 0.005 || Math.abs(num(x.edv) - edv) > 0.005 || Math.abs(num(x.edvsiz) - edvsiz) > 0.005;
        if (stDeyisib) st.push([x.id, { status: v.status, kohne_status: x.status, status_deyisib: new Date().toISOString(), status_bax: false, xam: v.xam, qaytarma: v.qaytarma, ...(meblegDeyisib ? { esas, edv, edvsiz } : {}) }]);
        else if (meblegDeyisib || !!x.qaytarma !== v.qaytarma) yen.push([x.id, { esas, edv, edvsiz, xam: v.xam, qaytarma: v.qaytarma }]);
        else { eyni++; if (!x.xam && v.xam) xamYaz.push({ id: x.id, xam: v.xam }); }
      });
      const n = yeni.length + yen.length + st.length + bag.length; let i = 0;
      for (const h of hisse(yeni, 500)) { await q(sb.from('qaimeler').insert(h)); i += h.length; ir(i, n); }
      for (const [id, v] of [...st, ...yen, ...bag]) { await q(sb.from('qaimeler').update(v).eq('id', id)); i++; if (i % 10 === 0) ir(i, n); }
      for (const h of hisse(xamYaz, 300)) await q(sb.rpc('qaime_xam_yaz', { j: h }));
      const yenMebleg = yen.length;
      const k = await kontragentSaxla(rows.filter(r => !LEGV_RE.test(r.status || '')).map(r => ({ voen: String(r.voen).replace(/\D/g, '') || r.voen, ad: r.kontragent })));
      const sira = []; rows.forEach(r => Object.keys(r.__xam || {}).forEach(h => { if (!sira.includes(h)) sira.push(h); }));
      const A2 = await ayarlar(); if (sira.length) await ayarYaz(A2, 'xam_sira_' + ist, JSON.stringify(sira));
      if (!gelen) await yazilanBagla().catch(() => 0);
      await ayarYaz(A2, 'son_yukleme_' + ist, new Date(Date.now() + 4 * 36e5).toISOString().slice(0, 19).replace('T', ' ')); S.cache.ayar = null;
      try { localStorage.setItem('son_yukleme_' + S.magaza.id, new Date().toLocaleString('az-AZ', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })); } catch (_) {}
      return `${bag.length ? `${bag.length} saytda yazılmış qaimə e-taxes ilə bağlandı · ` : ''}${yeni.length} yeni qaimə əlavə olundu · ${eyni} qaimə artıq var idi${st.length ? ` · ${st.length} qaimənin statusu dəyişdi (Qaimələr bölməsində bildiriş)` : ''}${yenMebleg ? ` · ${yenMebleg} qaimənin məbləği yeniləndi` : ''}${buraxildi ? ` · ${buraxildi} passiv/ləğv qaimə buraxıldı` : ''}${k ? ` · ${k} yeni kontragent` : ''}`;
    },
  });
}

/* ---------- İdxal / İxrac ---------- */
async function pageGomruk(params) {
  const nov = params.get('n') === 'ixrac' ? 'ixrac' : 'idxal', ay = params.get('ay') || '', w = canWrite();
  shell('gomruk', 'Gömrük bəyannamələri', '', `<div class="seg" id="gn">${[['idxal', 'İdxal'], ['ixrac', 'İxrac']].map(([k, t]) => `<button data-n="${k}" class="${nov === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <select class="in" id="gay" style="width:auto">${ayOpt(ay, true)}</select>${w ? `<button class="btn primary" id="gyeni">${ico('plus')}Yeni bəyannamə</button>` : ''}`);
  const yol = n => { location.hash = `#/gomruk?n=${n}${$('#gay').value ? '&ay=' + $('#gay').value : ''}`; };
  $$('#gn button').forEach(b => b.onclick = () => yol(b.dataset.n)); $('#gay').onchange = () => yol(nov);
  if ($('#gyeni')) $('#gyeni').onclick = () => gomrukForm(nov, null);
  const rows = await all(() => { let s = sb.from('gomruk').select('*').eq('nov', nov); if (ay) s = s.gte('tarix', ay).lte('tarix', ayinSonu(ay)); return s.order('tarix', { ascending: false }); });
  const sum = k => rows.reduce((a, r) => a + num(r[k]), 0);
  $('.topbar .sub').textContent = `${rows.length} bəyannamə · gömrük dəyəri ${man(sum('gomruk_deyeri'))}${nov === 'idxal' ? ` · ödənilmiş ƏDV ${man(sum('edv'))}` : ''}`;
  $('#page').innerHTML = rows.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Tarix</th><th>Bəyannamə №</th><th>${nov === 'idxal' ? 'Satıcı (xarici)' : 'Alıcı (xarici)'}</th><th>Ölkə</th>
      <th class="n">Valyuta ilə</th><th class="n">Məzənnə</th><th class="n">Gömrük dəyəri</th><th class="n">Rüsum</th><th class="n">ƏDV</th><th class="n">Digər</th><th class="n">Ödənilən cəm</th></tr></thead>
    <tbody>${rows.map(r => `<tr class="click" data-g="${r.id}"><td>${fd(r.tarix)}</td><td>${esc(r.beyanname || '')}</td><td>${esc(r.terefdas || '')}</td><td>${esc(r.olke || '')}</td>
      <td class="n">${r.mebleg_valyuta != null ? fmt(r.mebleg_valyuta, 2) + ' ' + esc(r.valyuta || '') : ''}</td><td class="n">${r.mezenne != null ? fmt(r.mezenne, 4) : ''}</td>
      <td class="n"><b>${fmt(r.gomruk_deyeri, 2)}</b></td><td class="n">${fmt(r.rusum, 2)}</td><td class="n">${fmt(r.edv, 2)}</td><td class="n">${fmt(r.diger, 2)}</td><td class="n">${fmt(num(r.rusum) + num(r.edv) + num(r.diger), 2)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td>${rows.length}</td><td></td><td></td><td></td><td></td><td></td><td class="n">${fmt(sum('gomruk_deyeri'), 2)}</td><td class="n">${fmt(sum('rusum'), 2)}</td><td class="n">${fmt(sum('edv'), 2)}</td><td class="n">${fmt(sum('diger'), 2)}</td><td class="n">${fmt(sum('rusum') + sum('edv') + sum('diger'), 2)}</td></tr></tfoot></table></div>`
    : `<div class="card empty">${nov === 'idxal' ? 'İdxal' : 'İxrac'} bəyannaməsi yoxdur</div>`;
  $$('[data-g]').forEach(tr => tr.onclick = () => w && gomrukForm(nov, rows.find(r => r.id === +tr.dataset.g)));
}
function gomrukForm(nov, r) {
  const m = modal(r ? 'Bəyannaməni düzəlt' : (nov === 'idxal' ? 'Yeni idxal bəyannaməsi' : 'Yeni ixrac bəyannaməsi'), `<form id="gf">
    <div class="row3"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${r ? r.tarix : today()}" required></div>
      <div class="field"><label class="f">Bəyannamə №</label><input class="in" name="b" value="${esc(r && r.beyanname || '')}"></div>
      <div class="field"><label class="f">Ölkə</label><input class="in" name="o" value="${esc(r && r.olke || '')}"></div></div>
    <div class="field"><label class="f">${nov === 'idxal' ? 'Xarici satıcı' : 'Xarici alıcı'}</label><input class="in" name="tr" value="${esc(r && r.terefdas || '')}"></div>
    <div class="row3"><div class="field"><label class="f">Valyuta</label><select class="in" name="v">${['USD', 'EUR', 'RUB', 'TRY', 'GBP', 'CNY', 'AZN'].map(x => `<option ${(r ? r.valyuta : 'USD') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <div class="field"><label class="f">Məbləğ (valyuta ilə)</label><input class="in" type="number" step="0.01" min="0" name="mv" value="${r && r.mebleg_valyuta != null ? r.mebleg_valyuta : ''}"></div>
      <div class="field"><label class="f">Məzənnə</label><input class="in" type="number" step="0.0001" min="0" name="mz" value="${r && r.mezenne != null ? r.mezenne : ''}" placeholder="məs. 1.7"></div></div>
    <div class="row2"><div class="field"><label class="f">Gömrük dəyəri (AZN)</label><input class="in" type="number" step="0.01" min="0" name="gd" value="${r ? r.gomruk_deyeri : ''}" required></div>
      <div class="field"><label class="f">Gömrük rüsumu</label><input class="in" type="number" step="0.01" min="0" name="ru" value="${r ? r.rusum : ''}"></div></div>
    <div class="row2"><div class="field"><label class="f">ƏDV ${nov === 'idxal' ? '<a href="#" id="g18" style="font-weight:400;font-size:12px">18% hesabla</a>' : '(ixracda adətən 0)'}</label><input class="in" type="number" step="0.01" min="0" name="e" value="${r ? r.edv : ''}"></div>
      <div class="field"><label class="f">Digər gömrük yığımları</label><input class="in" type="number" step="0.01" min="0" name="d" value="${r ? r.diger : ''}"></div></div>
    <div class="field"><label class="f">Qeyd</label><input class="in" name="q" value="${esc(r && r.qeyd || '')}"></div></form>`,
    `${r ? '<button class="btn danger" id="sil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#gf', m);
  const gd = () => { if (f.mv.value && f.mz.value) f.gd.value = r2(num(f.mv.value) * num(f.mz.value)); };
  f.mv.oninput = gd; f.mz.oninput = gd;
  if ($('#g18', m)) $('#g18', m).onclick = e => { e.preventDefault(); f.e.value = r2((num(f.gd.value) + num(f.ru.value)) * 0.18); };
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const v = { nov, tarix: f.t.value, beyanname: f.b.value.trim() || null, olke: f.o.value.trim() || null, terefdas: f.tr.value.trim() || null, valyuta: f.v.value,
      mebleg_valyuta: f.mv.value === '' ? null : r2(f.mv.value), mezenne: f.mz.value === '' ? null : num(f.mz.value), gomruk_deyeri: r2(f.gd.value), rusum: r2(f.ru.value), edv: r2(f.e.value), diger: r2(f.d.value), qeyd: f.q.value.trim() || null };
    try { if (r) await q(sb.from('gomruk').update(v).eq('id', r.id)); else await q(sb.from('gomruk').insert(v)); closeModal(); toast('Yadda saxlanıldı'); refresh(); } catch (er) { fail(er); }
  };
  if ($('#sil', m)) $('#sil', m).onclick = async () => { if (!await tesdiq('Bəyannamə silinsin?')) return;
    try { await q(sb.from('gomruk').delete().eq('id', r.id)); closeModal(); toast('Silindi'); refresh(); } catch (er) { fail(er); } };
}

/* ---------- Bank hesabları ---------- */
const BANK_KAT = ['Alıcıdan daxilolma', 'Təchizatçıya ödəniş', 'Vergi ödənişi', 'Əmək haqqı', 'DSMF / sığorta', 'Kredit / borc', 'Təsisçi', 'Kassadan mədaxil', 'Bank xərci', 'Kredit faizi', 'Hesablar arası', 'Digər xərc', 'Digər gəlir'];
async function pageBank(params) {
  const w = canWrite(), dep = params.get('dep') === '1';
  shell(dep ? 'depozit' : 'bank', dep ? 'ƏDV depozit' : 'Bank və kassa', '', `${w ? `<button class="btn" id="bidx">${ico('up')}İdxal</button><button class="btn" id="bhyeni">${ico('plus')}Yeni hesab</button>${dep ? '' : '<button class="btn" id="bkassa">+ Kassa</button>'}<button class="btn primary" id="byeni">${ico('plus')}Əməliyyat</button>` : ''}`);
  const [bh, be, qo] = await Promise.all([bankHesablari(), all(() => sb.from('bank_emeliyyatlari').select('*').order('tarix').order('id')),
    all(() => sb.from('v_qaime_odenisleri').select('*').order('tarix').order('id')).then(l => l.filter(x => x.hesab_id != null))]);
  const sec = +(params.get('h') || (bh[0] && bh[0].id) || 0);
  if ($('#bhyeni')) $('#bhyeni').onclick = () => bankHesabForm(null);
  // nağd kassa: bank hesabı kimi işləyir — qaimə ödənişlərində seçilir, mədaxil/məxaric yazılır
  if ($('#bkassa')) $('#bkassa').onclick = async () => {
    if (bh.some(h => h.bank === 'Kassa') && !await tesdiq('Kassa artıq var. Daha bir kassa (məs. ikinci obyekt üçün) əlavə edilsin?')) return;
    const ad = bh.some(h => h.bank === 'Kassa') ? 'Kassa ' + (bh.filter(h => /^Kassa/.test(h.bank)).length + 1) : 'Kassa';
    try { await q(sb.from('bank_hesablari').insert({ magaza_id: S.magaza.id, bank: ad, hesab_no: 'Nağd pul', valyuta: 'AZN', ilkin_qaliq: 0, ilkin_tarix: ayBasi(today()) }));
      S.cache.bh = null; toast(ad + ' yaradıldı — ilkin qalığı "Hesabı düzəlt"dən yazın'); route(); } catch (er) { fail(er); }
  };
  if ($('#byeni')) $('#byeni').onclick = () => bh.length ? bankEmForm(null, sec) : toast('Əvvəlcə bank hesabı əlavə edin');
  if ($('#bidx')) $('#bidx').onclick = () => bankIdxal(sec, bh);
  const hereket = h => {
    const l = [...be.filter(x => x.hesab_id === h.id).map(x => ({ t: x.tarix, nov: x.nov, m: num(x.mebleg), kat: x.kateqoriya, kontr: [x.kontragent, x.voen].filter(Boolean).join(' · '), tey: x.teyinat, em: x })),
      ...qo.filter(x => x.hesab_id === h.id).map(x => ({ t: x.tarix, nov: x.istiqamet === 'gelen' ? 'Məxaric' : 'Mədaxil', m: num(x.mebleg), kat: x.istiqamet === 'gelen' ? 'Təchizatçıya ödəniş' : 'Alıcıdan daxilolma',
        kontr: [x.kontragent, x.voen].filter(Boolean).join(' · '), tey: `Qaimə ${qaimeNo(x)}${num(x.edv) ? ` (ƏDV ${fmt(x.edv, 2)})` : ''}` }))]
      .sort((a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : 0);
    let s = num(h.ilkin_qaliq); l.forEach(x => { s += x.nov === 'Mədaxil' ? x.m : -x.m; x.q = s; });
    return { l, qaliq: s };
  };
  if (!bh.length) { $('#page').innerHTML = `<div class="card empty" style="padding:40px 20px"><div style="font-size:17px;font-weight:600;margin-bottom:6px">Bank hesabı yoxdur</div><div class="muted">Şirkətin cari hesabını və ƏDV depozit hesabını əlavə edin.</div></div>`; return; }
  const H = bh.filter(h => !dep || h.edv_depozit).map(h => ({ h, ...hereket(h) })), cari = H.find(x => x.h.id === sec) || H[0];
  $('.topbar .sub').textContent = `Cəmi qalıq: ${man(H.reduce((a, x) => a + (x.h.valyuta === 'AZN' ? x.qaliq : 0), 0))}`;
  $('#page').innerHTML = `<div class="bank-kartlar">${H.map(x => `<a class="bank-kart ${x === cari ? 'on' : ''} ${/^Kassa/.test(x.h.bank) ? 'kassa' : ''}" href="#/${dep ? 'depozit' : 'bank'}?h=${x.h.id}"><small>${/^Kassa/.test(x.h.bank) ? '💵 ' : ''}${esc(x.h.bank)}${x.h.edv_depozit ? ' · ƏDV depozit' : ''}</small>
      <b>${fmt(x.qaliq, 2)} ${esc(x.h.valyuta)}</b><span class="muted">${esc(x.h.hesab_no || '')}</span></a>`).join('')}</div>
    <div class="card" style="padding:0;margin-top:14px"><div style="display:flex;justify-content:space-between;align-items:center;padding:16px 20px 0"><h3 style="margin:0">${esc(cari.h.bank)} — çıxarış</h3><span style="display:flex;gap:6px">${/^Kassa/.test(cari.h.bank) ? '' : '<button class="btn sm" id="bhrk">Rekvizitlər</button>'}${w ? '<button class="btn sm" id="bhed">Hesabı düzəlt</button>' : ''}</span></div>
    ${cari.l.length ? `<table class="t"><thead><tr><th>Tarix</th><th>Kateqoriya</th><th>Kontragent</th><th>Təyinat</th><th class="n">Mədaxil</th><th class="n">Məxaric</th><th class="n">Qalıq</th></tr></thead><tbody>
      <tr><td></td><td colspan="5" class="muted">İlkin qalıq${cari.h.ilkin_tarix ? ' — ' + fd(cari.h.ilkin_tarix) : ''}</td><td class="n">${fmt(cari.h.ilkin_qaliq, 2)}</td></tr>
      ${cari.l.map((x, i) => `<tr class="${x.em && w ? 'click' : ''}" data-bi="${i}"><td>${fd(x.t)}</td><td>${esc(x.kat || '')}</td><td>${esc(x.kontr || '')}</td><td>${esc(x.tey || '')}</td>
        <td class="n">${x.nov === 'Mədaxil' ? fmt(x.m, 2) : ''}</td><td class="n">${x.nov === 'Məxaric' ? fmt(x.m, 2) : ''}</td><td class="n"><b>${fmt(x.q, 2)}</b></td></tr>`).join('')}</tbody>
      <tfoot><tr><td>${cari.l.length} əməliyyat</td><td></td><td></td><td></td><td class="n">${fmt(cari.l.filter(x => x.nov === 'Mədaxil').reduce((a, x) => a + x.m, 0), 2)}</td><td class="n">${fmt(cari.l.filter(x => x.nov === 'Məxaric').reduce((a, x) => a + x.m, 0), 2)}</td><td class="n sabit">${fmt(cari.qaliq, 2)}</td></tr></tfoot></table>`
      : '<div class="empty muted" style="padding:24px">Əməliyyat yoxdur</div>'}</div>
    <p class="muted" style="font-size:12.5px">Bank hesabı göstərilmiş qaimə-faktura ödənişləri çıxarışda avtomatik əks olunur.</p>`;
  if ($('#bhed')) $('#bhed').onclick = () => bankHesabForm(cari.h);
  if ($('#bhrk')) $('#bhrk').onclick = async () => { const A = await ayarlar(), R = bhRekv(A, cari.h.id), h = cari.h;
    const L = [['Hesab sahibi', A.firma_adi || S.magaza.ad], ['VÖEN', A.firma_voen], ['Hesab (IBAN)', h.hesab_no], ['Valyuta', h.valyuta], ['Bank', h.bank], ['Bank kodu', R.kod], ['Bankın VÖEN-i', R.voen], ['SWIFT', R.swift], ['Müxbir hesab', R.mh]].filter(x => x[1]);
    const m = modal('Bank rekvizitləri', `<table class="t"><tbody>${L.map(([k, v]) => `<tr><td class="muted" style="width:150px">${k}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</tbody></table>
      ${!R.kod && !R.swift ? '<div class="cell-sub" style="margin-top:8px">Bank kodu, SWIFT və müxbir hesab yazılmayıb — "Hesabı düzəlt" ilə əlavə edin.</div>' : ''}`,
      '<button class="btn" data-close>Bağla</button><button class="btn primary" id="rkop">Kopyala</button>');
    $('#rkop', m).onclick = () => { navigator.clipboard && navigator.clipboard.writeText(L.map(([k, v]) => `${k}: ${v}`).join('\n')); toast('Rekvizitlər kopyalandı'); }; };
  $$('[data-bi]').forEach(tr => tr.onclick = () => { const x = cari.l[+tr.dataset.bi]; if (x.em && w) bankEmForm(x.em, cari.h.id); });
}
/* ---------- Azərbaycan bankları: kod, VÖEN, SWIFT, müxbir hesab ----------
   Mənbə: Azərbaycan Respublikası Mərkəzi Bankı, "Azərbaycan Respublikasında fəaliyyət göstərən maliyyə institutlarının
   məlumat kitabçası" (2026), AZIPS üzvlərinin rekvizitləri. IBAN-ın 5–8-ci simvolları bankın SWIFT kodunun ilk 4 hərfidir. */
const BANKLAR = [
  ['Kapital Bank ASC', '200004', '9900003611', 'AIIBAZ2X', 'AZ37NABZ01350100000000001944'],
  ['Azərbaycan Beynəlxalq Bankı ASC', '805250', '9900001881', 'IBAZAZ2X', 'AZ03NABZ01350100000000002944'],
  ['Paşa Bank ASC', '505141', '1700767721', 'PAHAAZ22', 'AZ82NABZ01350100000000071944'],
  ['AccessBank QSC', '505000', '1400057421', 'ACABAZ22', 'AZ10NABZ01350100000000056944'],
  ['Unibank KB ASC', '505754', '1300017201', 'UBAZAZ22', 'AZ46NABZ01350100000000015944'],
  ['Bank Respublika ASC', '505668', '9900001901', 'BRESAZ22', 'AZ80NABZ01350100000000014944'],
  ['Xalq Bank ASC', '505055', '2000296061', 'HAJCAZ22', 'AZ24NABZ01350100000000067944'],
  ['Yelo Bank ASC', '507064', '9900014901', 'NICBAZ22', 'AZ98NABZ01350100000000042944'],
  ['Rabitəbank ASC', '506399', '9900001061', 'RBTAAZ22', 'AZ61NABZ01350100000000006944'],
  ['Bank of Baku ASC', '506924', '1700038881', 'JBBKAZ22', 'AZ27NABZ01350100000000007944'],
  ['Expressbank ASC', '505099', '1500031691', 'AZENAZ22', 'AZ11NABZ01350100000000036944'],
  ['Azərbaycan Sənaye Bankı ASC', '509664', '9900007981', 'CAPNAZ22', 'AZ12NABZ01350100000000016944'],
  ['Yapı Kredi Bank Azərbaycan QSC', '509987', '9900009021', 'KABAAZ22', 'AZ51NABZ01350100000000012944'],
  ['Bank VTB (Azərbaycan) ASC', '506623', '1400117231', 'VTBAAZ22', 'AZ15NABZ01350100000000053944'],
  ['Turanbank ASC', '507462', '1300016391', 'TURAAZ22', 'AZ26NABZ01350100000000027944'],
  ['Premium Bank ASC', '507473', '9900006241', 'AZALAZ22', 'AZ70NABZ01350100000000020944'],
  ['Azər-Türk Bank ASC', '507699', '9900006111', 'AZRTAZ22', 'AZ02NABZ01350100000000022944'],
  ['Bank Avrasiya ASC', '505129', '1700792251', 'AVRAAZ22', 'AZ48NABZ01350100000000072944'],
  ['AFB Bank ASC', '503217', '1301703781', 'AZFIAZ22', 'AZ81NABZ01350100000000091944'],
  ['Ziraat Bank Azərbaycan ASC', '512372', '1303953611', 'TCZBAZ22', 'AZ42NABZ01350100000000095944'],
  ['Bank Melli İran Bakı filialı', '509761', '1300036291', 'MELIAZ22', 'AZ74NABZ01350100000000037944'],
  ['Aqrarkredit BOKT', '501587', '1300025711', 'ACJTAZ22', 'AZ45NABZ01350100000000035944'],
  ['Dövlət Xəzinədarlıq Agentliyi', '210005', '1401555071', 'CTREAZ22', 'AZ41NABZ01360100000000003944'],
  ['Dövlət Xəzinədarlıq Agentliyi (210027)', '210027', '1401555071', 'CTREAZ24', 'AZ07NABZ01360100000000004944'],
  ['Dövlət Vergi Xidməti', '890005', '1300204521', 'TAXSAZ22', 'AZ85NABZ01452910000000060944'],
  ['Milli Depozit Mərkəzi', '210038', '9900012631', 'ANDCAZ22', 'AZ59NABZ01350900000000006944'],
  ['Azərpoçt MMC', '690001', '9900037711', 'AZPOAZ22', 'AZ76NABZ01350100000000094944']]
  .map(([ad, kod, voen, swift, mh]) => ({ ad, kod, voen, swift, mh }));
// Bankların filialları (kod|bankın indeksi|filialın adı) — eyni mənbədən; filialların VÖEN-i, müxbir hesabı və SWIFT-i baş bankınkı ilədir
const BANK_FILIAL = new Map('501907|21|Baku filialı;504012|21|Nakhchivan filialı;501190|21|Barda filialı;501327|21|Imishli filialı;501479|21|Lenkaran filialı;501510|21|Shaki filialı;501565|21|Salyan filialı;501598|21|Gazakh filialı;501617|21|Ujar filialı;501639|21|Khachmaz filialı;501651|21|Shamakhi filialı;501888|21|Ganja filialı;805904|1|Agsu filialı;805915|1|Gadabay filialı;805937|1|Sabirabad şöbəsi;805272|1|Mingachevir filialı;805948|1|Gakh filialı;805959|1|Balaken filialı;805971|1|Ganja Center filialı;805540|1|Ganjlik filialı;805562|1|Yasamal filialı;805573|1|Sabunchu filialı;805584|1|Binagadi filialı;805603|1|Sənaye filialı;805614|1|Nasimi filialı;805625|1|Khatai filialı;805539|1|Jafar Jabbarli filialı;805647|1|Garadag filialı;805658|1|Sumgayit şəhər filialı;805391|1|Nakhchivan filialı;805283|1|Imishli şəhər filialı;805294|1|Goychay şəhər filialı;805302|1|Jalilabad şəhər filialı;805380|1|Gazakh filialı;805409|1|Agdash filialı;805410|1|Shaki şəhər filialı;805432|1|Saatlı şəhər filialı;805454|1|Kurdemir şəhər filialı;805465|1|Shabran filialı;805476|1|Guba filialı;805528|1|Khachmaz şəhər filialı;509352|1|Ganja şəhər filialı;509556|1|Lankaran filialı;805670|1|Shamkir şəhər filialı;805669|1|Nizami filialı;805681|1|Shirvan filialı;805692|1|Surakhany filialı;805700|1|Zagatala filialı;805711|1|Narimanov filialı;805722|1|Center filialı;805733|1|Govlar şöbəsi;805744|1|Tovuz filialı;805755|1|Agstafa filialı;805777|1|Oguz filialı;805788|1|Zardab filialı;805799|1|Ismayilli filialı;805807|1|Ujar filialı;805818|1|Gabala filialı;805896|1|Hajigabul filialı;805829|1|Goranboy filialı;805852|1|Goygol filialı;805863|1|Tartar filialı;805885|1|Salyan filialı;805993|1|Insurance şöbəsi #4;805108|1|Ganja filialı # 3;805119|1|Ganja-Gulustan;805120|1|şöbəsi Landmark şöbəsi;805131|1|Siyazan filialı;805142|1|Sharifzade filialı;805153|1|Azəriqaz filialı;805164|1|Yeni Ganja şöbəsi;805175|1|Mardakan filialı;805197|1|Airport filialı;805012|1|BP-AIOC şöbəsi;805023|1|Pirallahı filialı;805056|1|Sabail filialı;805089|1|ASAN 3 şöbəsi;805067|1|ASAN 1 şöbəsi;805078|1|ASAN 2 şöbəsi;509277|1|Yevlakh şəhər filialı;805766|1|Bilasuvar filialı;805034|1|Barda-ASAN şöbəsi;805261|1|Shamakhi filialı;805841|1|Samukh filialı;805926|1|Agjabadi filialı;805874|1|Barda filialı;810029|1|GANJA ASAN Xidmət şöbəsi;512985|1|Masally filialı;810052|1|Ajami filialı;810063|1|Khirdalan filialı;810074|1|ASAN 5 filialı;810085|1|ASAN 6 filialı;805830|1|Dashkesen filialı;810104|1|KOBİA filialı;810115|1|New Sumgayit filialı;810126|1|Ahmadli filialı;810018|1|Khankendi filialı;810148|1|Sumgait filialı number 3;810137|1|Bakikhanov filialı;810159|1|Sea breeze filialı;810160|1|Shusha filialı;810171|1|Neftchilar filialı;810182|1|Digital filialı;200305|0|Babek filialı;200231|0|Absheron filialı;200253|0|Sumgait filialı;200264|0|Gubadlı filialı;200275|0|Ganja filialı;200286|0|Kapaz filialı;200297|0|Mingachevir şəhər filialı;200361|0|Gazakh filialı;200372|0|Barda filialı;200383|0|Lankaran şəhər filialı;200394|0|Zagatala filialı;200628|0|Jalilabad filialı;200736|0|Shamakhi filialı;200833|0|Goygol filialı;200413|0|Shirvan şəhər filialı;200435|0|Salyan filialı;200446|0|Sabirabad filialı;200457|0|Tartar filialı;200468|0|Zardab filialı;200479|0|Shamkir filialı;200480|0|Gusar filialı;200491|0|Gabala filialı;200509|0|Goranboy filialı;200521|0|Agstafa filialı;200532|0|Agjabedi filialı;200543|0|Agsu filialı;200554|0|Siyazan filialı;200565|0|Naftalan şəhər filialı;200576|0|Kurdemir filialı;200587|0|Shabran filialı;200598|0|Saatlı filialı;200606|0|Agdash filialı;200617|0|Masally filialı;200639|0|Hajigabul filialı;200651|0|Guba filialı;200662|0|Khachmaz filialı;200673|0|Imishli filialı;200684|0|Oguz filialı;200695|0|Balakan filialı;200703|0|Shaki filialı;200714|0|Gakh filialı;200725|0|Gobustan filialı;200747|0|Lerik filialı;200758|0|Yardımlı filialı;200769|0|Astara filialı;200770|0|Ujar region filialı;200781|0|Ismayıllı filialı;200792|0|Goychay filialı;200800|0|Yevlakh filialı;200811|0|Gadabay filialı;200822|0|Tovuz filialı;200844|0|Dashkesen filialı;200855|0|Samukh filialı;200866|0|Agdam filialı;200877|0|Fizuli filialı;200899|0|Kangarli filialı;200963|0|Notariat şöbəsi;201003|0|Baku Asan filialı # 4;200156|0|Binagadi filialı;200402|0|Beylagan filialı;200510|0|Bilasuvar filialı;200640|0|Neftchala filialı;200026|0|Merkez filialı;200037|0|Yasamal filialı;200048|0|J.Jabbarly filialı;200059|0|Sabail filialı;200082|0|Hazi Aslanov filialı;200093|0|Narimanov filialı;200101|0|Ahmadli filialı;200112|0|Nasimi filialı;200134|0|Khalglar Dostlugu filialı;200145|0|Gara Garayev filialı;200167|0|8th microdistrict filialı;200178|0|Khazar filialı;200189|0|Ganjlik filialı;200190|0|Surakhany filialı;200208|0|Sabunchu filialı;200219|0|Bakikhanov filialı;200220|0|Garadag filialı;200015|0|Nakhchivan filialı;200316|0|Ordubad filialı;200327|0|Julfa filialı;200338|0|Sharur filialı;200349|0|Shahbuz filialı;200350|0|Sadarak filialı;201025|0|Ganjlik mall filialı;201036|0|Bakı Limanı şöbəsi;201047|0|Buzovna filialı;201058|0|Dəmiryol şöbəsi;201070|0|Tabriz filialı;201081|0|Notariat departament;201122|0|Bravo 2 filialı;201133|0|Shimal filialı;201144|0|Nizami filialı;201218|0|Sahil filialı;201229|0|Neftchilar filialı;201230|0|Sumgait ASAN filialı #1;201241|0|Mingachevir şöbəsi;201252|0|Hava Limani şöbəsi;201263|0|Imishli şöbəsi;201274|0|Sheki şöbəsi;201296|0|Bravo 3 filialı;201304|0|Canub filialı;201315|0|Logistics şöbəsi;201326|0|Tijarat filialı;201337|0|Kurdamir şöbəsi;201348|0|Aghjabedi şöbəsi;201359|0|Tovuz şöbəsi;201360|0|İnshaatchilar filialı;201371|0|Shamakhi şöbəsi;201382|0|Balakan şöbəsi;201401|0|Gazakh şöbəsi;201412|0|KOB center filialı;201423|0|Khachmaz şöbəsi;201434|0|Gabala şöbəsi;201467|0|Azadlig filialı;201478|0|Garb filialı;201489|0|Baku ASAN filialı # 7;201490|0|Sumgait ASAN filialı #2;201508|0|Muhammad Hadi filialı;201519|0|Zangilan filialı;201531|0|Huseyn Javid filialı;201542|0|Zafar filialı;201575|0|KOB filialı;201586|0|Farhad Farhadli filialı;201597|0|Khirdalan filialı;201605|0|Salyan şöbəsi;201616|0|Julfa departament;201627|0|Kangarli departament;201638|0|Sadarak departament;201649|0|Nakhchivan şöbəsi;201650|0|Nakhchivan Customs şöbəsi;201661|0|Foodcity filialı;201672|0|28 Mall filialı;201683|0|White city KOB central filialı;201694|0|Lankaran şöbəsi;201702|0|Notariat departament;201724|0|Notariat şöbəsi;201735|0|Notariat şöbəsi;201757|0|Notariat şöbəsi;201768|0|Notariat şöbəsi;201779|0|Notariat şöbəsi;201791|0|Notariat departament;201809|0|Notariat departament;201821|0|Lachin filialı;201832|0|Notariat departament;201843|0|Notariat departament;201854|0|Notariat departament #26;201865|0|Notariat departament;201887|0|Notariat departament;201898|0|Notariat departament;201906|0|Notariat filialı # 19;201917|0|Notariat departament;201928|0|Sumgait Notariat departament # 1;201939|0|Khankendi filialı;201940|0|Baku Notariat departament # 2;201951|0|Gabriel filialı;201962|0|Khachmaz Notariat şöbəsi;201973|0|Port Baku filialı;201984|0|Notariat şöbəsi;202002|0|Notariat departament;201995|0|Sumgait Notariat departament # 3;201014|0|Notariat departament;202013|0|Notariat şöbəsi;202024|0|Shusha filialı;202035|0|Icherisheher filialı;202046|0|Masazir filialı;202057|0|Notariat departament;202068|0|Notariat departament#27;202079|0|Notariat departament;202080|0|Notariat departament#34;202091|0|Notariat departament#41;202109|0|Khirdalan Notariat departament#2;503820|10|Shirvan filialı;503831|10|Khachmaz filialı;501189|10|Sumgayit şöbəsi #2;501275|10|Yasamal filialı;510512|10|Narimanov filialı;510523|10|Nasimi filialı;510578|10|Neftchilar filialı;510891|10|Khatai filialı;509705|10|Garadag filialı;508018|10|Sumgayit filialı;508029|10|Ahmadli filialı;507804|10|Merkez filialı;503723|10|Ganja filialı;503819|10|Mingachevir filialı;511265|10|Elmlar Akademyasi filialı;511050|10|Sharg filialı;501242|10|Gusar filialı;511577|10|Barda filialı;513906|10|Lankaran filialı;514206|10|Hazi Aslanov filialı;514217|10|Bakikhanov filialı;508773|5|Ahmadli filialı;504357|5|Lankaran filialı;504777|5|Sumgait filialı;504863|5|Shamkir filialı;506485|5|Shirvan filialı;506786|5|Bakikhanov filialı;502650|5|Barda filialı;503024|5|Mingachevir filialı;503284|5|Masally filialı;503295|5|Jalilabad filialı;503392|5|Khachmaz filialı;503927|5|Zagatala filialı;501811|5|Sabirabad filialı;510664|5|Tovuz filialı;511102|5|Yasamal filialı;511210|5|Memar Ajami filialı;507547|5|Azadlig filialı;502702|5|Neftchilar filialı;501480|5|Gakh filialı;508182|5|Nizami filialı;509299|5|Yevlakh şəhər filialı;509716|5|Azneft filialı;508397|5|Ganja filialı;508472|5|Nasimi filialı;508621|5|Guba filialı;508643|5|Merkez filialı;513359|5|Sheki filialı;513360|5|Khirdalan filialı;513456|5|Nakhchivan filialı;513478|5|Agjabadi filialı;513489|5|Narimanov filialı;513542|5|KOB Markazi filialı;513586|5|Kazakh filialı;513597|5|Sadarak filialı;513638|5|Shabran filialı;513917|5|Fuzuli filialı;513928|5|Goranboy filialı;513951|5|Gabala filialı;514035|5|Beylagan filialı;514046|5|Absheron filialı;514080|5|Goychay filialı;509437|4|Ganja şəhər filialı;507666|4|Yasamal filialı;504302|4|Neftchilar filialı;504595|4|Sumgayit filialı;506247|4|Narimanov filialı;506281|4|Ajami filialı;506504|4|Ragamsal filialı;506593|4|10 saylı filial;506601|4|9 saylı filial;502036|4|17 saylı filial;502058|4|11 saylı filial;502229|4|15 saylı filial;502531|4|Shaki filialı;502542|4|16 saylı filial;502627|4|Shamkir filialı;502939|4|Guba filialı;503637|4|19 saylı filial;503046|4|Mingachevir filialı;501093|4|Lankaran filialı;510318|4|Kapaz filialı;510471|4|Khirdalan filialı;510705|4|Ismayilli filialı;510868|4|Barda filialı;510879|4|Mardakan filialı;511072|4|Tovuz filialı;502166|4|13 saylı filial;511759|4|Salyan filialı;512060|4|Khachmaz filialı;512145|4|Gara Garayev filialı;512264|4|Unibank Business Center filialı;513683|4|Sadarak filialı;514057|4|Beylagan filialı;514091|4|Shirvan filialı;504711|11|Imishli filialı # 1;504722|11|Darnagul filialı;502315|11|Ganja filialı;502490|11|Elmler Akademiyası filialı;503091|11|Park Bulvar filialı;503109|11|Hazi Aslanov filialı;503701|11|Sumgayit filialı;510954|11|Gözəl Ofis filialı;502401|11|Narimanov filialı;508193|8|Yasamal filialı;508201|8|Sumgayit şəhər filialı;509675|8|Nizami filialı;508654|8|Lankaran filialı;508988|8|Nasimi filialı;509460|8|Kurdemir filialı;507934|8|Shaki filialı;507280|8|Sahil filialı;507558|8|Ganja filialı;507730|8|Shamakhi filialı;506258|8|Sabail filialı;506441|8|Gusar filialı;513661|8|Nakhchivan filialı;506827|8|Khachmaz filialı;502382|8|Shamkir filialı;502508|8|Shirvan filialı;503121|8|Agjabedi filialı;505442|8|Narimanov filialı;511027|8|Agsu filialı;509169|8|Guba filialı;502155|8|Merkez filialı;511782|8|Masally filialı;511793|8|Garadag filialı;513081|8|Caspian filialı;513092|8|Business Center filialı;513263|8|Khatai filialı;513962|8|Tovuz filialı;514068|8|Barda filialı;514109|8|Khankendi filialı;514110|8|Babek filialı;514228|8|Bakikhanov filialı;502597|12|28 May filialı;502780|12|Ganja filialı;503079|12|Azadlig filialı;501037|12|Ahmadli filialı;501048|12|Sabail filialı;501457|12|Sumgayit filialı;510095|12|Babek filialı;510329|12|Darnagul filialı;503905|12|Elmlar Akademiyası filialı;510448|12|Narimanov MetroPark filialı;510921|12|Memar Ajami filialı;510932|12|J.Jabbarly filialı;510965|12|Babek Plaza şöbəsi;511209|12|Hazi Aslanov filialı;512424|12|Yasamal filialı;512435|12|Inshaatchilar filialı;512930|12|Sulutepe şöbəsi;510943|13|28 May filialı # 3;501996|13|Ajami filialı # 1;510727|13|Ganjlik filialı # 2;512383|13|Neftchilar filialı # 14;513809|13|Ganja filialı # 4;514143|13|Sumgayit filialı;511351|9|Samad Vurgun filialı;508427|9|Azneft filialı;507376|9|Neftchilar filialı;507592|9|Merkez filialı;504379|9|Otoplaza filialı;504487|9|Nasimi filialı;504670|9|Sumgayit filialı;504959|9|Shaki filialı;506043|9|Bakikhanov filialı;506322|9|Yasamal filialı;506537|9|Ganja filialı;506559|9|Lankaran filialı;502069|9|Ahmadli filialı;503994|9|Khachmaz filialı;501703|9|Khagani filialı;501758|9|Mardakan filialı;510028|9|Khirdalan filialı;510813|9|Hazi Aslanov filialı;510976|9|Shirvan filialı;511083|9|Yeni Sumgayit filialı;511812|9|Yeni Ganja filialı;513348|9|Inshaatchilar filialı;513445|9|Narimanov filialı;514187|9|Ganja-KOB filialı;502122|7|Narimanov filialı;503176|7|Sahil filialı;503983|7|6 saylı filial;501060|7|Lokbatan filialı;510277|7|İnshaatchilar filialı;510909|7|Elmlar Akademiyası filialı;511298|7|Mardakan filialı;507796|7|Markaz filialı;507837|7|Sumgayit filialı;504539|7|"Park İnn" şöbəsi;504573|7|Ganja filialı;506292|7|Khalglar filialı;502092|7|Lankaran filialı;502100|7|Barda filialı;513229|7|Sadarak filialı;513382|7|Salyan filialı;513393|7|Agjabedi filialı;513508|7|Gabala filialı;513575|7|Khachmaz filialı;513605|7|Tovuz filialı;513694|7|Masalli filialı;513876|7|Shamakhi filialı;513939|7|Zabrat filialı;514024|7|Ahmadli filialı;514165|7|Zagatala filialı;508234|14|Markaz filialı;509426|14|Ganja filialı;508524|14|Yasamal filialı;509158|14|Agstafa filialı;509642|14|Neftchilar filialı;507882|14|28 May filialı;504197|14|Tovuz filialı;504692|14|Binagadi filialı;506065|14|Zagatala filialı;510266|14|Khachmaz filialı;508212|14|Sumgayit filialı;508223|14|Ganjlik filialı;512071|14|Jalilabad filialı;512402|14|Agjabedi filialı;513070|14|Khirdalan şöbəsi;513371|14|Goychay filialı;513467|14|Gazakh filialı;513519|14|Absheron filialı;513649|14|Favvaralar şöbəsi;513650|14|Garadagh filialı;513854|14|Icherisheher şöbəsi;508256|15|1 saylı filial;508267|15|2 saylı filial;508278|15|5 saylı filial;509954|15|Ganja şəhər filialı;507224|15|6 saylı filial;503778|15|Lankaran filialı;509404|15|şöbəsi # 1;514079|15|Gabala şöbəsi;501361|16|Merkez filialı;504476|16|Ragamsal 3 filialı;506883|16|Ganja filialı;503972|16|Nakhchivan filialı;512565|16|Ragamsal 6 filialı;512628|16|Shirvan filialı;512662|16|Masally filialı;513207|16|Rauf Aliyev filialı;513423|16|Ragamsal 5 filialı;513520|16|Ragamsal 7 filialı;513531|16|Ragamsal 8 filialı;513810|16|Sumgayit KOB office and Ragamsal filialı;513865|16|Ragamsal 9 filialı;513898|16|Ragamsal 10 filialı;513973|16|KOB Office filialı;506731|3|Bakikhanov filialı;502304|3|Gazakh filialı;502616|3|Mingachevir filialı;502672|3|Khirdalan filialı;502724|3|Khalglar Dostlugu filialı;503552|3|Mardakan filialı;503563|3|Zagatala filialı;503080|3|Jalilabad filialı;503198|3|Salyan filialı;503949|3|Narimanov filialı;501231|3|Nizami filialı;501316|3|Goychay filialı;501402|3|Barda filialı;510192|3|Binagadi filialı;510459|3|Sulh filialı;510772|3|Ismayilli filialı;510846|3|Shirvan filialı;511038|3|Hazi Aslanov filialı;510608|3|Badamdar filialı;504788|3|Azadlig filialı;504960|3|Sabail filialı;504982|3|Khachmaz filialı;506184|3|Khagani filialı;508911|3|Babek filialı;509567|3|Sumgayit filialı;509749|3|Lokbatan filialı;507309|3|20 Yanvar filialı;507826|3|Ganja filialı;504131|3|Shaki filialı;504443|3|Lankaran filialı;504799|3|Elmlar Akademiyası filialı;512855|3|Sabirabad filialı;513230|3|Absheron şöbəsi;513326|3|Shamkir filialı;513553|3|Qabala filialı;513564|3|Nakchivan filialı;513616|3|Tovuz filialı;513672|3|Agjabadi filialı;513821|3|Masalli filialı;513832|3|Guba filialı;513843|3|Goranboy filialı;513995|3|Balakan filialı;514121|3|Imishli filialı;514132|3|Khankendi filialı;514176|3|Kapaz filialı;511243|6|Shirvan filialı;510857|6|Lankaran filialı;504216|6|Zagatala filialı;504261|6|Sumgayit filialı;506300|6|Nakhchivan şöbəsi;502081|6|Mingachevir filialı;502519|6|Yevlakh filialı;504023|6|Ganja filialı;503585|6|Merkez filialı;501026|6|Bash filialı;501082|6|Khachmaz filialı;501509|6|Gazakh filialı;501673|6|Ismayilli filialı;501974|6|Ahmadli filialı;510181|6|Guba filialı;510222|6|Shamakhi filialı;510233|6|Gusar filialı;510437|6|Shaki filialı;510675|6|Sahil filialı;510686|6|20 Yanvar filialı;502445|6|Jalilabad filialı;503756|6|Neftchilar filialı;501349|6|Shabran filialı;511232|6|Shamkir filialı;504391|6|Neftchala filialı;511920|6|Siyazan filialı;512446|6|Yubiley filialı;512510|6|Ağ Town filialı;512747|6|Tovuz filialı;512877|6|Goychay filialı;512963|6|Mardakan;514198|6|Khankendi filialı;503262|2|Landmark şöbəsi;510619|2|Port Baku şöbəsi;503251|2|Ozal Bankchilig şöbəsi;511845|2|Ganja filialı;511942|2|Zagatala filialı;512974|2|Guba filialı;512996|2|Central şöbəsi şöbəsi;513036|2|Sadarak şöbəsi;514154|2|Shusha filialı;503411|17|Sumgayit filialı;512651|17|Buta filialı;501123|18|Gabala filialı;501305|18|Sahil filialı;501101|18|Ganja filialı;510006|18|Sumgayit filialı;501446|18|Narimanov filialı;511049|18|Neftchilar filialı;510169|18|şöbəsi # 2;510200|18|şöbəsi # 3;510288|18|şöbəsi # 4;511191|18|Merkez filialı;512888|18|şöbəsi # 1;512543|19|Icherisheher filialı;512918|19|Ganja filialı;513014|19|Sumgait filialı;513218|19|Ahmad Rajabli filialı;513252|19|Azadlig filialı;513337|19|Samad Vurgun filialı;513791|19|Babek filialı;513887|19|Sadarak filialı;513940|19|Nakhchivan filialı;513984|19|Guba şöbəsi;514013|19|Neftchilar filialı'.split(';').map(x => { const [kod, i, ad] = x.split('|'); return [kod, { i: +i, ad }]; }));
const bankSade = t => azLow(String(t || '')).replace(/["“”«»]/g, '').replace(/\b(asc|qsc|kb|ojsc|cjsc|bank|bankı|banki)\b/g, '').replace(/[^a-zəöüğıçş0-9]/g, '');
function bankTap(t) {
  t = String(t || '').trim(); if (!t) return null;
  const iban = t.replace(/\s/g, '').toUpperCase();
  if (/^AZ\d{2}[A-Z]{4}/.test(iban)) return BANKLAR.find(b => b.swift.startsWith(iban.slice(4, 8))) || null;
  if (/^\d{6}$/.test(t)) { const b = BANKLAR.find(x => x.kod === t); if (b) return b; const f = BANK_FILIAL.get(t); return f ? { ...BANKLAR[f.i], ad: `${BANKLAR[f.i].ad} — ${f.ad}`, kod: t } : null; }
  if (/^[A-Z]{6}[A-Z0-9]{2,5}$/i.test(t)) return BANKLAR.find(b => b.swift.slice(0, 6) === t.slice(0, 6).toUpperCase()) || null;
  const s0 = bankSade(t); return s0.length >= 3 ? BANKLAR.find(b => bankSade(b.ad) === s0) || BANKLAR.find(b => bankSade(b.ad).startsWith(s0)) || null : null;
}
// Bank xanalarını birləşdir: IBAN və ya bank adı yazılanda kod, VÖEN, SWIFT və müxbir hesab özü dolur.
// x = { iban, ad, kod, voen, swift, mh } — hər biri xananın selektoru (olmayanlar buraxıla bilər)
function bankBagla(root, x) {
  if (!document.getElementById('bankl')) { const d = document.createElement('datalist'); d.id = 'bankl'; d.innerHTML = BANKLAR.map(b => `<option value="${esc(b.ad)}">`).join(''); document.body.appendChild(d); }
  const el = k => x[k] && root.querySelector(x[k]);
  if (el('ad')) el('ad').setAttribute('list', 'bankl');
  let auto = null;   // proqramın sonuncu dəfə avtomatik doldurduğu bank
  { const k = el('kod') && el('kod').value.trim(), b0 = k && bankTap(k); if (b0 && (!el('ad') || el('ad').value === b0.ad)) auto = b0; }
  const yaz = (k, v) => { const e = el(k); if (e && !e.disabled && e.value !== v) { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } };
  const ipucu = (k, t) => { const e = el(k); if (!e) return; let h = e.parentNode.querySelector('.bank-ip'); if (!t) { if (h) h.remove(); return; }
    if (!h) { h = document.createElement('div'); h.className = 'bank-ip cell-sub'; h.style.marginTop = '3px'; e.parentNode.appendChild(h); } h.textContent = t; };
  const doldur = (b, saxla) => { if (!b) return; [['ad', b.ad], ['kod', b.kod], ['voen', b.voen], ['swift', b.swift], ['mh', b.mh]].forEach(([k, v]) => { if (k !== saxla) yaz(k, v); }); auto = b; };
  // səhv kod/IBAN yazılanda əvvəlki avtomatik məlumat qalmasın — yalnız proqramın doldurduğu xanalar təmizlənir
  const temizle = saxla => { if (!auto) return; ['ad', 'kod', 'voen', 'swift', 'mh'].forEach(k => { const e = el(k); if (k !== saxla && e && e.value === String(auto[k] || '')) yaz(k, ''); }); auto = null; };
  if (el('iban')) el('iban').addEventListener('input', e => { if (!e.isTrusted) return; const v = e.target.value.replace(/\s/g, '').toUpperCase();
    if (v.length < 8) { ipucu('iban', ''); return; }
    let b = bankTap(v); const k = el('kod') && el('kod').value.trim(), fb = k && bankTap(k);
    if (b && fb && fb.swift === b.swift) b = fb;   // filial kodu artıq yazılıbsa, saxlanılır
    if (b) { ipucu('iban', ''); if (!auto || auto.kod !== b.kod || auto.ad !== b.ad) doldur(b, 'iban'); }
    else { ipucu('iban', /^AZ\d{2}[A-Z]{4}/.test(v) ? `"${v.slice(4, 8)}" kodlu bank siyahıda yoxdur — bank məlumatlarını əl ilə yazın` : ''); temizle('iban'); } });
  if (el('kod')) el('kod').addEventListener('input', e => { if (!e.isTrusted) return; const v = e.target.value.trim();
    if (!/^\d{6}$/.test(v)) { ipucu('kod', ''); temizle('kod'); return; }
    const b = bankTap(v); if (b) { ipucu('kod', ''); doldur(b, 'kod'); } else { ipucu('kod', 'Bu kod siyahıda tapılmadı — yoxlayın və ya məlumatları əl ilə yazın'); temizle('kod'); } });
  if (el('swift')) el('swift').addEventListener('input', e => { if (!e.isTrusted) return; const v = e.target.value.trim(); if (v.length < 8) return; const b = bankTap(v); if (b && (!auto || auto.swift !== b.swift)) doldur(b, 'swift'); });
  if (el('ad')) el('ad').addEventListener('change', e => { if (e.isTrusted) { const b = BANKLAR.find(b => b.ad === e.target.value.trim()); if (b) doldur(b, 'ad'); } });
}
// Bank hesabının tam rekvizitləri (kod, VÖEN, SWIFT, müxbir hesab, filial) — ayarlar: bh:<hesab id>
const bhRekv = (A, id) => { try { return JSON.parse(A['bh:' + id] || '{}'); } catch (_) { return {}; } };
async function bankHesabForm(h) {
  const A = await ayarlar(), R = h ? bhRekv(A, h.id) : {}, kassa = h && /^Kassa/.test(h.bank);
  const m = modal(h ? (kassa ? 'Kassanı düzəlt' : 'Bank hesabını düzəlt') : 'Yeni bank hesabı', `<form id="bf">
    <div class="field"><label class="f">Hesab nömrəsi (IBAN)</label><input class="in" name="n" value="${esc(h && h.hesab_no || '')}" placeholder="AZ00XXXX0000000000000000000" autocomplete="off"></div>
    ${kassa ? '' : `<div class="row2"><div class="field"><label class="f">Bank kodu</label><input class="in" name="kod" value="${esc(R.kod || '')}" inputmode="numeric" placeholder="6 rəqəm"></div>
      <div class="field"><label class="f">Bankın VÖEN-i</label><input class="in" name="voen" value="${esc(R.voen || '')}" inputmode="numeric"></div></div>`}
    <div class="field"><label class="f">${kassa ? 'Ad' : 'Bank (filialı ilə)'}</label><input class="in" name="b" value="${esc(h && h.bank || '')}" required placeholder="məs. Kapital Bank ASC"></div>
    ${kassa ? '' : `<div class="row2"><div class="field"><label class="f">SWIFT</label><input class="in" name="swift" value="${esc(R.swift || '')}" autocomplete="off"></div>
      <div class="field"><label class="f">Müxbir hesab</label><input class="in" name="mh" value="${esc(R.mh || '')}" autocomplete="off"></div></div>`}
    <div class="row3"><div class="field"><label class="f">Valyuta</label><select class="in" name="v">${['AZN', 'USD', 'EUR', 'RUB', 'TRY', 'GBP'].map(x => `<option ${(h ? h.valyuta : 'AZN') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <div class="field"><label class="f">İlkin qalıq</label><input class="in" type="number" step="0.01" name="q" value="${h ? h.ilkin_qaliq : 0}"></div>
      <div class="field"><label class="f">Qalıq tarixi</label><input class="in" type="date" name="t" value="${h && h.ilkin_tarix || ''}"></div></div>
    ${kassa ? '' : `<label style="display:flex;gap:8px;align-items:center;margin-bottom:8px"><input type="checkbox" name="d" ${h && h.edv_depozit ? 'checked' : ''}> ƏDV depozit hesabıdır</label>
    <label style="display:flex;gap:8px;align-items:center;margin-bottom:8px"><input type="checkbox" name="esas" ${h && A.iban && A.iban === h.hesab_no ? 'checked' : ''}> Şirkətin əsas hesabıdır (rekvizitlərdə, müqavilə və hesab-fakturalarda göstərilsin)</label>`}
    ${h ? `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="a" ${h.aktiv ? 'checked' : ''}> Aktivdir</label>` : ''}</form>
    ${kassa ? '' : '<div class="cell-sub" style="margin-top:8px">IBAN, bank kodu və ya SWIFT yazılanda bankın digər məlumatları Mərkəzi Bankın siyahısından avtomatik doldurulur.</div>'}`,
    `${h ? '<button class="btn danger" id="sil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#bf', m);
  if (!kassa) bankBagla(f, { ad: '[name=b]', iban: '[name=n]', kod: '[name=kod]', voen: '[name=voen]', swift: '[name=swift]', mh: '[name=mh]' });
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const v = { bank: f.b.value.trim(), hesab_no: f.n.value.trim().replace(/\s/g, '').toUpperCase() || null, valyuta: f.v.value, ilkin_qaliq: r2(f.q.value), ilkin_tarix: f.t.value || null, edv_depozit: !!(f.d && f.d.checked) };
    if (kassa) v.hesab_no = f.n.value.trim() || h.hesab_no;
    if (v.hesab_no && /^AZ/.test(v.hesab_no) && v.hesab_no.length !== 28) return toast('Azərbaycan IBAN-ı 28 simvoldan ibarət olmalıdır');
    if (h) v.aktiv = f.a.checked;
    try {
      const row = h ? (await q(sb.from('bank_hesablari').update(v).eq('id', h.id).select()))[0] || h : await q(sb.from('bank_hesablari').insert(v).select().single());
      if (!kassa) { const rk = { kod: f.kod.value.trim(), voen: f.voen.value.trim(), swift: f.swift.value.trim().toUpperCase(), mh: f.mh.value.trim().replace(/\s/g, '').toUpperCase() };
        await ayarYaz(A, 'bh:' + row.id, JSON.stringify(rk));
        if (f.esas.checked) { for (const [k, val] of [['bank_adi', v.bank], ['iban', v.hesab_no || ''], ['bank_kod', rk.kod], ['bank_voen', rk.voen], ['bank_swift', rk.swift], ['bank_mh', rk.mh]]) await ayarYaz(A, k, val); } }
      S.cache.bh = null; S.cache.ayar = null; closeModal(); toast('Yadda saxlanıldı'); refresh(); } catch (er) { fail(er); }
  };
  if ($('#sil', m)) $('#sil', m).onclick = async () => { if (!await tesdiq('Hesab və onun əməliyyatları silinsin?')) return;
    try { await q(sb.from('bank_hesablari').delete().eq('id', h.id)); S.cache.bh = null; closeModal(); location.hash = '#/bank'; } catch (er) { fail(er); } };
}
async function bankEmForm(e, hesabId) {
  const bh = await bankHesablari(), A0 = muhFirma() ? await ayarlar() : {};
  const MXB0 = (() => { try { return JSON.parse(A0.mx_bank || '{}'); } catch (_) { return {}; } })();
  const m = modal(e ? 'Əməliyyatı düzəlt' : 'Yeni bank əməliyyatı', `<form id="ef">
    <div class="seg" id="en" style="display:flex;margin-bottom:12px">${['Mədaxil', 'Məxaric'].map(x => `<button type="button" data-n="${x}" class="${(e ? e.nov : 'Məxaric') === x ? 'on' : ''}" style="flex:1">${x}</button>`).join('')}</div>
    <input type="hidden" name="n" value="${e ? e.nov : 'Məxaric'}">
    <div class="row3"><div class="field"><label class="f">Hesab</label><select class="in" name="h">${bh.map(h => `<option value="${h.id}" ${(e ? e.hesab_id : hesabId) === h.id ? 'selected' : ''}>${esc(h.bank)}${h.hesab_no ? ' · ' + esc(h.hesab_no.slice(-4)) : ''}</option>`).join('')}</select></div>
      <div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${e ? e.tarix : today()}" required></div>
      <div class="field"><label class="f">Məbləğ</label><input class="in" type="number" step="0.01" min="0.01" name="m" value="${e ? e.mebleg : ''}" required></div></div>
    <div class="row3"><div class="field"><label class="f">Kateqoriya</label><select class="in" name="k">${BANK_KAT.map(x => `<option ${e && e.kateqoriya === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <div class="field"><label class="f">Kontragentin VÖEN-i</label><input class="in" name="v" value="${esc(e && e.voen || '')}"></div>
      <div class="field"><label class="f">Kontragent</label><input class="in" name="ka" value="${esc(e && e.kontragent || '')}"></div></div>
    <div class="field"><label class="f">Təyinat</label><input class="in" name="ty" value="${esc(e && e.teyinat || '')}"></div>
    ${muhFirma() ? `<div class="field" style="margin-top:6px"><label class="f">Mühasibat yazılışı — qarşı hesab</label><select class="in" name="qh"><option value="">Kateqoriyaya görə avtomatik</option>${hpKodlar().map(k => `<option value="${k}" ${MXB0[e && e.id] === k ? 'selected' : ''}>${k} — ${esc(hpAd(k))}</option>`).join('')}</select>
      <div class="cell-sub" id="eyz" style="margin-top:4px"></div></div>` : ''}</form>`,
    `${e ? '<button class="btn danger" id="sil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#ef', m);
  const yzGoster = () => { if (!$('#eyz', m)) return; const h = bh.find(x => x.id === +f.h.value), pul = h && /^Kassa/.test(h.bank) ? '221' : '223', k = f.qh.value || BANK_KAT_HESAB[f.k.value] || (f.n.value === 'Mədaxil' ? '611' : '731');
    $('#eyz', m).textContent = `Yazılış: Dt ${f.n.value === 'Mədaxil' ? pul : k} — Kt ${f.n.value === 'Mədaxil' ? k : pul}${f.qh.value ? '' : ' (kateqoriyaya görə)'}`; };
  ['h', 'k', 'qh'].forEach(n => f[n] && f[n].addEventListener('change', yzGoster)); yzGoster();
  $$('#en button', m).forEach(b => b.onclick = () => { f.n.value = b.dataset.n; $$('#en button', m).forEach(x => x.classList.toggle('on', x === b)); yzGoster(); });
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const v = { hesab_id: +f.h.value, nov: f.n.value, tarix: f.t.value, mebleg: r2(f.m.value), kateqoriya: f.k.value, voen: f.v.value.trim() || null, kontragent: f.ka.value.trim() || null, teyinat: f.ty.value.trim() || null };
    try { let id = e && e.id; if (e) await q(sb.from('bank_emeliyyatlari').update(v).eq('id', e.id)); else id = (await q(sb.from('bank_emeliyyatlari').insert(v).select('id').single())).id;
      if (f.qh && (f.qh.value || MXB0[id])) { if (f.qh.value) MXB0[id] = f.qh.value; else delete MXB0[id]; await ayarYaz(A0, 'mx_bank', JSON.stringify(MXB0)); S.cache.ayar = null; }
      closeModal(); toast('Yadda saxlanıldı'); refresh(); } catch (er) { fail(er); }
  };
  if ($('#sil', m)) $('#sil', m).onclick = async () => { if (!await tesdiq('Əməliyyat silinsin?')) return;
    try { await q(sb.from('bank_emeliyyatlari').delete().eq('id', e.id)); closeModal(); toast('Silindi'); refresh(); } catch (er) { fail(er); } };
}
// Bank çıxarışı (Kapital Bank və s.): əməliyyatları yükləyir, təyinatdakı qaimə nömrələrinə görə ödənişləri qaimələrə özü bağlayır
const BANK_KODLARI = { AIIB: 'Kapital Bank', IBAZ: 'ABB', PAHA: 'PAŞA Bank', UBAZ: 'Unibank', CAPN: 'Xalq Bank', BRES: 'Bank Respublika', ACAB: 'AccessBank', NABZ: 'Bank of Baku', RZBA: 'Rabitəbank', AZER: 'Azər Türk Bank', YAPI: 'Yapı Kredi', VTBA: 'VTB', TURA: 'TuranBank', AGRB: 'Gunay Bank' };
function qaimeRefler(t) {
  const T = String(t || '').toUpperCase().replace(/([A-Z]{2}\d{4})(\d{6,9})/g, '$1 $2');
  const refs = []; let ser = null;
  T.split(/[\s,;]+/).forEach(w => { if (/^[A-Z]{2}\d{4}$/.test(w)) ser = w; else if (ser && /^\d{6,9}$/.test(w)) refs.push([ser, w.replace(/^0+/, '')]); });
  const aralig = /\bDEN\b/.test(T) && /\bDEK\b/.test(T) && refs.length === 2;
  const tm = T.match(/(\d{2})\.(\d{2})\.(\d{4})\s*-\s*(\d{2})\.(\d{2})\.(\d{4})/);
  return { refs, aralig, tarix: tm ? [`${tm[3]}-${tm[2]}-${tm[1]}`, `${tm[6]}-${tm[5]}-${tm[4]}`] : null };
}
// Təyinata 130 simvol sığdığı üçün qaimə nömrələri tam yazılmır — ödənişlər qaimələrə avtomatik bağlanmır; ödəniş vəziyyəti əvəzləşmə faylından gəlir
const BANK_AVTO_BAGLA = false;
function bankIdxal(hesabId, bh) {
  let ust = [];
  idxalPencere({
    basliq: 'İdxal: bank çıxarışı',
    izah: '',
    ust: r => { ust = r; },
    saheler: [{ k: 'tarix', ad: 'Tarix', lazim: true, tip: 'tarix', ox: ['tarix', 'əməliyyattarixi', 'date', 'valyutalaşmatarixi'] },
      { k: 'sened', ad: 'Sənədin nömrəsi', ox: ['sənədinnömrəsi', 'sənəd', 'sənədnömrəsi', 'referans'] },
      { k: 'eks', ad: 'Əks hesab (hesab / ad / VÖEN)', ox: ['əkshesabınnömrəsiadıvəvöeni', 'əkshesab', 'qarşıtərəf', 'kontragent'] },
      { k: 'mebleg', ad: 'Məbləğ (±)', tip: 'eded', ox: ['azndəyəri', 'məbləğ', 'mebleg', 'amount'] },
      { k: 'medaxil', ad: 'Mədaxil (kredit)', tip: 'eded', ox: ['mədaxil', 'medaxil', 'kredit', 'daxilolma', 'credit'] },
      { k: 'mexaric', ad: 'Məxaric (debet)', tip: 'eded', ox: ['məxaric', 'mexaric', 'debet', 'debit', 'silinmə'] },
      { k: 'voen', ad: 'VÖEN (ayrıca sütundursa)', ox: ['vöen', 'voen'] },
      { k: 'teyinat', ad: 'Təyinat', ox: ['təyinat', 'teyinat', 'ödənişintəyinatı', 'açıqlama', 'description'] }],
    numune: [['05.01.2026', '27225598585', 'AZ27IBAZ40060019445923365262 / CAHAN TICARAT MMC / 0200680041', -622.92, '', '', '', 'MT2601 10071114 EQ ESAS ODEN']],
    yaz: async (rows, ir) => {
      // --- başlıqdan: hesab nömrəsi, ilkin/son qalıq, VÖEN, dövr
      const U = {}; ust.forEach(r => { for (let i = 0; i < r.length - 1; i += 2) { const k = normBas(r[i]); if (k) U[k] = String(r[i + 1] == null ? '' : r[i + 1]).trim(); } });
      const tap = (...a) => { for (const k of Object.keys(U)) if (a.some(x => k.startsWith(x))) return U[k]; return ''; };
      const iban = tap('hesabnömrəsi').replace(/\s/g, ''), val = tap('hesabınvalyutası') || 'AZN', ilkin = idxalEded(tap('ilkinqalıq')), son = idxalEded(tap('sonqalıq'));
      const voenOz = tap('vöen').replace(/\D/g, ''), dovr = tap('dövrüçün').match(/(\d{2})\/(\d{2})\/(\d{4})/);
      const A = await ayarlar(); if (voenOz && !A.firma_voen) { await ayarYaz(A, 'firma_voen', voenOz); S.cache.ayar = null; }
      let hesablar = await q(sb.from('bank_hesablari').select('*').order('id'));
      let h = iban ? hesablar.find(x => (x.hesab_no || '').replace(/\s/g, '') === iban) : hesablar.find(x => x.id === hesabId);
      if (!h) {
        const bank = (iban && (bankTap(iban) || {}).ad) || (hesablar.find(x => x.id === hesabId) || {}).bank || 'Bank';
        h = await q(sb.from('bank_hesablari').insert({ bank, hesab_no: iban || null, valyuta: val, ilkin_qaliq: ilkin != null && !isNaN(ilkin) ? ilkin : 0, ilkin_tarix: dovr ? `${dovr[3]}-${dovr[2]}-${dovr[1]}` : null }).select().single());
      }
      S.cache.bh = null;
      // --- mövcud məlumat: təkrar sənədlər, qaimələr və onların qalıqları
      const [kb, ko, qm, od] = await Promise.all([all(() => sb.from('bank_emeliyyatlari').select('sened').order('id')), all(() => sb.from('qaime_odenisleri').select('sened').order('id')),
        all(() => sb.from('qaimeler').select('id,istiqamet,voen,seriya,nomre,tarix,esas,edv,edvsiz').order('tarix').order('id')), all(() => sb.from('qaime_odenisleri').select('qaime_id,mebleg,edv').order('id'))]);
      const kohne = new Set([...kb, ...ko].map(x => x.sened).filter(Boolean));
      const Q = new Map(qm.map(x => [x.id, { ...x, cem: num(x.esas) + num(x.edv) + num(x.edvsiz), pb: 0, pe: 0 }]));
      od.forEach(o => { const x = Q.get(o.qaime_id); if (x) { x.pe += num(o.edv); x.pb += num(o.mebleg) - num(o.edv); } });
      const bazaQal = x => r2(x.cem - num(x.edv) - x.pb), edvQal = x => r2(num(x.edv) - x.pe);
      const qaimeTap = (ist, voen, ser, no) => qm.find(x => x.istiqamet === ist && x.voen === voen && String(x.seriya || '').toUpperCase() === ser && String(x.nomre || '').replace(/^0+/, '') === no);
      const emel = [], oden = []; let bagli = 0, fifo = 0, tekrar = 0, qalan = 0;
      rows.forEach(r => {
        const sened = r.sened ? String(r.sened).trim() : null;
        if (sened && kohne.has(sened)) { tekrar++; return; } if (sened) kohne.add(sened);
        let m = r.mebleg != null ? num(r.mebleg) : num(r.medaxil) - num(r.mexaric); if (!m) return;
        const nov = m > 0 ? 'Mədaxil' : 'Məxaric'; m = r2(Math.abs(m));
        const p = String(r.eks || '').split('/').map(x => x.trim());
        const voen = (r.voen ? String(r.voen) : (p.length >= 3 ? p[p.length - 1] : '')).replace(/\D/g, ''), kontr = p.length >= 3 ? p.slice(1, -1).join(' / ') : (p[0] || null), tey = String(r.teyinat || '').trim();
        const T = tey.toUpperCase(), R = qaimeRefler(tey), edvOd = /^EDV\s*ODEN/.test(T), esasOd = !edvOd && (/ESAS\s*ODE|QAIME|EQF|\bEQ\b/.test(T) || R.refs.length > 0);
        let kat = nov === 'Mədaxil' ? 'Digər gəlir' : 'Digər xərc';
        if (/XİDMƏT HAQQI|XIDMET HAQQI/.test(T) || /xidmət haqqı/i.test(tey)) kat = 'Bank xərci';
        else if (/VID=\d+|VERGI XIDM|VERGİ XİDM/.test(T)) kat = 'Vergi ödənişi';
        else if ((voenOz && voen === voenOz) || /OZ HESABLARIM/.test(T)) kat = 'Hesablar arası';
        else if (/KAPITAL BANK/i.test(kontr || '') && nov === 'Mədaxil') kat = 'Kassadan mədaxil';
        else if (edvOd || esasOd) kat = nov === 'Məxaric' ? 'Təchizatçıya ödəniş' : 'Alıcıdan daxilolma';
        // --- qaiməyə bağlama
        let qal = m;
        if (BANK_AVTO_BAGLA && (edvOd || esasOd) && voen && voen !== voenOz) {
          const ist = nov === 'Məxaric' ? 'gelen' : 'geden';
          let hedef = [];
          if (R.aralig) { const a = qaimeTap(ist, voen, ...R.refs[0]), b = qaimeTap(ist, voen, ...R.refs[1]);
            // aralığın bir ucu bu ildən əvvəldirsə (yüklənməyib), tapılan ucdan istifadə et
            const t1 = a ? a.tarix : '0000-01-01', t2 = b ? b.tarix : r.tarix;
            if (a || b) hedef = qm.filter(x => x.istiqamet === ist && x.voen === voen && x.tarix >= (t1 < t2 ? t1 : t2) && x.tarix <= (t1 < t2 ? t2 : t1)); }
          else if (R.refs.length) hedef = R.refs.map(([s_, n_]) => qaimeTap(ist, voen, s_, n_)).filter(Boolean);
          else if (R.tarix) hedef = qm.filter(x => x.istiqamet === ist && x.voen === voen && x.tarix >= R.tarix[0] && x.tarix <= R.tarix[1]);
          let isFifo = false;
          if (!hedef.length && !R.refs.length && !R.tarix) { hedef = qm.filter(x => x.istiqamet === ist && x.voen === voen && x.tarix <= r.tarix); isFifo = true; }
          hedef = [...new Set(hedef)].map(x => Q.get(x.id)).sort((a, b) => a.tarix < b.tarix ? -1 : a.tarix > b.tarix ? 1 : a.id - b.id);
          for (const x of hedef) {
            if (qal <= 0.004) break;
            const bos = edvOd ? edvQal(x) : bazaQal(x); if (bos <= 0.004) continue;
            const v = r2(Math.min(bos, qal));
            oden.push({ qaime_id: x.id, tarix: r.tarix, mebleg: v, edv: edvOd ? v : 0, hesab_id: h.id, sened, qeyd: (isFifo ? '[avtomatik, köhnədən yeniyə] ' : '') + tey.slice(0, 300) });
            if (edvOd) x.pe += v; else x.pb += v; qal = r2(qal - v);
          }
          if (qal < m) { bagli++; if (isFifo) fifo++; }
          if (qal > 0.004 && qal < m) qalan++;
        }
        if (qal > 0.004) emel.push({ hesab_id: h.id, tarix: r.tarix, nov, mebleg: qal, kateqoriya: kat, voen: voen || null, kontragent: kontr || null, teyinat: (qal < m ? `[qaimələrdən artıq qalan] ` : '') + tey.slice(0, 480) || null, sened });
      });
      const n = emel.length + oden.length; let i = 0;
      for (const x of hisse(emel, 500)) { await q(sb.from('bank_emeliyyatlari').insert(x)); i += x.length; ir(i, n); }
      for (const x of hisse(oden, 500)) { await q(sb.from('qaime_odenisleri').insert(x)); i += x.length; ir(i, n); }
      // --- yoxlama: hesablanan son qalıq bankın son qalığı ilə
      let yoxla = '';
      if (son != null && !isNaN(son)) {
        const [be2, qo2, hh] = await Promise.all([all(() => sb.from('bank_emeliyyatlari').select('nov,mebleg').eq('hesab_id', h.id).order('id')), all(() => sb.from('v_qaime_odenisleri').select('istiqamet,mebleg').eq('hesab_id', h.id).order('id')), q(sb.from('bank_hesablari').select('ilkin_qaliq').eq('id', h.id).single())]);
        const hes = r2(num(hh.ilkin_qaliq) + be2.reduce((s, x) => s + (x.nov === 'Mədaxil' ? 1 : -1) * num(x.mebleg), 0) + qo2.reduce((s, x) => s + (x.istiqamet === 'geden' ? 1 : -1) * num(x.mebleg), 0));
        yoxla = Math.abs(hes - son) < 0.01 ? ` Son qalıq bankla eynidir: ${fmt(son, 2)} ₼ ✓` : ` Diqqət: hesablanan qalıq ${fmt(hes, 2)} ₼, bankda ${fmt(son, 2)} ₼.`;
      }
      try { localStorage.setItem('son_yukleme_' + S.magaza.id, new Date().toLocaleString('az-AZ', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })); } catch (_) {}
      return `${h.bank}: ${rows.length - tekrar} əməliyyat yükləndi${oden.length ? ` — ${oden.length} ödəniş qaimələrə bağlandı` : ''}${tekrar ? `, ${tekrar} təkrar buraxıldı` : ''}.${yoxla}`;
    },
  });
}

/* ---------- Əvəzləşmə (ƏDV) ---------- */
// Yuvarlaqlaşdırma qaimələri: e-taxes-in yaratdığı 0,01–0,05 ₼-lıq qaimələr — siyahı və silmə
async function yuvarlaqQaimeler() {
  const yer = $('#yuvq'); if (!yer) return;
  const L = await all(() => sb.from('v_qaimeler').select('id,istiqamet,voen,kontragent,seriya,nomre,tarix,cem,odenilib').eq('ilkin', false).gte('cem', -0.05).lte('cem', 0.05).order('tarix')).catch(() => []);
  if (!L.length) { yer.innerHTML = ''; return; }
  const w = canWrite();
  yer.innerHTML = `<div class="card" style="padding:0;margin-top:16px"><div style="display:flex;align-items:center;gap:10px;padding:16px 20px 6px;flex-wrap:wrap">
      <h3 style="margin:0;flex:1">Yuvarlaqlaşdırma qaimələri (${L.length})</h3>${w ? '<button class="btn danger" id="yqsil">Hamısını sil</button>' : ''}</div>
    <p class="muted" style="font-size:12.5px;margin:0 20px 10px">Məbləği 0,05 ₼-dan az olan qaimələr (bütün aylar üzrə). Silinəndə onlara bağlı ödənişlər də silinir.</p>
    <table class="t" data-flt="0"><thead><tr><th>Növ</th><th>VÖEN</th><th>Kontragent</th><th>Seriya / nömrə</th><th>Tarix</th><th class="n">Məbləğ</th><th class="n">Ödənilib</th>${w ? '<th></th>' : ''}</tr></thead>
    <tbody>${L.map(x => `<tr><td>${x.istiqamet === 'gelen' ? 'Gələn' : 'Gedən'}</td><td>${esc(x.voen || '')}</td><td>${esc(qisaAd(x.kontragent || ''))}</td><td>${esc([x.seriya, x.nomre].filter(Boolean).join(' '))}</td>
      <td>${fd(x.tarix)}</td><td class="n">${fmt(x.cem, 2)}</td><td class="n">${fmt(x.odenilib, 2)}</td>${w ? `<td style="width:50px"><button class="btn sm" data-yqs="${x.id}" title="Sil">✕</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`;
  const sil = async ids => {
    try { for (let i = 0; i < ids.length; i += 100) await q(sb.from('qaimeler').delete().in('id', ids.slice(i, i + 100)));
      toast(`${ids.length} qaimə silindi`); route(); } catch (er) { fail(er); } };
  if ($('#yqsil')) $('#yqsil').onclick = async () => { if (await tesdiq(`${L.length} yuvarlaqlaşdırma qaiməsi (cəmi ${fmt(L.reduce((t, x) => t + num(x.cem), 0), 2)} ₼) və onlara bağlı ödənişlər silinsin?`)) sil(L.map(x => x.id)); };
  $$('[data-yqs]').forEach(b => b.onclick = async () => { if (await tesdiq('Bu qaimə və ona bağlı ödənişlər silinsin?')) sil([+b.dataset.yqs]); });
}
async function pageEvez(params) {
  const ay = params.get('ay') || kecenAy(), son = ayinSonu(ay);
  shell('evez', 'Əvəzləşmə (ƏDV)', ayAdi(ay), `<select class="in" id="eay" style="width:auto">${ayOpt(ay)}</select><button class="btn primary" id="exls">${ico('down')}İxrac</button>`);
  $('#eay').onchange = e => { location.hash = '#/evez?ay=' + e.target.value; };
  const [od, gd, gm] = await Promise.all([
    all(() => sb.from('v_qaime_odenisleri').select('*').eq('istiqamet', 'gelen').gte('tarix', ay).lte('tarix', son).order('tarix').order('id')),
    all(() => sb.from('qaimeler').select('*').eq('istiqamet', 'geden').eq('ilkin', false).gte('tarix', ay).lte('tarix', son).order('tarix')),
    all(() => sb.from('gomruk').select('*').eq('nov', 'idxal').gte('tarix', ay).lte('tarix', son).order('tarix')),
  ]);
  const sum = (l, k) => l.reduce((a, x) => a + num(x[k]), 0);
  const hes = sum(gd, 'edv'), ev1 = sum(od, 'edv'), ev2 = sum(gm, 'edv'), net = r2(hes - ev1 - ev2);
  const kicik = x => num(x.mebleg) <= 0.05 || /yuvarlaq/i.test(x.qeyd || ''), kicikOd = od.filter(kicik);
  $('#page').innerHTML = `<div class="grid kpis">
      <div class="card kpi"><div class="lbl">Hesablanmış ƏDV (gedən qaimələr)</div><div class="val">${man(hes)}</div><div class="cmp">${gd.length} qaimə</div></div>
      <div class="card kpi"><div class="lbl">Əvəzləşən: ödənilmiş gələn qaimələr</div><div class="val">${man(ev1)}</div><div class="cmp">${od.length} ödəniş</div></div>
      <div class="card kpi"><div class="lbl">Əvəzləşən: idxalda ödənilmiş ƏDV</div><div class="val">${man(ev2)}</div><div class="cmp">${gm.length} bəyannamə</div></div>
      <div class="card kpi"><div class="lbl">${net >= 0 ? 'Büdcəyə ödəniləcək ƏDV' : 'Artıq ödənilmiş ƏDV'}</div><div class="val ${net > 0 ? 'neg' : 'pos'}">${man(Math.abs(net))}</div><div class="cmp">${ayAdi(ay)}</div></div></div>
    <div class="card" style="padding:0;margin-top:16px"><div style="display:flex;align-items:center;gap:10px;padding:18px 20px 0;flex-wrap:wrap"><h3 style="margin:0;flex:1">Əvəzləşməyə daxil olan ödənişlər (gələn qaimələr)</h3>
      ${canWrite() && kicikOd.length ? `<button class="btn danger" id="kosil">Yuvarlaqlaşdırma ödənişlərini sil (${kicikOd.length})</button>` : ''}</div>
    ${od.length ? `<table class="t"><thead><tr><th>VÖEN</th><th>Təchizatçı</th><th>Seriya</th><th>Nömrə</th><th>Qaimə tarixi</th><th>Ödəniş tarixi</th><th class="n">Qaimə ƏDV-si</th><th class="n">Ödənilən məbləğ</th><th class="n">o cümlədən ƏDV</th></tr></thead>
      <tbody>${od.map(x => `<tr${kicik(x) ? ' style="background:#fff7ed"' : ''}><td>${esc(x.voen || '')}</td><td>${esc(qisaAd(x.kontragent))}</td><td>${esc(x.seriya || '')}</td><td>${esc(x.nomre || '')}</td><td>${fd(x.qaime_tarix)}</td><td>${fd(x.tarix)}</td>
        <td class="n">${fmt(x.qaime_edv, 2)}</td><td class="n">${fmt(x.mebleg, 2)}${kicik(x) && canWrite() ? ` <button class="btn sm" data-kos="${x.id}" title="Bu ödənişi sil">✕</button>` : ''}${/yuvarlaq/i.test(x.qeyd || '') ? '<div class="cell-sub">yuvarlaqlaşdırma</div>' : ''}</td><td class="n"><b>${fmt(x.edv, 2)}</b></td></tr>`).join('')}</tbody>
      <tfoot><tr><td>${od.length}</td><td></td><td></td><td></td><td></td><td></td><td></td><td class="n">${fmt(sum(od, 'mebleg'), 2)}</td><td class="n">${fmt(ev1, 2)}</td></tr></tfoot></table>`
      : '<div class="empty muted" style="padding:24px">Bu ay gələn qaimələrə ödəniş yazılmayıb</div>'}</div>
    <div id="yuvq"></div>
    <p class="muted" style="font-size:12.5px">Hesablanmış ƏDV gedən qaimə-fakturaların tarixinə, əvəzləşdirilən ƏDV isə ödəniş tarixinə əsasən müəyyən edilir.</p>`;
  yuvarlaqQaimeler();
  const odSil = async ids => { try { await q(sb.from('qaime_odenisleri').delete().in('id', ids)); toast(`${ids.length} ödəniş silindi`); route(); } catch (er) { fail(er); } };
  if ($('#kosil')) $('#kosil').onclick = async () => { if (await tesdiq(`${kicikOd.length} yuvarlaqlaşdırma ödənişi (cəmi ${fmt(sum(kicikOd, 'mebleg'), 2)} ₼) silinsin? Qaimələrin özü qalır, sadəcə bu kiçik ödənişlər əvəzləşmədən çıxır.`)) odSil(kicikOd.map(x => x.id)); };
  $$('[data-kos]').forEach(b => b.onclick = async () => { if (await tesdiq('Bu yuvarlaqlaşdırma ödənişi silinsin? Qaimə-faktura saxlanılacaq.')) odSil([+b.dataset.kos]); });
  $('#exls').onclick = () => xlsxEndir(`Əvəzləşmə ${ayAdi(ay)} — ${firmaAdi()}`, [
    { ad: 'Əvəzləşmə', rows: [['VÖEN', 'Təchizatçı', 'Seriya', 'Nömrə', 'Qaimə tarixi', 'Ödəniş tarixi', 'Qaimənin əsas məbləği', 'Qaimənin ƏDV-si', 'Ödənilən məbləğ', 'o cümlədən ƏDV'],
      ...od.map(x => [x.voen || '', x.kontragent || '', x.seriya || '', x.nomre || '', fd(x.qaime_tarix), fd(x.tarix), num(x.qaime_esas), num(x.qaime_edv), num(x.mebleg), num(x.edv)])] },
    { ad: 'Xülasə', rows: [['Göstərici', 'Məbləğ'], ['Hesablanmış ƏDV (gedən qaimələr)', hes], ['Əvəzləşən ƏDV — ödənilmiş gələn qaimələr', ev1], ['Əvəzləşən ƏDV — idxal', ev2], [net >= 0 ? 'Büdcəyə ödəniləcək' : 'Artıq ödənilmiş', Math.abs(net)]] }]);
}

/* ---------- Əmək haqqı ---------- */
// Qeyri-neft-qaz, qeyri-dövlət sektoru (taxes.gov.az, 2026). İl üzrə gəlir vergisi pilləsi.
// İstehsalat təqvimi: həftəiçi günlərdən istirahət olanlar (bayram + köçürülmüş). Mənbə: ƏƏSMN, 2026-cı il istehsalat təqvimi.
const ISTIRAHET = {
  2026: ['01-01', '01-02', '01-20', '03-09', '03-20', '03-23', '03-24', '03-25', '03-26', '03-27', '03-30', '05-11', '05-27', '05-28', '05-29', '06-15', '06-26', '11-09', '11-10', '12-31'],
};
const _ist = {}; const istirahetDir = d => { const y = d.slice(0, 4); if (!_ist[y]) _ist[y] = new Set((ISTIRAHET[y] || []).map(x => `${y}-${x}`)); return _ist[y].has(d); };
// [a, b] aralığında iş günlərinin sayı (B.e–Cümə, bayram və köçürülmüş istirahət günləri çıxılmaqla)
function isGunleri(a, b) {
  let n = 0; const d = new Date(a + 'T00:00:00'), son = new Date(b + 'T00:00:00');
  for (; d <= son; d.setDate(d.getDate() + 1)) { const g = d.getDay(); if (g === 0 || g === 6) continue; if (!istirahetDir(iso(d))) n++; }
  return n;
}
// Əməkdaşın həmin ayda işlədiyi iş günləri: işə qəbul / çıxış tarixinə görə
function emekGun(x, ay, sonT) {
  const son = ayinSonu(ay), a = x.ise_qebul && x.ise_qebul > ay ? x.ise_qebul : ay; let b = x.cixis && x.cixis < son ? x.cixis : son;
  if (sonT && sonT >= ay && sonT < b) b = sonT;
  const cem = isGunleri(ay, son), is = a > b ? 0 : isGunleri(a, b);
  return { is, cem, tam: is >= cem, maas: cem ? r2(num(x.maas) * Math.min(is, cem) / cem) : num(x.maas) };
}
const sT0 = d => d;
function emekHesabla(g, il, esas) {
  g = num(g); const R = {};
  if (il < 2026) R.gv = g <= 8000 ? 0 : 0.14 * (g - 8000);
  else { const [p, b1, b2] = il === 2026 ? [0.03, 75, 625] : il === 2027 ? [0.05, 125, 675] : [0.07, 175, 725];
    R.gv = g <= 2500 ? p * Math.max(0, g - (esas ? 200 : 0)) : g <= 8000 ? b1 + 0.10 * (g - 2500) : b2 + 0.14 * (g - 8000); }
  R.dsmf_i = g <= 200 ? 0.03 * g : g <= 8000 ? 6 + 0.10 * (g - 200) : 786 + 0.10 * (g - 8000);
  R.dsmf_v = g <= 200 ? 0.22 * g : g <= 8000 ? 44 + 0.15 * (g - 200) : 1214 + 0.11 * (g - 8000);
  R.iss_i = 0.005 * g; R.iss_v = 0.005 * g;
  const hed = il >= 2026 ? 2500 : 8000, sabit = hed * 0.02;
  R.tib_i = g <= hed ? 0.02 * g : sabit + 0.005 * (g - hed); R.tib_v = R.tib_i;
  Object.keys(R).forEach(k => { R[k] = r2(R[k]); });
  R.net = r2(g - R.gv - R.dsmf_i - R.iss_i - R.tib_i); R.xerc = r2(g + R.dsmf_v + R.iss_v + R.tib_v);
  return R;
}
// Fərdi sahibkarın öz sahibkarlıq fəaliyyəti üzrə MDSS (2026-dan): aylıq gəlirin (xərc çıxılmadan) 2%-i, min. əməkhaqqının 15%-dən az, 100%-dən çox olmamaqla
const MIN_EMEK = { 2025: 400, 2026: 400 };
function sahibkarMdss(gelir, il) {
  const me = MIN_EMEK[il] || MIN_EMEK[2026];
  if (il < 2026) return null;
  return r2(Math.min(Math.max(num(gelir) * 0.02, me * 0.15), me));
}
async function pageSahibkarMdss(params) {
  const il = +(params.get('il') || today().slice(0, 4)), w = canWrite(), A = await ayarlar(), fs = fsMi(A) && il >= 2026, rent = edvRent(A);
  shell('msatis', 'Aylıq satış', '', `<select class="in" id="sil" style="width:auto">${[il + 1, il, il - 1, il - 2].map(y => `<option ${y === il ? 'selected' : ''}>${y}</option>`).join('')}</select>`);
  $('#sil').onchange = e => { location.hash = `#/msatis?il=${e.target.value}`; };
  const aylar = Array.from({ length: 12 }, (_, i) => `${il}-${String(i + 1).padStart(2, '0')}-01`).filter(a => a <= today());
  const me = MIN_EMEK[il] || 400, sade = sadeMi(A);
  const setir = aylar.map(a => {
    const el = A['mdss_gelir_' + a.slice(0, 7)], gelir = num(el), ea = A['satis_azad_' + a.slice(0, 7)], azad = num(ea);
    const edv18 = sade ? 0 : r2(gelir * 18 / 118), edv = sade ? r2((gelir + azad) * sadeDerece(A) / 100) : r2(edv18 * rent / 100);
    const mdss = fs ? sahibkarMdss(gelir + azad, il) : 0, its = fs ? r2(me * 0.04) : 0;
    return { a, el, gelir, ea, azad, edv18, edv, mdss, its, cem: r2(edv + mdss + its) };
  });
  const cem = f => r2(setir.reduce((s, x) => s + num(x[f]), 0));
  const kodu = (k, s) => `<div class="muted" style="font-weight:400;font-size:11px">kod ${k} · səviyyə ${s}</div>`;
  $('#page').innerHTML = `<div class="tbl-wrap"><table class="t" data-flt="0"><thead><tr><th>Ay</th><th class="n">${sade ? 'Satış' : 'ƏDV-li satış'}</th>${sade ? '' : '<th class="n">o cümlədən ƏDV (18%)</th>'}<th class="n">${sade ? 'Digər gəlir (satışdankənar)' : 'ƏDV-dən azad / cəlb edilməyən'}</th>
      <th class="n">${sade ? `Sadələşdirilmiş vergi (${fmt(sadeDerece(A), 2)}%)${A.sade_kod ? kodu(A.sade_kod, 1) : ''}` : `Ödəniləcək ƏDV (${fmt(rent, 2)}%)${kodu(fsMi(A) ? 114118 : 114117, 1)}`}</th>
      ${fs ? `<th class="n">Sahibkarın MDSS-i (2%)${kodu(FS_SAHE_KOD[A.fs_sahe || 'Ticarət'], 4)}</th><th class="n">Sahibkarın İTS-i${kodu(124300, 7)}</th>` : ''}<th class="n">Cəmi</th></tr></thead>
      <tbody>${setir.map(x => `<tr><td>${ayAdi(x.a)}</td>
        <td class="n">${w ? `<input class="in" style="text-align:right;padding:5px 8px;width:130px" data-ay="${x.a.slice(0, 7)}" value="${x.el != null && x.el !== '' ? esc(x.el) : ''}" placeholder="0,00">` : fmt(x.gelir, 2)}</td>
        ${sade ? '' : `<td class="n muted">${x.gelir ? fmt(x.edv18, 2) : ''}</td>`}
        <td class="n">${w ? `<input class="in" style="text-align:right;padding:5px 8px;width:130px" data-az="${x.a.slice(0, 7)}" value="${x.ea != null && x.ea !== '' ? esc(x.ea) : ''}" placeholder="0,00">` : fmt(x.azad, 2)}</td>
        <td class="n">${fmt(x.edv, 2)}</td>
        ${fs ? `<td class="n">${fmt(x.mdss, 2)}${x.mdss === r2(me * 0.15) && x.gelir * 0.02 < me * 0.15 ? ' <span class="badge b-gray">min.</span>' : x.mdss === me && x.gelir * 0.02 > me ? ' <span class="badge b-gray">maks.</span>' : ''}</td><td class="n">${fmt(x.its, 2)}</td>` : ''}
        <td class="n"><b>${fmt(x.cem, 2)}</b></td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Cəmi</td><td class="n sabit">${fmt(cem('gelir'), 2)}</td>${sade ? '' : `<td class="n sabit">${fmt(cem('edv18'), 2)}</td>`}<td class="n sabit">${fmt(cem('azad'), 2)}</td><td class="n sabit">${fmt(cem('edv'), 2)}</td>${fs ? `<td class="n sabit">${fmt(cem('mdss'), 2)}</td><td class="n sabit">${fmt(cem('its'), 2)}</td>` : ''}<td class="n sabit"><b>${fmt(cem('cem'), 2)}</b></td></tr></tfoot></table></div>
    <p class="muted" style="font-size:12.5px;line-height:1.6">Ayın satışını yazın, qalanı avtomatik hesablanır. ${sade ? `Sadələşdirilmiş vergi = (satış + digər gəlir) × ${fmt(sadeDerece(A), 2)}%, rüblük ödənilir (dərəcəni` : `ƏDV = satışın ƏDV hissəsi (satış × 18/118) × ${fmt(rent, 2)}% (faizi`} <a href="#/ayarlar?t=vergi">Ayarlar → Vergi və ödənişlər</a>-də dəyişə bilərsiniz).${fs ? ` Sahibkarın MDSS-i satışın 2%-i — ayda ən azı ${fmt(me * 0.15, 0)} ₼, ən çoxu ${me} ₼; İTS hər ay ${fmt(me * 0.04, 2)} ₼.` : ''}</p>`;

  $$('[data-ay]').forEach(inp => inp.onchange = async () => {
    try { const v = inp.value.trim().replace(/\s/g, '').replace(',', '.'); if (v && isNaN(+v)) return toast('Rəqəm yazın');
      await ayarYaz(A, 'mdss_gelir_' + inp.dataset.ay, v); S.cache.ayar = null; refresh(); } catch (er) { fail(er); }
  });
  $$('[data-az]').forEach(inp => inp.onchange = async () => {
    try { const v = inp.value.trim().replace(/\s/g, '').replace(',', '.'); if (v && isNaN(+v)) return toast('Rəqəm yazın');
      await ayarYaz(A, 'satis_azad_' + inp.dataset.az, v); S.cache.ayar = null; refresh(); } catch (er) { fail(er); }
  });
}
// Ödəniləcək məbləğlər büdcə səviyyə və təsnifat kodları ilə (mühasibin ödəniş cədvəli kimi)
const FS_SAHE_KOD = { 'Ticarət': 121340, 'Tikinti': 121350 };
function odenisKodlari(fs, sahe, A = {}) {
  const ik = fs ? 111121 : 111254;   // icarə haqqından ödəmə mənbəyində vergi
  return [
    { q: 'isci', ad: 'Gəlir vergisi (işçidən tutulan)', sev: 1, kod: 111111, k: 'gelir_vergisi' },
    { q: 'isci', ad: 'Pensiya fondu — MDSS (işçidən tutulan)', sev: 4, kod: fs ? 121212 : 121211, k: 'dsmf_isci' },
    { q: 'isci', ad: 'İşsizlikdən sığorta (işçidən tutulan)', sev: 4, kod: 123200, k: 'issizlik_isci' },
    { q: 'isci', ad: 'İcbari tibbi sığorta (işçidən tutulan)', sev: 7, kod: 124210, k: 'tibbi_isci' },
    { q: 'mues', ad: 'Pensiya fondu — MDSS (işəgötürən tərəfindən)', sev: 4, kod: fs ? 121112 : 121111, k: 'dsmf_isveren' },
    { q: 'mues', ad: 'İşsizlikdən sığorta (işəgötürən tərəfindən)', sev: 4, kod: 123100, k: 'issizlik_isveren' },
    { q: 'mues', ad: 'İcbari tibbi sığorta (işəgötürən tərəfindən)', sev: 7, kod: 124110, k: 'tibbi_isveren' },
    ...(fs ? [{ q: 'sah', ad: 'Sahibkarın icbari tibbi sığorta haqqı', sev: 7, kod: 124300, k: 'sah_its' },
      { q: 'sah', ad: `${sahe} sahəsində sahibkarlıq fəaliyyəti ilə məşğul olan fiziki şəxslər üzrə sosial ayırmalar (MDSS)`, sev: 4, kod: FS_SAHE_KOD[sahe] || 121340, k: 'sah_mdss' }] : []),
    { q: 'icare', ad: 'Fiziki şəxsə ödənilən icarə haqqından ödəmə mənbəyində vergi (14%)', sev: 1, kod: ik || '', k: 'icare_vergi', icare: true },
    ...(sadeMi(A) ? [{ q: 'sade', ad: `Sadələşdirilmiş vergi (${fmt(sadeDerece(A), 2)}%, rüblük)`, sev: 1, kod: A.sade_kod || '—', k: 'sade' }]
      : [{ q: 'edv', ad: 'Əlavə dəyər vergisi (ƏDV)', sev: 1, kod: fs ? 114118 : 114117, k: 'edv' }])];
}
async function pageEmekOdenis(params) {
  const A = await ayarlar(), fs = fsMi(A), sahe = A.fs_sahe || 'Ticarət', rej = ['rub', 'ara'].includes(params.get('r')) ? params.get('r') : 'ay';
  const ay = params.get('ay') || ayBasi(today()), il = +ay.slice(0, 4);
  // dövrün ayları
  const ayArt = (a, n) => { const d = new Date(a + 'T00:00:00'); d.setMonth(d.getMonth() + n); return iso(d).slice(0, 8) + '01'; };
  const rubBas = a => `${a.slice(0, 4)}-${String(Math.floor((+a.slice(5, 7) - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;
  let aylar;
  if (rej === 'rub') { const r0 = rubBas(ay); aylar = [r0, ayArt(r0, 1), ayArt(r0, 2)]; }
  else if (rej === 'ara') { let a2 = params.get('ay2') || ay; if (a2 < ay) a2 = ay; aylar = []; for (let x = ay; x <= a2 && aylar.length < 24; x = ayArt(x, 1)) aylar.push(x); }
  else aylar = [ay];
  const sonT = rej === 'ay' && params.get('son') && params.get('son') >= ay && params.get('son') < ayinSonu(ay) ? params.get('son') : '';
  const RUM = ['I', 'II', 'III', 'IV'];
  const dovrYazi = rej === 'rub' ? `${RUM[Math.floor((+aylar[0].slice(5, 7) - 1) / 3)]} rüb ${aylar[0].slice(0, 4)}` : rej === 'ara' ? (aylar.length > 1 ? `${ayAdi(aylar[0])} — ${ayAdi(aylar[aylar.length - 1])}` : ayAdi(aylar[0])) : ayAdi(ay) + (sonT ? ` (${fd(sonT)}-dək)` : '');
  shell('budce', 'Büdcə ödənişləri', dovrYazi, `<button class="btn" id="oxls">${ico('down')}Excel</button><button class="btn" onclick="window.print()">${ico('print')}PDF / Çap</button>`);
  { // dövr seçimi: ay / rüb / aralıq (+ ay üçün tarixədək)
    const pg = $('#page'), d = document.createElement('div'); d.className = 'ust-filtr no-print';
    const rublar = []; for (let x = rubBas(ayBasi(today())), k = 0; k < 8; k++, x = ayArt(x, -3)) rublar.push(x);
    d.innerHTML = `<div class="seg" id="orej">${[['ay', 'Ay'], ['rub', 'Rüb'], ['ara', 'Aralıq']].map(([k, t]) => `<button data-r="${k}" class="${rej === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      ${rej === 'rub' ? `<select class="in" id="orub">${rublar.map(x => `<option value="${x}" ${x === aylar[0] ? 'selected' : ''}>${RUM[Math.floor((+x.slice(5, 7) - 1) / 3)]} rüb ${x.slice(0, 4)}</option>`).join('')}</select>`
      : rej === 'ara' ? `<select class="in" id="oay">${ayOpt(aylar[0])}</select><span>—</span><select class="in" id="oay2">${ayOpt(aylar[aylar.length - 1])}</select>`
      : `<select class="in" id="oay">${ayOpt(ay)}</select><label class="muted" style="display:flex;align-items:center;gap:6px;font-size:13px" title="Ay tam deyil: məsələn şirkət ayın ortasında fəaliyyətini dayandırır">Tarixədək <input class="in" type="date" id="oson" value="${sonT}" min="${ay}" max="${ayinSonu(ay)}"></label>`}`;
    pg.parentElement.insertBefore(d, pg);
    const go = o => { const p = new URLSearchParams({ r: rej, ay, ...o }); if (!o.son) p.delete('son'); if (p.get('r') !== 'ara') p.delete('ay2'); location.hash = '#/budce?' + p; };
    $$('[data-r]', d).forEach(b => b.onclick = () => go({ r: b.dataset.r, ay: b.dataset.r === 'rub' ? rubBas(ay) : ay, ay2: ay }));
    if ($('#orub', d)) $('#orub', d).onchange = e => go({ ay: e.target.value });
    if ($('#oay', d)) $('#oay', d).onchange = e => go({ ay: e.target.value, ay2: $('#oay2', d) ? ($('#oay2', d).value < e.target.value ? e.target.value : $('#oay2', d).value) : '' });
    if ($('#oay2', d)) $('#oay2', d).onchange = e => go({ ay2: e.target.value });
    if ($('#oson', d)) $('#oson', d).onchange = e => go({ son: e.target.value });
  }
  // hər ay üçün hesablama, sonra cəm
  const isci = await all(() => sb.from('emekdaslar').select('*').order('ad'));
  const KEYS = ['gelir_vergisi', 'dsmf_isci', 'issizlik_isci', 'tibbi_isci', 'dsmf_isveren', 'issizlik_isveren', 'tibbi_isveren'];
  const M = {}; let iscSay = 0, avto = false, saxli = false; const ayliq = [];
  for (const a of aylar) {
    const ilA = +a.slice(0, 4), son = ayinSonu(a);
    let eh = sonT ? [] : await all(() => sb.from('emek_haqqi').select('*').eq('ay', a).order('id'));
    if (eh.length) saxli = true;
    if (!eh.length) {
      eh = isci.filter(x => (!x.ise_qebul || x.ise_qebul <= (sonT || son)) && (!x.cixis || x.cixis >= a)).map(x => { const R = emekHesabla(emekGun(x, a, sonT).maas, ilA, x.esas_is); return { gelir_vergisi: R.gv, dsmf_isci: R.dsmf_i, issizlik_isci: R.iss_i, tibbi_isci: R.tib_i, dsmf_isveren: R.dsmf_v, issizlik_isveren: R.iss_v, tibbi_isveren: R.tib_v }; });
      if (eh.length) avto = true;
    }
    const m = {}; KEYS.forEach(k => m[k] = r2(eh.reduce((t, r) => t + num(r[k]), 0)));
    const me = MIN_EMEK[ilA] || 400, satis = num(A['mdss_gelir_' + a.slice(0, 7)]), azad = num(A['satis_azad_' + a.slice(0, 7)]), rent = edvRent(A);
    if (fs) { m.sah_its = r2(me * 0.04); /* natamam ayda da tam məbləğ */ m.sah_mdss = ilA >= 2026 ? sahibkarMdss(satis + azad, ilA) : 0; }
    // icarə: natamam ayda təqvim günlərinə görə (iş günlərinə yox)
    const tG = sonT ? +sonT.slice(8, 10) / +son.slice(8, 10) : 1;
    m.icare_vergi = r2(num(A.icare_aylik) * tG * 0.14);
    if (sadeMi(A)) { m.sade = r2((satis + azad) * sadeDerece(A) / 100); m.edv = 0; }
    else m.edv = r2(r2(satis * 18 / 118) * rent / 100);
    Object.keys(m).forEach(k => { M[k] = r2((M[k] || 0) + num(m[k])); });
    iscSay = Math.max(iscSay, eh.length); ayliq.push([a, m]);
  }
  const eh = { length: iscSay }, K = odenisKodlari(fs, sahe, A), C = q_ => r2(K.filter(x => x.q === q_).reduce((t, x) => t + (M[x.k] || 0), 0)), CEM = r2(K.reduce((t, x) => t + (M[x.k] || 0), 0));
  K.forEach(x => { if (M[x.k] == null) M[x.k] = 0; });
  const qrup = [['isci', 'İşçinin adından (maaşdan tutulan)'], ['mues', 'Şirkətin adından (işəgötürən)'], ['sah', 'Sahibkarın adından'], ['icare', 'İcarə vergisi'], ['sade', 'Sadələşdirilmiş vergi'], ['edv', 'ƏDV']].filter(([q_]) => K.some(x => x.q === q_));
  const izah = () => '', me = MIN_EMEK[il] || 400;
  const qeyd = `${sonT ? `İşçilər ${fd(sonT)}-dək işlənmiş iş günlərinə${num(A.icare_aylik) ? `, icarə vergisi təqvim günlərinə (${+sonT.slice(8, 10)} / ${+ayinSonu(ay).slice(8, 10)} gün)` : ''} görə hesablanıb` : avto && !saxli ? 'İşçilərin məbləğləri "Əməkdaşlar" siyahısındakı maaşlardan hesablanıb' : eh.length ? 'İşçilərin məbləğləri ayın əmək haqqı hesablamasından götürülüb' : 'Bu ay işçi yoxdur'}. Kodlar ${fs ? 'fərdi sahibkar' : 'hüquqi şəxs'} üçündür.${fs ? ` Sahibkarın MDSS-i ayın satışının 2%-i (ən azı ${fmt(me * 0.15, 0)}, ən çoxu ${me} ₼), İTS-i minimum əməkhaqqının 4%-i (${fmt(me * 0.04, 2)} ₼).` : ''} İcarə vergisi rüb bitdikdən sonrakı ayın 20-dək ödənilir.`;
  $('#page').innerHTML = `<div class="print-only" style="margin-bottom:12px"><div style="font-size:18px;font-weight:700">${esc(A.firma_adi || S.magaza.ad)}</div>
      <div style="font-size:13px">${A.firma_voen ? 'VÖEN: ' + esc(A.firma_voen) + ' · ' : ''}${fs ? 'Fərdi sahibkar' : 'Hüquqi şəxs'}</div>
      <div style="font-size:15px;font-weight:600;margin-top:8px">${esc(dovrYazi)} — ödəniləcək vergi və sığorta məbləğləri</div></div>
    <div class="tbl-wrap"><table class="t" data-flt="0"><thead><tr><th>№</th><th>Büdcə səviyyə kodu</th><th>Büdcə təsnifat kodu</th><th>Təyinatı</th><th class="n">Məbləğ</th></tr></thead>
      <tbody>${K.map((x, i) => `<tr style="${M[x.k] > 0 ? '' : 'opacity:.45'}"><td class="muted">${i + 1}</td><td>${x.sev}</td><td><b>${x.kod}</b></td><td>${esc(x.ad)}${izah(x) ? `<div class="muted" style="font-size:12.5px">${izah(x)}</div>` : ''}</td><td class="n"><b>${fmt(M[x.k], 2)}</b></td></tr>`).join('')}</tbody>
      <tfoot><tr><td></td><td></td><td></td><td>Cəmi</td><td class="n sabit">${fmt(CEM, 2)}</td></tr></tfoot></table></div>
    <div class="od-xul"><table><tbody>${qrup.map(([q_, t]) => `<tr><td>${t}</td><td class="n">${fmt(C(q_), 2)} ₼</td></tr>`).join('')}
      <tr class="cem"><td>Cəmi ödəniləcək <span class="muted" style="font-weight:400;font-size:12.5px">(${eh.length} işçi${fs ? ' + sahibkar' : ''})</span></td><td class="n">${fmt(CEM, 2)} ₼</td></tr></tbody></table></div>
    <p class="od-qeyd"><b>Qeyd:</b> ${qeyd}</p>
    <p class="muted no-print" style="font-size:12.5px">Mənbə: <a href="#/emek">Əmək haqqı</a>, <a href="#/msatis">Aylıq satış</a> və <a href="#/ayarlar?t=vergi">Ayarlar → Vergi və ödənişlər</a>.</p>`;
  if (aylar.length > 1) $('#page').insertAdjacentHTML('beforeend', `<details class="no-print" style="margin-top:6px"><summary class="muted" style="cursor:pointer;font-size:13px">Aylar üzrə bölgü</summary><div class="tbl-wrap" style="margin-top:8px"><table class="t" data-flt="0"><thead><tr><th>Təyinatı</th>${aylar.map(a => `<th class="n">${esc(ayAdi(a))}</th>`).join('')}<th class="n">Cəmi</th></tr></thead><tbody>${K.filter(x => M[x.k] > 0).map(x => `<tr><td>${esc(x.ad)} <span class="muted">${x.kod}</span></td>${ayliq.map(([, m]) => `<td class="n">${fmt(m[x.k] || 0, 2)}</td>`).join('')}<td class="n"><b>${fmt(M[x.k], 2)}</b></td></tr>`).join('')}</tbody></table></div></details>`);
  $('#oxls').onclick = () => xlsxEndir(`${S.magaza.ad} - ödənişlər - ${dovrYazi}`, [{ ad: dovrYazi.slice(0, 31), rows: [['№', 'Büdcə səviyyə kodu', 'Büdcə təsnifat kodu', 'Təyinatı', 'Məbləğ'], ...K.map((x, i) => [i + 1, x.sev, x.kod, x.ad, M[x.k]]), ['', '', '', 'Cəmi', CEM], [], ...qrup.map(([q_, t]) => ['', '', '', t, C(q_)]), [], ['Qeyd: ' + qeyd]] }]);
}
// Növbəti bəyannamə / ödəniş müddətləri (vergi rejiminə görə): [ad, son tarix, keçid]
function vergiMuddetleri(A, isciSay) {
  const b = today(), il = +b.slice(0, 4), ay = +b.slice(5, 7), gun = +b.slice(8, 10), p2 = n => String(n).padStart(2, '0');
  const sonAy = (y, m, d) => `${y}-${p2(m)}-${p2(d)}`;
  const novAy = gun <= 20 ? [il, ay] : ay === 12 ? [il + 1, 1] : [il, ay + 1];   // yaxın 20-si
  const n20 = sonAy(novAy[0], novAy[1], 20), kec = ayAdi(`${novAy[1] === 1 ? novAy[0] - 1 : novAy[0]}-${p2(novAy[1] === 1 ? 12 : novAy[1] - 1)}-01`);
  const rubAyi = [1, 4, 7, 10].includes(novAy[1]), rub = ['IV', 'I', 'II', 'III'][[1, 4, 7, 10].indexOf(novAy[1])];
  const L = [];
  const sade = sadeMi(A), fs = fsMi(A), menf = /Mənfəət/.test(A.vergi_rejimi || '') || (!sade && !fs);
  if (!sade) L.push([`${kec} üçün ƏDV bəyannaməsi və əvəzləşmə`, n20, '#/evez']);
  if (isciSay) L.push([`${kec} üçün gəlir vergisi və sosial ödənişlər`, n20, '#/budce']);
  if (isciSay && rubAyi) L.push([`${rub} rüb üzrə vahid bəyannamə (muzdlu işlə əlaqədar)`, n20, '#/budce']);
  if (sade && rubAyi) L.push([`${rub} rüb üzrə sadələşdirilmiş vergi bəyannaməsi və ödənişi`, n20, '#/msatis']);
  // illik: mənfəət / gəlir vergisi bəyannaməsi — 31 mart
  const ilB = ay > 3 ? il + 1 : il;
  if (menf) L.push([`${ilB - 1}-ci il üzrə mənfəət vergisi bəyannaməsi`, `${ilB}-03-31`, '#/mz']);
  else if (fs && !sade) L.push([`${ilB - 1}-ci il üzrə gəlir vergisi bəyannaməsi`, `${ilB}-03-31`, '#/mz']);
  // mənfəət vergisi üzrə cari ödənişlər — rübdən sonrakı ayın 15-i
  if (menf) L.push(['Mənfəət vergisi üzrə cari vergi ödənişi', [4, 7, 10].map(m => sonAy(il, m, 15)).find(t => t >= b) || sonAy(il + 1, 4, 15), '#/mz']);
  return L;
}
// sadələşdirilmiş vergi ödəyicisi: ƏDV yox, ümumi hasilatdan (satış + satışdankənar gəlir) faizlə, rüblük
const sadeMi = A => A.vergi_rejimi === 'Sadələşdirilmiş vergi';
const sadeDerece = A => { const v = num(String(A.sade_derece || '').replace(',', '.')); return v > 0 ? v : 2; };
const edvRent = A => { const v = num(String(A.edv_rent || '').replace(',', '.')); return A.edv_rent == null || A.edv_rent === '' ? 8 : v; };
const EMEK_TABLAR = [['ay', 'Aylıq hesablama'], ['isci', 'Əməkdaşlar']];
async function pageEmek(params) {
  const tab = ['isci', 'sah', 'od'].includes(params.get('t')) ? params.get('t') : 'ay', ay = params.get('ay') || ayBasi(today()), w = canWrite();
  if (params.get('t') === 'sah') { location.replace('#/msatis'); return; }   // köhnə keçidlər
  if (params.get('t') === 'od') { location.replace('#/budce'); return; }
  shell('emek', 'Əmək haqqı', tab === 'ay' ? ayAdi(ay) : 'Əməkdaşlar', `<div class="seg" id="et">${EMEK_TABLAR.map(([k, t]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    ${tab === 'ay' ? `<select class="in" id="eay" style="width:auto">${ayOpt(ay)}</select>${w ? `<label class="muted" style="display:flex;align-items:center;gap:6px;font-size:13px;white-space:nowrap" title="Ay tam deyil: məsələn şirkət ayın ortasında fəaliyyətini dayandırır">Tarixədək <input class="in" type="date" id="eson" min="${ay}" max="${ayinSonu(ay)}" style="width:150px"></label><button class="btn primary" id="ehes">Hesabla</button>` : ''}` : (w ? `<button class="btn primary" id="eyeni">${ico('plus')}Yeni əməkdaş</button>` : '')}`);
  $$('#et button').forEach(b => b.onclick = () => { location.hash = `#/emek?t=${b.dataset.t}&ay=${ay}`; });
  const isci = await all(() => sb.from('emekdaslar').select('*').order('ad'));
  if (tab === 'isci') {
    if ($('#eyeni')) $('#eyeni').onclick = () => emekdasForm(null);
    $('#page').innerHTML = isci.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Ad Soyad</th><th>FİN</th><th>Vəzifə</th><th class="n">Maaş (hesablanan)</th><th>Əsas iş yeri</th><th>İşə qəbul</th><th>Çıxış</th></tr></thead>
      <tbody>${isci.map(x => `<tr class="click" data-i="${x.id}" style="${x.cixis && x.cixis < today() ? 'opacity:.55' : ''}"><td>${esc(x.ad)}</td><td>${esc(x.fin || '')}</td><td>${esc(x.vezife || '')}</td><td class="n"><b>${fmt(x.maas, 2)}</b></td>
        <td>${x.esas_is ? 'Bəli' : 'Xeyr'}</td><td>${fd(x.ise_qebul)}</td><td>${fd(x.cixis)}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="card empty">Əməkdaş yoxdur — "Yeni əməkdaş" ilə əlavə edin</div>';
    $$('[data-i]').forEach(tr => tr.onclick = () => w && emekdasForm(isci.find(x => x.id === +tr.dataset.i)));
    return;
  }
  $('#eay').onchange = e => { location.hash = `#/emek?t=ay&ay=${e.target.value}`; };
  const rows = await all(() => sb.from('emek_haqqi').select('*').eq('ay', ay).order('id'));
  const il = +ay.slice(0, 4), son = ayinSonu(ay), AY = await ayarlar(), sonK = 'emek_son_' + ay.slice(0, 7), sonT = AY[sonK] || '';
  if ($('#eson')) $('#eson').value = sonT;
  const aktiv = isci.filter(x => (!x.ise_qebul || x.ise_qebul <= son) && (!x.cixis || x.cixis >= ay));
  if ($('#ehes')) $('#ehes').onclick = async () => {
    if (!aktiv.length) return toast('Bu ay üçün əməkdaş yoxdur');
    const sT = $('#eson') && $('#eson').value && $('#eson').value < son ? $('#eson').value : '';
    if (rows.length && !await tesdiq('Bu ayın hesablaması yenidən aparılsın? Əl ilə dəyişdikləriniz də yenilənəcək.')) return;
    try {
      const v = aktiv.filter(x => !sT || !x.ise_qebul || x.ise_qebul <= sT).map(x => { const G = emekGun(x, ay, sT), R = emekHesabla(G.maas, il, x.esas_is);
        return { emekdas_id: x.id, ay, hesablanan: G.maas, gelir_vergisi: R.gv, dsmf_isci: R.dsmf_i, issizlik_isci: R.iss_i, tibbi_isci: R.tib_i, dsmf_isveren: R.dsmf_v, issizlik_isveren: R.iss_v, tibbi_isveren: R.tib_v }; });
      await q(sb.from('emek_haqqi').delete().eq('ay', ay));
      await q(sb.from('emek_haqqi').insert(v)); await ayarYaz(AY, sonK, sT); S.cache.ayar = null; toast(sT ? `Hesablandı: ${fd(sT)}-dək` : 'Hesablandı (tam ay)'); refresh();
    } catch (er) { fail(er); }
  };
  const ad = id => (isci.find(x => x.id === id) || {}).ad || '—';
  const net = r => r2(num(r.hesablanan) - num(r.gelir_vergisi) - num(r.dsmf_isci) - num(r.issizlik_isci) - num(r.tibbi_isci));
  const ver = r => r2(num(r.dsmf_isveren) + num(r.issizlik_isveren) + num(r.tibbi_isveren));
  const sum = f => rows.reduce((a, r) => a + (typeof f === 'function' ? f(r) : num(r[f])), 0);
  $('#page').innerHTML = (rows.length && sonT ? `<div class="banner b-amber-bg" style="margin-bottom:12px">Bu ay <b>${fd(sT0(sonT))}</b>-dək hesablanıb: ${isGunleri(ay, sonT)} / ${isGunleri(ay, son)} iş günü. Tam ay üçün "Tarixədək" xanasını boşaldıb yenidən "Hesabla" basın.</div>` : '') + (rows.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Əməkdaş</th><th class="n">Hesablanan</th><th class="n">Gəlir vergisi</th><th class="n">DSMF (işçi)</th><th class="n">İşsizlik (işçi)</th><th class="n">Tibbi (işçi)</th><th class="n">Ödəniləcək</th>
      <th class="n">DSMF (işəgötürən)</th><th class="n">İşsizlik (işəgötürən)</th><th class="n">Tibbi (işəgötürən)</th><th class="n">Cəm xərc</th><th>Ödənilib</th></tr></thead>
    <tbody>${rows.map(r => `<tr class="${w ? 'click' : ''}" data-e="${r.id}"><td>${esc(ad(r.emekdas_id))}${(() => { const e = isci.find(z => z.id === r.emekdas_id); if (!e) return ''; const G = emekGun(e, ay, sonT); return G.tam ? '' : `<div class="cell-sub">${G.is} / ${G.cem} iş günü · aylıq ${fmt(e.maas, 2)}</div>`; })()}</td><td class="n">${fmt(r.hesablanan, 2)}</td><td class="n">${fmt(r.gelir_vergisi, 2)}</td><td class="n">${fmt(r.dsmf_isci, 2)}</td><td class="n">${fmt(r.issizlik_isci, 2)}</td><td class="n">${fmt(r.tibbi_isci, 2)}</td>
      <td class="n"><b>${fmt(net(r), 2)}</b></td><td class="n">${fmt(r.dsmf_isveren, 2)}</td><td class="n">${fmt(r.issizlik_isveren, 2)}</td><td class="n">${fmt(r.tibbi_isveren, 2)}</td><td class="n">${fmt(num(r.hesablanan) + ver(r), 2)}</td>
      <td>${r.odenilib ? '<span class="badge b-green">Bəli</span>' : '<span class="badge b-gray">Xeyr</span>'}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td>${rows.length} nəfər</td><td class="n">${fmt(sum('hesablanan'), 2)}</td><td class="n">${fmt(sum('gelir_vergisi'), 2)}</td><td class="n">${fmt(sum('dsmf_isci'), 2)}</td><td class="n">${fmt(sum('issizlik_isci'), 2)}</td><td class="n">${fmt(sum('tibbi_isci'), 2)}</td>
      <td class="n">${fmt(sum(net), 2)}</td><td class="n">${fmt(sum('dsmf_isveren'), 2)}</td><td class="n">${fmt(sum('issizlik_isveren'), 2)}</td><td class="n">${fmt(sum('tibbi_isveren'), 2)}</td><td class="n">${fmt(sum('hesablanan') + sum(ver), 2)}</td><td></td></tr></tfoot></table></div>
    <p class="muted" style="font-size:12.5px">Dərəcələr: qeyri-neft-qaz, qeyri-dövlət sektoru (${il}). Gəlir vergisi ${il === 2026 ? '2500 ₼-dək 3% (əsas iş yerində 200 ₼ azad), 2500–8000: 75 ₼ + 10%, 8000-dən çox: 625 ₼ + 14%' : 'ilin pilləsinə görə'}; DSMF işçi 3% / 6 ₼ + 10%, işəgötürən 22% / 44 ₼ + 15%; işsizlik 0,5% + 0,5%; tibbi 2% + 2% (2500 ₼-dən yuxarı 0,5%). Sətrə basıb rəqəmləri əl ilə düzəldə bilərsiniz.</p>`
    : `<div class="card empty" style="padding:36px 20px"><div style="font-size:16px;font-weight:600;margin-bottom:6px">${ayAdi(ay)} hələ hesablanmayıb</div><div class="muted">${aktiv.length} əməkdaş · ${ayAdi(ay)}: ${isGunleri(ay, son)} iş günü · "Hesabla" düyməsini basın</div></div>`);
  $$('[data-e]').forEach(tr => tr.onclick = () => w && emekSetirForm(rows.find(r => r.id === +tr.dataset.e), ad));
}
function emekdasForm(x) {
  const m = modal(x ? 'Əməkdaşı düzəlt' : 'Yeni əməkdaş', `<form id="ef">
    <div class="row2"><div class="field"><label class="f">Ad Soyad</label><input class="in" name="ad" value="${esc(x && x.ad || '')}" required></div>
      <div class="field"><label class="f">FİN</label><input class="in" name="fin" value="${esc(x && x.fin || '')}" maxlength="7" style="text-transform:uppercase"></div></div>
    <div class="row2"><div class="field"><label class="f">Vəzifə</label><input class="in" name="v" value="${esc(x && x.vezife || '')}"></div>
      <div class="field"><label class="f">Aylıq maaş (hesablanan, vergidən əvvəl)</label><input class="in" type="number" step="0.01" min="0" name="m" value="${x ? x.maas : ''}" required></div></div>
    <div class="row2"><div class="field"><label class="f">İşə qəbul</label><input class="in" type="date" name="q" value="${x && x.ise_qebul || ''}"></div>
      <div class="field"><label class="f">Çıxış</label><input class="in" type="date" name="c" value="${x && x.cixis || ''}"></div></div>
    <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="e" ${!x || x.esas_is ? 'checked' : ''}> Əsas iş yeridir (200 ₼ güzəşt tətbiq olunur)</label>
    <div class="muted" id="eon" style="font-size:13px;margin-top:10px"></div></form>`,
    `${x ? '<button class="btn danger" id="sil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#ef', m);
  const on = () => { const R = emekHesabla(f.m.value, new Date().getFullYear(), f.e.checked);
    $('#eon', m).innerHTML = num(f.m.value) ? `Əlinə çatacaq: <b>${man(R.net)}</b> · gəlir vergisi ${fmt(R.gv, 2)} · DSMF ${fmt(R.dsmf_i, 2)} · işəgötürənə cəm xərc <b>${man(R.xerc)}</b>` : ''; };
  f.m.oninput = on; f.e.onchange = on; on();
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const v = { ad: f.ad.value.trim(), fin: f.fin.value.trim().toUpperCase() || null, vezife: f.v.value.trim() || null, maas: r2(f.m.value), ise_qebul: f.q.value || null, cixis: f.c.value || null, esas_is: f.e.checked };
    try { if (x) await q(sb.from('emekdaslar').update(v).eq('id', x.id)); else await q(sb.from('emekdaslar').insert(v)); closeModal(); toast('Yadda saxlanıldı'); refresh(); } catch (er) { fail(er); }
  };
  if ($('#sil', m)) $('#sil', m).onclick = async () => { if (!await tesdiq(`${x.ad} və onun hesablamaları silinsin?`)) return;
    try { await q(sb.from('emekdaslar').delete().eq('id', x.id)); closeModal(); toast('Silindi'); refresh(); } catch (er) { fail(er); } };
}
function emekSetirForm(r, ad) {
  const K = [['hesablanan', 'Hesablanan'], ['gelir_vergisi', 'Gəlir vergisi'], ['dsmf_isci', 'DSMF (işçi)'], ['issizlik_isci', 'İşsizlik (işçi)'], ['tibbi_isci', 'Tibbi (işçi)'],
    ['dsmf_isveren', 'DSMF (işəgötürən)'], ['issizlik_isveren', 'İşsizlik (işəgötürən)'], ['tibbi_isveren', 'Tibbi (işəgötürən)']];
  const m = modal(`${esc(ad(r.emekdas_id))} — ${ayAdi(r.ay)}`, `<form id="sf"><div class="row2">${K.map(([k, t]) => `<div class="field"><label class="f">${t}</label><input class="in" type="number" step="0.01" min="0" name="${k}" value="${r[k]}"></div>`).join('')}</div>
    <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="o" ${r.odenilib ? 'checked' : ''}> Ödənilib</label></form>`,
    `<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#sf', m);
  $('#ok', m).onclick = async () => {
    const v = { odenilib: f.o.checked }; K.forEach(([k]) => { v[k] = r2(f[k].value); });
    try { await q(sb.from('emek_haqqi').update(v).eq('id', r.id)); closeModal(); toast('Yadda saxlanıldı'); refresh(); } catch (er) { fail(er); }
  };
}

/* ---------- Mənfəət / Zərər ---------- */
// Mənfəət/Zərər və illik bəyannamə üçün ilin məlumatı (aylar, mal qalığı)
async function mzMelumat(il) {
  const A = await ayarlar(), rent = edvRent(A);
  const KN = new Map((await all(() => sb.from('kontragentler').select('voen,nov').order('id'))).map(k => [k.voen, k.nov]));
  const ayKey = (y, i) => `${y}-${String(i + 1).padStart(2, '0')}`;
  const satAy = k => r2(num(A['mdss_gelir_' + k]) * 100 / 118 + num(A['satis_azad_' + k]));   // aylıq satış, ƏDV-siz
  // bir ilin məlumatı
  const ilVer = async y => {
    const a = `${y}-01-01`, b = `${y}-12-31`;
    const [qm, eh, gm, be] = await Promise.all([
      all(() => sb.from('qaimeler').select('istiqamet,tarix,esas,edvsiz,voen,nov,kontragent,qeyd,qaytarma').eq('ilkin', false).gte('tarix', a).lte('tarix', b).order('id')),
      all(() => sb.from('emek_haqqi').select('ay,hesablanan,dsmf_isveren,issizlik_isveren,tibbi_isveren').gte('ay', a).lte('ay', b).order('id')),
      all(() => sb.from('gomruk').select('nov,tarix,rusum,diger').gte('tarix', a).lte('tarix', b).order('id')),
      all(() => sb.from('bank_emeliyyatlari').select('tarix,nov,mebleg,kateqoriya').gte('tarix', a).lte('tarix', b).order('id'))]);
    qm.forEach(x => { if (x.istiqamet === 'gelen') { const k = KN.get(x.voen); x.nv = x.nov || (k && k !== 'qarisiq' ? k : novAvto(x.kontragent, x.qeyd)); } });
    const ayda = (l, k, f) => l.filter(x => String(x[k]).slice(0, 7) === f), S_ = (l, f) => l.reduce((s, x) => s + f(x), 0), dey = x => num(x.esas) + num(x.edvsiz);
    return Array.from({ length: 12 }, (_, i) => {
      const f = ayKey(y, i), q_ = ayda(qm, 'tarix', f), gq = q_.filter(x => x.istiqamet === 'gelen' && !x.qaytarma);
      const qSat = S_(q_.filter(x => x.istiqamet === 'geden' && !x.qaytarma), dey), aSat = satAy(f);
      const diger = S_(ayda(be, 'tarix', f).filter(x => x.nov === 'Mədaxil' && x.kateqoriya === 'Digər gəlir'), x => num(x.mebleg));
      return { f: f + '-01', satis: r2(qSat + aSat), gelir: r2(qSat + aSat + diger),
        mal: S_(gq.filter(x => x.nv === 'mal'), dey), xid: S_(gq.filter(x => x.nv === 'xidmet'), dey), tey: S_(gq.filter(x => !x.nv), dey),
        emek: S_(ayda(eh, 'ay', f), x => num(x.hesablanan) + num(x.dsmf_isveren) + num(x.issizlik_isveren) + num(x.tibbi_isveren)),
        gomr: S_(ayda(gm, 'tarix', f).filter(x => x.nov === 'idxal'), x => num(x.rusum) + num(x.diger)),
        bank: S_(ayda(be, 'tarix', f).filter(x => x.nov === 'Məxaric' && ['Bank xərci', 'Digər xərc'].includes(x.kateqoriya)), x => num(x.mebleg)) };
    });
  };
  // mal qalığı: maya dəyəri = satış × (1 − rentabellik%); faktiki qalıq yazılıbsa ondan, rentabellik isə hesablanır
  const malHesab = (setir, evvel, fakt) => {
    const alis = r2(setir.reduce((s, x) => s + x.mal, 0)), satis = r2(setir.reduce((s, x) => s + x.satis, 0));
    if (fakt != null && fakt !== '') { const son = num(fakt), maya = r2(evvel + alis - son); return { alis, satis, maya, son, r: satis ? r2((satis - maya) / satis * 100) : 0, faktiki: true }; }
    const maya = r2(satis * (1 - rent / 100)); return { alis, satis, maya, son: r2(evvel + alis - maya), r: rent, faktiki: false };
  };
  const setir = await ilVer(il);
  let evvel = A['mal_qaliq_' + il], evvelMenbe = '';
  if (evvel == null || evvel === '') { // yazılmayıbsa — keçən ilin son qalığı
    const ks = await ilVer(il - 1), kEv = num(A['mal_qaliq_' + (il - 1)]), K = malHesab(ks, kEv, A['mal_qaliq_son_' + (il - 1)]);
    const varMi = kEv || K.alis || K.satis || (A['mal_qaliq_son_' + (il - 1)] || '') !== '';
    evvel = varMi ? K.son : 0; evvelMenbe = varMi ? `${il - 1}-ci ilin son qalığı` : '';
  }
  evvel = num(evvel);
  const MQ = malHesab(setir, evvel, A['mal_qaliq_son_' + il]), pay = 1 - MQ.r / 100;
  setir.forEach(x => { x.maya = r2(x.satis * pay); x.menfeet = r2(x.gelir - x.maya - x.xid - x.tey - x.emek - x.gomr - x.bank); });
  return { A, setir, MQ, evvel, evvelMenbe, rent };
}

async function pageMZ(params) {
  const il = +(params.get('il') || new Date().getFullYear()), w = canWrite();
  shell('mz', 'Mənfəət / Zərər', String(il), `<select class="in" id="mil" style="width:auto">${[0, 1, 2, 3].map(i => new Date().getFullYear() - i).map(y => `<option ${y === il ? 'selected' : ''}>${y}</option>`).join('')}</select>`);
  $('#mil').onchange = e => { location.hash = '#/mz?il=' + e.target.value; };
  const { A, setir, MQ, evvel, evvelMenbe } = await mzMelumat(il);
  const cem = k => r2(setir.reduce((s, x) => s + x[k], 0)), mf = cem('menfeet');
  const xerc = r2(cem('maya') + cem('xid') + cem('tey') + cem('emek') + cem('gomr') + cem('bank'));
  const inp = (id, v, ph) => w ? `<input class="in" id="${id}" style="text-align:right;padding:5px 8px;width:150px" value="${v != null && v !== '' ? esc(v) : ''}" placeholder="${ph}">` : '';
  $('#page').innerHTML = `<div class="grid kpis">
      <div class="card kpi"><div class="lbl">Gəlir</div><div class="val">${man(cem('gelir'))}</div><div class="cmp">satış (ƏDV-siz) + digər gəlir</div></div>
      <div class="card kpi"><div class="lbl">Xərclər</div><div class="val">${man(xerc)}</div><div class="cmp">satılmış malın dəyəri, xidmət, əmək haqqı, gömrük, bank</div></div>
      <div class="card kpi"><div class="lbl">${mf >= 0 ? 'Mənfəət' : 'Zərər'}</div><div class="val ${mf >= 0 ? 'pos' : 'neg'}">${man(Math.abs(mf))}</div><div class="cmp">${il}</div></div>
      <div class="card kpi"><div class="lbl">Təxmini mənfəət vergisi (20%)</div><div class="val">${man(Math.max(0, mf) * 0.2)}</div><div class="cmp">ilin nəticəsinə görə</div></div></div>
    ${cem('tey') > 0.005 ? `<div class="banner b-amber-bg" style="margin-top:16px">${man(cem('tey'))} məbləğində gələn qaimənin növü (mal / xidmət) təyin olunmayıb — <a href="#/kontragent?t=nov">Kontragentlər → Mal / Xidmət</a> bölməsində seçin.</div>` : ''}
    <div class="card" style="margin-top:16px;padding:16px 18px"><h3 style="margin:0 0 10px">Mal qalığı · ${il}</h3>
      <table class="t" data-flt="0" style="max-width:680px"><tbody>
        <tr><td>Keçən ildən qalıq (01.01.${il})</td><td class="n">${w ? inp('mqev', A['mal_qaliq_' + il], fmt(evvel, 2)) : fmt(evvel, 2)}${evvelMenbe ? `<div class="cell-sub">${evvelMenbe}</div>` : ''}</td></tr>
        <tr><td>+ Bu il mal alışı <span class="muted">(gələn qaimələr, mal, ƏDV-siz)</span></td><td class="n">${fmt(MQ.alis, 2)}</td></tr>
        <tr><td>Bu il satış <span class="muted">(ƏDV-siz: aylıq satış + gedən qaimələr)</span></td><td class="n">${fmt(MQ.satis, 2)}</td></tr>
        <tr><td>− Satılmış malın maya dəyəri <span class="muted">(satış × ${fmt(100 - MQ.r, 2)}%)</span></td><td class="n">${fmt(MQ.maya, 2)}</td></tr>
        <tr><td><b>Növbəti ilə mal qalığı (31.12.${il})</b>${MQ.faktiki ? ' <span class="badge b-blue">faktiki</span>' : ''}</td><td class="n">${w ? inp('mqson', A['mal_qaliq_son_' + il], fmt(MQ.son, 2)) : `<b>${fmt(MQ.son, 2)}</b>`}</td></tr>
        <tr><td>Rentabellik${MQ.faktiki ? ' <span class="muted">(faktiki qalığa görə hesablanıb)</span>' : ' <span class="muted">(Ayarlar → Vergi və ödənişlər)</span>'}</td><td class="n"><b>${fmt(MQ.r, 2)}%</b></td></tr></tbody></table>
      <div class="muted" style="font-size:12.5px;margin-top:6px">İlin sonuna qalığı boş saxlasanız, rentabelliyə görə hesablanır. Faktiki qalığı yazsanız, maya dəyəri və rentabellik ona görə hesablanır.${MQ.son < 0 ? ' <b class="neg">Qalıq mənfidir — alışları, satışları və əvvəlki qalığı yoxlayın.</b>' : ''}</div></div>
    <div class="tbl-wrap" style="margin-top:16px"><table class="t"><thead><tr><th>Ay</th><th class="n">Gəlir</th><th class="n">Satılmış malın dəyəri</th><th class="n">Mal alışı <span class="muted" style="font-weight:400">(məlumat)</span></th><th class="n">Xidmətlər</th>${cem('tey') ? '<th class="n">Növü təyin olunmayan</th>' : ''}<th class="n">Əmək haqqı + sığorta</th><th class="n">Gömrük</th><th class="n">Bank / digər xərc</th><th class="n">Mənfəət / zərər</th></tr></thead>
      <tbody>${setir.map(x => `<tr><td>${ayAdi(x.f)}</td><td class="n">${fmt(x.gelir, 2)}</td><td class="n">${fmt(x.maya, 2)}</td><td class="n muted">${fmt(x.mal, 2)}</td><td class="n">${fmt(x.xid, 2)}</td>${cem('tey') ? `<td class="n neg">${fmt(x.tey, 2)}</td>` : ''}<td class="n">${fmt(x.emek, 2)}</td><td class="n">${fmt(x.gomr, 2)}</td><td class="n">${fmt(x.bank, 2)}</td>
        <td class="n"><b class="${x.menfeet < 0 ? 'neg' : x.menfeet > 0 ? 'pos' : ''}">${fmt(x.menfeet, 2)}</b></td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Cəmi ${il}</td><td class="n">${fmt(cem('gelir'), 2)}</td><td class="n">${fmt(cem('maya'), 2)}</td><td class="n">${fmt(cem('mal'), 2)}</td><td class="n">${fmt(cem('xid'), 2)}</td>${cem('tey') ? `<td class="n">${fmt(cem('tey'), 2)}</td>` : ''}<td class="n">${fmt(cem('emek'), 2)}</td><td class="n">${fmt(cem('gomr'), 2)}</td><td class="n">${fmt(cem('bank'), 2)}</td><td class="n">${fmt(mf, 2)}</td></tr></tfoot></table></div>
    <p class="muted" style="font-size:12.5px">Gəlir: gedən qaimələr və "Aylıq satış" (ƏDV-siz) + bankda "Digər gəlir". Mal xərci kimi alış yox, satılmış malın maya dəyəri çıxılır; qalan mal "Mal qalığı"nda növbəti ilə keçir. Bank əməliyyatlarında "Bank xərci" və "Digər xərc" xərcə daxil olur.</p>`;
  const saxla = (id, k) => { if ($(id)) $(id).onchange = async ev => { try { const v = ev.target.value.trim().replace(/\s/g, '').replace(',', '.'); if (v && isNaN(+v)) return toast('Rəqəm yazın');
    await ayarYaz(A, k, v); S.cache.ayar = null; toast('Yadda saxlanıldı'); refresh(); } catch (er) { fail(er); } }; };
  saxla('#mqev', 'mal_qaliq_' + il); saxla('#mqson', 'mal_qaliq_son_' + il);
}

/* ---------- İllik bəyannamə (gəlir / mənfəət vergisi) ----------
   Rəsmi formanın sətirləri proqramdakı məlumatdan dolur; hər sətri əl ilə düzəltmək olar (ayarlar: beyan_<il>). */
const BEYAN_XERC = [['1226.5.1.1', 'İcarə haqqı (hüquqi şəxslər)', /icar[əe]|kiray/], ['1226.7', 'Enerji', /azərişıq|azerisiq|azərenerji|azerenerji|elektrik/],
  ['1226.8', 'Qaz', /azəriqaz|azeriqaz|\bqaz\b/], ['1226.9', 'Yanacaq', /socar petroleum|azpetrol|lukoil|yanacaq|benzin|dizel|petrol/], ['1226.10', 'Su və kanalizasiya', /azərsu|azersu|\bsu\b|kanaliz/],
  ['1226.11', 'Rabitə', /azercell|bakcell|nar mobile|azerfon|aztelekom|baktelecom|katv|internet|rabit/], ['1226.12', 'Mühafizə', /mühafiz|muhafiz|security|təhlükəsizlik/],
  ['1226.13', 'Bank xidməti', /\bbank\b/], ['1226.14', 'Reklam', /reklam|media|marketinq/], ['1226.15', 'Sair (birbaşa satışla bağlı)', null], ['1232', 'Təmir', /təmir|temir/],
  ['1233', 'Nəqliyyat', /nəqliyyat|neqliyyat|daşıma|dasima|logist|kuryer|yük/], ['1234', 'Sığorta', /sığorta|sigorta|insurance/], ['1236', 'Digər xərclər', null]];
const xercTexmin = ad => { const t = azLow(ad || ''); const x = BEYAN_XERC.find(z => z[2] && z[2].test(t)); return x ? x[0] : '1236'; };
// [kod, ad, növ: a — avtomatik/əl ilə, c — cəm (hesablanır), e — yalnız əl ilə]
// Gəlir vergisi bəyannaməsi (fərdi sahibkar) — formanın bütün sətirləri, sahibkarlıq fəaliyyəti sütunu
const BEYAN_SETIR = [
  ['h1', 'Hissə 1. Hesabat dövrünün gəlirləri (ƏDV-siz və aksizsiz)'],
  ['1200', 'Malların təqdim edilməsindən (işlərin görülməsindən, xidmətlərin göstərilməsindən) gəlir', 'c'], ['1200.1', 'Malların təqdim edilməsindən gəlir', 'c'],
  ['1200.1.1', 'Pərakəndə satışdan gəlir', 'a'], ['1200.1.1.1', 'O cümlədən elektron ticarətdən', 'i'],
  ['1200.1.1.2', 'Vergi orqanında uçotda olmayan şəxslər (istehlakçılar) tərəfindən POS-terminal vasitəsilə aparılan ödənişlərin məbləği', 'i'],
  ['1200.1.2', 'Topdan satışdan gəlir', 'a'], ['1200.1.2.1', 'O cümlədən elektron ticarətdən', 'i'],
  ['1200.2', 'İşlərin görülməsindən və xidmətlərin göstərilməsindən gəlir', 'a'], ['1200.2.1', 'O cümlədən elektron ticarətdən', 'i'],
  ['1200.2.2', 'Vergi orqanında uçotda olmayan şəxslər tərəfindən POS-terminal vasitəsilə aparılan ödənişlərin məbləği', 'i'],
  ['1201', 'Amortizasiya olunan əsas vəsaitlərin təqdim edilməsindən gəlir', 'a'], ['1201.1', 'Sahibkarlıq fəaliyyəti məqsədləri üçün istifadə olunmayan əsas vəsaitlərin təqdim edilməsindən gəlir', 'i'],
  ['1202', 'Amortizasiya olunmayan aktivlərin təqdim edilməsindən gəlir', 'e'], ['1202.1', 'Sahibkarlıq fəaliyyəti məqsədləri üçün istifadə olunmayan aktivlərin təqdim edilməsindən gəlir', 'i'],
  ['1203', 'Daşınan və daşınmaz əmlakın icarəyə verilməsindən gəlir', 'e'],
  ['1204', 'Birgə fəaliyyətdən əldə edilmiş gəlir', 'e'], ['1204.1', 'Ümumi gəlir', 'i'], ['1204.2', 'Ümumi xərc', 'i'], ['1204.3', 'Fərq', 'i'], ['1204.4', 'İştirak faizi', 'i'],
  ['1205', 'Əvəzsiz əsasla təqdim edilmiş aktivlərin dəyəri', 'e'],
  ['1206', 'Səhmlər, istiqrazlar və digər qiymətli kağızların, iştirak paylarının, borc öhdəliklərinin və tələblərinin satışından əldə edilmiş gəlirlər', 'c'],
  ['1206.1', 'Səhmlərin satışından əldə edilmiş gəlir (1206.1.1 + 1206.1.2)', 'c'],
  ['1206.1.1', 'Səhmlər xalis aktivlərə mütənasib dəyərindən yuxarı qiymətə təqdim edildikdə gəlir (1206.1.1.3 − 1206.1.1.1)', 'e'],
  ['1206.1.1.1', 'Təqdim edilən səhmlərin nominal dəyəri', 'i'], ['1206.1.1.2', 'Təqdim edilən səhmlər üzrə xalis aktivlərin nizamnamə kapitalındakı səhmlərə mütənasib dəyəri', 'i'],
  ['1206.1.1.3', 'Təqdim edilən səhmlərin faktiki təqdim olunma dəyəri', 'i'],
  ['1206.1.2', 'Səhmlər mütənasib dəyərindən aşağı (güzəştli) qiymətə təqdim edildikdə gəlir (1206.1.2.2 − 1206.1.2.1)', 'e'],
  ['1206.1.2.1', 'Təqdim edilən səhmlərin nominal dəyəri', 'i'], ['1206.1.2.2', 'Təqdim edilən səhmlər üzrə xalis aktivlərin nizamnamə kapitalındakı səhmlərə mütənasib dəyəri', 'i'],
  ['1206.1.2.3', 'Təqdim edilən səhmlərin faktiki təqdim olunma dəyəri', 'i'],
  ['1206.2', 'İstiqrazların satışından əldə edilmiş gəlir', 'e'], ['1206.3', 'Digər qiymətli kağızların satışından əldə edilmiş gəlir', 'e'],
  ['1206.4', 'İştirak paylarının satışından əldə edilmiş gəlir', 'c'],
  ['1206.4.1', 'İştirak payları mütənasib dəyərindən yuxarı qiymətə təqdim edildikdə gəlir (1206.4.1.3 − 1206.4.1.1)', 'e'],
  ['1206.4.1.1', 'Təqdim edilən iştirak paylarının nominal dəyəri', 'i'], ['1206.4.1.2', 'Təqdim edilən iştirak payları üzrə xalis aktivlərin nizamnamə kapitalındakı paylara mütənasib dəyəri', 'i'],
  ['1206.4.1.3', 'Təqdim edilən iştirak paylarının faktiki təqdim olunma dəyəri', 'i'],
  ['1206.4.2', 'İştirak payları mütənasib dəyərindən aşağı (güzəştli) qiymətə təqdim edildikdə gəlir (1206.4.2.2 − 1206.4.2.1)', 'e'],
  ['1206.4.2.1', 'Təqdim edilən iştirak paylarının nominal dəyəri', 'i'], ['1206.4.2.2', 'Təqdim edilən iştirak payları üzrə xalis aktivlərin nizamnamə kapitalındakı paylara mütənasib dəyəri', 'i'],
  ['1206.4.2.3', 'Təqdim edilən iştirak paylarının faktiki təqdim olunma dəyəri', 'i'],
  ['1206.5', 'Borc öhdəliklərinin satışından əldə edilmiş gəlir', 'e'], ['1206.6', 'Borc tələblərinin satışından əldə edilmiş gəlir', 'e'],
  ['1207', 'İddia müddəti ötmüş və ya bağışlanmış borcların silinməsindən gəlir', 'e'],
  ['1208', 'Sahibkarlıq fəaliyyətinin məhdudlaşdırılmasına və ya müəssisənin bağlanmasına razılıq verilməsinə görə alınan gəlir', 'e'],
  ['1209', 'Royalti', 'c'], ['1209.1', 'Azərbaycan Respublikasında alınmış royalti', 'e'], ['1209.2', 'Azərbaycan Respublikasının hüdudlarından kənarda alınmış royalti', 'e'],
  ['1210', 'Dividendlər', 'c'], ['1210.1', 'Azərbaycan Respublikasında alınmış dividendlər', 'e'], ['1210.2', 'Azərbaycan Respublikasının hüdudlarından kənarda alınmış dividendlər', 'e'],
  ['1211', 'Faizlər', 'c'], ['1211.1', 'Azərbaycan Respublikasında alınmış faizlər', 'e'], ['1211.2', 'Azərbaycan Respublikasının hüdudlarından kənarda alınmış faizlər', 'e'],
  ['1212', 'Xarici valyutaların manata nisbətən müsbət məzənnə fərqi', 'e'], ['1213', 'Muzdlu işlə əlaqədar olmayan bağışlanılmış borcun məbləği', 'e'],
  ['1214', 'Əvvəllər gəlirdən çıxılmış xərcin, zərərin və ya ümidsiz borcun ödənilməsindən gəlir', 'e'],
  ['1215', 'Hesabat ilində muzdlu işlə əlaqədar olmayan alınan hədiyyələrin məbləği', 'e'], ['1216', 'Hesabat ilində muzdlu işlə əlaqədar olmayan alınan mirasların məbləği', 'e'],
  ['1217', 'Aktivlərin ilkin qiymətinin artdığını göstərən hər hansı digər gəlir (əmək haqqından başqa)', 'e'],
  ['1218', 'Həyatın yığım sığortası üzrə ödənilən sığorta haqları ilə sığorta ödənişləri arasındakı fərq', 'e'],
  ['1219', 'Vəkillik fəaliyyəti ilə məşğul olan şəxslərin bu fəaliyyətlə bağlı göstərilən xidmətə görə aldığı haqq', 'e'],
  ['1220', 'Ödəmə mənbəyində tutulmayan muzdlu işdən əldə edilən gəlir', 'e'], ['1221', 'Yeni uçot metodunun tətbiq edilməsindən yaranmış gəlirlər', 'e'],
  ['1222', 'Yuxarıdakı bəndlərdə nəzərdə tutulmayan digər gəlirlər (o cümlədən gəlir vergisindən azad edilən gəlirlər)', 'a'],
  ['1222.1', 'Azərbaycan Respublikasının hüdudlarından kənarda əldə edilmiş gəlirlər', 'i'], ['1222.2', 'Transfer qiymətlərinin tətbiq edilməsindən əldə edilmiş gəlirlər', 'i'],
  ['1222.3', 'O cümlədən yuxarıdakı bəndlərdə nəzərdə tutulmayan qeyri-sahibkarlıq fəaliyyəti üzrə digər gəlirlər', 'i'],
  ['1223', 'ÜMUMİ GƏLİRLƏR (1200 + 1201 + … + 1222)', 'f'], ['1223.1', 'O cümlədən qeyri-sahibkarlıq fəaliyyəti üzrə ümumi gəlirlər', 'i'],
  ['1224', 'ÜMUMİ GƏLİRDƏN ÇIXILMALAR', 'c'], ['1224.1', 'Rezident tərəfindən ödənilən dividend', 'e'], ['1224.2', 'Faizlər', 'e'], ['1224.3', 'Royalti', 'e'],
  ['1224.4', 'Təqdim olunmuş (amortizasiya olunmayan) aktivlərin qalıq dəyəri', 'e'], ['1224.4.1', 'O cümlədən sahibkarlıq məqsədləri üçün istifadə olunmayan aktivlərin qalıq dəyəri', 'i'],
  ['1224.5', 'Xarici valyutaların manata nisbətən məzənnəsinin dəyişməsindən ilin sonuna yaranan mənfi fərq', 'e'],
  ['1224.6', 'Daşınan və daşınmaz əmlakı icarəyə verilməsindən ödəmə mənbəyində vergi tutulmuş gəlir', 'e'],
  ['1224.7', 'Həyatın yığım sığortası üzrə ödənilən sığorta haqları ilə sığorta ödənişləri arasındakı fərq', 'e'],
  ['1224.8', 'Vergilərdən azad edilən gəlirlər (Əlavə 3)', 'a'], ['1224.8.1', 'O cümlədən qeyri-sahibkarlıq fəaliyyəti üzrə vergilərdən azad edilən gəlirlər', 'i'],
  ['1225', 'ÇIXILMALARDAN SONRA ÜMUMİ GƏLİR (1223 − 1224)', 'f'], ['1225.1', 'O cümlədən qeyri-sahibkarlıq fəaliyyətindən ümumi gəlir', 'i'],
  ['h2', 'Hissə 2. Hesabat dövründə gəlirlərin əldə edilməsi ilə bağlı XƏRCLƏR'],
  ['1226', 'Malların təqdim edilməsi, iş görülməsi və xidmət göstərilməsi üzrə xərclər', 'c'],
  ['1226.1', 'Əmək haqqı və ona bərabər tutulan ödəmələr', 'c'], ['1226.1.1', 'Əcnəbi işçilər üzrə', 'e'], ['1226.1.2', 'Yerli işçilər üzrə', 'a'],
  ['1226.2', 'Sosial sığorta haqları', 'a'], ['1226.3', 'Xammal və materiallar', 'e'], ['1226.4', 'Malın dəyəri', 'a'],
  ['1226.5', 'İcarə haqqı', 'c'], ['1226.5.1', 'Rezident şəxslər üzrə icarə haqqı', 'c'], ['1226.5.1.1', 'Hüquqi şəxslər üzrə', 'a'], ['1226.5.1.2', 'Fiziki şəxslər üzrə', 'a'],
  ['1226.5.2', 'Qeyri-rezident şəxslər üzrə icarə haqqı', 'e'], ['1226.6', 'Müvafiq icra hakimiyyəti orqanının qərarı ilə müəyyən edilmiş ezamiyyə xərclərinin məbləğləri', 'e'],
  ['1226.7', 'Enerji xərcləri', 'a'], ['1226.8', 'Qaz xərcləri', 'a'], ['1226.9', 'Yanacaq xərcləri', 'a'], ['1226.10', 'Su və kanalizasiya xərcləri', 'a'], ['1226.11', 'Rabitə xərcləri', 'a'],
  ['1226.12', 'Mühafizə xərcləri', 'a'], ['1226.13', 'Bank xidməti üzrə xərclər', 'a'], ['1226.14', 'Reklam xərcləri', 'a'],
  ['1226.15', 'Bilavasitə malların təqdim edilməsi (işlərin görülməsi, xidmətlərin göstərilməsi) ilə bağlı sair xərclər', 'a'],
  ['1227', 'Borca görə faizlər və onunla bağlı olan xərclər', 'c'], ['1227.1', 'Rezident üzrə faizlər', 'a'], ['1227.2', 'Qeyri-rezident üzrə faizlər', 'e'],
  ['1228', 'Royalti', 'c'], ['1228.1', 'Rezident üzrə royalti', 'e'], ['1228.2', 'Qeyri-rezident üzrə royalti', 'e'],
  ['1229', 'Ümidsiz borclar', 'e'], ['1230', 'Elmi tədqiqat, layihə axtarış və təcrübə konstruktor işlərinə çəkilən xərclər', 'e'],
  ['1231', 'Amortizasiya ayırmaları, əsas vəsaitlərin təqdim edilməsi və ləğvi üzrə gəlirdən çıxılan xərclər', 'c'],
  ['1231.1', 'Binalar, tikililər və qurğular üzrə hesablanmış amortizasiya', 'a'], ['1231.2', 'Maşınlar və avadanlıq üzrə hesablanmış amortizasiya', 'a'],
  ['1231.3', 'Nəqliyyat vasitələri üzrə hesablanmış amortizasiya', 'a'], ['1231.4', 'İş heyvanları üzrə hesablanmış amortizasiya', 'a'],
  ['1231.5', 'Geoloji kəşfiyyat işlərinə və təbii ehtiyatların hasilatına hazırlıq işlərinə çəkilən xərclər üzrə amortizasiya', 'a'],
  ['1231.6', 'Qeyri-maddi aktivlər üzrə hesablanmış amortizasiya', 'c'], ['1231.6.1', 'İstifadə müddəti məlum olmayan qeyri-maddi aktivlər üzrə', 'a'],
  ['1231.6.2', 'İstifadə müddəti məlum olan qeyri-maddi aktivlər üzrə', 'a'], ['1231.7', 'Digər əsas vəsaitlər üzrə hesablanmış amortizasiya', 'a'],
  ['1231.8', 'VM-nin 114.6-cı maddəsinə əsasən çıxılan əsas vəsaitlərin qalıq dəyərinin məbləği', 'e'], ['1231.9', 'Təqdim edilmiş əsas vəsaitlərin qalıq dəyəri', 'a'],
  ['1231.10', 'Yüksək texnologiyalar məhsulu olan hesablama texnikası üzrə hesablanmış amortizasiya', 'a'],
  ['1232', 'Təmir xərcləri', 'c'], ['1232.1', 'Binalar, tikililər və qurğular üzrə təmir xərcləri', 'e'], ['1232.2', 'Maşınlar və avadanlıq üzrə təmir xərcləri', 'e'],
  ['1232.3', 'Nəqliyyat vasitələri üzrə təmir xərcləri', 'e'], ['1232.4', 'Digər əsas vəsaitlər üzrə təmir xərcləri', 'a'], ['1232.5', 'İcarəyə götürülmüş əsas vəsaitlərin təmir xərcləri', 'e'],
  ['1233', 'Nəqliyyat xərcləri', 'c'], ['1233.1', 'Rezident üzrə nəqliyyat xərcləri', 'a'], ['1233.2', 'Qeyri-rezident üzrə nəqliyyat xərcləri', 'e'],
  ['1234', 'Ödənilmiş sığorta haqları', 'a'],
  ['1235', 'Səhmlər, istiqrazlar və digər qiymətli kağızların, iştirak paylarının, borc öhdəliklərinin və tələblərinin alınması ilə bağlı xərclər', 'c'],
  ['1235.1', 'Səhmlərin alınması ilə bağlı xərclər (faktiki satınalma qiymətinin nominaldan yuxarı məbləği)', 'e'], ['1235.2', 'İstiqrazların alınması ilə bağlı xərclər', 'e'],
  ['1235.3', 'Digər qiymətli kağızların alınması ilə bağlı xərclər', 'e'], ['1235.4', 'İştirak paylarının alınması ilə bağlı xərclər (faktiki satınalma qiymətinin nominaldan yuxarı məbləği)', 'e'],
  ['1235.5', 'Borc öhdəliklərinin alınması ilə bağlı xərclər', 'e'], ['1235.6', 'Borc tələblərinin alınması ilə bağlı xərclər', 'e'],
  ['1236', 'Digər xərclər', 'a'], ['1236.1', 'Azərbaycan Respublikasının hüdudlarından kənarda gəlirlərin əldə edilməsi ilə bağlı xərclər', 'i'], ['1236.2', 'O cümlədən qeyri-rezident üzrə digər xərclər', 'i'],
  ['1237', 'Gəlirdən çıxılan vergilər və ödəmələr', 'c'], ['1237.1', 'Mədən vergisi', 'e'],
  ['1237.1.1', 'O cümlədən yerli əhəmiyyətli tikinti materialları üzrə mədən vergisi (bələdiyyənin arayışı əlavə olunmalıdır)', 'i'],
  ['1237.2', 'Xərcə aid edilən digər büdcə ödəmələri', 'e'], ['1237.3', 'VM-nin 220.12-ci maddəsi üzrə nağd qaydada bank hesablarından çıxarılmış pul vəsaiti üzrə tutulmuş sadələşdirilmiş vergi', 'e'],
  ['1238', 'CƏMİ XƏRCLƏR (1226 + … + 1237)', 'f'], ['1238.1', 'O cümlədən qeyri-sahibkarlıq fəaliyyəti üzrə cəmi xərclər', 'i'],
  ['1239', 'Ümumi gəlirdən çıxılmayan xərclər', 'c'], ['1239.1', 'Vergidən azad olunan fəaliyyət ilə bağlı olan xərclərin cəmi', 'e'], ['1239.2', 'Transfer qiymətlərinin tətbiq edilməsi nəticəsində azaldılan xərclər', 'e'],
  ['1240', 'ÜMUMİ GƏLİRdən çıxılan XƏRCLƏR (1238 − 1239)', 'f'], ['1240.1', 'O cümlədən qeyri-sahibkarlıq fəaliyyəti üzrə ümumi gəlirdən çıxılan xərclər', 'i'],
  ['h3', 'Hissə 3. Hesabat dövrü üçün verginin hesablanması'],
  ['1241', 'Vergiyə cəlb olunan gəlir (1225 − 1240)', 'f'], ['1241.1', 'O cümlədən qeyri-sahibkarlıq fəaliyyəti üzrə vergiyə cəlb olunan gəlir', 'i'],
  ['1242', 'Vergiyə cəlb olunan gəlir üzrə azadolmalar və güzəştlər (Əlavə 3)', 'a'], ['1242.1', 'O cümlədən qeyri-sahibkarlıq fəaliyyətindən gəlir üzrə azadolmalar və güzəştlər', 'i'],
  ['1243', 'Zərər (1240 − 1225)', 'f'], ['1243.1', 'O cümlədən qeyri-sahibkarlıq fəaliyyətindən zərər', 'i'], ['1244', 'Keçmiş illərin çıxılası zərəri', 'e'],
  ['1245', 'Azadolma, güzəşt və keçmiş illərin zərəri çıxılmaqla vergiyə cəlb olunan gəlir (1241 − (1242 + 1244))', 'f'], ['1246', 'GƏLİR VERGİSİ (20%)', 'f'],
  ['1247', 'Muzdlu işlə əlaqədar olan və əmlakın icarəyə verilməsindən gəlir istisna olmaqla ödəmə mənbəyində tutulmuş verginin məbləği', 'e'],
  ['1248', 'Xarici ölkələrdə ödənilmiş və nəzərə alınan gəlir vergisinin məbləği', 'e'], ['1249', 'VM-nin 102.1.24-cü maddəsinə əsasən azaldılmalı verginin məbləği', 'e'],
  ['1250', 'ÖDƏNİLMƏLİ GƏLİR VERGİSİ', 'f'],
  ['h4', 'Məlumat üçün'],
  ['1251', 'VM-nin 114.4-cü maddəsi ilə hesablanmış, növbəti illərdə nəzərə alınacaq amortizasiya məbləği', 'i'],
  ['1252', 'VM-nin 115-ci maddəsi ilə hesablanmış, növbəti illərdə nəzərə alınacaq təmir xərclərinin məbləği', 'i'],
  ['1253', 'VM-nə əsasən gəlirdən çıxılmayan xərclər', 'c'], ['1253.1', 'VM-nin 109.2-ci maddəsinə əsasən gəlirdən çıxılmayan xərclər', 'e'],
  ['1253.2', 'VM-nin 109.3-cü maddəsinə əsasən gəlirdən çıxılmayan xərclər', 'e'], ['1253.3', 'Gəlirdən çıxılmayan xərclər', 'e']];
const BEYAN_SETIR_M = [
  ['h1', 'Hesabat dövrünün GƏLİRLƏRİ (ƏDV-siz və aksizsiz)'],
  ['200', 'Malların təqdim edilməsindən (işlərin görülməsindən, xidmətlərin göstərilməsindən) gəlir', 'c'], ['200.1', 'Malların təqdim edilməsindən gəlir', 'c'],
  ['200.1.1', 'Pərakəndə satışdan gəlir', 'a'], ['200.1.1.1', 'O cümlədən elektron ticarətdən', 'i'], ['200.1.2', 'Topdan satışdan gəlir', 'a'], ['200.1.2.1', 'O cümlədən elektron ticarətdən', 'i'],
  ['200.2', 'İşlərin görülməsindən və xidmətlərin göstərilməsindən gəlir', 'a'], ['200.2.1', 'Sığorta fəaliyyətindən gəlirlər', 'i'], ['200.2.1.1', 'Sığorta ehtiyatlarının qaytarılması üzrə', 'i'],
  ['200.2.2', 'İctimai iaşə fəaliyyətindən gəlirlər', 'i'], ['200.2.3', 'Elektron xidmətdən', 'i'],
  ['201', 'Amortizasiya olunan əsas vəsaitlərin təqdim edilməsindən gəlir', 'a'], ['202', 'Amortizasiya olunmayan aktivlərin təqdim edilməsindən gəlir', 'e'],
  ['203', 'Əmlakın icarəyə verilməsindən gəlir', 'c'], ['203.1', 'Daşınan əmlakın icarəyə verilməsindən gəlir', 'e'], ['203.2', 'Daşınmaz əmlakın icarəyə verilməsindən gəlir', 'e'],
  ['204', 'Digər müəssisələrin fəaliyyətində payçı kimi iştirakdan əldə edilmiş gəlir (dividend istisna olmaqla)', 'c'],
  ['204.1', '50%-dən çox səs hüququ verən səhmi olan müəssisələrdə iştirakdan gəlir', 'e'], ['204.2', '50 faizədək səs hüququ verən səhmi olan müəssisələrdə iştirakdan gəlir', 'e'],
  ['205', 'İştirak faizinə görə birgə fəaliyyətdən əldə edilmiş gəlir', 'e'], ['205.1', 'Birgə fəaliyyət üzrə ümumi gəlir', 'i'], ['205.2', 'İştirak faizi', 'i'],
  ['206', 'Əvəzsiz əsasla təqdim edilmiş aktivlərin dəyəri', 'e'],
  ['207', 'Səhmlər, istiqrazlar və digər qiymətli kağızların, iştirak paylarının, borc öhdəliklərinin və tələblərinin satışından əldə edilmiş gəlirlər', 'c'],
  ['207.1', 'Səhmlərin və iştirak paylarının satışından əldə edilmiş gəlir (207.1.1 + 207.1.2)', 'c'],
  ['207.1.1', 'Səhmlər və iştirak payları xalis aktivlərə mütənasib dəyərindən yuxarı qiymətə təqdim edildikdə gəlir (207.1.1.3 − 207.1.1.1)', 'e'],
  ['207.1.1.1', 'Təqdim edilən səhmlərin və iştirak paylarının nominal və ya faktiki satınalma qiyməti', 'i'],
  ['207.1.1.2', 'Təqdim edilən səhmlər və iştirak payları üzrə xalis aktivlərin nizamnamə kapitalındakı səhmlərə mütənasib dəyəri', 'i'],
  ['207.1.1.3', 'Təqdim edilən səhmlərin və iştirak paylarının faktiki təqdim olunma dəyəri', 'i'],
  ['207.1.2', 'Səhmlər və iştirak payları mütənasib dəyərindən aşağı (güzəştli) qiymətə təqdim edildikdə gəlir (207.1.2.2 − 207.1.2.1)', 'e'],
  ['207.1.2.1', 'Təqdim edilən səhmlərin və iştirak paylarının nominal və ya faktiki satınalma qiyməti', 'i'],
  ['207.1.2.2', 'Təqdim edilən səhmlər və iştirak payları üzrə xalis aktivlərin nizamnamə kapitalındakı səhmlərə mütənasib dəyəri', 'i'],
  ['207.1.2.3', 'Təqdim edilən səhmlərin və iştirak paylarının faktiki təqdim olunma dəyəri', 'i'],
  ['207.2', 'İstiqrazların satışından əldə edilmiş gəlir', 'e'], ['207.3', 'Digər qiymətli kağızların satışından əldə edilmiş gəlir', 'e'],
  ['207.4', 'Borc öhdəliklərinin satışından əldə edilmiş gəlir', 'e'], ['207.5', 'Borc tələblərinin satışından əldə edilmiş gəlir', 'e'],
  ['208', 'İddia müddəti ötmüş və kreditorlar tərəfindən silinmiş kreditor borcları üzrə gəlir', 'e'], ['209', 'Uduşlar', 'e'],
  ['210', 'Royalti', 'e'], ['210.1', 'Azərbaycan Respublikasının hüdudlarından kənarda əldə edilmiş royaltidən gəlir', 'i'],
  ['211', 'Dividendlər', 'c'], ['211.1', 'Azərbaycan Respublikasında alınmış dividendlər', 'e'], ['211.2', 'Azərbaycan Respublikasının hüdudlarından kənarda alınmış dividendlər', 'e'],
  ['212', 'Faizlər', 'c'], ['212.1', 'Bank fəaliyyətindən faizlər', 'e'], ['212.2', 'Digər faiz gəlirləri', 'e'],
  ['213', 'Əvvəllər gəlirdən çıxılmış ehtiyatın azaldılmasından gəlir', 'e'], ['214', 'Xarici valyutaların manata nisbətən müsbət məzənnə fərqi', 'e'],
  ['215', 'Əvvəllər gəlirdən çıxılmış xərcin, zərərin və ya ümidsiz borcun ödənilməsindən gəlir', 'e'],
  ['216', 'Vergilərin uçotu metodunun dəyişilməsi nəticəsində yaranan keçmiş illərin gəliri', 'e'],
  ['217', 'Yuxarıdakı bəndlərdə nəzərdə tutulmayan digər gəlirlər (o cümlədən mənfəət vergisindən azad edilən gəlirlər)', 'a'],
  ['217.1', 'İxrac məqsədli neft-qaz fəaliyyəti üzrə alınmış gəlirlər', 'i'], ['217.2', 'Azərbaycan Respublikasının hüdudlarından kənarda əldə edilmiş gəlirlər', 'i'],
  ['217.3', 'Transfer qiymətlərinin tətbiq edilməsindən əldə edilmiş gəlirlər', 'i'], ['217.4', 'Rezident şəxsin nəzarət olunan xarici müəssisədən əldə etdiyi vergi tutulan gəlirlər', 'i'],
  ['217.5', 'Tibb müəssisələrinin VM-nin 174.5-ci maddəsinə əsasən ƏDV məbləğinin azaldılmasından əldə etdiyi gəlirlər', 'i'],
  ['218', 'Ü M U M İ  G Ə L İ R L Ə R', 'f'],
  ['219', 'Ümumi gəlirdən çıxılmalar', 'c'], ['219.1', 'Rezident tərəfindən ödəmə mənbəyində vergiyə cəlb olunan dividend gəlirləri', 'e'],
  ['219.2', 'Təqdim olunmuş (amortizasiya olunmayan) aktivlərin qalıq dəyəri', 'e'], ['219.3', 'Xarici valyutaların manata nisbətən məzənnəsinin dəyişməsindən yaranan mənfi fərq', 'e'],
  ['219.4', 'Gəlirlər üzrə azadolmalar və güzəştlər (Əlavə 5)', 'a'], ['219.5', 'Bina tikintisi fəaliyyəti üzrə dövlətə ayrılan yaşayış və qeyri-yaşayış sahələrinin təqdim edilməsi üzrə gəlir', 'e'],
  ['219.6', 'Dəqiqləşdirilən əməliyyatlar hesabına azaldılan gəlir', 'e'], ['219.7', 'Vəkil qurumlarının vəkillərə və mediasiya təşkilatlarının mediatorlara ödənilən hissəsi', 'e'],
  ['220', 'Çıxılmalardan sonra Ü M U M İ  G Ə L İ R (218 − 219)', 'f'],
  ['h2', 'Hesabat dövründə gəlirlərin əldə edilməsi ilə bağlı XƏRCLƏR'],
  ['221', 'Malların təqdim edilməsi, iş görülməsi və xidmət göstərilməsi üzrə xərclər', 'c'],
  ['221.1', 'Əmək haqqı və ona bərabər tutulan ödəmələr', 'c'], ['221.1.1', 'Əcnəbi işçilər üzrə', 'e'], ['221.1.2', 'Yerli işçilər üzrə', 'a'],
  ['221.2', 'Sosial sığorta haqları', 'a'], ['221.3', 'Xammal və materiallar', 'e'], ['221.4', 'Malın dəyəri', 'a'],
  ['221.5', 'İcarə haqqı', 'c'], ['221.5.1', 'Rezident şəxslər üzrə icarə haqqı', 'c'], ['221.5.1.1', 'Hüquqi şəxslər üzrə', 'a'], ['221.5.1.2', 'Fiziki şəxslər üzrə', 'a'],
  ['221.5.2', 'Qeyri-rezidentlər üzrə icarə haqqı', 'e'], ['221.6', 'Nazirlər Kabinetinin qərarı ilə müəyyən edilmiş ezamiyyə xərclərinin məbləğləri', 'e'],
  ['221.7', 'Enerji xərcləri', 'a'], ['221.8', 'Qaz xərcləri', 'a'], ['221.9', 'Yanacaq xərcləri', 'a'], ['221.10', 'Su və kanalizasiya xərcləri', 'a'], ['221.11', 'Rabitə xərcləri', 'a'],
  ['221.12', 'Mühafizə xərcləri', 'a'], ['221.13', 'Bank xidməti üzrə xərclər', 'a'], ['221.14', 'Reklam xərcləri', 'a'],
  ['221.15', 'Bilavasitə malların təqdim edilməsi (işlərin görülməsi, xidmətlərin göstərilməsi) ilə bağlı sair xərclər', 'a'],
  ['221.16', 'Qanunvericiliklə müəyyən edilmiş təbii itki normaları daxilində itkilər, xarabolmalar və əskikgəlmələr', 'e'],
  ['221.17', 'VM-nin 119.2-ci maddəsinə əsasən qanunvericiliklə müəyyən edilmiş normalar daxilində çəkilən xərclər', 'e'],
  ['222', 'Borca görə faizlər və onunla bağlı xərclər', 'c'], ['222.1', 'Rezident üzrə faizlər', 'a'], ['222.2', 'Faizlərlə əlaqədar xərclər və ayırmalar', 'c'],
  ['222.2.1', 'Aktivlər üzrə mümkün zərərlərin ödənilməsi üçün xüsusi ehtiyatın yaradılmasına ayırmalar', 'e'], ['222.2.2', 'Faizlərlə bağlı digər xərclər', 'e'], ['222.3', 'Qeyri-rezident üzrə faizlər', 'e'],
  ['223', 'Royalti', 'c'], ['223.1', 'Rezident üzrə royalti', 'e'], ['223.2', 'Qeyri-rezident üzrə royalti', 'e'],
  ['224', 'Xarici hüquqi şəxsin baş (əsas) ofisi tərəfindən çəkilmiş və Azərbaycan Respublikası ilə birbaşa bağlı xərclər', 'e'],
  ['225', 'Ümidsiz borclar (Əlavə 3)', 'a'], ['226', 'Elmi tədqiqat, layihə axtarış və təcrübə konstruktor işlərinə çəkilən xərclər', 'e'],
  ['227', 'Amortizasiya ayırmaları, əsas vəsaitlərin təqdim edilməsi və ləğvi üzrə gəlirdən çıxılan xərclər', 'c'],
  ['227.1', 'Torpaqların yaxşılaşdırılması üzrə kapitallaşdırılmış xərclər, binalar, tikililər və qurğular üzrə amortizasiya', 'a'],
  ['227.2', 'Maşınlar və avadanlıq üzrə hesablanmış amortizasiya', 'a'], ['227.3', 'Nəqliyyat vasitələri üzrə hesablanmış amortizasiya', 'a'],
  ['227.4', 'İş heyvanları üzrə hesablanmış amortizasiya', 'a'], ['227.5', 'Geoloji kəşfiyyat və təbii ehtiyatların hasilatına hazırlıq işlərinə çəkilən xərclər üzrə amortizasiya', 'a'],
  ['227.6', 'Qeyri-maddi aktivlər üzrə hesablanmış amortizasiya', 'c'], ['227.6.1', 'İstifadə müddəti məlum olmayan qeyri-maddi aktivlər üzrə', 'a'], ['227.6.2', 'İstifadə müddəti məlum olan qeyri-maddi aktivlər üzrə', 'a'],
  ['227.7', 'Digər əsas vəsaitlər üzrə hesablanmış amortizasiya', 'a'], ['227.8', 'VM-nin 114.6-cı maddəsinə əsasən çıxılan əsas vəsaitlərin qalıq dəyərinin məbləği', 'e'],
  ['227.9', 'Təqdim edilmiş əsas vəsaitlərin qalıq dəyəri', 'a'], ['227.10', 'Yüksək texnologiyalar məhsulu olan hesablama texnikası üzrə amortizasiya', 'a'],
  ['227.11', 'VM-nin 115.6.1-ci maddəsinə əsasən hesablanmış amortizasiya', 'e'],
  ['228', 'Təmir xərcləri', 'c'], ['228.1', 'Binalar, tikililər və qurğular üzrə təmir xərcləri', 'e'], ['228.2', 'Maşınlar və avadanlıq üzrə təmir xərcləri', 'e'],
  ['228.3', 'Nəqliyyat vasitələri (yük avtomobilləri istisna olmaqla) üzrə təmir xərcləri', 'e'], ['228.4', 'Digər əsas vəsaitlər üzrə təmir xərcləri', 'a'],
  ['228.5', 'İcarəyə götürülmüş əsas vəsaitlərin təmir xərcləri', 'e'], ['228.6', 'Yüksək texnologiyalar məhsulu olan hesablama texnikası üzrə təmir xərcləri', 'e'], ['228.7', 'Yük avtomobillərinin təmir xərcləri', 'e'],
  ['229', 'Nəqliyyat xərcləri', 'c'], ['229.1', 'Rezident üzrə nəqliyyat xərcləri', 'a'], ['229.2', 'Qeyri-rezident üzrə nəqliyyat xərcləri', 'e'],
  ['230', 'Sığorta üzrə xərclər', 'c'], ['230.1', 'Sığorta fəaliyyəti üzrə xərclər (yalnız sığorta şirkətləri)', 'c'], ['230.1.1', 'Sığorta ehtiyatlarına ayırmalar', 'e'],
  ['230.1.2', 'Təkrarsığortaya verilmiş sığorta haqları (mükafatları)', 'e'], ['230.1.3', 'Sığorta fəaliyyəti üzrə sair xərclər', 'e'], ['230.2', 'Ödənilmiş sığorta haqları', 'a'],
  ['231', 'İstiqrazların, qiymətli kağızların, borc öhdəliklərinin və tələblərinin, iştirak payı və səhmlərin alınması ilə bağlı xərclər', 'c'],
  ['231.1', 'İstiqrazların alınması ilə bağlı xərclər', 'e'], ['231.2', 'Digər qiymətli kağızların alınması ilə bağlı xərclər', 'e'], ['231.3', 'Borc öhdəliklərinin alınması ilə bağlı xərclər', 'e'],
  ['231.4', 'Borc tələblərinin alınması ilə bağlı xərclər', 'e'], ['231.5', 'İştirak payı və səhmlərin alınması ilə bağlı digər xərclər', 'e'],
  ['232', 'Digər xərclər', 'a'], ['232.1', 'Azərbaycan Respublikasının hüdudlarından kənarda gəlirlərin əldə edilməsi ilə bağlı xərclər', 'i'], ['232.2', 'Qeyri-rezident üzrə sair xərclər', 'i'],
  ['232.3', 'Uçot metodunun dəyişilməsi nəticəsində yaranan keçmiş illərin xərci', 'i'], ['232.4', 'İştirak faizinə görə birgə fəaliyyətdən xərc', 'i'],
  ['232.4.1', 'Birgə fəaliyyət üzrə ümumi xərc', 'i'], ['232.4.2', 'İştirak faizi', 'i'], ['232.5', 'VM-nin 109.8-ci maddəsinə əsasən xərclər', 'i'],
  ['233', 'Gəlirdən çıxılan vergilər və yığımlar', 'c'], ['233.1', 'Torpaq vergisi', 'e'], ['233.2', 'Əmlak vergisi', 'e'], ['233.3', 'Mədən vergisi', 'e'],
  ['233.4', 'İxrac olunan qiymətləri tənzimlənən məhsullar üzrə dövlət büdcəsinə hesablanan yığım', 'e'],
  ['233.5', 'VM-nin 220.12-ci maddəsi üzrə nağd qaydada bank hesablarından çıxarılmış pul vəsaiti üzrə tutulmuş sadələşdirilmiş vergi', 'e'],
  ['234', 'C Ə M İ  X Ə R C L Ə R', 'f'],
  ['235', 'Ümumi gəlirdən çıxılmayan xərclər', 'c'], ['235.1', 'Vergidən azad olunan və ya vergiyə cəlb edilməyən fəaliyyətlə bağlı bölüşdürülməsi mümkün olmayan xərclərin çıxılmayan məbləğlərinin cəmi', 'c'],
  ['235.1.1', 'Vergiyə cəlb edilməyən fəaliyyətlə bağlı bölüşdürülməsi mümkün olmayan xərclərin gəlirdən çıxılmayan məbləği', 'e'],
  ['235.2', 'Transfer qiymətlərinin tətbiqi nəticəsində azaldılan xərclər', 'e'], ['235.3', 'Dəqiqləşdirilən əməliyyatlar hesabına azaldılan xərc', 'e'],
  ['236', 'Ümumi gəlirlərdən çıxılan xərclər (234 − 235)', 'f'],
  ['h3', 'Hesabat dövrü üçün verginin hesablanması'],
  ['237', 'Vergitutma məqsədləri üçün mənfəət (220 − 236)', 'f'], ['238', 'Mənfəət üzrə azadolmalar və güzəştlər (Əlavə 5)', 'a'], ['239', 'Zərər (236 − 220)', 'f'],
  ['240', 'Mənfəət hesabına kompensasiya edilən keçmiş illərin zərəri', 'e'], ['241', 'Vergiyə cəlb olunan mənfəət (237 − (238 + 240))', 'f'], ['242', 'Mənfəət vergisinin dərəcəsi', 'r'],
  ['243', 'Mənfəət vergisi (241 × 242 : 100)', 'f'], ['244', 'Azaldılmalı verginin məbləği', 'c'], ['244.1', 'VM-nin 106.2-ci maddəsinə əsasən azaldılmalı verginin məbləği', 'e'],
  ['244.2', 'Xarici ölkələrdə ödənilmiş və nəzərə alınan mənfəət vergisinin məbləği (Əlavə 7)', 'a'], ['244.2.1', 'O cümlədən nəzarət olunan xarici müəssisədən əldə edilən mənfəət üzrə', 'i'],
  ['244.3', 'VM-nin 227.1-ci maddəsinə əsasən azaldılmalı verginin məbləği', 'e'], ['244.4', 'VM-nin 106.1.20-ci maddəsinə əsasən (əvvəlki 3 il üzrə vergisinin 75%-i həcmində) azaldılmalı vergi', 'e'],
  ['245', 'Ödənilməli mənfəət vergisinin məbləği (243 − 244)', 'f'],
  ['h4', 'Məlumat üçün'],
  ['246', 'Elan edilmiş dividendlər', 'i'], ['247', 'VM-nin 114.4-cü maddəsi ilə hesablanmış, növbəti illərdə nəzərə alınacaq amortizasiya məbləği', 'i'],
  ['248', 'VM-nin 115.1-ci maddəsi ilə hesablanmış, növbəti illərdə nəzərə alınacaq təmir xərclərinin məbləği', 'i'],
  ['249', 'VM-nə əsasən gəlirdən çıxılmayan xərclər', 'c'], ['249.1', 'VM-nin 109.2-ci maddəsinə əsasən gəlirdən çıxılmayan xərclər', 'e'],
  ['249.2', 'VM-nin 109.3-cü maddəsinə əsasən gəlirdən çıxılmayan xərclər', 'e'], ['249.3', 'Gəlirdən çıxılmayan digər xərclər', 'e']];
// Güzəşt əlavələri: gəlir vergisi — Əlavə 3, mənfəət vergisi — Əlavə 5
const BEYAN_GUZ_G = [
  ['h1', 'Gəlirlər üzrə azadolmalar və güzəştlər'],
  ['4', 'VM 102.1.2 — qeyri-rezident şəxsin Azərbaycandan kənarda (qeyri-rezident işəgötürən tərəfindən) ödənilən iş yerindən gəliri', 'e'],
  ['5', 'VM 102.1.3 — təqvim ili ərzində alınan hədiyyə, maddi yardım, birdəfəlik müavinət və miraslar', 'c'],
  ['5.1', 'VM 102.1.3.1 — hədiyyə, təhsil/müalicə yardımı, birdəfəlik müavinətin 1000 ₼-dək (xaricdə müalicə 2000 ₼-dək), mirasın 20 000 ₼-dək hissəsi', 'e'],
  ['5.2', 'VM 102.1.3.2 — ailə üzvlərindən alınan hədiyyə, maddi yardım və miras (tam dəyəri)', 'e'],
  ['6', 'VM 102.1.4 — əsasən əldə edilən gəlirlər', 'e'], ['7', 'VM 102.1.5 — alimentlər', 'e'], ['8', 'VM 102.1.6 — gəlir vergisindən azad olunan gəlirlər', 'e'],
  ['9', 'VM 102.1.7 — qiymətli daş və metallar, zinət əşyaları, sənət əsərləri, antikvar və sahibkarlıqda istifadə edilməyən daşınar əmlakın satışından gəlir', 'e'],
  ['10', 'VM 102.1.8 — gəlir vergisindən azad olunan gəlirlər', 'e'], ['11', 'VM 102.1.10 — dəymiş zərərlərin ödənilməsi ilə bağlı kompensasiya ödənişləri', 'e'],
  ['12', 'VM 102.1.11 — bilavasitə kənd təsərrüfatı məhsullarının istehsalından gəlirlər', 'e'],
  ['13', 'VM 102.1.12 — sənətkarlıq (misgərlik, xalçaçılıq, saxsı, keramika, bədii tikmə və s.) sahəsində fəaliyyət göstərən fiziki şəxslərin gəliri', 'e'],
  ['14', 'VM 102.1.14.8 — təbii fəlakət və fövqəladə hallarla bağlı birdəfəlik yardımlar', 'e'], ['15', 'VM 102.1.14.9 — donorlara ödənilən kompensasiya', 'e'],
  ['16', 'VM 102.1.14.10 — dalğıc işləri üçün pul mükafatı', 'e'], ['17', 'VM 102.1.14.13 — ictimai təşkilatlar, xeyriyyə cəmiyyətləri və fondların maddi yardımları', 'e'],
  ['18', 'VM 102.1.15 — yarışlarda və müsabiqələrdə alınan mükafatlar (qanunla müəyyən hədlərdə)', 'e'],
  ['19', 'VM 102.1.18 — torpaqların dövlət ehtiyacları üçün alınmasına görə ödənilən kompensasiya', 'e'],
  ['20', 'VM 102.1.20 — keçmiş Prezidentə və ailə üzvlərinə ödənilən pensiya, müavinət və digər ödənişlər', 'e'],
  ['21', 'VM 102.1.21 — sənaye və ya texnologiyalar parkının rezidenti olan fiziki şəxslərin parkdakı fəaliyyətdən gəliri', 'e'],
  ['22', 'VM 102.1.22 — bank əmanətləri üzrə faiz, investisiya qiymətli kağızları üzrə dividend, diskont və faiz gəlirləri', 'e'],
  ['23', 'VM 102.1.22-1 — dövriyyəsi 200 000 ₼-dək rezident müəssisənin təsisçisi olan fiziki şəxslərin dividend gəlirləri', 'e'],
  ['24', 'VM 102.1.25 — dövlət büdcəsinə olan vergi borclarının silinməsindən əldə olunan gəlir', 'e'],
  ['25', 'VM 102.1.28 — icra hakimiyyəti orqanının müəyyən etdiyi qurumun maddi yardımı (dəstəyi)', 'e'],
  ['26', 'VM 102.1.29 — zəmanət verilmiş kredit üzrə borcların ödənilməsi nəticəsində əldə edilən gəlirlər', 'e'],
  ['27', 'VM 102.1.34 — UEFA 2019 və UEFA 2020 oyunları ilə bağlı malların, işlərin və xidmətlərin təqdimindən gəlirlər', 'e'],
  ['28', 'Gəlirlər üzrə azadolmalar və güzəştlər barədə CƏMİ məlumat → 1224.8', 'f'], ['28.1', 'O cümlədən qeyri-sahibkarlıqdan gəlirlər üzrə', 'i'],
  ['h2', 'Vergiyə cəlb olunan gəlirlər üzrə azadolmalar və güzəştlər'],
  ['29', 'VM 102.1.27 — azı 3 il mülkiyyətdə olan iştirak payının və ya səhmin satışından gəlirin 50%-i', 'e'],
  ['30', 'VM 102.1.23 — investisiya təşviqi sənədi alınan tarixdən gəlirin 50%-i', 'e'],
  ['31', 'VM 102.1.30 — mikro sahibkarlıq subyekti olan fərdi sahibkarın sahibkarlıq fəaliyyətindən gəlirinin 75%-i', 'a'],
  ['32', 'VM 102.1.31 — startap şəhadətnaməsi alınan tarixdən innovasiya fəaliyyətindən gəlir', 'e'],
  ['33', 'VM 102.1.32 — KOB klaster iştirakçısının kapital xərclərinə yönəldilən gəliri', 'e'],
  ['34', 'Vergiyə cəlb olunan gəlirlər üzrə azadolmalar və güzəştlər barədə CƏMİ məlumat → 1242', 'f']];
const BEYAN_GUZ_M = [
  ['h1', 'Gəlirlər üzrə azadolmalar və güzəştlər'],
  ['3', 'VM 106.1.1 — xeyriyyə təşkilatlarının gəliri (sahibkarlıq fəaliyyətindən gəlirlərdən başqa)', 'e'],
  ['4', 'VM 106.1.2 — qeyri-kommersiya təşkilatlarının əvəzsiz köçürmələri, üzvlük haqları və ianələri', 'e'],
  ['5', 'VM 106.1.3 — beynəlxalq, dövlətlərarası və hökumətlərarası təşkilatların gəlirləri', 'e'],
  ['6', 'VM 106.1.4 — dövlət orqanlarının, büdcə təşkilatlarının, bələdiyyələrin və publik hüquqi şəxslərin gəlirləri', 'e'],
  ['7', 'VM 106.1.5 — Mərkəzi Bank, Dövlət Neft Fondu, Əmanətlərin Sığortalanması Fondu və digər qurumların gəlirləri', 'e'],
  ['8', 'VM 106.1.6 — alınmış sığorta ödənişləri (zərərə aid edilən məbləğlərdən başqa)', 'e'],
  ['9', 'VM 106.1.8 — dövlət büdcəsinə olan vergi borclarının silinməsindən əldə olunan gəlir', 'e'],
  ['10', 'VM 106.1.9 — Prezidentin müəyyən etdiyi hallarda törəmə müəssisələr arasında əvəzsiz verilən aktivlərin dəyəri', 'e'],
  ['11', 'VM 106.1.10 — Prezidentin qərarı ilə əvəzsiz verilmiş əsas vəsaitlərin dəyəri', 'e'],
  ['12', 'VM 106.1.11 — neft-qaz sazişləri üzrə aktivlərin təqdim edilməsi üzrə əməliyyatlar', 'e'],
  ['13', 'VM 106.1.13 — sənaye və ya texnologiyalar parkındakı fəaliyyətdən gəlir', 'e'],
  ['14', 'VM 106.1.15 — məktəbəqədər təhsil müəssisələrinin və uşaq evlərinin bu fəaliyyətdən gəlirləri', 'e'],
  ['15', 'VM 106.1.16 — torpaqların dövlət ehtiyacları üçün alınmasına görə ödənilən kompensasiya', 'e'],
  ['16', 'VM 106.1.19 — azı 3 il mülkiyyətdə olan iştirak payının və ya səhmin satışından gəlirin 50%-i', 'e'],
  ['17', 'VM 106.10 — dövriyyəsi 200 000 ₼-dək rezident müəssisənin təsisçisi olan hüquqi şəxslərin dividend gəlirləri', 'e'],
  ['18', 'VM 106.1.24 — haqqı ödənilən ictimai işlərin təşkili ilə bağlı fəaliyyətdən gəlir', 'e'],
  ['19', 'VM 106.1.25 — UEFA 2019 Avropa Liqası finalı ilə bağlı gəlirlər', 'e'], ['20', 'VM 106.1.26 — UEFA 2020 Futbol çempionatı ilə bağlı gəlirlər', 'e'],
  ['21', 'VM 106.1.28 — Formula 1 və Formula 2 yarışları ilə bağlı royalti gəlirləri', 'e'],
  ['22', 'VM 106.1.29 — lotereya biletlərinin satışı üzrə agent xidmətlərindən gəlirlər', 'e'],
  ['23', 'VM 106.1.14-1 — kənd təsərrüfatı istehsalçılarının satışdankənar gəlirləri, subsidiyalar və bu sahə üzrə dividendlər', 'e'],
  ['24', 'VM 106.1.30 — vəkillərin order markası üçün Vəkillər Kollegiyasına ödənişləri', 'e'],
  ['25', 'VM 227.3 — işğaldan azad edilmiş ərazinin rezidenti olan hüquqi şəxslərin səhmdarlarının dividend gəlirləri', 'e'],
  ['26', 'VM 106.1.32 — media subyektlərinin gəlirləri və maddi yardımlar', 'e'],
  ['27', 'VM 106.1.34 — tibb müəssisələrinin ƏDV məbləğinin azaldılmasından əldə etdiyi gəlirlər', 'e'],
  ['28', 'Əsas boru kəməri və bu qəbildən olan sazişlər çərçivəsində fəaliyyətdən gəlir', 'e'],
  ['29', 'Gəlirlər üzrə azadolmalar barədə CƏMİ məlumat → 219.4', 'f'],
  ['h2', 'Mənfəət üzrə azadolmalar və güzəştlər'],
  ['30', 'VM 106.1.14 — kənd təsərrüfatı məhsullarının istehsalçısı olan hüquqi şəxslərin bu fəaliyyətdən mənfəəti', 'e'],
  ['31', 'VM 106.1.7 — təhsil müəssisələrinin mənfəəti', 'e'],
  ['32', 'VM 106.1.12 — sənaye/texnologiyalar parkının idarəedici təşkilatının infrastruktura yönəldilmiş mənfəəti', 'e'],
  ['33', 'VM 106.1.17 — investisiya təşviqi sənədi alınan tarixdən mənfəətin 50%-i', 'e'],
  ['34', 'VM 106.1.18 — elm, təhsil, səhiyyə, idman və mədəniyyət təşkilatlarına köçürülən hissə (mənfəətin 15%-dək)', 'e'],
  ['35', 'VM 106.1.20 — orta aylıq işçi sayı azı 3 olan və DSMF borcu olmayan mikro sahibkarlıq subyektinin mənfəətinin 75%-i', 'a'],
  ['36', 'VM 106.1.21 — KOB klaster şirkətinin mənfəəti', 'e'], ['37', 'VM 106.1.22 — KOB klaster iştirakçısının kapital xərclərinə yönəldilən mənfəəti', 'e'],
  ['38', 'VM 106.1.23 — startap şəhadətnaməsi alınan tarixdən innovasiya fəaliyyətindən mənfəət', 'e'],
  ['39', 'VM 106.1.31 — idxalı əvəz edən qida məhsulları istehsalçılarının mənfəətinin 50%-i', 'e'],
  ['40', 'VM 106.1.33 — kinematoqrafiya müəssisəsinin film istehsalı və dublyajdan mənfəətinin 75%-i', 'e'],
  ['41', 'Mənfəət üzrə güzəştlər barədə CƏMİ məlumat → 238', 'f']];
// Əlavə 1 — aktivlər, öhdəliklər və kapital. növ: c — alt sətirlərin cəmi, e — yazılır, i — o cümlədən, p — balansı bağlayan qalıq
const BEYAN_E1_G = [
  ['1', 'C Ə M İ  A K T İ V L Ə R', 'c'],
  ['1.1', 'Əsas vəsaitlərin dəyəri', 'c'], ['1.1.1', 'Binalar, tikililər və qurğular', 'e'], ['1.1.2', 'Maşınlar və avadanlıq', 'e'], ['1.1.3', 'Nəqliyyat vasitələri', 'e'],
  ['1.1.4', 'İş heyvanları', 'e'], ['1.1.5', 'Digər əsas vəsaitlər', 'e'], ['1.1.6', 'Yüksək texnologiyalar məhsulu olan hesablama texnikası', 'e'],
  ['1.2', 'Qeyri-maddi aktivlərin dəyəri', 'c'], ['1.2.1', 'İstifadə müddəti məlum olmayan qeyri-maddi aktivlər', 'e'], ['1.2.2', 'İstifadə müddəti məlum olan qeyri-maddi aktivlər', 'e'],
  ['1.3', 'Ehtiyatlar', 'c'], ['1.3.1', 'Hazır məhsul', 'e'], ['1.3.2', 'Mallar', 'e'], ['1.3.3', 'Bitməmiş istehsal', 'e'], ['1.3.4', 'Sair ehtiyatlar', 'e'],
  ['1.4', 'Debitor borcları', 'c'], ['1.4.1', 'Dövlət büdcəsinə (vergilər üzrə)', 'e'], ['1.4.2', 'Sair debitor borcları', 'e'], ['1.4.2.1', 'O cümlədən xarici borclar', 'i'],
  ['1.5', 'Pul vəsaitləri', 'e'], ['1.6', 'Səhmlər və iştirak payları üzrə maliyyə qoyuluşları', 'e'], ['1.7', 'Dövlət qiymətli kağızları', 'e'],
  ['1.8', 'Kapitallaşdırma üçün aktivlər', 'e'], ['1.9', 'Gələcək dövrün xərcləri', 'e'], ['1.10', 'Digər aktivlər', 'e'],
  ['2', 'C Ə M İ  K A P İ T A L  V Ə  Ö H D Ə L İ K L Ə R', 'c'],
  ['2.1', 'Sahibkarlıq fəaliyyəti ilə əlaqədar əmlakın əldə edilməsinə yönəldilmiş kapital', 'e'], ['2.2', 'Gəlir', 'e'],
  ['2.3', 'Kreditor borcları', 'c'], ['2.3.1', 'Bank kreditləri', 'e'], ['2.3.1.1', 'O cümlədən xarici borclar', 'i'], ['2.3.2', 'Alınmış avanslar', 'e'],
  ['2.3.3', 'Dövlət büdcəsinə vergi öhdəlikləri', 'e'], ['2.3.4', 'Sair kreditor borcları', 'e'], ['2.3.4.1', 'O cümlədən xarici borclar', 'i'],
  ['2.4', 'Gələcək dövrün gəlirləri', 'e'], ['2.5', 'Digər öhdəliklər', 'p']];
const BEYAN_E1_DOV = 'o cümlədən dövlət büdcəsinin investisiya vəsaitləri hesabına alınan (quraşdırılan) aktivlər';
const BEYAN_E1_M = [
  ['1', 'C Ə M İ  A K T İ V L Ə R', 'c'],
  ['1.1', 'Əsas vəsaitlərin dəyəri', 'c'], ['1.1.1', 'Torpaqların yaxşılaşdırılması üzrə kapitallaşdırılmış xərclər, binalar, tikililər və qurğular', 'e'], ['1.1.1.1', BEYAN_E1_DOV, 'i'],
  ['1.1.2', 'Maşınlar və avadanlıq', 'e'], ['1.1.2.1', BEYAN_E1_DOV, 'i'], ['1.1.3', 'Nəqliyyat vasitələri (yük avtomobilləri istisna olmaqla)', 'e'], ['1.1.3.1', BEYAN_E1_DOV, 'i'],
  ['1.1.4', 'İş heyvanları', 'e'], ['1.1.4.1', BEYAN_E1_DOV, 'i'], ['1.1.5', 'Digər əsas vəsaitlər', 'e'], ['1.1.5.1', BEYAN_E1_DOV, 'i'],
  ['1.1.6', 'Yüksək texnologiyalar məhsulu olan hesablama texnikası', 'e'], ['1.1.6.1', BEYAN_E1_DOV, 'i'], ['1.1.7', 'Yük avtomobilləri', 'e'], ['1.1.7.1', BEYAN_E1_DOV, 'i'],
  ['1.1.8', 'İcarəyə götürülmüş əsas vəsaitlərin təmirinə çəkilən kapitallaşdırılmış xərclər', 'e'],
  ['1.2', 'Qeyri-maddi aktivlərin dəyəri', 'c'], ['1.2.1', 'İstifadə müddəti məlum olmayan qeyri-maddi aktivlər', 'e'], ['1.2.1.1', BEYAN_E1_DOV, 'i'],
  ['1.2.2', 'İstifadə müddəti məlum olan qeyri-maddi aktivlər', 'e'], ['1.2.2.1', BEYAN_E1_DOV, 'i'],
  ['1.3', 'Ehtiyatlar', 'c'], ['1.3.1', 'Hazır məhsul', 'e'], ['1.3.2', 'Mallar', 'e'], ['1.3.3', 'Bitməmiş istehsal', 'e'], ['1.3.4', 'Sair ehtiyatlar', 'e'],
  ['1.4', 'Debitor borcları', 'c'], ['1.4.1', 'Dövlət büdcəsinə (vergilər üzrə)', 'e'], ['1.4.2', 'Sair debitor borcları', 'e'], ['1.4.2.1', 'O cümlədən xarici borclar', 'i'],
  ['1.5', 'Pul vəsaitləri', 'e'], ['1.6', 'Səhmlər və iştirak payları üzrə maliyyə qoyuluşları', 'e'], ['1.7', 'Dövlət qiymətli kağızları', 'e'],
  ['1.8', 'Kapitallaşdırma üçün aktivlər', 'e'], ['1.9', 'Gələcək dövrün xərcləri', 'e'], ['1.10', 'Digər aktivlər', 'e'],
  ['2', 'C Ə M İ  K A P İ T A L  V Ə  Ö H D Ə L İ K L Ə R', 'c'],
  ['2.1', 'Cəmi kapital', 'c'], ['2.1.1', 'Nizamnamə kapitalı', 'e'], ['2.1.2', 'Hesabat dövrünün xalis mənfəəti', 'e'], ['2.1.3', 'Əvvəlki illər üzrə bölüşdürülməmiş mənfəət', 'e'],
  ['2.1.4', 'Emissiya gəliri', 'e'], ['2.1.5', 'Kapital ehtiyatları', 'e'],
  ['2.2', 'Cəmi öhdəliklər', 'c'], ['2.2.1', 'Kreditor borcları', 'c'], ['2.2.1.1', 'Bank kreditləri', 'e'], ['2.2.1.1.1', 'O cümlədən xarici borclar', 'i'],
  ['2.2.1.2', 'Alınmış avanslar', 'e'], ['2.2.1.3', 'Dövlət büdcəsinə vergi öhdəlikləri', 'e'], ['2.2.1.4', 'Törəmə (asılı) müəssisələrə kreditor borcları', 'e'],
  ['2.2.1.5', 'Sair kreditor borcları', 'e'], ['2.2.1.5.1', 'O cümlədən xarici borclar', 'i'], ['2.2.2', 'Gələcək dövrün gəlirləri', 'e'], ['2.2.3', 'Digər öhdəliklər', 'p']];
// proqramın avtomatik hesabladığı məbləğlər (L açarları) → formanın sətri; funksiya — başqa hesabdan (əlavələr)
const BEYAN_AUTO_G = { '1200.1.1': '1200.1.1', '1200.1.2': '1200.1.2', '1200.2': '1200.2', '1222': '1222', '1226.1.2': '1226.1', '1226.2': '1226.2', '1226.4': '1226.4',
  '1226.5.1.1': '1226.5.1.1', '1226.5.1.2': '1226.5.1.2', '1226.7': '1226.7', '1226.8': '1226.8', '1226.9': '1226.9', '1226.10': '1226.10', '1226.11': '1226.11',
  '1226.12': '1226.12', '1226.13': '1226.13', '1226.14': '1226.14', '1226.15': '1226.15', '1227.1': '1227', '1232.4': '1232', '1233.1': '1233', '1234': '1234', '1236': '1236',
  '1224.8': x => x.guz('28'), '1242': x => x.guz('34'),
  '1231.1': '1231.1', '1231.2': '1231.2', '1231.3': '1231.3', '1231.4': '1231.4', '1231.5': '1231.5', '1231.6.1': '1231.6.1', '1231.6.2': '1231.6.2', '1231.7': '1231.7', '1231.10': '1231.10', '1231.9': '1231.9', '1201': '1201' };
const BEYAN_AUTO_M = { '200.1.1': '1200.1.1', '200.1.2': '1200.1.2', '200.2': '1200.2', '217': '1222', '221.1.2': '1226.1', '221.2': '1226.2', '221.4': '1226.4',
  '221.5.1.1': '1226.5.1.1', '221.5.1.2': '1226.5.1.2', '221.7': '1226.7', '221.8': '1226.8', '221.9': '1226.9', '221.10': '1226.10', '221.11': '1226.11', '221.12': '1226.12',
  '221.13': '1226.13', '221.14': '1226.14', '221.15': '1226.15', '222.1': '1227', '228.4': '1232', '229.1': '1233', '230.2': '1234', '232': '1236',
  '219.4': x => x.guz('29'), '238': x => x.guz('41'), '225': x => num(x.O.m3_1), '244.2': x => num(x.O.m7_1),
  '227.1': '1231.1', '227.2': '1231.2', '227.3': '1231.3', '227.4': '1231.4', '227.5': '1231.5', '227.6.1': '1231.6.1', '227.6.2': '1231.6.2', '227.7': '1231.7', '227.10': '1231.10', '227.9': '1231.9', '201': '1201' };
// əsas göstəricilər (gəlir formasının açarı ilə) → mənfəət sətri
const BEYAN_KOD_M = { '1225': '220', '1240': '236', '1243': '239', '1245': '241', '1250': '245', '1246': '243' };
const bMax0 = v => Math.max(0, r2(v));
const BEYAN_CFG = {
  g: { list: BEYAN_SETIR, pfx: '', auto: BEYAN_AUTO_G, kod: {},
    formul: { '1223': (g, H) => H.S2(H.top(1200, 1222)), '1225': g => r2(g('1223') - g('1224')), '1238': (g, H) => H.S2(H.top(1226, 1237)), '1240': g => r2(g('1238') - g('1239')),
      '1241': g => bMax0(g('1225') - g('1240')), '1243': g => bMax0(g('1240') - g('1225')), '1245': g => bMax0(g('1241') - g('1242') - g('1244')),
      '1246': g => r2(g('1245') * 0.2), '1250': g => bMax0(g('1246') - g('1247') - g('1248') - g('1249')) },
    esas: '1200 1200.1 1200.1.1 1200.1.2 1200.2 1222 1223 1224 1225 1226 1226.1 1226.1.2 1226.2 1226.4 1226.5 1226.5.1 1226.5.1.1 1226.5.1.2 1226.7 1226.8 1226.9 1226.10 1226.11 1226.12 1226.13 1226.14 1226.15 1227 1227.1 1231 1232 1233 1234 1236 1237 1238 1239 1240 1241 1242 1243 1244 1245 1246 1247 1248 1249 1250',
    guz: { list: BEYAN_GUZ_G, pfx: 'g3_', no: 3, mikro: '31', auto: { '31': x => x.O.mikro === '1' ? r2(0.75 * x.main('1241')) : 0 },
      formul: { '28': (g, H) => H.S2(H.top(4, 27)), '34': (g, H) => H.S2(H.top(29, 33)) } },
    e1: BEYAN_E1_G, e1k: { mal: '1.3.2', deb: '1.4.2', pul: '1.5', bank: '2.3.1', budce: '2.3.3', kred: '2.3.4' },
    e1esas: '1 1.1 1.3 1.3.2 1.4 1.4.2 1.5 2 2.1 2.2 2.3 2.3.1 2.3.3 2.3.4 2.5', obyNo: 2 },
  m: { list: BEYAN_SETIR_M, pfx: 'm', auto: BEYAN_AUTO_M, kod: BEYAN_KOD_M,
    formul: { '218': (g, H) => H.S2(H.top(200, 217)), '220': g => r2(g('218') - g('219')), '234': (g, H) => H.S2(H.top(221, 233)), '236': g => r2(g('234') - g('235')),
      '237': g => bMax0(g('220') - g('236')), '239': g => bMax0(g('236') - g('220')), '241': g => bMax0(g('237') - g('238') - g('240')),
      '243': g => r2(g('241') * g('242') / 100), '245': g => bMax0(g('243') - g('244')) },
    esas: '200 200.1 200.1.1 200.1.2 200.2 203 217 218 219 220 221 221.1 221.1.2 221.2 221.4 221.5 221.5.1 221.5.1.1 221.5.1.2 221.7 221.8 221.9 221.10 221.11 221.12 221.13 221.14 221.15 222 222.1 225 227 228 229 229.1 230 230.2 232 233 233.1 233.2 234 235 236 237 238 239 240 241 242 243 244 245',
    guz: { list: BEYAN_GUZ_M, pfx: 'm5_', no: 5, mikro: '35', auto: { '35': x => x.O.mikro === '1' ? r2(0.75 * x.main('237')) : 0 },
      formul: { '29': (g, H) => H.S2(H.top(3, 28)), '41': (g, H) => H.S2(H.top(30, 40)) } },
    e1: BEYAN_E1_M, e1k: { mal: '1.3.2', deb: '1.4.2', pul: '1.5', bank: '2.2.1.1', budce: '2.2.1.3', kred: '2.2.1.5', menfeet: '2.1.2' },
    e1esas: '1 1.1 1.3 1.3.2 1.4 1.4.2 1.5 2 2.1 2.1.1 2.1.2 2.2 2.2.1 2.2.1.1 2.2.1.3 2.2.1.5 2.2.3', obyNo: 4 } };
const beyanAna = k => k.includes('.') ? k.slice(0, k.lastIndexOf('.')) : null;
// Sətirlər üzrə hesab: a — avtomatik/əl ilə, e — əl ilə, i — o cümlədən, c — alt sətirlərin cəmi, f — düstur, r — dərəcə
function beyanCalc(list, pfx, auto, formul, L, O, ext, kod) {
  const M = new Map(list.filter(x => x[2]).map(x => [x[0], x[2]])), memo = new Map();
  const usaq = k => list.filter(x => x[2] && x[2] !== 'i' && beyanAna(x[0]) === k).map(x => x[0]);
  const top = (a, b) => list.filter(x => x[2] && x[2] !== 'i' && !x[0].includes('.') && +x[0] >= a && +x[0] <= b).map(x => x[0]);
  const el = k => O[pfx + k] != null && O[pfx + k] !== '' ? num(O[pfx + k]) : null;
  const avto = k => { const au = auto[k]; return au == null ? 0 : typeof au === 'function' ? num(au(ext)) : num(L[au]); };
  const H = { S2: l => r2(l.reduce((t, k) => t + g(k), 0)), top };
  function g(k) {
    if (kod && kod[k]) k = kod[k];
    if (memo.has(k)) return memo.get(k);
    memo.set(k, 0); const n = M.get(k); let v = 0;
    if (n === 'a') v = el(k) ?? avto(k);
    else if (n === 'e' || n === 'i') v = el(k) ?? 0;
    else if (n === 'r') v = 20;
    else if (n === 'c') v = H.S2(usaq(k));
    else if (n === 'f') v = formul[k](g, H);
    memo.set(k, v); return v;
  }
  g.avto = avto;
  return g;
}
// Əlavə 1: hər sətir — əvvəlinə (a), daxil olub (d), təqdim (t), silinib (s), ləğv (l), sonuna (son)
const E1_SUT = ['a', 'd', 't', 's', 'l'];
function beyanE1(list, O, AU) {
  const M = new Map(list.map(x => [x[0], x[2]])), plug = (list.find(x => x[2] === 'p') || [])[0];
  const usaq = k => list.filter(x => x[2] !== 'i' && beyanAna(x[0]) === k).map(x => x[0]);
  let P = null, memo = new Map();
  const leaf = k => { const o = {}; E1_SUT.forEach(c => { const v = O[`e1:${k}:${c}`]; o[c] = v != null && v !== '' ? num(v) : num((AU[k] || {})[c]); });
    o.son = r2(o.a + o.d - o.t - o.s - o.l); return o; };
  const v = k => {
    if (memo.has(k)) return memo.get(k);
    let o; const n = M.get(k);
    if (n === 'p') o = P || { a: 0, d: 0, t: 0, s: 0, l: 0, son: 0 };
    else if (n === 'c') { o = { a: 0, d: 0, t: 0, s: 0, l: 0, son: 0 }; usaq(k).forEach(u => { const x = v(u); ['son', ...E1_SUT].forEach(c => { o[c] = r2(o[c] + x[c]); }); }); }
    else o = leaf(k);
    memo.set(k, o); return o;
  };
  if (plug) { const a1 = v('1'), a2 = v('2'), pa = r2(a1.a - a2.a), ps = r2(a1.son - a2.son);
    P = { a: pa, son: ps, d: Math.max(0, r2(ps - pa)), t: Math.max(0, r2(pa - ps)), s: 0, l: 0 }; memo = new Map(); }
  return v;
}
async function pageBeyan(params) {
  const il = +(params.get('il') || new Date().getFullYear() - 1), w = canWrite();
  const { A, setir, MQ, evvel } = await mzMelumat(il), fs = fsMi(A), C = BEYAN_CFG[fs ? 'g' : 'm'];
  const basliq = fs ? 'Gəlir vergisinin bəyannaməsi' : 'Mənfəət vergisinin bəyannaməsi';
  shell('beyan', basliq, String(il), `<select class="in" id="bil" style="width:auto">${[0, 1, 2, 3].map(i => new Date().getFullYear() - i).map(y => `<option ${y === il ? 'selected' : ''}>${y}</option>`).join('')}</select>
    <button class="btn primary" id="bpdf">${ico('print')}PDF</button>`);
  $('#bil').onchange = e => { location.hash = '#/beyan?il=' + e.target.value; };
  const a = `${il}-01-01`, b = `${il}-12-31`;
  const KN = new Map((await all(() => sb.from('kontragentler').select('voen,nov').order('id'))).map(k => [k.voen, k.nov]));
  const [qm, eh, be, bh, qAll, oAll] = await Promise.all([
    all(() => sb.from('qaimeler').select('istiqamet,tarix,esas,edv,edvsiz,voen,nov,kontragent,qeyd,qaytarma').eq('ilkin', false).gte('tarix', a).lte('tarix', b).order('id')),
    all(() => sb.from('emek_haqqi').select('hesablanan,dsmf_isveren,issizlik_isveren,tibbi_isveren').gte('ay', a).lte('ay', b).order('id')),
    all(() => sb.from('bank_emeliyyatlari').select('hesab_id,tarix,nov,mebleg,kateqoriya').lte('tarix', b).order('id')),
    bankHesablari(),
    all(() => sb.from('qaimeler').select('id,istiqamet,tarix,esas,edv,edvsiz,voen').lte('tarix', b).order('id')),
    all(() => sb.from('v_qaime_odenisleri').select('qaime_id,istiqamet,tarix,mebleg,hesab_id').lte('tarix', b).order('id'))]);
  const dey = x => num(x.esas) + num(x.edvsiz), tam = x => num(x.esas) + num(x.edv) + num(x.edvsiz), S_ = (l, f) => r2(l.reduce((t, x) => t + f(x), 0));
  // gələn xidmət qaimələri — kontragent üzrə, xərc maddəsinə görə
  const XM = (() => { try { return JSON.parse(A.xerc_madde || '{}'); } catch (_) { return {}; } })();
  const xid = new Map();
  qm.filter(x => x.istiqamet === 'gelen' && !x.qaytarma).forEach(x => { const k = KN.get(x.voen), nv = x.nov || (k && k !== 'qarisiq' ? k : novAvto(x.kontragent, x.qeyd));
    if (nv !== 'xidmet') return; const key = x.voen || x.kontragent || '—'; const o = xid.get(key) || { voen: x.voen, ad: x.kontragent || x.voen, m: 0 }; o.m += dey(x); xid.set(key, o); });
  const XL = [...xid.values()].map(o => ({ ...o, m: r2(o.m), kod: XM[o.voen] || xercTexmin(o.ad), texmin: !XM[o.voen] })).sort((p, q_) => q_.m - p.m);
  const ilde = x => x.tarix >= a, bkat = k => S_(be.filter(x => ilde(x) && x.nov === 'Məxaric' && x.kateqoriya === k), x => num(x.mebleg));
  const satisPer = r2(setir.reduce((t, x) => t + num(A['mdss_gelir_' + x.f.slice(0, 7)]) * 100 / 118 + num(A['satis_azad_' + x.f.slice(0, 7)]), 0));
  const ged = qm.filter(x => x.istiqamet === 'geden' && !x.qaytarma);
  const L = { '1200.1.1': satisPer, '1200.1.2': S_(ged.filter(x => x.nov !== 'xidmet'), dey), '1200.2': S_(ged.filter(x => x.nov === 'xidmet'), dey),
    '1222': S_(be.filter(x => ilde(x) && x.nov === 'Mədaxil' && x.kateqoriya === 'Digər gəlir'), x => num(x.mebleg)),
    '1226.1': S_(eh, x => num(x.hesablanan)), '1226.2': S_(eh, x => num(x.dsmf_isveren) + num(x.issizlik_isveren) + num(x.tibbi_isveren)),
    '1226.4': MQ.maya, '1226.5.1.2': r2(num(A.icare_aylik) * 12), '1227': bkat('Kredit faizi') };
  BEYAN_XERC.forEach(([k]) => { L[k] = r2((L[k] || 0) + S_(XL.filter(x => x.kod === k), x => x.m)); });
  { const EV = await EVDB.hamisi().catch(() => []); EV_QRUP.forEach(([g, , , kod]) => { L[kod] = r2(EV.filter(v => v.qrup === g).reduce((t, v) => t + evIl(v, il).amort, 0)); });
    const sat = EV.filter(v => v.cixis && +v.cixis.slice(0, 4) === il && num(v.satis) > 0);
    L['1231.9'] = r2(sat.reduce((t, v) => t + evIl(v, il).cixan, 0)); L['1201'] = r2(sat.reduce((t, v) => t + num(v.satis), 0)); }
  L['1226.13'] = r2(L['1226.13'] + bkat('Bank xərci')); L['1236'] = r2(L['1236'] + bkat('Digər xərc') + S_(setir, x => x.gomr));
  const MENBE = { '1200.1.1': 'Aylıq satış (ƏDV-siz)', '1200.1.2': 'gedən qaimələr', '1200.2': 'gedən qaimələr (xidmət)', '1222': 'bank: Digər gəlir', '1226.1': 'Əmək haqqı cədvəli',
    '1226.2': 'işəgötürənin DSMF, işsizlik, tibbi', '1226.4': `mal qalığı: ${fmt(num(evvel), 2)} + ${fmt(MQ.alis, 2)} − ${fmt(MQ.son, 2)}`, '1226.5.1.2': 'Ayarlar: aylıq icarə × 12',
    '1227': 'bank: Kredit faizi', '1226.13': 'xidmət qaimələri + bank xərci', '1236': 'xidmət qaimələri, bank: Digər xərc, gömrük', '1232': 'xidmət qaimələri (təmir)', '1233': 'xidmət qaimələri (nəqliyyat)',
    '1234': 'xidmət qaimələri (sığorta)', '1231.1': 'Əsas vəsaitlər', '1231.2': 'Əsas vəsaitlər', '1231.3': 'Əsas vəsaitlər', '1231.4': 'Əsas vəsaitlər', '1231.5': 'Əsas vəsaitlər',
    '1231.6.1': 'Əsas vəsaitlər', '1231.6.2': 'Əsas vəsaitlər', '1231.7': 'Əsas vəsaitlər', '1231.10': 'Əsas vəsaitlər', '1231.9': 'Əsas vəsaitlər (satılanlar)', '1201': 'Əsas vəsaitlər (satış)' };
  ['1226.5.1.1', '1226.7', '1226.8', '1226.9', '1226.10', '1226.11', '1226.12', '1226.14', '1226.15'].forEach(k => { MENBE[k] = MENBE[k] || 'xidmət qaimələri'; });
  const menbe = k => { const au = C.auto[k]; return typeof au === 'function' ? ({ '1224.8': 'Əlavə 3, sətir 28', '1242': 'Əlavə 3, sətir 34', '219.4': 'Əlavə 5, sətir 29', '238': 'Əlavə 5, sətir 41',
    '225': 'Əlavə 3 (aşağıda)', '244.2': 'Əlavə 7 (aşağıda)' })[k] || '' : MENBE[au] || ''; };
  const O = (() => { try { return JSON.parse(A['beyan_' + il] || '{}'); } catch (_) { return {}; } })();
  // Əlavə 1 üçün qalıqlar və dövriyyələr
  const qIst = new Map(qAll.map(x => [x.id, x.istiqamet]));
  const borc = (ist, d) => { const M = new Map(); qAll.filter(x => x.istiqamet === ist && x.tarix <= d).forEach(x => M.set(x.voen || x.id, (M.get(x.voen || x.id) || 0) + tam(x)));
    const vq = new Map(qAll.map(x => [x.id, x.voen || x.id])); oAll.filter(o => o.istiqamet === ist && o.tarix <= d).forEach(o => { const k = vq.get(o.qaime_id); M.set(k, (M.get(k) || 0) - num(o.mebleg)); });
    return r2([...M.values()].filter(v => v > 0.004).reduce((t, v) => t + v, 0)); };
  const hes = bh.filter(h => h.valyuta === 'AZN' && !h.edv_depozit), hesId = new Set(hes.map(h => h.id));
  const pul = d => r2(hes.reduce((t, h) => t + num(h.ilkin_qaliq), 0) + S_(be.filter(x => hesId.has(x.hesab_id) && x.tarix <= d), x => x.nov === 'Mədaxil' ? num(x.mebleg) : -num(x.mebleg))
    + S_(oAll.filter(o => hesId.has(o.hesab_id) && o.tarix <= d), o => qIst.get(o.qaime_id) === 'geden' ? num(o.mebleg) : -num(o.mebleg)));
  const pulD = r2(S_(be.filter(x => hesId.has(x.hesab_id) && ilde(x) && x.nov === 'Mədaxil'), x => num(x.mebleg)) + S_(oAll.filter(o => hesId.has(o.hesab_id) && ilde(o) && qIst.get(o.qaime_id) === 'geden'), o => num(o.mebleg)));
  const kec = `${il - 1}-12-31`, kr = be.filter(x => x.kateqoriya === 'Kredit / borc');
  const axin = (a0, d, s) => ({ a: a0, d, t: r2(a0 + d - s) });
  const Q = { mal: { a: num(evvel), d: MQ.alis, t: MQ.maya }, pul: axin(pul(kec), pulD, pul(b)),
    deb: axin(borc('geden', kec), S_(qm.filter(x => x.istiqamet === 'geden'), tam), borc('geden', b)),
    kred: axin(borc('gelen', kec), S_(qm.filter(x => x.istiqamet === 'gelen'), tam), borc('gelen', b)),
    bank: { a: S_(kr.filter(x => x.tarix <= kec), x => x.nov === 'Mədaxil' ? num(x.mebleg) : -num(x.mebleg)), d: S_(kr.filter(x => ilde(x) && x.nov === 'Mədaxil'), x => num(x.mebleg)),
      t: S_(kr.filter(x => ilde(x) && x.nov === 'Məxaric'), x => num(x.mebleg)) } };
  const E1MENBE = { mal: 'mal qalığı (Mənfəət / Zərər)', pul: 'bank və kassa', deb: 'gedən qaimələr və ödənişlər', kred: 'gələn qaimələr və ödənişlər', bank: 'bank: Kredit / borc',
    budce: 'ödənilməli vergi', menfeet: 'ilin xalis mənfəəti' };
  const e1Menbe = Object.fromEntries(Object.entries(C.e1k).map(([k, kod]) => [kod, E1MENBE[k]]));
  const inp = (key, ph, wd = 150) => `<input class="in" data-bk="${key}" value="${O[key] != null && O[key] !== '' ? esc(O[key]) : ''}" placeholder="${ph}" style="text-align:right;padding:4px 8px;width:${wd}px${O[key] != null && O[key] !== '' ? ';border-color:#c96a0c' : ''}">`;
  const ciz = () => {
    const ext = { O }, g = beyanCalc(C.list, C.pfx, C.auto, C.formul, L, O, ext, C.kod), gz = beyanCalc(C.guz.list, C.guz.pfx, C.guz.auto, C.guz.formul, L, O, ext);
    ext.main = g; ext.guz = gz;
    const vergi = g('1250'), np = r2(g('1225') - g('1240') - vergi), k1 = C.e1k;
    const AU = { [k1.mal]: Q.mal, [k1.pul]: Q.pul, [k1.deb]: Q.deb, [k1.kred]: Q.kred, [k1.bank]: Q.bank, [k1.budce]: { d: vergi } };
    if (k1.menfeet) AU[k1.menfeet] = { d: Math.max(0, np), s: Math.max(0, -np) };
    const e1 = beyanE1(C.e1, O, AU);
    let hamisi = false; try { hamisi = localStorage.getItem('beyan_hamisi') === '1'; } catch (_) {}
    const esas = new Set(C.esas.split(' ')), e1esas = new Set(C.e1esas.split(' '));
    const doldu = key => O[key] != null && O[key] !== '';
    let gizliSay = 0;
    // bəyannamə və güzəşt əlavəsi sətirləri — eyni cədvəl
    const setirler = (list, pfx, gg, es) => list.map(([k, ad, n]) => {
      if (!n) return `<tr class="bh"><td colspan="4">${ad}</td></tr>`;
      const key = pfx + k, gor = hamisi || es(k) || doldu(key) || gg(k) !== 0;
      if (!gor) { gizliSay++; return ''; }
      const hes_ = 'cfr'.includes(n), avt = n === 'a' ? gg.avto(k) : 0;
      return `<tr class="${hes_ ? 'cem' : ''}"><td class="muted">${k}</td><td style="padding-left:${10 + (k.split('.').length - 1) * 16}px">${ad}</td>
        <td class="n">${hes_ || !w ? `<b>${n === 'r' ? gg(k) : fmt(gg(k), 2)}</b>` : inp(key, fmt(avt, 2))}</td>
        <td class="hide-m muted" style="font-size:12px">${n === 'e' ? 'əl ilə' : n === 'i' ? 'o cümlədən (cəmə düşmür)' : n !== 'a' ? '' : doldu(key) ? `əl ilə dəyişib · avtomatik ${fmt(avt, 2)} <a href="#" data-bsif="${key}">qaytar</a>` : (pfx === C.guz.pfx ? (O.mikro === '1' ? 'mikro: 75%' : 'mikro deyil') : menbe(k))}</td></tr>`; }).join('');
    const esG = k => esas.has(k), esZ = k => C.guz.list.some(x => x[0] === k && x[2] === 'f') || k === C.guz.mikro;
    const anaCed = setirler(C.list, C.pfx, g, esG), guzCed = setirler(C.guz.list, C.guz.pfx, gz, esZ);
    const e1Ced = C.e1.map(([k, ad, n]) => {
      const x = e1(k), sifir = ['son', ...E1_SUT].every(c => !x[c]), elle = E1_SUT.some(c => doldu(`e1:${k}:${c}`));
      if (!hamisi && !e1esas.has(k) && sifir && !elle) { gizliSay++; return ''; }
      const hes_ = n === 'c' || n === 'p', au = AU[k] || {};
      const xana = c => hes_ || !w ? (hes_ ? `<b>${fmt(x[c], 2)}</b>` : fmt(x[c], 2)) : inp(`e1:${k}:${c}`, fmt(num(au[c]), 2), 105);
      return `<tr class="${hes_ ? 'cem' : ''}"><td class="muted">${k}</td><td style="padding-left:${10 + (k.split('.').length - 1) * 14}px;min-width:220px">${ad}${n === 'p' ? '<div class="cell-sub">balansı bağlayan qalıq</div>' : e1Menbe[k] ? `<div class="cell-sub">${e1Menbe[k]}</div>` : n === 'i' ? '<div class="cell-sub">o cümlədən</div>' : ''}</td>
        ${E1_SUT.map(c => `<td class="n">${xana(c)}</td>`).join('')}<td class="n"><b>${fmt(x.son, 2)}</b></td></tr>`; }).join('');
    const oby = Array.isArray(O.obyekt) ? O.obyekt : [], xb = Array.isArray(O.xbank) ? O.xbank : [];
    const sirali = (arr, sah, ad) => `<table class="t" data-flt="0"><thead><tr>${sah.map(s => `<th>${s[1]}</th>`).join('')}${w ? '<th></th>' : ''}</tr></thead><tbody>
      ${arr.map((r, i) => `<tr>${sah.map(s => `<td>${w ? `<input class="in" data-sl="${ad}:${i}:${s[0]}" value="${esc(r[s[0]] || '')}" style="padding:4px 8px${s[2] ? ';text-align:right;width:130px' : ''}">` : esc(r[s[0]] || '')}</td>`).join('')}
        ${w ? `<td style="width:40px"><button class="btn sm" data-slsil="${ad}:${i}" title="Sil">✕</button></td>` : ''}</tr>`).join('') || `<tr><td colspan="${sah.length + 1}" class="muted">Yoxdur</td></tr>`}</tbody></table>
      ${w ? `<button class="btn sm" data-slyeni="${ad}" style="margin-top:8px">+ Sətir</button>` : ''}`;
    const OBY = [['ad', 'Obyektin adı və ünvanı'], ['deyer', 'Təqdim edilmiş malların (işlərin, xidmətlərin) dəyəri', 1], ['hasilat', 'Əldə edilmiş hasilat', 1]];
    const XB = [['bank', 'Bankın adı'], ['olke', 'Ölkə'], ['hesab', 'Hesab nömrəsi'], ['valyuta', 'Valyuta']];
    $('#page').innerHTML = `
      <div style="display:flex;justify-content:flex-end;margin-bottom:10px"><button class="btn" id="bham">${hamisi ? 'Yalnız əsas və dolu sətirlər' : 'Bütün sətirlər'}</button></div>
      <div class="grid kpis">
        <div class="card kpi"><div class="lbl">Ümumi gəlir (${C.kod['1225'] || '1225'})</div><div class="val">${man(g('1225'))}</div></div>
        <div class="card kpi"><div class="lbl">Çıxılan xərclər (${C.kod['1240'] || '1240'})</div><div class="val">${man(g('1240'))}</div></div>
        <div class="card kpi"><div class="lbl">${g('1243') > 0 ? `Zərər (${C.kod['1243'] || '1243'})` : `Vergiyə cəlb olunan ${fs ? 'gəlir' : 'mənfəət'} (${C.kod['1245'] || '1245'})`}</div><div class="val ${g('1243') > 0 ? 'neg' : ''}">${man(g('1243') > 0 ? g('1243') : g('1245'))}</div></div>
        <div class="card kpi"><div class="lbl">Ödənilməli vergi (${C.kod['1250'] || '1250'})</div><div class="val">${man(vergi)}</div><div class="cmp">son tarix 31.03.${il + 1}</div></div></div>
      <div class="tbl-wrap" style="margin-top:16px"><table class="t beyan" data-flt="0"><thead><tr><th style="width:90px">Sətir</th><th>Göstərici</th><th class="n" style="width:170px">Məbləğ, ₼</th><th class="hide-m">Mənbə</th></tr></thead><tbody>
        ${anaCed}</tbody></table></div>
      ${XL.length ? `<div class="card" style="margin-top:16px;padding:16px 18px"><h3 style="margin:0 0 4px">Xidmət xərclərinin maddələri</h3>
        <p class="muted" style="font-size:12.5px;margin:0 0 10px">Gələn xidmət qaimələri kontragent üzrə bəyannamənin sətirlərinə bölünür. Proqram adına görə təxmin edir — yoxlayın, lazım olsa dəyişin.</p>
        <table class="t" data-flt="0"><tbody>${XL.map((x, i) => `<tr><td>${esc(qisaAd(x.ad))}<div class="cell-sub">${esc(x.voen || '')}</div></td><td class="n">${fmt(x.m, 2)}</td>
          <td style="width:280px">${w ? `<select class="in" data-xm="${i}" style="padding:4px 8px">${BEYAN_XERC.map(([kk, t]) => `<option value="${kk}" ${x.kod === kk ? 'selected' : ''}>${(Object.entries(C.auto).find(z => z[1] === kk) || [kk])[0]} — ${t}</option>`).join('')}</select>` : x.kod}${x.texmin ? '<div class="cell-sub">təxmini</div>' : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <div class="card" style="margin-top:16px;padding:16px 18px"><h3 style="margin:0 0 4px">Əlavə № 1 — aktivlər, öhdəliklər və kapital</h3>
        <p class="muted" style="font-size:12.5px;margin:0 0 10px">Mal, pul, debitor və kreditor borcları, bank kreditləri və büdcəyə vergi borcu proqramdan dolur; əsas vəsaitləri, kapitalı və digər sətirləri yazın. Sonuna qalıq özü hesablanır. "Digər öhdəliklər" balansı bağlayan qalıqdır.</p>
        <div style="overflow-x:auto"><table class="t beyan" data-flt="0"><thead><tr><th>Sətir</th><th>Göstərici</th><th class="n">İlin əvvəlinə</th><th class="n">Daxil olub</th><th class="n">Təqdim edilib</th><th class="n">Silinib</th><th class="n">Ləğv edilib</th><th class="n">İlin sonuna</th></tr></thead><tbody>
          ${e1Ced}</tbody></table></div></div>
      <div class="card" style="margin-top:16px;padding:16px 18px"><h3 style="margin:0 0 4px">Əlavə № ${C.guz.no} — azadolmalar və güzəştlər</h3>
        <p class="muted" style="font-size:12.5px;margin:0 0 10px">Cəmlər bəyannaməyə özü keçir (${fs ? '1224.8 və 1242' : '219.4 və 238'}).</p>
        <label style="display:flex;gap:8px;align-items:center;margin:0 0 10px;font-size:13.5px"><input type="checkbox" id="bmikro" ${O.mikro === '1' ? 'checked' : ''} ${w ? '' : 'disabled'}>
          ${fs ? 'Mikro sahibkarlıq subyektiyəm — gəlirin 75%-i vergidən azaddır (VM 102.1.30)' : 'Mikro sahibkarlıq subyektiyik: orta aylıq işçi sayı azı 3, DSMF borcu yoxdur — mənfəətin 75%-i vergidən azaddır (VM 106.1.20)'}</label>
        <table class="t beyan" data-flt="0"><thead><tr><th style="width:60px">Sətir</th><th>Göstərici</th><th class="n" style="width:170px">Məbləğ, ₼</th><th class="hide-m">Mənbə</th></tr></thead><tbody>${guzCed}</tbody></table></div>
      <div class="card" style="margin-top:16px;padding:16px 18px"><h3 style="margin:0 0 4px">Əlavə № ${C.obyNo} — obyektlər</h3>
        <p class="muted" style="font-size:12.5px;margin:0 0 10px">Fəaliyyət göstərdiyiniz obyektlər (mağaza, anbar, sex). Yoxdursa, boş qalır.</p>${sirali(oby, OBY, 'obyekt')}</div>
      ${fs ? '' : `<div class="card" style="margin-top:16px;padding:16px 18px"><h3 style="margin:0 0 10px">Digər əlavələr</h3>
        <div class="row3"><div class="field"><label class="f">Əlavə № 3 — cəmi ümidsiz borc (→ 225)</label>${inp('m3_1', '0,00', 160)}</div>
          <div class="field"><label class="f">Əlavə № 7 — xaricdə ödənilmiş vergi (→ 244.2)</label>${inp('m7_1', '0,00', 160)}</div>
          <div class="field"><label class="f">Əlavə № 7 — xaricdə əldə edilmiş gəlir / xərc</label><div style="display:flex;gap:6px">${inp('m7_2', 'gəlir', 110)}${inp('m7_3', 'xərc', 110)}</div></div></div>
        <h4 style="margin:14px 0 6px">Əlavə № 2 — xaricdə olan bank hesabları</h4>${sirali(xb, XB, 'xbank')}</div>`}
      <p class="muted" style="font-size:12.5px">Bu hesabat bəyannamənin hazırlanması üçündür; göstəricilər e-taxes.gov.az portalının "E-bəyannamə" bölməsindəki formaya köçürülür. Mal xərci kimi alış yox, satılmış malın dəyəri çıxılır (<a href="#/mz?il=${il}">Mənfəət / Zərər → Mal qalığı</a>).</p>`;
    if (!hamisi && gizliSay) $('#bham').textContent = `Bütün sətirlər (${gizliSay} gizli)`;
    const yaz = async () => { try { await ayarYaz(A, 'beyan_' + il, JSON.stringify(O)); S.cache.ayar = null; ciz(); } catch (er) { fail(er); } };
    $$('[data-bk]').forEach(el => el.onchange = () => {
      const v = el.value.trim().replace(/\s/g, '').replace(',', '.'); if (v && isNaN(+v)) return toast('Rəqəm yazın');
      if (v) O[el.dataset.bk] = v; else delete O[el.dataset.bk]; yaz(); });
    $$('[data-sl]').forEach(el => el.onchange = () => { const [ad, i, s] = el.dataset.sl.split(':'); O[ad][+i][s] = el.value.trim(); yaz(); });
    $$('[data-slyeni]').forEach(el => el.onclick = () => { const ad = el.dataset.slyeni; O[ad] = Array.isArray(O[ad]) ? O[ad] : []; O[ad].push({}); yaz(); });
    $$('[data-slsil]').forEach(el => el.onclick = () => { const [ad, i] = el.dataset.slsil.split(':'); O[ad].splice(+i, 1); yaz(); });
    $('#bmikro').onchange = e => { if (e.target.checked) O.mikro = '1'; else delete O.mikro; yaz(); };
    $('#bham').onclick = () => { try { localStorage.setItem('beyan_hamisi', hamisi ? '0' : '1'); } catch (_) {} ciz(); };
    $$('[data-bsif]').forEach(x => x.onclick = e => { e.preventDefault(); delete O[x.dataset.bsif]; yaz(); });
    $$('[data-xm]').forEach(sel => sel.onchange = async () => {
      const x = XL[+sel.dataset.xm]; if (!x.voen) return toast('VÖEN-siz kontragentin maddəsini saxlamaq olmur');
      XM[x.voen] = sel.value; try { await ayarYaz(A, 'xerc_madde', JSON.stringify(XM)); S.cache.ayar = null; route(); } catch (er) { fail(er); } });
    $('#bpdf').onclick = () => beyanPdf({ A, il, fs, C, basliq, g, gz, e1, oby, xb, O });
  };
  ciz();
}
// Bəyannamə — rəsmi formaya bənzər çap (çap pəncərəsində "PDF kimi saxla")
function beyanPdf({ A, il, fs, C, basliq, g, gz, e1, oby, xb, O }) {
  const w = window.open('', '_blank'); if (!w) return toast('Brauzer yeni pəncərənin açılmasına icazə vermir. Brauzer ayarlarında bu sayt üçün icazə verin', 5000);
  const f = n => fmt(n, 2), ad = A.firma_adi || S.magaza.ad, el = basliq.replace('bəyannaməsi', 'bəyannaməsinə');
  const sut = fs ? 'Sahibkarlıq fəaliyyəti üzrə, məbləğ manatla' : 'Məbləğ, manatla';
  const set = (list, gg) => list.map(([k, t, n]) => !n ? `</tbody></table><div class="hs">${t}</div><table><thead><tr><th>Göstəricilər</th><th class="m">${sut}</th></tr></thead><tbody>`
    : `<tr class="${'cfr'.includes(n) && !k.includes('.') ? 'b' : ''}"><td>${k}. ${esc(t)}</td><td class="m">${gg(k) ? (n === 'r' ? gg(k) : f(gg(k))) : ''}</td></tr>`).join('');
  const bas = no => `<div class="pb"></div><h1 style="font-size:18px">${el} Əlavə № ${no}</h1>
    <table class="info"><tr><td>VÖEN</td><td>${esc(A.firma_voen || '')}</td></tr><tr><td>Vergi dövrü</td><td>${il}</td></tr></table>`;
  const e1s = C.e1.map(([k, t, n]) => { const x = e1(k); return `<tr class="${n === 'c' && !k.includes('.') ? 'b' : ''}"><td>${k}. ${esc(t)}</td><td class="m">${f(x.a)}</td><td class="m">${x.d ? f(x.d) : ''}</td>
    <td class="tq">təqdim edilmişdir <span>${x.t ? f(x.t) : ''}</span><br>silinmişdir <span>${x.s ? f(x.s) : ''}</span><br>ləğv edilmişdir <span>${x.l ? f(x.l) : ''}</span></td><td class="m">${f(x.son)}</td></tr>`; }).join('');
  const guzVar = C.guz.list.some(([k, , n]) => n && n !== 'f' && gz(k));
  const cedvel = (arr, sah) => `<table><thead><tr>${sah.map(s => `<th>${s[1]}</th>`).join('')}</tr></thead><tbody>${arr.map(r => `<tr>${sah.map(s => `<td class="${s[2] ? 'm' : ''}">${esc(r[s[0]] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(ad)} — ${basliq} ${il}</title><style>
    body{font:12px/1.4 "Times New Roman",serif;color:#000;margin:28px}h1{text-align:center;font-size:22px;margin:0 0 18px}
    .bl{border:1px solid #000;background:#eee;text-align:center;font-weight:700;font-size:15px;padding:4px;margin:16px 0 8px}.hs{border:1px solid #000;background:#eee;text-align:center;font-weight:700;padding:3px;margin:14px 0 6px}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #000;padding:3px 6px;vertical-align:top}th{font-size:11px}.m{width:120px;text-align:right;white-space:nowrap}
    td.tq{width:190px;font-size:11px;line-height:1.5}td.tq span{float:right}
    tr.b td{font-weight:700}.info td{border:0;padding:2px 6px}.info td:first-child{font-weight:700;width:260px}.qeyd{margin-top:24px;font-size:11px;color:#444}
    @page{size:A4;margin:14mm}.pb{page-break-before:always}</style></head><body>
    <h1>${basliq}</h1>
    <div class="bl">Bölmə 1. Vergi ödəyicisi haqqında ümumi məlumat</div>
    <table class="info"><tr><td>Vergi dövrü</td><td>${il}</td></tr><tr><td>VÖEN</td><td>${esc(A.firma_voen || '')}</td></tr><tr><td>Vergi ödəyicisinin adı</td><td>${esc(ad)}</td></tr>
      ${A.firma_unvan ? `<tr><td>Ünvan</td><td>${esc(A.firma_unvan)}</td></tr>` : ''}<tr><td>Uçot metodu</td><td>hesablama metodu</td></tr></table>
    <div class="bl">Bölmə 2. Verginin hesablanması</div><table><tbody>${set(C.list, g)}</tbody></table>
    ${bas(1)}<div class="bl">Bölmə 2. Vergi uçotunun məqsədləri üçün aktivlər, öhdəliklər və kapitallar barədə məlumat</div>
    <table><thead><tr><th>Göstəricilər</th><th class="m">Hesabat dövrünün əvvəlinə, manatla</th><th class="m">Dövr ərzində daxil olmuşdur, manatla</th><th>Təqdim edilmişdir, silinmiş, ləğv edilmişdir, manatla</th><th class="m">Hesabat dövrünün sonuna, manatla</th></tr></thead><tbody>${e1s}</tbody></table>
    ${!fs && xb.length ? `${bas(2)}<div class="bl">Bölmə 2. Vergi ödəyicisinin xaricdə olan bank hesabları barədə məlumat</div>${cedvel(xb, [['bank', 'Bankın adı'], ['olke', 'Ölkə'], ['hesab', 'Hesab nömrəsi'], ['valyuta', 'Valyuta']])}` : ''}
    ${!fs && num(O.m3_1) ? `${bas(3)}<div class="bl">Bölmə 2. Vergi ödəyicisinin ümidsiz borcları barədə məlumat</div><table><tr class="b"><td>CƏMİ ÜMİDSİZ BORC MƏBLƏĞİ</td><td class="m">${f(num(O.m3_1))}</td></tr></table>` : ''}
    ${oby.length ? `${bas(C.obyNo)}<div class="bl">Bölmə 2. Obyektlər barədə məlumat</div>${cedvel(oby, [['ad', 'Obyektin adı və ünvanı'], ['deyer', 'Təqdim edilmiş malların (işlərin, xidmətlərin) dəyəri', 1], ['hasilat', 'Əldə edilmiş hasilat', 1]])}` : ''}
    ${guzVar ? `${bas(C.guz.no)}<div class="bl">Bölmə 2. Azadolmalar və güzəştlər barədə məlumat</div><table><tbody>${set(C.guz.list, gz)}</tbody></table>` : ''}
    ${!fs && (num(O.m7_1) || num(O.m7_2) || num(O.m7_3)) ? `${bas(7)}<div class="bl">Bölmə 2. Xarici ölkələrdə əldə edilmiş gəlirlər üzrə ödənilmiş və nəzərə alınan vergi</div>
      <table><tr><td>Cəmi vergi məbləği</td><td class="m">${f(num(O.m7_1))}</td><td>Cəmi gəlir məbləği</td><td class="m">${f(num(O.m7_2))}</td><td>Cəmi xərc məbləği</td><td class="m">${f(num(O.m7_3))}</td></tr></table>` : ''}
    <p class="qeyd">${esc(CFG.FIRMA_ADI)} proqramında hazırlanıb, ${fd(today())}. Hazırlıq sənədidir: rəsmi bəyannamə e-taxes.gov.az portalında təqdim edilir.</p>
    <script>onload=()=>setTimeout(()=>print(),300)<\/script></body></html>`);
  w.document.close();
}

/* ---------- ƏDV bəyannaməsi (aylıq) ----------
   Sətirlər: [kod, ad, növ, sütunlar, dərəcə]. Sütunlar: t — təqdim edilmiş dəyər, d — daxil olmuş / dövriyyə, o — ödənilmiş, v — ƏDV.
   Növ: a — proqramdan dolur (əl ilə dəyişmək olar), e — əl ilə, i — o cümlədən (cəmə düşmür), c — alt sətirlərin cəmi, f — düstur. */
const EDV_ANA = [
  ['h1', 'Hissə 1 — Hesabat dövründəki dövriyyə üzrə əlavə dəyər vergisinin hesablanması', 'tdv'],
  ['301', 'ƏDV 18% dərəcə ilə cəlb olunan əməliyyatlar', 'c', 'tdv'], ['301-1', 'o cümlədən elektron ticarətdən', 'i', 'tdv'],
  ['301.1', 'Malların təqdim edilməsi, işlərin görülməsi, xidmətlərin göstərilməsi üzrə əməliyyatlar (Əlavə 3)', 'a', 'tdv'],
  ['301.2', 'Azərbaycan Respublikası ərazisində istehsal olunan kənd təsərrüfatı məhsullarının pərakəndə satışı üzrə əməliyyatlar', 'a', 'tdv'],
  ['301.2.1', 'Kənd təsərrüfatı məhsullarının pərakəndə satışı üzrə ƏDV-yə cəlb olunan ticarət əlavəsi', 'i', 'v'],
  ['302', 'ƏDV-yə sıfır dərəcə ilə cəlb olunan əməliyyatlar (Əlavə 4)', 'a', 'tdv', 0], ['302-1', 'o cümlədən elektron ticarətdən', 'i', 'tdv', 0],
  ['303', 'ƏDV-dən azad olunan əməliyyatlar (Əlavə 5)', 'a', 'tdv', 0], ['303-1', 'o cümlədən elektron ticarətdən', 'i', 'tdv', 0],
  ['304', 'ƏDV 20% dərəcə ilə tutulan əməliyyatlar', 'e', 'tdv', 0.2],
  ['305', 'Əməliyyatlar üzrə CƏMİ', 'f', 'tdv'], ['305.1', 'Pərakəndə ticarətdən', 'i', 'tdv'], ['305.2', 'Topdan ticarətdən', 'i', 'tdv'],
  ['305.3', 'Neft sektoruna təqdim edilmiş mal, iş və xidmətlər üzrə aparılan əməliyyatlar', 'i', 'tdv'],
  ['306', 'VM 169 — qeyri-rezidentin göstərdiyi xidmətlər və ya gördüyü işlər üzrə əməliyyatlar', 'c', 'tdv'],
  ['306.1', 'ƏDV-nin məqsədləri üçün qeydiyyata alınmayan qeyri-rezidentin göstərdiyi xidmətlər və ya gördüyü işlər üzrə əməliyyatlar', 'e', 'tdv'],
  ['306.2', 'Elektron ticarət qaydasında işlərin və xidmətlərin alıcısının ödənişi üzrə', 'e', 'tdv'],
  ['306.3', 'Azərbaycan Respublikasının hüdudlarından kənarda elektron qaydada təşkil olunan lotereyaların, yarışların və müsabiqələrin iştirakçısının ödənişi üzrə', 'e', 'tdv'],
  ['307', 'Təqdim edilmiş mallara (işlərə, xidmətlərə) görə əldə olunmuş məbləğ və alınmış avanslar', 'i', 'tdv', 0],
  ['h2', 'Hissə 2 — Hesabat dövründəki dövriyyə üzrə əvəzləşdirilən əlavə dəyər vergisinin hesablanması', 'dv'],
  ['308', 'VM 175.1 — alınmış elektron vergi hesab-fakturaları üzrə nağdsız qaydada ödənilmiş məbləğ', 'a', 'dv'],
  ['309', '01.01.2001-ci il tarixinə olan borcların nağdsız qaydada ödənilmiş məbləği (Əlavə 6)', 'a', 'dv', 0.2],
  ['310', 'İdxalda ƏDV-yə cəlb olunmuş mallara (işlərə, xidmətlərə) görə ödənilmiş məbləğ (Əlavə 1)', 'a', 'dv'],
  ['311', 'İdxalda ƏDV-dən azad olunan mallara (işlərə, xidmətlərə) görə ödənilmiş məbləğ', 'e', 'd'],
  ['312', 'VM 169 — qeyri-rezidentə ödənilmiş məbləğ (Əlavə 7)', 'a', 'dv'],
  ['313', 'VM 175.2 — əvəzləşdirilməsinə yol verilməyən əməliyyatlar', 'e', 'd'], ['314', 'VM 175.3 — əvəzləşdirilməsinə yol verilməyən əməliyyatlar', 'e', 'dv'],
  ['315', 'VM 175.4 — əvəzləşdirilməsinə yol verilməyən ƏDV məbləği', 'e', 'v'], ['316', 'ƏDV-yə sıfır (0) faiz dərəcəsi ilə ödənilmiş məbləğ', 'e', 'd'],
  ['317', 'Əməliyyatlar üzrə CƏMİ', 'f', 'dv'],
  ['h3', 'Hissə 3 — VM 163 üzrə dəqiqləşdirilən dövriyyə üzrə ƏDV-nin hesablanması', 'dov'],
  ['318', 'ƏDV-yə cəlb olunan əməliyyatlar üzrə ARTIRILAN dövriyyə', 'e', 'dov'], ['319', 'ƏDV-yə cəlb olunan əməliyyatlar üzrə CƏMİ AZALDILAN dövriyyə', 'c', 'dov'],
  ['319.1', 'ƏDV-yə cəlb olunan əməliyyatlar üzrə azaldılan dövriyyə', 'e', 'dov'], ['319.2', 'VM 165.5 — ƏDV-nin qaytarılması ilə bağlı NAĞD ödəmələr üzrə azaldılan dövriyyə', 'e', 'dov'],
  ['319.3', 'VM 165.5 — ƏDV-nin qaytarılması ilə bağlı NAĞDSIZ ödəmələr üzrə azaldılan dövriyyə', 'e', 'dov'],
  ['320', 'ƏDV-yə sıfır (0) faiz dərəcəsi ilə cəlb olunan əməliyyatlar üzrə ARTIRILAN dövriyyə', 'e', 'do'], ['321', 'ƏDV-yə sıfır (0) faiz dərəcəsi ilə cəlb olunan əməliyyatlar üzrə AZALDILAN dövriyyə', 'e', 'do'],
  ['322', 'ƏDV-dən azad olunan əməliyyatlar üzrə ARTIRILAN dövriyyə', 'e', 'do'], ['323', 'ƏDV-dən azad olunan əməliyyatlar üzrə AZALDILAN dövriyyə', 'e', 'do'],
  ['h4', 'Hissə 4 — Hesabat dövrü üzrə hesablaşmalar', 'v'], ['324', 'Büdcəyə ödənilməlidir', 'f', 'v'], ['325', 'Büdcədən qaytarılır', 'f', 'v']];
const EDV_E3 = [
  ['h1', 'Bölmə 2. Əlavə dəyər vergisi cəlb olunan dövriyyə barədə məlumat', 'td'],
  ['301', 'Təqdim edilmiş mallar (işlər, xidmətlər) üzrə ƏDV-yə cəlb olunan dövriyyələrin məbləği CƏMİ', 'c', 'td'],
  ['301.1', 'Malların təqdim edilməsindən gəlir', 'c', 'td'], ['301.1.1', 'Girov əmlakların (malların) təqdim edilməsi', 'e', 'td'], ['301.1.2', 'Əmək haqqının əvəzinə təqdim edilmiş mallar', 'e', 'td'],
  ['301.1.3', 'Agent vasitəsi ilə təqdim edilmiş mallar üzrə gəlirlər', 'e', 'td'], ['301.1.4', 'Müstəqil ƏDV ödəyicisi olan struktur bölmələri arasında təqdim edilmiş mallar', 'e', 'td'],
  ['301.1.5', 'Haqqı ödənilməklə və ya əvəzsiz qaydada öz işçilərinə və digər şəxslərə mal verilməsi', 'e', 'td'], ['301.1.6', 'Barter əməliyyatları üzrə malların təqdim edilməsi', 'e', 'td'],
  ['301.1.7', 'Digər malların təqdim edilməsi üzrə əməliyyatlar', 'a', 'td'], ['301.1.8', 'Təqdim ediləcək malların hesabına əvvəlcədən alınmış ödənişlər', 'e', 'td'],
  ['301.1.9', 'Daşınmaz əmlakın təqdim edilməsindən gəlirlər', 'e', 'td'],
  ['301.2', 'İşlərin görülməsi və xidmətlərin göstərilməsi üzrə əməliyyatlar', 'c', 'td'], ['301.2.1', 'Daşınan və daşınmaz əmlakın icarəyə verilməsindən gəlirlər', 'e', 'td'],
  ['301.2.2', 'Əmək haqqının əvəzinə işlərin görülməsi və xidmətlərin göstərilməsi üzrə əməliyyatlar', 'e', 'td'],
  ['301.2.3', 'Müstəqil ƏDV ödəyicisi olan struktur bölmələri arasında işlərin görülməsi və xidmətlərin göstərilməsi üzrə əməliyyatlar', 'e', 'td'],
  ['301.2.4', 'Əvəzsiz işlərin görülməsi və xidmətlərin göstərilməsi üzrə əməliyyatlar', 'e', 'td'], ['301.2.5', 'Barter əməliyyatları üzrə işlərin görülməsi və xidmətlərin göstərilməsi', 'e', 'td'],
  ['301.2.6', 'Sair işlərin görülməsi və xidmətlərin göstərilməsi üzrə əməliyyatlar', 'a', 'td'], ['301.2.7', 'Təqdim ediləcək işlərin və xidmətlərin hesabına əvvəlcədən alınmış ödənişlər', 'e', 'td'],
  ['301.3', 'VM 159.5 — qeyri-kommersiya məqsədləri üçün istifadə, fövqəladə hallardan başqa itmə, əskik gəlmə, xarab olma, tam amortizasiya olunmadan silinmə və ya oğurlanma', 'e', 'td'],
  ['301.4', 'VM 159.6 — ƏDV üzrə qeydiyyatı ləğv edilmə tarixinə olan mal qalığının məbləği', 'e', 'td'],
  ['301.5', 'VM 159.10 — ƏDV-dən azad edilən idxal mallarının Azərbaycan Respublikasının ərazisində təqdim edilməsi ilə əlaqədar vergi tutulan əməliyyatlar', 'e', 'td'],
  ['h2', 'Bölmə 3. Əlavə dəyər vergisi cəlb olunan əməliyyat sayılmayan dövriyyə barədə məlumat', 'd'],
  ['326', 'VM 159.2 — Azərbaycan Respublikasının hüdudlarından kənarda malların təqdim edilməsi, xidmətlərin göstərilməsi və işlər görülməsi üzrə əməliyyatlar', 'i', 'd'],
  ['327', 'VM 159.5 — fövqəladə hallarda malların itməsi, əskik gəlməsi, xarab olması, tam amortizasiya olunmadan silinməsi və ya oğurlanması üzrə məbləğ', 'i', 'd'],
  ['328', 'VM 159.7 — əməliyyatlar', 'i', 'd'], ['329', 'VM 160 — müəssisənin təqdim edilməsi', 'i', 'd'],
  ['330', 'Müstəqil sahibkarlıq fəaliyyəti çərçivəsində malların göndərilməsi, işlərin görülməsi və xidmətlərin göstərilməsi sayılmayan əməliyyatlar', 'i', 'd'],
  ['331', 'Rüsumsuz ticarət mağazalarında (Duty-Free) malların təqdim edilməsi və xidmətlərin göstərilməsi üzrə əməliyyatlar', 'i', 'd']];
const EDV_E4 = [
  ['h1', 'Bölmə 2. Əlavə dəyər vergisinə "0" (sıfır) dərəcəsi ilə cəlb olunan dövriyyə barədə məlumat', 'td'],
  ['302', 'ƏDV-yə sıfır (0) dərəcə ilə cəlb edilən əməliyyatların məbləği CƏMİ', 'c', 'td'],
  ['302.1', 'VM 165.1.1 — akkreditə edilmiş beynəlxalq təşkilatların, diplomatik və konsulluq nümayəndəliklərinin rəsmi istifadəsi və işçilərinin şəxsi istifadəsi üçün mallar və xidmətlər', 'e', 'td'],
  ['302.2', 'VM 165.1.2 — qrant müqaviləsi (qərarı) əsasında xaricdən alınan qrantlar hesabına malların idxalı, qrant üzrə resipiyentlərə malların təqdim edilməsi, işlər və xidmətlər', 'e', 'td'],
  ['302.3', 'VM 165.1.3 — əsasən aparılan əməliyyatlar', 'c', 'td'], ['302.3.1', 'VM 165.1.3 — malların ixracı üzrə aparılmış əməliyyatlar', 'a', 'td'],
  ['302.3.2', 'VM 165.1.3 — VM 168.1.5-də göstərilmiş xidmətlərin ixracı üzrə aparılmış əməliyyatlar', 'e', 'td'],
  ['302.4', 'VM 165.1.4 — beynəlxalq və tranzit yük və sərnişin daşınması, tranzit yük daşınması ilə bağlı yük aşırılma xidməti, beynəlxalq və tranzit uçuşlarla bağlı işlər və xidmətlər', 'e', 'td'],
  ['302.5', 'VM 165.1.5 — Azərbaycan Respublikasının Mərkəzi Bankına qızıl və digər qiymətlilərin göndərilməsi', 'e', 'td'],
  ['302.6', 'VM 165.1.7 — sənaye parkının rezidentinə podratçı (subpodratçı) tərəfindən həmin fəaliyyətin məqsədləri üçün malların təqdim edilməsi, işlər və xidmətlər', 'e', 'td'],
  ['302.7', 'Hasilatın pay bölgüsü, əsas boru kəməri və digər bu qəbildən olan sazişlər və ixrac məqsədli neft-qaz fəaliyyəti haqqında qanunlar çərçivəsində əməliyyatlar', 'e', 'td'],
  ['302.7.1', 'o cümlədən əvvəlcədən alınmış ödənişlər', 'i', 'td'], ['302.8', 'Təqdim ediləcək malların (işlərin, xidmətlərin) hesabına əvvəlcədən alınmış ödənişlər üzrə', 'e', 'td'],
  ['302.9', 'Xüsusi iqtisadi zonalar haqqında qanunlar çərçivəsində aparılan əməliyyatlar üzrə', 'e', 'td'], ['302.10', 'Azərbaycan Respublikasının tərəfdar çıxdığı beynəlxalq müqavilələr üzrə', 'e', 'td']];
const EDV_E5_AD = ['VM 164.1.1 — özəlləşdirmə qaydasında dövlət müəssisəsindən satın alınan əmlakın dəyəri və dövlət əmlakının icarəsindən büdcəyə ödənilməli icarə haqqı', 'VM 164.1.2 — maliyyə xidmətlərinin göstərilməsi',
  'VM 164.1.3 — milli və ya xarici valyutanın (numizmatika məqsədlərindən başqa), qiymətli kağızların göndərilməsi və ya idxalı', 'VM 164.1.4 — Mərkəzi Bankın və Dövlət Neft Fondunun aktivlərinə qızılın, valyuta sərvətlərinin, pul nişanlarının və yubiley sikkələrinin idxalı',
  'VM 164.1.5 — idxal olunan əmlak istisna olmaqla müəssisənin nizamnamə fonduna (kapitalına) pay şəklində əmlakın qoyuluşu', 'VM 164.1.6 — dövlət rüsumu, icazə haqları, yığımlar, notariusların aldığı haqlar və müqabilində göstərilən xidmətlər',
  'VM 164.1.7 — kütləvi informasiya vasitələri məhsullarının alqı-satqısı, mətbu məhsulların istehsalı ilə bağlı redaksiya, nəşriyyat və poliqrafiya fəaliyyəti (reklam istisna olmaqla)',
  'VM 164.1.8 — ümumtəhsil müəssisələri üçün dərslik komplektləri (iş dəftərləri istisna olmaqla) və uşaq ədəbiyyatının istehsalı ilə bağlı fəaliyyət', 'VM 164.1.9 — dəfn və qəbiristanlığın mərasim xidmətləri',
  'VM 164.1.10 — Mərkəzi Bankın və Dövlət Neft Fondunun vəzifələrinin yerinə yetirilməsi ilə bağlı mal idxalı, iş görülməsi və xidmət göstərilməsi',
  'VM 164.1.11 — neft-qaz sazişlərinə uyğun olaraq əsas fondların, daşınan əmlakın və digər aktivlərin Dövlət Neft Fonduna və ya dövləti təmsil edən tərəfə təqdim edilməsi və idxalı', 'VM 164.1.12 — metropolitenlə sərnişindaşıma xidmətləri',
  'VM 164.1.13 — ödənişli təhsil xidmətlərinin göstərilməsi (digər fəaliyyətlərlə bağlı xidmətlər istisna olmaqla)', 'VM 164.1.14 — VM 106.1.9–106.1.11-də müəyyən olunan aktivlərin dəyəri və onların təqdim olunması üzrə əməliyyatlar',
  'VM 164.1.15 — sənaye və ya texnologiyalar parklarının infrastrukturunun yaradılması məqsədilə texnika, texnoloji avadanlıq və qurğuların idxalı',
  'VM 164.1.16 — sənaye və ya texnologiyalar parklarının rezidentlərinin texnika, texnoloji avadanlıq və qurğularının idxalı (qeydiyyatdan 7 il müddətinə)', 'VM 164.1.17 — hüquqi şəxsin iştirak paylarının və ya səhmlərinin təqdim edilməsi',
  'VM 164.1.18 — kənd təsərrüfatı məhsullarının istehsalçıları tərəfindən özlərinin istehsal etdikləri kənd təsərrüfatı məhsullarının satışı üzrə dövriyyələr',
  'VM 164.1.19 — hərbi məqsədlər üçün texnika, ehtiyat hissələri, silah-sursat və müdafiə təyinatlı məmulatların istehsalı üçün idxal', 'VM 164.1.20 — humanitar yardım kimi gətirilən mallar',
  'VM 164.1.21 — texniki yardım da daxil olmaqla, təmənnasız yardım və xeyriyyə məqsədi ilə gətirilən mallar', 'VM 164.1.23 — ixrac məqsədli neft-qaz fəaliyyəti ilə əlaqədar gətirilən avadanlıq və materiallar',
  'VM 164.1.24 — xüsusi iqtisadi zonaya idxal edilən mallar (aksizli mallar istisna olmaqla)', 'VM 164.1.25 — lizinq müqaviləsinin obyekti olan əsas vəsaitlərin idxalı',
  'VM 164.1.26 — investisiya təşviqi sənədini almış şəxslər tərəfindən texnika, texnoloji avadanlıq və qurğuların idxalı', 'VM 164.1.27 — buğdanın idxalı və satışı, buğda ununun və çörəyin istehsalı və satışı',
  'VM 164.1.28 — sənaye parkının rezidenti tərəfindən həmin fəaliyyətin məqsədləri üçün bütün növ malların idxalı', 'VM 164.1.29 — damazlıq heyvanların idxalı və satışı', 'VM 164.1.30 — toxum və tinglərin idxalı və satışı',
  'VM 164.1.31 — mineral gübrələrin, pestisidlərin idxalı və satışı', 'VM 164.1.32 — toxumçuluq, quşçuluq və arıçılıq üçün avadanlıqların, toxum təmizləmə, çeşidləmə maşınlarının idxalı və satışı',
  'VM 164.1.33 — kənd təsərrüfatı heyvanlarının və quşların baytarlıq preparatlarının idxalı', 'VM 164.1.34 — kənd təsərrüfatı təyinatlı suvarma qurğuları, maşınlar, avadanlıqlar və texnikaların idxalı və satışı',
  'VM 164.1.35 — siyahısı müəyyən olunan xammalın və materialların idxalı', 'VM 164.1.36 — bankların restrukturizasiyası çərçivəsində qeyri-işlək (toksik) aktivlərin təqdim edilməsi', 'VM 164.1.37 — quş ətinin satışı',
  'VM 164.1.38 — mülki aviasiya məqsədləri üçün idxal edilən uçuş aparatları, onların ehtiyat hissələri, mühərrikləri və güc qurğuları', 'VM 164.1.39 — qazla işləyən avtobusların idxalı (10 nəfərdən çox adam daşımaq üçün)',
  'VM 164.1.40 — KOB klaster şirkəti tərəfindən istehsal və emal məqsədləri üçün texnika, texnoloji avadanlıq və qurğuların idxalı', 'VM 164.1.41 — yalnız elektrik mühərriki ilə işləyən avtomobillərin idxalı',
  'VM 164.1.42 — haqqı ödənilən ictimai işlərin təşkili ilə əlaqədar işçi qüvvəsinin təqdim edilməsi üzrə əməliyyatlar', 'VM 164.1.43 — kəpəyin istehsalı və satışı',
  'VM 164.1.44 — UEFA 2019 Avropa Liqasının final oyunu ilə əlaqədar malların təqdim edilməsi, işlər və xidmətlər', 'VM 164.1.45 — UEFA 2020 Futbol çempionatı ilə bağlı malların təqdim edilməsi, işlər və xidmətlər',
  'Təqdim ediləcək malların (işlərin, xidmətlərin) hesabına əvvəlcədən alınmış ödənişlər', 'Azərbaycan Respublikasının tərəfdar çıxdığı beynəlxalq müqavilələr üzrə', 'Xüsusi iqtisadi zonalar haqqında qanunlar çərçivəsində aparılan əməliyyatlar üzrə'];
const EDV_E5 = [['h1', 'Bölmə 2. Əlavə dəyər vergisindən azad olunan dövriyyə barədə məlumat', 'td'], ['303', 'ƏDV-dən azad olunan əməliyyatların məbləği CƏMİ', 'c', 'td'],
  ...EDV_E5_AD.map((t, i) => ['303.' + (i + 1), t, 'e', 'td'])];
// sətirlər üzrə hesab, sütun-sütun. Vergi (v) yazılmayıbsa: baza sütunu (o / d / g) × dərəcə (sətirdə verilməyibsə ƏDV üçün 18%, digərləri 0)
const edvBaza = st => st.includes('o') ? 'o' : st.includes('d') ? 'd' : 'g';
const edvDer = x => x[4] ?? (/[do]/.test(x[3]) ? 0.18 : 0);
function edvCalc(list, pfx, O, auto, formul) {
  const M = new Map(list.filter(x => x[2] && x[0][0] !== 'h').map(x => [x[0], x])), memo = new Map();
  const usaq = k => list.filter(x => x[2] && x[2] !== 'i' && x[0][0] !== 'h' && beyanAna(x[0]) === k).map(x => x[0]);
  const el = (k, c) => { const v = O[`${pfx}${k}:${c}`]; return v != null && v !== '' ? num(v) : null; };
  const avto = (k, c) => { const au = auto[k]; if (!au) return null; const v = au(c); return v == null ? null : r2(num(v)); };
  function g(k, c) {
    const key = k + ':' + c; if (memo.has(key)) return memo.get(key);
    memo.set(key, 0); const x = M.get(k); let v = 0;
    if (x && x[3].includes(c)) {
      const n = x[2], st = x[3];
      if (n === 'f') v = formul[k](g, c);
      else if (n === 'c') v = r2(usaq(k).reduce((t, u) => t + g(u, c), 0));
      else { v = el(k, c) ?? avto(k, c);
        if (v == null) v = c === 'v' && st.length > 1 ? r2(g(k, edvBaza(st)) * edvDer(x)) : 0; }
    }
    memo.set(key, v); return v;
  }
  g.avto = (k, c) => { const x = M.get(k); const a = avto(k, c); if (a != null) return a; return x && c === 'v' && x[3].length > 1 ? r2(g(k, edvBaza(x[3])) * edvDer(x)) : 0; };
  return g;
}
async function pageEdvBeyan(params) {
  const ay = params.get('ay') || kecenAy(), son = ayinSonu(ay), w = canWrite(), A = await ayarlar(), ak = ay.slice(0, 7);
  shell('edvbeyan', 'ƏDV bəyannaməsi', ayAdi(ay), `<select class="in" id="eay" style="width:auto">${ayOpt(ay)}</select><button class="btn primary" id="epdf">${ico('print')}PDF</button>`);
  $('#eay').onchange = e => { location.hash = '#/edvbeyan?ay=' + e.target.value; };
  const [qAll, oAll, gm, bh, KNl] = await Promise.all([
    all(() => sb.from('qaimeler').select('id,istiqamet,tarix,esas,edv,edvsiz,nov,voen,kontragent,qeyd,ilkin').lte('tarix', son).order('id')),
    all(() => sb.from('v_qaime_odenisleri').select('qaime_id,istiqamet,tarix,mebleg,edv,hesab_id').lte('tarix', son).order('id')),
    all(() => sb.from('gomruk').select('nov,tarix,beyanname,gomruk_deyeri,rusum,edv').gte('tarix', ay).lte('tarix', son).order('tarix').order('id')),
    bankHesablari(), all(() => sb.from('kontragentler').select('voen,nov').order('id'))]);
  const KN = new Map(KNl.map(k => [k.voen, k.nov])), QM = new Map(qAll.map(x => [x.id, x]));
  const ayda = x => x.tarix >= ay && x.tarix <= son, S_ = (l, f) => r2(l.reduce((t, x) => t + f(x), 0));
  const xidMi = x => (x.nov || (KN.get(x.voen) && KN.get(x.voen) !== 'qarisiq' ? KN.get(x.voen) : novAvto(x.kontragent, x.qeyd))) === 'xidmet';
  const kassa = new Set(bh.filter(h => /^Kassa/.test(h.bank || '')).map(h => h.id));
  // gedən qaimələr və onlara daxil olan ödənişlər (ƏDV-siz), ƏDV-li və azad hissəyə bölünməklə
  const ged = qAll.filter(x => x.istiqamet === 'geden' && !x.ilkin && ayda(x));
  const odG = oAll.filter(o => o.istiqamet === 'geden' && ayda(o)).map(o => { const q_ = QM.get(o.qaime_id) || {}, baza = num(q_.esas) + num(q_.edvsiz), net = num(o.mebleg) - num(o.edv);
    const pay = baza ? num(q_.esas) / baza : 1; return { xid: xidMi(q_), vt: r2(net * pay), az: r2(net * (1 - pay)) }; });
  const satP = num(A['mdss_gelir_' + ak]) * 100 / 118, azP = num(A['satis_azad_' + ak]);
  const R = { malT: r2(S_(ged.filter(x => !xidMi(x)), x => num(x.esas)) + satP), malD: r2(S_(odG.filter(x => !x.xid), x => x.vt) + satP),
    xidT: S_(ged.filter(xidMi), x => num(x.esas)), xidD: S_(odG.filter(x => x.xid), x => x.vt),
    azT: r2(S_(ged, x => num(x.edvsiz)) + azP), azD: r2(S_(odG, x => x.az) + azP),
    topT: S_(ged, x => num(x.esas) + num(x.edvsiz)), topD: S_(odG, x => x.vt + x.az) };
  const odA = oAll.filter(o => o.istiqamet === 'gelen' && ayda(o) && !kassa.has(o.hesab_id) && num(o.edv) > 0);
  const evez = { d: S_(odA, o => num(o.mebleg) - num(o.edv)), v: S_(odA, o => num(o.edv)) };
  const idx = gm.filter(x => x.nov === 'idxal').map(x => ({ ...x, baza: num(x.edv) ? r2(num(x.edv) / 0.18) : r2(num(x.gomruk_deyeri) + num(x.rusum)) }));
  const ixr = S_(gm.filter(x => x.nov === 'ixrac'), x => num(x.gomruk_deyeri));
  // debitor borcları (ƏDV-siz)
  const debit = d => { const M = new Map(); qAll.filter(x => x.istiqamet === 'geden' && x.tarix <= d).forEach(x => M.set(x.id, num(x.esas) + num(x.edvsiz)));
    oAll.filter(o => o.istiqamet === 'geden' && o.tarix <= d).forEach(o => { if (M.has(o.qaime_id)) M.set(o.qaime_id, M.get(o.qaime_id) - (num(o.mebleg) - num(o.edv))); });
    return r2([...M.values()].filter(v => v > 0.004).reduce((t, v) => t + v, 0)); };
  const evvelGun = iso(new Date(new Date(ay + 'T00:00:00').getTime() - 864e5));
  const DEB = { a: debit(evvelGun), y: S_(ged, x => num(x.esas) + num(x.edvsiz)), son: debit(son) };
  const O = (() => { try { return JSON.parse(A['edvb_' + ak] || '{}'); } catch (_) { return {}; } })();
  const yaz = async () => { try { await ayarYaz(A, 'edvb_' + ak, JSON.stringify(O)); S.cache.ayar = null; ciz(); } catch (er) { fail(er); } };
  const LST = { e6: [['mebleg', 'Məbləğ (ƏDV-siz)', 1], ['edv', '20%-li ƏDV məbləği', 1]],
    e7: [['ad', 'Qeyri-rezidentin adı'], ['olke', 'Rezident olduğu ölkə'], ['is', 'Görülmüş işin (xidmətin) adı'], ['dovr', 'İşin dövrü'], ['voen', 'Ölkədəki VÖEN-i'], ['senedno', 'Ödənişi təsdiq edən sənəd №'], ['senedt', 'Sənədin tarixi'], ['mebleg', 'Ödənilmiş ƏDV-siz məbləğ', 1], ['edv', 'Ödənilmiş ƏDV', 1]],
    e2: [['ad', 'Mal təqdim edənin adı'], ['voen', 'VÖEN'], ['fin', 'FİN'], ['evvel', 'Əvvəlinə qalıq (alış qiyməti)', 1], ['alis', 'Alınmış (alış qiyməti)', 1], ['satis', 'Satılmış (satış qiyməti)', 1], ['son', 'Sonuna qalıq (alış qiyməti)', 1]],
    e8a: [['ad', 'Sertifikat təqdim olunan şəxs'], ['voen', 'VÖEN'], ['seriya', 'Seriya'], ['no', 'Nömrə']],
    e8b: [['ad', 'Sertifikatı təqdim edən şəxs'], ['voen', 'VÖEN'], ['seriya', 'Seriya'], ['no', 'Nömrə'], ['deyer', 'Xidmətin dəyəri', 1]],
    e9: [['ad', 'Obyektin adı'], ['kod', 'Kodu'], ['unvan', 'Ünvanı'], ['esas', 'Əsas sahə, kv.m'], ['elave', 'Əlavə sahə, kv.m'], ['tesnif', 'Fəaliyyət sahəsi üzrə təsnifat'], ['fkod', 'Əsas fəaliyyət kodu və adı'],
      ['isci', 'İşçi sayı'], ['muveq', 'o cümlədən müvəqqəti'], ['deyer', 'Təqdim edilmiş dəyər', 1], ['hasilat', 'Əldə edilmiş hasilat', 1]],
    e10a: [['ad', 'Şəhadətnamə təqdim edilən şəxs'], ['voen', 'VÖEN'], ['no', 'Qeydiyyat №'], ['tarix', 'Qeydiyyat tarixi'], ['deyer', 'Alınmış malların dəyəri', 1]],
    e10b: [['ad', 'Şəhadətnaməni təqdim edən şəxs'], ['voen', 'VÖEN'], ['no', 'Qeydiyyat №'], ['tarix', 'Qeydiyyat tarixi'], ['deyer', 'Təqdim edilmiş malların dəyəri', 1]] };
  const arr = k => Array.isArray(O[k]) ? O[k] : [], cemL = (k, s) => S_(arr(k), r => num(String(r[s] || '').replace(',', '.')));
  const ciz = () => {
    const e3 = edvCalc(EDV_E3, 'e3:', O, { '301.1.7': c => c === 't' ? R.malT : R.malD, '301.2.6': c => c === 't' ? R.xidT : R.xidD }, {});
    const e4 = edvCalc(EDV_E4, 'e4:', O, { '302.3.1': () => ixr }, {});
    const e5 = edvCalc(EDV_E5, 'e5:', O, {}, {});
    const AUTO = { '301.1': c => c === 'v' ? null : e3('301', c), '301.2': c => c === 'v' ? e3a('301.2.1', 'v') : null, '302': c => c === 'v' ? 0 : e4('302', c), '303': c => c === 'v' ? 0 : e5('303', c),
      '305.1': c => c === 't' || c === 'd' ? r2(satP) : c === 'v' ? r2(satP * 0.18) : null, '305.2': c => c === 't' ? R.topT : c === 'd' ? R.topD : null,
      '308': c => evez[c], '309': c => c === 'd' ? cemL('e6', 'mebleg') : cemL('e6', 'edv'), '310': c => c === 'd' ? S_(idx, x => x.baza) : S_(idx, x => num(x.edv)),
      '312': c => c === 'd' ? cemL('e7', 'mebleg') : cemL('e7', 'edv') };
    let e3a = null;
    const FORM = { '305': (g, c) => r2(['301', '302', '303', '304'].reduce((t, k) => t + g(k, c), 0)),
      '317': (g, c) => c === 'd' ? r2(g('308', 'd') + g('309', 'd') + g('310', 'd') + g('311', 'd') + g('312', 'd') - g('313', 'd') - g('314', 'd') + g('316', 'd'))
        : r2(g('308', 'v') + g('309', 'v') + g('310', 'v') + g('312', 'v') - g('314', 'v') - g('315', 'v')),
      '324': g => Math.max(0, r2(g('305', 'v') + g('306', 'v') + g('318', 'v') - g('319', 'v') - g('317', 'v'))),
      '325': g => Math.max(0, r2(g('317', 'v') + g('319', 'v') - g('305', 'v') - g('306', 'v') - g('318', 'v'))) };
    const g = edvCalc(EDV_ANA, '', O, AUTO, FORM); e3a = g;
    let hamisi = false; try { hamisi = localStorage.getItem('beyan_hamisi') === '1'; } catch (_) {}
    const doldu = key => O[key] != null && O[key] !== '';
    const SUT = { t: 'Təqdim edilmiş dəyər (ƏDV-siz)', d: 'Daxil olmuş / dövriyyə (ƏDV-siz)', o: 'Ödənilmiş (ƏDV-siz)', v: 'ƏDV məbləği' };
    let gizli = 0;
    const ced = (list, pfx, gg, esas, ads) => {
      let out = '', st = 'tdv';
      list.forEach(([k, ad, n, cols]) => {
        if (k[0] === 'h') { st = n; out += `</tbody></table></div><h4 class="eb-h">${ad}</h4><div class="tbl-wrap"><table class="t beyan" data-flt="0"><thead><tr><th style="width:80px">Sətir</th><th>Göstərici</th>${st.split('').map(c => `<th class="n" style="width:150px">${(ads || SUT)[c]}</th>`).join('')}</tr></thead><tbody>`; return; }
        const bos = st.split('').every(c => !gg(k, c)) && !st.split('').some(c => doldu(pfx + k + ':' + c));
        if (!hamisi && bos && !esas.has(k)) { gizli++; return; }
        const hes_ = n === 'c' || n === 'f';
        out += `<tr class="${hes_ ? 'cem' : ''}"><td class="muted">${k}</td><td style="padding-left:${10 + (k.split(/[.-]/).length - 1) * 14}px">${ad}${n === 'i' ? '<div class="cell-sub">o cümlədən / məlumat üçün</div>' : n === 'a' && AUTO[k] ? '<div class="cell-sub">proqramdan</div>' : ''}</td>
          ${st.split('').map(c => { if (!cols.includes(c)) return '<td></td>'; const key = pfx + k + ':' + c;
            if (hes_ || !w) return `<td class="n"><b>${fmt(gg(k, c), 2)}</b></td>`;
            return `<td class="n"><input class="in" data-ek="${key}" value="${doldu(key) ? esc(O[key]) : ''}" placeholder="${fmt(gg.avto(k, c), 2)}" style="text-align:right;padding:4px 8px;width:130px${doldu(key) ? ';border-color:#c96a0c' : ''}"></td>`; }).join('')}</tr>`;
      });
      return out.replace(/^<\/tbody><\/table><\/div>/, '') + '</tbody></table></div>';
    };
    const siyahi = (k, sah) => `<div style="overflow-x:auto"><table class="t" data-flt="0"><thead><tr>${sah.map(s => `<th>${s[1]}</th>`).join('')}${w ? '<th></th>' : ''}</tr></thead><tbody>
      ${arr(k).map((r, i) => `<tr>${sah.map(s => `<td>${w ? `<input class="in" data-el="${k}:${i}:${s[0]}" value="${esc(r[s[0]] || '')}" style="padding:4px 8px;min-width:${s[2] ? 110 : 120}px${s[2] ? ';text-align:right' : ''}">` : esc(r[s[0]] || '')}</td>`).join('')}
        ${w ? `<td style="width:40px"><button class="btn sm" data-elsil="${k}:${i}" title="Sil">✕</button></td>` : ''}</tr>`).join('') || `<tr><td colspan="${sah.length + 1}" class="muted">Yoxdur</td></tr>`}</tbody></table></div>
      ${w ? `<button class="btn sm" data-elyeni="${k}" style="margin-top:8px">+ Sətir</button>` : ''}`;
    const kart = (bas, alt, ic) => `<div class="card" style="margin-top:16px;padding:16px 18px"><h3 style="margin:0 0 4px">${bas}</h3>${alt ? `<p class="muted" style="font-size:12.5px;margin:0 0 10px">${alt}</p>` : ''}${ic}</div>`;
    const ES = new Set('301 301.1 301.2 302 303 304 305 305.1 305.2 306 308 309 310 312 317 318 319 324 325'.split(' '));
    const odT = (() => { const d = new Date(ay + 'T00:00:00'); d.setMonth(d.getMonth() + 1); d.setDate(20); return fd(iso(d)); })();
    const qayt = g('325', 'v') > 0;
    $('#page').innerHTML = `
      <div style="display:flex;justify-content:flex-end;margin-bottom:10px"><button class="btn" id="bham">${hamisi ? 'Yalnız əsas və dolu sətirlər' : 'Bütün sətirlər'}</button></div>
      <div class="grid kpis">
        <div class="card kpi"><div class="lbl">Hesablanmış ƏDV (305 + 306)</div><div class="val">${man(r2(g('305', 'v') + g('306', 'v')))}</div><div class="cmp">daxil olmuş ${man(g('305', 'd'))}</div></div>
        <div class="card kpi"><div class="lbl">Əvəzləşdirilən ƏDV (317)</div><div class="val">${man(g('317', 'v'))}</div><div class="cmp">dövriyyə ${man(g('317', 'd'))}</div></div>
        <div class="card kpi"><div class="lbl">${qayt ? 'Büdcədən qaytarılır (325)' : 'Büdcəyə ödənilməlidir (324)'}</div><div class="val ${qayt ? 'pos' : g('324', 'v') ? 'neg' : ''}">${man(qayt ? g('325', 'v') : g('324', 'v'))}</div><div class="cmp">son tarix ${odT}</div></div></div>
      ${ced(EDV_ANA.slice(0, 1 + EDV_ANA.findIndex(x => x[0] === '307')), '', g, ES)}
      <h4 class="eb-h">Hissə 2 — Hesabat dövrü üzrə debitor borclarının (ƏDV nəzərə alınmadan) hərəkəti</h4>
      <div class="tbl-wrap"><table class="t" data-flt="0"><thead><tr><th class="n">Dövrün əvvəlinə debitor borc</th><th class="n">Dövr ərzində yaranan</th><th class="n">Dövr ərzində silinən</th><th class="n">Dövrün sonuna debitor borc</th></tr></thead>
        <tbody><tr><td class="n">${fmt(DEB.a, 2)}</td><td class="n">${fmt(DEB.y, 2)}</td><td class="n">${w ? `<input class="in" data-ek="deb_s" value="${esc(O.deb_s || '')}" placeholder="0,00" style="text-align:right;padding:4px 8px;width:130px">` : fmt(num(O.deb_s), 2)}</td>
          <td class="n"><b>${fmt(r2(DEB.son - num(O.deb_s)), 2)}</b></td></tr></tbody></table></div>
      ${ced(EDV_ANA.slice(EDV_ANA.findIndex(x => x[0] === 'h2')), '', g, ES)}
      ${kart('Əlavə № 1 — yük gömrük bəyannamələri (YGB)', 'Gömrük bölməsindəki bu ayın idxal bəyannamələri — 310-cu sətrə keçir. ƏDV-siz dəyər ödənilmiş ƏDV-dən hesablanır (ƏDV ÷ 18%).',
        `<table class="t" data-flt="0"><thead><tr><th>Sətir</th><th>YGB-nin tarixi</th><th>YGB-nin nömrəsi</th><th class="n">ƏDV-siz dəyər</th><th class="n">ƏDV</th></tr></thead><tbody>
          ${idx.map(x => `<tr><td>310</td><td>${fd(x.tarix)}</td><td>${esc(x.beyanname || '')}</td><td class="n">${fmt(x.baza, 2)}</td><td class="n">${fmt(x.edv, 2)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Bu ay idxal yoxdur — <a href="#/gomruk">Gömrük</a></td></tr>'}</tbody>
          ${idx.length ? `<tfoot><tr><td colspan="3">CƏMİ</td><td class="n">${fmt(S_(idx, x => x.baza), 2)}</td><td class="n">${fmt(S_(idx, x => num(x.edv)), 2)}</td></tr></tfoot>` : ''}</table>`)}
      ${kart('Əlavə № 3 — ƏDV-yə cəlb olunan dövriyyə', 'Mal satışları (qaimələr və Aylıq satışdakı pərakəndə) 301.1.7-də, xidmətlər 301.2.6-da əks olunur. Yekun 301.1-ə köçürülür.', ced(EDV_E3, 'e3:', e3, new Set(['301', '301.1', '301.1.7', '301.2', '301.2.6'])))}
      ${kart('Əlavə № 4 — sıfır (0) dərəcə ilə cəlb olunan dövriyyə', 'İxrac (Gömrük → ixrac) 302.3.1-də əks olunur. Yekun 302-yə köçürülür.', ced(EDV_E4, 'e4:', e4, new Set(['302', '302.3', '302.3.1'])))}
      ${kart('Əlavə № 5 — ƏDV-dən azad olunan dövriyyə', `Cəm 303-ə keçir.${R.azT ? ` Proqramda bu ay ƏDV-dən azad satış var: təqdim ${man(R.azT)}, daxil olmuş ${man(R.azD)} — maddəsini seçib uyğun sətrə yazın.` : ''}`, ced(EDV_E5, 'e5:', e5, new Set(['303'])))}
      ${kart('Əlavə № 6 — 01.01.2001-ci il tarixinə kreditor qalıq üzrə ödənişlər', '309-cu sətrə keçir.', siyahi('e6', LST.e6))}
      ${kart('Əlavə № 7 — qeyri-rezidentin büdcəyə ödədiyi ƏDV', '312-ci sətrə keçir.', siyahi('e7', LST.e7))}
      ${kart('Əlavə № 2 — kənd təsərrüfatı məhsullarının pərakəndə satışı üçün alınmış mallar', '', siyahi('e2', LST.e2))}
      ${kart('Əlavə № 8 — "0" dərəcə sertifikatları', '', `<h4 style="margin:0 0 6px">Təqdim etdiyiniz sertifikatlar</h4>${siyahi('e8a', LST.e8a)}<h4 style="margin:14px 0 6px">Aldığınız sertifikatlar</h4>${siyahi('e8b', LST.e8b)}`)}
      ${kart('Əlavə № 9 — obyektlər', '', siyahi('e9', LST.e9))}
      ${kart('Əlavə № 10 — sənaye parkı rezidentlərinin şəhadətnamələri', '', `<h4 style="margin:0 0 6px">Təqdim etdiyiniz şəhadətnamələr</h4>${siyahi('e10a', LST.e10a)}<h4 style="margin:14px 0 6px">Aldığınız şəhadətnamələr</h4>${siyahi('e10b', LST.e10b)}`)}
      <p class="muted" style="font-size:12.5px">Hesablanan ƏDV qaimələrə daxil olan ödənişlərdən (ƏDV-siz məbləğin 18%-i), əvəzləşən ƏDV gələn qaimələrə nağdsız ödənişlərdən (kassadan ödənişlər daxil deyil) və idxaldan götürülür. Bu hesabat bəyannamənin hazırlanması üçündür; göstəricilər e-taxes.gov.az portalındakı formaya köçürülür.</p>`;
    if (!hamisi && gizli) $('#bham').textContent = `Bütün sətirlər (${gizli} gizli)`;
    $$('[data-ek]').forEach(el => el.onchange = () => {
      const v = el.value.trim().replace(/\s/g, '').replace(',', '.'); if (v && isNaN(+v)) return toast('Rəqəm yazın');
      if (v) O[el.dataset.ek] = v; else delete O[el.dataset.ek]; yaz(); });
    $$('[data-el]').forEach(el => el.onchange = () => { const [k, i, s] = el.dataset.el.split(':'); O[k][+i][s] = el.value.trim(); yaz(); });
    $$('[data-elyeni]').forEach(el => el.onclick = () => { const k = el.dataset.elyeni; O[k] = arr(k); O[k].push({}); yaz(); });
    $$('[data-elsil]').forEach(el => el.onclick = () => { const [k, i] = el.dataset.elsil.split(':'); O[k].splice(+i, 1); yaz(); });
    $('#bham').onclick = () => { try { localStorage.setItem('beyan_hamisi', hamisi ? '0' : '1'); } catch (_) {} ciz(); };
    $('#epdf').onclick = () => edvPdf({ A, ay, g, e3, e4, e5, idx, DEB, O, LST, arr, SUT });
  };
  ciz();
}
// ƏDV bəyannaməsi — rəsmi formaya bənzər çap
function edvPdf({ A, ay, g, e3, e4, e5, idx, DEB, O, LST, arr, SUT }) {
  const w = window.open('', '_blank'); if (!w) return toast('Brauzer yeni pəncərənin açılmasına icazə vermir. Brauzer ayarlarında bu sayt üçün icazə verin', 5000);
  const f = n => fmt(n, 2), ad = A.firma_adi || S.magaza.ad, dovr = ayAdi(ay);
  const ced = (list, gg) => { let out = '', st = 'tdv';
    list.forEach(([k, t, n, cols]) => { if (k[0] === 'h') { st = n; out += `</tbody></table><div class="hs">${t}</div><table><thead><tr><th>Göstəricilər</th>${st.split('').map(c => `<th class="m">${SUT[c]}</th>`).join('')}</tr></thead><tbody>`; return; }
      out += `<tr class="${(n === 'c' || n === 'f') && !k.includes('.') ? 'b' : ''}"><td>${k}. ${esc(t)}</td>${st.split('').map(c => `<td class="m">${cols.includes(c) && gg(k, c) ? f(gg(k, c)) : ''}</td>`).join('')}</tr>`; });
    return out.replace(/^<\/tbody><\/table>/, '') + '</tbody></table>'; };
  const bas = (no, b2) => `<div class="pb"></div><h1 style="font-size:18px">Əlavə Dəyər Vergisinin bəyannaməsinə Əlavə № ${no}</h1>
    <table class="info"><tr><td>VÖEN</td><td>${esc(A.firma_voen || '')}</td></tr><tr><td>Vergi dövrü</td><td>${dovr}</td></tr></table><div class="bl">${b2}</div>`;
  const siy = (k, sah) => arr(k).length ? `<table><thead><tr>${sah.map(s => `<th>${s[1]}</th>`).join('')}</tr></thead><tbody>${arr(k).map(r => `<tr>${sah.map(s => `<td class="${s[2] ? 'm' : ''}">${esc(r[s[0]] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '';
  const var_ = (list, gg) => list.some(([k, , n, c]) => n && k[0] !== 'h' && c.split('').some(x => gg(k, x)));
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(ad)} — ƏDV bəyannaməsi ${dovr}</title><style>
    body{font:12px/1.4 "Times New Roman",serif;color:#000;margin:28px}h1{text-align:center;font-size:22px;margin:0 0 18px}
    .bl{border:1px solid #000;background:#eee;text-align:center;font-weight:700;font-size:15px;padding:4px;margin:16px 0 8px}.hs{border:1px solid #000;background:#eee;text-align:center;font-weight:700;padding:3px;margin:14px 0 6px}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #000;padding:3px 6px;vertical-align:top}th{font-size:11px}.m{width:120px;text-align:right;white-space:nowrap}
    tr.b td{font-weight:700}.info td{border:0;padding:2px 6px}.info td:first-child{font-weight:700;width:260px}.qeyd{margin-top:24px;font-size:11px;color:#444}
    @page{size:A4;margin:14mm}.pb{page-break-before:always}</style></head><body>
    <h1>Əlavə Dəyər Vergisinin Bəyannaməsi</h1>
    <div class="bl">Bölmə 1. Vergi ödəyicisi haqqında ümumi məlumat</div>
    <table class="info"><tr><td>Vergi dövrü</td><td>${dovr}</td></tr><tr><td>VÖEN</td><td>${esc(A.firma_voen || '')}</td></tr><tr><td>Vergi ödəyicisinin tam adı</td><td>${esc(ad)}</td></tr><tr><td>Valyutanın növü</td><td>Azərbaycan manatı</td></tr></table>
    <div class="bl">Bölmə 2. Verginin hesablanması</div>
    ${ced(EDV_ANA.slice(0, 1 + EDV_ANA.findIndex(x => x[0] === '307')), g)}
    <div class="hs">Hissə 2 — Hesabat dövrü üzrə debitor borclarının (ƏDV nəzərə alınmadan) hərəkəti barədə məlumat</div>
    <table><thead><tr><th>Dövrün əvvəlinə debitor borc</th><th>Dövr ərzində yaranan</th><th>Dövr ərzində silinən</th><th>Dövrün sonuna debitor borc</th></tr></thead>
      <tbody><tr><td class="m">${f(DEB.a)}</td><td class="m">${f(DEB.y)}</td><td class="m">${f(num(O.deb_s))}</td><td class="m">${f(r2(DEB.son - num(O.deb_s)))}</td></tr></tbody></table>
    ${ced(EDV_ANA.slice(EDV_ANA.findIndex(x => x[0] === 'h2')), g)}
    ${idx.length ? `${bas(1, 'Bölmə 2. Əldə edilmiş yük gömrük bəyannamələri və bu bəyannamələr üzrə aparılmış ödənişlər barədə məlumat')}
      <table><thead><tr><th>Sətrin kodu</th><th>YGB-nin tarixi</th><th>YGB-nin nömrəsi</th><th class="m">YGB üzrə alınmış malın ƏDV-siz dəyəri</th><th class="m">YGB üzrə alınmış malın ƏDV məbləği</th></tr></thead>
      <tbody>${idx.map(x => `<tr><td>310</td><td>${fd(x.tarix)}</td><td>${esc(x.beyanname || '')}</td><td class="m">${f(x.baza)}</td><td class="m">${f(num(x.edv))}</td></tr>`).join('')}
      <tr class="b"><td colspan="3">CƏMİ</td><td class="m">${f(idx.reduce((t, x) => t + x.baza, 0))}</td><td class="m">${f(idx.reduce((t, x) => t + num(x.edv), 0))}</td></tr></tbody></table>` : ''}
    ${arr('e2').length ? bas(2, 'Bölmə 2. Kənd təsərrüfatı məhsullarının pərakəndə satışı üçün alınmış malların hərəkəti') + siy('e2', LST.e2) : ''}
    ${var_(EDV_E3, e3) ? bas(3, 'Bölmə 2. Əlavə dəyər vergisi cəlb olunan dövriyyə barədə məlumat') + ced(EDV_E3, e3) : ''}
    ${var_(EDV_E4, e4) ? bas(4, 'Bölmə 2. Əlavə dəyər vergisinə "0" (sıfır) dərəcəsi ilə cəlb olunan dövriyyə barədə məlumat') + ced(EDV_E4, e4) : ''}
    ${var_(EDV_E5, e5) ? bas(5, 'Bölmə 2. Əlavə dəyər vergisindən azad olunan dövriyyə barədə məlumat') + ced(EDV_E5, e5) : ''}
    ${arr('e6').length ? bas(6, 'Bölmə 2. 01.01.2001-ci il tarixinə kreditor qalıq üzrə aparılmış ödənişlər barədə məlumat') + siy('e6', LST.e6) : ''}
    ${arr('e7').length ? bas(7, 'Bölmə 2. Qeyri-rezidentin büdcəyə ödədiyi ƏDV məbləğləri barədə məlumat') + siy('e7', LST.e7) : ''}
    ${arr('e8a').length || arr('e8b').length ? bas(8, 'Bölmə 2. "0" (sıfır) dərəcə ilə ƏDV-yə cəlb edilmə haqqında Sertifikatlar barədə məlumat') + siy('e8a', LST.e8a) + siy('e8b', LST.e8b) : ''}
    ${arr('e9').length ? bas(9, 'Bölmə 2. Obyektlər barədə məlumat') + siy('e9', LST.e9) : ''}
    ${arr('e10a').length || arr('e10b').length ? bas(10, 'Bölmə 2. Sənaye parkının rezidentinin qeydiyyat şəhadətnamələri barədə məlumat') + siy('e10a', LST.e10a) + siy('e10b', LST.e10b) : ''}
    <p class="qeyd">${esc(CFG.FIRMA_ADI)} proqramında hazırlanıb, ${fd(today())}. Hazırlıq sənədidir: rəsmi bəyannamə e-taxes.gov.az portalında təqdim edilir.</p>
    <script>onload=()=>setTimeout(()=>print(),300)<\/script></body></html>`);
  w.document.close();
}

/* ---------- Ödəmə mənbəyində tutulan vergi bəyannaməsi (rüblük) ----------
   Sütunlar: g — gəlir məbləği, v — vergi məbləği. Yarpaq sətirlər Əlavə 1/2-dəki siyahıdan (sətir koduna görə) dolur. */
const OMV_ANA = [
  ['h1', 'Bölmə 2. Verginin hesablanması', 'gv'],
  ['1600', 'Dövlət sosial təminat sistemi vasitəsilə ödənilən pensiyalar istisna edilməklə, digər pensiyalar üzrə', 'a', 'gv'],
  ['1601', 'Vəkil qurumlarının vəkillərinə vəkillik fəaliyyəti ilə bağlı və mediasiya təşkilatlarının mediatorlara mülki-hüquqi müqavilələr əsasında ödənilən xidmət haqları üzrə', 'a', 'gv'],
  ['1602', 'Vergi ödəyicisi kimi uçotda olmayan, VÖEN təqdim etməyən fiziki şəxslərə xidmət (iş) haqları, habelə muzdlu işçi olmayan fiziki şəxslərə maddi yardım, mükafat və təqaüdlər üzrə', 'c', 'gv'],
  ['1602.1', 'Vergi ödəyicisi kimi uçotda olmayan fiziki şəxslərin göstərdiyi xidmətlərə (işlərə) görə onlara ödənilən gəlirlər', 'a', 'gv'],
  ['1602.2', 'Muzdlu işçi kimi cəlb edilməyən fiziki şəxslərə ödənilən maddi yardım, mükafat və təqaüdlər', 'a', 'gv'],
  ['1603', 'Təsisçiyə ödənişlər üzrə', 'c', 'gv'], ['1603.1', 'Dividend gəlirləri', 'c', 'gv'], ['1603.1.1', 'Rezident şəxslərin müvafiq gəlirləri üzrə', 'a', 'gv'],
  ['1603.1.2', 'Qeyri-rezidentin AR-da müvafiq gəlirləri üzrə', 'a', 'gv'],
  ['1603.2', 'Cəmiyyətin fəaliyyəti zamanı əldə edilmiş aktivlərdən, o cümlədən pul vəsaitlərindən təsərrüfat fəaliyyətinin məqsədlərindən kənar məqsədlər üçün təsisçiyə verilən, habelə təsisçinin digər şəxslərə olan borclarının əvəzinə ödənilən məbləğ', 'a', 'gv'],
  ['1604', 'Faiz gəlirləri üzrə', 'c', 'gv'], ['1604.1', 'Rezident fiziki şəxslərin və qeyri-rezident fiziki şəxsin AR-dakı daimi nümayəndəliyinin müvafiq gəlirləri üzrə (maliyyə lizinqi istisna olmaqla)', 'a', 'gv'],
  ['1604.2', 'Qeyri-rezidentin AR-da müvafiq gəlirləri üzrə', 'a', 'gv'],
  ['1605', 'Həyatın yığım sığortası üzrə müqavilə 3 il başa çatmadan xitam verildikdə ödənilən sığorta haqları ilə sığorta ödənişləri arasındakı fərq', 'a', 'gv'],
  ['1606', 'Royaltilərdən gəlir üzrə', 'c', 'gv'], ['1606.1', 'Rezident şəxslərin və qeyri-rezidentin AR-dakı daimi nümayəndəliyinin müvafiq gəlirləri üzrə', 'c', 'gv'],
  ['1606.1.1', 'Hüquqi şəxslər üzrə', 'a', 'gv'], ['1606.1.2', 'Fiziki şəxslər üzrə', 'a', 'gv'], ['1606.2', 'Qeyri-rezidentin AR-da müvafiq gəlirləri üzrə', 'a', 'gv'],
  ['1607', 'Daşınan və daşınmaz əmlak üçün ödənilən icarə haqqı üzrə', 'c', 'gv'], ['1607.1', 'Rezident şəxslərin müvafiq gəlirləri üzrə', 'c', 'gv'],
  ['1607.1.1', 'Hüquqi şəxslər üzrə', 'a', 'gv'], ['1607.1.2', 'Fiziki şəxslər üzrə (14%)', 'a', 'gv', 0.14], ['1607.2', 'Qeyri-rezidentin AR-da müvafiq gəlirləri üzrə', 'a', 'gv'],
  ['1608', 'Qeyri-rezidentin Azərbaycan mənbəyindən əldə olunan və AR-dakı daimi nümayəndəliyinə aid olmayan ümumi gəlirləri', 'c', 'gv'],
  ['1608.1', 'Riskin sığortası və təkrar sığortası ilə bağlı sığorta ödənişləri', 'a', 'gv'], ['1608.2', 'Beynəlxalq rabitə həyata keçirilərkən rabitə xidmətləri üçün ödəmələr', 'a', 'gv'],
  ['1608.3', 'Beynəlxalq daşımalar həyata keçirilərkən nəqliyyat xidmətləri üçün ödəmələr', 'a', 'gv'],
  ['1608.4', 'Muzdlu işlə əlaqədar alınan gəlirlər istisna olmaqla, işlərin görülməsindən və xidmətlərin göstərilməsindən əldə olunan gəlirlər', 'c', 'gv'],
  ['1608.4.1', 'Azərbaycan Respublikasında iş görülməsindən və xidmət göstərilməsindən gəlir', 'a', 'gv'],
  ['1608.4.2', 'VM 13.2.23 — Azərbaycanda saxlanılan və ya istifadə edilən əmlakın təqdim edilməsindən gəlir (royalti istisna olmaqla)', 'a', 'gv'],
  ['1608.4.3', 'Azərbaycandakı daşınmaz əmlakdan əldə edilən gəlir, o cümlədən bu əmlakda iştirak payının təqdim edilməsindən gəlir (icarə istisna olmaqla)', 'a', 'gv'],
  ['1608.4.4', 'Aktivlərinin 50%-dən çoxu Azərbaycandakı daşınmaz əmlakdan ibarət olan müəssisələrin səhmlərinin və ya iştirak payının təqdim edilməsindən gəlir', 'a', 'gv'],
  ['1608.4.5', 'Azərbaycanda fəaliyyətlə bağlı və Azərbaycan mənbəyindən əldə edilən digər gəlirlər', 'a', 'gv'],
  ['1608.5', 'VM 128 — güzəştli vergi tutulan ölkələrdə və ərazilərdə təsis edilmiş şəxslərə, onların filial və nümayəndəliklərinə, habelə oradakı bank hesablarına birbaşa və ya dolayısı ilə edilən ödənişlər', 'c', 'gv'],
  ['1608.5.1', 'Alınmış mallara görə ödəmələr', 'a', 'gv'], ['1608.5.2', 'Göstərilmiş iş və xidmətlərə görə ödənişlər', 'a', 'gv'],
  ['1608.6', 'Rezidentlər tərəfindən qeyri-rezident şəxslərə məxsus elektron pul kisəsində yaradılan hesaba pul köçürülərkən bankın köçürdüyü məbləğdən', 'a', 'gv'],
  ['1609', 'Qeyri-rezidentin daimi nümayəndəliyinin xalis mənfəətindən həmin qeyri-rezidentə köçürülən (verilən) məbləğlər', 'a', 'gv'],
  ['1610', 'Vergi ödəyicisi kimi uçotda olmayan fiziki şəxslərin "Nağdsız hesablaşmalar haqqında" Qanunun 3.5-ci maddəsində göstərilən malların təqdim edilməsindən əldə edilən gəlirləri (xərclər çıxılmadan)', 'a', 'gv'],
  ['1611', 'CƏMİ', 'f', 'gv'],
  ['1612', 'Güzəştlər və azadolmalar (1612.1 + … + 1612.7)', 'c', 'gv'],
  ['1612.1', 'VM 102.1-ci maddəsinə əsasən ödənilən gəlirlər ("Muzdlu işçilərə ödənilən gəlirlər istisna olmaqla")', 'c', 'gv'],
  ['1612.1.1', 'VM 102.1.22-1 — güzəşt tətbiq edilən dividend gəlirləri', 'a', 'gv'], ['1612.1.2', 'VM 102.1.22-2 — güzəşt tətbiq edilən dividend, diskont və faiz gəlirləri', 'a', 'gv'],
  ['1612.1.3', 'VM 102.1.11-1 — güzəşt tətbiq edilən dividend gəlirləri', 'a', 'gv'], ['1612.1.4', 'VM 102.1.22-3 — güzəşt tətbiq edilən faiz gəlirləri', 'a', 'gv'],
  ['1612.1.5', 'VM 102.1.22-4 — güzəşt tətbiq edilən faiz gəlirləri', 'a', 'gv'],
  ['1612.2', 'İkiqat vergitutmanın aradan qaldırılması haqqında beynəlxalq müqavilələrdə nəzərdə tutulan azadolma və ya aşağı dərəcə ilə əlaqədar azaldılan vergi məbləği', 'a', 'gv'],
  ['1612.3', 'Formula 1 və Formula 2 yarışlarına aid qeyri-maddi aktivlər üzrə qeyri-rezident hüquqi şəxsə ödənilən royalti gəlirləri', 'a', 'gv'],
  ['1612.4', 'VM 106.1.14-1 — güzəşt tətbiq edilən dividend gəlirləri', 'a', 'gv'], ['1612.5', 'VM 227.3 — işğaldan azad edilmiş ərazinin rezidenti olan hüquqi şəxslərin səhmdarlarının dividend gəlirləri', 'a', 'gv'],
  ['1612.6', 'VM 122.5 — azad olunan dividend gəlirləri', 'a', 'gv'], ['1612.7', 'VM 106.10 — güzəşt tətbiq edilən dividend gəlirləri', 'a', 'gv'],
  ['1613', 'Büdcəyə ödənilməli vergi məbləği (1611 − 1612)', 'f', 'v']];
const OMV_KODLAR = OMV_ANA.filter(x => x[2] === 'a').map(x => x[0]);
const rubAy = r => { const [y, q_] = r.split('-'); return [1, 2, 3].map(i => `${y}-${String((+q_ - 1) * 3 + i).padStart(2, '0')}-01`); };
async function pageOmv(params) {
  const indi = new Date(), kecRub = (() => { const m = indi.getMonth() - 3; const d = new Date(indi.getFullYear(), m, 1); return `${d.getFullYear()}-${Math.floor(d.getMonth() / 3) + 1}`; })();
  const r = params.get('r') || kecRub, [il, rb] = r.split('-').map(Number), aylar = rubAy(r), w = canWrite(), A = await ayarlar();
  const rublar = Array.from({ length: 8 }, (_, i) => { const d = new Date(indi.getFullYear(), indi.getMonth() - i * 3, 1); return `${d.getFullYear()}-${Math.floor(d.getMonth() / 3) + 1}`; });
  shell('omv', 'ÖMV bəyannaməsi', `${il}, ${rb}-ci rüb`, `<select class="in" id="orb" style="width:auto">${rublar.map(x => `<option value="${x}" ${x === r ? 'selected' : ''}>${x.split('-')[0]}, ${x.split('-')[1]}-ci rüb</option>`).join('')}</select>
    <button class="btn primary" id="opdf">${ico('print')}PDF</button>`);
  $('#orb').onchange = e => { location.hash = '#/omv?r=' + e.target.value; };
  const acar = 'omvb_' + r, O = (() => { try { return JSON.parse(A[acar] || '{}'); } catch (_) { return {}; } })();
  // Ayarlardakı fiziki şəxsə icarə — Əlavə 1-də həmişə Ayarlardan götürülən sətir (rüb = 3 ay × aylıq icarə, 14%)
  const icare = r2(num(A.icare_aylik) * 3), rubSon = ayinSonu(aylar[2]);
  const ayarSetir = () => icare > 0 && !O.icare_yox ? { kod: '1607.1.2', status: 'Vətəndaş', ad: A.icare_veren || '', dogum: A.icare_dogum ? fd(A.icare_dogum) : '', voen: A.icare_voen || '',
    fin: (A.icare_fin || '').toUpperCase(), olke: 'Azərbaycan Respublikası', gelir: String(icare), vergi: String(r2(icare * 0.14)), dovr: aylar[2].slice(5, 7) + aylar[2].slice(0, 4), tarix: fd(rubSon), ayar: 1 } : null;
  if (Array.isArray(O.e1)) O.e1 = O.e1.filter(x => !x.teklif);   // köhnə təklif sətirləri
  const yaz = async () => { try { await ayarYaz(A, acar, JSON.stringify(O)); S.cache.ayar = null; ciz(); } catch (er) { fail(er); } };
  const arr = k => k === 'e1' && ayarSetir() ? [ayarSetir(), ...(Array.isArray(O.e1) ? O.e1 : [])] : Array.isArray(O[k]) ? O[k] : [];
  const yer = (k, i) => k === 'e1' && ayarSetir() ? i - 1 : i;   // ekrandakı sıra → saxlanan siyahıdakı sıra
  const SAH1 = [['kod', 'Sətrin kodu', 0, 1], ['status', 'Hüquqi status'], ['ad', 'Hüquqi və ya fiziki şəxsin adı'], ['dogum', 'Doğum tarixi'], ['voen', 'VÖEN-i və ya öz ölkəsindəki VÖEN-i'],
    ['fin', 'FİN'], ['olke', 'Rezident olduğu ölkə'], ['gelir', 'Gəlir məbləği', 1], ['vergi', 'Vergi məbləği', 1], ['dovr', 'Ödənişin aid olduğu dövr (AAİİİİ)'], ['tarix', 'Ödəniş tarixi']];
  const SAH2 = [['kod', 'Sətrin kodu', 0, 1], ['ad', 'Adı'], ['olke', 'Ölkə'], ['voen', 'Öz ölkəsindəki VÖEN-i'], ['gelir', 'Gəlir məbləği', 1], ['vergi', 'Vergi məbləği', 1], ['tarix', 'Ödəniş tarixi']];
  const SIY = [['e1', 'Əlavə № 1 — ödəmə mənbəyində vergi tutulan rezident şəxslər', SAH1], ['e2a', 'Əlavə № 2, Bölmə 2 — qeyri-rezident hüquqi şəxslər', SAH2],
    ['e2b', 'Əlavə № 2, Bölmə 3 — qeyri-rezident fiziki şəxslər', SAH2], ['e2c', 'Əlavə № 2, Bölmə 4 — güzəştli vergi tutulan ölkələrə və ya ərazilərə edilən ödənişlər', SAH2]];
  const ciz = () => {
    const kodCem = (kod, s) => r2(SIY.reduce((t, [k]) => t + arr(k).filter(x => x.kod === kod).reduce((a, x) => a + num(String(x[s] || '').replace(',', '.')), 0), 0));
    const AUTO = Object.fromEntries(OMV_KODLAR.map(k => [k, c => kodCem(k, c === 'g' ? 'gelir' : 'vergi') || null]));
    const g = edvCalc(OMV_ANA, '', O, AUTO, { '1611': (gg, c) => r2(OMV_ANA.filter(x => /^16(0\d|10)$/.test(x[0])).reduce((t, x) => t + gg(x[0], c), 0)),
      '1613': gg => bMax0(gg('1611', 'v') - gg('1612', 'v')) });
    let hamisi = false; try { hamisi = localStorage.getItem('beyan_hamisi') === '1'; } catch (_) {}
    const doldu = key => O[key] != null && O[key] !== '';
    const ES = new Set(['1607', '1607.1', '1607.1.2', '1611', '1612', '1613']);
    let gizli = 0, cedvel = '';
    OMV_ANA.forEach(([k, ad, n, cols]) => {
      if (k[0] === 'h') return;
      const bos = ['g', 'v'].every(c => !g(k, c)) && !['g', 'v'].some(c => doldu(k + ':' + c));
      if (!hamisi && bos && !ES.has(k)) { gizli++; return; }
      const hes_ = n === 'c' || n === 'f';
      cedvel += `<tr class="${hes_ ? 'cem' : ''}"><td class="muted">${k}</td><td style="padding-left:${10 + (k.split('.').length - 1) * 14}px">${ad}</td>
        ${['g', 'v'].map(c => { if (!cols.includes(c)) return '<td></td>'; const key = k + ':' + c;
          if (hes_ || !w) return `<td class="n"><b>${fmt(g(k, c), 2)}</b></td>`;
          return `<td class="n"><input class="in" data-ok="${key}" value="${doldu(key) ? esc(O[key]) : ''}" placeholder="${fmt(g.avto(k, c), 2)}" style="text-align:right;padding:4px 8px;width:130px${doldu(key) ? ';border-color:#c96a0c' : ''}"></td>`; }).join('')}</tr>`;
    });
    const siyahi = (k, sah) => `<div style="overflow-x:auto"><table class="t" data-flt="0"><thead><tr>${sah.map(s => `<th>${s[1]}</th>`).join('')}${w ? '<th></th>' : ''}</tr></thead><tbody>
      ${arr(k).map((r_, i) => r_.ayar ? `<tr style="background:#f0f7ff">${sah.map(s => `<td class="${s[2] ? 'n' : ''}">${esc(r_[s[0]] || '')}</td>`).join('')}${w ? `<td style="width:40px"><button class="btn sm" id="oicyox" title="Bu rüb üçün çıxar">✕</button></td>` : ''}</tr>` : `<tr>${sah.map(s => `<td>${!w ? esc(r_[s[0]] || '') : s[3]
        ? `<select class="in" data-ol="${k}:${i}:${s[0]}" style="padding:4px 6px;min-width:100px"><option value=""></option>${OMV_KODLAR.map(c => `<option ${r_[s[0]] === c ? 'selected' : ''}>${c}</option>`).join('')}</select>`
        : `<input class="in" data-ol="${k}:${i}:${s[0]}" value="${esc(r_[s[0]] || '')}" style="padding:4px 8px;min-width:${s[2] ? 100 : 110}px${s[2] ? ';text-align:right' : ''}">`}</td>`).join('')}
        ${w ? `<td style="width:40px"><button class="btn sm" data-olsil="${k}:${i}" title="Sil">✕</button></td>` : ''}</tr>`).join('') || `<tr><td colspan="${sah.length + 1}" class="muted">Yoxdur</td></tr>`}</tbody></table></div>
      ${k === 'e1' && ayarSetir() ? `<p class="muted" style="font-size:12px;margin:6px 0 0">Mavi sətir <a href="#/ayarlar?t=vergi">Ayarlar → Vergi və ödənişlər</a>dəki icarədən götürülür (3 ay × aylıq icarə, 14%; ödəniş tarixi — rübün son günü). Dəyişmək üçün Ayarlarda düzəldin.${!A.icare_fin ? ' <b>FİN Ayarlarda yazılmayıb.</b>' : ''}</p>` : ''}
      ${k === 'e1' && O.icare_yox && icare > 0 && w ? '<p style="margin:6px 0 0"><button class="btn sm" id="oicgeri">Ayarlardakı icarəni geri qaytar</button></p>' : ''}
      ${w ? `<button class="btn sm" data-olyeni="${k}" style="margin-top:8px">+ Sətir</button>` : ''}`;
    const sonT = (() => { const d = new Date(il, rb * 3, 20); return fd(iso(d)); })();
    $('#page').innerHTML = `
      <div style="display:flex;justify-content:flex-end;margin-bottom:10px"><button class="btn" id="bham">${hamisi ? 'Yalnız əsas və dolu sətirlər' : 'Bütün sətirlər'}</button></div>
      <div class="grid kpis">
        <div class="card kpi"><div class="lbl">Cəmi gəlir (1611)</div><div class="val">${man(g('1611', 'g'))}</div></div>
        <div class="card kpi"><div class="lbl">Hesablanmış vergi (1611)</div><div class="val">${man(g('1611', 'v'))}</div></div>
        <div class="card kpi"><div class="lbl">Büdcəyə ödənilməli (1613)</div><div class="val">${man(g('1613', 'v'))}</div><div class="cmp">son tarix ${sonT}</div></div></div>
      <div class="tbl-wrap" style="margin-top:16px"><table class="t beyan" data-flt="0"><thead><tr><th style="width:80px">Sətir</th><th>Göstərici</th><th class="n" style="width:150px">Gəlir məbləği</th><th class="n" style="width:150px">Vergi məbləği</th></tr></thead><tbody>${cedvel}</tbody></table></div>
      ${SIY.map(([k, bas, sah]) => `<div class="card" style="margin-top:16px;padding:16px 18px"><h3 style="margin:0 0 4px">${bas}</h3>
        <p class="muted" style="font-size:12.5px;margin:0 0 10px">Hər sətrin kodunu seçin — məbləğlər bəyannamənin həmin sətrinə özü keçir.</p>${siyahi(k, sah)}</div>`).join('')}
      <p class="muted" style="font-size:12.5px">Muzdlu işçilərin əmək haqqından tutulan vergi bu bəyannaməyə yox, vahid bəyannaməyə düşür. Bu hesabat bəyannamənin hazırlanması üçündür; göstəricilər e-taxes.gov.az portalındakı formaya köçürülür.</p>`;
    if (!hamisi && gizli) $('#bham').textContent = `Bütün sətirlər (${gizli} gizli)`;
    $$('[data-ok]').forEach(el => el.onchange = () => { const v = el.value.trim().replace(/\s/g, '').replace(',', '.'); if (v && isNaN(+v)) return toast('Rəqəm yazın');
      if (v) O[el.dataset.ok] = v; else delete O[el.dataset.ok]; yaz(); });
    $$('[data-ol]').forEach(el => el.onchange = () => { const [k, i0, s] = el.dataset.ol.split(':'), i = yer(k, +i0); O[k] = Array.isArray(O[k]) ? O[k] : []; O[k][i][s] = el.value.trim();
      const x = O[k][i]; if (s === 'gelir' && x.kod === '1607.1.2' && !x.vergi) x.vergi = String(r2(num(x.gelir.replace(',', '.')) * 0.14)); yaz(); });
    $$('[data-olyeni]').forEach(el => el.onclick = () => { const k = el.dataset.olyeni; O[k] = Array.isArray(O[k]) ? O[k] : []; O[k].push({}); yaz(); });
    $$('[data-olsil]').forEach(el => el.onclick = () => { const [k, i] = el.dataset.olsil.split(':'); O[k].splice(yer(k, +i), 1); yaz(); });
    if ($('#oicyox')) $('#oicyox').onclick = () => { O.icare_yox = 1; yaz(); };
    if ($('#oicgeri')) $('#oicgeri').onclick = () => { delete O.icare_yox; yaz(); };
    $('#bham').onclick = () => { try { localStorage.setItem('beyan_hamisi', hamisi ? '0' : '1'); } catch (_) {} ciz(); };
    $('#opdf').onclick = () => omvPdf({ A, il, rb, g, O, SIY, arr, kodCem });
  };
  ciz();
}
function omvPdf({ A, il, rb, g, O, SIY, arr, kodCem }) {
  const w = window.open('', '_blank'); if (!w) return toast('Brauzer yeni pəncərənin açılmasına icazə vermir. Brauzer ayarlarında bu sayt üçün icazə verin', 5000);
  const f = n => fmt(n, 2), ad = A.firma_adi || S.magaza.ad, dovr = `${il}, ${rb}-ci rüb`;
  const set = OMV_ANA.filter(x => x[0][0] !== 'h').map(([k, t, n, cols]) => `<tr class="${(n === 'c' || n === 'f') && !k.includes('.') ? 'b' : ''}"><td>${k}. ${esc(t)}</td><td class="m">${cols.includes('g') ? f(g(k, 'g')) : ''}</td><td class="m">${f(g(k, 'v'))}</td></tr>`).join('');
  const el = (k, bas, sah) => arr(k).length ? `<div class="pb"></div><h1 style="font-size:18px">Ödəmə mənbəyində tutulan vergi bəyannaməsinə ${bas.split(' — ')[0].replace('Əlavə № ', 'Əlavə ')}</h1>
    <table class="info"><tr><td>VÖEN</td><td>${esc(A.firma_voen || '')}</td></tr><tr><td>Vergi dövrü</td><td>${dovr}</td></tr></table><div class="bl">${esc(bas.split(' — ')[1] || bas)}</div>
    <table><thead><tr>${sah.map(s => `<th>${s[1]}</th>`).join('')}</tr></thead><tbody>${arr(k).map(r_ => `<tr>${sah.map(s => `<td class="${s[2] ? 'm' : ''}">${esc(r_[s[0]] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table>
    <div class="hs">Təsnifatı verilən sətir üzrə CƏM</div><table><thead><tr><th>Sətrin kodu</th><th class="m">Gəlir məbləği cəmi</th><th class="m">Vergi məbləği cəmi</th></tr></thead><tbody>
    ${[...new Set(arr(k).map(x => x.kod).filter(Boolean))].map(c => `<tr><td>${c}</td><td class="m">${f(arr(k).filter(x => x.kod === c).reduce((t, x) => t + num(String(x.gelir || '').replace(',', '.')), 0))}</td><td class="m">${f(arr(k).filter(x => x.kod === c).reduce((t, x) => t + num(String(x.vergi || '').replace(',', '.')), 0))}</td></tr>`).join('')}</tbody></table>` : '';
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(ad)} — ÖMV bəyannaməsi ${dovr}</title><style>
    body{font:12px/1.4 "Times New Roman",serif;color:#000;margin:28px}h1{text-align:center;font-size:22px;margin:0 0 18px}
    .bl{border:1px solid #000;background:#eee;text-align:center;font-weight:700;font-size:15px;padding:4px;margin:16px 0 8px}.hs{border:1px solid #000;background:#eee;text-align:center;font-weight:700;padding:3px;margin:14px 0 6px}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #000;padding:3px 6px;vertical-align:top}th{font-size:11px}.m{width:120px;text-align:right;white-space:nowrap}
    tr.b td{font-weight:700}.info td{border:0;padding:2px 6px}.info td:first-child{font-weight:700;width:260px}.qeyd{margin-top:24px;font-size:11px;color:#444}
    @page{size:A4;margin:14mm}.pb{page-break-before:always}</style></head><body>
    <h1>Ödəmə mənbəyində tutulan vergi bəyannaməsi</h1>
    <div class="bl">Bölmə 1. Vergi ödəyicisi haqqında ümumi məlumat</div>
    <table class="info"><tr><td>Vergi dövrü</td><td>${dovr}</td></tr><tr><td>VÖEN</td><td>${esc(A.firma_voen || '')}</td></tr><tr><td>Vergi ödəyicisinin adı</td><td>${esc(ad)}</td></tr></table>
    <div class="bl">Bölmə 2. Verginin hesablanması</div>
    <table><thead><tr><th>Göstəricilər</th><th class="m">Gəlir məbləği (manatla)</th><th class="m">Vergi məbləği (manatla)</th></tr></thead><tbody>${set}</tbody></table>
    ${SIY.map(([k, bas, sah]) => el(k, bas, sah)).join('')}
    <p class="qeyd">${esc(CFG.FIRMA_ADI)} proqramında hazırlanıb, ${fd(today())}. Hazırlıq sənədidir: rəsmi bəyannamə e-taxes.gov.az portalında təqdim edilir.</p>
    <script>onload=()=>setTimeout(()=>print(),300)<\/script></body></html>`);
  w.document.close();
}

/* ---------- Müqavilələr: şablonlar, bağlı sənədlər (protokol, akt, hesab-faktura, ləğv) ---------- */
// Rəqəmi sözlə (Azərbaycan dili)
const SOZ_1 = ['', 'bir', 'iki', 'üç', 'dörd', 'beş', 'altı', 'yeddi', 'səkkiz', 'doqquz'], SOZ_10 = ['', 'on', 'iyirmi', 'otuz', 'qırx', 'əlli', 'altmış', 'yetmiş', 'səksən', 'doxsan'];
function sozle(n) {
  n = Math.floor(Math.abs(n)); if (!n) return 'sıfır';
  const uc = x => { const y = Math.floor(x / 100), o = Math.floor(x % 100 / 10), b = x % 10;
    return [y ? (y > 1 ? SOZ_1[y] + ' ' : '') + 'yüz' : '', SOZ_10[o], SOZ_1[b]].filter(Boolean).join(' '); };
  const h = [[1e9, 'milyard'], [1e6, 'milyon'], [1e3, 'min']], s = [];
  for (const [d, ad] of h) { const k = Math.floor(n / d); if (k) { s.push(uc(k) + ' ' + ad); n %= d; } }
  if (n) s.push(uc(n));
  return s.join(' ');
}
const manatSoz = v => { const t = Math.round(num(v) * 100), m = Math.floor(t / 100), q = t % 100; const s = sozle(m); return `${s[0].toLocaleUpperCase('az') + s.slice(1)} manat, ${String(q).padStart(2, '0')} qəpik`; };
// "2026-cı il" şəkilçisi — rəqəmin oxunuşunun son sözünə görə
function ilSekilci(y) {
  y = +y; const b = y % 10, o = Math.floor(y % 100 / 10);
  if (b) return ['', 'ci', 'ci', 'cü', 'cü', 'ci', 'cı', 'ci', 'ci', 'cu'][b];
  if (o) return ['', 'cu', 'ci', 'cu', 'cı', 'ci', 'cı', 'ci', 'ci', 'cı'][o];
  return y % 1000 ? 'cü' : 'ci';
}
const tarixYazi = d => { if (!d) return '“__” ________ 20__-ci il'; const [y, m, g] = d.split('-'); return `“${g}” ${AYLAR[+m - 1].toLocaleLowerCase('az')} ${y}-${ilSekilci(y)} il`; };
const fsVoen = v => String(v || '').replace(/\D/g, '').slice(-1) === '2';
// Tərəf: biz (Ayarlar → Rekvizitlər) və ya qarşı tərəf (müqavilədə yazılır)
const TERAF_XANA = [['ad', 'Adı (MMC üçün dırnaqsız, FS üçün soyad, ad, ata adı)'], ['voen', 'VÖEN'], ['unvan', 'Ünvan'], ['rehber', 'Rəhbər (soyad, ad, ata adı)'], ['vezife', 'Rəhbərin vəzifəsi'],
  ['telefon', 'Telefon'], ['bank', 'Bank (filialı ilə)'], ['bank_kod', 'Bankın kodu'], ['bank_voen', 'Bankın VÖEN-i'], ['hh', 'Hesab (H/h, IBAN)'], ['mh', 'Müxbir hesab (M/h)'], ['swift', 'SWIFT']];
const bizTeraf = A => ({ ad: A.firma_adi || S.magaza.ad, voen: A.firma_voen || '', unvan: A.firma_unvan || '', rehber: A.direktor || '', vezife: A.rehber_vezife || 'Direktor', telefon: A.firma_telefon || '',
  bank: A.bank_adi || '', bank_kod: A.bank_kod || '', bank_voen: A.bank_voen || '', hh: A.iban || '', mh: A.bank_mh || '', swift: A.bank_swift || '', fs: fsMi(A) });
const tAd = P => { if (P.fs) return `Fərdi sahibkar ${P.ad}`; const a = String(P.ad || '').replace(/["“”«»]/g, '').trim(), m = a.match(/^(.*?)\s+((?:BOKT\s+)?(?:MMC|ASC|QSC|MTK|BOKT|LLC|İB|PHŞ))$/i);
  return m ? `“${m[1]}” ${m[2]}` : `“${a}”`; };
// Azərbaycan dilində şəkilçi ahəngi: “Rol”a/ə, “Rol”ın/in/un/ün ...
const SAIT = 'aıoueəiöü', ARXA = 'aıou';
function rolEk(w, e) {
  const sait = [...w.toLocaleLowerCase('az')].filter(c => SAIT.includes(c)), son = sait[sait.length - 1] || 'a', saitle = SAIT.includes(w.slice(-1).toLocaleLowerCase('az'));
  const arxa = ARXA.includes(son), dod = { a: 'ı', ı: 'ı', o: 'u', u: 'u', e: 'i', ə: 'i', i: 'i', ö: 'ü', ü: 'ü' }[son];
  if (/^n?[ıiuü]n$/.test(e)) return (saitle ? 'n' : '') + dod + 'n';
  if (/^y?[aə]$/.test(e)) return (saitle ? 'y' : '') + (arxa ? 'a' : 'ə');
  if (/^d[aə]n$/.test(e)) return arxa ? 'dan' : 'dən';
  if (/^d[aə]$/.test(e)) return arxa ? 'da' : 'də';
  return e;
}
const ekDuzelt = h => h.replace(/“([^”<]{2,40})”(nın|nin|nun|nün|ın|in|un|ün|ya|yə|dan|dən|da|də|a|ə)(?![a-zəıöüşçğ])/g, (m, w, e) => `“${w}”${rolEk(w, e)}`);
const muqAdDat = nov => ((MQ_SABLON[nov] || {}).ad || 'müqavilə').replace(/\s*\(.*\)$/, '').toLocaleLowerCase('az').replace(/si$/, 'sinə');
const muqIst = M => M ? `${tarixYazi(M.tarix)} tarixli ${esc(M.nomre || '')} saylı ${muqAdDat(M.nov)}` : 'müqaviləyə';
const tQisa = P => P.fs ? P.ad : tAd(P);
const soyadIn = s => { const p = String(s || '').trim().split(/\s+/); return p.length > 1 ? `${p[1][0]}.${p[2] ? p[2][0] + '.' : ''}${p[0]}` : (p[0] || ''); };
// Preambuladakı tərəf ifadəsi
const tPre = (P, r) => P.fs ? `Fərdi sahibkar kimi fəaliyyət göstərən ${esc(P.ad)} (VÖEN: ${esc(P.voen)}) (bundan sonra “${r}” adlandırılacaq)`
  : `Nizamnamə əsasında fəaliyyət göstərən ${esc(tAd(P))}-nin${P.voen ? ` (VÖEN: ${esc(P.voen)})` : ''} ${esc((P.vezife || 'direktor').toLocaleLowerCase('az'))}u ${esc(P.rehber || '________________')} şəxsində (bundan sonra “${r}” adlandırılacaq)`;
const rekvBlok = (P, r) => `<td><b>“${r.toLocaleUpperCase('az')}”</b><br><b>${esc(tAd(P))}</b>
  ${P.unvan ? `<br>Ünvan: ${esc(P.unvan)}` : ''}${P.voen ? `<br>VÖEN: ${esc(P.voen)}` : ''}${P.telefon ? `<br>Telefon: ${esc(P.telefon)}` : ''}
  ${P.bank ? `<br>Bank: ${esc(P.bank)}` : ''}${P.bank_kod ? `<br>Kod: ${esc(P.bank_kod)}` : ''}${P.bank_voen ? `<br>Bankın VÖEN-i: ${esc(P.bank_voen)}` : ''}
  ${P.hh ? `<br>H/h: ${esc(P.hh)}` : ''}${P.mh ? `<br>M/h: ${esc(P.mh)}` : ''}${P.swift ? `<br>SWIFT: ${esc(P.swift)}` : ''}
  <br><br>${P.fs ? 'Fərdi sahibkar' : esc(P.vezife || 'Direktor')}: _______________ ${esc(soyadIn(P.fs ? P.ad : P.rehber))}<br>${P.fs ? '' : 'M.Y.'}</td>`;
const imzaBlok = (D, basliq) => `<h3>${basliq || 'TƏRƏFLƏRİN ÜNVANLARI, BANK REKVİZİTLƏRİ VƏ İMZALARI'}</h3><table class="rk"><tr>${rekvBlok(D.A, D.rA)}${rekvBlok(D.B, D.rB)}</tr></table>`;
const qisaImza = D => `<table class="rk im"><tr><td><b>${D.rA}:</b><br>${esc(tQisa(D.A))}<br><br>${D.A.fs ? 'Sahibkar' : esc(D.A.vezife || 'Direktor')}: _______________<br><small>(İmza/Möhür)</small></td>
  <td><b>${D.rB}:</b><br>${esc(tQisa(D.B))}<br><br>${D.B.fs ? 'Sahibkar' : esc(D.B.vezife || 'Direktor')}: _______________<br><small>(İmza/Möhür)</small></td></tr></table>`;
// Mətn: "# başlıq" — maddə başlığı, qalanı abzas
const metn = s => s.trim().split('\n').map(x => x.trim()).filter(Boolean).map(x => x[0] === '#' ? `<h3>${x.slice(1).trim()}</h3>` : `<p>${x}</p>`).join('');
// Şablonlar. f — xüsusi xanalar [açar, ad, default, növ], el — mallar cədvəli var, bag — bağlı sənəddir
const MQ_SABLON = {
  alqi: { ad: 'Alqı-satqı müqaviləsi', qisa: 'Mal satışı — Qiymətlərin razılaşma protokolu ilə', rol: ['Satıcı', 'Alıcı'], nomreOn: '',
    f: [['odenis_gun', 'Ödəniş müddəti (gün)', '30'], ['qusur_gun', 'Qüsur bildirmə müddəti (gün)', '14'], ['cerime', 'Gecikmə cəriməsi (% gündə)', '0.1'], ['cerime_max', 'Cərimənin həddi (%)', '10'],
      ['muddet', 'Müqavilənin müddəti (il)', '1'], ['tehvil', 'Malın götürüldüyü yer', '“Satıcı”nın satış məntəqəsindən'], ['edv', 'ƏDV', 'Malın qiymətinə daxil deyil', ['Malın qiymətinə daxil deyil', 'Malın qiymətinə daxildir', 'Tətbiq edilmir (Satıcı ƏDV ödəyicisi deyil)']],
      ['zamin', 'Zaminlik maddəsi', 'Bəli', ['Bəli', 'Xeyr']]],
    body: (D, F, q) => { const s = q(D.rA), a = q(D.rB); let n = 0; const m = t => `# MADDƏ ${++n}. ${t}`;
      return metn(`
${m('MÜQAVİLƏNİN PREDMETİ')}
1.1. Müqaviləyə əsasən ${s} Müqaviləyə əlavə edilmiş Qiymətlərin razılaşma protokolunda göstərilən malları (bundan sonra “Mal”) ${a}ya satmağı (${a}nın mülkiyyətinə verməyi), ${a} isə həmin Malı qəbul etməyi və Müqavilə ilə razılaşdırılmış qaydada Malın dəyərini ${s}ya Müqavilə ilə müəyyən edilmiş məbləğdə və qaydada ödəməyi öhdəsinə götürür.
${m('MALIN QİYMƏTİ')}
2.1. Malın qiyməti və miqdarı Müqavilənin ayrılmaz tərkib hissəsi olan Əlavə “Qiymətlərin razılaşma protokolu” ilə müəyyənləşdirilir.
2.2. Müqavilə üzrə ödənişin valyutası Azərbaycan manatıdır (AZN).
${m('TƏRƏFLƏRİN HÜQUQ VƏ VƏZİFƏLƏRİ')}
3.1. ${s}nın aşağıdakı hüquqları vardır:
3.1.1. Müqavilənin icrasına nəzarət etmək;
3.1.2. Müqavilə ilə müəyyən edilmiş qaydada və müddətdə ödənişin həyata keçirilməsini ${a}dan tələb etmək;
3.1.3. ${a} bu Müqavilə ilə müəyyən edilmiş öhdəliklərini kobud şəkildə pozduqda (ödəməni 30 gündən artıq müddətə gecikdirdikdə, Malı qəbul etməkdən əsassız olaraq imtina etdikdə) və ödəmə qabiliyyətini itirdikdə Müqaviləyə birtərəfli qaydada xitam vermək;
3.1.4. ${a}nın təqsiri nəticəsində Müqavilə ilə müəyyən edilmiş öhdəliklərin icra edilməməsi və ya lazımınca icra edilməməsi nəticəsində dəyən zərərin ödənilməsini tələb etmək;
3.1.5. Müqavilə və Azərbaycan Respublikasının qanunvericiliyi ilə müəyyən edilmiş digər hüquqlar.
3.2. ${s}nın aşağıdakı vəzifələri vardır:
3.2.1. Malı Müqavilənin 4.1-ci maddəsində müəyyən edilmiş qaydada ${a}nın mülkiyyətinə vermək;
3.2.2. ${a}ya üçüncü şəxslərin hüquqlarından azad Mal vermək;
3.2.3. ${a}ya Tərəflərin razılaşdırdıqları çeşiddə mallar vermək;
3.2.4. ${a}ya keyfiyyətli və istismara yararlı Malı satmaq və Mal haqqında ${a}nı zəruri və düzgün məlumatlarla təmin etmək;
3.2.5. Malın çatdırılması zamanı onun məhv olması, habelə onun texniki göstəriciləri və keyfiyyətində ciddi nöqsan və çatışmazlıqlar aşkar olunduqda, ${a}nın tələbi ilə Malın qiymətinin həmin qüsur və ya çatışmazlıqların həcminə mütənasib olaraq azaldılmasını və ya həmin Malın yenisi ilə əvəz olunmasını və ya onun dəyərinin ${a}ya geri qaytarılmasını təmin etmək;
3.2.6. Müqavilədən irəli gələn və üzərinə düşən digər öhdəlikləri icra etmək.
3.3. ${a}nın aşağıdakı hüquqları vardır:
3.3.1. ${s} Müqavilədə nəzərdə tutulan malları Müqaviləyə uyğun gəlməyən çeşiddə və sayda verdikdə onları qəbul etməkdən və dəyərini ödəməkdən imtina etmək;
3.3.2. Malın çeşid və miqdarını bu Müqavilənin şərtlərinə uyğun olaraq yoxlamaq;
3.3.3. Malın keyfiyyətində aşkar etdiyi qüsur haqqında Malı qəbul etdikdən sonra ${F.qusur_gun} (${sozle(F.qusur_gun)}) gün ərzində ${s}nın səlahiyyətli nümayəndəsinə yazılı (məktub, e-mail vasitəsilə) məlumat vermək.
3.4. ${a}nın aşağıdakı vəzifələri vardır:
3.4.1. Malı qəbul edib əvəzində müəyyənləşdirilmiş pul məbləğini tam və vaxtında ödəmək;
3.4.2. Ödəməni gecikdirdikdə bunun üçün hesablanmış cərimələri ${s}ya ödəmək;
3.4.3. Qəbul etdiyi Malda qüsur aşkar etdikdə Malı qəbul etdikdən sonra ${F.qusur_gun} (${sozle(F.qusur_gun)}) gün ərzində ${s}nın səlahiyyətli nümayəndəsinə yazılı məlumat vermək və ${s}nın nümayəndəsinin iştirakı ilə qüsurlu Malın yerində yoxlanılmasına zəruri şərait yaratmaq;
3.4.4. Sifariş edəcəyi Malın çeşidini, miqdarını qabaqcadan ${s} ilə razılaşdırmaq (məktub və yaxud e-mail vasitəsilə);
3.4.5. Malın saxlanılması qaydalarına (temperatur, havanın nəmliyi və sair) ciddi əməl etmək, bu pozuntular nəticəsində əmələ gələn zərərə görə məsuliyyət daşımaq;
3.4.6. Müqavilədən irəli gələn və Azərbaycan Respublikasının qanunvericiliyi ilə müəyyən edilmiş digər vəzifələri və öhdəlikləri icra etmək.
${m('MALIN TƏHVİL VERİLMƏSİ ŞƏRTLƏRİ')}
4.1. ${a} bu Müqaviləyə əsasən Malı ${esc(F.tehvil)} götürür və satış şərtlərinə uyğun olaraq məsuliyyət daşıyır.
4.2. ${s} Malın təhvil verilməsi ilə birlikdə hesab-fakturanı və digər zəruri sənədləri ${a}ya təqdim etməlidir.
4.3. Mallar təhvil alınandan və təhvil-təslim sənədləri rəsmiləşdiriləndən sonra ${a} ${s}ya malların kəmiyyəti barəsində iddia verə bilməz.
4.4. Tərəflər Mal təhvil verilərkən ${a} tərəfindən Malın keyfiyyətinə dair hər hansı uyğunsuzluğun olub-olmaması barədə yoxlama aparılması üçün ${F.qusur_gun} (${sozle(F.qusur_gun)}) günü təyin edirlər. Malın miqdarı onu qəbul edərkən ${a} tərəfindən yoxlanılmalıdır və təhvil-təslim aktı imzalandıqdan sonra Malın miqdarı ilə bağlı pretenziyalar verilə bilməz.
4.5. Sözügedən müddət ərzində heç bir uyğunsuzluq bildirilmədiyi hallarda Mal həm miqdar, həm də keyfiyyəti ilə bağlı qəbul edilmiş hesab edilir.
4.6. ${a} yoxlama zamanı keyfiyyəti aşağı olan və ya kəmiyyətcə az olan Malı qəbul etməkdən imtina edə bilər.
4.7. Aparılan yoxlamalar zamanı aşkar edilmiş qüsurlar hər iki Tərəfin birgə tərtib edəcəyi və imzalayacağı Qüsur Aktında əks olunur. Qüsur Aktında nəzərdə tutulan çatışmazlıqların aradan qaldırılması həmin Aktda qeyd olunan müddət ərzində ${s} tərəfindən təmin edilir. Həmin müddətdə ${s} tərəfindən mövcud qüsurlar aradan qaldırılmazsa, ${a} həmin qüsurlu Malın dəyərini ödəməməkdə haqlıdır.
4.8. ${a}nın Mala mülkiyyət hüququ onun dəyəri ${a} tərəfindən tam ödənildikdən sonra yaranır.
4.9. Müqavilə ilə müəyyən olunmuş qaydada və şərtlərlə Malın ${a}ya faktiki təhvil verildiyi andan sonra Malın təsadüfən və ya qəsdən məhv olması (itirilməsi) və ya zədələnməsi və ya saxlama qaydalarına riayət edilməməsi nəticəsində zərərin əmələ gəlmə riskinə görə ${a} məsuliyyət daşıyır.
${m('ÖDƏNİŞ ŞƏRTLƏRİ')}
5.1. Bu Müqavilə üzrə satılan mallara görə ${a} ${s}ya Müqaviləyə əlavə edilmiş Qiymətlərin razılaşma protokoluna uyğun olaraq və qaimə-faktura ilə nəzərdə tutulmuş malın 100% dəyərinin ödənilməsini təmin etməlidir.
5.2. Ödəniş Mal ${a} tərəfindən təhvil alınandan sonra ${F.odenis_gun} (${sozle(F.odenis_gun)}) gün müddətində köçürmə yolu ilə aparılmalıdır.
5.3. ${F.edv === 'Tətbiq edilmir (Satıcı ƏDV ödəyicisi deyil)' ? `${s} ƏDV ödəyicisi olmadığından Malın qiymətinə Əlavə Dəyər Vergisi tətbiq edilmir.` : F.edv === 'Malın qiymətinə daxildir' ? 'Əlavə Dəyər Vergisi Malın qiymətinə daxildir.' : 'Əlavə Dəyər Vergisi Malın qiymətinə daxil deyil və Azərbaycan Respublikasının qanunvericiliyinə uyğun olaraq müvafiq qaydada ödənilir.'}
${F.zamin === 'Bəli' ? `${m('ZAMİNLİK')}
${n}.1. Zaminliklə təmin olunan öhdəliyin əsası tərəflər arasında bağlanmış Müqavilədir.
${n}.2. ${a} ilə ${s} arasında bağlanmış Müqavilə ilə əlaqədar olaraq ${a} ${s} qarşısında öz öhdəliklərini yerinə yetirənədək “Zamin” (fiziki və ya hüquqi şəxs) ${s} qarşısında ${a} ilə birlikdə məsuliyyət daşımağı öz öhdəsinə götürür.
${n}.3. “Zamin” ${a}nın Müqavilə üzrə ${s}ya olan borcunun, borc tutulması üzrə məhkəmə xərclərinin və ${a}nın öhdəliyi icra etməməsi nəticəsində ${s}ya dəyən zərərin əvəzinin ödənilməsi də daxil olmaqla, yaranan və gələcəkdə yarana biləcək hər cür zərər üçün ${a} ilə eyni həcmdə məsuliyyət daşıyır.` : ''}
${m('MƏXFİLİK')}
${n}.1. Tərəflərdən hər biri Müqavilə bağlanarkən və ya Müqavilədən irəli gələn hüquq və öhdəliklərin yerinə yetirilməsi zamanı onlara məlum olmuş və Azərbaycan Respublikasının qanunvericiliyinə əsasən kommersiya sirri və digər konfidensial informasiya təşkil edən məlumatları (hamıya bəlli olan məlumatlar və təqdim edilməsi qanunla nəzərdə tutulmuş məlumatlar istisna olunur) hər hansı formada yaymamaq, açıqlamamaq və ya qarşılıqlı razılıq olmadan üçüncü şəxslərə verməmək və ya digər məqsədlərlə istifadə etməmək öhdəliyini daşıyırlar.
${n}.2. Tərəflərin işçiləri, müştəriləri, təchizatçıları və bu Müqavilənin icrası ilə əlaqədar hər hansı məlumatları əldə etmiş digər şəxslər tərəfindən bu maddədə nəzərdə tutulan məxfilik öhdəliklərinin pozulması həmin Tərəfin məxfilik şərtini pozması kimi qiymətləndiriləcək.
${n}.3. Tərəflər kommersiya sirri və konfidensiallıq rejiminə riayət etməməyə, müvafiq məlumatların qeyri-qanuni yolla əldə edilməsinə və ya yayılmasına görə qanunvericiliklə müəyyən edilmiş qaydada məsuliyyət daşıyırlar.
${m('MÜBAHİSƏLƏRİN HƏLLİ')}
${n}.1. Bu Müqaviləyə və bu Müqavilədən irəli gələn bütün münasibətlərə Azərbaycan Respublikasının qanunvericiliyi tətbiq olunur.
${n}.2. Tərəflər Müqavilə ilə bağlı meydana gələn bütün mübahisələri və fikir ayrılıqlarını mümkün olduğu təqdirdə danışıqlar yolu ilə həll edirlər.
${n}.3. Tərəflər arasında yaranmış mübahisələrin danışıqlar yolu ilə 30 (otuz) gün müddətində həlli mümkün olmadıqda, bu mübahisələr Azərbaycan Respublikasının aidiyyəti məhkəmələri tərəfindən həll ediləcək.
${m('FORS-MAJOR')}
${n}.1. Müqavilə üzrə öhdəliklərin icrasının fors-major hadisələr (yanğın, daşqın, digər təbii fəlakətlər, blokada, tətillər, hərbi əməliyyatlar, mülki qarşıdurmalar və embarqo) nəticəsində qeyri-mümkün olduğu hallarla qarşılaşan Tərəf digər Tərəfi 15 (on beş) gün ərzində həmin halların baş verməsi və ya sona çatması və onların öhdəliklərin icrasına təsiri barədə xəbərdar etməlidir.
${n}.2. Tərəflər qarşısıalınmaz hallar nəticəsində öhdəliklərin tam və ya qismən yerinə yetirilməməsinə görə məsuliyyət daşımır, o şərtlə ki, müvafiq Tərəf fors-major halından və onun təsirindən boyun qaçırmaq üçün lazımi tədbirləri görmüş olsun. Öhdəliklərin yerinə yetirilməsi müddətləri fors-major hallarının davam etdiyi müddətə mütənasib olaraq uzadılır.
${n}.3. Fors-major halları 30 (otuz) təqvim günündən artıq davam edərsə, Tərəflər Müqavilənin qüvvədə qalmasının mümkünlüyünü müzakirə edirlər; 7 (yeddi) təqvim günü ərzində razılıq əldə olunmadıqda, hər iki Tərəf Müqaviləyə xitam verilməsini tələb etmək hüququna malikdir.
${n}.4. Tərəflərdən hər hansı birinin ödəmə qabiliyyətinin olmaması fors-major halı hesab olunmur.
${m('TƏRƏFLƏRİN MƏSULİYYƏTİ')}
${n}.1. Tərəflər bu Müqavilə üzrə öhdəlikləri yerinə yetirmədiklərinə və ya lazımi şəkildə yerinə yetirmədiklərinə görə Azərbaycan Respublikasının qanunvericiliyinə müvafiq olaraq məsuliyyət daşıyırlar və digər Tərəfə dəymiş zərərin əvəzini ödəməlidirlər.
${n}.2. Malın dəyəri vaxtında ödənilmədiyi təqdirdə ${a} ${s}ya gecikdirilən hər təqvim günü üçün borc məbləğinin ${String(F.cerime).replace('.', ',')}%-i miqdarında (Malın dəyərinin ${F.cerime_max}%-dən artıq olmamaq şərtilə) cərimə ödəməlidir.
${n}.3. Cərimələrin, dəymiş ziyanın ödənilməsi Tərəfləri Müqavilədə göstərilmiş əsas öhdəliklərin icrasından azad etmir.
${n}.4. ${a}nın etdiyi ödənişlərdən ilk növbədə cərimələr, daha sonra əsas borc silinir.
${n}.5. Fors-major halları zamanı dəymiş ziyana görə Tərəflər məsuliyyət daşımırlar.
${m('MÜQAVİLƏNİN MÜDDƏTİ, DƏYİŞDİRİLMƏSİ VƏ XİTAM VERİLMƏSİ')}
${n}.1. Bu Müqavilə Tərəflərin səlahiyyətli şəxsləri tərəfindən imzalandığı andan qüvvəyə minir və ${F.muddet} (${sozle(F.muddet)}) il müddətində etibarlıdır. Müddətin bitməsinə 1 (bir) ay qalmış Tərəflərdən heç biri digərini xitam barədə yazılı xəbərdar etməzsə, Müqavilə eyni şərtlərlə ${F.muddet} (${sozle(F.muddet)}) il müddətinə uzadılmış hesab olunur; uzadılmaların sayına məhdudiyyət qoyulmur.
${n}.2. Müqaviləyə hər hansı dəyişiklik və əlavələr hər iki Tərəfin səlahiyyətli nümayəndəsi tərəfindən imzalandıqdan sonra hüquqi qüvvəyə malikdir və Müqavilənin ayrılmaz tərkib hissəsidir.
${n}.3. Tərəflərdən hər biri digər Tərəfi 30 (otuz) təqvim günü öncədən yazılı formada xəbərdar etməklə Müqaviləyə xitam vermək hüququna malikdir. Xitam Tərəfləri həmin tarixədək yaranmış öhdəliklərin icrasından azad etmir.
${n}.4. Malların təkrar (iki dəfə və ya daha çox) qeyri-kafi keyfiyyətdə çatdırılması, ödəmənin sistematik (iki dəfədən çox) gecikdirilməsi, habelə Tərəflərdən birinin müflis elan edilməsi və ya ləğvi prosesinə başlanması hallarında digər Tərəf Müqavilənin icrasından birtərəfli qaydada imtina edə bilər.
${n}.5. Müqavilə üzrə yazışmalar (xəbərdarlıq, bildiriş, sifarişlər və s.) yazılı formada aparılır və sifarişli poçt, elektron poçt vasitəsi ilə göndərildikdə hüquqi qüvvəyə malikdir. Rekvizitlərində dəyişiklik olan Tərəf 10 (on) təqvim günü ərzində digər Tərəfi yazılı xəbərdar edir.
${n}.6. Bu Müqavilə qüvvəyə minənədək Tərəflər arasında bağlanmış eyni predmetli bütün razılaşmalar qüvvəsini itirmiş hesab edilir.
${n}.7. Müqavilə Azərbaycan dilində, eyni hüquqi qüvvəyə malik 2 (iki) nüsxədə tərtib edilmişdir; nüsxələrdən biri ${s}da, digəri ${a}da saxlanılır.`) + imzaBlok(D, `MADDƏ ${n + 1}. TƏRƏFLƏRİN HÜQUQİ ÜNVANLARI, BANK REKVİZİTLƏRİ VƏ İMZALARI`); } },
  qisa: { ad: 'Mal satışı müqaviləsi (qısa)', qisa: 'Yanacaq və s. — e-qaimə ilə, əvvəlcədən ödəniş', rol: ['İcraçı', 'Sifarişçi'],
    f: [['predmet', 'Satılan mal', 'xidməti avtomobil(lər) üçün istifadə olunacaq Aİ-92, Aİ-95 və dizel yanacağı'], ['bitme', 'Qüvvədədir (son tarix)', '', 'date'],
      ['mehkeme', 'Mübahisələrə baxan məhkəmə', 'Azərbaycan Respublikasının müvafiq məhkəməsinə']],
    body: (D, F, q) => { const i = q(D.rA), s = q(D.rB);
      return metn(`
# 1. MÜQAVİLƏNİN PREDMETİ
${i} ${s}nin müraciətinə uyğun olaraq ${esc(F.predmet)} satmağı öz üzərinə götürür.
# 2. ÖDƏNİŞ QAYDASI
${s}nin müraciəti əsasında alınacaq malların dəyəri ${i} tərəfindən təqdim olunan elektron qaimə-fakturaya əsasən ${s} tərəfindən ${esc(tQisa(D.A))}nin bank hesabına köçürülür; ödəniş daxil olduqdan sonra ${s} malı ${i}nın satış məntəqələrindən götürə bilər.
# 3. MÜQAVİLƏNİN MÜDDƏTİ
Müqavilə ${tarixYazi(D.tarix)} tarixdən ${F.bitme ? tarixYazi(F.bitme) + ' tarixinədək' : 'Tərəflər öhdəliklərini tam yerinə yetirənədək'} qüvvədədir.
# 4. TƏRƏFLƏRİN MƏSULİYYƏTİ
${s} və ${i} hazırkı Müqavilə üzrə öz öhdəliklərini yerinə yetirməməyə görə Azərbaycan Respublikasının qanunvericiliyinə müvafiq olaraq məsuliyyət daşıyırlar.
# 5. FORS-MAJOR
Tərəflərin heç biri öhdəliklərini Tərəflərin iradəsindən asılı olmayan və Müqavilə imzalandıqdan sonra meydana çıxan yanğın, daşqın, digər təbii fəlakətlər, zəlzələ, habelə müharibə, mühasirə, dövlət hakimiyyətinin akt və hərəkətləri və qarşısıalınmaz digər səbəblər nəticəsində tam və ya qismən yerinə yetirmədikdə məsuliyyət daşımır. Belə hallara istinad edən Tərəf dərhal digər Tərəfi yazılı şəkildə xəbərdar etməlidir.
# 6. MÜBAHİSƏLƏRİN HƏLLİ
Tərəflər Müqavilə ilə bağlı bütün mübahisələri danışıqlar yolu ilə həll edirlər. Danışıqlar yolu ilə həll edilə bilməyən mübahisələr ${esc(F.mehkeme)} verilir.
# 7. DİGƏR ŞƏRTLƏR
Tərəflərdən heç biri öz hüquq və öhdəliklərini digər Tərəfin yazılı razılığı olmadan üçüncü şəxslərə verə bilməz. Müqaviləyə dəyişiklik və əlavələr hər iki Tərəfin səlahiyyətli nümayəndəsi tərəfindən imzalandıqdan sonra hüquqi qüvvəyə malikdir və Müqavilənin ayrılmaz tərkib hissəsidir. Tərəflər bu Müqavilə ilə bağlı kommersiya sirri təşkil edən məlumatları digər Tərəfin yazılı razılığı olmadan üçüncü şəxslərə verməməyi öhdələrinə götürürlər. Müqavilə Azərbaycan dilində, 2 (iki) nüsxədə tərtib olunmuşdur.`) + imzaBlok(D, '8. TƏRƏFLƏRİN REKVİZİTLƏRİ VƏ İMZALARI'); } },
  xidmet: { ad: 'Xidmət müqaviləsi', qisa: 'Xidmət — akt və hesab-faktura ilə', rol: ['İcraçı', 'Sifarişçi'],
    f: [['xidmet', 'Xidmətin adı', 'ərzaq və təsərrüfat ləvazimatlarının təchizatı'], ['muddet', 'Xidmət müddəti', '1 (bir) il']],
    body: (D, F, q) => { const i = q(D.rA), s = q(D.rB), x = esc(F.xidmet);
      return metn(`
# 1. MÜQAVİLƏNİN PREDMETİ
1.1. ${s} ${x} xidmətlərinin göstərilməsini sifariş verib ${i}ya razılaşdırılmış xidmət haqqını ödəməyi, ${i} isə ${s}nin müəyyən etdiyi qaydada ${x} xidmətlərini (bundan sonra “Xidmət”) göstərməyi öhdəsinə götürür.
1.2. Göstərilən xidmətlərin həcmi bu Müqaviləyə əlavə edilən təhvil-təslim aktı (aktları) ilə, xidmət haqqının miqdarı isə Müqavilənin tərkib hissəsi olan hesab-faktura ilə müəyyənləşdirilir.
1.3. Xidmət Müqavilənin 5.2-ci bəndində göstərilən müddət ərzində göstərilir.
# 2. XİDMƏTLƏRİN GÖSTƏRİLMƏ QAYDASI
2.1. Xidmət ${s}nin sifarişi əsasında göstərilir.
2.2. ${i} ${s}nin sifariş verdiyi xidmətləri Müqavilədə nəzərdə tutulan müddət ərzində icra edir.
2.3. ${i}nın yerinə yetirdiyi işlər təhvil-təslim aktı imzalanmaqla ${s} tərəfindən təhvil alınır.
# 3. TƏRƏFLƏRİN ÖHDƏLİKLƏRİ
3.1. ${s}nin vəzifələri:
3.1.1. Xidmətin icra olunması üçün tələb olunan şəraiti yaratmaq;
3.1.2. İşi icrasından sonra təhvil almaq;
3.1.3. Göstərilmiş xidmətin dəyərini ödəmək;
3.1.4. Xidmətin göstərilməsi ilə bağlı çəkilən zəruri xərclərin əvəzini ${i}ya ödəmək;
3.1.5. Azərbaycan Respublikasının qanunvericiliyi ilə nəzərdə tutulmuş digər vəzifələr.
3.2. ${i}nın vəzifələri:
3.2.1. Müqavilədə nəzərdə tutulan qaydada ${s}nin müəyyən etdiyi xidmətləri həyata keçirmək;
3.2.2. Xidmətin göstərilməsi ilə əlaqədar ${s}yə məlumat vermək;
3.2.3. Xidməti vicdanla yerinə yetirib ${s}yə təhvil vermək.
# 4. HESABLAŞMA QAYDASI
4.1. Göstərilən xidmətlərin həcmi Tərəflərin razılaşması ilə müəyyən edilir və xidmət haqqı Müqavilənin tərkib hissəsi olan hesab-fakturada qeyd edilir.
4.2. Hesablaşmalar bank hesabına köçürmə yolu ilə Azərbaycan manatı (AZN) ilə aparılır.
# 5. MÜQAVİLƏNİN MÜDDƏTİ
5.1. Bu Müqavilə imzalandığı gündən qüvvəyə minir və Tərəflər öhdəliklərini tam yerinə yetirdikdən sonra qüvvəsini itirir.
5.2. Müqavilədə nəzərdə tutulan xidmət ${esc(F.muddet)} müddətində göstərilir.
5.3. Tərəflərin yazılı razılığı ilə Müqavilənin müddəti dəyişdirilə və ya yeni müqavilə bağlana bilər.
# 6. TƏRƏFLƏRİN MƏSULİYYƏTİ
6.1. ${i} Müqavilədə nəzərdə tutulan xidmətin vaxtında və lazımınca icra edilməsi üçün məsuliyyət daşıyır.
6.2. ${i}nın təqsiri nəticəsində ${s}nin əmlakının məhv olması və ya zədələnməsi riski icranın ${s}yə təhvil verildiyi vaxtadək ${i}nın üzərinə düşür.
# 7. FORS-MAJOR
7.1. Öhdəliyini yerinə yetirməyən Tərəf bunun fors-major halları — təbii fəlakətlər (zəlzələ, daşqın, torpaq sürüşməsi və s.), icra hakimiyyəti orqanlarının moratoriumları və Tərəflərin fövqəladə hal kimi müəyyən etdikləri digər qarşısıalınmaz hallar — səbəbindən baş verdiyini sübut etdikdə məsuliyyət daşımır.
7.2. Fors-major hallarının təsirinə düşən Tərəf bu barədə digər Tərəfi 10 (on) təqvim günündən gec olmayaraq xəbərdar etməlidir; vaxtında xəbərdar etməmək fors-major halına istinad hüququ vermir.
# 8. MÜQAVİLƏYƏ DƏYİŞİKLİK VƏ XİTAM
8.1. Müqaviləyə bütün əlavə və dəyişikliklər Tərəflərin qarşılıqlı razılığı ilə, Müqavilənin ayrılmaz hissəsi sayılan əlavə razılaşma ilə rəsmiləşdirilir.
8.2. Müqaviləyə Azərbaycan Respublikasının Mülki Məcəlləsində nəzərdə tutulan qaydada və hallarda xitam verilə bilər.
# 9. MÜBAHİSƏLƏRİN HƏLLİ
9.1. Müqavilədən irəli gələn mübahisələr danışıqlar və pretenziya qaydası ilə həll edilir.
9.2. Mübahisələr 9.1-ci bənddə göstərilən qaydada həll edilmədikdə, onlara Azərbaycan Respublikasının müvafiq məhkəmələrində baxılır.
# 10. YEKUN MÜDDƏALAR
10.1. Müqavilə ilə tənzimlənməyən məsələlər Azərbaycan Respublikasının qanunvericiliyi ilə nizamlanır.
10.2. Müqavilə eyni hüquqi qüvvəyə malik 2 (iki) nüsxədə, hər Tərəf üçün bir nüsxə olmaqla tərtib edilmişdir.`) + imzaBlok(D, '11. TƏRƏFLƏRİN ÜNVANLARI VƏ REKVİZİTLƏRİ'); } },
  podrat: { ad: 'Podrat müqaviləsi', qisa: 'Tikinti, təmir və digər işlər', rol: ['Podratçı', 'Sifarişçi'],
    f: [['is', 'Görüləcək işlər', 'Naxçıvan Muxtar Respublikası ərazisində yolun qazılması və mexanizmlə düzlənməsi işləri'], ['sehife', 'Səhifə sayı', '3']],
    body: (D, F, q) => { const p = q(D.rA), s = q(D.rB);
      return metn(`
# 1. MÜQAVİLƏNİN PREDMETİ
1.1. ${p} özünə məxsus maşın-mexanizmlərlə və işçi qüvvəsi ilə ${s}nin tapşırığı ilə ${esc(F.is)} görməyi öhdəsinə götürür.
1.2. İşlər ${s} tərəfindən təqdim olunmuş layihəyə uyğun aparılır.
1.3. İşlər Müqavilənin 4.2-ci bəndində göstərilən müddət ərzində yerinə yetirilir.
# 2. TƏRƏFLƏRİN ÖHDƏLİKLƏRİ
2.1. ${s}nin öhdəlikləri:
2.1.1. İşlərin icrası üçün tələb olunan şəraiti yaratmaq, lazım olan materiallarla təmin edib ${p}nın sərəncamına vermək;
2.1.2. İşi icrasından sonra təhvil almaq;
2.1.3. Görülmüş işin dəyərini ödəmək;
2.1.4. İşlərin görülməsi ilə bağlı çəkilən zəruri xərclərin əvəzini ${p}ya ödəmək;
2.1.5. Azərbaycan Respublikasının qanunvericiliyi ilə nəzərdə tutulmuş digər vəzifələr.
2.2. ${p}nın öhdəlikləri:
2.2.1. ${s}nin təqdim etdiyi materialları sahədə təhvil almaq və işləri Müqavilədə nəzərdə tutulan qaydada həyata keçirmək;
2.2.2. Layihə müddətində sağlamlıq, əməyin təhlükəsizliyi və ətraf mühit (SƏTƏM) standartlarına əməl etmək, sahədə çalışan hər bir işçi ilə əmək müqaviləsi bağlamaq, işçiləri xüsusi fərdi mühafizə vasitələri ilə təmin etmək; bu məsələlər üzrə bütün məsuliyyət ${p}nın üzərinə düşür;
2.2.3. Sahədə istifadə olunan texnikanın saz vəziyyətdə olmasını, vaxtında texniki baxışdan keçirilməsini və texnikanı idarə edən işçilərin müvafiq icazə sənədlərinə malik olmasını təmin etmək;
2.2.4. İşlərin gedişi barədə ${s}yə məlumat vermək;
2.2.5. İşləri layihəyə və qəbul olunmuş standartlara müvafiq yerinə yetirib ${s}yə təhvil vermək;
2.2.6. Sahədə baş verən istehsalat qəzalarına görə məsuliyyət daşımaq.
# 3. HESABLAŞMA QAYDASI
3.1. Görülən işlərin həcmi Tərəflərin razılaşması ilə müəyyən edilir; işlərin dəyəri Müqavilənin tərkib hissəsi olan hesab-fakturada və təhvil-təslim aktında qeyd edilir.
3.2. Hesablaşmalar bank köçürməsi yolu ilə Azərbaycan manatı (AZN) ilə aparılır.
# 4. MÜQAVİLƏNİN MÜDDƏTİ
4.1. Müqavilə imzalandığı gündən qüvvəyə minir və Tərəflər öhdəliklərini tam yerinə yetirdikdən sonra qüvvəsini itirir.
4.2. İşlər hər bir iş üçün hazırlanan əlavə razılaşmada göstərilən müddətdə yerinə yetirilir.
4.3. Tərəflərin yazılı razılığı ilə Müqavilənin müddəti dəyişdirilə və ya yeni müqavilə bağlana bilər.
# 5. TƏRƏFLƏRİN MƏSULİYYƏTİ
5.1. ${p} işlərin vaxtında və lazımınca icra edilməməsinə görə məsuliyyət daşıyır.
5.2. ${p}nın təqsiri ilə ${s}nin əmlakının məhv olması və ya zədələnməsi riski işlərin ${s}yə təhvil verildiyi vaxtadək ${p}nın üzərinə düşür.
5.3. ${p} ${s}nin əmlakı barəsində diqqətsizlik üzündən həmin əmlakın məhv olması və ya zədələnməsinə görə məsuliyyət daşıyır.
# 6. FORS-MAJOR
6.1. Öhdəliyini yerinə yetirməyən Tərəf bunun qarşısıalınmaz fövqəladə hallar — təbii fəlakətlər (zəlzələ, daşqın, torpaq sürüşməsi və s.), icra yerində normal fəaliyyəti istisna edən hava şəraiti, icra hakimiyyəti orqanlarının moratoriumları — səbəbindən baş verdiyini sübut etdikdə məsuliyyət daşımır.
6.2. Fors-major halının təsirinə düşən Tərəf digər Tərəfi 10 (on) təqvim günündən gec olmayaraq xəbərdar etməlidir; vaxtında xəbərdar etməmək fors-major halına istinad hüququ vermir.
# 7. MÜQAVİLƏYƏ DƏYİŞİKLİK VƏ XİTAM
7.1. Müqaviləyə əlavə və dəyişikliklər maraqlı Tərəfin rəsmi müraciəti və Tərəflərin qarşılıqlı razılığı ilə, Müqavilənin ayrılmaz hissəsi sayılan Əlavə Razılaşma ilə rəsmiləşdirilir.
7.2. Müqaviləyə Azərbaycan Respublikasının Mülki Məcəlləsində nəzərdə tutulan qaydada və hallarda xitam verilə bilər.
# 8. MÜBAHİSƏLƏRİN HƏLLİ
8.1. Müqavilədən irəli gələn mübahisələr danışıqlar və pretenziya irəli sürülməsi qaydası ilə həll edilir.
8.2. Mübahisələr 8.1-ci bənddə göstərilən qaydada həll edilmədikdə, onlara Azərbaycan Respublikasının müvafiq məhkəmələrində baxılır.
# 9. YEKUN MÜDDƏALAR
9.1. Müqavilə ilə tənzimlənməyən məsələlər Azərbaycan Respublikasının qanunvericiliyi ilə nizamlanır.
9.2. Müqavilə hər biri ${esc(F.sehife)} (${sozle(F.sehife)}) səhifədən ibarət olmaqla, eyni hüquqi qüvvəyə malik 2 (iki) nüsxədə tərtib edilmişdir.`) + imzaBlok(D, '10. TƏRƏFLƏRİN REKVİZİTLƏRİ'); } },
  cercive: { ad: 'Xidmət üzrə çərçivə müqaviləsi', qisa: 'Limitli, sifariş ərizələri ilə', rol: ['İcraçı', 'Sifarişçi'],
    f: [['limit', 'Ümumi dəyər — limit (AZN)', '10000'], ['muddet', 'Müddət (il)', '2'], ['ceza_i', 'İcraçının gecikmə cəriməsi (% gündə)', '0.05'], ['ceza_s', 'Sifarişçinin gecikmə cəriməsi (% gündə)', '0.05'], ['ceza_max', 'Cərimənin həddi (%)', '10']],
    body: (D, F, q) => { const i = q(D.rA), s = q(D.rB);
      return metn(`
# 1. MÜQAVİLƏNİN PREDMETİ
1.1. ${i} bu Müqavilənin ayrılmaz tərkib hissəsi sayılan əlavələrində (bundan sonra “Əlavə”) qeyd olunan xidmət(lər)i (bundan sonra “Xidmət”) göstərməyi, ${s} isə razılaşdırılmış xidmət haqqını ödəməyi öz öhdəsinə götürür.
1.2. Xidmətin təsviri, dəyəri, zəmanəti və digər vacib şərtləri Əlavədə öz əksini tapır.
1.3. Xidmətin sifarişi Müqavilənin ayrılmaz tərkib hissəsi hesab olunan Sifariş Ərizələri ilə tənzimlənir; Sifariş Ərizəsində Xidmətin təsviri, miqdarı, dəyəri, təhvil müddəti və digər vacib şərtlər qeyd olunur.
# 2. XİDMƏTLƏRİN GÖSTƏRİLMƏ QAYDASI
2.1. ${i} Xidməti Əlavə ilə müəyyənləşdirilmiş şərtlərlə qüsursuz həyata keçirir və razılaşdırılmış müddətdə ${s}yə təhvil verir.
2.2. Xidmət müvafiq təhvil sənədi (təhvil-təslim aktı və ya e-qaimə) ${s} tərəfindən təsdiqləndikdə təhvil alınmış hesab edilir.
2.3. ${i}nın hərəkəti və ya hərəkətsizliyi nəticəsində ${s} Müqaviləyə vaxtından əvvəl xitam verərsə, Tərəflər təhvil sənədi əsasında hesablaşma aparır və göstərilməmiş Xidmət üçün əvvəlcədən ödənilmiş vəsait ${i} tərəfindən tam həcmdə geri qaytarılır.
# 3. TƏRƏFLƏRİN HÜQUQ VƏ ÖHDƏLİKLƏRİ
3.1. ${s} Xidmətin vaxtında və qüsursuz yerinə yetirilməsini tələb etmək, aşkar olunan qüsurların aradan qaldırılması üçün müddət təyin etmək, həmin müddət nəticəsiz bitdikdə çəkdiyi xərclərin əvəzini və ya Xidmətin dəyərinin mütənasib azaldılmasını tələb etmək, keyfiyyətsiz xidmət göstərildikdə və ya təhvil müddəti pozulduqda Müqaviləyə birtərəfli qaydada xitam vermək hüququna malikdir.
3.2. ${s} xidmət haqqını Müqavilə və Əlavələrlə müəyyən olunmuş şərtlərlə vaxtında ödəməyi, qüsursuz yerinə yetirilmiş Xidməti təhvil almağı və Xidmətin icrası üçün zəruri şəraiti yaratmağı öhdəsinə götürür.
3.3. ${i} göstərilmiş Xidmətin dəyərinin vaxtında ödənilməsini tələb etmək hüququna malikdir.
3.4. ${i} Xidməti qüsursuz və keyfiyyətlə yerinə yetirməyi, aşkar olunan qüsurları öz hesabına aradan qaldırmağı, təsis sənədlərində və rekvizitlərində baş verən dəyişikliklər barədə 15 (on beş) iş günü ərzində ${s}yə yazılı məlumat verməyi, milli və beynəlxalq standartlara əməl etməyi və fəaliyyəti üçün tələb olunan lisenziya və icazələrə malik olmağı öhdəsinə götürür.
# 4. MÜQAVİLƏNİN ÜMUMİ DƏYƏRİ VƏ HESABLAŞMA QAYDASI
4.1. Bu Müqavilənin ümumi dəyəri (limit), bütün vergilər və digər məcburi ödənişlər daxil olmaqla ${fmt(F.limit, 2)} AZN (${manatSoz(F.limit).toLocaleLowerCase('az')}) həddində müəyyən olunur.
4.2. Sifariş edilən Xidmətin dəyəri və ödəniş qaydası Əlavədə və Sifariş Ərizələrində müəyyən olunur.
# 5. MÜQAVİLƏNİN MÜDDƏTİ
5.1. Bu Müqavilə imzalandığı andan qüvvəyə minir və ${F.muddet} (${sozle(F.muddet)}) il müddətində qüvvədədir.
5.2. Müddətin bitməsinə 1 (bir) ay qalmış Tərəflərdən heç biri xitam barədə yazılı niyyətini bildirməzsə, Müqavilə 4.1-ci bənddə göstərilən limit çərçivəsində eyni şərtlərlə uzadılmış hesab olunur.
5.3. Tərəflərin qarşılıqlı razılığı ilə Müqaviləyə istənilən vaxt, Tərəflərdən birinin təşəbbüsü ilə isə digərini 1 (bir) ay qabaqcadan xəbərdar etməklə xitam verilə bilər.
5.4. 4.1-ci bənddə göstərilən limit tam istifadə olunduqda Müqavilə qüvvədən düşmüş hesab olunur. Müqavilənin qüvvədən düşməsi Tərəfləri həmin vaxtadək yaranmış öhdəliklərdən azad etmir.
# 6. TƏRƏFLƏRİN MƏSULİYYƏTİ
6.1. Tərəflər öhdəliklərin vaxtında və lazımınca yerinə yetirilməməsinə görə Müqaviləyə və Azərbaycan Respublikasının qanunvericiliyinə uyğun məsuliyyət daşıyırlar.
6.2. ${i} Sifariş Ərizəsində göstərilən müddətdə işləri təhvil vermədikdə hər gecikdirilmiş gün üçün ümumi dəyərin ${String(F.ceza_i).replace('.', ',')}%-i məbləğində ${s}yə cərimə ödəyir; həmin məbləğ ${i}ya ödəniləcək məbləğdən tutula bilər.
6.3. ${s} xidmət haqqını vaxtında ödəmədikdə gecikdirilmiş məbləğin hər gün üçün ${String(F.ceza_s).replace('.', ',')}%-i məbləğində, lakin gecikdirilmiş məbləğin ${F.ceza_max}%-dən çox olmamaqla ${i}ya cərimə ödəyir.
6.4. ${i} göstərdiyi Xidmətin keyfiyyətsizliyi nəticəsində ${s}nin, onun əməkdaşlarının və ya üçüncü şəxslərin həyatına, sağlamlığına və əmlakına dəyən zərərə görə tam məsuliyyət daşıyır.
# 7. FORS-MAJOR
7.1. Tərəflərin iradəsindən asılı olmayan hallar (müharibə, təbii fəlakət, epidemiya və s.) nəticəsində öhdəliklər yerinə yetirilə bilmədikdə, onların icra müddəti həmin hallar aradan qalxanadək uzadılır.
7.2. Fors-major halının təsirinə düşən Tərəf müvafiq dövlət orqanının təsdiqedici sənədini təqdim etməklə digər Tərəfi xəbərdar etməlidir; vaxtında xəbərdar etməmək fors-major halına istinad hüququ vermir.
# 8. MƏXFİ MƏLUMAT
8.1. Tərəflər Müqavilənin qüvvədə olduğu müddətdə və ondan sonra digər Tərəf barədə əldə etdikləri konfidensial məlumatı həmin Tərəfin yazılı razılığı, müvafiq rəsmi orqanın tələbi və ya məhkəmə qərarı ilə nəzərdə tutulmuş hallar istisna olmaqla üçüncü şəxslərə verməməli və yaymamalıdırlar.
8.2. Bu bəndin şərtləri Müqavilə qüvvədən düşdükdən sonra da qüvvədə qalır.
# 9. MÜBAHİSƏLƏRİN HƏLLİ
9.1. Müqavilədən irəli gələn mübahisələr danışıqlar yolu ilə həll edilir.
9.2. Mübahisələr 9.1-ci bənddə göstərilən qaydada həll edilmədikdə, onlara Azərbaycan Respublikasının müvafiq məhkəmələrində baxılır.
# 10. KORRUPSİYAYA VƏ RƏQABƏTİN MƏHDUDLAŞDIRILMASINA QARŞI ŞƏRTLƏR
10.1. Tərəflər, onların nümayəndələri və işçiləri Müqavilə üzrə öhdəliklərini yerinə yetirərkən qanunsuz maddi və sair nemətlər, imtiyazlar və ya güzəştlər istəmir, almır, təklif və ya vəd etmir, korrupsiyaya qarşı qanunvericiliyin tələblərini pozan hərəkətlər etmirlər.
10.2. Tərəflər rəqabət qanunvericiliyinə tam əməl etdiklərini və rəqabəti məhdudlaşdıran hərəkətlərə yol verməyəcəklərini bəyan edirlər.
# 11. YEKUN MÜDDƏALAR
11.1. Müqavilə eyni hüquqi qüvvəyə malik 2 (iki) nüsxədə, hər Tərəf üçün bir nüsxə olmaqla tərtib edilmişdir.
11.2. Müqaviləyə əlavə və dəyişikliklər Tərəflərin qarşılıqlı razılığı ilə, Müqavilənin ayrılmaz hissəsi sayılan Əlavə Razılaşma ilə rəsmiləşdirilir.`) + imzaBlok(D, '12. TƏRƏFLƏRİN ÜNVANI VƏ REKVİZİTLƏRİ'); } },
  // ---- bağlı sənədlər (müqaviləyə əlavə) ----
  protokol: { ad: 'Qiymət razılaşma protokolu', qisa: 'Malların vahid qiymətləri', bag: 1, el: 'protokol', f: [['edv', 'ƏDV dərəcəsi (%)', '18', ['18', '0']]],
    body: (D, F, q, M) => `<p>${esc(tQisa(D.B))} (${D.rB}) ilə ${esc(tQisa(D.A))} (${D.rA}) arasında bağlanmış ${muqIst(M)} əsasən Tərəflər aşağıdakı vahid qiymətləri razılaşdırdılar:</p>
      ${malCedvel(D, 'protokol', +F.edv)}<p>Razılaşdırılmış qiymətlər müqavilənin ayrılmaz hissəsidir və hesab-fakturada, təhvil-təslim aktında tətbiq olunur. Qiymətlər Azərbaycan manatı (AZN) ilə göstərilib${+F.edv ? `, ƏDV dərəcəsi ${F.edv}%-dir` : ''}.</p><p>Bu protokol 2 (iki) nüsxədə tərtib edilmişdir.</p>${qisaImza(D)}` },
  akt: { ad: 'Təhvil-təslim aktı', qisa: 'Göstərilmiş xidmət / təhvil verilmiş mal', bag: 1, el: 'akt', f: [['dovr', 'Xidmətin dövrü (yazılmasa göstərilmir)', ''], ['edv', 'ƏDV dərəcəsi (%)', '18', ['18', '0']], ['sutun', 'Birinci sütunun adı', 'Malın (işin, xidmətin) adı']],
    body: (D, F, q, M) => { const t = malTop(D.el || [], +F.edv);
      return `<p>Tərəflər arasında bağlanmış ${muqIst(M)} əsasən “${D.rA}” tərəfindən ${F.dovr ? esc(F.dovr) + ' ' : ''}“${D.rB}”yə aşağıdakı ${M && M.nov === 'alqi' ? 'mallar təhvil verilmişdir' : 'xidmətlər göstərilmiş (mallar təhvil verilmişdir)'}:</p>
      ${malCedvel(D, 'akt', +F.edv, F.sutun)}${t.cem ? `<p><b>Cəmi ödəniləcək məbləğ${+F.edv ? ' (ƏDV daxil)' : ''}: ${fmt(t.cem, 2)} AZN — ${manatSoz(t.cem)}.</b></p>` : ''}
      <p>“${D.rA}” tərəfindən göstərilən xidmətlər (təhvil verilən mallar) tam həcmdə və müqavilədə nəzərdə tutulmuş keyfiyyət standartlarına uyğun yerinə yetirilmişdir. “${D.rB}” tərəfindən keyfiyyət və həcmlə bağlı heç bir etiraz yoxdur.</p><p>Bu akt 2 (iki) nüsxədə tərtib edilmişdir.</p>${qisaImza(D)}`; } },
  faktura: { ad: 'Hesab-faktura', qisa: 'Ödəniş üçün hesab', bag: 1, el: 'faktura', f: [['edv', 'ƏDV dərəcəsi (%)', '18', ['18', '0']], ['qeyd', 'Qeyd (məs. dövr)', '']],
    body: (D, F) => { const t = malTop(D.el || [], +F.edv), P = D.A;
      return `<table class="hf"><tr><td style="width:170px">Hesabı təqdim edən:</td><td><b>${esc(tAd(P))}</b></td></tr><tr><td>VÖEN:</td><td>${esc(P.voen)}</td></tr>
        ${P.bank ? `<tr><td>Bank:</td><td>${esc(P.bank)}</td></tr>` : ''}${P.bank_voen ? `<tr><td>Bankın VÖEN-i:</td><td>${esc(P.bank_voen)}</td></tr>` : ''}${P.bank_kod ? `<tr><td>Kodu:</td><td>${esc(P.bank_kod)}</td></tr>` : ''}
        ${P.swift ? `<tr><td>SWIFT:</td><td>${esc(P.swift)}</td></tr>` : ''}${P.mh ? `<tr><td>M/h:</td><td>${esc(P.mh)}</td></tr>` : ''}${P.hh ? `<tr><td>H/h:</td><td>${esc(P.hh)}</td></tr>` : ''}
        <tr><td style="padding-top:10px">Hesabı alan:</td><td style="padding-top:10px"><b>${esc(tAd(D.B))}</b></td></tr><tr><td>VÖEN:</td><td>${esc(D.B.voen)}</td></tr></table>
        ${malCedvel(D, 'faktura', +F.edv)}<p><b>*Ödəniləcək məbləğ: ${fmt(t.cem, 2)} AZN — ${manatSoz(t.cem)}</b></p>${F.qeyd ? `<p>QEYD: ${esc(F.qeyd)}</p>` : ''}
        <table class="rk im"><tr><td>${P.fs ? 'Sahibkar' : esc(P.vezife || 'Direktor')}: _______________ ${esc(soyadIn(P.fs ? P.ad : P.rehber))}</td><td>Baş mühasib: _______________</td></tr></table>`; } },
  legv: { ad: 'Müqavilənin ləğvi haqqında razılaşma', qisa: 'Xitam — tərəflərin razılığı ilə', bag: 1, f: [['legv_tarix', 'Xitam tarixi', '', 'date'], ['iddia', 'Qarşılıqlı iddia', 'Tərəflərin bir-birinə qarşı heç bir iddia və tələbi yoxdur.'],
      ['hesab', 'Hesablaşma', 'Tərəflər arasında hesablaşmalar xitam tarixinə tam aparılmışdır.']],
    body: (D, F, q, M) => metn(`
1. ${tPre(D.A, D.rA)} və ${tPre(D.B, D.rB)} aralarında bağlanmış ${muqIst(M)} qarşılıqlı razılıq əsasında ${F.legv_tarix ? tarixYazi(F.legv_tarix) + ' tarixdən' : 'bu razılaşmanın imzalandığı tarixdən'} xitam verirlər.
2. ${esc(F.hesab)}
3. ${esc(F.iddia)}
4. Bu razılaşma imzalandığı andan qüvvəyə minir və müqavilənin ayrılmaz tərkib hissəsidir.
5. Razılaşma Azərbaycan dilində, eyni hüquqi qüvvəyə malik 2 (iki) nüsxədə tərtib edilmişdir.`) + qisaImza(D) }
};
const MQ_ESAS = ['alqi', 'xidmet', 'podrat', 'cercive', 'qisa'], MQ_BAG = ['protokol', 'akt', 'faktura', 'legv'];
// Mallar: [{ad, vahid, miqdar, qiymet}] — qiymət ƏDV-siz
const malTop = (el, edv) => { const t = r2(el.reduce((s, x) => s + r2(num(x.miqdar) * num(x.qiymet)), 0)), e = r2(t * edv / 100); return { t, e, cem: r2(t + e) }; };
const q4 = v => fmt(num(v), 4);
function malCedvel(D, nov, edv, sutun) {
  const el = (D.el || []).filter(x => x.ad), qiy = el.some(x => num(x.qiymet)), t = malTop(el, edv);
  if (nov === 'protokol') return `<table class="ml"><thead><tr><th>S/S</th><th>Malın (işin, xidmətin) adı</th><th>Ölçü vahidi</th><th>Qiyməti (ƏDV-siz)</th>${edv ? `<th>ƏDV (${edv}%)</th><th>Qiyməti (ƏDV daxil)</th>` : ''}</tr></thead><tbody>
    ${el.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.ad)}</td><td>${esc(x.vahid || 'ədəd')}</td><td class="n">${q4(x.qiymet)}</td>${edv ? `<td class="n">${q4(num(x.qiymet) * edv / 100)}</td><td class="n">${fmt(num(x.qiymet) * (1 + edv / 100), 2)}</td>` : ''}</tr>`).join('')}</tbody></table>`;
  return `<table class="ml"><thead><tr><th>S/S</th><th>${esc(sutun || 'Malın (işin, xidmətin) adı')}</th>${el.some(x => x.vahid) ? '<th>Ölçü vahidi</th>' : ''}<th>Miqdarı</th>${qiy ? `<th>Qiyməti${edv ? ' (ƏDV-siz)' : ''}</th><th>Cəmi${edv ? ' (ƏDV-siz)' : ''}</th>` : ''}</tr></thead><tbody>
    ${el.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.ad)}</td>${el.some(y => y.vahid) ? `<td>${esc(x.vahid || '')}</td>` : ''}<td class="n">${fmt(x.miqdar)}</td>${qiy ? `<td class="n">${q4(x.qiymet)}</td><td class="n">${fmt(num(x.miqdar) * num(x.qiymet), 2)}</td>` : ''}</tr>`).join('')}
    ${qiy ? `<tr class="b"><td colspan="${3 + (el.some(x => x.vahid) ? 1 : 0)}">Cəmi${edv ? ' (ƏDV-siz)' : ''}:</td><td class="n">${fmt(t.t, 2)}</td></tr>
      ${edv ? `<tr><td colspan="${3 + (el.some(x => x.vahid) ? 1 : 0)}">ƏDV (${edv}%):</td><td class="n">${fmt(t.e, 2)}</td></tr><tr class="b"><td colspan="${3 + (el.some(x => x.vahid) ? 1 : 0)}">Cəmi (ƏDV ilə):</td><td class="n">${fmt(t.cem, 2)}</td></tr>` : ''}` : ''}</tbody></table>`;
}
const MQ_CSS = `body{font:13px/1.5 "Times New Roman",serif;color:#000}.mq-doc h1{text-align:center;font-size:17px;margin:0 0 4px}.mq-doc .bas{display:flex;justify-content:space-between;margin:10px 0 14px}
  .mq-doc h3{font-size:13.5px;text-align:center;margin:16px 0 6px}.mq-doc p{text-align:justify;margin:0 0 6px}.mq-doc table{border-collapse:collapse;width:100%}
  .mq-doc table.ml th,.mq-doc table.ml td{border:1px solid #000;padding:3px 6px;vertical-align:top;font-size:12.5px}.mq-doc table.ml td.n{text-align:right;white-space:nowrap}.mq-doc tr.b td{font-weight:700}
  .mq-doc table.rk td{width:50%;vertical-align:top;padding:6px 10px 6px 0;font-size:12.5px}.mq-doc table.rk.im td{padding-top:18px}.mq-doc table.hf td{padding:1px 6px 1px 0;font-size:13px}`;
// Sənədin tam HTML-i (önizləmə, çap, Word)
function mqHtml(r, A, M) {
  const S_ = MQ_SABLON[r.nov] || MQ_SABLON.xidmet, d = r.data || {}, biz = bizTeraf(A), onlar = { ...(d.onlar || {}), fs: fsVoen((d.onlar || {}).voen) };
  const rol = [d.rA || (M && M.data && M.data.rA) || (S_.rol || ['İcraçı', 'Sifarişçi'])[0], d.rB || (M && M.data && M.data.rB) || (S_.rol || ['İcraçı', 'Sifarişçi'])[1]];
  const bizA = (d.biz || (M && M.data && M.data.biz) || 'A') === 'A';
  const D = { tarix: r.tarix, nomre: r.nomre, A: bizA ? biz : onlar, B: bizA ? onlar : biz, rA: rol[0], rB: rol[1], el: d.el || [] };
  const F = {}; (S_.f || []).forEach(([k, , def]) => { F[k] = d.f && d.f[k] != null && d.f[k] !== '' ? d.f[k] : def; });
  const q = x => `“${x}”`;
  const ust = S_.bag ? `<h1>${esc(S_.ad.toLocaleUpperCase('az'))}${r.nomre ? ' № ' + esc(r.nomre) : ''}</h1>` : `<h1>${esc(S_.ad.toLocaleUpperCase('az'))} № ${esc(r.nomre || '___')}</h1>`;
  const pre = S_.bag ? '' : `<p>Bu Müqavilə bir tərəfdən ${tPre(D.A, D.rA)} və digər tərəfdən ${tPre(D.B, D.rB)}, birlikdə “Tərəflər” adlandırılacaq, aşağıdakı şərtlərlə bağladılar:</p>`;
  const body = d.html || ekDuzelt(pre + S_.body(D, F, q, M));
  return `<div class="mq-doc">${ust}<div class="bas"><span>${esc(d.sehir || A.firma_sehir || 'Bakı şəhəri')}</span><span>${tarixYazi(r.tarix)}</span></div>${body}</div>`;
}
function mqEndir(r, A, M, word) {
  const ad = `${(MQ_SABLON[r.nov] || {}).ad || 'Müqavilə'} ${r.nomre || ''} ${r.kontragent || ''}`.trim();
  const html = `<!doctype html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${esc(ad)}</title>
    <style>@page{size:A4;margin:18mm 16mm}${MQ_CSS}</style></head><body>${mqHtml(r, A, M)}${word ? '' : '<script>onload=()=>setTimeout(()=>print(),300)<\/script>'}</body></html>`;
  if (word) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿', html], { type: 'application/msword' })); a.download = ad.replace(/[\\/:*?"<>|]/g, '') + '.doc'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); return; }
  const w = window.open('', '_blank'); if (!w) return toast('Brauzer yeni pəncərənin açılmasına icazə vermir. Brauzer ayarlarında bu sayt üçün icazə verin', 5000); w.document.write(html); w.document.close();
}
// Saxlama: şirkətin ayarlarında, hər sənəd ayrıca açarla (muq:<id>) — əlavə cədvəl tələb etmir
const MQDB = {
  hamisi: async () => (await all(() => sb.from('ayarlar').select('acar,deyer').like('acar', 'muq:%').order('acar'))).map(x => { try { return { ...JSON.parse(x.deyer), id: +x.acar.slice(4) }; } catch (_) { return null; } }).filter(Boolean),
  yaz: async (id, row) => { const v = JSON.stringify(row), k = 'muq:' + id;
    const u = await q(sb.from('ayarlar').update({ deyer: v }).eq('acar', k).select('acar')); if (!u.length) await q(sb.from('ayarlar').insert({ acar: k, deyer: v })); S.cache.ayar = null; },
  sil: async ids => { await q(sb.from('ayarlar').delete().in('acar', ids.map(i => 'muq:' + i))); S.cache.ayar = null; } };
// Siyahı
async function pageMuqlar(params) {
  const id = +params.get('id'); if (id) return pageMuqRed(id, params);
  const yeni = params.get('yeni'); if (yeni) return pageMuqRed(0, params);
  const w = canWrite();
  shell('muqlar', 'Müqavilələr', '', w ? `<button class="btn primary" id="mqyeni">${ico('plus')}Yeni müqavilə</button>` : '');
  const L = (await MQDB.hamisi()).sort((a, b) => (b.tarix || '').localeCompare(a.tarix || '') || b.id - a.id);
  const ana = L.filter(x => !x.ana_id), bag = id_ => L.filter(x => x.ana_id === id_);
  let axt = '';
  const ciz = () => { const t = azLow(axt.trim()), l = ana.filter(x => !t || azLow(`${x.kontragent} ${x.voen} ${x.nomre}`).includes(t));
    $('#mqsiy').innerHTML = l.length ? `<table class="t" data-flt="0"><thead><tr><th>Nömrə</th><th>Tarix</th><th>Növ</th><th>Qarşı tərəf</th><th>Bağlı sənədlər</th></tr></thead><tbody>
      ${l.map(x => `<tr data-id="${x.id}" style="cursor:pointer"><td><b>${esc(x.nomre || '—')}</b></td><td>${fd(x.tarix)}</td><td>${esc((MQ_SABLON[x.nov] || {}).ad || x.nov)}</td>
        <td>${esc(qisaAd(x.kontragent || ''))}<div class="cell-sub">${esc(x.voen || '')}</div></td><td>${bag(x.id).map(b => `<span class="badge">${esc((MQ_SABLON[b.nov] || {}).ad || b.nov)}</span>`).join(' ') || '<span class="muted">—</span>'}</td></tr>`).join('')}</tbody></table>`
      : `<div class="empty muted" style="padding:30px">${ana.length ? 'Tapılmadı' : 'Hələ müqavilə yoxdur — "Yeni müqavilə" ilə başlayın.'}</div>`;
    $$('#mqsiy [data-id]').forEach(tr => tr.onclick = () => { location.hash = '#/muqlar?id=' + tr.dataset.id; }); };
  $('#page').innerHTML = `<div class="ced-ust"><input class="in" id="mqax" placeholder="Axtar: qarşı tərəf, VÖEN, nömrə…" style="max-width:320px"></div><div class="card" style="padding:0" id="mqsiy"></div>
    <p class="muted" style="font-size:12.5px">Şirkətin öz məlumatları <a href="#/ayarlar?t=rekv">Ayarlar → Rekvizitlər</a>dən götürülür. Qarşı tərəfin rekvizitləri bir dəfə yazılır, növbəti müqavilələrdə özü dolur.</p>`;
  $('#mqax').oninput = e => { axt = e.target.value; ciz(); }; ciz();
  if ($('#mqyeni')) $('#mqyeni').onclick = () => { const m = modal('Yeni müqavilə — şablonu seçin', `<div class="mq-sec">${MQ_ESAS.map(k => `<button class="mq-kart" data-sb="${k}"><b>${MQ_SABLON[k].ad}</b><span>${MQ_SABLON[k].qisa}</span></button>`).join('')}</div>
      <p class="muted" style="font-size:12.5px;margin:12px 0 0">Qiymət protokolu, təhvil-təslim aktı, hesab-faktura və ləğv razılaşması müqavilənin içindən əlavə olunur.</p>`, '', true);
    $$('[data-sb]', m).forEach(b => b.onclick = () => { closeModal(); location.hash = '#/muqlar?yeni=' + b.dataset.sb; }); };
}
// Redaktor: müqavilə və ya bağlı sənəd
async function pageMuqRed(id, params) {
  const w = canWrite(), A = await ayarlar();
  const [kont, hamisi] = await Promise.all([all(() => sb.from('kontragentler').select('voen,ad,unvan,telefon,hesab').order('ad')), MQDB.hamisi()]);
  let r = id ? hamisi.find(x => x.id === id) || null : null;
  if (id && !r) { toast('Sənəd tapılmadı'); location.hash = '#/muqlar'; return; }
  const anaId = r ? r.ana_id : +params.get('ana') || null;
  const M = anaId ? hamisi.find(x => x.id === anaId) || null : null;
  if (!r) { const nov = params.get('yeni'), S_ = MQ_SABLON[nov] || MQ_SABLON.xidmet;
    const nomreler = hamisi.filter(x => x.nov === nov).map(x => parseInt(String(x.nomre || '').replace(/\D/g, '')) || 0);
    r = { nov, tarix: today(), nomre: S_.bag ? (M ? M.nomre : '') : String((nomreler.length ? Math.max(...nomreler) : 0) + 1).padStart(2, '0'), voen: M ? M.voen : '', kontragent: M ? M.kontragent : '',
      data: M ? { onlar: { ...(M.data.onlar || {}) }, el: [] } : { onlar: {}, el: [] } };
    // bağlı sənəd: protokoldan və ya aktdan malları götür
    if (M && ['akt', 'faktura'].includes(nov)) { const kay = hamisi.filter(x => x.ana_id === M.id && (nov === 'faktura' ? ['akt', 'protokol'] : ['protokol']).includes(x.nov)).sort((a, b) => b.id - a.id)[0];
      if (kay) r.data.el = (kay.data.el || []).map(x => ({ ...x, miqdar: kay.nov === 'protokol' ? '' : x.miqdar })); }
  }
  const S_ = MQ_SABLON[r.nov] || MQ_SABLON.xidmet, d = r.data = r.data || {}; d.onlar = d.onlar || {}; d.f = d.f || {}; d.el = d.el || [];
  shell('muqlar', S_.ad + (r.nomre ? ' № ' + r.nomre : ''), M ? `${(MQ_SABLON[M.nov] || {}).ad} № ${M.nomre || ''} əlavəsi` : (r.kontragent || ''),
    `<a class="btn" href="#/muqlar${M ? '?id=' + M.id : ''}">← Geri</a><button class="btn" id="mqword">${ico('down')}Word</button><button class="btn primary" id="mqpdf">${ico('print')}Çap / PDF</button>`);
  const dis = w ? '' : 'disabled';
  const bagli = r.id ? hamisi.filter(x => x.ana_id === r.id) : [];
  const xana = (ad, nm, v, tip, ops) => `<div class="field"><label class="f">${ad}</label>${ops ? `<select class="in" data-k="${nm}" ${dis}>${ops.map(o => `<option ${String(v) === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`
    : `<input class="in" data-k="${nm}" ${tip === 'date' ? 'type="date"' : ''} value="${esc(v || '')}" ${dis}>`}</div>`;
  const yaz = () => {
    const rol = S_.rol || [M && M.data.rA || 'İcraçı', M && M.data.rB || 'Sifarişçi'];
    $('#page').innerHTML = `<div class="mq-red"><div class="mq-sol">
      <div class="card" style="padding:14px 16px"><h3 style="margin:0 0 10px">Əsas</h3><div class="row2">${xana('Nömrə', 'nomre', r.nomre)}${xana('Tarix', 'tarix', r.tarix, 'date')}</div>
        ${xana('Şəhər', 'sehir', d.sehir || A.firma_sehir || '')}
        ${S_.bag ? '' : `<div class="row2">${xana('Birinci tərəfin adı', 'rA', d.rA || rol[0])}${xana('İkinci tərəfin adı', 'rB', d.rB || rol[1])}</div>
          ${xana('Biz hansı tərəfik?', 'biz', d.biz === 'B' ? `${d.rB || rol[1]} (ikinci)` : `${d.rA || rol[0]} (birinci)`, null, [`${d.rA || rol[0]} (birinci)`, `${d.rB || rol[1]} (ikinci)`])}`}</div>
      <div class="card" style="padding:14px 16px;margin-top:12px"><h3 style="margin:0 0 10px">Qarşı tərəf</h3>
        ${S_.bag && M ? `<div class="muted" style="font-size:13px">${esc(d.onlar.ad || '')} · VÖEN ${esc(d.onlar.voen || '')} — müqavilədən götürülür.</div>` : `
        <div class="field"><label class="f">Kontragentdən seç</label><input class="in" id="mqkn" list="mqkl" placeholder="Ad və ya VÖEN yazın…" ${dis}><datalist id="mqkl">${kont.map(k => `<option value="${esc(k.voen || '')} — ${esc(k.ad)}">`).join('')}</datalist></div>
        ${TERAF_XANA.map(([k, ad]) => xana(ad, 'o_' + k, d.onlar[k] || '')).join('')}
        <div class="muted" style="font-size:12px">VÖEN-in son rəqəmi 2-dirsə, tərəf fərdi sahibkar kimi yazılır.</div>`}</div>
      ${(S_.f || []).length ? `<div class="card" style="padding:14px 16px;margin-top:12px"><h3 style="margin:0 0 10px">Şərtlər</h3>${S_.f.map(([k, ad, def, tip]) => xana(ad, 'f_' + k, d.f[k] != null ? d.f[k] : def, Array.isArray(tip) ? null : tip, Array.isArray(tip) ? tip : null)).join('')}</div>` : ''}
      ${S_.el ? `<div class="card" style="padding:14px 16px;margin-top:12px"><h3 style="margin:0 0 6px">Mallar (işlər, xidmətlər)</h3><div class="muted" style="font-size:12px;margin-bottom:8px">Qiymət ƏDV-siz yazılır. Excel-dən sütunları (ad, vahid, miqdar, qiymət) kopyalayıb "Yapışdır"la əlavə edin.</div>
        <div style="max-height:420px;overflow:auto"><table class="t mq-el" data-flt="0"><thead><tr><th>Ad</th><th style="width:70px">Vahid</th>${S_.el === 'protokol' ? '' : '<th style="width:80px">Miqdar</th>'}<th style="width:95px">Qiymət</th><th></th></tr></thead><tbody>
          ${d.el.map((x, i) => `<tr><td><input class="in" data-e="${i}:ad" value="${esc(x.ad || '')}" ${dis}></td><td><input class="in" data-e="${i}:vahid" value="${esc(x.vahid || '')}" ${dis}></td>
            ${S_.el === 'protokol' ? '' : `<td><input class="in" data-e="${i}:miqdar" value="${esc(x.miqdar || '')}" style="text-align:right" ${dis}></td>`}<td><input class="in" data-e="${i}:qiymet" value="${esc(x.qiymet || '')}" style="text-align:right" ${dis}></td>
            <td>${w ? `<button class="btn sm" data-es="${i}">✕</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
        ${w ? `<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><button class="btn sm" id="mqe1">+ Sətir</button><button class="btn sm" id="mqyap">Excel-dən yapışdır</button>${d.el.length ? '<button class="btn sm" id="mqetem">Hamısını sil</button>' : ''}</div>` : ''}
        ${S_.el !== 'protokol' && d.el.length ? `<div style="margin-top:8px;font-size:13px">${(() => { const t = malTop(d.el, +(d.f.edv || 18)); return `Cəmi: <b>${fmt(t.t, 2)}</b> · ƏDV: ${fmt(t.e, 2)} · Yekun: <b>${fmt(t.cem, 2)} ₼</b>`; })()}</div>` : ''}</div>` : ''}
      ${r.id && !S_.bag ? `<div class="card" style="padding:14px 16px;margin-top:12px"><h3 style="margin:0 0 10px">Bağlı sənədlər</h3>
        ${bagli.map(b => `<div class="mq-bag"><a href="#/muqlar?id=${b.id}">${esc((MQ_SABLON[b.nov] || {}).ad || b.nov)}${b.nomre ? ' № ' + esc(b.nomre) : ''}</a><span class="muted">${fd(b.tarix)}</span></div>`).join('') || '<div class="muted" style="font-size:13px">Yoxdur</div>'}
        ${w ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">${MQ_BAG.map(k => `<a class="btn sm" href="#/muqlar?yeni=${k}&ana=${r.id}">+ ${MQ_SABLON[k].ad}</a>`).join('')}</div>` : ''}</div>` : ''}
      ${w ? `<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap"><button class="btn primary" id="mqsax">Yadda saxla</button>${r.id ? '<button class="btn danger" id="mqsil">Sil</button>' : ''}</div>` : ''}
    </div><div class="mq-sag"><div class="mq-ust"><span class="muted" style="font-size:12.5px">${d.html ? 'Mətn əl ilə düzəldilib' : 'Önizləmə — xanalar dəyişəndə yenilənir'}</span>
      ${w ? `<button class="btn sm" id="mqduz">${d.html ? 'Şablona qaytar' : 'Mətni düzəlt'}</button>` : ''}</div><div class="mq-kagiz" id="mqon"></div></div></div>`;
    on();
    const oxu = () => { $$('[data-k]').forEach(el => { const k = el.dataset.k, v = el.value;
      if (k === 'nomre') r.nomre = v.trim(); else if (k === 'tarix') r.tarix = v; else if (k === 'sehir') d.sehir = v; else if (k === 'rA') d.rA = v; else if (k === 'rB') d.rB = v;
      else if (k === 'biz') d.biz = el.selectedIndex === 1 ? 'B' : 'A'; else if (k.startsWith('o_')) d.onlar[k.slice(2)] = v.trim(); else if (k.startsWith('f_')) d.f[k.slice(2)] = v; });
      $$('[data-e]').forEach(el => { const [i, s] = el.dataset.e.split(':'); d.el[+i][s] = s === 'miqdar' || s === 'qiymet' ? el.value.replace(/\s/g, '').replace(',', '.') : el.value; }); };
    $$('[data-k],[data-e]').forEach(el => el.addEventListener('input', () => { oxu(); clearTimeout(yaz.t); yaz.t = setTimeout(on, 250); }));
    bankBagla(document, { iban: '[data-k="o_hh"]', ad: '[data-k="o_bank"]', kod: '[data-k="o_bank_kod"]', voen: '[data-k="o_bank_voen"]', swift: '[data-k="o_swift"]', mh: '[data-k="o_mh"]' });
    if ($('#mqkn')) $('#mqkn').onchange = e => { const v = e.target.value.split(' — ')[0].trim(), k = kont.find(x => (x.voen || '') === v || azLow(x.ad) === azLow(e.target.value)); if (!k) return;
      const kohne = hamisi.filter(x => x.voen === k.voen && x.data && x.data.onlar).sort((a, b) => b.id - a.id)[0];
      d.onlar = { ...(kohne ? kohne.data.onlar : {}), ad: (kohne && kohne.data.onlar.ad) || k.ad, voen: k.voen || '', unvan: (kohne && kohne.data.onlar.unvan) || k.unvan || '', telefon: (kohne && kohne.data.onlar.telefon) || k.telefon || '', hh: (kohne && kohne.data.onlar.hh) || k.hesab || '' };
      setTimeout(yaz, 0); toast(kohne ? 'Rekvizitlər əvvəlki müqavilədən götürüldü' : 'Kontragent seçildi — rekvizitləri tamamlayın'); };
    $$('[data-es]').forEach(b => b.onclick = () => { oxu(); d.el.splice(+b.dataset.es, 1); yaz(); });
    if ($('#mqe1')) $('#mqe1').onclick = () => { oxu(); d.el.push({ ad: '', vahid: 'ədəd', miqdar: '', qiymet: '' }); yaz(); };
    if ($('#mqetem')) $('#mqetem').onclick = async () => { if (await tesdiq('Bütün mallar silinsin?')) { d.el = []; yaz(); } };
    if ($('#mqyap')) $('#mqyap').onclick = () => { oxu(); const m = modal('Excel-dən yapışdır', `<p class="muted" style="margin-top:0;font-size:13px">Sütunlar: <b>ad, vahid, ${S_.el === 'protokol' ? '' : 'miqdar, '}qiymət</b> (vahid olmasa da olar). Excel-də seçib kopyalayın və bura yapışdırın.</p>
        <textarea class="in" id="mqtx" rows="10" style="font-family:monospace"></textarea><label style="display:flex;gap:6px;align-items:center;margin-top:8px;font-size:13px"><input type="checkbox" id="mqedvli"> Qiymətlər ƏDV daxil yazılıb (18%-i çıxılsın)</label>`,
        '<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="mqtxok">Əlavə et</button>');
      $('#mqtxok', m).onclick = () => { const edvli = $('#mqedvli', m).checked; let n = 0;
        $('#mqtx', m).value.split(/\r?\n/).map(s => s.split('\t').map(x => x.trim())).filter(c => c[0]).forEach(c => {
          const ed = c.map(x => x.replace(/\s/g, '').replace(',', '.')), rq = x => x !== '' && !isNaN(+x);
          if (/^\d+$/.test(c[0]) && c.length > 2 && !rq(ed[1])) { c.shift(); ed.shift(); }   // S/S sütunu
          const rs = ed.map((x, i) => rq(x) ? i : -1).filter(i => i > 0), ad = c[0];
          const qiy = rs.length ? +ed[rs[rs.length - 1]] : 0, miq = S_.el !== 'protokol' && rs.length > 1 ? +ed[rs[rs.length - 2]] : '', vah = c.find((x, i) => i > 0 && !rq(ed[i]) && x) || 'ədəd';
          d.el.push({ ad, vahid: vah, miqdar: miq === '' ? '' : String(miq), qiymet: String(edvli ? r2(qiy / 1.18 * 10000) / 10000 : qiy) }); n++; });
        closeModal(); toast(n + ' sətir əlavə edildi'); yaz(); }; };
    if ($('#mqduz')) $('#mqduz').onclick = async () => { oxu();
      if (d.html) { if (!await tesdiq('Əl ilə edilən düzəlişlər silinib mətn şablondan yenidən qurulsun?')) return; delete d.html; yaz(); return; }
      const on_ = $('#mqon .mq-doc'); on_.contentEditable = 'true'; on_.focus(); $('#mqduz').textContent = 'Düzəlişi götür';
      $('#mqduz').onclick = () => { const kl = on_.cloneNode(true); kl.querySelector('h1') && kl.querySelector('h1').remove(); kl.querySelector('.bas') && kl.querySelector('.bas').remove(); d.html = kl.innerHTML; yaz(); toast('Düzəliş götürüldü — "Yadda saxla"nı basın'); }; };
    if ($('#mqsax')) $('#mqsax').onclick = async () => { oxu();
      if (!S_.bag && !d.onlar.ad) return toast('Qarşı tərəfin adını yazın');
      const t = malTop(d.el, +(d.f.edv || 18)), row = { nov: r.nov, nomre: r.nomre || null, tarix: r.tarix || today(), voen: d.onlar.voen || null, kontragent: d.onlar.ad || null,
        mebleg: S_.el ? (S_.el === 'protokol' ? 0 : t.cem) : num(d.f.limit), data: d, ana_id: anaId };
      try { if (!r.id) r.id = Date.now(); await MQDB.yaz(r.id, row);
        toast('Yadda saxlanıldı'); location.hash = '#/muqlar?id=' + r.id; route(); } catch (er) { fail(er); } };
    if ($('#mqsil')) $('#mqsil').onclick = async () => { if (!await tesdiq(`${S_.ad} silinsin?${bagli.length ? ' Bağlı sənədlər də silinəcək.' : ''}`)) return;
      try { await MQDB.sil([r.id, ...bagli.map(b => b.id)]); toast('Silindi'); location.hash = '#/muqlar' + (M ? '?id=' + M.id : ''); } catch (er) { fail(er); } };
  };
  const on = () => { const el = $('#mqon'); if (el) el.innerHTML = mqHtml(r, A, M); };
  yaz();
  $('#mqpdf').onclick = () => mqEndir(r, A, M, false);
  $('#mqword').onclick = () => mqEndir(r, A, M, true);
}

// Saytı telefonda / kompüterdə ayrıca proqram kimi quraşdırmaq (PWA)
const quraşdırılıb = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
async function proqramQur() {
  const ad = BREND === 'ledgera' ? BREND_AD : 'SimplePOS';
  if (window.QURASDIR) { const e = window.QURASDIR; window.QURASDIR = null; e.prompt(); const r = await e.userChoice.catch(() => ({})); if (r.outcome === 'accepted') toast(ad + ' quraşdırıldı — ikonu iş masasında / ekranda tapın', 5000); return; }
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), android = /Android/.test(ua);
  const addim = ios ? `<ol style="padding-left:20px;line-height:1.8"><li>Saytı <b>Safari</b>-də açın (Chrome-da yox).</li><li>Aşağıdakı <b>Paylaş</b> düyməsinə basın (kvadrat və yuxarı ox ⬆️).</li><li>Siyahıdan <b>“Ana ekrana əlavə et”</b> (Add to Home Screen) seçin.</li><li><b>Əlavə et</b>ə basın — ekranda ${ad} ikonu çıxacaq.</li></ol>`
    : android ? `<ol style="padding-left:20px;line-height:1.8"><li>Saytı <b>Chrome</b>-da açın.</li><li>Yuxarı sağdakı <b>⋮</b> menyusuna basın.</li><li><b>“Proqramı quraşdır”</b> və ya <b>“Ana ekrana əlavə et”</b> seçin.</li></ol>`
    : `<ol style="padding-left:20px;line-height:1.8"><li>Saytı <b>Google Chrome</b> və ya <b>Microsoft Edge</b>-də açın.</li><li>Ünvan sətrinin sağındakı <b>quraşdırma ikonuna</b> (⊕ və ya monitor) basın — yoxdursa, <b>⋮ → Yayımla, saxla və paylaş → Səhifəni proqram kimi quraşdır</b>.</li><li>${ad} ayrıca pəncərədə açılacaq, iş masasında və Başlat menyusunda ikonu olacaq.</li></ol>`;
  modal(`${ad} — proqram kimi quraşdırın`, `<p style="margin-top:0">Quraşdırandan sonra ${ad} ayrıca ikonla, öz pəncərəsində açılır. Yeniləmələr özü gəlir — yenidən yükləmək lazım deyil.</p>${addim}`, '<button class="btn primary" data-close>Aydındır</button>');
}
/* ---------- Kontragentlər ---------- */
/* ---------- Gələn qaimələr: mal / xidmət təsnifatı (mənfəət-zərər üçün) ---------- */
const NOV_AD = { mal: 'Mal', xidmet: 'Xidmət', qarisiq: 'Qarışıq' };
// qeyd və kontragent adına görə təxmin (yalnız təklif kimi göstərilir)
const XIDMET_SOZ = /xidmət|xidmet|(?:^|[^a-zəöüğıçş])icar[əe]|kirayə|kiraye|təmir|temir|quraşdırma|qurasdirma|daşınma|dasinma|nəqliyyat|neqliyyat|daşıma|kommunal|elektrik enerji|elektrik enerjisi|qaz təchizat|su təchizat|kanalizasiya|internet|rabitə|rabite|telefon xidm|mobil|reklam|məsləhət|meslehet|konsult|audit|mühafizə|muhafize|təmizlik|temizlik|təlim|telim|kurs|sığorta|sigorta|poçt|poct|kuryer|layihə|layihe|proqram təminat|abunə|abune|lizinq|servis|texniki baxış|yükləmə|boşaltma|ekspeditor|logistik/i;
const MAL_SOZ = /məhsul|mehsul|\bmal\b|mallar|ərzaq|erzaq|qida|material|ehtiyat hissə|avadanlıq|avadanliq|göndərilən|gonderilen|təhvil|tehvil|satış|satis|topdan/i;
function novTexmin(metn) { const t = azLow(String(metn || '')); const x = XIDMET_SOZ.test(t), m = MAL_SOZ.test(t); return x && !m ? 'xidmet' : m && !x ? 'mal' : null; }
// xidmət göstərən tanınmış təşkilatlar (adına görə)
const XIDMET_AD = /kommunal|işıq|isiq|azərsu|azersu|azəriqaz|azeriqaz|qaz təchizat|qazpaylama|enerji|elektrik şəbəkə|aztelekom|telekom|bakcell|azercell|\bnar\b|nar mobile|rabitə|rabite|internet|bank|sığorta|sigorta|lizinq|poçt|poct|mühafizə|muhafize|nəqliyyat|neqliyyat|logistik|kargo|cargo|taksi|reklam|audit|konsalt|məsləhət|universitet|məktəb|tibb|klinika|xəstəxana|otel|restoran|(?:^|[^a-zəöüğıçş])icar[əe]|xidmət|xidmet|caspos|kassa xidm|meliorasiya|şəbəkə|sebeke/i;
// avtomatik növ: əl ilə seçilməyibsə — xidmət əlaməti varsa xidmət, yoxdursa mal
const novAvto = (ad, metn) => XIDMET_AD.test(azLow(String(ad || ''))) || novTexmin(String(ad || '') + ' ' + String(metn || '')) === 'xidmet' ? 'xidmet' : 'mal';
async function kontragentNovYaz(voen, ad, nov) {
  const r = await q(sb.from('kontragentler').update({ nov: nov || null }).eq('voen', voen).select('id'));
  if (!r.length) await q(sb.from('kontragentler').insert({ voen, ad: ad || voen, nov: nov || null }));
}
async function pageMalXidmet(params) {
  const w = canWrite(), f = params.get('f') || 'hamisi';
  const [qm, kl] = await Promise.all([
    all(() => sb.from('qaimeler').select('id,voen,kontragent,esas,edvsiz,nov,qeyd,xam').eq('istiqamet', 'gelen').eq('ilkin', false).order('id')),
    all(() => sb.from('kontragentler').select('voen,ad,nov').order('id'))]);
  const KN = new Map(kl.map(k => [k.voen, k.nov]));
  const K = new Map();
  qm.forEach(x => { const o = K.get(x.voen) || { voen: x.voen, ad: x.kontragent, say: 0, cem: 0, ayri: 0, mal: 0, xid: 0, metn: '' }; o.say++; o.cem += num(x.esas) + num(x.edvsiz); o.ad = x.kontragent || o.ad;
    if (x.nov) { o.ayri++; o[x.nov === 'mal' ? 'mal' : 'xid'] += num(x.esas) + num(x.edvsiz); }
    if (o.metn.length < 3000) o.metn += ' ' + (x.qeyd || '') + ' ' + ((x.xam && (x.xam['Əsas qeyd'] || '')) || '') + ' ' + ((x.xam && (x.xam['Əlavə qeyd'] || '')) || ''); K.set(x.voen, o); });
  let L = [...K.values()].map(o => ({ ...o, nov: KN.get(o.voen) || null, avto: novAvto(o.ad, o.metn) })).sort((a, b) => b.cem - a.cem);
  L.forEach(o => { o.son = o.nov && o.nov !== 'qarisiq' ? o.nov : o.nov === 'qarisiq' ? 'qarisiq' : o.avto; });
  const cem = l => l.reduce((s, o) => s + o.cem, 0), hamisi = L.slice();
  if (f === 'mal') L = L.filter(o => o.son === 'mal'); else if (f === 'qar') L = L.filter(o => o.nov === 'qarisiq'); else if (f === 'xid') L = L.filter(o => o.son === 'xidmet');
  const ml = hamisi.filter(o => o.son === 'mal'), xl = hamisi.filter(o => o.son === 'xidmet'), av = hamisi.filter(o => !o.nov);
  $('#page').innerHTML = `<div class="grid kpis"><div class="card kpi"><div class="lbl">Mal</div><div class="val">${man(cem(ml))}</div><div class="cmp">${ml.length} təchizatçı</div></div>
      <div class="card kpi"><div class="lbl">Xidmət</div><div class="val">${man(cem(xl))}</div><div class="cmp">${xl.length} təchizatçı</div></div>
</div>
    <div class="ced-ust" style="margin-top:14px"><div class="seg" id="mxf">${[['hamisi', 'Hamısı'], ['mal', 'Mal'], ['xid', 'Xidmət'], ['qar', 'Qarışıq']].map(([k, t]) => `<button data-f="${k}" class="${f === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
    <div class="tbl-wrap"><table class="t"><thead><tr><th>VÖEN</th><th>Təchizatçı</th><th class="n">Qaimə</th><th class="n">Məbləğ (ƏDV-siz)</th><th>Növ</th></tr></thead>
      <tbody>${L.map(o => `<tr><td class="muted">${esc(o.voen || '')}</td><td>${esc(qisaAd(o.ad))}${o.nov === 'qarisiq' ? `<div class="cell-sub">${o.ayri} / ${o.say} qaimə ayrıca təyin olunub</div>` : ''}</td><td class="n">${fmt(o.say)}</td><td class="n">${fmt(o.cem, 2)}</td>
        <td>${w ? `<select class="in" data-nv="${esc(o.voen)}" data-ad="${esc(o.ad || '')}" style="padding:4px 8px;width:auto">${[['mal', 'Mal'], ['xidmet', 'Xidmət'], ['qarisiq', 'Qarışıq']].map(([k, t]) => `<option value="${k}" ${o.son === k ? 'selected' : ''}>${t}</option>`).join('')}</select>` : esc(NOV_AD[o.son] || '—')}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Siyahı boşdur</td></tr>'}</tbody></table></div>
    <p class="muted" style="font-size:12.5px">Növ təchizatçının adına və qaimə qeydlərinə görə seçilir. Səhvdirsə, siyahıdan dəyişin.</p>`;
  $$('#mxf button').forEach(b => b.onclick = () => { location.hash = `#/kontragent?t=nov&f=${b.dataset.f}`; });
  $$('[data-nv]').forEach(s => s.onchange = async () => { try { await kontragentNovYaz(s.dataset.nv, s.dataset.ad, s.value); toast('Yadda saxlanıldı'); refresh(); } catch (er) { fail(er); } });
}
// Kontragentlər: Borclar / Mal-Xidmət keçidi hər iki görünüşdə eyni yerdə — başlığın altında, solda
function ktBar(on) {
  const pg = $('#page'); if (!pg) return;
  const d = document.createElement('div'); d.className = 'seg ust-seg no-print'; d.id = 'kt';
  d.innerHTML = [['', 'Borclar (531 / 211)'], ['nov', 'Mal / Xidmət']].map(([k, t]) => `<button data-t="${k}" class="${k === on ? 'on' : ''}">${t}</button>`).join('');
  pg.parentElement.insertBefore(d, pg);
  $$('button', d).forEach(b => b.onclick = () => { location.hash = '#/kontragent' + (b.dataset.t ? '?t=' + b.dataset.t : ''); });
}
async function pageKontragent(params) {
  params = params || new URLSearchParams();
  if (params.get('t') === 'nov') {
    shell('kontragent', 'Kontragentlər', 'Gələn qaimələr: mal və xidmət', ''); ktBar('nov');
    return pageMalXidmet(params);
  }
  const ist = params.get('ist') === 'geden' ? 'geden' : 'gelen', f = params.get('f') || 'hamisi';
  // dövr: a — b (təqvimlə). Ay seçəndə ayın 1-i — sonu olur
  const ay0 = params.get('ay') || ayBasi(today()), ay = params.get('a') || ay0, son = params.get('b') || (params.get('a') ? ayinSonu(ayBasi(params.get('a'))) : ayinSonu(ay0));
  const tamAy = ay.slice(8) === '01' && son === ayinSonu(ay), dovrYazi = tamAy ? ayAdi(ay) : `${fd(ay)} — ${fd(son)}`;
  const hesab = ist === 'gelen' ? '531 — Təchizatçılar (kreditor borcu)' : '211 — Alıcılar (debitor borcu)';
  shell('kontragent', 'Kontragentlər', `${hesab} · ${dovrYazi}`, '');
  ktBar('');
  { const pg = $('#page'), d = document.createElement('div'); d.className = 'ust-filtr no-print';
    d.innerHTML = `<div class="seg" id="kist">${[['gelen', 'Təchizatçılar (531)'], ['geden', 'Alıcılar (211)']].map(([k, t]) => `<button data-i="${k}" class="${k === ist ? 'on' : ''}">${t}</button>`).join('')}</div>
<select class="in" id="kay" style="width:auto">${tamAy ? '' : '<option value="" selected>Tarix aralığı</option>'}${ayOpt(tamAy ? ay : '')}</select>
    <span class="dovr" style="margin:0"><input class="in" type="date" id="kda" value="${ay}"><span>—</span><input class="in" type="date" id="kdb" value="${son}"></span>
    ${canWrite() ? '<button class="btn" id="kilkin">İlkin qalıqlar</button>' : ''}<button class="btn" id="kuzla">${ico('doc')}Üzləşmə aktı</button><button class="btn" onclick="window.print()">${ico('print')}PDF / Çap</button>`;
    pg.parentElement.insertBefore(d, pg); }
  if ($('#kilkin')) $('#kilkin').onclick = () => ilkinQaliqlar(ist);
  $('#kuzla').onclick = () => uzlesmeAkti('', '');
  const go = (k, v) => { const p = new URLSearchParams(params); p.set(k, v); location.hash = '#/kontragent?' + p; };
  const dovr = (x, y, hansi) => { if (!x || !y) return; if (y < x) { if (hansi === 'b') x = ayBasi(y); else y = ayinSonu(ayBasi(x)); } const p = new URLSearchParams(params); p.delete('ay'); p.set('a', x); p.set('b', y); location.hash = '#/kontragent?' + p; };
  $('#kay').onchange = e => { if (e.target.value) dovr(e.target.value, ayinSonu(e.target.value)); };
  $('#kda').onchange = () => dovr($('#kda').value, $('#kdb').value, 'a'); $('#kdb').onchange = () => dovr($('#kda').value, $('#kdb').value, 'b');
  $$('#kist button').forEach(b => b.onclick = () => go('ist', b.dataset.i));
  const qarsi = ist === 'gelen' ? 'geden' : 'gelen';
  const [qm0, od, qq] = await Promise.all([all(() => sb.from('qaimeler').select('id,voen,kontragent,tarix,esas,edv,edvsiz,qaytarma').eq('istiqamet', ist).lte('tarix', son).order('tarix').order('id')),
    all(() => sb.from('v_qaime_odenisleri').select('qaime_id,tarix,mebleg,voen').eq('istiqamet', ist).lte('tarix', son).order('id')),
    all(() => sb.from('qaimeler').select('id,voen,kontragent,tarix,esas,edv,edvsiz').eq('istiqamet', qarsi).eq('qaytarma', true).lte('tarix', son).order('id'))]);
  // qaytarma qaimələri: əks istiqamətdəki qaytarma bu hesabın borcunu azaldır, bu istiqamətdəki qaytarma isə burada sayılmır
  const qm = qm0.filter(x => !x.qaytarma);
  const K = new Map(), al = v => { let o = K.get(v); if (!o) K.set(v, o = { voen: v, ad: '', ilk: 0, gel: 0, qay: 0, od: 0 }); return o; };
  const qV = new Map();
  qm.forEach(x => { const v = x.voen || '—', o = al(v), c = num(x.esas) + num(x.edv) + num(x.edvsiz); o.ad = x.kontragent || o.ad; qV.set(x.id, v);
    if (x.tarix < ay) o.ilk += c; else o.gel += c; });
  qq.forEach(x => { const o = al(x.voen || '—'), c = num(x.esas) + num(x.edv) + num(x.edvsiz); o.ad = o.ad || x.kontragent; if (x.tarix < ay) o.ilk -= c; else o.qay += c; });
  const varQay = qq.some(x => x.tarix >= ay);
  od.forEach(p => { const o = al(qV.get(p.qaime_id) || p.voen || '—'), m = num(p.mebleg); if (p.tarix < ay) o.ilk -= m; else o.od += m; });
  let L = [...K.values()].map(o => ({ ...o, ilk: r2(o.ilk), gel: r2(o.gel), qay: r2(o.qay), od: r2(o.od), son: r2(o.ilk + o.gel - o.qay - o.od) }))
    .filter(o => Math.abs(o.ilk) > 0.004 || o.gel > 0.004 || o.qay > 0.004 || o.od > 0.004 || Math.abs(o.son) > 0.004);
  if (f === 'borc') L = L.filter(o => o.son > 0.004);
  L.sort((a, b) => b.son - a.son || a.ad.localeCompare(b.ad));
  const S_ = k => r2(L.reduce((s, o) => s + o[k], 0)), v = n => Math.abs(n) < 0.005 ? '—' : fmt(n, 2);
  const A = await ayarlar();
  $('#page').innerHTML = `<div class="print-only" style="margin-bottom:10px"><div style="font-size:17px;font-weight:700">${esc(A.firma_adi || S.magaza.ad)}</div>
      <div style="font-size:14px;font-weight:600;margin-top:4px">${hesab} — ${dovrYazi}</div></div>
    <div class="ced-ust no-print"><div class="seg" id="kf">${[['hamisi', 'Hamısı'], ['borc', 'Yalnız borcu qalanlar']].map(([k, t]) => `<button data-f="${k}" class="${k === f ? 'on' : ''}">${t}</button>`).join('')}</div>
      <span class="muted" style="font-size:13px">${L.length} kontragent</span></div>
    ${L.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>№</th><th>VÖEN</th><th>Kontragent</th><th class="n">Əvvələ qalıq</th><th class="n">${ist === 'gelen' ? 'Gələn qaimələr' : 'Gedən qaimələr'}</th>${varQay ? '<th class="n">Qaytarılan</th>' : ''}<th class="n">${ist === 'gelen' ? 'Ödənilən' : 'Alınan'}</th><th class="n">Yekun borc</th></tr></thead>
      <tbody>${L.map((o, i) => `<tr class="click" data-kv="${esc(o.voen)}"><td class="muted">${i + 1}</td><td class="muted">${esc(o.voen)}</td><td>${esc(qisaAd(o.ad))}</td><td class="n">${v(o.ilk)}</td><td class="n">${v(o.gel)}</td>${varQay ? `<td class="n">${v(o.qay)}</td>` : ''}<td class="n">${v(o.od)}</td><td class="n"><b class="${o.son > 0.004 ? 'neg' : ''}">${v(o.son)}</b></td></tr>`).join('')}</tbody>
      <tfoot><tr><td></td><td></td><td>Cəmi</td><td class="n">${fmt(S_('ilk'), 2)}</td><td class="n">${fmt(S_('gel'), 2)}</td>${varQay ? `<td class="n">${fmt(S_('qay'), 2)}</td>` : ''}<td class="n">${fmt(S_('od'), 2)}</td><td class="n">${fmt(S_('son'), 2)}</td></tr></tfoot></table></div>
      <p class="muted no-print" style="font-size:12.5px">Yekun borc = əvvələ qalıq + dövrdə ${ist === 'gelen' ? 'gələn' : 'gedən'} qaimələr${varQay ? ' − qaytarılan' : ''} − dövrdə ${ist === 'gelen' ? 'ödənilən' : 'alınan'}. ${ist === 'gelen' ? 'Ödənişlər "Əvəzləşmə" bölməsindən götürülür.' : ''} Mənfi rəqəm artıq ödənişi (avansı) göstərir.</p>`
      : `<div class="card empty">${ist === 'gelen' ? 'Gələn qaimə yoxdur — Qaimələr bölməsində "İdxal: gələn" ilə yükləyin.' : 'Gedən qaimə yoxdur.'}</div>`}`;
  $$('#kf button').forEach(b => b.onclick = () => go('f', b.dataset.f));
  $$('[data-kv]').forEach(tr => tr.onclick = () => { const o = L.find(z => z.voen === tr.dataset.kv); kontragentAyAy(ist, o.voen, o.ad, ayBasi(ay)); });
}
/* ---------- Qarşılıqlı hesablaşmaların üzləşdirilməsi aktı ----------
   Bizim tərəfdən: Debet — kontragentin bizə borcunu artırır (gedən qaimə, ona etdiyimiz ödəniş),
   Kredit — azaldır (gələn qaimə, ondan aldığımız ödəniş). Saldo > 0: kontragent bizə borcludur; < 0: biz ona borcluyuq. */
async function uzlesmeHesabla(voen, a, b) {
  const [qm, od] = await Promise.all([all(() => sb.from('qaimeler').select('id,istiqamet,seriya,nomre,tarix,esas,edv,edvsiz,qaytarma,ilkin,kontragent').eq('voen', voen).lte('tarix', b).order('tarix').order('id')),
    all(() => sb.from('v_qaime_odenisleri').select('qaime_id,tarix,mebleg,istiqamet,voen').eq('voen', voen).lte('tarix', b).order('tarix').order('id'))]);
  const Q = new Map(qm.map(x => [x.id, x]));
  let ilk = 0; const S2 = [];
  qm.forEach(x => { const c = r2(num(x.esas) + num(x.edv) + num(x.edvsiz)), d = x.istiqamet === 'geden';
    if (x.tarix < a) { ilk += d ? c : -c; return; }
    S2.push({ t: x.tarix, s: x.ilkin ? 'İlkin qalıq' : `${x.qaytarma ? 'Qaytarma qaiməsi' : d ? 'Satış (gedən qaimə)' : 'Alış (gələn qaimə)'} ${[x.seriya, x.nomre].filter(Boolean).join(' ')}`.trim(), d: d ? c : 0, k: d ? 0 : c }); });
  od.forEach(p => { const m = r2(num(p.mebleg)), q0 = Q.get(p.qaime_id), ist = p.istiqamet || (q0 && q0.istiqamet), d = ist === 'gelen';
    if (p.tarix < a) { ilk += d ? m : -m; return; }
    S2.push({ t: p.tarix, s: `${d ? 'Ödəniş (bizdən)' : 'Ödəniş (bizə)'}${q0 ? ` — qaimə ${[q0.seriya, q0.nomre].filter(Boolean).join(' ')}` : ''}`, d: d ? m : 0, k: d ? 0 : m }); });
  S2.sort((x, y) => x.t < y.t ? -1 : x.t > y.t ? 1 : 0);
  const D = r2(S2.reduce((t, x) => t + x.d, 0)), K = r2(S2.reduce((t, x) => t + x.k, 0)); ilk = r2(ilk);
  return { ilk, S: S2, D, K, son: r2(ilk + D - K), ad: (qm.find(x => x.kontragent) || {}).kontragent || '' };
}
function uzlesmeHtml(R, o) {
  const biz = o.biz, f = n => Math.abs(n) < 0.005 ? '' : fmt(n, 2), sd = n => n > 0.004 ? [fmt(n, 2), ''] : n < -0.004 ? ['', fmt(-n, 2)] : ['', ''];
  const [iD, iK] = sd(R.ilk), [sD, sK] = sd(R.son), onlar = esc(o.ad || R.ad || o.voen);
  const netice = Math.abs(R.son) < 0.005 ? `${fd(o.b)} tarixinə tərəflər arasında borc yoxdur.`
    : `${fd(o.b)} tarixinə saldo: <b>${fmt(Math.abs(R.son), 2)} manat</b> (${manatSoz(Math.abs(R.son))}).<br>Borclu tərəf: <b>${R.son > 0 ? onlar : esc(biz.ad)}</b>. Kreditor tərəf: <b>${R.son > 0 ? esc(biz.ad) : onlar}</b>.`;
  const imza = (ad, rehber, muh) => `<td style="width:50%;vertical-align:top;padding-top:6px"><b>${ad}</b><br><br>Rəhbər: ____________ ${esc(soyadIn(rehber || ''))}<br><br>Baş mühasib: ____________ ${esc(soyadIn(muh || ''))}<br><br>M.Y.</td>`;
  return `<div class="mq-doc uz"><h1>QARŞILIQLI HESABLAŞMALARIN ÜZLƏŞDİRİLMƏSİ AKTI</h1>
    <p style="text-align:center;margin:0 0 12px">${fd(o.a)} — ${fd(o.b)} dövrü üzrə</p>
    <p>Biz, aşağıda imza edənlər, bir tərəfdən <b>${esc(biz.ad)}</b> (VÖEN ${esc(biz.voen || '—')}) və digər tərəfdən <b>${onlar}</b> (VÖEN ${esc(o.voen)}),
      qarşılıqlı hesablaşmaların vəziyyətini üzləşdirərək bu aktı tərtib etdik:</p>
    <table class="uzt"><thead><tr><th colspan="4">${esc(biz.ad)} məlumatlarına görə, manat</th><th colspan="4">${onlar} məlumatlarına görə, manat</th></tr>
      <tr><th style="width:11%">Tarix</th><th>Sənəd</th><th style="width:11%">Debet</th><th style="width:11%">Kredit</th><th style="width:9%">Tarix</th><th>Sənəd</th><th style="width:9%">Debet</th><th style="width:9%">Kredit</th></tr></thead>
    <tbody><tr class="b"><td></td><td>Dövrün əvvəlinə saldo</td><td class="n">${iD}</td><td class="n">${iK}</td><td></td><td></td><td></td><td></td></tr>
      ${R.S.map(x => `<tr><td>${fd(x.t)}</td><td>${esc(x.s)}</td><td class="n">${f(x.d)}</td><td class="n">${f(x.k)}</td><td></td><td></td><td></td><td></td></tr>`).join('')}
      <tr class="b"><td></td><td>Dövr üzrə dövriyyə</td><td class="n">${f(R.D)}</td><td class="n">${f(R.K)}</td><td></td><td></td><td></td><td></td></tr>
      <tr class="b"><td></td><td>Dövrün sonuna saldo</td><td class="n">${sD}</td><td class="n">${sK}</td><td></td><td></td><td></td><td></td></tr></tbody></table>
    <p>${netice}</p>
    <table style="width:100%;margin-top:22px;border:0"><tr>${imza(esc(biz.ad), biz.rehber, o.A.bas_muhasib)}${imza(onlar, '', '')}</tr></table></div>`;
}
const UZ_CSS = `.uz h1{font-size:15px}.uzt{width:100%;border-collapse:collapse;font-size:11.5px;margin:8px 0 12px}.uzt th,.uzt td{border:1px solid #000;padding:3px 5px;vertical-align:top}.uzt th{background:#f1f1f1;font-weight:600;text-align:center}.uzt td.n{text-align:right;white-space:nowrap}.uzt tr.b td{font-weight:700}`;
async function uzlesmeAkti(voen, ad) {
  const il = today().slice(0, 4), kt = await all(() => sb.from('qaimeler').select('voen,kontragent').not('voen', 'is', null).order('kontragent')).catch(() => []);
  const KT = new Map(); kt.forEach(x => { if (x.voen && !KT.has(x.voen)) KT.set(x.voen, x.kontragent || ''); });
  const m = modal('Üzləşmə aktı', `<div class="row3"><div class="field" style="grid-column:span 3"><label class="f">Kontragent (VÖEN və ya ad)</label><input class="in" id="uzk" list="uzkl" value="${esc(voen ? `${voen} — ${ad || KT.get(voen) || ''}` : '')}" placeholder="Yazmağa başlayın…"><datalist id="uzkl">${[...KT].map(([v, a]) => `<option value="${esc(v)} — ${esc(a)}">`).join('')}</datalist></div></div>
    <div class="row2"><div class="field"><label class="f">Dövrün əvvəli</label><input class="in" type="date" id="uza" value="${il}-01-01"></div><div class="field"><label class="f">Dövrün sonu</label><input class="in" type="date" id="uzb" value="${today()}"></div></div>
    <div id="uzon" style="max-height:52vh;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:16px;background:#fff;display:none"></div>`,
    `<button class="btn" data-close>Bağla</button><button class="btn" id="uzw" disabled>Word</button><button class="btn" id="uzp" disabled>${ico('print')}PDF / Çap</button><button class="btn primary" id="uzh">Hazırla</button>`, true);
  let son = null;
  const hazirla = async () => {
    const v = ($('#uzk', m).value.match(/^\s*(\d{6,10})/) || [])[1]; if (!v) return toast('Kontragentin VÖEN-ini seçin');
    const a = $('#uza', m).value, b = $('#uzb', m).value; if (!a || !b || b < a) return toast('Dövrü düzgün seçin');
    $('#uzh', m).disabled = true;
    try { const A = await ayarlar(), R = await uzlesmeHesabla(v, a, b), o = { voen: v, ad: KT.get(v) || R.ad, a, b, A, biz: bizTeraf(A) };
      son = { R, o }; const d = $('#uzon', m); d.style.display = ''; d.innerHTML = `<style>${MQ_CSS}${UZ_CSS}</style>` + uzlesmeHtml(R, o);
      $('#uzw', m).disabled = $('#uzp', m).disabled = false; } catch (e) { fail(e); }
    $('#uzh', m).disabled = false;
  };
  $('#uzh', m).onclick = hazirla;
  const endir = word => { if (!son) return; const { R, o } = son, ad2 = `Üzləşmə aktı ${qisaAd(o.ad || o.voen)} ${o.b}`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(ad2)}</title><style>@page{size:A4;margin:14mm 12mm}${MQ_CSS}${UZ_CSS}</style></head><body>${uzlesmeHtml(R, o)}${word ? '' : '<script>onload=()=>setTimeout(()=>print(),300)<\/script>'}</body></html>`;
    if (word) { const x = document.createElement('a'); x.href = URL.createObjectURL(new Blob(['\ufeff', html], { type: 'application/msword' })); x.download = ad2.replace(/[\\/:*?"<>|]/g, '') + '.doc'; x.click(); return; }
    const w = window.open('', '_blank'); if (!w) return toast('Brauzer yeni pəncərənin açılmasına icazə vermir', 5000); w.document.write(html); w.document.close(); };
  $('#uzw', m).onclick = () => endir(true); $('#uzp', m).onclick = () => endir(false);
  if (voen) hazirla();
}
// Yuvarlaqlaşdırma fərqləri: 0,01–0,05 ₼ artıq ödəniş (qaimə "artıq ödənilib" görünür) və ya 0,01–0,05 ₼ qalıq
async function yuvarlaqYoxla() {
  const v = await all(() => sb.from('v_qaimeler').select('*').gte('qaliq', -0.05).lte('qaliq', 0.05).order('tarix')).catch(() => []);
  const L = v.filter(x => Math.abs(num(x.qaliq)) > 0.004);
  const b = $('#cyuv'); if (!b || !L.length) return;
  b.hidden = false; b.textContent = `Yuvarlaqlaşdırma fərqləri (${L.length})`;
  // Yalnız göstərir: heç nə avtomatik yazılmır və dəyişmir. Qaiməni açıb nə edəcəyinizə özünüz qərar verirsiniz.
  b.onclick = () => {
    const m = modal(`Yuvarlaqlaşdırma fərqləri (${L.length})`, `<p class="muted" style="margin-top:0;font-size:13px">Bu qaimələrdə ödənişlə qaimənin məbləği arasında 0,01–0,05 ₼ fərq var. Proqram bunları özü düzəltmir — qaiməni açıb ödənişə baxın, lazım olsa düzəldin və ya silin.</p>
      <div style="max-height:60vh;overflow:auto"><table class="t" data-flt="0"><thead><tr><th>Növ</th><th>Kontragent</th><th>Qaimə</th><th>Tarix</th><th class="n">Məbləğ</th><th class="n">Fərq</th><th></th></tr></thead><tbody>
      ${L.map((x, i) => `<tr><td>${x.istiqamet === 'gelen' ? 'Gələn' : 'Gedən'}</td><td>${esc(qisaAd(x.kontragent || ''))}</td><td style="white-space:nowrap">${esc([x.seriya, x.nomre].filter(Boolean).join(' '))}</td><td>${fd(x.tarix)}</td>
        <td class="n">${fmt(x.cem, 2)}</td><td class="n">${num(x.qaliq) > 0 ? `<span class="neg">${fmt(x.qaliq, 2)} qalıb</span>` : `<span>${fmt(-num(x.qaliq), 2)} artıq ödənilib</span>`}</td>
        <td><button class="btn sm" data-yac="${i}">Aç</button></td></tr>`).join('')}</tbody></table></div>`, `<button class="btn" data-close>Bağla</button>`, true);
    $$('[data-yac]', m).forEach(x => x.onclick = () => { closeModal(); qaimeKart(L[+x.dataset.yac]); });
  };
}
// İlkin qalıqlar: proqrama başlamazdan əvvəlki borclar (xüsusi qaimə kimi saxlanır, ona ödəniş bağlamaq olur)
async function ilkinQaliqlar(ist) {
  const ad = ist === 'gelen' ? 'Təchizatçılara borc (531)' : 'Alıcıların borcu (211)';
  const kohne = await all(() => sb.from('v_qaimeler').select('id,voen,kontragent,tarix,esas,odenilib').eq('istiqamet', ist).eq('ilkin', true).order('kontragent'));
  const il = +today().slice(0, 4), t0 = (kohne[0] && kohne[0].tarix) || `${il - 1}-12-31`;
  let L = kohne.map(x => ({ id: x.id, voen: x.voen || '', ad: x.kontragent || '', m: num(x.esas), od: num(x.odenilib) }));
  const m = modal('İlkin qalıqlar — ' + ad, `<div class="row2"><div class="field"><label class="f">Qalıq tarixi</label><input class="in" type="date" id="iqt" value="${t0}">
      <div class="cell-sub" style="margin-top:4px">Proqramda uçota başladığınız tarixdən bir gün əvvəl, məs. 31.12.${il - 1}</div></div>
    <div class="field"><label class="f">Excel-dən yapışdır</label><textarea class="in" id="iqyap" rows="2" placeholder="VÖEN · Ad · Məbləğ (hər sətir bir kontragent)"></textarea></div></div>
    <div class="tbl-wrap" style="max-height:46vh;overflow:auto"><table class="t" data-flt="0"><thead><tr><th style="width:130px">VÖEN</th><th>Kontragent</th><th class="n" style="width:140px">Məbləğ</th><th style="width:40px"></th></tr></thead><tbody id="iqb"></tbody>
      <tfoot><tr><td></td><td>Cəmi</td><td class="n" id="iqc"></td><td></td></tr></tfoot></table></div>
    <button class="btn sm" id="iqyeni" style="margin-top:8px">${ico('plus')}Sətir əlavə et</button>
    <div class="muted" style="font-size:12.5px;margin-top:8px">${ist === 'gelen' ? 'Müsbət — biz borcluyuq; mənfi — təchizatçıya avans vermişik.' : 'Müsbət — alıcı bizə borcludur; mənfi — alıcıdan avans almışıq.'} Ödənişləri sonradan bu qalıqlara bağlaya bilərsiniz.</div>`,
    `<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="iqok">Yadda saxla</button>`, true);
  const ciz = () => {
    $('#iqb', m).innerHTML = L.map((x, i) => `<tr><td><input class="in" data-i="${i}" data-k="voen" value="${esc(x.voen)}" maxlength="10" inputmode="numeric" style="padding:5px 8px"></td>
      <td><input class="in" data-i="${i}" data-k="ad" value="${esc(x.ad)}" style="padding:5px 8px"></td>
      <td><input class="in" data-i="${i}" data-k="m" value="${x.m ? String(x.m).replace('.', ',') : ''}" inputmode="decimal" style="padding:5px 8px;text-align:right"></td>
      <td>${x.od ? `<span class="muted" title="Bu qalığa ${fmt(x.od, 2)} ₼ ödəniş bağlanıb">🔒</span>` : `<button class="btn sm" data-sil="${i}" title="Sil">×</button>`}</td></tr>`).join('')
      || '<tr><td colspan="4" class="empty muted">Hələ ilkin qalıq yoxdur</td></tr>';
    $('#iqc', m).textContent = fmt(L.reduce((t, x) => t + num(x.m), 0), 2);
    $$('[data-k]', m).forEach(inp => inp.oninput = () => { const x = L[+inp.dataset.i]; x[inp.dataset.k] = inp.dataset.k === 'm' ? num(String(inp.value).replace(/\s/g, '').replace(',', '.')) : inp.value.trim();
      if (inp.dataset.k === 'm') $('#iqc', m).textContent = fmt(L.reduce((t, z) => t + num(z.m), 0), 2); });
    $$('[data-sil]', m).forEach(b => b.onclick = () => { L.splice(+b.dataset.sil, 1); ciz(); });
  };
  ciz();
  $('#iqyeni', m).onclick = () => { L.push({ voen: '', ad: '', m: 0 }); ciz(); const r = $$('#iqb tr', m); $('input', r[r.length - 1]).focus(); };
  $('#iqyap', m).onchange = () => {
    const yeni = $('#iqyap', m).value.split(/\r?\n/).map(r => r.split(/\t|;/).map(z => z.trim())).filter(r => r.length >= 2 && r.some(Boolean)).map(r => {
      const v = r.find(z => /^\d{10}$/.test(z.replace(/\s/g, ''))) || '', mb = [...r].reverse().find(z => /^-?[\d\s.,]+$/.test(z) && !/^\d{10}$/.test(z.replace(/\s/g, ''))) || '0';
      const a = r.find(z => z !== v && z !== mb) || '';
      return { voen: v.replace(/\s/g, ''), ad: a, m: num(mb.replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) };
    }).filter(x => x.voen || x.ad);
    L = L.filter(x => x.voen || x.ad || x.m).concat(yeni); $('#iqyap', m).value = ''; ciz(); toast(yeni.length + ' sətir əlavə olundu');
  };
  $('#iqok', m).onclick = async () => {
    const t = $('#iqt', m).value; if (!t) return toast('Qalıq tarixini seçin');
    const dolu = L.filter(x => (x.voen || x.ad) && x.m);
    const tekrar = dolu.map(x => x.voen).filter((v, i, a) => v && a.indexOf(v) !== i);
    if (tekrar.length) return toast('Eyni VÖEN iki dəfə yazılıb: ' + tekrar[0], 5000);
    $('#iqok', m).disabled = true;
    try {
      const qal = new Set(dolu.filter(x => x.id).map(x => x.id));
      for (const k of kohne) if (!qal.has(k.id) && !num(k.odenilib)) await q(sb.from('qaimeler').delete().eq('id', k.id));
      for (const x of dolu) {
        const r = { tarix: t, voen: x.voen || null, kontragent: x.ad || x.voen, seriya: 'İLKİN', nomre: x.voen || x.ad, esas: r2(x.m), edv: 0, edvsiz: 0, status: 'İlkin qalıq', ilkin: true };
        if (x.id) await q(sb.from('qaimeler').update(r).eq('id', x.id));
        else await q(sb.from('qaimeler').insert({ ...r, magaza_id: S.magaza.id, istiqamet: ist }));
      }
      closeModal(); toast('İlkin qalıqlar yadda saxlanıldı'); route();
    } catch (er) { $('#iqok', m).disabled = false; fail(er); }
  };
}
// Bir kontragentin ay-ay hərəkəti: hər qaimə öz ayında
async function kontragentAyAy(ist, voen, ad, secAy) {
  const qarsi = ist === 'gelen' ? 'geden' : 'gelen', V = voen === '—' ? null : voen;
  const filt = (t, i) => { let x = sb.from(t).select('*').eq('istiqamet', i); return V ? x.eq('voen', V) : x.is('voen', null); };
  const [qm0, od, qq] = await Promise.all([all(() => filt('qaimeler', ist).order('tarix').order('id')), all(() => filt('v_qaime_odenisleri', ist).order('id')),
    all(() => filt('qaimeler', qarsi).eq('qaytarma', true).order('id'))]);
  const qm = qm0.filter(x => !x.qaytarma), M = new Map(), c = x => num(x.esas) + num(x.edv) + num(x.edvsiz);
  const ayX = t => String(t).slice(0, 7) + '-01', al = a => { let o = M.get(a); if (!o) M.set(a, o = { ay: a, say: 0, gel: 0, qay: 0, od: 0 }); return o; };
  qm.forEach(x => { const o = al(ayX(x.tarix)); o.say++; o.gel += c(x); });
  qq.forEach(x => { al(ayX(x.tarix)).qay += c(x); });
  od.forEach(p => { al(ayX(p.tarix)).od += num(p.mebleg); });
  const aylar = [...M.keys()].sort(); if (!aylar.length) return toast('Hərəkət yoxdur');
  // boş aylar da görünsün
  const tam = []; for (let d = new Date(aylar[0] + 'T00:00:00'); iso(d) <= aylar[aylar.length - 1]; d.setMonth(d.getMonth() + 1)) tam.push(iso(d).slice(0, 7) + '-01');
  let q0 = 0; const R = tam.map(a => { const o = M.get(a) || { ay: a, say: 0, gel: 0, qay: 0, od: 0 }; const r = { ...o, ilk: r2(q0) }; q0 = r2(q0 + o.gel - o.qay - o.od); r.son = q0; return r; });
  const varQ = R.some(r => r.qay > 0.004), v = n => Math.abs(n) < 0.005 ? '—' : fmt(n, 2), T = k => r2(R.reduce((s, r) => s + r[k], 0));
  modal(`${esc(qisaAd(ad))} <span class="muted" style="font-weight:400;font-size:14px">· ${esc(voen)} · ${ist === 'gelen' ? '531' : '211'}</span>`, `<div class="tbl-wrap"><table class="t" data-flt="0"><thead><tr><th>Ay</th><th class="n">Qaimə</th><th class="n">Əvvələ qalıq</th><th class="n">${ist === 'gelen' ? 'Gələn qaimələr' : 'Gedən qaimələr'}</th>${varQ ? '<th class="n">Qaytarılan</th>' : ''}<th class="n">${ist === 'gelen' ? 'Ödənilən' : 'Alınan'}</th><th class="n">Son qalıq</th></tr></thead>
    <tbody>${R.map(r => `<tr style="${r.ay === secAy ? 'background:#fdf3df;font-weight:600' : ''}"><td class="nw">${ayAdi(r.ay)}</td><td class="n">${r.say || '—'}</td><td class="n">${v(r.ilk)}</td><td class="n">${v(r.gel)}</td>${varQ ? `<td class="n">${v(r.qay)}</td>` : ''}<td class="n">${v(r.od)}</td><td class="n"><b class="${r.son > 0.004 ? 'neg' : ''}">${v(r.son)}</b></td></tr>`).join('')}</tbody>
    <tfoot><tr><td>Cəmi</td><td class="n">${T('say')}</td><td></td><td class="n">${fmt(T('gel'), 2)}</td>${varQ ? `<td class="n">${fmt(T('qay'), 2)}</td>` : ''}<td class="n">${fmt(T('od'), 2)}</td><td class="n"><b>${fmt(q0, 2)}</b></td></tr></tfoot></table></div>`,
    `<button class="btn" id="kuzl" style="margin-right:auto">${ico('doc')}Üzləşmə aktı</button><button class="btn" data-close>Bağla</button>`, true);
  $('#kuzl').onclick = () => uzlesmeAkti(voen, ad);
}
function kontragentForm(x) {
  const m = modal(x ? 'Kontragenti düzəlt' : 'Yeni kontragent', `<form id="kf">
    <div class="row2"><div class="field"><label class="f">VÖEN</label><input class="in" name="v" value="${esc(x && x.voen || '')}" maxlength="10" inputmode="numeric"></div>
      <div class="field"><label class="f">Ad</label><input class="in" name="a" value="${esc(x && x.ad || '')}" required></div></div>
    <div class="row2"><div class="field"><label class="f">Telefon</label><input class="in" name="t" value="${esc(x && x.telefon || '')}"></div>
      <div class="field"><label class="f">Bank hesabı (IBAN)</label><input class="in" name="h" value="${esc(x && x.hesab || '')}"></div></div>
    <div class="field"><label class="f">Ünvan</label><input class="in" name="u" value="${esc(x && x.unvan || '')}"></div>
    <div class="field"><label class="f">Qeyd</label><input class="in" name="q" value="${esc(x && x.qeyd || '')}"></div></form>`,
    `${x ? '<button class="btn danger" id="sil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#kf', m);
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const v = { voen: f.v.value.trim() || null, ad: f.a.value.trim(), telefon: f.t.value.trim() || null, hesab: f.h.value.trim() || null, unvan: f.u.value.trim() || null, qeyd: f.q.value.trim() || null };
    try { if (x) await q(sb.from('kontragentler').update(v).eq('id', x.id)); else await q(sb.from('kontragentler').insert(v)); closeModal(); toast('Yadda saxlanıldı'); refresh(); } catch (er) { fail(er); }
  };
  if ($('#sil', m)) $('#sil', m).onclick = async () => { if (!await tesdiq('Kontragent silinsin? (qaimələrə toxunulmur)')) return;
    try { await q(sb.from('kontragentler').delete().eq('id', x.id)); closeModal(); toast('Silindi'); refresh(); } catch (er) { fail(er); } };
}

/* =====================================================================
   MÜHASİBAT — iş masası: üst panel, açıq səhifə tabları, hesabatlar,
   ödənişlər, ƏDV, depozit, alış aktları, xəbərdarlıqlar
   ===================================================================== */
const MUH_BASLIQ = Object.fromEntries(NAV_M.map(n => [n[0], n[1]]));
function mTablar() {
  const k = 'mtab_' + (S.magaza && S.magaza.id);
  if (!S.mtab || S.mtab.k !== k) { let l = []; try { l = JSON.parse(localStorage.getItem(k) || '[]'); } catch (_) {} S.mtab = { k, l: Array.isArray(l) ? l : [] }; }
  return S.mtab;
}
function mTabQeyd(p, h) {
  if (!MUH_BASLIQ[p]) return;
  const T = mTablar(), v = T.l.find(x => x.p === p);
  if (v) v.h = h; else T.l.push({ p, h });
  if (T.l.length > 8) T.l.shift();
  try { localStorage.setItem(T.k, JSON.stringify(T.l)); } catch (_) {}
}
function mTabBag(p) {
  const T = mTablar(), i = T.l.findIndex(x => x.p === p); if (i < 0) return;
  T.l.splice(i, 1); try { localStorage.setItem(T.k, JSON.stringify(T.l)); } catch (_) {}
  if (location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] === p) { const n = T.l[Math.min(i, T.l.length - 1)]; location.hash = n ? n.h : '#/cedvel'; } else route();
}
function mUstPanel(active) {
  const T = mTablar(), sonYuk = (() => { try { return localStorage.getItem('son_yukleme_' + S.magaza.id); } catch (_) { return null; } })();
  return `<div class="mtop">
      <label class="mtop-sirket"><span>Şirkət</span><select id="msirket">${(S.firmalar.length ? S.firmalar : [{ id: S.magaza.id, ad: S.magaza.ad }]).map(x => `<option value="${x.id}" ${x.id === S.magaza.id ? 'selected' : ''}>${esc(x.ad)}</option>`).join('')}</select></label>
      <button class="btn sm" id="mkart">Kart</button>
      <span class="mpill ${S.aktiv ? 'ok' : 'xeta'}">${S.magaza.dayandirilib ? 'Dayandırılıb' : S.aktiv ? `Abunə: ${S.qalan} gün` : 'Abunə bitib'}</span>
      ${sonYuk ? `<span class="mpill">Son yükləmə: ${esc(sonYuk)}</span>` : ''}
      <span style="flex:1"></span>
    </div>
    <div class="mtabs">${T.l.map(x => `<a href="${esc(x.h)}" class="${x.p === active ? 'on' : ''}">${esc(MUH_BASLIQ[x.p] || x.p)}<i data-tx="${x.p}" title="Bağla">×</i></a>`).join('')}${T.l.length > 2 ? '<button class="mtab-hamisi" id="mtxall" title="Digər tabları bağla">Digərlərini bağla</button>' : ''}</div>`;
}
function mUstBagla() {
  if (!$('.mtop')) return;
  $('#msirket').onchange = e => firmaSec(+e.target.value);
  const on = $('.mtabs a.on'); if (on) { const t = $('.mtabs'); t.scrollLeft = on.offsetLeft - t.clientWidth / 2 + on.clientWidth / 2; }
  $('#mkart').onclick = () => sirketKarti().catch(fail);
  $$('[data-tx]').forEach(i => i.onclick = e => { e.preventDefault(); e.stopPropagation(); mTabBag(i.dataset.tx); });
  if ($('#mtxall')) $('#mtxall').onclick = () => { const T = mTablar(), on = T.l.filter(x => $(`.mtabs a.on [data-tx="${x.p}"]`)); T.l.splice(0, T.l.length, ...on); try { localStorage.setItem(T.k, JSON.stringify(T.l)); } catch (_) {} route(); };
  if ($('#mq-yuk')) $('#mq-yuk').onclick = () => qaimeIdxal('gelen');
  if ($('#me-yuk')) $('#me-yuk').onclick = evezIdxal;
  if ($('#mb-yuk')) $('#mb-yuk').onclick = async () => { const bh = await bankHesablari(); bankIdxal(bh[0] && bh[0].id, bh); };
  if ($('#mg-yen')) $('#mg-yen').onclick = () => gomrukForm('idxal', null);
}
const REKVIZIT = [['firma_adi', 'Hüquqi ad'], ['firma_voen', 'VÖEN'], ['firma_unvan', 'Hüquqi ünvan'], ['firma_telefon', 'Telefon'], ['direktor', 'Direktor'], ['rehber_vezife', 'Rəhbərin vəzifəsi (müqavilələr üçün)'], ['firma_sehir', 'Şəhər (müqavilələr üçün)'],
  ['bas_muhasib', 'Baş mühasib'], ['bank_adi', 'Bank'], ['bank_kod', 'Bank kodu'], ['bank_voen', 'Bankın VÖEN-i'], ['bank_swift', 'SWIFT'], ['bank_mh', 'Müxbir hesab'], ['iban', 'Hesab (IBAN)'], ['edv_payer', 'ƏDV ödəyicisi'], ['vergi_rejimi', 'Vergi rejimi'], ['huquqi_forma', 'Hüquqi forma']];
// VÖEN-in son rəqəmi: 1 — hüquqi şəxs, 2 — fiziki şəxs (fərdi sahibkar)
const fsMi = A => A.huquqi_forma ? A.huquqi_forma === 'Fərdi sahibkar' : String(A.firma_voen || '').replace(/\D/g, '').slice(-1) === '2';
async function sirketKarti() {
  const A = await ayarlar();
  const m = modal('Şirkət kartı', `<table class="t"><tbody>${REKVIZIT.map(([k, t]) => `<tr><td class="muted" style="width:170px">${t}</td><td><b>${esc(A[k] || (k === 'firma_adi' ? S.magaza.ad : '') || '—')}</b></td></tr>`).join('')}</tbody></table>`,
    `<button class="btn" id="kpdf">${ico('down')}PDF</button><button class="btn" id="kkop">Kopyala</button>${canWrite() ? '<a class="btn primary" href="#/ayarlar" data-close>Düzəlt</a>' : ''}`);
  $('#kpdf', m).onclick = () => rekvizitPdf(A);
  $('#kkop', m).onclick = () => { const t = REKVIZIT.map(([k, n]) => `${n}: ${A[k] || (k === 'firma_adi' ? S.magaza.ad : '') || ''}`).join('\n'); navigator.clipboard && navigator.clipboard.writeText(t); toast('Rekvizitlər kopyalandı'); };
}
// Şirkət kartı — rekvizitlər PDF kimi (çap pəncərəsində "PDF kimi saxla")
function rekvizitPdf(A) {
  const v = k => String(A[k] || (k === 'firma_adi' ? S.magaza.ad : '') || '').trim();
  const sirket = ['firma_adi', 'huquqi_forma', 'firma_voen', 'firma_unvan', 'firma_telefon', 'direktor', 'bas_muhasib', 'edv_payer', 'vergi_rejimi'], bank = ['bank_adi', 'bank_kod', 'bank_voen', 'bank_swift', 'bank_mh', 'iban'];
  const ad = Object.fromEntries(REKVIZIT), set = L => L.filter(k => v(k)).map(k => `<tr><th>${esc(ad[k])}</th><td>${esc(v(k))}</td></tr>`).join('');
  const w = window.open('', '_blank'); if (!w) return toast('Brauzer yeni pəncərənin açılmasına icazə vermir. Brauzer ayarlarında bu sayt üçün icazə verin', 5000);
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(v('firma_adi'))} — rekvizitlər</title><style>
    body{font:14px/1.5 Arial,sans-serif;color:#111;margin:40px}h1{font-size:20px;text-align:center;margin:0 0 4px}.alt{text-align:center;color:#555;margin-bottom:26px}
    h2{font-size:14px;text-transform:uppercase;letter-spacing:.5px;color:#444;margin:22px 0 8px;border-bottom:2px solid #333;padding-bottom:4px}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:8px 10px;text-align:left;vertical-align:top}th{width:34%;background:#f3f3f3;font-weight:600}
    .imza{margin-top:60px;display:flex;justify-content:space-between}.tarix{margin-top:30px;color:#555;font-size:12px}@page{size:A4;margin:16mm}</style></head><body>
    <h1>${esc(v('firma_adi'))}</h1><div class="alt">Şirkətin rekvizitləri</div>
    <h2>Şirkət məlumatları</h2><table>${set(sirket)}</table>
    ${bank.some(k => v(k)) ? `<h2>Bank rekvizitləri</h2><table>${set(bank)}</table>` : ''}
    <div class="imza"><div>Direktor: ____________________ ${esc(v('direktor'))}</div><div>M.Y.</div></div>
    <div class="tarix">Tarix: ${fd(today())}</div>
    <script>onload=()=>setTimeout(()=>print(),200)<\/script></body></html>`);
  w.document.close();
}
async function ayarYaz(A, k, v) {
  if ((A[k] || '') === v) return;
  if (k in A) await q(sb.from('ayarlar').update({ deyer: v }).eq('acar', k)); else await q(sb.from('ayarlar').insert({ acar: k, deyer: v }));
  A[k] = v;
}

/* ---------- Dövr seçimi (hesabatlar üçün) ---------- */
function dovrHesabla(n) {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  const f = (a, b) => [iso(a), iso(b)];
  if (n === 'buay') return f(new Date(y, m, 1), new Date(y, m + 1, 0));
  if (n === 'kecenay') return f(new Date(y, m - 1, 1), new Date(y, m, 0));
  if (n === 'burub') { const r = Math.floor(m / 3) * 3; return f(new Date(y, r, 1), new Date(y, r + 3, 0)); }
  if (n === 'kecenrub') { const r = Math.floor(m / 3) * 3 - 3; return f(new Date(y, r, 1), new Date(y, r + 3, 0)); }
  if (n === 'kecenil') return f(new Date(y - 1, 0, 1), new Date(y - 1, 11, 31));
  return f(new Date(y, 0, 1), new Date(y, 11, 31));
}
const DOVRLER = [['buay', 'Bu ay'], ['kecenay', 'Keçən ay'], ['burub', 'Bu rüb'], ['kecenrub', 'Keçən rüb'], ['buil', 'Bu il'], ['kecenil', 'Keçən il']];
function dovrPanel(params, yol) {
  const [a0, b0] = dovrHesabla('buil'); const a = params.get('a') || a0, b = params.get('b') || b0;
  return { a, b, html: `<div class="dovr"><span class="muted">Dövr:</span><input class="in" type="date" id="da" value="${a}"><span>—</span><input class="in" type="date" id="db" value="${b}">
    ${DOVRLER.map(([k, t]) => `<button class="btn sm" data-dv="${k}">${t}</button>`).join('')}</div>`,
    bagla: () => { const go = (x, y) => { const p = new URLSearchParams(params); p.set('a', x); p.set('b', y); location.hash = `${yol}?${p}`; };
      $('#da').onchange = () => go($('#da').value, $('#db').value); $('#db').onchange = () => go($('#da').value, $('#db').value);
      $$('[data-dv]').forEach(x => x.onclick = () => go(...dovrHesabla(x.dataset.dv))); } };
}

/* ---------- Bu gün ---------- */
async function pageBugun() { return pageMPanel(); }

/* ---------- Qaimələr (gələn + gedən bir yerdə) ---------- */
async function pageQaime(params) {
  const ist = params.get('ist') || '', w = canWrite(), gor = params.get('v') === 'tam' ? 'tam' : '';
  const D = dovrPanel(params, '#/qaime');
  shell('qaime', 'Qaimələr', 'Elektron qaimə-fakturalar', `<div class="seg" id="qgor">${[['', 'Sadə'], ['tam', 'e-taxes görünüşü']].map(([k, t]) => `<button data-v="${k}" class="${gor === k ? 'on' : ''}" title="${k ? 'Yüklənmiş Excel-in bütün sütunları' : 'Əsas sütunlar'}">${t}</button>`).join('')}</div><div class="seg" id="qist">${[['', 'Hamısı'], ['gelen', 'Gələn'], ['geden', 'Gedən']].map(([k, t]) => `<button data-i="${k}" class="${ist === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    ${w ? `<button class="btn" id="qy1">${ico('up')}İdxal: gələn</button><button class="btn" id="qy2">${ico('up')}İdxal: gedən</button><button class="btn" id="qyeni" title="Portalda qeydiyyatda olan qaimə-fakturanı yekun məbləğlərlə əl ilə daxil etmək">${ico('plus')}Əl ilə əlavə et</button><button class="btn primary" id="qode">₼ Ödəniş et</button>` : ''}`);
  $$('#qist button').forEach(b => b.onclick = () => { const p = new URLSearchParams(params); if (b.dataset.i) p.set('ist', b.dataset.i); else p.delete('ist'); location.hash = '#/qaime?' + p; });
  $$('#qgor button').forEach(b => b.onclick = () => { const p = new URLSearchParams(params); if (b.dataset.v) p.set('v', b.dataset.v); else p.delete('v'); location.hash = '#/qaime?' + p; });
  if ($('#qy1')) { $('#qy1').onclick = () => qaimeIdxal('gelen'); $('#qy2').onclick = () => qaimeIdxal('geden'); $('#qyeni').onclick = () => qaimeForm(ist || 'gelen', null); $('#qode').onclick = () => topluOdenis(ist || 'gelen'); }
  // e-taxes görünüşü: bütün sütunlar qaimələrlə eyni vaxtda yüklənir
  const xrP = gor === 'tam' ? Promise.all([all(() => { let z = sb.from('qaimeler').select('id,xam').gte('tarix', D.a).lte('tarix', D.b); if (ist) z = z.eq('istiqamet', ist); return z.order('id'); }), ayarlar()]) : null;
  const vz = params.get('o') || '';
  const [rows0, GM] = await Promise.all([all(() => { let s = sb.from('v_qaimeler').select('*').gte('tarix', D.a).lte('tarix', D.b); if (ist) s = s.eq('istiqamet', ist); return s.order('tarix', { ascending: false }).order('id', { ascending: false }); }), GOZL.qaimeUzre().catch(() => new Map())]);
  const rows = rows0.filter(r => !vz || (vz === 'gozl' ? GM.has(r.id) : vz === 'acik' ? num(r.qaliq) > 0.005 && !GM.has(r.id) : num(r.qaliq) <= 0.005));
  const vzBadge = r => GM.has(r.id) && num(r.qaliq) > 0.005 ? `<span class="badge b-blue">Gözləmədə</span><div class="cell-sub">${fmt(GM.get(r.id).m, 2)} ₼</div>` : odenisBadge(r);
  const sum = (l, k) => l.reduce((a, r) => a + num(r[k]), 0), g = rows.filter(r => r.istiqamet === 'gelen'), d = rows.filter(r => r.istiqamet === 'geden');
  $('.topbar .sub').textContent = `${rows.length} qaimə · gələn ${man(sum(g, 'cem'))} · gedən ${man(sum(d, 'cem'))}`;
  const sdl = await all(() => sb.from('qaimeler').select('id,istiqamet,seriya,nomre,kontragent,tarix,kohne_status,status,status_deyisib,esas,edv,edvsiz').eq('status_bax', false).order('status_deyisib', { ascending: false })).catch(() => []);
  const sdHtml = sdl.length ? `<div class="card" style="border-left:4px solid #c0392b;margin-bottom:14px;padding:14px 16px"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><b>${sdl.length} qaimənin statusu e-taxes-də dəyişib</b>${w ? '<button class="btn sm" id="sdbax">Hamısına baxdım</button>' : ''}</div>
      <table class="t" data-flt="0" style="margin-top:8px"><thead><tr><th>Qaimə</th><th>Kontragent</th><th>Tarix</th><th>Əvvəl</th><th>İndi</th><th>Dəyişdi</th>${w ? '<th></th>' : ''}</tr></thead><tbody>${sdl.map(x => `<tr><td style="white-space:nowrap">${esc(x.seriya || '')} ${esc(x.nomre || '')}</td><td>${esc(qisaAd(x.kontragent))}</td><td>${fd(x.tarix)}</td>
        <td class="muted">${esc(x.kohne_status || '—')}</td><td><b class="${LEGV_RE.test(x.status || '') ? 'neg' : ''}">${esc(x.status || '')}</b></td><td>${fd(String(x.status_deyisib).slice(0, 10))}</td>${w ? `<td><button class="btn sm" data-sdb="${x.id}">Baxdım</button></td>` : ''}</tr>`).join('')}</tbody></table></div>` : '';
  const [xr, Ax] = xrP ? await xrP : [null, null];
  $('#page').innerHTML = `${sdHtml}${D.html}<div class="hes-link"><span class="muted">Hesabatlar:</span>${[['dinamika', 'Aylıq dinamika'], ['kxulase', 'Kontragent xülasəsi'], ['quzles', 'Qaimələr üzrə üzləşmə'], ['yaslanma', 'Borcların yaşlanması']].map(([k, t]) => `<a class="chip" href="#/hesab?r=${k}">${t}</a>`).join('')}</div>
    ${rows.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>İstiqamət</th><th>Tarix</th><th>Seriya / №</th><th>VÖEN</th><th>Kontragent</th><th class="n">Əsas</th><th class="n">ƏDV</th><th class="n">Cəm</th><th class="n">Ödənilib</th><th class="n">Qalıq</th><th>Vəziyyət</th><th class="hide-m">e-taxes</th></tr></thead>
      <tbody>${(gor === 'tam' ? [] : rows).map(r => `<tr class="click" data-q="${r.id}"><td><span class="badge ${r.istiqamet === 'gelen' ? 'b-blue' : 'b-amber'}">${r.istiqamet === 'gelen' ? 'Gələn' : 'Gedən'}</span>${r.qaytarma ? ' <span class="badge b-red">Qaytarma</span>' : ''}${r.yazilib ? ' <span class="badge">Saytda yazılıb</span>' : ''}</td><td class="nw">${fd(r.tarix)}</td><td class="nw">${esc(qaimeNo(r))}</td><td class="muted nw">${esc(r.voen || '')}</td><td class="kname" title="${esc(qisaAd(r.kontragent))}">${esc(qisaAd(r.kontragent))}</td>
        <td class="n">${fmt(r.esas, 2)}</td><td class="n">${fmt(r.edv, 2)}</td><td class="n"><b>${fmt(r.cem, 2)}</b></td><td class="n">${fmt(r.odenilib, 2)}</td><td class="n"><b class="${num(r.qaliq) > 0.005 ? 'neg' : ''}">${fmt(r.qaliq, 2)}</b></td><td class="nw">${vzBadge(r)}</td><td class="hide-m muted nw">${esc(r.status || '')}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>${rows.length}</td><td></td><td></td><td></td><td></td><td class="n">${fmt(sum(rows, 'esas'), 2)}</td><td class="n">${fmt(sum(rows, 'edv'), 2)}</td><td class="n">${fmt(sum(rows, 'cem'), 2)}</td><td class="n">${fmt(sum(rows, 'odenilib'), 2)}</td><td class="n">${fmt(sum(rows, 'qaliq'), 2)}</td><td></td><td class="hide-m"></td></tr></tfoot></table></div>`
      : `<div class="card empty" style="padding:40px 20px"><div style="font-size:17px;font-weight:600;margin-bottom:6px">Bu dövrdə qaimə yoxdur</div><div class="muted">"İdxal: gələn" / "İdxal: gedən" ilə e-taxes faylını yükləyin.</div></div>`}`;
  D.bagla();
  $('#page .hes-link').insertAdjacentHTML('beforebegin', `<div class="seg" id="qvz" style="margin:0 0 10px">${[['', 'Hamısı'], ['acik', 'Ödənilməyib'], ['gozl', 'Gözləmədə' + (GM.size ? ` (${rows0.filter(r => GM.has(r.id)).length})` : '')], ['bagli', 'Ödənilib']].map(([k, t]) => `<button data-o="${k}" class="${vz === k ? 'on' : ''}">${t}</button>`).join('')}</div>`);
  $$('#qvz button').forEach(b => b.onclick = () => { const p = new URLSearchParams(params); if (b.dataset.o) p.set('o', b.dataset.o); else p.delete('o'); location.hash = '#/qaime?' + p; });
  const qaimeAc = async r => { if (r && r.yazilib) { const y = await q(sb.from('yazilan_qaimeler').select('id').eq('qaime_id', r.id).maybeSingle()); if (y) { location.hash = '#/yaz/' + y.id; return; } } qaimeKart(r); };
  $$('[data-q]').forEach(tr => tr.onclick = () => qaimeAc(rows.find(r => r.id === +tr.dataset.q)));
  if (gor === 'tam' && rows.length && $('#page .tbl-wrap')) {
    const XM = new Map(xr.map(x => [x.id, x.xam || {}])), kol = [];
    let sira = []; try { sira = [...JSON.parse(Ax.xam_sira_gelen || '[]'), ...JSON.parse(Ax.xam_sira_geden || '[]')]; } catch (_) {}
    sira.forEach(k => { if (k !== '№' && !kol.includes(k) && xr.some(x => x.xam && k in x.xam)) kol.push(k); });
    xr.forEach(x => Object.keys(x.xam || {}).forEach(k => { if (k !== '№' && !kol.includes(k)) kol.push(k); }));
    const say = v => typeof v === 'number' ? fmt(v, Math.abs(v % 1) > 0 ? 2 : 0) : esc(v);
    const numK = new Set(); xr.forEach(x => { for (const k in (x.xam || {})) if (typeof x.xam[k] === 'number') numK.add(k); }); const isNum = k => numK.has(k);
    $$('#page .flt-bar, #page .flt-pager').forEach(x => x.remove());
    $('#page .tbl-wrap').outerHTML = kol.length ? `<div class="tbl-wrap"><table class="t xam-t"><thead><tr>${kol.map(k => `<th class="${isNum(k) ? 'n' : ''}">${esc(k)}</th>`).join('')}<th class="n">Ödənilib</th><th class="n">Qalıq</th></tr></thead>
      <tbody>${rows.map(r => { const x = XM.get(r.id) || {}; return `<tr class="click" data-q="${r.id}">${kol.map(k => `<td class="${typeof x[k] === 'number' ? 'n' : ''}">${x[k] == null ? '' : say(x[k])}</td>`).join('')}<td class="n">${fmt(r.odenilib, 2)}</td><td class="n"><b class="${num(r.qaliq) > 0.005 ? 'neg' : ''}">${fmt(r.qaliq, 2)}</b></td></tr>`; }).join('')}</tbody></table></div>`
      : '<div class="card empty">Bu qaimələr bütün sütunlar saxlanmazdan əvvəl yüklənib. e-taxes faylını yenidən yükləyin — təkrar qaimə yaranmayacaq, sadəcə bütün sütunlar əlavə olunacaq.</div>';
    $$('[data-q]').forEach(tr => tr.onclick = () => qaimeAc(rows.find(r => r.id === +tr.dataset.q)));
  }
  $$('[data-sdb]').forEach(b => b.onclick = async () => { try { await q(sb.from('qaimeler').update({ status_bax: true }).eq('id', +b.dataset.sdb)); refresh(); } catch (er) { fail(er); } });
  if ($('#sdbax')) $('#sdbax').onclick = async () => { try { await q(sb.from('qaimeler').update({ status_bax: true }).eq('status_bax', false)); refresh(); } catch (er) { fail(er); } };
}

/* ---------- Alış aktları ---------- */
async function pageAkt(params) {
  const w = canWrite(), D = dovrPanel(params, '#/akt');
  shell('akt', 'Alış aktları', 'Fiziki şəxslərdən alınmış mal və xidmətlər üzrə elektron qəbul aktları', w ? `<button class="btn" id="aidx">${ico('up')}İdxal</button><button class="btn primary" id="ayeni">${ico('plus')}Yeni akt</button>` : '');
  const rows = await all(() => sb.from('alis_aktlari').select('*').gte('tarix', D.a).lte('tarix', D.b).order('tarix', { ascending: false }));
  if ($('#ayeni')) { $('#ayeni').onclick = () => aktForm(null); $('#aidx').onclick = aktIdxal; }
  const sum = k => rows.reduce((a, r) => a + num(r[k]), 0);
  $('.topbar .sub').textContent = `${rows.length} akt · cəmi ${man(sum('mebleg'))} · ödənilməmiş ${man(sum('mebleg') - sum('odenilib'))}`;
  $('#page').innerHTML = `${D.html}<p class="muted" style="font-size:13px">Akt fiziki şəxsin kreditor borcudur (aktın tam məbləği, ƏDV-yə düşmür); ödəniş qeyd olunana qədər açıq qalır.</p>
    ${rows.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Tarix</th><th>Seriya / №</th><th>Satıcı</th><th>FİN</th><th>Mal / xidmət</th><th class="n">Məbləğ</th><th class="n">Ödənilib</th><th class="n">Qalıq</th><th>Vəziyyət</th></tr></thead>
      <tbody>${rows.map(r => { const q_ = r2(num(r.mebleg) - num(r.odenilib)); return `<tr class="${w ? 'click' : ''}" data-a="${r.id}"><td>${fd(r.tarix)}</td><td>${esc([r.seriya, r.nomre].filter(Boolean).join(' '))}</td><td>${esc(r.satici)}</td><td class="muted">${esc(r.fin || '')}</td><td>${esc(r.mal || '')}</td>
        <td class="n"><b>${fmt(r.mebleg, 2)}</b></td><td class="n">${fmt(r.odenilib, 2)}</td><td class="n"><b class="${q_ > 0 ? 'neg' : ''}">${fmt(q_, 2)}</b></td><td>${q_ <= 0.005 ? '<span class="badge b-green">Ödənilib</span>' : num(r.odenilib) > 0 ? '<span class="badge b-amber">Qismən</span>' : '<span class="badge b-gray">Açıq</span>'}</td></tr>`; }).join('')}</tbody>
      <tfoot><tr><td>${rows.length}</td><td></td><td></td><td></td><td></td><td class="n">${fmt(sum('mebleg'), 2)}</td><td class="n">${fmt(sum('odenilib'), 2)}</td><td class="n">${fmt(sum('mebleg') - sum('odenilib'), 2)}</td><td></td></tr></tfoot></table></div>`
      : '<div class="card empty">Bu dövrdə alış aktı yoxdur</div>'}`;
  D.bagla();
  $$('[data-a]').forEach(tr => tr.onclick = () => w && aktForm(rows.find(r => r.id === +tr.dataset.a)));
}
function aktForm(r) {
  const m = modal(r ? 'Alış aktını düzəlt' : 'Yeni alış aktı', `<form id="af">
    <div class="row3"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${r ? r.tarix : today()}" required></div>
      <div class="field"><label class="f">Seriya</label><input class="in" name="s" value="${esc(r && r.seriya || '')}"></div><div class="field"><label class="f">Nömrə</label><input class="in" name="n" value="${esc(r && r.nomre || '')}"></div></div>
    <div class="row2"><div class="field"><label class="f">Satıcı (fiziki şəxs)</label><input class="in" name="sa" value="${esc(r && r.satici || '')}" required></div>
      <div class="field"><label class="f">FİN</label><input class="in" name="fin" value="${esc(r && r.fin || '')}" maxlength="7" style="text-transform:uppercase"></div></div>
    <div class="field"><label class="f">Mal / xidmət</label><input class="in" name="mal" value="${esc(r && r.mal || '')}"></div>
    <div class="row3"><div class="field"><label class="f">Məbləğ</label><input class="in" type="number" step="0.01" min="0" name="m" value="${r ? r.mebleg : ''}" required></div>
      <div class="field"><label class="f">Ödənilib</label><input class="in" type="number" step="0.01" min="0" name="o" value="${r ? r.odenilib : 0}"></div>
      <div class="field"><label class="f">Ödəniş tarixi</label><input class="in" type="date" name="ot" value="${r && r.odenis_tarix || ''}"></div></div>
    <div class="field"><label class="f">Qeyd</label><input class="in" name="q" value="${esc(r && r.qeyd || '')}"></div></form>`,
    `${r ? '<button class="btn danger" id="sil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#af', m);
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    if (num(f.o.value) > num(f.m.value)) return toast('Ödənilən məbləğ aktdan çox ola bilməz');
    const v = { tarix: f.t.value, seriya: f.s.value.trim() || null, nomre: f.n.value.trim() || null, satici: f.sa.value.trim(), fin: f.fin.value.trim().toUpperCase() || null, mal: f.mal.value.trim() || null,
      mebleg: r2(f.m.value), odenilib: r2(f.o.value), odenis_tarix: f.ot.value || (num(f.o.value) > 0 ? today() : null), qeyd: f.q.value.trim() || null };
    try { if (r) await q(sb.from('alis_aktlari').update(v).eq('id', r.id)); else await q(sb.from('alis_aktlari').insert(v)); closeModal(); toast('Yadda saxlanıldı'); refresh(); } catch (er) { fail(er); }
  };
  if ($('#sil', m)) $('#sil', m).onclick = async () => { if (!await tesdiq('Akt silinsin?')) return; try { await q(sb.from('alis_aktlari').delete().eq('id', r.id)); closeModal(); toast('Silindi'); refresh(); } catch (er) { fail(er); } };
}
function aktIdxal() {
  idxalPencere({
    basliq: 'İdxal: alış aktları', izah: '',
    saheler: [{ k: 'tarix', ad: 'Tarix', lazim: true, tip: 'tarix', ox: ['tarix', 'aktıntarixi', 'date'] }, { k: 'seriya', ad: 'Seriya', ox: ['seriya'] }, { k: 'nomre', ad: 'Nömrə', ox: ['nömrə', 'nomre', 'aktınnömrəsi'] },
      { k: 'satici', ad: 'Satıcı', lazim: true, ox: ['satıcı', 'satıcınınadı', 'fizikişəxs', 'adsoyad', 'ad'] }, { k: 'fin', ad: 'FİN', ox: ['fin', 'satıcınınfini', 'fərdiidentifikasiyanömrəsi'] },
      { k: 'mal', ad: 'Mal / xidmət', ox: ['mal', 'malınadı', 'xidmət', 'məhsul'] }, { k: 'mebleg', ad: 'Məbləğ', lazim: true, tip: 'eded', ox: ['məbləğ', 'mebleg', 'cəmi', 'dəyər'] }],
    numune: [['10.11.2026', 'AA', '000123', 'Əli Məmmədov', '5ABCDE1', 'Kartof 500 kq', 250]],
    yaz: async (rows, ir) => { const v = rows.map(r => ({ tarix: r.tarix, seriya: r.seriya, nomre: r.nomre, satici: r.satici, fin: r.fin ? String(r.fin).toUpperCase() : null, mal: r.mal, mebleg: r2(r.mebleg) }));
      let i = 0; for (const h of hisse(v, 500)) { await q(sb.from('alis_aktlari').insert(h)); i += h.length; ir(i, v.length); } return `${v.length} akt yükləndi`; },
  });
}

/* ---------- Ödənişlər ---------- */
// Əvəzləşmə faylı (mühasibin öz Excel-i): hər qaimə üzrə aylar üzrə ödənilmiş əsas/ƏDV və qalıq. Qaimələrin ödəniş vəziyyəti üçün əsas mənbə budur.
const AY_ADLARI = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr'];
function evezFaylOxu(rows) {
  const N = c => normBas(c == null ? '' : c);
  const hi = rows.findIndex(r => r.some(c => N(c) === 'seriyası' || N(c) === 'seriya') && r.some(c => N(c) === 'nömrəsi' || N(c) === 'nömrə'));
  if (hi < 0) throw new Error('Başlıq sətri tapılmadı (Seriyası, Nömrəsi sütunları olmalıdır)');
  const H = rows[hi].map(N), col = (...a) => H.findIndex(h => a.some(x => h === x || h.startsWith(x)));
  const c = { ad: col('əldəediləndqaimələr', 'əldəedilənqaimələr', 'kontragent', 'adı', 'təchizatçı'), voen: col('vöen'), ser: col('seriyası', 'seriya'), no: col('nömrəsi', 'nömrə'), tarix: col('tarix'), esas: col('əsasməbləğ', 'əsas'), edv: col('ədv'), qal: col('qalıq') };
  if (c.voen < 0 || c.esas < 0 || c.edv < 0) throw new Error('VÖEN, Əsas məbləğ və ƏDV sütunları tapılmadı');
  // ay adları başlıqdan sonrakı sətirlərdədir; hər ayın altında Əsas / ƏDV
  const ay = []; for (let k = hi + 1; k < Math.min(hi + 4, rows.length); k++) rows[k].forEach((x, i) => { const j = AY_ADLARI.indexOf(N(x)); if (j >= 0 && ay[j] == null) ay[j] = i; });
  if (ay.filter(x => x != null).length < 6) throw new Error('Ay sütunları (Yanvar … Dekabr) tapılmadı');
  const qal = c.qal >= 0 ? c.qal : null;
  const out = [];
  for (let k = hi + 1; k < rows.length; k++) {
    const r = rows[k], ser = String(r[c.ser] ?? '').trim().toUpperCase(), no = String(r[c.no] ?? '').trim().replace(/\.0+$/, '');
    const voen = String(r[c.voen] ?? '').replace(/\D/g, '');
    if (!ser || !no || !voen) continue;
    const esas = idxalEded(r[c.esas]), edv = idxalEded(r[c.edv]); if (esas == null || isNaN(esas)) continue;
    const t = c.tarix >= 0 ? idxalTarix(r[c.tarix]) : null;
    const aylar = ay.map(i => i == null ? [0, 0] : [num(idxalEded(r[i])), num(idxalEded(r[i + 1]))]);
    const qe = qal != null ? num(idxalEded(r[qal])) : null, qd = qal != null ? num(idxalEded(r[qal + 1])) : null;
    const odE = aylar.reduce((s, x) => s + x[0], 0), odD = aylar.reduce((s, x) => s + x[1], 0);
    // əvvəlki dövrlərdə ödənilən = əsas − qalıq − bu ilin ödənişləri
    const evE = qal != null ? r2(esas - qe - odE) : 0, evD = qal != null ? r2(num(edv) - qd - odD) : 0;
    out.push({ voen: voen.padStart(10, '0'), ad: c.ad >= 0 ? String(r[c.ad] ?? '').trim() : '', ser, no: no.replace(/^0+/, ''), noXam: no, tarix: t && t !== 'X' ? t : null, esas: r2(esas), edv: r2(num(edv)), aylar, evE: Math.max(0, evE), evD: Math.max(0, evD), qe: qe == null ? null : r2(qe), qd: qd == null ? null : r2(qd) });
  }
  return out;
}
function evezIdxal() {
  const il0 = +today().slice(0, 4);
  const m = modal('İdxal: əvəzləşmə faylı (ödənilmiş qaimələr)', `<div id="ev1">
      <p class="muted" style="margin-top:0;font-size:13.5px;line-height:1.55">Qaimələrin aylar üzrə ödənilmiş əsas məbləğ və ƏDV-si olan Excel faylınızı seçin (sütunlar: VÖEN, Seriyası, Nömrəsi, Tarix, Əsas məbləğ, ƏDV, Qalıq, Yanvar … Dekabr). Hansı qaimənin ödənildiyi, hansının qaldığı <b>bu fayla görə</b> yazılır: faylda olan qaimələrin əvvəlki ödəniş qeydləri əvəzlənir. Proqramda olmayan qaimələr (məs. keçən illərin) əlavə edilir.</p>
      <div class="row2" style="align-items:end"><div class="field"><label class="f">Aylar hansı ilə aiddir</label><select class="in" id="evil">${[il0, il0 - 1, il0 - 2].map(y => `<option>${y}</option>`).join('')}</select></div>
      <div class="field"><label class="btn primary" style="cursor:pointer">${ico('up')}Fayl seç<input type="file" id="evf" accept=".xlsx" style="display:none"></label></div></div></div>
    <div id="ev2"></div>`, `<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="evok" disabled>İdxal et</button>`, true);
  let S_ = null;
  $('#evf', m).onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const fq = evezFaylOxu(await xlsxOxu(await f.arrayBuffer()));
      if (!fq.length) throw new Error('Faylda qaimə tapılmadı');
      const qm = await all(() => sb.from('qaimeler').select('id,voen,seriya,nomre,esas,edv,edvsiz').eq('istiqamet', 'gelen').order('id'));
      const K = new Map(qm.map(x => [`${x.voen}|${String(x.seriya || '').toUpperCase()}|${String(x.nomre || '').replace(/^0+/, '')}`, x]));
      fq.forEach(x => { x.q = K.get(`${x.voen}|${x.ser}|${x.no}`) || null; });
      const tam = fq.filter(x => x.qe != null && x.qe <= 0.004 && x.qd <= 0.004).length, yeni = fq.filter(x => !x.q).length;
      const qalE = fq.reduce((s, x) => s + num(x.qe), 0), qalD = fq.reduce((s, x) => s + num(x.qd), 0);
      S_ = fq;
      $('#ev2', m).innerHTML = `<div class="kpis" style="margin:12px 0 0"><div class="kpi"><div class="l">Faylda qaimə</div><div class="v">${fq.length}</div><div class="s">${fq.length - yeni} proqramda var, ${yeni} əlavə ediləcək</div></div>
        <div class="kpi"><div class="l">Tam ödənilib</div><div class="v">${tam}</div><div class="s">${fq.length - tam} qaimədə qalıq var</div></div>
        <div class="kpi"><div class="l">Ödənilməmiş qalıq</div><div class="v">${fmt(qalE + qalD, 2)} ₼</div><div class="s">əsas ${fmt(qalE, 2)} + ƏDV ${fmt(qalD, 2)}</div></div></div>`;
      $('#evok', m).disabled = false;
    } catch (er) { toast('Faylı oxumaq olmadı: ' + er.message, 6000); }
  };
  $('#evok', m).onclick = async () => {
    const btn = $('#evok', m); btn.disabled = true; const il = +$('#evil', m).value;
    try {
      // 1) proqramda olmayan qaimələri əlavə et
      const yeni = S_.filter(x => !x.q);
      for (const h of hisse(yeni, 500)) {
        btn.textContent = 'Qaimələr əlavə edilir…';
        const r = await q(sb.from('qaimeler').insert(h.map(x => ({ istiqamet: 'gelen', voen: x.voen, kontragent: x.ad || null, seriya: x.ser, nomre: x.noXam, tarix: x.tarix || `${il}-01-01`, esas: x.esas, edv: x.edv, edvsiz: 0, status: 'Əvəzləşmə faylından', qeyd: null }))).select('id,voen,seriya,nomre,esas,edv,edvsiz'));
        r.forEach(y => { const x = h.find(z => z.voen === y.voen && z.ser === String(y.seriya).toUpperCase() && z.noXam === y.nomre); if (x) x.q = y; });
      }
      // 2) bu qaimələrin köhnə ödənişləri: bankdan gələnlər bank əməliyyatına qaytarılır (bank qalığı dəyişməsin), qalanı silinir
      const ids = S_.filter(x => x.q).map(x => x.q.id), idSet = new Set(ids);
      btn.textContent = 'Köhnə ödənişlər yoxlanılır…';
      const kohne = (await all(() => sb.from('v_qaime_odenisleri').select('id,qaime_id,tarix,mebleg,hesab_id,sened,qeyd,voen,kontragent,istiqamet').eq('istiqamet', 'gelen').order('id'))).filter(o => idSet.has(o.qaime_id) || o.sened);
      const geri = kohne.filter(o => o.hesab_id);
      for (const h of hisse(geri, 500)) await q(sb.from('bank_emeliyyatlari').insert(h.map(o => ({ hesab_id: o.hesab_id, tarix: o.tarix, nov: 'Məxaric', mebleg: o.mebleg, kateqoriya: 'Təchizatçıya ödəniş', voen: o.voen, kontragent: o.kontragent, teyinat: String(o.qeyd || '').replace(/^\[avtomatik[^\]]*\]\s*/, '').slice(0, 480) || null, sened: o.sened }))));
      for (const h of hisse(kohne.map(o => o.id), 300)) await q(sb.from('qaime_odenisleri').delete().in('id', h));
      // 3) fayldakı ödənişlər
      const son = a => { const d = ayinSonu(a); return d > today() ? today() : d; };
      const od = [];
      S_.filter(x => x.q).forEach(x => {
        if (x.evE + x.evD > 0.004) od.push({ qaime_id: x.q.id, tarix: `${il - 1}-12-31`, mebleg: r2(x.evE + x.evD), edv: x.evD, qeyd: `Əvəzləşmə faylı: ${il}-ci ilədək ödənilib` });
        x.aylar.forEach(([e, d], i) => { if (e + d > 0.004) od.push({ qaime_id: x.q.id, tarix: son(`${il}-${String(i + 1).padStart(2, '0')}-01`), mebleg: r2(e + d), edv: r2(d), qeyd: `Əvəzləşmə faylı: ${AY_ADLARI[i][0].toUpperCase() + AY_ADLARI[i].slice(1)} ${il}` }); });
        // faylda tam ödənilib, amma proqramdakı məbləğ fərqlidir — qalıq sıfırlansın
        // fərq yazılan ödənişlərin cəminə görə hesablanır (yuvarlaqlaşdırmadan 0,01 artıq ödəniş yaranmasın)
        if (x.qe != null && x.qe <= 0.004 && x.qd <= 0.004) {
          const bu = od.filter(o => o.qaime_id === x.q.id), fq = r2(num(x.q.esas) + num(x.q.edv) + num(x.q.edvsiz) - bu.reduce((t, o) => t + o.mebleg, 0));
          if (fq > 0.004) od.push({ qaime_id: x.q.id, tarix: son(`${il}-12-01`), mebleg: fq, edv: 0, qeyd: 'Əvəzləşmə faylına görə tam ödənilib (məbləğ fərqi)' });
          else if (fq < -0.004 && bu.length && bu[bu.length - 1].mebleg + fq > 0) bu[bu.length - 1].mebleg = r2(bu[bu.length - 1].mebleg + fq);
        }
      });
      let i = 0; for (const h of hisse(od, 500)) { await q(sb.from('qaime_odenisleri').insert(h)); i += h.length; btn.textContent = `Ödənişlər yazılır… ${i}/${od.length}`; }
      try { localStorage.setItem('son_yukleme_' + S.magaza.id, new Date().toLocaleString('az-AZ', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })); } catch (_) {}
      closeModal(); S.cache = {};
      toast(`Əvəzləşmə faylı yükləndi: ${S_.length} qaimə (${yeni.length} yeni), ${od.length} ödəniş yazıldı${geri.length ? `, ${geri.length} bank ödənişi qaimədən ayrılıb bank əməliyyatına qaytarıldı` : ''}.`, 9000);
      refresh();
    } catch (er) { btn.disabled = false; btn.textContent = 'Yüklə'; fail(er); }
  };
}
/* ---------- Qaimə ödənişləri (əvəzləşmə): hansı qaimənin hansı ayda nə qədəri ödənilib ---------- */
const AY_QISA = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'İyun', 'İyul', 'Avqust', 'Sentyabr', 'Oktyabr', 'Noyabr', 'Dekabr'];
const ayYazi = a => `${AY_QISA[+a.slice(5, 7) - 1]} ${a.slice(0, 4)}`;
async function pageCedvel(params) {
  const ay = (params.get('ay') || today().slice(0, 7)).slice(0, 7), f = 'odenen', w = canWrite();
  const ayB = ay + '-01', ayS = ayinSonu(ayB);
  const aylar = Array.from({ length: 24 }, (_, i) => { const d = new Date(today().slice(0, 7) + '-01T00:00:00'); d.setMonth(d.getMonth() + 1 - i); return iso(d).slice(0, 7); });
  shell('cedvel', 'Əvəzləşmə', 'Gələn qaimə-fakturalar üzrə ödənişlərin aylar üzrə əvəzləşdirilməsi', `<select class="in" id="cay" style="width:auto">${aylar.map(a => `<option value="${a}" ${a === ay ? 'selected' : ''}>${ayYazi(a)}</option>`).join('')}</select>
    <button class="btn danger" id="cyuvsil" hidden>Yuvarlaqlaşdırmaları sil</button><button class="btn" id="cyuv" hidden>Yuvarlaqlaşdırma fərqləri</button><button class="btn primary" id="cgot">${ico('down')}İxrac</button>`);
  const go = (k, v) => { const p = new URLSearchParams(params); p.set(k, v); location.hash = '#/cedvel?' + p; };
  if (w) yuvarlaqYoxla();
  $('#cay').onchange = e => go('ay', e.target.value);
  const [qm, od] = await Promise.all([
    all(() => sb.from('qaimeler').select('id,voen,kontragent,seriya,nomre,tarix,esas,edv,edvsiz').eq('istiqamet', 'gelen').lte('tarix', ayS).order('tarix').order('id')),
    all(() => sb.from('v_qaime_odenisleri').select('id,qaime_id,tarix,mebleg,edv,qeyd').eq('istiqamet', 'gelen').order('tarix').order('id'))]);
  const Q = new Map(qm.map(x => [x.id, { ...x, E: r2(num(x.esas) + num(x.edvsiz)), D: r2(num(x.edv)), pE: 0, pD: 0, bE: 0, bD: 0, ids: [], hamisi: [] }]));
  od.forEach(o => { const x = Q.get(o.qaime_id); if (!x) return; x.hamisi.push(o); if (o.tarix > ayS) return;
    const d = num(o.edv), e = num(o.mebleg) - d;
    if (o.tarix < ayB) { x.pE += e; x.pD += d; } else { x.bE += e; x.bD += d; x.ids.push(o.id); } });
  const hesab = x => { x.qE = r2(x.E - x.pE - x.bE); x.qD = r2(x.D - x.pD - x.bD); };
  let L = [...Q.values()]; L.forEach(hesab);
  L = L.filter(x => r2(x.E + x.D - x.pE - x.pD) > 0.004 || x.bE + x.bD > 0.004);   // ayın əvvəlinə tam ödənilmişlər görünmür
  const sec = new Set(); let axtar = '', goster = 200;
  // yuvarlaqlaşdırma: qaimənin özü ≤ 0,05 ₼ (silinir) və ya bu ayın ödənişi ≤ 0,05 ₼ (ödəniş silinir)
  const yuvQ = x => x.E + x.D <= 0.05, yuv = x => yuvQ(x) || (x.ids.length && x.bE + x.bD > 0 && x.bE + x.bD <= 0.05);
  const yuvSil = async xs => {
    try { const qi = xs.filter(yuvQ).map(x => x.id), oi = xs.filter(x => !yuvQ(x)).flatMap(x => x.ids);
      if (qi.length) await q(sb.from('qaimeler').delete().in('id', qi));
      if (oi.length) await q(sb.from('qaime_odenisleri').delete().in('id', oi));
      toast(`${xs.length} yuvarlaqlaşdırma silindi`); route(); } catch (er) { fail(er); } };
  const v = n => Math.abs(n) < 0.005 ? '' : fmt(n, 2);
  const filtrli = () => { const t = azLow(axtar.trim());
    return L.filter(x => (f === 'hamisi' || (f === 'qaliq' ? x.qE + x.qD > 0.004 : x.bE + x.bD > 0.004)) && (!t || azLow(`${x.kontragent} ${x.voen} ${x.seriya} ${x.nomre}`).includes(t))); };
  const setir = x => `<tr data-r="${x.id}">
    <td>${fd(x.tarix)}</td><td style="white-space:nowrap">${esc(x.seriya || '')} ${esc(x.nomre || '')}</td><td class="kn" title="${esc(x.kontragent || '')}">${esc(qisaAd(x.kontragent))}</td>
    <td class="n">${fmt(x.E + x.D, 2)}</td><td class="n muted">${v(x.pE + x.pD)}</td>
    <td class="n ay">${v(x.bE)}</td><td class="n ay">${v(x.bD)}</td>
    <td class="n"><b class="${x.qE + x.qD > 0.004 ? 'neg' : ''}">${v(x.qE + x.qD) || '0'}</b></td><td class="no-print" style="white-space:nowrap"><button class="btn sm" data-tar="${x.id}" title="Ödəniş tarixçəsi">Tarixçə</button>${w && yuv(x) ? ` <button class="btn sm danger" data-yuv="${x.id}" title="${yuvQ(x) ? 'Yuvarlaqlaşdırma qaiməsini sil' : 'Bu ayın kiçik ödənişini sil'}">Sil</button>` : ''}</td></tr>`;
  const ciz = () => {
    const l = filtrli(), S_ = k => r2(l.reduce((a, x) => a + x[k], 0));
    $('#page').innerHTML = `<div class="ced-ust"><b>${ayYazi(ay)}-da ödənilmiş qaimələr</b>
        <input class="in" id="cax" placeholder="Axtar: kontragent, VÖEN, nömrə…" value="${esc(axtar)}" style="max-width:280px"></div>
      <div class="tbl-wrap"><table class="t ced2" data-flt="0"><thead><tr><th>Tarix</th><th>Qaimə</th><th>Kontragent</th><th class="n">Qaimənin məbləği</th><th class="n">Əvvəl ödənilib</th>
          <th class="n ay">${ayYazi(ay)}<br><small>əsas</small></th><th class="n ay">${ayYazi(ay)}<br><small>ƏDV</small></th><th class="n">Qalıq</th><th class="no-print"></th></tr></thead>
        <tbody>${l.slice(0, goster).map(setir).join('') || `<tr><td colspan="9" class="empty">Bu ayda ödənilmiş qaimə yoxdur</td></tr>`}</tbody>
        <tfoot><tr><td colspan="3">Cəmi — ${l.length} qaimə</td><td class="n">${fmt(S_('E') + S_('D'), 2)}</td><td class="n">${fmt(S_('pE') + S_('pD'), 2)}</td><td class="n" id="cbe">${fmt(S_('bE'), 2)}</td><td class="n" id="cbd">${fmt(S_('bD'), 2)}</td><td class="n" id="cq">${fmt(S_('qE') + S_('qD'), 2)}</td><td></td></tr></tfoot></table></div>
      ${l.length > goster ? `<div style="text-align:center;margin:10px"><button class="btn" id="cdaha">Daha çox göstər (${l.length - goster} qalıb)</button></div>` : ''}
      <div class="ced-alt" id="calt" style="display:none"></div>
      <p class="muted no-print" style="font-size:12.5px;margin-top:10px">Ödənişlər <a href="#/qaime?ist=gelen">Qaimələr</a> bölməsində ("₼ Ödəniş et" və ya qaimə-fakturanın kartı vasitəsilə) qeydə alınır və bu cədvəldə avtomatik əks olunur. Digər ayın ödənişlərini görmək üçün yuxarıda müvafiq ayı seçin.</p>`;
    $$('#cf button').forEach(b => b.onclick = () => go('f', b.dataset.f));
    $('#cax').oninput = e => { axtar = e.target.value; clearTimeout(ciz.t); ciz.t = setTimeout(() => { ciz(); const i = $('#cax'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300); };
    if ($('#cdaha')) $('#cdaha').onclick = () => { goster += 500; ciz(); };
    $$('[data-tar]').forEach(b => b.onclick = e => { e.stopPropagation(); tarixce(Q.get(+b.dataset.tar)); });
    $$('[data-yuv]').forEach(b => b.onclick = async e => { e.stopPropagation(); const x = Q.get(+b.dataset.yuv);
      if (await tesdiq(yuvQ(x) ? `${fmt(x.E + x.D, 2)} ₼-lıq yuvarlaqlaşdırma qaiməsi (${esc(qisaAd(x.kontragent))}) və onun ödənişləri silinsin?` : `Bu qaimənin ${ayYazi(ay)} ayındakı ${fmt(x.bE + x.bD, 2)} ₼-lıq ödənişi silinsin? Qaimə qalır.`)) yuvSil([x]); });
    const yl = l.filter(x => yuv(x)), yb = $('#cyuvsil');
    if (yb) { yb.hidden = !(w && yl.length); yb.textContent = `Yuvarlaqlaşdırmaları sil (${yl.length})`;
      yb.onclick = async () => { if (await tesdiq(`${yl.length} yuvarlaqlaşdırma silinsin? 0,05 ₼-a qədər olan qaimələr ödənişləri ilə birlikdə, adi qaimələrdə isə yalnız bu ayın kiçik ödənişi silinir.`)) yuvSil(yl); }; }
    if (false) {
      $('#call').onchange = e => { l.slice(0, goster).forEach(x => e.target.checked ? sec.add(x.id) : sec.delete(x.id)); ciz(); };
      $('.ced2 tbody').onchange = e => { const id = +e.target.dataset.s; if (!id) return; e.target.checked ? sec.add(id) : sec.delete(id); e.target.closest('tr').classList.toggle('sel', e.target.checked); altPanel(); };
      $('.ced2 tbody').onclick = e => { const td = e.target.closest('td.ec'); if (td && !td.querySelector('input')) xanaRed(td); };
      $('.ced2 tbody').ondblclick = e => { const td = e.target.closest('td.ec'); if (!td) return; const x = Q.get(+td.parentNode.dataset.r);
        if (x.qE + x.qD > 0.004) yaz(x, r2(x.bE + Math.max(0, x.qE)), r2(x.bD + Math.max(0, x.qD))); };
    }
    altPanel();
  };
  const altPanel = () => {
    const b = $('#calt'); if (!b) return; const s = L.filter(x => sec.has(x.id));
    if (!s.length) { b.style.display = 'none'; return; }
    const qE = s.reduce((a, x) => a + Math.max(0, x.qE), 0), qD = s.reduce((a, x) => a + Math.max(0, x.qD), 0);
    b.style.display = ''; b.innerHTML = `<b>${s.length}</b> qaimə seçilib · qalıq: <b>${fmt(qE + qD, 2)} ₼</b> (əsas ${fmt(qE, 2)} + ƏDV ${fmt(qD, 2)})
      <button class="btn primary sm" id="code">${ayYazi(ay)}-da ödənilmiş et</button><button class="btn sm" id="csil">Seçimi təmizlə</button>`;
    $('#csil').onclick = () => { sec.clear(); ciz(); };
    $('#code').onclick = async () => { $('#code').disabled = true;
      try { for (const x of s) if (x.qE + x.qD > 0.004) await yaz(x, r2(x.bE + Math.max(0, x.qE)), r2(x.bD + Math.max(0, x.qD)), true); sec.clear(); toast(`${s.length} qaimə ${ayYazi(ay)}-da ödənilmiş yazıldı`); ciz(); } catch (er) { fail(er); ciz(); } };
  };
  const xanaRed = td => {
    const x = Q.get(+td.parentNode.dataset.r), k = td.dataset.k, kohne = k === 'e' ? x.bE : x.bD;
    td.innerHTML = `<input class="ced-in" value="${Math.abs(kohne) < 0.005 ? '' : r2(kohne)}">`; const inp = td.firstChild; inp.focus(); inp.select();
    let bitdi = false;
    const bitir = async saxla => { if (bitdi) return; bitdi = true;
      const n = idxalEded(inp.value); if (!saxla || n == null && inp.value.trim() || Number.isNaN(n) || r2(n || 0) === r2(kohne)) { td.textContent = v(kohne); return; }
      await yaz(x, k === 'e' ? r2(n || 0) : r2(x.bE), k === 'd' ? r2(n || 0) : r2(x.bD)); };
    inp.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); bitir(true).then(() => { if (e.key === 'Tab' && k === 'e') { const n2 = $(`tr[data-r="${x.id}"] td[data-k="d"]`); if (n2) xanaRed(n2); } }); } else if (e.key === 'Escape') bitir(false); };
    inp.onblur = () => bitir(true);
  };
  const yaz = async (x, e, d, sessiz) => {
    const tarix = ayS > today() && ay === today().slice(0, 7) ? today() : ayS;
    try {
      if (e + d <= 0.004) { if (x.ids.length) await q(sb.from('qaime_odenisleri').delete().in('id', x.ids)); x.ids = []; }
      else if (x.ids.length === 1) await q(sb.from('qaime_odenisleri').update({ mebleg: r2(e + d), edv: r2(d) }).eq('id', x.ids[0]));
      else { if (x.ids.length) await q(sb.from('qaime_odenisleri').delete().in('id', x.ids));
        const r = await q(sb.from('qaime_odenisleri').insert({ qaime_id: x.id, tarix, mebleg: r2(e + d), edv: r2(d), qeyd: `Əvəzləşmə: ${ayYazi(ay)}` }).select('id').single()); x.ids = [r.id]; }
      x.bE = e; x.bD = d; hesab(x);
      if (!sessiz) { const tr = $(`tr[data-r="${x.id}"]`); if (tr) { const y = document.createElement('tbody'); y.innerHTML = setir(x); tr.replaceWith(y.firstChild); }
        const l = filtrli(), S_ = k => r2(l.reduce((a, z) => a + z[k], 0)); if ($('#cbe')) { $('#cbe').textContent = fmt(S_('bE'), 2); $('#cbd').textContent = fmt(S_('bD'), 2); $('#cq').textContent = fmt(S_('qE') + S_('qD'), 2); }
        $$(`[data-tar="${x.id}"]`).forEach(b => b.onclick = ev => { ev.stopPropagation(); tarixce(x); }); altPanel(); }
    } catch (er) { fail(er); ciz(); }
  };
  const tarixce = x => {
    const h = x.hamisi.slice().sort((a, b) => a.tarix < b.tarix ? -1 : 1);
    modal(`${esc(x.seriya || '')} ${esc(x.nomre || '')} — ödəniş tarixçəsi`, `<div class="muted" style="font-size:13px;margin-bottom:10px">${esc(x.kontragent || '')} · ${esc(x.voen || '')} · ${fd(x.tarix)}<br>Qaimə: əsas ${fmt(x.E, 2)} + ƏDV ${fmt(x.D, 2)} = <b>${fmt(x.E + x.D, 2)} ₼</b></div>
      ${h.length ? `<table class="t" data-flt="0"><thead><tr><th>Ay</th><th class="n">Əsas</th><th class="n">ƏDV</th><th class="n">Cəmi</th></tr></thead><tbody>${h.map(o => `<tr><td>${ayYazi(o.tarix.slice(0, 7))}</td><td class="n">${fmt(num(o.mebleg) - num(o.edv), 2)}</td><td class="n">${fmt(o.edv, 2)}</td><td class="n"><b>${fmt(o.mebleg, 2)}</b></td></tr>`).join('')}</tbody>
        <tfoot><tr><td>Cəmi ödənilib</td><td class="n">${fmt(h.reduce((a, o) => a + num(o.mebleg) - num(o.edv), 0), 2)}</td><td class="n">${fmt(h.reduce((a, o) => a + num(o.edv), 0), 2)}</td><td class="n">${fmt(h.reduce((a, o) => a + num(o.mebleg), 0), 2)}</td></tr></tfoot></table>` : '<div class="empty">Hələ ödəniş yoxdur</div>'}
      <p class="muted" style="font-size:12.5px">Hər ayın ödənişini dəyişmək üçün yuxarıdan həmin ayı seçib xanaya yazın.</p>`, `<button class="btn" data-close>Bağla</button>`);
  };
  $('#cgot').onclick = () => {
    let kod = '308'; try { kod = localStorage.getItem('evez_kod') || '308'; } catch (_) {}
    const m = modal('İxrac: əvəzləşən qaimələr', `<p class="muted" style="margin-top:0;font-size:13.5px;line-height:1.55">Seçdiyiniz ayda ödənilmiş qaimələr vergiyə təqdim olunan formada Excel faylına çıxarılır: <b>kod · seriya · nömrə · məbləğ</b> (başlıqsız). Məbləğ = həmin ayda ödənilmiş ƏDV ÷ 0,18.</p>
      <div class="row2"><div class="field"><label class="f">Ay</label><select class="in" id="gay">${aylar.map(a => `<option value="${a}" ${a === ay ? 'selected' : ''}>${ayYazi(a)}</option>`).join('')}</select></div>
      <div class="field"><label class="f">Kod (1-ci sütun)</label><input class="in" id="gkod" value="${esc(kod)}"></div></div>
      <div id="ginfo" class="muted" style="font-size:13.5px"></div>`,
      `<button class="btn" data-close>Bağla</button><button class="btn" id="getr">${ico('down')}Ətraflı siyahı</button><button class="btn primary" id="gok">${ico('down')}Vergi faylı</button>`);
    // seçilən ayın ödənişlərini qaimələr üzrə topla
    const ayOd = a => { const M_ = new Map(); od.filter(o => o.tarix.slice(0, 7) === a).forEach(o => { const x = Q.get(o.qaime_id); if (!x) return;
      const t = M_.get(x.id) || { x, e: 0, d: 0 }; t.d += num(o.edv); t.e += num(o.mebleg) - num(o.edv); M_.set(x.id, t); }); return [...M_.values()].sort((a, b) => a.x.tarix < b.x.tarix ? -1 : 1); };
    const info = () => { const l = ayOd($('#gay', m).value), lv = l.filter(t => t.d > 0.004);
      $('#ginfo', m).innerHTML = `${lv.length} qaimə · ödənilən ƏDV <b>${fmt(lv.reduce((s, t) => s + t.d, 0), 2)} ₼</b> · fayldakı məbləğ cəmi <b>${fmt(lv.reduce((s, t) => s + t.d / 0.18, 0), 2)} ₼</b>`; return l; };
    $('#gay', m).onchange = info; info();
    $('#gok', m).onclick = () => { const a = $('#gay', m).value, l = info().filter(t => t.d > 0.004); if (!l.length) return toast('Bu ayda ƏDV-si ödənilmiş qaimə yoxdur');
      const k = $('#gkod', m).value.trim() || '308'; try { localStorage.setItem('evez_kod', k); } catch (_) {}
      xlsxEndir(`${S.magaza.ad} - əvəzləşmə - ${ayYazi(a)}`, [{ ad: 'Əvəzləşdirmə', basliqsiz: true, rows: l.map(t => [/^\d+$/.test(k) ? +k : k, String(t.x.seriya || ''), String(t.x.nomre || ''), t.d / 0.18]) }]); closeModal(); };
    $('#getr', m).onclick = () => { const a = $('#gay', m).value, l = info(); if (!l.length) return toast('Bu ayda ödənilmiş qaimə yoxdur');
      xlsxEndir(`${S.magaza.ad} - əvəzləşən qaimələr - ${ayYazi(a)}`, [{ ad: ayYazi(a), rows: [['№', 'Kontragent', 'VÖEN', 'Seriya', 'Nömrə', 'Tarix', 'Qaimənin əsas məbləği', 'Qaimənin ƏDV-si', 'Ödənilən əsas məbləğ', 'Ödənilən ƏDV'],
        ...l.map((t, n) => [n + 1, t.x.kontragent || '', t.x.voen || '', t.x.seriya || '', t.x.nomre || '', fd(t.x.tarix), t.x.E, t.x.D, r2(t.e), r2(t.d)]),
        ['', 'Cəmi', '', '', '', '', r2(l.reduce((s, t) => s + t.x.E, 0)), r2(l.reduce((s, t) => s + t.x.D, 0)), r2(l.reduce((s, t) => s + t.e, 0)), r2(l.reduce((s, t) => s + t.d, 0))]] }]); closeModal(); };
  };
  ciz();
}
async function pageOdenis(params) {
  const tab = params.get('t') || 'qaime', w = canWrite(), D = dovrPanel(params, '#/odenis');
  shell('odenis', 'Ödənişlər', 'Qaimə-fakturalar üzrə ödənişlər və uyğunlaşdırılmamış bank əməliyyatları', `<div class="seg" id="ot">${[['qaime', 'Qaimə ödənişləri'], ['gozl', 'Gözləmədə' + (S.gozlSay ? ` (${S.gozlSay})` : '')], ['bag', 'Bağlanmamış ödənişlər']].map(([k, t]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div>${w ? `<button class="btn primary" id="evyuk">${ico('up')}İdxal</button>` : ''}`);
  if ($('#evyuk')) $('#evyuk').onclick = evezIdxal;
  $$('#ot button').forEach(b => b.onclick = () => { const p = new URLSearchParams(params); p.set('t', b.dataset.t); location.hash = '#/odenis?' + p; });
  const bh = await bankHesablari(), hAd = id => { const h = bh.find(x => x.id === id); return h ? h.bank : '—'; };
  if (tab === 'gozl') {
    const L = (await GOZL.hamisi()).sort((a, b) => a.id - b.id); S.gozlSay = L.length;
    const cem = g => r2((g.setir || []).reduce((t, x) => t + num(x.mebleg), 0));
    // telefonda Təsdiqlə düyməsi birinci sütunda olsun — cədvəli sürüşdürmək lazım gəlməsin
    const mob = window.innerWidth <= 760;
    const dym = i => `<td style="white-space:nowrap"><button class="btn sm primary" data-gzt="${i}">Təsdiqlə</button> <button class="btn sm" data-gzs="${i}" title="Ödəniş tapşırığı bankda ləğv edilib">Ləğv et</button></td>`;
    $('.topbar .sub').textContent = L.length ? `${L.length} ödəniş təsdiq gözləyir · ${man(L.reduce((t, g) => t + cem(g), 0))}` : 'Təsdiq gözləyən ödəniş yoxdur';
    $('#page').innerHTML = `<p class="muted" style="font-size:13px;margin-top:0">Bankda tərtib edilmiş və rəhbərin təsdiqini gözləyən ödəniş tapşırıqları. Ödəniş bankda təsdiqləndikdən sonra <b>Təsdiqlə</b> düyməsini seçin; ödəniş göstərilən tarixlə müvafiq qaimə-fakturalara aid edilir. Yeni tapşırıq əlavə etmək üçün <b>Yeni gözləyən ödəniş</b> düyməsini seçin.</p>${w ? `<button class="btn primary" id="gzyeni" style="margin-bottom:12px">${ico('plus')}Yeni gözləyən ödəniş</button>` : ''}
      ${L.length ? `<div class="tbl-wrap"><table class="t" data-flt="0"><thead><tr>${w && mob ? '<th></th>' : ''}<th>Yaradılıb</th><th>Təchizatçı</th><th>Qaimələr</th><th class="n">Məbləğ</th><th class="n">o cümlədən ƏDV</th><th>Hesab</th><th>Qeyd</th>${w && !mob ? '<th></th>' : ''}</tr></thead>
        <tbody>${L.map((g, i) => `<tr>${w && mob ? dym(i) : ''}<td>${fd(g.tarix)}<div class="cell-sub">${g.vaxt ? new Date(g.vaxt).toLocaleDateString('az') : ''}${g.yaradan ? ' · ' + esc(girisAd(g.yaradan)) : ''}</div></td>
          <td>${esc(qisaAd(g.kontragent || ''))}<div class="cell-sub">${esc(g.voen || '')}</div></td><td style="font-size:12.5px">${(g.setir || []).map(x => esc([x.seriya, x.nomre].filter(Boolean).join(' '))).join(', ')}</td>
          <td class="n"><b>${fmt(cem(g), 2)}</b></td><td class="n">${fmt((g.setir || []).reduce((t, x) => t + num(x.edv), 0), 2)}</td><td>${esc(g.hesab_id ? hAd(g.hesab_id) : '—')}</td><td>${esc(g.qeyd || '')}</td>
          ${w && !mob ? dym(i) : ''}</tr>`).join('')}</tbody>
        <tfoot><tr>${w && mob ? '<td></td>' : ''}<td>${L.length}</td><td></td><td></td><td class="n">${fmt(L.reduce((t, g) => t + cem(g), 0), 2)}</td><td></td><td></td><td></td>${w && !mob ? '<td></td>' : ''}</tr></tfoot></table></div>` : '<div class="card empty">Təsdiq gözləyən ödəniş yoxdur.</div>'}`;
    if ($('#gzyeni')) $('#gzyeni').onclick = () => topluOdenis('gelen', null, { gz: true });
    $$('[data-gzt]').forEach(b => b.onclick = () => gozlTesdiqModal(L[+b.dataset.gzt], route));
    $$('[data-gzs]').forEach(b => b.onclick = async () => { { const n = (L[+b.dataset.gzs].setir || []).length; if (!await tesdiq(`Bu ödəniş tapşırığı${n > 1 ? ` (${n} qaimə)` : ''} tam ləğv edilsin? Qaimə-fakturalar ödənilməmiş kimi qalacaq. Yalnız bir qaiməni ləğv etmək üçün həmin qaiməni Qaimələr bölməsində açın.`)) return; }
      try { await GOZL.sil(L[+b.dataset.gzs].id); toast('Ləğv edildi'); route(); } catch (er) { fail(er); } });
    return;
  }
  if (tab === 'qaime') {
    const rows = await all(() => sb.from('v_qaime_odenisleri').select('*').gte('tarix', D.a).lte('tarix', D.b).order('tarix', { ascending: false }).order('id', { ascending: false }));
    const sum = (l, k) => l.reduce((a, r) => a + num(r[k]), 0);
    $('.topbar .sub').textContent = `${rows.length} ödəniş · ödənilən ${man(sum(rows.filter(r => r.istiqamet === 'gelen'), 'mebleg'))} · alınan ${man(sum(rows.filter(r => r.istiqamet === 'geden'), 'mebleg'))}`;
    $('#page').innerHTML = `${D.html}${rows.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Tarix</th><th>Növ</th><th>Kontragent</th><th>VÖEN</th><th>Qaimə</th><th class="n">Məbləğ</th><th class="n">o cümlədən ƏDV</th><th>Hesab</th><th>Qeyd</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td>${fd(r.tarix)}</td><td><span class="badge ${r.istiqamet === 'gelen' ? 'b-red' : 'b-green'}">${r.istiqamet === 'gelen' ? 'Ödənilib' : 'Alınıb'}</span></td><td>${esc(qisaAd(r.kontragent))}</td><td class="muted">${esc(r.voen || '')}</td><td>${esc(qaimeNo(r))}</td>
        <td class="n"><b>${fmt(r.mebleg, 2)}</b></td><td class="n">${fmt(r.edv, 2)}</td><td>${esc(hAd(r.hesab_id))}</td><td>${esc(r.qeyd || '')}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>${rows.length}</td><td></td><td></td><td></td><td></td><td class="n">${fmt(sum(rows, 'mebleg'), 2)}</td><td class="n">${fmt(sum(rows, 'edv'), 2)}</td><td></td><td></td></tr></tfoot></table></div>` : '<div class="card empty">Bu dövrdə ödəniş yoxdur</div>'}`;
    D.bagla(); return;
  }
  // bağlanmamış: qaiməyə bağlanmayan təchizatçı/alıcı bank əməliyyatları
  const [be, qm] = await Promise.all([all(() => sb.from('bank_emeliyyatlari').select('*').gte('tarix', D.a).lte('tarix', D.b).order('tarix', { ascending: false })),
    all(() => sb.from('v_qaimeler').select('id,istiqamet,voen,kontragent,seriya,nomre,tarix,cem,edv,qaliq').order('tarix'))]);
  const l = be.filter(x => ['Təchizatçıya ödəniş', 'Alıcıdan daxilolma', 'Digər xərc', 'Digər gəlir'].includes(x.kateqoriya) && x.voen);
  $('.topbar .sub').textContent = `${l.length} bağlanmamış əməliyyat`;
  $('#page').innerHTML = `${D.html}<p class="muted" style="font-size:13px">Kontragentin VÖEN-i göstərilmiş, lakin qaimə-fakturaya aid edilməmiş bank əməliyyatları. "Bağla" düyməsi ilə əməliyyat seçilmiş qaimə-faktura üzrə ödəniş kimi uçota alınır; bank hesabının qalığı dəyişmir.</p>
    ${l.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Tarix</th><th>Növ</th><th>Kontragent</th><th>VÖEN</th><th>Təyinat</th><th class="n">Məbləğ</th><th>Hesab</th><th>Açıq qaimə</th>${w ? '<th></th>' : ''}</tr></thead>
      <tbody>${l.map(x => { const ac = qm.filter(y => y.voen === x.voen && num(y.qaliq) > 0.005 && y.istiqamet === (x.nov === 'Məxaric' ? 'gelen' : 'geden'));
        return `<tr><td>${fd(x.tarix)}</td><td>${x.nov}</td><td>${esc(qisaAd(x.kontragent))}</td><td class="muted">${esc(x.voen)}</td><td>${esc(x.teyinat || '')}</td><td class="n"><b>${fmt(x.mebleg, 2)}</b></td><td>${esc(hAd(x.hesab_id))}</td>
          <td>${ac.length ? `<select class="in" data-bq="${x.id}" style="min-width:200px">${ac.map(y => `<option value="${y.id}">${esc(qaimeNo(y))} · ${fd(y.tarix)} · qalıq ${fmt(y.qaliq, 2)}</option>`).join('')}</select>` : '<span class="muted">açıq qaimə yoxdur</span>'}</td>
          ${w ? `<td>${ac.length ? `<button class="btn sm primary" data-bg="${x.id}">Bağla</button>` : ''}</td>` : ''}</tr>`; }).join('')}</tbody></table></div>` : '<div class="card empty">Bağlanmamış əməliyyat yoxdur</div>'}`;
  D.bagla();
  $$('[data-bg]').forEach(b => b.onclick = async () => {
    const x = be.find(z => z.id === +b.dataset.bg), y = qm.find(z => z.id === +$(`[data-bq="${x.id}"]`).value);
    const mb = Math.min(num(x.mebleg), num(y.qaliq)), edv = r2(num(y.cem) ? mb * num(y.edv) / num(y.cem) : 0);
    if (num(x.mebleg) > num(y.qaliq) + 0.005 && !await tesdiq(`Əməliyyat (${fmt(x.mebleg, 2)}) qaimə-fakturanın ödənilməmiş qalığını (${fmt(y.qaliq, 2)}) üstələyir. Qaiməyə yalnız ${fmt(mb, 2)} aid edilsin, qalan məbləğ bank əməliyyatı kimi saxlanılsın?`)) return;
    try {
      await q(sb.from('qaime_odenisleri').insert({ qaime_id: y.id, tarix: x.tarix, mebleg: r2(mb), edv, hesab_id: x.hesab_id, qeyd: x.teyinat }));
      const art = r2(num(x.mebleg) - mb);
      if (art > 0.005) await q(sb.from('bank_emeliyyatlari').update({ mebleg: art }).eq('id', x.id)); else await q(sb.from('bank_emeliyyatlari').delete().eq('id', x.id));
      toast('Əməliyyat qaimə-fakturaya aid edildi'); refresh();
    } catch (er) { fail(er); }
  });
}

/* ---------- ƏDV hesabatı ---------- */
async function pageEdv(params) {
  const r = params.get('r');
  if (!r) {
    shell('edv', 'ƏDV hesabatı', 'Əlavə dəyər vergisi üzrə hesabatlar', '');
    $('#page').innerHTML = `<div class="hes-kartlar">${[['#/edvbeyan', 'ƏDV bəyannaməsi', 'Aylıq bəyannamə və əlavələri: qaimə-faktura, ödəniş və gömrük məlumatları əsasında avtomatik tərtib, PDF formatı'], ['#/evez', 'Əvəzləşdiriləcək qaimələr', 'Ay üzrə ödənilmiş gələn qaimə-fakturalar, idxal üzrə ƏDV, büdcəyə ödənilməli məbləğ, Excel formatı'],
      ['#/edv?r=dovr', 'ƏDV dövriyyəsi', 'İl üzrə aylıq bölgüdə satış və alış dövriyyəsi, hesablanmış və əvəzləşdirilən ƏDV'],
      ['#/edv?r=uzles', 'ƏDV üzləşməsi (ay-ay)', 'Hesablanmış / əvəzləşən ƏDV və ƏDV depozit hesabının hərəkəti'],
      ['#/depozit', 'ƏDV depozit hesabı', 'Depozit hesabının çıxarışı və qalığı']].map(([h, t, a]) => `<a class="hes-kart" href="${h}"><b>${t}</b><span>${a}</span></a>`).join('')}</div>`;
    return;
  }
  const il = +(params.get('il') || new Date().getFullYear()), a = `${il}-01-01`, b = `${il}-12-31`;
  shell('edv', r === 'dovr' ? 'ƏDV dövriyyəsi' : 'ƏDV üzləşməsi (ay-ay)', String(il), `<a class="btn" href="#/edv">← ƏDV hesabatları</a><select class="in" id="eil" style="width:auto">${[0, 1, 2].map(i => new Date().getFullYear() - i).map(y => `<option ${y === il ? 'selected' : ''}>${y}</option>`).join('')}</select>`);
  $('#eil').onchange = e => { location.hash = `#/edv?r=${r}&il=${e.target.value}`; };
  const [qm, od, gm, be, bh] = await Promise.all([all(() => sb.from('qaimeler').select('istiqamet,tarix,esas,edv,edvsiz').eq('ilkin', false).gte('tarix', a).lte('tarix', b).order('id')),
    all(() => sb.from('v_qaime_odenisleri').select('istiqamet,tarix,mebleg,edv,hesab_id').gte('tarix', a).lte('tarix', b).order('id')),
    all(() => sb.from('gomruk').select('nov,tarix,edv').gte('tarix', a).lte('tarix', b).order('id')),
    all(() => sb.from('bank_emeliyyatlari').select('hesab_id,tarix,nov,mebleg').lte('tarix', b).order('id')), bankHesablari()]);
  const aylar = Array.from({ length: 12 }, (_, i) => `${il}-${String(i + 1).padStart(2, '0')}`);
  const ay = (l, f) => l.filter(x => String(x.tarix).slice(0, 7) === f), S_ = (l, k) => l.reduce((s, x) => s + num(x[k]), 0);
  const dep = new Set(bh.filter(h => h.edv_depozit).map(h => h.id));
  const rows = aylar.map(f => {
    const g = ay(qm, f).filter(x => x.istiqamet === 'geden'), q_ = ay(qm, f).filter(x => x.istiqamet === 'gelen'), o = ay(od, f).filter(x => x.istiqamet === 'gelen');
    const hes = S_(g, 'edv'), ev = S_(o, 'edv') + S_(ay(gm, f).filter(x => x.nov === 'idxal'), 'edv');
    const dm = ay(be, f).filter(x => dep.has(x.hesab_id)), dOd = ay(od, f).filter(x => dep.has(x.hesab_id));
    const depGir = S_(dm.filter(x => x.nov === 'Mədaxil'), 'mebleg') + S_(dOd.filter(x => x.istiqamet === 'geden'), 'mebleg');
    const depCix = S_(dm.filter(x => x.nov === 'Məxaric'), 'mebleg') + S_(dOd.filter(x => x.istiqamet === 'gelen'), 'mebleg');
    return { f, satis: S_(g, 'esas') + S_(g, 'edvsiz'), alis: S_(q_, 'esas') + S_(q_, 'edvsiz'), alisEdv: S_(q_, 'edv'), hes, ev, net: hes - ev, depGir, depCix };
  });
  const C = k => rows.reduce((s, x) => s + x[k], 0);
  const th = r === 'dovr' ? ['Ay', 'Satış dövriyyəsi', 'Hesablanmış ƏDV', 'Alış dövriyyəsi', 'Alış qaimələrində ƏDV', 'Əvəzləşən ƏDV', 'Büdcəyə (+) / artıq (−)']
    : ['Ay', 'Hesablanmış ƏDV', 'Əvəzləşən ƏDV', 'Fərq', 'Depozitə daxil olan', 'Depozitdən çıxan'];
  const sat = x => r === 'dovr' ? [x.satis, x.hes, x.alis, x.alisEdv, x.ev, x.net] : [x.hes, x.ev, x.net, x.depGir, x.depCix];
  $('#page').innerHTML = `<div class="tbl-wrap"><table class="t"><thead><tr>${th.map((t, i) => `<th class="${i ? 'n' : ''}">${t}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(x => `<tr><td>${ayAdi(x.f + '-01')}</td>${sat(x).map((v, i, arr) => `<td class="n">${i === arr.length - 1 && r === 'dovr' ? `<b class="${v > 0 ? 'neg' : v < 0 ? 'pos' : ''}">${fmt(v, 2)}</b>` : fmt(v, 2)}</td>`).join('')}</tr>`).join('')}</tbody>
    <tfoot><tr><td>Cəmi ${il}</td>${(r === 'dovr' ? ['satis', 'hes', 'alis', 'alisEdv', 'ev', 'net'] : ['hes', 'ev', 'net', 'depGir', 'depCix']).map(k => `<td class="n">${fmt(C(k), 2)}</td>`).join('')}</tr></tfoot></table></div>
    ${r === 'uzles' && !dep.size ? '<p class="muted" style="font-size:13px">ƏDV depozit hesabı qeyd olunmayıb: "Bank hesabları"nda hesabı açıb "ƏDV depozit hesabıdır" işarəsini qoyun.</p>' : ''}`;
}
async function pageDepozit(params) {
  const bh = await bankHesablari(), d = bh.find(h => h.edv_depozit);
  if (!d) { shell('depozit', 'ƏDV depozit', '', canWrite() ? `<button class="btn primary" id="dyeni">${ico('plus')}Depozit hesabı əlavə et</button>` : '');
    $('#page').innerHTML = '<div class="card empty" style="padding:36px 20px"><div style="font-size:16px;font-weight:600;margin-bottom:6px">ƏDV depozit hesabı qeyd olunmayıb</div><div class="muted">Hesabı əlavə edib "ƏDV depozit hesabıdır" işarəsini qoyun — burada onun çıxarışı və qalığı görünəcək.</div></div>';
    if ($('#dyeni')) $('#dyeni').onclick = () => bankHesabForm(null); return; }
  const p = new URLSearchParams(params); p.set('h', String(d.id)); p.set('dep', '1');
  return pageBank(p);
}

/* ---------- Hesabatlar ---------- */
const HESABATLAR = [
  ['Kontragentlər və üzləşmə', [['uzles', 'Kontragentlərlə üzləşmə (VÖEN üzrə)'], ['akt', 'Kontragentlə üzləşmə aktı'], ['quzles', 'Qaimələr üzrə üzləşmə'], ['debkred', 'Debitor / kreditor borcları'], ['yaslanma', 'Borcların yaşlanması']]],
  ['Satış və alış', [['dinamika', 'Aylıq dinamika'], ['kxulase', 'Kontragent xülasəsi']]],
  ['ƏDV', [['#/evez', 'Əvəzləşdiriləcək qaimələr'], ['#/edv?r=dovr', 'ƏDV dövriyyəsi'], ['#/edv?r=uzles', 'ƏDV üzləşməsi (ay-ay)']]],
  ['Bank, əmək haqqı, nəticə', [['#/bank', 'Bank hərəkəti'], ['#/emek', 'Əmək haqqı cədvəli'], ['#/mz', 'Mənfəət / Zərər']]]];
async function pageMHesabat(params) {
  const r = params.get('r') || '';
  const ad = (HESABATLAR.flatMap(x => x[1]).find(x => x[0] === r) || [])[1];
  shell('hesab', ad || 'Hesabatlar', ad ? 'Hesabatlar' : 'Bölməyə və ya hesabata basın', '');
  const sol = `<aside class="hes-sol"><input class="in" id="hax" placeholder="Hesabat axtar…">${HESABATLAR.map(([b, l]) => `<div class="hes-bas">${b}</div>${l.map(([k, t]) => `<a href="${k.startsWith('#') ? k : '#/hesab?r=' + k}" class="${k === r ? 'on' : ''}">${t}</a>`).join('')}`).join('')}</aside>`;
  if (!r) {
    $('#page').innerHTML = `<div class="hes-lay">${sol}<div><div class="hes-kartlar">${HESABATLAR.map(([b, l]) => `<div class="hes-kart"><b>${b}</b><span>${l.map(([k, t]) => `<a href="${k.startsWith('#') ? k : '#/hesab?r=' + k}">${t}</a>`).join(' · ')}</span></div>`).join('')}</div></div></div>`;
    hesAxtar(); return;
  }
  const D = dovrPanel(params, '#/hesab');
  $('#page').innerHTML = `<div class="hes-lay">${sol}<div id="hesic">${D.html}<div class="empty"><div class="spinner" style="margin:auto"></div></div></div></div>`;
  hesAxtar(); D.bagla();
  const qm = await all(() => sb.from('v_qaimeler').select('*').order('tarix').order('id'));
  const icBox = $('#hesic'); if (!icBox) return;
  const out = html => { icBox.innerHTML = D.html + html; D.bagla(); };
  const dovrde = x => x.tarix >= D.a && x.tarix <= D.b;
  const kontr = new Map(); qm.forEach(x => { const k = x.voen || x.kontragent || '—'; if (!kontr.has(k)) kontr.set(k, { voen: x.voen, ad: x.kontragent || x.voen }); });
  if (r === 'uzles' || r === 'debkred') {
    const m = new Map();
    qm.filter(x => x.tarix <= D.b).forEach(x => { const k = x.voen || x.kontragent; const o = m.get(k) || { ...kontr.get(k), gc: 0, go: 0, dc: 0, do_: 0 };
      if (x.istiqamet === 'gelen') { o.gc += num(x.cem); o.go += num(x.odenilib); } else { o.dc += num(x.cem); o.do_ += num(x.odenilib); } m.set(k, o); });
    const l = [...m.values()].map(o => ({ ...o, kred: o.gc - o.go, deb: o.dc - o.do_ }));
    if (r === 'uzles') {
      const S_ = k => l.reduce((s, x) => s + x[k], 0);
      return out(`<div class="tbl-wrap"><table class="t"><thead><tr><th>VÖEN</th><th>Kontragent</th><th class="n">Alış (gələn)</th><th class="n">Ödənilib</th><th class="n">Kreditor qalığı</th><th class="n">Satış (gedən)</th><th class="n">Alınıb</th><th class="n">Debitor qalığı</th><th class="n">Saldo</th></tr></thead>
        <tbody>${l.sort((a, b) => Math.abs(b.deb - b.kred) - Math.abs(a.deb - a.kred)).map(o => `<tr class="click" data-k="${esc(o.voen || o.ad)}"><td class="muted">${esc(o.voen || '')}</td><td>${esc(qisaAd(o.ad))}</td><td class="n">${fmt(o.gc, 2)}</td><td class="n">${fmt(o.go, 2)}</td><td class="n"><b class="${o.kred > 0.005 ? 'neg' : ''}">${fmt(o.kred, 2)}</b></td>
          <td class="n">${fmt(o.dc, 2)}</td><td class="n">${fmt(o.do_, 2)}</td><td class="n"><b>${fmt(o.deb, 2)}</b></td><td class="n">${fmt(o.deb - o.kred, 2)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td></td><td>${l.length} kontragent</td>${['gc', 'go', 'kred', 'dc', 'do_', 'deb'].map(k => `<td class="n">${fmt(S_(k), 2)}</td>`).join('')}<td class="n">${fmt(S_('deb') - S_('kred'), 2)}</td></tr></tfoot></table></div>
        <p class="muted" style="font-size:12.5px">${fd(D.b)} tarixinə qalıqlar. Sətrə basanda həmin kontragentlə üzləşmə aktı açılır.</p>`), $$('[data-k]').forEach(tr => tr.onclick = () => { location.hash = `#/hesab?r=akt&k=${encodeURIComponent(tr.dataset.k)}&a=${D.a}&b=${D.b}`; });
    }
    const kr = l.filter(o => o.kred > 0.005).sort((a, b) => b.kred - a.kred), db = l.filter(o => o.deb > 0.005).sort((a, b) => b.deb - a.deb);
    const tb = (t, ll, k) => `<div class="card" style="padding:0"><h3 style="padding:16px 20px 0">${t} — ${man(ll.reduce((s, x) => s + x[k], 0))}</h3><table class="t"><tbody>${ll.map(o => `<tr><td><div class="cell-main">${esc(qisaAd(o.ad))}</div><div class="cell-sub">${esc(o.voen || '')}</div></td><td class="n"><b>${fmt(o[k], 2)}</b></td></tr>`).join('') || '<tr><td class="muted">Yoxdur</td></tr>'}</tbody></table></div>`;
    return out(`<div class="grid two">${tb('Kreditorlar (biz borcluyuq)', kr, 'kred')}${tb('Debitorlar (bizə borcludurlar)', db, 'deb')}</div>`);
  }
  if (r === 'akt') {
    const k = params.get('k') || '';
    const sec = `<div class="dovr"><span class="muted">Kontragent:</span><select class="in" id="hk" style="min-width:280px"><option value="">— seçin —</option>${[...kontr.entries()].sort((a, b) => String(a[1].ad).localeCompare(String(b[1].ad), 'az')).map(([kk, o]) => `<option value="${esc(kk)}" ${kk === k ? 'selected' : ''}>${esc(qisaAd(o.ad))} ${o.voen ? '· ' + esc(o.voen) : ''}</option>`).join('')}</select></div>`;
    if (!k) { out(sec + '<div class="card empty">Kontragenti seçin</div>'); }
    else {
      const ql = qm.filter(x => (x.voen || x.kontragent) === k), ids = new Set(ql.map(x => x.id));
      const od = (await all(() => sb.from('qaime_odenisleri').select('*').order('tarix'))).filter(x => ids.has(x.qaime_id));
      const qIst = new Map(ql.map(x => [x.id, x]));
      // biz baxımından: gələn qaimə = kreditimiz artır (kredit), ona ödəniş = debet; gedən qaimə = debet, alınan ödəniş = kredit
      const hrk = [...ql.map(x => ({ t: x.tarix, ad: `${x.istiqamet === 'gelen' ? 'Alış qaiməsi' : 'Satış qaiməsi'} ${qaimeNo(x)}`, d: x.istiqamet === 'geden' ? num(x.cem) : 0, c: x.istiqamet === 'gelen' ? num(x.cem) : 0 })),
        ...od.map(o => { const x = qIst.get(o.qaime_id); return { t: o.tarix, ad: `${x.istiqamet === 'gelen' ? 'Ödəniş' : 'Daxilolma'} (qaimə ${qaimeNo(x)})`, d: x.istiqamet === 'gelen' ? num(o.mebleg) : 0, c: x.istiqamet === 'geden' ? num(o.mebleg) : 0 }; })]
        .sort((a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : 0);
      const ilk = hrk.filter(x => x.t < D.a).reduce((s, x) => s + x.d - x.c, 0), dv = hrk.filter(x => x.t >= D.a && x.t <= D.b);
      let s = ilk; const A = await ayarlar(), o = kontr.get(k);
      out(sec + `<div class="card akt-cap"><h3 style="text-align:center;margin:0 0 4px">Qarşılıqlı hesablaşmaların üzləşmə aktı</h3>
        <div style="text-align:center" class="muted">${fd(D.a)} — ${fd(D.b)}</div>
        <div class="row2" style="margin:12px 0;font-size:13.5px"><div><b>${esc(A.firma_adi || S.magaza.ad)}</b><br>VÖEN: ${esc(A.firma_voen || '—')}</div><div style="text-align:right"><b>${esc(qisaAd(o.ad))}</b><br>VÖEN: ${esc(o.voen || '—')}</div></div>
        <table class="t"><thead><tr><th>Tarix</th><th>Sənəd</th><th class="n">Debet</th><th class="n">Kredit</th><th class="n">Saldo</th></tr></thead><tbody>
          <tr><td></td><td><b>Dövrün əvvəlinə saldo</b></td><td class="n"></td><td class="n"></td><td class="n"><b>${fmt(ilk, 2)}</b></td></tr>
          ${dv.map(x => { s += x.d - x.c; return `<tr><td>${fd(x.t)}</td><td>${esc(x.ad)}</td><td class="n">${x.d ? fmt(x.d, 2) : ''}</td><td class="n">${x.c ? fmt(x.c, 2) : ''}</td><td class="n">${fmt(s, 2)}</td></tr>`; }).join('')}</tbody>
          <tfoot><tr><td></td><td>Dövr üzrə dövriyyə / son saldo</td><td class="n">${fmt(dv.reduce((a, x) => a + x.d, 0), 2)}</td><td class="n">${fmt(dv.reduce((a, x) => a + x.c, 0), 2)}</td><td class="n sabit">${fmt(s, 2)}</td></tr></tfoot></table>
        <p style="font-size:13.5px;margin-top:12px">${fd(D.b)} tarixinə ${s > 0.005 ? `<b>${esc(qisaAd(o.ad))}</b> tərəfindən <b>${esc(A.firma_adi || S.magaza.ad)}</b>-ə borc: <b>${man(s)}</b>` : s < -0.005 ? `<b>${esc(A.firma_adi || S.magaza.ad)}</b> tərəfindən <b>${esc(qisaAd(o.ad))}</b>-ə borc: <b>${man(-s)}</b>` : 'borc yoxdur'}.</p>
        <div class="row2" style="margin-top:30px;font-size:13px"><div>________________ ${esc(A.direktor || '')}<br><span class="muted">imza, möhür</span></div><div style="text-align:right">________________<br><span class="muted">imza, möhür</span></div></div></div>
        <div style="margin-top:10px"><button class="btn" onclick="window.print()">${ico('print')}Çap / PDF</button></div>`);
    }
    if ($('#hk')) $('#hk').onchange = e => { location.hash = `#/hesab?r=akt&k=${encodeURIComponent(e.target.value)}&a=${D.a}&b=${D.b}`; };
    return;
  }
  if (r === 'quzles') {
    const l = qm.filter(dovrde);
    return out(`<div class="tbl-wrap"><table class="t"><thead><tr><th>İstiqamət</th><th>Tarix</th><th>Qaimə</th><th>Kontragent</th><th class="n">Cəm</th><th class="n">Ödənilib</th><th class="n">Qalıq</th><th>Son ödəniş</th><th>Vəziyyət</th><th>e-taxes</th></tr></thead>
      <tbody>${l.map(x => `<tr><td>${x.istiqamet === 'gelen' ? 'Gələn' : 'Gedən'}</td><td>${fd(x.tarix)}</td><td>${esc(qaimeNo(x))}</td><td>${esc(qisaAd(x.kontragent))}</td><td class="n">${fmt(x.cem, 2)}</td><td class="n">${fmt(x.odenilib, 2)}</td><td class="n"><b>${fmt(x.qaliq, 2)}</b></td><td>${fd(x.son_odenis)}</td><td>${odenisBadge(x)}</td><td class="muted">${esc(x.status || '')}</td></tr>`).join('')}</tbody></table></div>`);
  }
  if (r === 'yaslanma') {
    const bu = D.b, gun = t => Math.round((new Date(bu + 'T00:00:00') - new Date(t + 'T00:00:00')) / 864e5);
    const qr = [[0, 30, '0–30 gün'], [31, 60, '31–60'], [61, 90, '61–90'], [91, 99999, '90+']];
    const blok = ist => { const m = new Map(); qm.filter(x => x.istiqamet === ist && num(x.qaliq) > 0.005 && x.tarix <= bu).forEach(x => { const k = x.voen || x.kontragent; const o = m.get(k) || { ...kontr.get(k), b: [0, 0, 0, 0], c: 0 };
        const g = gun(x.tarix), i = qr.findIndex(([a, b]) => g >= a && g <= b); o.b[i] += num(x.qaliq); o.c += num(x.qaliq); m.set(k, o); });
      const l = [...m.values()].sort((a, b) => b.c - a.c);
      return `<div class="tbl-wrap" style="margin-bottom:16px"><table class="t"><thead><tr><th>${ist === 'gelen' ? 'Kreditor (təchizatçı)' : 'Debitor (alıcı)'}</th>${qr.map(x => `<th class="n">${x[2]}</th>`).join('')}<th class="n">Cəmi</th></tr></thead>
        <tbody>${l.map(o => `<tr><td><div class="cell-main">${esc(qisaAd(o.ad))}</div><div class="cell-sub">${esc(o.voen || '')}</div></td>${o.b.map((v, i) => `<td class="n ${i === 3 && v > 0 ? 'neg' : ''}">${v ? fmt(v, 2) : ''}</td>`).join('')}<td class="n"><b>${fmt(o.c, 2)}</b></td></tr>`).join('') || '<tr><td class="muted">Yoxdur</td></tr>'}</tbody>
        <tfoot><tr><td>Cəmi</td>${[0, 1, 2, 3].map(i => `<td class="n">${fmt(l.reduce((s, o) => s + o.b[i], 0), 2)}</td>`).join('')}<td class="n">${fmt(l.reduce((s, o) => s + o.c, 0), 2)}</td></tr></tfoot></table></div>`; };
    return out(`<h3>Kreditor borcları</h3>${blok('gelen')}<h3>Debitor borcları</h3>${blok('geden')}<p class="muted" style="font-size:12.5px">Gün qaimənin tarixindən ${fd(bu)}-ə qədər hesablanır.</p>`);
  }
  if (r === 'dinamika') {
    const l = qm.filter(dovrde), m = new Map();
    l.forEach(x => { const f = String(x.tarix).slice(0, 7); const o = m.get(f) || { gn: 0, gc: 0, ge: 0, dn: 0, dc: 0, de: 0 };
      if (x.istiqamet === 'gelen') { o.gn++; o.gc += num(x.cem); o.ge += num(x.edv); } else { o.dn++; o.dc += num(x.cem); o.de += num(x.edv); } m.set(f, o); });
    const ay_ = [...m.keys()].sort();
    return out(`<div class="tbl-wrap"><table class="t"><thead><tr><th>Ay</th><th class="n">Gələn say</th><th class="n">Gələn cəm</th><th class="n">Gələn ƏDV</th><th class="n">Gedən say</th><th class="n">Gedən cəm</th><th class="n">Gedən ƏDV</th><th class="n">Fərq (gedən − gələn)</th></tr></thead>
      <tbody>${ay_.map(f => { const o = m.get(f); return `<tr><td>${ayAdi(f + '-01')}</td><td class="n">${o.gn}</td><td class="n">${fmt(o.gc, 2)}</td><td class="n">${fmt(o.ge, 2)}</td><td class="n">${o.dn}</td><td class="n">${fmt(o.dc, 2)}</td><td class="n">${fmt(o.de, 2)}</td><td class="n"><b>${fmt(o.dc - o.gc, 2)}</b></td></tr>`; }).join('') || '<tr><td class="muted">Bu dövrdə qaimə yoxdur</td></tr>'}</tbody></table></div>`);
  }
  if (r === 'kxulase') {
    const l = qm.filter(dovrde), m = new Map();
    l.forEach(x => { const k = x.voen || x.kontragent; const o = m.get(k) || { ...kontr.get(k), gn: 0, gc: 0, dn: 0, dc: 0 }; if (x.istiqamet === 'gelen') { o.gn++; o.gc += num(x.cem); } else { o.dn++; o.dc += num(x.cem); } m.set(k, o); });
    const ll = [...m.values()].sort((a, b) => (b.gc + b.dc) - (a.gc + a.dc)), cem = ll.reduce((s, o) => s + o.gc + o.dc, 0) || 1;
    return out(`<div class="tbl-wrap"><table class="t"><thead><tr><th>VÖEN</th><th>Kontragent</th><th class="n">Alış qaiməsi</th><th class="n">Alış cəmi</th><th class="n">Satış qaiməsi</th><th class="n">Satış cəmi</th><th class="n">Payı</th></tr></thead>
      <tbody>${ll.map(o => `<tr><td class="muted">${esc(o.voen || '')}</td><td>${esc(qisaAd(o.ad))}</td><td class="n">${o.gn}</td><td class="n">${fmt(o.gc, 2)}</td><td class="n">${o.dn}</td><td class="n">${fmt(o.dc, 2)}</td><td class="n">${fmt((o.gc + o.dc) / cem * 100, 1)}%</td></tr>`).join('')}</tbody></table></div>`);
  }
  out('<div class="card empty">Hesabat tapılmadı</div>');
}
function hesAxtar() { const i = $('#hax'); if (i) i.oninput = () => { const t = azLow(i.value); $$('.hes-sol a').forEach(a => { a.style.display = !t || azLow(a.textContent).includes(t) ? '' : 'none'; }); }; }

/* ---------- Xəbərdarlıqlar ---------- */
/* ---------- Vergi təqvimi: bəyannamə və ödəniş son tarixləri ----------
   Qaydalar Vergi Məcəlləsinin ümumi müddətlərinə əsaslanır; son gün istirahət gününə düşərsə, növbəti iş gününə keçirilir
   (bayram günləri nəzərə alınmır). Şirkətin profili Ayarlardan götürülür: ƏDV ödəyicisi, vergi rejimi, hüquqi forma, işçilər, icarə. */
const gunFerq = t => Math.round((new Date(t + 'T00:00:00') - new Date(today() + 'T00:00:00')) / 864e5);
const vtAcar = o => `vtq:${o.kod}:${o.dovr}`;
function vtIsGunu(y, m, d) { const t = new Date(Date.UTC(y, m - 1, d)); while ([0, 6].includes(t.getUTCDay())) t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); }
function vtOhdelikler(A, isciSay, merkez) {
  const fs = fsMi(A), rej = A.vergi_rejimi || '', sade = /Sadələşdirilmiş/.test(rej), edv = A.edv_payer === 'Bəli' || (!A.edv_payer && /ƏDV/.test(rej));
  const omv = num(A.icare_aylik) > 0, emlak = A.vt_emlak === '1', torpaq = A.vt_torpaq === '1', L = [];
  const m0 = new Date((merkez || today()) + 'T00:00:00'), basla = new Date(m0); basla.setMonth(basla.getMonth() - 3); const bit = new Date(m0); bit.setMonth(bit.getMonth() + 3);
  const add = (kod, ad, qisa, dovr, dovrAd, y, m, d, link) => { const son = vtIsGunu(y, m, d); if (son >= iso(basla) && son <= iso(bit)) L.push({ kod, ad, qisa, dovr, dovrAd, son, link }); };
  for (let k = -5; k <= 4; k++) {
    const t = new Date(m0.getFullYear(), m0.getMonth() + k, 1), y = t.getFullYear(), m = t.getMonth() + 1, ay = `${y}-${String(m).padStart(2, '0')}`;
    const n = new Date(y, m, 1), ny = n.getFullYear(), nm = n.getMonth() + 1, ayAd = ayAdi(ay + '-01');
    if (edv) add('edv', 'ƏDV bəyannaməsi və ödənişi', 'ƏDV', ay, ayAd, ny, nm, 20, '#/edvbeyan');
    if (isciSay > 0) add('muzd', 'Muzdlu işçilər üzrə vergi və sosial ödənişlər (gəlir vergisi, DSMF, işsizlik, İTS)', 'Əmək haqqı ödənişləri', ay, ayAd, ny, nm, 20, '#/emek');
    if (m % 3 === 0) { const r = m / 3, rub = `${y}-R${r}`, rAd = `${y}, ${r}-ci rüb`;
      if (isciSay > 0) add('vahid', 'Vahid bəyannamə (muzdlu işlə bağlı)', 'Vahid bəyannamə', rub, rAd, ny, nm, 20, '#/emek');
      if (omv) add('omv', 'Ödəmə mənbəyindən vergi bəyannaməsi (ÖMV)', 'ÖMV', rub, rAd, ny, nm, 20, '#/omv');
      if (sade) add('sade', 'Sadələşdirilmiş vergi bəyannaməsi və ödənişi', 'Sadələşdirilmiş vergi', rub, rAd, ny, nm, 20, '');
      else if (r < 4) add('cari', fs ? 'Gəlir vergisi üzrə cari ödəniş' : 'Mənfəət vergisi üzrə cari ödəniş', fs ? 'Gəlir vergisi (cari)' : 'Mənfəət vergisi (cari)', rub, rAd, ny, nm, 15, ''); }
    if (emlak && [2, 5, 8, 11].includes(m)) add('emlak_c', 'Əmlak vergisi üzrə cari ödəniş', 'Əmlak vergisi (cari)', `${y}-R${(m + 1) / 3}`, `${y}, ${(m + 1) / 3}-ci rüb`, y, m, 15, '');
    if (m === 3) { const ki = `${y - 1}`;
      if (!sade) add('illik', fs ? 'Gəlir vergisi bəyannaməsi (illik)' : 'Mənfəət vergisi bəyannaməsi (illik)', fs ? 'Gəlir bəyannaməsi' : 'Mənfəət bəyannaməsi', ki, `${ki} il`, y, 3, 31, '#/beyan');
      if (emlak) add('emlak', 'Əmlak vergisi bəyannaməsi (illik)', 'Əmlak bəyannaməsi', ki, `${ki} il`, y, 3, 31, ''); }
    if (torpaq && m === 5) add('torpaq', 'Torpaq vergisi bəyannaməsi', 'Torpaq bəyannaməsi', `${y}`, `${y} il`, y, 5, 15, '');
    if (torpaq && (m === 8 || m === 11)) add('torpaq_o', 'Torpaq vergisi üzrə ödəniş', 'Torpaq vergisi', `${y}-${m}`, `${y} il`, y, m, 15, '');
  }
  return L.sort((a, b) => a.son < b.son ? -1 : a.son > b.son ? 1 : 0);
}
// Hər şirkətin profilini oxumaq üçün qısa müddətə həmin şirkətə keçilir və sonda əvvəlki şirkətə qayıdılır
async function vtFirmaOxu(f) {
  const [A, isci] = await Promise.all([all(() => sb.from('ayarlar').select('acar,deyer').order('acar')), all(() => sb.from('emekdaslar').select('id,cixis').order('id')).catch(() => [])]);
  const o = {}; A.forEach(x => { if (/^(firma_adi|firma_voen|edv_payer|vergi_rejimi|huquqi_forma|icare_aylik|vt_emlak|vt_torpaq)$/.test(x.acar) || x.acar.startsWith('vtq:')) o[x.acar] = x.deyer; });
  return { id: f.id, ad: o.firma_adi || f.ad, A: o, isci: isci.filter(x => !x.cixis || x.cixis > today()).length, vaxt: Date.now() };
}
async function vtFirmadaIcra(id, fn) {
  const cari = S.magaza && S.magaza.id; if (id === cari) return fn();
  await q(sb.rpc('magaza_sec', { m: id }));
  try { return await fn(); } finally { try { await q(sb.rpc('magaza_sec', { m: cari })); } catch (_) {} }
}
const vtKes = () => `vtp:${S.user && S.user.id}`;
const vtKesOxu = () => { try { return JSON.parse(localStorage.getItem(vtKes()) || '{}'); } catch (_) { return {}; } };
async function pageVteqvim(params) {
  params = params || new URLSearchParams(); const g = params.get('g') || 'yaxin';
  shell('vteqvim', 'Vergi təqvimi', 'Bütün şirkətlər üzrə bəyannamə və ödənişlərin son tarixləri',
    `<div class="seg" id="vtg">${[['yaxin', 'Qarşıdakı'], ['gec', 'Gecikmiş'], ['hamisi', 'Hamısı']].map(([k, t]) => `<button data-g="${k}" class="${g === k ? 'on' : ''}">${t}</button>`).join('')}</div>
     <button class="btn" id="vtyen">Yenilə</button>${canWrite() ? '<button class="btn" id="vtay">Şirkətin vergi profili</button>' : ''}`);
  $$('#vtg button').forEach(b => b.onclick = () => { location.hash = '#/vteqvim?g=' + b.dataset.g; });
  const firmalar = (await q(sb.rpc('firmalarim')).catch(() => [])).filter(f => f.sahe === 'muhasibat' && f.rol !== 'gozleyir' && !f.dayandirilib);
  let K = vtKesOxu();
  const ciz = () => {
    const R = [];
    firmalar.forEach(f => { const p = K[f.id]; if (!p) return; vtOhdelikler(p.A, p.isci).forEach(o => R.push({ ...o, f, qeyd: p.A[vtAcar(o)] })); });
    const L = R.filter(o => g === 'hamisi' ? true : g === 'gec' ? !o.qeyd && o.son < today() : !o.qeyd && o.son >= today()).sort((a, b) => a.son < b.son ? -1 : a.son > b.son ? 1 : a.f.ad.localeCompare(b.f.ad));
    const yox = firmalar.filter(f => !K[f.id]), gecSay = R.filter(o => !o.qeyd && o.son < today()).length;
    const vez = o => { if (o.qeyd) return `<span class="badge b-green">✓ ${fd(o.qeyd)}</span>`; const d = gunFerq(o.son);
      return d < 0 ? `<span class="badge b-red">${-d} gün gecikib</span>` : d === 0 ? '<span class="badge b-red">Bu gün</span>' : d <= 7 ? `<span class="badge b-amber">${d} gün qalıb</span>` : `<span class="muted">${d} gün</span>`; };
    $('#page').innerHTML = `${gecSay && g !== 'gec' ? `<div class="banner b-red-bg" style="margin-bottom:12px">${gecSay} öhdəliyin son tarixi keçib və təqdim edildi kimi qeyd olunmayıb. <a href="#/vteqvim?g=gec">Bax</a></div>` : ''}
      ${yox.length ? `<div class="banner b-amber-bg" style="margin-bottom:12px">${yox.length} şirkətin məlumatı hələ oxunmayıb: ${yox.map(f => esc(f.ad)).join(', ')}. "Yenilə" düyməsini seçin.</div>` : ''}
      ${L.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Son tarix</th><th>Vəziyyət</th><th>Şirkət</th><th>Öhdəlik</th><th>Dövr</th><th></th></tr></thead><tbody>
        ${L.map((o, i) => `<tr><td class="nw"><b>${fd(o.son)}</b></td><td class="nw">${vez(o)}</td><td>${esc(o.f.ad)}</td><td>${esc(o.ad)}</td><td class="nw">${esc(o.dovrAd)}</td>
          <td class="nw">${canWrite() ? (o.qeyd ? `<button class="btn sm" data-vtx="${i}">Ləğv et</button>` : `<button class="btn sm primary" data-vtq="${i}">Təqdim edildi</button>`) : ''}</td></tr>`).join('')}</tbody></table></div>`
        : `<div class="card empty">${g === 'gec' ? 'Gecikmiş öhdəlik yoxdur.' : 'Göstəriləcək öhdəlik yoxdur.'}</div>`}
      <p class="muted" style="font-size:12.5px;margin-top:10px">Son tarixlər Vergi Məcəlləsinin ümumi müddətlərinə əsasən hesablanır; istirahət gününə düşən tarix növbəti iş gününə keçirilir, bayram günləri nəzərə alınmır.
        Öhdəliklərin siyahısı hər şirkətin Ayarlarındakı profilə görə müəyyən edilir (ƏDV ödəyicisi, vergi rejimi, hüquqi forma, işçilər, icarə, əmlak və torpaq vergisi).</p>`;
    const isaret = async (o, deyer) => { try { await vtFirmadaIcra(o.f.id, async () => {
        if (deyer) { const u = await q(sb.from('ayarlar').update({ deyer }).eq('acar', vtAcar(o)).select('acar')); if (!u.length) await q(sb.from('ayarlar').insert({ acar: vtAcar(o), deyer })); }
        else await q(sb.from('ayarlar').delete().eq('acar', vtAcar(o))); });
      if (deyer) K[o.f.id].A[vtAcar(o)] = deyer; else delete K[o.f.id].A[vtAcar(o)]; try { localStorage.setItem(vtKes(), JSON.stringify(K)); } catch (_) {} S.cache.ayar = null; ciz(); } catch (e) { fail(e); } };
    $$('[data-vtq]').forEach(b => b.onclick = async () => { const o = L[+b.dataset.vtq]; const t = await sorus(`${o.f.ad}: ${o.ad} (${o.dovrAd}). Təqdim və ya ödəniş tarixi:`, { input: today(), tip: 'date', ok: 'Qeyd et', legv: 'Ləğv et', danger: false }); if (t) isaret(o, t); });
    $$('[data-vtx]').forEach(b => b.onclick = () => isaret(L[+b.dataset.vtx], ''));
  };
  const yenile = async () => { const btn = $('#vtyen'); if (btn) { btn.disabled = true; btn.textContent = 'Oxunur…'; }
    try { for (const f of firmalar) K[f.id] = await vtFirmadaIcra(f.id, () => vtFirmaOxu(f)); try { localStorage.setItem(vtKes(), JSON.stringify(K)); } catch (_) {} }
    catch (e) { fail(e); } if (btn) { btn.disabled = false; btn.textContent = 'Yenilə'; } ciz(); };
  $('#vtyen').onclick = yenile;
  if ($('#vtay')) $('#vtay').onclick = () => vtProfilModal(() => { K = vtKesOxu(); yenile(); });
  ciz();
  const kohne = firmalar.some(f => !K[f.id] || Date.now() - K[f.id].vaxt > 10 * 60000);
  if (kohne) yenile();
}
async function vtProfilModal(sonra) {
  const A = await ayarlar(), isci = (await all(() => sb.from('emekdaslar').select('id,cixis').order('id')).catch(() => [])).filter(x => !x.cixis || x.cixis > today()).length;
  const m = modal('Vergi profili — ' + esc(A.firma_adi || S.magaza.ad), `<table class="t" data-flt="0"><tbody>
      <tr><td>Hüquqi forma</td><td><b>${fsMi(A) ? 'Fərdi sahibkar' : esc(A.huquqi_forma || 'Hüquqi şəxs')}</b></td></tr>
      <tr><td>Vergi rejimi</td><td><b>${esc(A.vergi_rejimi || 'seçilməyib')}</b></td></tr>
      <tr><td>ƏDV ödəyicisi</td><td><b>${esc(A.edv_payer || 'seçilməyib')}</b></td></tr>
      <tr><td>Aktiv işçilər</td><td><b>${isci}</b></td></tr>
      <tr><td>İcarə (ÖMV)</td><td><b>${num(A.icare_aylik) > 0 ? fmt(A.icare_aylik, 2) + ' ₼ / ay' : 'yoxdur'}</b></td></tr></tbody></table>
    <p class="muted" style="font-size:12.5px">Bu göstəricilər Ayarlar və Əmək haqqı bölmələrindən götürülür. Dəyişmək üçün həmin bölmələrə keçin.</p>
    <label style="display:flex;gap:8px;align-items:center;margin:12px 0 6px"><input type="checkbox" id="vtem" ${A.vt_emlak === '1' ? 'checked' : ''}> Əmlak vergisi ödəyicisidir</label>
    <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="vtto" ${A.vt_torpaq === '1' ? 'checked' : ''}> Torpaq vergisi ödəyicisidir</label>`,
    '<a class="btn" href="#/ayarlar" style="margin-right:auto">Ayarlar</a><button class="btn" data-close>Bağla</button><button class="btn primary" id="vtpok">Yadda saxla</button>');
  $('#vtpok', m).onclick = async () => { try { await ayarYaz(A, 'vt_emlak', $('#vtem', m).checked ? '1' : ''); await ayarYaz(A, 'vt_torpaq', $('#vtto', m).checked ? '1' : ''); S.cache.ayar = null; closeModal(); toast('Yadda saxlanıldı'); sonra && sonra(); } catch (e) { fail(e); } };
}
/* ---------- Əsas vəsaitlər və qeyri-maddi aktivlər (vergi uçotu, VM 114) ----------
   Amortizasiya hər il ilin sonuna qalıq dəyərə normaya görə hesablanır (qalıq azaldıqca ayırma da azalır).
   İstifadə müddəti məlum olan qeyri-maddi aktivlər — müddət ərzində bərabər hissələrlə. İl ərzində çıxan vəsaitə həmin il amortizasiya hesablanmır. */
const EV_QRUP = [['bina', 'Binalar, tikililər və qurğular', 7, '1231.1'], ['masin', 'Maşınlar və avadanlıq', 25, '1231.2'], ['neqliyyat', 'Nəqliyyat vasitələri', 25, '1231.3'],
  ['heyvan', 'İş heyvanları', 20, '1231.4'], ['kesf', 'Geoloji kəşfiyyat və hasilata hazırlıq xərcləri', 25, '1231.5'], ['qma', 'Qeyri-maddi aktivlər (müddəti məlum olmayan)', 10, '1231.6.1'],
  ['qmam', 'Qeyri-maddi aktivlər (müddəti məlum olan)', 0, '1231.6.2'], ['diger', 'Digər əsas vəsaitlər', 20, '1231.7'], ['hesab', 'Yüksək texnologiyalar məhsulu olan hesablama texnikası', 25, '1231.10']];
const evQrup = g => EV_QRUP.find(x => x[0] === g) || EV_QRUP[7];
const EVDB = {
  hamisi: async () => (await all(() => sb.from('ayarlar').select('acar,deyer').like('acar', 'ev:%').order('acar'))).map(x => { try { return { ...JSON.parse(x.deyer), id: +x.acar.slice(3) }; } catch (_) { return null; } }).filter(Boolean),
  yaz: async (id, row) => { const v = JSON.stringify(row), k = 'ev:' + id; const u = await q(sb.from('ayarlar').update({ deyer: v }).eq('acar', k).select('acar')); if (!u.length) await q(sb.from('ayarlar').insert({ acar: k, deyer: v })); S.cache.ayar = null; },
  sil: async id => { await q(sb.from('ayarlar').delete().eq('acar', 'ev:' + id)); S.cache.ayar = null; } };
function evIl(v, il) {
  const Q = evQrup(v.qrup), norma = Q[0] === 'qmam' ? 0 : Math.min(num(v.norma) || Q[2], Q[2]), y1 = +String(v.tarix || '').slice(0, 4) || il, yc = v.cixis ? +v.cixis.slice(0, 4) : 9999;
  const yigIl = num(v.yig_il) || 0, deyer = num(v.deyer);
  let qal = deyer, basla = y1;
  if (yigIl && num(v.yig) && yigIl >= y1) { qal = r2(deyer - num(v.yig)); basla = yigIl + 1; }
  const R = { evvel: 0, artim: 0, amort: 0, son: 0, cixan: 0, norma: Q[0] === 'qmam' ? (num(v.muddet) ? r2(100 / num(v.muddet)) : 0) : norma };
  if (il < y1) return R;
  for (let y = basla; y <= il; y++) {
    if (y === il) { if (y === y1) R.artim = qal; else R.evvel = qal; }
    if (y > yc) { qal = 0; break; }
    let a = 0;
    if (y < yc) a = Q[0] === 'qmam' ? (num(v.muddet) ? Math.min(qal, r2(deyer / num(v.muddet))) : 0) : r2(qal * norma / 100);
    else if (y === il) R.cixan = qal;
    if (y === yc) { if (y === il) { R.son = 0; return R; } qal = 0; continue; }
    qal = r2(qal - a); if (y === il) { R.amort = a; R.son = qal; }
  }
  return R;
}
async function pageEsasv(params) {
  params = params || new URLSearchParams(); const il = +(params.get('il') || today().slice(0, 4)), w = canWrite();
  shell('esasv', 'Əsas vəsaitlər', 'Əsas vəsaitlər və qeyri-maddi aktivlər üzrə vergi amortizasiyası (VM 114)',
    `<select class="in" id="evil" style="width:auto">${[0, 1, 2, 3, 4].map(k => +today().slice(0, 4) - k).map(y => `<option ${y === il ? 'selected' : ''}>${y}</option>`).join('')}</select>
     ${w ? `<button class="btn primary" id="evyeni">${ico('plus')}Yeni əsas vəsait</button>` : ''}`);
  $('#evil').onchange = e => { location.hash = '#/esasv?il=' + e.target.value; };
  const L = (await EVDB.hamisi()).sort((a, b) => (a.tarix || '') < (b.tarix || '') ? -1 : 1), A = await ayarlar(), fs = fsMi(A);
  const R = L.map(v => ({ v, h: evIl(v, il) })).filter(x => +String(x.v.tarix || '').slice(0, 4) <= il && !(x.v.cixis && +x.v.cixis.slice(0, 4) < il));
  const T = k => r2(R.reduce((t, x) => t + x.h[k], 0)), f = n => Math.abs(n) < 0.005 ? '—' : fmt(n, 2);
  const QR = EV_QRUP.map(([g, ad, n, kod]) => { const l = R.filter(x => (x.v.qrup || 'diger') === g); return { g, ad, n, kod: fs ? kod : kod.replace('1231', '227'), say: l.length, amort: r2(l.reduce((t, x) => t + x.h.amort, 0)), son: r2(l.reduce((t, x) => t + x.h.son, 0)) }; }).filter(x => x.say);
  $('#page').innerHTML = L.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>İnv. №</th><th>Ad</th><th>Qrup</th><th>İstismara verilib</th><th class="n">İlkin dəyər</th><th class="n">İlin əvvəlinə qalıq</th><th class="n">İldə daxil olub</th><th class="n">Norma %</th><th class="n">Amortizasiya ${il}</th><th class="n">Çıxıb</th><th class="n">İlin sonuna qalıq</th></tr></thead>
      <tbody>${R.map((x, i) => `<tr class="click" data-ev="${i}"><td class="muted">${esc(x.v.inv || '')}</td><td>${esc(x.v.ad)}${x.v.cixis ? `<div class="cell-sub">Çıxıb: ${fd(x.v.cixis)}${x.v.satis ? ` · satış ${fmt(x.v.satis, 2)} ₼` : ''}</div>` : ''}</td><td class="muted">${esc(evQrup(x.v.qrup)[1])}</td><td class="nw">${fd(x.v.tarix)}</td>
        <td class="n">${fmt(x.v.deyer, 2)}</td><td class="n">${f(x.h.evvel)}</td><td class="n">${f(x.h.artim)}</td><td class="n">${x.h.norma ? fmt(x.h.norma, 2) : '—'}</td><td class="n"><b>${f(x.h.amort)}</b></td><td class="n">${f(x.h.cixan)}</td><td class="n">${f(x.h.son)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td></td><td>Cəmi (${R.length})</td><td></td><td></td><td class="n">${fmt(R.reduce((t, x) => t + num(x.v.deyer), 0), 2)}</td><td class="n">${fmt(T('evvel'), 2)}</td><td class="n">${fmt(T('artim'), 2)}</td><td></td><td class="n">${fmt(T('amort'), 2)}</td><td class="n">${fmt(T('cixan'), 2)}</td><td class="n">${fmt(T('son'), 2)}</td></tr></tfoot></table></div>
    <h3 style="margin:22px 0 8px">Qruplar üzrə — ${il}-ci il ${fs ? 'gəlir' : 'mənfəət'} vergisi bəyannaməsi üçün</h3>
    <div class="tbl-wrap"><table class="t" data-flt="0"><thead><tr><th>Bəyannamə sətri</th><th>Qrup</th><th class="n">Maks. norma %</th><th class="n">Say</th><th class="n">Amortizasiya</th><th class="n">İlin sonuna qalıq</th></tr></thead>
      <tbody>${QR.map(x => `<tr><td class="nw"><b>${x.kod}</b></td><td>${esc(x.ad)}</td><td class="n">${x.n ? x.n : 'müddətə görə'}</td><td class="n">${x.say}</td><td class="n">${fmt(x.amort, 2)}</td><td class="n">${fmt(x.son, 2)}</td></tr>`).join('')}</tbody></table></div>
    <p class="muted" style="font-size:12.5px;margin-top:8px">Bu məbləğlər <a href="#/beyan">İllik bəyannamə</a>nin amortizasiya sətirlərinə avtomatik yazılır. Amortizasiya hər il ilin sonuna qalıq dəyərə normaya görə hesablanır;
      istifadə müddəti məlum olan qeyri-maddi aktivlər müddət ərzində bərabər hissələrlə silinir; il ərzində çıxan vəsaitə həmin il amortizasiya hesablanmır. Normalar VM-in 114.3-cü maddəsindəki maksimal həddlərdir — daha aşağı norma seçmək olar.</p>`
    : `<div class="card empty">Əsas vəsait əlavə edilməyib.${w ? ' "Yeni əsas vəsait" düyməsi ilə əlavə edin: bina, avadanlıq, nəqliyyat vasitəsi, kompüter, proqram təminatı və s.' : ''}</div>`;
  if ($('#evyeni')) $('#evyeni').onclick = () => esasvForm(null);
  $$('[data-ev]').forEach(tr => tr.onclick = () => esasvForm(R[+tr.dataset.ev].v));
}
function esasvForm(v) {
  const w = canWrite(), x = v || { qrup: 'masin', tarix: today() };
  const m = modal(v ? 'Əsas vəsait' : 'Yeni əsas vəsait', `<form id="evf"><div class="row2"><div class="field" style="grid-column:span 2"><label class="f">Adı</label><input class="in" name="ad" value="${esc(x.ad || '')}" required></div></div>
    <div class="row3"><div class="field"><label class="f">İnventar nömrəsi</label><input class="in" name="inv" value="${esc(x.inv || '')}"></div>
      <div class="field" style="grid-column:span 2"><label class="f">Qrup (VM 114.3)</label><select class="in" name="qrup">${EV_QRUP.map(([g, ad, n]) => `<option value="${g}" ${x.qrup === g ? 'selected' : ''}>${esc(ad)}${n ? ` — ${n}%` : ''}</option>`).join('')}</select></div></div>
    <div class="row3"><div class="field"><label class="f">İstismara verilmə tarixi</label><input class="in" type="date" name="tarix" value="${esc(x.tarix || '')}" required></div>
      <div class="field"><label class="f">İlkin dəyər (ƏDV-siz), ₼</label><input class="in" type="number" step="0.01" min="0" name="deyer" value="${esc(x.deyer || '')}" required></div>
      <div class="field"><label class="f" id="evnl">Norma, % (boş — maksimal)</label><input class="in" type="number" step="0.01" min="0" name="norma" value="${esc(x.norma || '')}"><input class="in" type="number" step="1" min="1" name="muddet" value="${esc(x.muddet || '')}" placeholder="İstifadə müddəti, il" style="display:none"></div></div>
    <details ${x.yig ? 'open' : ''} style="margin:4px 0 10px"><summary style="cursor:pointer;font-size:13.5px">Proqramdan əvvəl hesablanmış amortizasiya (köhnə vəsaitlər üçün)</summary>
      <div class="row2" style="margin-top:8px"><div class="field"><label class="f">Yığılmış amortizasiya, ₼</label><input class="in" type="number" step="0.01" min="0" name="yig" value="${esc(x.yig || '')}"></div>
        <div class="field"><label class="f">Hansı ilin sonuna qədər</label><input class="in" type="number" step="1" name="yig_il" value="${esc(x.yig_il || '')}" placeholder="məs. ${+today().slice(0, 4) - 1}"></div></div></details>
    <div class="row3"><div class="field"><label class="f">Çıxma tarixi (satış, silinmə)</label><input class="in" type="date" name="cixis" value="${esc(x.cixis || '')}"></div>
      <div class="field"><label class="f">Satış məbləği (ƏDV-siz), ₼</label><input class="in" type="number" step="0.01" min="0" name="satis" value="${esc(x.satis || '')}"></div>
      <div class="field"><label class="f">Qeyd</label><input class="in" name="qeyd" value="${esc(x.qeyd || '')}"></div></div></form>`,
    `${v && w ? '<button class="btn danger" id="evsil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Bağla</button>${w ? '<button class="btn primary" id="evok">Yadda saxla</button>' : ''}`);
  const f = $('#evf', m), qmam = () => { const k = f.qrup.value === 'qmam'; f.norma.style.display = k ? 'none' : ''; f.muddet.style.display = k ? '' : 'none'; $('#evnl', m).textContent = k ? 'İstifadə müddəti, il' : 'Norma, % (boş — maksimal)'; };
  f.qrup.onchange = qmam; qmam();
  if ($('#evok', m)) $('#evok', m).onclick = async () => { if (!f.reportValidity()) return;
    const Q = evQrup(f.qrup.value); if (num(f.norma.value) > Q[2] && Q[2]) return toast(`Bu qrup üçün maksimal norma ${Q[2]}%-dir`);
    if (f.qrup.value === 'qmam' && !num(f.muddet.value)) return toast('İstifadə müddətini yazın');
    if (f.cixis.value && f.cixis.value < f.tarix.value) return toast('Çıxma tarixi istismara verilmə tarixindən əvvəl ola bilməz');
    const row = {}; ['ad', 'inv', 'qrup', 'tarix', 'deyer', 'norma', 'muddet', 'yig', 'yig_il', 'cixis', 'satis', 'qeyd'].forEach(k => { const val = f[k].value.trim(); if (val) row[k] = val; });
    try { await EVDB.yaz(v ? v.id : Date.now(), row); closeModal(); toast('Yadda saxlanıldı'); route(); } catch (e) { fail(e); } };
  if ($('#evsil', m)) $('#evsil', m).onclick = async () => { if (!await tesdiq('Bu əsas vəsait silinsin? Satılıbsa və ya silinibsə, silmək əvəzinə "Çıxma tarixi"ni yazın.')) return; try { await EVDB.sil(v.id); closeModal(); route(); } catch (e) { fail(e); } };
}
/* ---------- Mal ehtiyatları: aylar üzrə hərəkət (dəyərlə) ----------
   Alış — gələn mal qaimələri (ƏDV-siz); satılmış malın maya dəyəri — Mənfəət/Zərər bölməsindəki qayda ilə
   (ilin sonuna faktiki qalıq yazılıbsa ona görə, yazılmayıbsa rentabelliyə görə). */
async function pageAnbarM(params) {
  params = params || new URLSearchParams(); const il = +(params.get('il') || today().slice(0, 4));
  shell('anbarm', 'Mal ehtiyatları', 'Malların aylar üzrə hərəkəti: əvvələ qalıq, alış, satılmış malın maya dəyəri, sona qalıq',
    `<select class="in" id="amil" style="width:auto">${[0, 1, 2, 3].map(k => +today().slice(0, 4) - k).map(y => `<option ${y === il ? 'selected' : ''}>${y}</option>`).join('')}</select><a class="btn" href="#/mz?il=${il}">Qalığı və rentabelliyi dəyiş</a>`);
  $('#amil').onchange = e => { location.hash = '#/anbarm?il=' + e.target.value; };
  const { setir, MQ, evvel, evvelMenbe } = await mzMelumat(il);
  let q0 = num(evvel); const R = setir.map(x => { const r = { ay: x.f, evvel: r2(q0), alis: r2(x.mal), satis: r2(x.satis), maya: r2(x.maya) }; r.son = r2(r.evvel + r.alis - r.maya); q0 = r.son; return r; });
  const T = k => r2(R.reduce((t, x) => t + x[k], 0));
  $('#page').innerHTML = `<div class="tbl-wrap"><table class="t" data-flt="0"><thead><tr><th>Ay</th><th class="n">Əvvələ qalıq</th><th class="n">Alış (mal qaimələri)</th><th class="n">Satış (ƏDV-siz)</th><th class="n">Satılmış malın maya dəyəri</th><th class="n">Sona qalıq</th></tr></thead>
    <tbody>${R.map(r => `<tr><td class="nw">${ayAdi(r.ay)}</td><td class="n">${fmt(r.evvel, 2)}</td><td class="n">${fmt(r.alis, 2)}</td><td class="n">${fmt(r.satis, 2)}</td><td class="n">${fmt(r.maya, 2)}</td><td class="n"><b class="${r.son < -0.005 ? 'neg' : ''}">${fmt(r.son, 2)}</b></td></tr>`).join('')}</tbody>
    <tfoot><tr><td>${il}</td><td class="n">${fmt(num(evvel), 2)}</td><td class="n">${fmt(T('alis'), 2)}</td><td class="n">${fmt(T('satis'), 2)}</td><td class="n">${fmt(T('maya'), 2)}</td><td class="n">${fmt(R.length ? R[R.length - 1].son : 0, 2)}</td></tr></tfoot></table></div>
    ${R.some(r => r.son < -0.005) ? '<div class="banner b-red-bg" style="margin-top:12px">Bəzi aylarda qalıq mənfidir — satılmış malın maya dəyəri alışdan çoxdur. İlin əvvəlinə qalığı və ya rentabelliyi yoxlayın.</div>' : ''}
    <p class="muted" style="font-size:12.5px;margin-top:10px">İlin əvvəlinə qalıq: ${fmt(num(evvel), 2)} ₼${evvelMenbe ? ` (${esc(evvelMenbe)})` : ''}. Maya dəyəri ${MQ.faktiki ? `ilin sonuna faktiki qalığa (inventarizasiya) görə hesablanıb; illik rentabellik ${fmt(MQ.r, 2)}%` : `rentabelliyə görə hesablanıb: satış × ${fmt(100 - MQ.r, 2)}%`}.
      İlin sonunda inventarizasiya aparıb faktiki qalığı <a href="#/mz?il=${il}">Mənfəət / Zərər</a> bölməsində yazsanız, maya dəyəri bütün aylar üzrə ona uyğun yenidən bölünəcək. Bu dəyər göstəriciləri illik bəyannamədə satılmış malların maya dəyəri sətrinə də düşür.</p>`;
}
/* ---------- Mühasibat uçotu: hesablar planı, avtomatik müxabirləşmələr, dövriyyə-saldo, balans, mənfəət və zərər ----------
   Yazılışlar ayrıca saxlanmır — proqramdakı sənədlərdən (qaimələr, ödənişlər, bank, əmək haqqı, gömrük, aylıq satış,
   maya dəyəri, əsas vəsaitlər) hər dəfə yenidən qurulur; yalnız əl ilə yazılışlar ayrıca saxlanır (ayarlar: mx:<id>).
   Hesab kodları Azərbaycan Respublikasının Milli Mühasibat Uçotu Standartlarına uyğun hesablar planına əsaslanır. */
const HP = { '101': 'Qeyri-maddi aktivlər — dəyər', '102': 'Qeyri-maddi aktivlər — amortizasiya', '111': 'Torpaq, tikili və avadanlıqlar — dəyər', '112': 'Torpaq, tikili və avadanlıqlar — amortizasiya',
  '205': 'Mallar', '211': 'Alıcıların və sifarişçilərin qısamüddətli debitor borcları', '221': 'Kassa', '222': 'Yolda olan pul köçürmələri', '223': 'Bank hesablaşma hesabları', '241': 'Əvəzləşdirilən ƏDV',
  '301': 'Nizamnamə kapitalı', '341': 'Hesabat dövründə xalis mənfəət (zərər)', '343': 'Keçmiş illər üzrə bölüşdürülməmiş mənfəət (ödənilməmiş zərər)',
  '501': 'Qısamüddətli bank kreditləri', '521': 'Vergi öhdəlikləri', '522': 'Sosial sığorta və təminat üzrə öhdəliklər', '531': 'Malsatan və podratçılara qısamüddətli kreditor borcları',
  '533': 'Əməyin ödənişi üzrə işçi heyətinə olan borclar', '545': 'Təsisçi (sahibkar) ilə hesablaşmalar',
  '601': 'Satış', '611': 'Sair əməliyyat gəlirləri', '701': 'Satışın maya dəyəri', '721': 'İnzibati xərclər', '731': 'Sair əməliyyat xərcləri', '751': 'Maliyyə xərcləri', '901': 'Cari mənfəət vergisi' };
const BANK_KAT_HESAB = { 'Təchizatçıya ödəniş': '222', 'Alıcıdan daxilolma': '222', 'Vergi ödənişi': '521', 'Əmək haqqı': '533', 'DSMF / sığorta': '522', 'Kredit / borc': '501', 'Təsisçi': '545',
  'Kassadan mədaxil': '221', 'Bank xərci': '731.1', 'Kredit faizi': '751', 'Hesablar arası': '222', 'Digər xərc': '731', 'Digər gəlir': '611' };
const HP_ALT = { '521.1': 'ƏDV', '521.2': 'Ödəmə mənbəyində gəlir vergisi', '521.3': 'Gömrük ödənişləri', '721.1': 'Əmək haqqı və sosial ayırmalar', '721.2': 'Xidmət xərcləri', '721.3': 'Amortizasiya', '731.1': 'Bank xidmətləri', '731.2': 'Növü təyin olunmamış qaimələr' };
const hpAd = k => HP_ALT[k] ? `${HP[k.split('.')[0]]} — ${HP_ALT[k]}` : HP[k] || HP[String(k).split('.')[0]] || k;
const hpAna = k => String(k).split('.')[0];
const hpKodlar = () => [...new Set([...Object.keys(HP), ...Object.keys(HP_ALT)])].sort((p, q_) => p.localeCompare(q_, 'en', { numeric: true }));
const hpNetice = k => /^[6-9]/.test(hpAna(k));   // gəlir və xərc hesabları — il sonunda bağlanır
const MXDB = {
  hamisi: async () => (await all(() => sb.from('ayarlar').select('acar,deyer').like('acar', 'mx:%').order('acar'))).map(x => { try { return { ...JSON.parse(x.deyer), id: +x.acar.slice(3) }; } catch (_) { return null; } }).filter(Boolean),
  yaz: async (id, row) => { const v = JSON.stringify(row), k = 'mx:' + id; const u = await q(sb.from('ayarlar').update({ deyer: v }).eq('acar', k).select('acar')); if (!u.length) await q(sb.from('ayarlar').insert({ acar: k, deyer: v })); S.cache.ayar = null; },
  sil: async id => { await q(sb.from('ayarlar').delete().eq('acar', 'mx:' + id)); S.cache.ayar = null; } };
async function defterQur(b) {
  const A = await ayarlar();
  const [qm, od, be, bh, eh, gm, KN, EV, MX] = await Promise.all([
    all(() => sb.from('qaimeler').select('id,istiqamet,voen,kontragent,seriya,nomre,tarix,esas,edv,edvsiz,nov,qeyd,qaytarma,ilkin').lte('tarix', b).order('tarix').order('id')),
    all(() => sb.from('v_qaime_odenisleri').select('id,qaime_id,istiqamet,tarix,mebleg,hesab_id,kontragent').lte('tarix', b).order('id')),
    all(() => sb.from('bank_emeliyyatlari').select('id,hesab_id,tarix,nov,mebleg,kateqoriya,kontragent,teyinat').lte('tarix', b).order('id')),
    bankHesablari(), all(() => sb.from('emek_haqqi').select('ay,hesablanan,gelir_vergisi,dsmf_isci,issizlik_isci,tibbi_isci,dsmf_isveren,issizlik_isveren,tibbi_isveren').lte('ay', b).order('id')),
    all(() => sb.from('gomruk').select('nov,tarix,beyanname,edv,rusum,diger').lte('tarix', b).order('id')),
    all(() => sb.from('kontragentler').select('voen,nov').order('id')).then(l => new Map(l.map(k => [k.voen, k.nov]))), EVDB.hamisi().catch(() => []), MXDB.hamisi().catch(() => [])]);
  const Y = []; const y = (t, dt, kt, m, mz, mn) => { m = r2(m); if (Math.abs(m) < 0.005 || !t || t > b) return; if (m < 0) { [dt, kt] = [kt, dt]; m = -m; } Y.push({ t, dt, kt, m, mz, mn }); };
  const hk = id => { const h = bh.find(x => x.id === id); return h ? (/^Kassa/.test(h.bank) ? '221' : '223') : '222'; };
  const qNo = x => [x.seriya, x.nomre].filter(Boolean).join(' ');
  const qI = new Map(qm.map(x => [x.id, x]));
  // ilkin qalıqlar
  bh.forEach(h => y(h.ilkin_tarix || '2000-01-01', hk(h.id), '343', num(h.ilkin_qaliq), `${h.bank} — ilkin qalıq`, 'Bank və kassa'));
  // qaimələr
  qm.forEach(x => { const dey = num(x.esas) + num(x.edvsiz), edv = num(x.edv), tam = dey + edv, sgn = x.qaytarma ? -1 : 1, ad = qisaAd(x.kontragent || x.voen || '');
    if (x.ilkin) { if (x.istiqamet === 'gelen') y(x.tarix, '343', '531', num(x.esas), `İlkin qalıq: ${ad}`, 'İlkin qalıqlar'); else y(x.tarix, '211', '343', num(x.esas), `İlkin qalıq: ${ad}`, 'İlkin qalıqlar'); return; }
    if (x.istiqamet === 'gelen') { const k = KN.get(x.voen), nv = x.nov || (k && k !== 'qarisiq' ? k : novAvto(x.kontragent, x.qeyd));
      const dt = nv === 'xidmet' ? '721.2' : nv === 'mal' ? '205' : '731.2';
      y(x.tarix, dt, '531', sgn * dey, `${x.qaytarma ? 'Qaytarma' : 'Alış'}: ${ad}, qaimə ${qNo(x)}`, 'Gələn qaimə'); y(x.tarix, '241', '531', sgn * edv, `ƏDV: ${ad}, qaimə ${qNo(x)}`, 'Gələn qaimə'); }
    else { y(x.tarix, '211', '601', sgn * dey, `${x.qaytarma ? 'Qaytarma' : 'Satış'}: ${ad}, qaimə ${qNo(x)}`, 'Gedən qaimə'); y(x.tarix, '211', '521.1', sgn * edv, `Hesablanmış ƏDV: ${ad}, qaimə ${qNo(x)}`, 'Gedən qaimə'); } });
  // qaimə ödənişləri: bank hesabı göstərilməyibsə — "yolda olan pul köçürmələri" (222) vasitəsilə
  od.forEach(o => { const x = qI.get(o.qaime_id), ad = qisaAd((x && x.kontragent) || o.kontragent || ''), pul = o.hesab_id ? hk(o.hesab_id) : '222';
    if (o.istiqamet === 'gelen') y(o.tarix, '531', pul, num(o.mebleg), `Ödəniş: ${ad}${x ? ', qaimə ' + qNo(x) : ''}`, 'Qaimə ödənişi');
    else y(o.tarix, pul, '211', num(o.mebleg), `Daxilolma: ${ad}${x ? ', qaimə ' + qNo(x) : ''}`, 'Qaimə ödənişi'); });
  // bank əməliyyatları
  const MXB = (() => { try { return JSON.parse(A.mx_bank || '{}'); } catch (_) { return {}; } })();
  const KAT = { 'Təchizatçıya ödəniş': '222', 'Alıcıdan daxilolma': '222', 'Vergi ödənişi': '521', 'Əmək haqqı': '533', 'DSMF / sığorta': '522', 'Kredit / borc': '501', 'Təsisçi': '545',
    'Kassadan mədaxil': '221', 'Bank xərci': '731.1', 'Kredit faizi': '751', 'Hesablar arası': '222', 'Digər xərc': '731', 'Digər gəlir': '611' };
  be.forEach(x => { const pul = hk(x.hesab_id), k = MXB[x.id] || KAT[x.kateqoriya] || (x.nov === 'Mədaxil' ? '611' : '731'), mz = `${x.kateqoriya || x.nov}${x.kontragent ? ': ' + qisaAd(x.kontragent) : ''}${x.teyinat ? ' — ' + String(x.teyinat).slice(0, 60) : ''}`;
    if (x.nov === 'Mədaxil') y(x.tarix, pul, k, num(x.mebleg), mz, 'Bank'); else y(x.tarix, k, pul, num(x.mebleg), mz, 'Bank'); });
  // əmək haqqı (ayın sonu)
  eh.forEach(x => { const t = ayinSonu(x.ay), ay = ayAdi(x.ay);
    y(t, '721.1', '533', num(x.hesablanan), `Əmək haqqı hesablanıb — ${ay}`, 'Əmək haqqı');
    y(t, '721.1', '522', num(x.dsmf_isveren) + num(x.issizlik_isveren) + num(x.tibbi_isveren), `İşəgötürənin sosial ayırmaları — ${ay}`, 'Əmək haqqı');
    y(t, '533', '521.2', num(x.gelir_vergisi), `Gəlir vergisi tutulub — ${ay}`, 'Əmək haqqı');
    y(t, '533', '522', num(x.dsmf_isci) + num(x.issizlik_isci) + num(x.tibbi_isci), `İşçidən tutulan sosial ayırmalar — ${ay}`, 'Əmək haqqı'); });
  // gömrük (idxal)
  gm.filter(x => x.nov === 'idxal').forEach(x => { y(x.tarix, '241', '521.3', num(x.edv), `İdxal ƏDV-si, bəyannamə ${x.beyanname || ''}`, 'Gömrük'); y(x.tarix, '731', '521.3', num(x.rusum) + num(x.diger), `Gömrük rüsumu və yığımlar, bəyannamə ${x.beyanname || ''}`, 'Gömrük'); });
  // aylıq (pərakəndə) satış və satılmış malın maya dəyəri — Mənfəət/Zərər qaydası ilə
  const il1 = +((qm[0] && qm[0].tarix) || today()).slice(0, 4), il2 = +b.slice(0, 4);
  for (let il = il1; il <= il2; il++) { const M = await mzMelumat(il);
    if (il === il1) y(`${il}-01-01`, '205', '343', num(M.evvel), 'Malların ilin əvvəlinə qalığı', 'İlkin qalıqlar');
    M.setir.forEach(x => { const k = x.f.slice(0, 7), t = ayinSonu(x.f), g = num(A['mdss_gelir_' + k]), az = num(A['satis_azad_' + k]);
      y(t, '221', '601', r2(g * 100 / 118) + az, `Pərakəndə satış — ${ayAdi(x.f)}`, 'Aylıq satış'); y(t, '221', '521.1', r2(g * 18 / 118), `Pərakəndə satış üzrə ƏDV — ${ayAdi(x.f)}`, 'Aylıq satış');
      y(t, '701', '205', num(x.maya), `Satılmış malın maya dəyəri — ${ayAdi(x.f)}`, 'Maya dəyəri'); }); }
  // əsas vəsaitlər
  EV.forEach(v => { const qm_ = v.qrup === 'qma' || v.qrup === 'qmam', dk = qm_ ? '101' : '111', ak = qm_ ? '102' : '112', y1 = +String(v.tarix).slice(0, 4);
    if (num(v.yig) || y1 < il1) { y(v.tarix, dk, '343', num(v.deyer), `${v.ad} — ilkin qalıq`, 'Əsas vəsaitlər'); y(v.tarix, '343', ak, num(v.yig), `${v.ad} — yığılmış amortizasiya (ilkin)`, 'Əsas vəsaitlər'); }
    else y(v.tarix, dk, '205', num(v.deyer), `${v.ad} — istismara verilib`, 'Əsas vəsaitlər');
    let yig = num(v.yig);
    for (let il = Math.max(y1, num(v.yig_il) ? num(v.yig_il) + 1 : y1); il <= il2; il++) { const h = evIl(v, il);
      y(`${il}-12-31`, '721.3', ak, h.amort, `${v.ad} — amortizasiya ${il}`, 'Əsas vəsaitlər'); yig += h.amort;
      if (v.cixis && +v.cixis.slice(0, 4) === il) { y(v.cixis, ak, dk, yig, `${v.ad} — silinmə (amortizasiya)`, 'Əsas vəsaitlər'); y(v.cixis, '731', dk, h.cixan, `${v.ad} — çıxan vəsaitin qalıq dəyəri`, 'Əsas vəsaitlər'); break; } } });
  // əl ilə yazılışlar
  MX.forEach(x => y(x.t, x.dt, x.kt, num(x.m), x.mz || 'Əl ilə yazılış', 'Əl ilə'));
  return Y.sort((p, q_) => p.t < q_.t ? -1 : p.t > q_.t ? 1 : 0);
}
// dövriyyə-saldo: P&L hesabları il əvvəlində 343-ə bağlanır
function dsc(Y, a, b) {
  const il0 = a.slice(0, 4) + '-01-01', H = new Map(), al = k => { let o = H.get(k); if (!o) H.set(k, o = { k, ilk: 0, d: 0, kr: 0 }); return o; };
  Y.forEach(e => { if (e.t > b) return;
    [[e.dt, 1], [e.kt, -1]].forEach(([k, s]) => { let kk = k;
      if (e.t < a) { if (hpNetice(k) && e.t < il0) kk = '343'; al(kk).ilk += s * e.m; }
      else { const o = al(kk); if (s > 0) o.d += e.m; else o.kr += e.m; } }); });
  return [...H.values()].map(o => ({ ...o, ilk: r2(o.ilk), d: r2(o.d), kr: r2(o.kr), son: r2(o.ilk + o.d - o.kr) })).filter(o => Math.abs(o.ilk) > 0.004 || o.d || o.kr).sort((p, q_) => p.k.localeCompare(q_.k, 'en', { numeric: true }));
}
async function pageMuhuc(params) {
  params = params || new URLSearchParams(); const t = params.get('t') || 'dsc', il = today().slice(0, 4);
  const a = params.get('a') || `${il}-01-01`, b = params.get('b') || today();
  shell('muhuc', 'Mühasibat uçotu', 'Hesablar planı üzrə avtomatik müxabirləşmələr və maliyyə hesabatları',
    `<div class="seg" id="mut">${[['dsc', 'Dövriyyə-saldo'], ['jur', 'Müxabirləşmələr'], ['bal', 'Balans'], ['mz', 'Mənfəət və zərər'], ['el', 'Əl ilə yazılışlar']].map(([k, x]) => `<button data-t="${k}" class="${t === k ? 'on' : ''}">${x}</button>`).join('')}</div>`);
  { const pg = $('#page'), d = document.createElement('div'); d.className = 'ust-filtr no-print';
    d.innerHTML = `<span class="dovr" style="margin:0"><input class="in" type="date" id="mua" value="${a}"><span>—</span><input class="in" type="date" id="mub" value="${b}"></span><button class="btn" onclick="window.print()">${ico('print')}PDF / Çap</button>`;
    pg.parentElement.insertBefore(d, pg); }
  const go = o => { const p = new URLSearchParams(params); Object.entries(o).forEach(([k, v]) => p.set(k, v)); location.hash = '#/muhuc?' + p; };
  $$('#mut button').forEach(x => x.onclick = () => go({ t: x.dataset.t }));
  $('#mua').onchange = $('#mub').onchange = () => { if ($('#mua').value && $('#mub').value >= $('#mua').value) go({ a: $('#mua').value, b: $('#mub').value }); };
  $('#page').innerHTML = '<div class="card empty">Yazılışlar qurulur…</div>';
  const A = await ayarlar(), Y = await defterQur(b), D = dsc(Y, a, b), f = n => Math.abs(n) < 0.005 ? '' : fmt(n, 2);
  const firma = `<div class="print-only" style="margin-bottom:10px"><div style="font-size:17px;font-weight:700">${esc(A.firma_adi || S.magaza.ad)}</div><div>VÖEN ${esc(A.firma_voen || '')}</div></div>`;
  const qal = k => { const o = D.filter(x => hpAna(x.k) === k || x.k === k); return r2(o.reduce((s_, x) => s_ + x.son, 0)); };
  if (t === 'dsc') {
    const T = k => r2(D.reduce((s_, x) => s_ + (k === 'ilkD' ? Math.max(0, x.ilk) : k === 'ilkK' ? Math.max(0, -x.ilk) : k === 'sonD' ? Math.max(0, x.son) : k === 'sonK' ? Math.max(0, -x.son) : x[k]), 0));
    $('#page').innerHTML = `${firma}<h3 class="print-only">Dövriyyə-saldo cədvəli: ${fd(a)} — ${fd(b)}</h3><div class="tbl-wrap"><table class="t"><thead><tr><th rowspan="2">Hesab</th><th rowspan="2">Adı</th><th colspan="2" class="n">Dövrün əvvəlinə qalıq</th><th colspan="2" class="n">Dövriyyə</th><th colspan="2" class="n">Dövrün sonuna qalıq</th></tr>
      <tr><th class="n">Debet</th><th class="n">Kredit</th><th class="n">Debet</th><th class="n">Kredit</th><th class="n">Debet</th><th class="n">Kredit</th></tr></thead>
      <tbody>${D.map((x, i) => `<tr class="click" data-hk="${esc(x.k)}"><td class="nw"><b>${esc(x.k)}</b></td><td>${esc(hpAd(x.k))}</td><td class="n">${f(Math.max(0, x.ilk))}</td><td class="n">${f(Math.max(0, -x.ilk))}</td><td class="n">${f(x.d)}</td><td class="n">${f(x.kr)}</td><td class="n">${f(Math.max(0, x.son))}</td><td class="n">${f(Math.max(0, -x.son))}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td></td><td>Cəmi</td><td class="n">${fmt(T('ilkD'), 2)}</td><td class="n">${fmt(T('ilkK'), 2)}</td><td class="n">${fmt(T('d'), 2)}</td><td class="n">${fmt(T('kr'), 2)}</td><td class="n">${fmt(T('sonD'), 2)}</td><td class="n">${fmt(T('sonK'), 2)}</td></tr></tfoot></table></div>
      ${Math.abs(T('sonD') - T('sonK')) > 0.05 ? '<div class="banner b-red-bg" style="margin-top:10px">Debet və kredit qalıqları bərabər deyil — bu, proqram xətasıdır, bizə bildirin.</div>' : ''}
      ${Math.abs(qal('222')) > 0.05 ? `<div class="banner b-amber-bg" style="margin-top:10px"><b>222 — Yolda olan pul köçürmələri</b> hesabında ${fmt(qal('222'), 2)} ₼ qalıq var: bank çıxarışındakı ödənişlərlə qaimələrə bağlanmış ödənişlər tam üst-üstə düşmür (və ya qaimə ödənişlərində bank hesabı seçilməyib). Fərqi tapmaq üçün hesaba basın.</div>` : ''}
      <p class="muted" style="font-size:12.5px;margin-top:8px">Hesaba basın — həmin hesab üzrə bütün yazılışlar açılacaq. Yazılışlar proqramdakı sənədlərdən avtomatik qurulur: qaimələr, ödənişlər, bank, əmək haqqı, gömrük, aylıq satış, maya dəyəri və əsas vəsaitlər. Gəlir və xərc hesabları hər ilin əvvəlində 343 hesabına bağlanır.</p>`;
    $$('[data-hk]').forEach(tr => tr.onclick = () => hesabKart(tr.dataset.hk, Y, a, b));
  } else if (t === 'jur') {
    const L = Y.filter(e => e.t >= a && e.t <= b);
    $('#page').innerHTML = `${firma}<div class="tbl-wrap"><table class="t"><thead><tr><th>Tarix</th><th>Debet</th><th>Kredit</th><th class="n">Məbləğ</th><th>Məzmun</th><th>Mənbə</th></tr></thead>
      <tbody>${L.map(e => `<tr><td class="nw">${fd(e.t)}</td><td class="nw" title="${esc(hpAd(e.dt))}">${esc(e.dt)}</td><td class="nw" title="${esc(hpAd(e.kt))}">${esc(e.kt)}</td><td class="n">${fmt(e.m, 2)}</td><td>${esc(e.mz)}</td><td class="muted">${esc(e.mn)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>${L.length}</td><td></td><td></td><td class="n">${fmt(L.reduce((s_, e) => s_ + e.m, 0), 2)}</td><td></td><td></td></tr></tfoot></table></div>`;
  } else if (t === 'bal') {
    // balans b tarixinə: P&L hesabları bu ilin nəticəsi kimi 341-də göstərilir
    const B = dsc(Y, b.slice(0, 4) + '-01-01', b), v = k => r2(B.filter(x => hpAna(x.k) === k).reduce((s_, x) => s_ + x.son, 0));
    const netIl = -r2(B.filter(x => hpNetice(x.k)).reduce((s_, x) => s_ + x.son, 0));
    const s1 = [['Qeyri-maddi aktivlər', v('101') + v('102')], ['Torpaq, tikili və avadanlıqlar', v('111') + v('112')]];
    const s2 = [['Ehtiyatlar (mallar)', v('205')], ['Qısamüddətli debitor borcları', Math.max(0, v('211')) + Math.max(0, v('531')) - 0], ['Əvəzləşdirilən ƏDV', v('241')], ['Pul vəsaitləri (kassa, bank)', v('221') + v('223') + v('222')]];
    const k1 = [['Nizamnamə kapitalı', -v('301')], ['Bölüşdürülməmiş mənfəət (ödənilməmiş zərər)', -v('343') - v('341') + netIl]];
    const o2 = [['Qısamüddətli bank kreditləri', -v('501')], ['Vergi öhdəlikləri', -v('521')], ['Sosial sığorta öhdəlikləri', -v('522')], ['Malsatan və podratçılara kreditor borcları', Math.max(0, -v('531')) + Math.max(0, -v('211'))],
      ['Əmək haqqı üzrə borclar', -v('533')], ['Digər kreditor borcları', -v('545')]];
    // 211 və 531-in əks qalıqları (avanslar) müvafiq tərəfə köçürülür
    s2[1][1] = Math.max(0, v('211')) + Math.max(0, v('531')); 
    const cem = l => r2(l.reduce((s_, x) => s_ + x[1], 0)), aktiv = r2(cem(s1) + cem(s2)), passiv = r2(cem(k1) + cem(o2));
    const tbl = (bas, l, son) => `<tr class="b"><td colspan="2"><b>${bas}</b></td></tr>${l.filter(x => Math.abs(x[1]) > 0.004).map(x => `<tr><td style="padding-left:22px">${x[0]}</td><td class="n">${fmt(x[1], 2)}</td></tr>`).join('')}<tr><td><b>${son}</b></td><td class="n"><b>${fmt(cem(l), 2)}</b></td></tr>`;
    $('#page').innerHTML = `${firma}<h3 style="margin:0 0 10px">Maliyyə vəziyyəti haqqında hesabat (balans) — ${fd(b)} tarixinə</h3>
      <div class="tbl-wrap" style="max-width:760px"><table class="t" data-flt="0"><thead><tr><th>Maddə</th><th class="n">Məbləğ, ₼</th></tr></thead><tbody>
      ${tbl('Uzunmüddətli aktivlər', s1, 'Cəmi uzunmüddətli aktivlər')}${tbl('Qısamüddətli aktivlər', s2, 'Cəmi qısamüddətli aktivlər')}<tr class="b"><td><b>CƏMİ AKTİVLƏR</b></td><td class="n"><b>${fmt(aktiv, 2)}</b></td></tr>
      ${tbl('Kapital', k1, 'Cəmi kapital')}${tbl('Qısamüddətli öhdəliklər', o2, 'Cəmi öhdəliklər')}<tr class="b"><td><b>CƏMİ KAPİTAL VƏ ÖHDƏLİKLƏR</b></td><td class="n"><b>${fmt(passiv, 2)}</b></td></tr></tbody></table></div>
      ${v('221') < -0.05 ? `<div class="banner b-amber-bg" style="margin-top:10px"><b>Kassa qalığı mənfidir (${fmt(v('221'), 2)} ₼).</b> Bankda "Kassadan mədaxil" kimi qeyd olunan məbləğlərin kassaya haradan daxil olduğu (satış, təsisçi vəsaiti və s.) proqramda yoxdur. Kassa əməliyyatlarını "Bank və kassa" bölməsində yazın və ya bankdakı bu əməliyyatların kateqoriyasını düzəldin (məs. təsisçinin qoyduğu vəsait — "Təsisçi").</div>` : ''}
      ${Math.abs(v('222')) > 0.05 ? `<div class="banner b-amber-bg" style="margin-top:10px"><b>Yolda olan pul köçürmələri (222): ${fmt(v('222'), 2)} ₼.</b> Qaimələrə yazılmış ödənişlər bank çıxarışı ilə tam üst-üstə düşmür — çıxarış bütün dövrü əhatə etmir və ya qaimə ödənişlərində bank hesabı seçilməyib. Dövriyyə-saldo cədvəlində 222 hesabına basıb fərqə baxın.</div>` : ''}
      ${Math.abs(aktiv - passiv) > 0.05 ? `<div class="banner b-red-bg" style="margin-top:10px">Aktivlər və passivlər arasında ${fmt(aktiv - passiv, 2)} ₼ fərq var. Yolda olan pul köçürmələri (222) və ilkin qalıqları yoxlayın.</div>` : ''}
      <p class="muted" style="font-size:12.5px;margin-top:8px">Nizamnamə kapitalını və proqrama başlamazdan əvvəlki qalıqları (məsələn, əsas vəsaitlər, kreditlər) "Əl ilə yazılışlar" bölməsindən daxil edin. Cari ilin mənfəət vergisi də əl ilə yazılır (Dt 901 — Kt 521).</p>`;
  } else if (t === 'mz') {
    const v = k => r2(D.filter(x => hpAna(x.k) === k).reduce((s_, x) => s_ + x.d - x.kr, 0)), sat = -v('601'), maya = v('701'), umumi = r2(sat - maya), sair = -v('611'), inz = v('721'), sx = v('731'), mal = v('751'), vqm = r2(umumi + sair - inz - sx - mal), vg = v('901');
    const R = [['Satışdan gəlir', sat, 1], ['Satışın maya dəyəri', -maya], ['Ümumi mənfəət (zərər)', umumi, 1], ['Sair əməliyyat gəlirləri', sair], ['İnzibati xərclər', -inz], ['Sair əməliyyat xərcləri', -sx], ['Maliyyə xərcləri', -mal], ['Vergiqoyulmadan əvvəl mənfəət (zərər)', vqm, 1], ['Mənfəət vergisi', -vg], ['Hesabat dövründə xalis mənfəət (zərər)', r2(vqm - vg), 1]];
    $('#page').innerHTML = `${firma}<h3 style="margin:0 0 10px">Mənfəət və zərər haqqında hesabat — ${fd(a)} — ${fd(b)}</h3><div class="tbl-wrap" style="max-width:760px"><table class="t" data-flt="0"><thead><tr><th>Maddə</th><th class="n">Məbləğ, ₼</th></tr></thead>
      <tbody>${R.map(([ad, m, bold]) => `<tr><td>${bold ? `<b>${ad}</b>` : `<span style="padding-left:16px">${ad}</span>`}</td><td class="n">${bold ? `<b class="${m < 0 ? 'neg' : ''}">${fmt(m, 2)}</b>` : fmt(m, 2)}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted" style="font-size:12.5px;margin-top:8px">İnzibati xərclərə əmək haqqı və sosial ayırmalar, xidmət qaimələri və amortizasiya daxildir. Mənfəət vergisi "Əl ilə yazılışlar"dan daxil edilir.</p>`;
  } else {
    const MX = (await MXDB.hamisi()).sort((p, q_) => p.t < q_.t ? -1 : 1), w = canWrite();
    $('#page').innerHTML = `${w ? `<button class="btn primary" id="mxyeni" style="margin-bottom:12px">${ico('plus')}Yeni yazılış</button>` : ''}
      ${MX.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Tarix</th><th>Debet</th><th>Kredit</th><th class="n">Məbləğ</th><th>Məzmun</th></tr></thead><tbody>${MX.map((x, i) => `<tr class="click" data-mx="${i}"><td>${fd(x.t)}</td><td title="${esc(hpAd(x.dt))}">${esc(x.dt)}</td><td title="${esc(hpAd(x.kt))}">${esc(x.kt)}</td><td class="n">${fmt(x.m, 2)}</td><td>${esc(x.mz || '')}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="card empty">Əl ilə yazılış yoxdur. Burada nizamnamə kapitalını, proqramdan əvvəlki qalıqları, mənfəət vergisini və digər düzəlişləri daxil edə bilərsiniz.</div>'}`;
    if ($('#mxyeni')) $('#mxyeni').onclick = () => mxForm(null);
    $$('[data-mx]').forEach(tr => tr.onclick = () => mxForm(MX[+tr.dataset.mx]));
  }
}
function hesabKart(k, Y, a, b) {
  const L = Y.filter(e => (e.dt === k || e.kt === k) && e.t <= b), ilk = r2(L.filter(e => e.t < a).reduce((s_, e) => s_ + (e.dt === k ? e.m : -e.m), 0));
  let q0 = hpNetice(k) ? 0 : ilk; const R = L.filter(e => e.t >= a).map(e => { q0 = r2(q0 + (e.dt === k ? e.m : -e.m)); return { ...e, q: q0 }; });
  modal(`${esc(k)} — ${esc(hpAd(k))}`, `<div class="muted" style="margin-bottom:8px">${fd(a)} — ${fd(b)} · əvvələ qalıq: <b>${fmt(hpNetice(k) ? 0 : ilk, 2)}</b></div>
    <div class="tbl-wrap" style="max-height:60vh;overflow:auto"><table class="t"><thead><tr><th>Tarix</th><th>Müxabir hesab</th><th>Məzmun</th><th class="n">Debet</th><th class="n">Kredit</th><th class="n">Qalıq</th></tr></thead>
    <tbody>${R.map(e => `<tr><td class="nw">${fd(e.t)}</td><td class="nw">${esc(e.dt === k ? e.kt : e.dt)}</td><td>${esc(e.mz)}</td><td class="n">${e.dt === k ? fmt(e.m, 2) : ''}</td><td class="n">${e.kt === k ? fmt(e.m, 2) : ''}</td><td class="n">${fmt(e.q, 2)}</td></tr>`).join('')}</tbody></table></div>`,
    `${canWrite() && Math.abs(q0) > 0.004 && !hpNetice(k) ? `<button class="btn" id="hkbag" style="margin-right:auto">Qalığı bağla (${fmt(Math.abs(q0), 2)})</button>` : ''}<button class="btn" data-close>Bağla</button>`, true);
  if ($('#hkbag')) $('#hkbag').onclick = () => mxForm(null, { t: b, m: Math.abs(q0), dt: q0 > 0 ? '545' : k, kt: q0 > 0 ? k : '545', mz: `${k} — ${hpAd(k)} hesabının qalığının bağlanması` });
}
function mxForm(x, ilk) {
  const w = canWrite(), o = x || ilk || { t: today() }, kodlar = hpKodlar();
  const sec = (n, v) => `<select class="in" name="${n}">${kodlar.map(k => `<option value="${k}" ${v === k ? 'selected' : ''}>${k} — ${esc(hpAd(k))}</option>`).join('')}</select>`;
  const m = modal(x ? 'Yazılış' : 'Yeni yazılış', `<form id="mxf"><div class="row2"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${esc(o.t)}" required></div>
      <div class="field"><label class="f">Məbləğ, ₼</label><input class="in" type="number" step="0.01" min="0.01" name="m" value="${esc(o.m || '')}" required></div></div>
    <div class="field"><label class="f">Debet</label>${sec('dt', o.dt || '343')}</div><div class="field"><label class="f">Kredit</label>${sec('kt', o.kt || '301')}</div>
    <div class="field"><label class="f">Məzmun</label><input class="in" name="mz" value="${esc(o.mz || '')}" placeholder="məs. Nizamnamə kapitalı formalaşdırılıb"></div></form>
    <p class="muted" style="font-size:12.5px">Nümunələr: nizamnamə kapitalı — Dt 223 Kt 301; mənfəət vergisi — Dt 901 Kt 521; proqramdan əvvəlki bank krediti — Dt 343 Kt 501.</p>`,
    `${x && w ? '<button class="btn danger" id="mxsil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Bağla</button>${w ? '<button class="btn primary" id="mxok">Yadda saxla</button>' : ''}`);
  const f = $('#mxf', m);
  if ($('#mxok', m)) $('#mxok', m).onclick = async () => { if (!f.reportValidity()) return; if (f.dt.value === f.kt.value) return toast('Debet və kredit eyni hesab ola bilməz');
    try { await MXDB.yaz(x ? x.id : Date.now(), { t: f.t.value, dt: f.dt.value, kt: f.kt.value, m: r2(f.m.value), mz: f.mz.value.trim() }); closeModal(); toast(ilk ? 'Yazılış verildi — qalıq bağlandı' : 'Yadda saxlanıldı'); route(); } catch (e) { fail(e); } };
  if ($('#mxsil', m)) $('#mxsil', m).onclick = async () => { if (!await tesdiq('Bu yazılış silinsin?')) return; try { await MXDB.sil(x.id); closeModal(); route(); } catch (e) { fail(e); } };
}
async function xeberdarliqlar() {
  const [qm, akt, isci, eh, bh, A] = await Promise.all([all(() => sb.from('v_qaimeler').select('istiqamet,tarix,qaliq,voen,kontragent').order('id')),
    all(() => sb.from('alis_aktlari').select('mebleg,odenilib,tarix').order('id')), all(() => sb.from('emekdaslar').select('id,cixis').order('id')),
    all(() => sb.from('emek_haqqi').select('ay').eq('ay', ayBasi(today())).order('id')), bankHesablari(), ayarlar()]);
  const sd = await all(() => sb.from('qaimeler').select('id').eq('status_bax', false).order('id')).catch(() => []);
  const X = [], gun = t => Math.round((new Date(today() + 'T00:00:00') - new Date(t + 'T00:00:00')) / 864e5), sum = l => l.reduce((s, x) => s + num(x.qaliq), 0);
  const k30 = qm.filter(x => x.istiqamet === 'gelen' && num(x.qaliq) > 0.005 && gun(x.tarix) > 30), d30 = qm.filter(x => x.istiqamet === 'geden' && num(x.qaliq) > 0.005 && gun(x.tarix) > 30);
  if (sd.length) X.push(['xeta', `${sd.length} qaimənin statusu e-taxes-də dəyişib`, 'baxın', '#/qaime']);
  const gz = Object.keys(A).filter(k => k.startsWith('gozl:')).map(k => { try { return JSON.parse(A[k]); } catch (_) { return null; } }).filter(Boolean); S.gozlSay = gz.length;
  if (gz.length) X.push(['diqqet', `${gz.length} ödəniş bankda sahibkarın təsdiqini gözləyir`, man(gz.reduce((t, g) => t + (g.setir || []).reduce((u, x) => u + num(x.mebleg), 0), 0)), '#/odenis?t=gozl']);
  { const VT = vtOhdelikler(A, isci.filter(x => !x.cixis || x.cixis > today()).length).filter(o => !A[vtAcar(o)]);
    const gec = VT.filter(o => o.son < today()), yax = VT.filter(o => o.son >= today() && gunFerq(o.son) <= 7);
    if (gec.length) X.push(['xeta', `${gec.length} vergi öhdəliyinin son tarixi keçib (təqdim edildi kimi qeyd olunmayıb)`, '', '#/vteqvim']);
    if (yax.length) X.push(['diqqet', `Yaxın 7 gündə ${yax.length} vergi öhdəliyinin son tarixidir: ${yax.slice(0, 2).map(o => o.qisa + ' — ' + fd(o.son)).join(', ')}${yax.length > 2 ? '…' : ''}`, '', '#/vteqvim']); }
  if (k30.length) X.push(['xeta', `${k30.length} gələn qaimə 30 gündən çoxdur ödənilməyib`, man(sum(k30)), '#/qaime?ist=gelen']);
  if (d30.length) X.push(['diqqet', `${d30.length} gedən qaimə üzrə alıcılar 30 gündən çoxdur ödəməyib`, man(sum(d30)), '#/hesab?r=yaslanma']);
  const vs = qm.filter(x => !x.voen); if (vs.length) X.push(['diqqet', `${vs.length} qaimədə VÖEN yoxdur`, '', '#/qaime']);
  const aa = akt.filter(x => num(x.mebleg) - num(x.odenilib) > 0.005); if (aa.length) X.push(['diqqet', `${aa.length} alış aktı ödənilməyib`, man(aa.reduce((s, x) => s + num(x.mebleg) - num(x.odenilib), 0)), '#/akt']);
  const aktivIsci = isci.filter(x => !x.cixis || x.cixis >= ayBasi(today()));
  if (aktivIsci.length && !eh.length) X.push(['diqqet', `${ayAdi(today())} üçün əmək haqqı hesablanmayıb`, `${aktivIsci.length} əməkdaş`, '#/emek']);
  vergiMuddetleri(A, aktivIsci.length).forEach(([t, son, h]) => { const g = Math.round((new Date(son + 'T00:00:00') - new Date(today() + 'T00:00:00')) / 864e5);
    if (g >= 0 && g <= 20) X.push([g <= 3 ? 'diqqet' : 'melumat', `${t} — son gün ${fd(son)}`, g ? `${g} gün qalıb` : 'bu gün', h]); });
  if (!sadeMi(A) && !bh.some(h => h.edv_depozit)) X.push(['melumat', 'ƏDV depozit hesabı qeyd olunmayıb', '', '#/depozit']);
  if (!bh.length) X.push(['melumat', 'Bank hesabı əlavə olunmayıb', '', '#/bank']);
  if (!A.firma_voen) X.push(['diqqet', 'Şirkətin VÖEN-i və rekvizitləri doldurulmayıb', '', '#/ayarlar']);
  if (S.qalan <= 7) X.push([S.qalan < 0 ? 'xeta' : 'diqqet', S.qalan < 0 ? 'Abunə müddəti bitib' : `Abunənin bitməsinə ${S.qalan} gün qalıb`, fd(S.magaza.abune_bitir), '#/ayarlar']);
  return X;
}
const xeberSiyahi = X => X.length ? `<div class="xeber">${X.map(([n, t, v, h]) => `<a href="${h}" class="xb ${n}"><i></i><span>${esc(t)}</span><b>${esc(v)}</b></a>`).join('')}</div>` : '<div class="empty muted" style="padding:20px">Xəbərdarlıq yoxdur 👍</div>';
async function pageXeber() {
  shell('xeber', 'Xəbərdarlıqlar', '', '');
  const X = await xeberdarliqlar(); S.xeber = { m: S.magaza.id, n: X.length };
  $('.topbar .sub').textContent = X.length ? `${X.length} xəbərdarlıq` : '';
  $('#page').innerHTML = `<div class="card" style="padding:0">${xeberSiyahi(X)}</div>`;
}

/* ---------- Mühasibat firmasının Excel ehtiyat nüsxəsi ---------- */
async function muhExcel() {
  const [qm, od, gm, bh, be, ek, eh, ak, ko] = await Promise.all(['v_qaimeler', 'v_qaime_odenisleri', 'gomruk', 'bank_hesablari', 'bank_emeliyyatlari', 'emekdaslar', 'emek_haqqi', 'alis_aktlari', 'kontragentler']
    .map(t => all(() => sb.from(t).select('*').order('id'))));
  const sh = (ad, l, cols) => ({ ad, rows: [cols.map(c => c[1]), ...l.map(x => cols.map(c => x[c[0]] == null ? '' : x[c[0]]))] });
  xlsxEndir(`${firmaAdi()} ${today()}`, [
    sh('Qaimələr', qm, [['istiqamet', 'İstiqamət'], ['tarix', 'Tarix'], ['seriya', 'Seriya'], ['nomre', 'Nömrə'], ['voen', 'VÖEN'], ['kontragent', 'Kontragent'], ['esas', 'Əsas'], ['edv', 'ƏDV'], ['edvsiz', 'ƏDV-siz'], ['cem', 'Cəm'], ['odenilib', 'Ödənilib'], ['qaliq', 'Qalıq'], ['status', 'Status']]),
    sh('Ödənişlər', od, [['tarix', 'Tarix'], ['istiqamet', 'İstiqamət'], ['voen', 'VÖEN'], ['kontragent', 'Kontragent'], ['seriya', 'Seriya'], ['nomre', 'Nömrə'], ['mebleg', 'Məbləğ'], ['edv', 'ƏDV'], ['qeyd', 'Qeyd']]),
    sh('Gömrük', gm, [['nov', 'Növ'], ['tarix', 'Tarix'], ['beyanname', 'Bəyannamə'], ['terefdas', 'Tərəfdaş'], ['olke', 'Ölkə'], ['valyuta', 'Valyuta'], ['mebleg_valyuta', 'Valyuta ilə'], ['mezenne', 'Məzənnə'], ['gomruk_deyeri', 'Gömrük dəyəri'], ['rusum', 'Rüsum'], ['edv', 'ƏDV'], ['diger', 'Digər']]),
    sh('Bank hesabları', bh, [['bank', 'Bank'], ['hesab_no', 'Hesab'], ['valyuta', 'Valyuta'], ['ilkin_qaliq', 'İlkin qalıq'], ['edv_depozit', 'ƏDV depozit']]),
    sh('Bank əməliyyatları', be, [['tarix', 'Tarix'], ['nov', 'Növ'], ['mebleg', 'Məbləğ'], ['kateqoriya', 'Kateqoriya'], ['voen', 'VÖEN'], ['kontragent', 'Kontragent'], ['teyinat', 'Təyinat']]),
    sh('Əməkdaşlar', ek, [['ad', 'Ad'], ['fin', 'FİN'], ['vezife', 'Vəzifə'], ['maas', 'Maaş'], ['ise_qebul', 'İşə qəbul'], ['cixis', 'Çıxış']]),
    sh('Əmək haqqı', eh, [['ay', 'Ay'], ['emekdas_id', 'Əməkdaş №'], ['hesablanan', 'Hesablanan'], ['gelir_vergisi', 'Gəlir vergisi'], ['dsmf_isci', 'DSMF işçi'], ['issizlik_isci', 'İşsizlik işçi'], ['tibbi_isci', 'Tibbi işçi'], ['dsmf_isveren', 'DSMF işəgötürən'], ['issizlik_isveren', 'İşsizlik işəgötürən'], ['tibbi_isveren', 'Tibbi işəgötürən']]),
    sh('Alış aktları', ak, [['tarix', 'Tarix'], ['seriya', 'Seriya'], ['nomre', 'Nömrə'], ['satici', 'Satıcı'], ['fin', 'FİN'], ['mal', 'Mal'], ['mebleg', 'Məbləğ'], ['odenilib', 'Ödənilib']]),
    sh('Kontragentlər', ko, [['voen', 'VÖEN'], ['ad', 'Ad'], ['unvan', 'Ünvan'], ['telefon', 'Telefon'], ['hesab', 'Hesab']])]);
}

/* =====================================================================
   MÜŞTƏRİLƏR
   ===================================================================== */
async function pageMusteriler(params) {
  const fil = params.get('f') || 'borclu';
  shell('musteriler', 'Müştərilər', '', `<input class="in search" id="axtar" placeholder="Axtar: ad, telefon, ünvan">
    <div class="seg" id="fil">${[['borclu','Borclular'],['gecikenler','Gecikənlər'],['hamisi','Hamısı']].map(([k, t]) => `<button data-f="${k}" class="${fil === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    ${canWrite() ? `<button class="btn" id="idx">${ico('up')}İdxal</button><button class="btn primary" id="yeni">${ico('plus')}Yeni müştəri</button>` : ''}
    <button class="btn" onclick="window.print()">${ico('print')}Çap</button>`);
  $$('#fil button').forEach(b => b.onclick = () => location.hash = '#/musteriler?f=' + b.dataset.f);
  if ($('#yeni')) $('#yeni').onclick = () => yeniMusteri();
  if ($('#idx')) $('#idx').onclick = () => musteriIdxal();
  const rows = S.cache.musAll || (S.cache.musAll = await all(() => sb.from('v_musteriler').select('*').order('id')));
  const draw = () => {
    const s = ($('#axtar').value || '').toLocaleLowerCase('az');
    let list = rows;
    if (fil === 'borclu') list = list.filter(r => num(r.qaliq) > 0);
    if (fil === 'gecikenler') list = list.filter(r => num(r.qaliq) > 0 && r.gecikme_gun > 0);
    if (s) list = list.filter(r => [r.ad, r.telefon, r.unvan].join(' ').toLocaleLowerCase('az').includes(s));
    list = list.slice().sort((a, b) => fil === 'hamisi' ? a.id - b.id : (num(b.gecikme_gun) - num(a.gecikme_gun)) || (num(b.qaliq) - num(a.qaliq)));
    const sum = k => list.reduce((a, r) => a + num(r[k]), 0);
    $('.topbar .sub').textContent = `${list.length} müştəri · qalıq borc ${man(sum('qaliq'))}`;
    $('#page').innerHTML = list.length ? `<div class="tbl-wrap"><table class="t">
      <thead><tr><th>Müştəri</th><th class="hide-m">Ünvan</th><th class="n hide-m">Satış</th><th class="n hide-m">Cəm</th><th class="n hide-m">Verilən</th><th class="n">Qalıq</th><th class="hide-m">Son ödəniş/alış</th><th>Vəziyyət</th></tr></thead>
      <tbody>${list.map(r => `<tr class="click" data-m="${r.id}"><td><div class="cell-main">${esc(r.ad)}</div><div class="cell-sub">${esc(r.telefon || '')}</div></td>
        <td class="hide-m">${esc(r.unvan || '')}</td><td class="n hide-m">${r.satis_sayi}</td><td class="n hide-m">${fmt(r.cem)}</td><td class="n hide-m">${fmt(r.verilen)}</td>
        <td class="n"><b>${fmt(r.qaliq)}</b></td><td class="hide-m">${fd(r.son_tarix)}</td><td>${statusBadge(r)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>${list.length} müştəri</td><td class="hide-m"></td><td class="n hide-m">${fmt(sum('satis_sayi'))}</td><td class="n hide-m">${fmt(sum('cem'))}</td><td class="n hide-m">${fmt(sum('verilen'))}</td><td class="n">${fmt(sum('qaliq'))}</td><td class="hide-m"></td><td></td></tr></tfoot>
      </table></div>` : '<div class="card empty">Müştəri tapılmadı</div>';
    $$('[data-m]').forEach(tr => tr.onclick = () => location.hash = '#/musteri/' + tr.dataset.m);
  };
  $('#axtar').oninput = draw;
  draw();
}

async function yeniMusteri() {
  const mus = S.cache.musAll || await all(() => sb.from('v_musteriler').select('id,ad,telefon,unvan').order('id'));
  const m = modal('Yeni müştəri', `<form id="nm">
    <div class="field"><label class="f">Ad Soyad</label><input class="in" name="ad" required autocomplete="off"></div>
    <div class="row2"><div class="field"><label class="f">Telefon</label><input class="in" name="tel" inputmode="tel" placeholder="050 000 00 00"></div>
    <div class="field"><label class="f">Ünvan</label><input class="in" name="un"></div></div>
    <div class="field"><label class="f">Qeyd (istəyə bağlı)</label><input class="in" name="q" placeholder="məs. iş yeri, zamin, şəxsiyyət vəsiqəsi"></div>
    <div id="eyni" class="muted" style="font-size:13px"></div></form>`,
    `<button class="btn" data-close>Ləğv et</button><button class="btn" id="oksatis">Yadda saxla və satış et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#nm', m);
  const reqemler = t => String(t || '').replace(/\D/g, '').slice(-9);
  const yoxla = () => {
    const ad = azLow(f.ad.value), tel = reqemler(f.tel.value);
    const ox = mus.filter(x => (ad.length > 3 && azLow(x.ad) === ad) || (tel.length >= 7 && reqemler(x.telefon) === tel)).slice(0, 3);
    $('#eyni', m).innerHTML = ox.length ? `<span class="neg">Diqqət: oxşar müştəri artıq var —</span> ${ox.map(x => `<a href="#/musteri/${x.id}">${esc(x.ad)}${x.telefon ? ' (' + esc(x.telefon) + ')' : ''}</a>`).join(', ')}` : '';
  };
  f.ad.oninput = yoxla; f.tel.oninput = yoxla;
  setTimeout(() => f.ad.focus(), 50);
  const yaz = async sonra => {
    if (!f.reportValidity()) return;
    $$('.mf .btn', m).forEach(b => b.disabled = true);
    try {
      const nm = await q(sb.from('musteriler').insert({ ad: f.ad.value.trim(), telefon: f.tel.value.trim() || null, unvan: f.un.value.trim() || null, qeyd: f.q.value.trim() || null }).select().single());
      S.cache = {}; closeModal(); toast('Müştəri əlavə olundu: ' + nm.ad);
      location.hash = '#/musteri/' + nm.id;
      if (sonra) setTimeout(() => yeniSatis(nm.id), 400);
    } catch (er) { fail(er); $$('.mf .btn', m).forEach(b => b.disabled = false); }
  };
  $('#ok', m).onclick = () => yaz(false);
  $('#oksatis', m).onclick = () => yaz(true);
  f.onsubmit = e => { e.preventDefault(); yaz(false); };
}

async function pageMusteri(id) {
  id = +id;
  shell('musteriler', 'Müştəri', '', '');
  const [m, sales] = await Promise.all([
    q(sb.from('v_musteriler').select('*').eq('id', id).single()),
    q(sb.from('v_satislar').select('*').eq('musteri_id', id).order('tarix').order('id')),
  ]);
  const pays = sales.length ? await q(sb.from('satis_odenisleri').select('*').in('satis_id', sales.map(s => s.id)).order('tarix').order('id')) : [];
  const cers = sales.length ? await q(sb.from('satis_cerimeleri').select('*').in('satis_id', sales.map(s => s.id)).order('tarix')) : [];
  const w = canWrite();
  $('.topbar').innerHTML = `<div><h2>${esc(m.ad)}</h2><div class="sub">${esc(m.unvan || '')}${m.telefon ? ' · ' + esc(m.telefon) : ''}</div></div>
    <div class="tools"><a class="btn" href="#/musteriler">← Siyahı</a>${w ? `${num(m.qaliq) > 0 ? `<button class="btn green" id="odal">${ico('cash')}Ödəniş al</button>` : ''}<button class="btn" id="ed">Məlumatı düzəlt</button><button class="btn primary" id="yeni">${ico('plus')}Yeni satış</button>` : ''}
    <button class="btn" onclick="window.print()">${ico('print')}Çap / PDF</button></div>`;
  const satNo = Object.fromEntries(sales.map(s => [s.id, s.satis_no]));
  // hesab çıxarışı: satışlar (+) və ödənişlər (−) tarix sırası ilə
  const hereket = [];
  sales.forEach(s => { hereket.push({ t: s.tarix, k: 0, ad: `Satış ${s.satis_no}${s.mal ? ' — ' + s.mal : ''}`, borc: num(s.deyer) });
    if (num(s.ilkin) > 0) hereket.push({ t: s.tarix, k: 1, ad: `İlkin ödəniş (${s.satis_no})`, od: num(s.ilkin) }); });
  cers.forEach(c => hereket.push({ t: c.tarix, k: 1.5, ad: `Gecikmə cəriməsi (${satNo[c.satis_id]})`, borc: num(c.mebleg) }));
  pays.forEach(p => hereket.push({ t: p.tarix, k: 2, ad: `Ödəniş (${satNo[p.satis_id]})${p.texmini ? ' · təxmini tarix' : ''}${p.qeyd ? ' — ' + p.qeyd : ''}`, od: num(p.mebleg) }));
  hereket.sort((a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : a.k - b.k);
  let bal = 0;
  $('#page').innerHTML = `
    <div class="grid kpis">
      <div class="card kpi"><div class="lbl">Cəm alış</div><div class="val">${man(m.cem)}</div><div class="cmp">${m.satis_sayi} satış</div></div>
      <div class="card kpi"><div class="lbl">Verilən pul</div><div class="val">${man(m.verilen)}</div></div>
      <div class="card kpi"><div class="lbl">Qalıq borc</div><div class="val ${num(m.qaliq) > 0 ? 'neg' : 'pos'}">${man(m.qaliq)}</div></div>
      <div class="card kpi"><div class="lbl">Vəziyyət</div><div class="val" style="font-size:16px;margin-top:10px">${statusBadge(m) || '—'}</div><div class="cmp">Son ödəniş/alış: ${fd(m.son_tarix) || '—'}</div></div>
    </div>
    <h3 style="margin:22px 0 10px">Satışlar</h3>
    <div class="tbl-wrap"><table class="t"><thead><tr><th>№</th><th>Tarix</th><th>Mal</th><th class="n">Dəyəri</th><th class="n hide-m">İlkin</th><th class="n hide-m">Ödənilən</th><th class="n">Qalıq</th><th></th></tr></thead>
      <tbody>${sales.map(s => `<tr class="click" data-s="${s.id}"><td class="muted">${esc(s.satis_no)}</td><td>${fd(s.tarix)}</td><td>${esc(s.mal || '')}</td><td class="n">${fmt(s.deyer)}</td><td class="n hide-m">${fmt(s.ilkin)}</td><td class="n hide-m">${fmt(s.odenilen)}</td><td class="n">${num(s.qaliq) > 0 ? `<b>${fmt(s.qaliq)}</b>` : '<span class="badge b-green">Bağlanıb</span>'}</td>
        <td class="n no-print" style="white-space:nowrap">${w ? `<button class="btn sm" data-sd="${s.id}" title="Satışı düzəlt">✎ Düzəlt</button> ` : ''}<a class="btn sm" href="#/cek/${s.id}" data-stop="1" title="Çek">${ico('print')}</a></td></tr>`).join('')}</tbody></table></div>
    <h3 style="margin:22px 0 10px">Hesab çıxarışı</h3>
    <div class="tbl-wrap"><table class="t"><thead><tr><th>Tarix</th><th>Əməliyyat</th><th class="n">Borc</th><th class="n">Ödənilib</th><th class="n">Qalıq</th></tr></thead>
      <tbody>${hereket.map(h => { bal += (h.borc || 0) - (h.od || 0); return `<tr><td>${fd(h.t)}</td><td>${esc(h.ad)}</td><td class="n">${h.borc ? fmt(h.borc) : ''}</td><td class="n">${h.od ? fmt(h.od) : ''}</td><td class="n"><b>${fmt(bal)}</b></td></tr>`; }).join('')}</tbody></table></div>`;
  $$('[data-s]').forEach(tr => tr.onclick = e => { if (e.target.closest('[data-sd],[data-stop]')) return; satisModal(+tr.dataset.s); });
  $$('[data-sd]').forEach(b => b.onclick = async e => {
    e.stopPropagation();
    try {
      const s = sales.find(x => x.id === +b.dataset.sd);
      const qr = await q(sb.from('v_qrafik').select('ayliq,ilk_odenis,maya').eq('id', s.id).maybeSingle());
      satisDuzelt(Object.assign({}, s, { ayliq: qr && qr.ayliq, ilk_odenis: qr && qr.ilk_odenis, maya: qr && qr.maya }), true);
    } catch (er) { fail(er); }
  });
  if ($('#yeni')) $('#yeni').onclick = () => { location.hash = '#/sat?m=' + id; };
  if ($('#odal')) $('#odal').onclick = () => odenisAl(m, sales);
  if ($('#ed')) $('#ed').onclick = () => {
    const md = modal('Müştəri məlumatı', `<form id="mf"><div class="field"><label class="f">Ad Soyad</label><input class="in" name="ad" value="${esc(m.ad)}" required></div>
      <div class="row2"><div class="field"><label class="f">Ünvan</label><input class="in" name="un" value="${esc(m.unvan || '')}"></div>
      <div class="field"><label class="f">Telefon</label><input class="in" name="tel" value="${esc(m.telefon || '')}"></div></div>
      <div class="field"><label class="f">Qeyd</label><input class="in" name="q" value="${esc(m.qeyd || '')}"></div></form>`,
      `<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
    $('#ok', md).onclick = async () => {
      const f = $('#mf', md); if (!f.reportValidity()) return;
      try { await q(sb.from('musteriler').update({ ad: f.ad.value.trim(), unvan: f.un.value.trim() || null, telefon: f.tel.value.trim() || null, qeyd: f.q.value.trim() || null }).eq('id', id)); toast('Yeniləndi'); refresh(); }
      catch (er) { fail(er); }
    };
  };
}

/* ---------- Müştəridən ödəniş al (bir və ya bir neçə satışa) ---------- */
function odenisAl(m, sales) {
  const acik = sales.filter(s => num(s.qaliq) > 0.001).sort((a, b) => a.tarix < b.tarix ? -1 : a.tarix > b.tarix ? 1 : a.id - b.id);
  const cem = acik.reduce((a, s) => a + num(s.qaliq), 0);
  if (!acik.length) return toast('Açıq borc yoxdur');
  const md = modal(`Ödəniş al — ${esc(m.ad)}`, `<form id="oa">
    <div class="info" style="margin-bottom:14px"><div><span>Qalıq borc</span><b class="neg">${man(cem)}</b></div><div><span>Açıq satış</span><b>${acik.length}</b></div></div>
    ${acik.length > 1 ? `<div class="field"><label class="f">Hansı satışa</label><select class="in" name="s">
      <option value="auto">Avtomatik — əvvəl köhnə borc bağlansın</option>
      ${acik.map(s => `<option value="${s.id}">${esc(s.satis_no)} · ${fd(s.tarix)} · ${esc(s.mal || '')} — qalıq ${fmt(s.qaliq)}</option>`).join('')}</select></div>`
      : `<p class="muted" style="margin-top:0">Satış: <b>${esc(acik[0].satis_no)}</b> · ${fd(acik[0].tarix)} · ${esc(acik[0].mal || '')}</p>`}
    <div class="row2"><div class="field"><label class="f">Məbləğ</label><input class="in" type="number" step="0.01" min="0.01" name="mb" required autofocus>
      <div style="margin-top:6px"><button type="button" class="btn sm" id="tam">Hamısı: ${fmt(cem)}</button></div></div>
    <div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${today()}" required></div></div>
    <div class="field"><label class="f">Ödəniş üsulu</label><div class="seg" id="ou"><button type="button" data-u="Nağd" class="on">Nağd</button><button type="button" data-u="POS">POS (kart)</button></div></div>
    <div class="field"><label class="f">Qeyd (istəyə bağlı)</label><input class="in" name="q"></div>
    <div class="muted" id="bolgu" style="font-size:13px"></div></form>`,
    `<button class="btn" data-close>Ləğv et</button><button class="btn green" id="ok">Ödənişi yaz</button>`);
  const f = $('#oa', md);
  let usul = 'Nağd';
  $$('#ou button', md).forEach(b => b.onclick = () => { usul = b.dataset.u; $$('#ou button', md).forEach(x => x.classList.toggle('on', x === b)); });
  const plan = () => {
    const mb = Math.round(num(f.mb.value) * 100) / 100;
    if (!(mb > 0)) return [];
    if (f.s && f.s.value !== 'auto') return [{ s: acik.find(x => x.id === +f.s.value), m: mb }];
    if (acik.length === 1) return [{ s: acik[0], m: mb }];
    const out = []; let qal = mb;
    for (const s of acik) { if (qal <= 0.001) break; const m_ = Math.min(qal, Math.round(num(s.qaliq) * 100) / 100); out.push({ s, m: m_ }); qal = Math.round((qal - m_) * 100) / 100; }
    if (qal > 0.001) out[out.length - 1].m = Math.round((out[out.length - 1].m + qal) * 100) / 100;
    return out;
  };
  const goster = () => {
    const pl = plan();
    $('#bolgu', md).innerHTML = pl.length > 1 ? 'Bölgü: ' + pl.map(x => `${esc(x.s.satis_no)} — <b>${fmt(x.m)}</b>`).join(', ') : '';
  };
  f.mb.oninput = goster; if (f.s) f.s.onchange = goster;
  $('#tam', md).onclick = () => { f.mb.value = Math.round(cem * 100) / 100; goster(); };
  $('#ok', md).onclick = async () => {
    if (!f.reportValidity()) return;
    const pl = plan(), mb = num(f.mb.value);
    const hed = f.s && f.s.value !== 'auto' ? num(pl[0].s.qaliq) : cem;
    if (mb > hed + 0.001 && !await tesdiq(`Məbləğ qalıq borcdan (${fmt(hed)}) çoxdur. Yenə də yazılsın?`)) return;
    $('#ok', md).disabled = true;
    try {
      const ids = [];
      for (const x of pl) {
        const np = await q(sb.from('satis_odenisleri').insert({ satis_id: x.s.id, tarix: f.t.value, mebleg: x.m, usul, qeyd: f.q.value.trim() || null }).select().single());
        ids.push(np.id);
      }
      closeModal(); S.cache = {}; toast(`${fmt(mb)} ₼ ödəniş yazıldı`);
      if (await tesdiq('Ödəniş yazıldı. Müştəri üçün qəbz çap edilsin?')) location.hash = '#/qebz/' + ids.join(','); else refresh();
    } catch (er) { fail(er); $('#ok', md).disabled = false; }
  };
  setTimeout(() => f.mb.focus(), 50);
}

/* =====================================================================
   MƏHSULLAR — satışda seçilən şablon mallar
   ===================================================================== */
async function pageMehsullar(params) {
  const w = canWrite();
  shell('mehsullar', 'Məhsullar', '', `<input class="in search" id="axtar" placeholder="Axtar: ad, kod, kateqoriya">
    <select class="in" id="kat" style="width:auto"><option value="">Bütün kateqoriyalar</option></select>
    <label style="display:flex;align-items:center;gap:6px;font-size:13.5px;white-space:nowrap"><input type="checkbox" id="passiv"> Passivlər</label>
    <label style="display:flex;align-items:center;gap:6px;font-size:13.5px;white-space:nowrap"><input type="checkbox" id="azal" ${params.get('az') ? 'checked' : ''}> Bitmək üzrə</label>
    ${w ? `<button class="btn" id="toplu">${ico('up')}İdxal</button><button class="btn" id="medaxil">${ico('box')}Mal mədaxili</button><button class="btn" id="etk">${ico('print')}Barkod etiketi</button><button class="btn primary" id="yeni">${ico('plus')}Yeni məhsul</button>` : ''}`);
  const [rows] = await Promise.all([all(() => sb.from('v_mehsullar').select('*').order('ad')), ayarlar()]);
  const QA = qAdlari(), elave = [2, 3, 4].filter(n => rows.some(r => r['qiymet' + n] != null));
  const azdir = r => r.anbar_izle && num(r.anbar) <= num(r.min_qaliq);
  const kats = [...new Set(rows.map(r => r.kateqoriya).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'az'));
  $('#kat').innerHTML += kats.map(k => `<option>${esc(k)}</option>`).join('');
  const draw = () => {
    const t = ($('#axtar').value || '').toLocaleLowerCase('az'), k = $('#kat').value, pas = $('#passiv').checked, az = $('#azal').checked;
    const list = rows.filter(r => (pas || r.aktiv) && (!az || azdir(r)) && (!k || r.kateqoriya === k) && (!t || [r.ad, r.kod, r.kateqoriya].join(' ').toLocaleLowerCase('az').includes(t)));
    $('.topbar .sub').textContent = `${list.length} məhsul`;
    $('#page').innerHTML = rows.length ? (list.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Məhsul</th><th class="hide-m">Kateqoriya</th><th class="hide-m">Barkod / kod</th><th class="n">${esc(QA[0])}</th>${elave.map(n => `<th class="n hide-m">${esc(QA[n - 1])}</th>`).join('')}<th class="n hide-m">Maya</th><th class="n hide-m">Mənfəət</th><th class="n hide-m">Satılıb</th><th class="n">Anbarda</th></tr></thead>
      <tbody>${list.map(r => { const mf = r.maya != null && num(r.qiymet) > 0 ? (num(r.qiymet) - num(r.maya)) / num(r.qiymet) * 100 : null;
        return `<tr class="${w ? 'click' : ''}" data-p="${r.id}" style="${r.aktiv ? '' : 'opacity:.55'}"><td><div class="cell-main">${esc(r.ad)}</div>${r.qeyd ? `<div class="cell-sub">${esc(r.qeyd)}</div>` : ''}${r.aktiv ? '' : '<span class="badge b-gray">passiv</span>'}</td>
        <td class="hide-m">${esc(r.kateqoriya || '')}</td><td class="hide-m muted">${esc(r.kod || '')}</td><td class="n"><b>${fmt(r.qiymet)}</b></td>${elave.map(n => `<td class="n hide-m">${r['qiymet' + n] == null ? '<span class="muted">—</span>' : fmt(r['qiymet' + n])}</td>`).join('')}
        <td class="n hide-m">${r.maya == null ? '—' : fmt(r.maya)}</td><td class="n hide-m">${mf == null ? '—' : `<span class="${mf < 0 ? 'neg' : 'pos'}">${Math.round(mf)}%</span>`}</td>
        <td class="n hide-m">${num(r.satilib) ? fmt(r.satilib) + ' ədəd' : '—'}</td>
        <td class="n">${r.anbar_izle ? `<span class="badge ${azdir(r) ? 'b-red' : 'b-green'}">${fmt(r.anbar)} ədəd</span>` : '<span class="muted">—</span>'}</td></tr>`; }).join('')}</tbody></table></div>`
      : '<div class="card empty">Məhsul tapılmadı</div>')
      : `<div class="card empty" style="padding:40px 20px"><div style="font-size:17px;font-weight:600;margin-bottom:6px">Hələ məhsul yoxdur</div>
         <div class="muted">Satdığınız malları (məs. "${esc(numune()[0])}", "${esc(numune()[3])}") bir dəfə qiyməti ilə yazın — satış zamanı siyahıdan seçəcəksiniz.</div></div>`;
    if (w) $$('[data-p]').forEach(tr => tr.onclick = () => mehsulForm(rows.find(r => r.id === +tr.dataset.p), kats));
  };
  ['axtar', 'kat', 'passiv', 'azal'].forEach(id => $('#' + id).addEventListener(id === 'axtar' ? 'input' : 'change', draw));
  if ($('#medaxil')) $('#medaxil').onclick = () => malMedaxili(rows);
  if ($('#etk')) $('#etk').onclick = () => etiketPencere([]).catch(fail);
  if ($('#yeni')) $('#yeni').onclick = () => mehsulForm(null, kats);
  if ($('#toplu')) $('#toplu').onclick = () => mehsulIdxal();
  draw();
}

function mehsulForm(r, kats) {
  const QA = qAdlari();
  const m = modal(r ? 'Məhsulu düzəlt' : 'Yeni məhsul', `<form id="pf">
    <div class="field"><label class="f">Məhsulun adı</label><input class="in" name="ad" value="${esc(r ? r.ad : '')}" required placeholder="məs. ${esc(numune()[0])}"></div>
    <div class="row2"><div class="field"><label class="f">Kateqoriya</label><input class="in" name="kat" list="katlist" value="${esc(r && r.kateqoriya || '')}" placeholder="məs. ${esc(numune()[1])}">
      <datalist id="katlist">${kats.map(k => `<option value="${esc(k)}">`).join('')}</datalist></div>
    <div class="field"><label class="f">Barkod / kod <span class="muted" style="font-weight:400">(oxuyucu ilə oxudun)</span></label><div style="display:flex;gap:6px"><input class="in" name="kod" value="${esc(r && r.kod || '')}" placeholder="məs. 4760001234567"><button type="button" class="btn" id="kcam" title="Kamera ilə oxu">📷</button>${r ? `<button type="button" class="btn" id="kyar" title="Barkodu yoxdursa proqram yaratsın">Yarat</button>` : ''}</div></div></div>
    <div class="row2"><div class="field"><label class="f">${esc(QA[0])} <span class="muted" style="font-weight:400">(əsas satış qiyməti)</span></label><input class="in" type="number" step="0.01" min="0" name="qy" value="${r ? r.qiymet : ''}" required></div>
    <div class="field"><label class="f">Maya dəyəri <span class="muted" style="font-weight:400">(istəyə bağlı)</span></label><input class="in" type="number" step="0.01" min="0" name="my" value="${r && r.maya != null ? r.maya : ''}"></div></div>
    <div class="row3">${[2, 3, 4].map(n => `<div class="field"><label class="f">${esc(QA[n - 1])}</label><input class="in" type="number" step="0.01" min="0" name="q${n}" value="${r && r['qiymet' + n] != null ? r['qiymet' + n] : ''}" placeholder="—"></div>`).join('')}</div>
    <div class="muted" style="font-size:12.5px;margin:-6px 0 12px">Əlavə qiymətlər istəyə bağlıdır — satışda "Qiymət növü" ilə seçilir. Adlarını "Ayarlar" bölməsində dəyişə bilərsiniz.</div>
    <div class="field"><label class="f">Qeyd (ölçü, rəng və s.)</label><input class="in" name="q" value="${esc(r && r.qeyd || '')}"></div>
    <div style="background:#faf4ea;border-radius:10px;padding:10px 12px;margin-bottom:12px">
      <label style="display:flex;gap:8px;align-items:center;font-weight:600"><input type="checkbox" name="ai" ${r && r.anbar_izle ? 'checked' : ''}> Anbar qalığını izlə</label>
      <div class="row2" style="margin-top:8px"><div class="field" style="margin:0"><label class="f">Minimum qalıq (xəbərdarlıq üçün)</label><input class="in" type="number" min="0" step="1" name="mq" value="${r ? num(r.min_qaliq) : 1}"></div>
      ${r && r.anbar_izle ? `<div class="field" style="margin:0"><label class="f">Sayım: faktiki qalıq <span class="muted" style="font-weight:400">(indi ${fmt(r.anbar)})</span></label><input class="in" type="number" step="1" name="say" placeholder="${fmt(r.anbar)}"></div>` : ''}</div>
      ${r ? '<div id="hrk" style="margin-top:10px"></div>' : ''}</div>
    ${r ? `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="ak" ${r.aktiv ? 'checked' : ''}> Aktivdir (satışda görünür)</label>` : ''}</form>`,
    `${r ? '<button class="btn danger" id="sil" style="margin-right:auto">Sil</button><button class="btn" id="ketk">Etiket çap et</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#pf', m);
  setTimeout(() => f.ad.focus(), 50);
  f.kod.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); f.qy.focus(); } };   // oxuyucunun Enter-i formu göndərməsin
  $('#kcam', m).onclick = () => kameraOxu(k => { f.kod.value = k; f.qy.focus(); });
  if ($('#kyar', m)) $('#kyar', m).onclick = async () => { if (f.kod.value.trim() && !await tesdiq('Mövcud barkod dəyişdirilsin?')) return; f.kod.value = daxiliBarkod(r.id); };
  if ($('#ketk', m)) $('#ketk', m).onclick = () => etiketPencere([r.id]).catch(fail);
  if (r && $('#hrk', m)) Promise.all([
    q(sb.from('anbar_hereketleri').select('*').eq('mehsul_id', r.id).order('tarix', { ascending: false }).limit(15)),
    q(sb.from('satis_mallari').select('miqdar,satis_id').eq('mehsul_id', r.id).order('id', { ascending: false }).limit(15)),
  ]).then(([h, sm]) => {
    const list = [...h.map(x => ({ t: x.tarix, ad: x.nov + (x.techizatci ? ' · ' + x.techizatci : '') + (x.qeyd && x.nov !== 'Mədaxil' ? ' · ' + x.qeyd : ''), m: num(x.miqdar), qy: x.qiymet })),
      ...sm.map(x => ({ t: '', ad: 'Satış', m: -num(x.miqdar) }))].slice(0, 20);
    $('#hrk', m).innerHTML = list.length ? `<div class="muted" style="font-size:12.5px;margin-bottom:4px">Son hərəkətlər</div>
      <div style="max-height:150px;overflow:auto;font-size:13px">${list.map(x => `<div style="display:flex;justify-content:space-between;border-bottom:1px solid var(--line);padding:3px 0">
        <span>${x.t ? fd(x.t) + ' · ' : ''}${esc(x.ad)}${x.qy != null ? ` <span class="muted">(${fmt(x.qy)} ₼)</span>` : ''}</span><b class="${x.m < 0 ? 'neg' : 'pos'}">${x.m > 0 ? '+' : ''}${fmt(x.m)}</b></div>`).join('')}</div>` : '';
  }).catch(() => {});
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const kodT = f.kod.value.trim();
    if (kodT && kats !== undefined) {
      try { const eyni = await q(sb.from('mehsullar').select('id,ad').eq('kod', kodT)); const b = eyni.find(x => !r || x.id !== r.id);
        if (b && !await tesdiq(`Bu barkod artıq "${b.ad}" məhsulundadır. Yenə də yadda saxlanılsın?`)) return; } catch (_) {}
    }
    const v = { ad: f.ad.value.trim(), kateqoriya: f.kat.value.trim() || null, kod: kodT || null, qiymet: num(f.qy.value),
                qiymet2: f.q2.value === '' ? null : num(f.q2.value), qiymet3: f.q3.value === '' ? null : num(f.q3.value), qiymet4: f.q4.value === '' ? null : num(f.q4.value),
                maya: f.my.value === '' ? null : num(f.my.value), qeyd: f.q.value.trim() || null, anbar_izle: f.ai.checked, min_qaliq: num(f.mq.value) };
    if (r) v.aktiv = f.ak.checked;
    try {
      if (r) await q(sb.from('mehsullar').update(v).eq('id', r.id)); else await q(sb.from('mehsullar').insert(v));
      if (r && f.say && f.say.value !== '' && num(f.say.value) !== num(r.anbar))
        await q(sb.from('anbar_hereketleri').insert({ mehsul_id: r.id, tarix: today(), nov: 'Sayım', miqdar: num(f.say.value) - num(r.anbar), qeyd: `Sayım: ${fmt(r.anbar)} → ${fmt(f.say.value)}` }));
      closeModal(); toast('Yadda saxlanıldı'); refresh();
    } catch (er) { fail(er); }
  };
  if ($('#sil', m)) $('#sil', m).onclick = async () => {
    if (num(r.satilib) > 0) {
      if (!await tesdiq('Bu məhsul satışlarda istifadə olunub, ona görə silinmir — passiv edilsin? (satışda görünməyəcək, köhnə satışlar dəyişməyəcək)')) return;
      try { await q(sb.from('mehsullar').update({ aktiv: false }).eq('id', r.id)); closeModal(); toast('Passiv edildi'); refresh(); } catch (er) { fail(er); }
      return;
    }
    if (!await tesdiq(`"${r.ad}" silinsin?`)) return;
    try { await q(sb.from('mehsullar').delete().eq('id', r.id)); closeModal(); toast('Silindi'); refresh(); } catch (er) { fail(er); }
  };
}

function malMedaxili(mehs) {
  const akt = mehs.filter(x => x.aktiv);
  const m = modal('Mal mədaxili (anbara gələn mal)', `<form id="mf">
    <div class="row2"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${today()}" required></div>
    <div class="field"><label class="f">Təchizatçı / haradan</label><input class="in" name="tc" placeholder="məs. İstehsalat sexi, Bakı anbarı"></div></div>
    <div class="field"><label class="f">Məhsullar</label><input class="in" id="max" placeholder="Məhsul adı və ya kodu yazın…" autocomplete="off">
      <button type="button" class="btn sm" id="mcam" style="margin-top:6px">📷 Kamera ilə barkod</button>
      <div class="suggest" id="msug" style="display:none"></div><div id="msetir"></div></div>
    <label style="display:flex;gap:8px;align-items:center;margin-bottom:6px"><input type="checkbox" name="my" checked> Məhsulun maya dəyərini bu alış qiymətinə yenilə</label>
    <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="rx"> Pulu kassadan ödənilib — cəmi "Xərclər"ə yaz</label>
    <div class="field" style="margin-top:10px"><label class="f">Qeyd</label><input class="in" name="q"></div></form>`,
    `<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Anbara yaz</button>`, true);
  const f = $('#mf', m), set = [];
  const ciz = () => {
    $('#msetir', m).innerHTML = set.length ? `<table class="t" style="margin-top:8px"><thead><tr><th>Məhsul</th><th class="n">Anbarda</th><th class="n">Miqdar</th><th class="n">Alış qiyməti</th><th class="n">Cəm</th><th></th></tr></thead><tbody>${set.map((x, i) => `<tr>
      <td>${esc(x.ad)}</td><td class="n muted">${x.anbar_izle ? fmt(x.anbar) : '—'}</td>
      <td style="width:80px"><input class="in" type="number" min="1" step="1" value="${x.miqdar}" data-mq="${i}" style="padding:5px 6px"></td>
      <td style="width:110px"><input class="in" type="number" min="0" step="0.01" value="${x.qiymet}" data-qy="${i}" style="padding:5px 6px"></td>
      <td class="n"><b>${fmt(x.miqdar * x.qiymet)}</b></td><td style="width:30px"><button type="button" class="btn sm danger" data-sl="${i}">×</button></td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Cəm</td><td></td><td class="n">${fmt(set.reduce((a, x) => a + x.miqdar, 0))}</td><td></td><td class="n">${fmt(set.reduce((a, x) => a + x.miqdar * x.qiymet, 0))}</td><td></td></tr></tfoot></table>` : '';
    $$('[data-mq]', m).forEach(el => el.onchange = () => { set[+el.dataset.mq].miqdar = Math.max(1, num(el.value)); setTimeout(() => ciz()); });
    $$('[data-qy]', m).forEach(el => el.onchange = () => { set[+el.dataset.qy].qiymet = Math.max(0, num(el.value)); setTimeout(() => ciz()); });
    $$('[data-sl]', m).forEach(el => el.onclick = () => { set.splice(+el.dataset.sl, 1); ciz(); });
  };
  const sug = $('#msug', m);
  $('#max', m).oninput = e => {
    const t = azLow(e.target.value); if (!t) { sug.style.display = 'none'; return; }
    const list = akt.filter(x => azLow([x.ad, x.kod, x.kateqoriya].join(' ')).includes(t)).slice(0, 20);
    sug.style.display = '';
    sug.innerHTML = list.length ? list.map(x => `<div data-id="${x.id}"><b>${esc(x.ad)}</b> <span class="muted">${esc(x.kateqoriya || '')}</span>${x.anbar_izle ? ` <span class="badge b-gray">anbarda ${fmt(x.anbar)}</span>` : ''}</div>`).join('') : '<div class="muted" style="cursor:default">Tapılmadı — əvvəlcə "Yeni məhsul" ilə əlavə edin</div>';
    $$('[data-id]', sug).forEach(d => d.onclick = () => {
      const x = akt.find(z => z.id === +d.dataset.id); const v = set.find(z => z.id === x.id);
      if (v) v.miqdar += 1; else set.push({ id: x.id, ad: x.ad, anbar_izle: x.anbar_izle, anbar: x.anbar, miqdar: 1, qiymet: x.maya != null ? num(x.maya) : 0 });
      sug.style.display = 'none'; e.target.value = ''; ciz(); e.target.focus();
    });
  };
  const mBarkod = t => {
    t = String(t || '').trim(); if (!t) return;
    const x = akt.find(z => barkodBerabar(z, t));
    if (x) { const v = set.find(z => z.id === x.id); if (v) v.miqdar += 1; else set.push({ id: x.id, ad: x.ad, anbar_izle: x.anbar_izle, anbar: x.anbar, miqdar: 1, qiymet: x.maya != null ? num(x.maya) : 0 });
      sug.style.display = 'none'; $('#max', m).value = ''; ciz(); toast('+ ' + x.ad, 1500); $('#max', m).focus(); return; }
    const d = $('[data-id]', sug); if (d && sug.style.display !== 'none') return d.click();
    toast(`"${t}" barkodu ilə məhsul tapılmadı`, 4000);
  };
  $('#max', m).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); mBarkod(e.target.value); } };
  $('#mcam', m).onclick = () => kameraOxu(mBarkod);
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    if (!set.length) return toast('Ən azı bir məhsul seçin');
    $('#ok', m).disabled = true;
    try {
      await q(sb.from('anbar_hereketleri').insert(set.map(x => ({ mehsul_id: x.id, tarix: f.t.value, nov: 'Mədaxil', miqdar: x.miqdar, qiymet: x.qiymet, techizatci: f.tc.value.trim() || null, qeyd: f.q.value.trim() || null }))));
      for (const x of set) {
        const v = { anbar_izle: true }; if (f.my.checked && x.qiymet > 0) v.maya = x.qiymet;
        await q(sb.from('mehsullar').update(v).eq('id', x.id));
      }
      const cem = set.reduce((a, x) => a + x.miqdar * x.qiymet, 0);
      if (f.rx.checked && cem > 0) await q(sb.from('rasxodlar').insert({ tarix: f.t.value, mebleg: Math.round(cem * 100) / 100, kateqoriya: 'Material', kim: f.tc.value.trim() || null,
        aciqlama: 'Mal mədaxili: ' + set.map(x => `${x.ad} ×${x.miqdar}`).join(', ').slice(0, 200) }));
      closeModal(); toast(`${set.reduce((a, x) => a + x.miqdar, 0)} ədəd mal anbara yazıldı`); refresh();
    } catch (er) { fail(er); $('#ok', m).disabled = false; }
  };
}

// Satışdan qaytarma: mal anbara qayıdır, satışın dəyəri azalır, istəyə görə nağd pul geri verilir
async function qaytarmaModal(s) {
  const mallar = await q(sb.from('satis_mallari').select('*').eq('satis_id', s.id).order('id'));
  const cem = mallar.reduce((a, x) => a + num(x.miqdar) * num(x.qiymet), 0);
  const nisbet = cem > 0 ? num(s.deyer) / cem : 1;           // endirim varsa mütənasib
  const odenib = num(s.ilkin) + num(s.odenilen);
  const m = modal(`Qaytarma — ${esc(s.satis_no)}`, `<form id="qf">
    ${mallar.length ? `<div class="muted" style="font-size:13px;margin-bottom:6px">Qaytarılan malların sayını yazın:</div>
      <table class="t"><thead><tr><th>Məhsul</th><th class="n">Satılıb</th><th class="n">Qiymət</th><th class="n">Qaytarılır</th></tr></thead><tbody>${mallar.map((x, i) => `<tr>
        <td>${esc(x.ad)}</td><td class="n">${fmt(x.miqdar)}</td><td class="n">${fmt(x.qiymet)}</td>
        <td style="width:100px"><input class="in" type="number" min="0" max="${num(x.miqdar)}" step="1" value="0" data-qm="${i}" style="padding:5px 6px"></td></tr>`).join('')}</tbody></table>`
      : '<p class="muted" style="margin-top:0">Bu satışda kataloq məhsulu yoxdur — qaytarılan məbləği yazın.</p>'}
    <div class="row2" style="margin-top:12px"><div class="field"><label class="f">Satışın dəyərindən çıxılır</label><input class="in" type="number" min="0" step="0.01" name="mb" value="0" required></div>
    <div class="field"><label class="f">Müştəriyə nağd qaytarılır</label><input class="in" type="number" min="0" step="0.01" name="gp" value="0"></div></div>
    <div class="row2"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${today()}" required></div>
    <div class="field"><label class="f">Səbəb / qeyd</label><input class="in" name="q" placeholder="məs. zədəli gəldi, rəng uyğun deyil"></div></div>
    <div class="muted" id="qinfo" style="font-size:13px"></div>
    <p class="muted" style="font-size:12.5px;margin-bottom:0">Dəyişmə üçün: əvvəl qaytarmanı yazın, sonra "Satışı düzəlt" ilə yeni məhsulu əlavə edin.</p></form>`,
    `<button class="btn" data-close>Ləğv et</button><button class="btn danger" id="ok">Qaytarmanı yaz</button>`, true);
  const f = $('#qf', m);
  const hesabla = (avto = true) => {
    const qm = mallar.map((x, i) => Math.min(num(x.miqdar), Math.max(0, num(($(`[data-qm="${i}"]`, m) || {}).value))));
    if (avto && mallar.length) f.mb.value = Math.round(qm.reduce((a, k, i) => a + k * num(mallar[i].qiymet), 0) * nisbet * 100) / 100;
    const yeniDeyer = num(s.deyer) - num(f.mb.value);
    if (avto) f.gp.value = Math.max(0, Math.round((odenib - yeniDeyer) * 100) / 100);
    $('#qinfo', m).innerHTML = `Yeni dəyər: <b>${man(yeniDeyer)}</b> · ödənilib: ${man(odenib)} · yeni qalıq borc: <b>${man(yeniDeyer - odenib + num(f.gp.value) + num(s.cerime || 0))}</b>`;
    return qm;
  };
  $$('[data-qm]', m).forEach(el => el.oninput = () => hesabla(true));
  f.mb.oninput = () => hesabla(false); f.gp.oninput = () => hesabla(false);
  hesabla(true);
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const qm = hesabla(false), mb = num(f.mb.value), gp = num(f.gp.value);
    if (!(mb > 0) && !qm.some(x => x > 0)) return toast('Qaytarılan malı və ya məbləği yazın');
    if (mb > num(s.deyer)) return toast('Çıxılan məbləğ satışın dəyərindən çox ola bilməz');
    if (!await tesdiq(`${s.satis_no}: dəyərdən ${man(mb)} çıxılsın${gp > 0 ? `, müştəriyə ${man(gp)} nağd qaytarılsın` : ''}?`)) return;
    $('#ok', m).disabled = true;
    try {
      const mallarMetn = mallar.map((x, i) => qm[i] > 0 ? `${x.ad} ×${qm[i]}` : '').filter(Boolean).join(', ');
      for (const [i, x] of mallar.entries()) {
        if (!(qm[i] > 0)) continue;
        if (qm[i] >= num(x.miqdar)) await q(sb.from('satis_mallari').delete().eq('id', x.id));
        else await q(sb.from('satis_mallari').update({ miqdar: num(x.miqdar) - qm[i] }).eq('id', x.id));
      }
      const qalan = mallar.map((x, i) => ({ ad: x.ad, m: num(x.miqdar) - qm[i] })).filter(x => x.m > 0);
      const v = { deyer: Math.round((num(s.deyer) - mb) * 100) / 100 };
      if (mallar.length) v.mal = qalan.length ? qalan.map(x => x.ad + (x.m > 1 ? ' ×' + x.m : '')).join(', ') : (s.mal || '') + ' (qaytarılıb)';
      await q(sb.from('satislar').update(v).eq('id', s.id));
      await q(sb.from('satis_qaytarmalari').insert({ satis_id: s.id, tarix: f.t.value, mebleg: mb, geri_pul: gp, mallar: mallarMetn || null, qeyd: f.q.value.trim() || null }));
      if (gp > 0) await q(sb.from('kassa_diger').insert({ tarix: f.t.value, nov: 'Məxaric', mebleg: gp, aciqlama: `Qaytarma ${s.satis_no} — ${s.musteri}${mallarMetn ? ': ' + mallarMetn : ''}`.slice(0, 250) }));
      closeModal(); toast('Qaytarma yazıldı'); refresh();
    } catch (er) { fail(er); $('#ok', m).disabled = false; }
  };
}

function mehsulToplu() {
  const m = modal('Excel-dən yapışdır', `<p class="muted" style="margin-top:0;font-size:13.5px">Excel-də sütunları bu ardıcıllıqla seçin, kopyalayın (Ctrl+C) və aşağıya yapışdırın (Ctrl+V):<br>
    <b>Ad</b> · <b>Satış qiyməti</b> · Maya dəyəri · Kateqoriya · Kod. Son üçü istəyə bağlıdır.</p>
    <textarea class="in" id="tx" rows="9" placeholder="Künc divan Milano&#9;1450&#9;980&#9;Divanlar&#10;Mətbəx dəsti 2.4 m&#9;2100&#9;1500&#9;Mətbəx"></textarea>
    <div class="muted" id="txinfo" style="margin-top:8px;font-size:13px"></div>`,
    `<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok" disabled>Əlavə et</button>`, true);
  let list = [];
  const ədəd = v => { const t = String(v || '').replace(/\s|₼|AZN/gi, '').replace(',', '.'); return t === '' ? null : Number(t); };
  $('#tx', m).oninput = e => {
    list = e.target.value.split(/\r?\n/).map(l => l.split('\t')).filter(c => c[0] && c[0].trim())
      .map(c => ({ ad: c[0].trim(), qiymet: ədəd(c[1]), maya: ədəd(c[2]), kateqoriya: (c[3] || '').trim() || null, kod: (c[4] || '').trim() || null }))
      .filter(x => x.qiymet != null && !isNaN(x.qiymet) && !/^ad$/i.test(x.ad));
    list.forEach(x => { if (x.maya != null && isNaN(x.maya)) x.maya = null; });
    $('#txinfo', m).textContent = list.length ? `${list.length} məhsul tanındı: ${list.slice(0, 3).map(x => `${x.ad} — ${fmt(x.qiymet)} ₼`).join('; ')}${list.length > 3 ? ' …' : ''}` : 'Hələ heç nə tanınmadı (ad və qiymət sütunu lazımdır)';
    $('#ok', m).disabled = !list.length;
  };
  $('#ok', m).onclick = async () => {
    $('#ok', m).disabled = true;
    try { for (let i = 0; i < list.length; i += 500) await q(sb.from('mehsullar').insert(list.slice(i, i + 500)));
      closeModal(); toast(list.length + ' məhsul əlavə olundu'); refresh(); } catch (er) { fail(er); $('#ok', m).disabled = false; }
  };
}

/* =====================================================================
   BARKOD — EAN-13 və Code 128 (SVG), avtomatik barkod, etiket çapı
   ===================================================================== */
const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const EAN_R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const EAN_P = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
const eanYoxla = d12 => { let s = 0; for (let i = 0; i < 12; i++) s += +d12[i] * (i % 2 ? 3 : 1); return String((10 - s % 10) % 10); };
const eanDuzdur = k => /^\d{13}$/.test(k) && eanYoxla(k.slice(0, 12)) === k[12];
// Dükanın daxili barkodu: 20 + dükan (3) + məhsul nömrəsi (7) + yoxlama rəqəmi
function daxiliBarkod(mehsulId) {
  const d12 = '20' + String((S.magaza && S.magaza.id) % 1000).padStart(3, '0') + String(mehsulId % 1e7).padStart(7, '0');
  return d12 + eanYoxla(d12);
}
function eanBitler(k) {
  let b = '101'; const p = EAN_P[+k[0]];
  for (let i = 1; i <= 6; i++) b += (p[i - 1] === 'L' ? EAN_L : EAN_G)[+k[i]];
  b += '01010';
  for (let i = 7; i <= 12; i++) b += EAN_R[+k[i]];
  return b + '101';
}
const C128 = ['212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112'];
function c128Bitler(t) {
  t = String(t).replace(/[^\x20-\x7e]/g, '?');
  const kod = [104]; for (const ch of t) kod.push(ch.charCodeAt(0) - 32);
  let s = kod[0]; for (let i = 1; i < kod.length; i++) s += kod[i] * i;
  kod.push(s % 103, 106);
  let b = ''; for (const c of kod) { const w = C128[c]; for (let i = 0; i < w.length; i++) b += (i % 2 ? '0' : '1').repeat(+w[i]); }
  return b;
}
// SVG: modul eni = 1 vahid; hündürlük və altdakı yazı
function barkodSvg(kod, hund = 40) {
  kod = String(kod || '').trim(); if (!kod) return '';
  const ean = eanDuzdur(kod), bit = ean ? eanBitler(kod) : c128Bitler(kod);
  const ses = ean ? 9 : 10, W = bit.length + ses * 2;
  let rect = '', i = 0;
  while (i < bit.length) { if (bit[i] === '1') { let j = i; while (j < bit.length && bit[j] === '1') j++;
    const uzun = ean && (i < 3 || (i >= 45 && i < 50) || i >= 92);
    rect += `<rect x="${ses + i}" y="0" width="${j - i}" height="${uzun ? hund + 5 : hund}"/>`; i = j; } else i++; }
  const yazi = ean
    ? `<text x="${ses - 2}" y="${hund + 11}" text-anchor="end">${kod[0]}</text><text x="${ses + 3 + 21}" y="${hund + 11}" text-anchor="middle">${kod.slice(1, 7)}</text><text x="${ses + 50 + 21}" y="${hund + 11}" text-anchor="middle">${kod.slice(7)}</text>`
    : `<text x="${W / 2}" y="${hund + 11}" text-anchor="middle">${esc(kod)}</text>`;
  return `<svg class="bk-svg" viewBox="0 0 ${W} ${hund + 13}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg"><g fill="#000">${rect}</g><g font-family="Arial,Helvetica,sans-serif" font-size="10" fill="#000">${yazi}</g></svg>`;
}

const ETIKET_OLCU = {
  '58x40': { ad: 'Etiket printeri 58 × 40 mm', w: 58, h: 40 },
  '40x30': { ad: 'Etiket printeri 40 × 30 mm', w: 40, h: 30 },
  'a4': { ad: 'A4 vərəq — 3 × 8 (24 etiket)', w: 70, h: 37 },
};
// Etiket pəncərəsi: məhsul seçimi, say, ölçü; barkodu olmayanlara barkod verilir
async function etiketPencere(secilmis) {
  await ayarlar();
  const rows = (await all(() => sb.from('v_mehsullar').select('id,ad,kod,qiymet,qiymet2,qiymet3,qiymet4,kateqoriya,anbar_izle,anbar,aktiv').order('ad'))).filter(r => r.aktiv);
  const QA = qAdlari(), novler = [1, 2, 3, 4].filter(n => n === 1 || rows.some(r => mQ(r, n) != null));
  let qn = 1; const etQ = r => mQ(r, qn) != null ? mQ(r, qn) : mQ(r, 1);
  const sec = new Map((secilmis || []).map(id => [id, 1]));
  let olcu = 'a4'; try { olcu = localStorage.getItem('etiket_olcu') || 'a4'; } catch (_) {}
  const m = modal('Barkod etiketləri', `
    <div class="row2"><div class="field"><label class="f">Etiket ölçüsü</label><select class="in" id="eo">${Object.entries(ETIKET_OLCU).map(([k, v]) => `<option value="${k}" ${k === olcu ? 'selected' : ''}>${v.ad}</option>`).join('')}</select></div>
      <div class="field"><label class="f">Etiketdə</label><div style="display:flex;gap:14px;padding-top:8px;flex-wrap:wrap">
        <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="eq" checked> qiymət</label>
        <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="ef" checked> dükanın adı</label></div></div></div>
    ${novler.length > 1 ? `<div class="row2"><div class="field"><label class="f">Hansı qiymət çap olunsun</label><select class="in" id="eqn">${novler.map(n => `<option value="${n}">${esc(QA[n - 1])}</option>`).join('')}</select></div>
      <div class="field"><label class="f">&nbsp;</label><label style="display:flex;gap:6px;align-items:center;padding-top:8px"><input type="checkbox" id="ekh"> əsas qiyməti də göstər (üstündən xətt)</label></div></div>` : ''}
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap">
      <input class="in" id="ea" placeholder="Məhsul axtar…" style="flex:1;min-width:180px">
      <button type="button" class="btn sm" id="ehamisi">Hamısını seç</button><button type="button" class="btn sm" id="eanbar">Say = anbar qalığı</button><button type="button" class="btn sm" id="esil">Təmizlə</button></div>
    <div class="tbl-wrap" style="max-height:320px;box-shadow:none"><table class="t"><thead><tr><th style="width:34px"></th><th>Məhsul</th><th>Barkod</th><th class="n">Qiymət</th><th class="n" style="width:90px">Etiket sayı</th></tr></thead><tbody id="elist"></tbody></table></div>
    <div class="muted" id="einfo" style="font-size:13px;margin-top:8px"></div>`,
    `<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ecap">${ico('print')}Çap et</button>`, true);
  const ciz = () => {
    const t = azLow($('#ea', m).value);
    $('#elist', m).innerHTML = rows.filter(r => !t || azLow([r.ad, r.kod, r.kateqoriya].join(' ')).includes(t)).map(r => `<tr>
      <td><input type="checkbox" data-c="${r.id}" ${sec.has(r.id) ? 'checked' : ''}></td><td>${esc(r.ad)}</td>
      <td>${r.kod ? `<span class="muted">${esc(r.kod)}</span>` : '<span class="badge b-amber">yaradılacaq</span>'}</td><td class="n">${mQ(r, qn) == null && qn > 1 ? `<span class="muted" title="Bu qiymət yoxdur, əsas qiymət çap olunur">${fmt(r.qiymet)}*</span>` : fmt(etQ(r))}</td>
      <td><input class="in" type="number" min="1" step="1" data-n="${r.id}" value="${sec.get(r.id) || 1}" style="padding:4px 6px"></td></tr>`).join('');
    $$('[data-c]', m).forEach(c => c.onchange = () => { const id = +c.dataset.c; if (c.checked) sec.set(id, num($(`[data-n="${id}"]`, m).value) || 1); else sec.delete(id); info(); });
    $$('[data-n]', m).forEach(c => c.oninput = () => { const id = +c.dataset.n; if (num(c.value) > 0) { sec.set(id, Math.round(num(c.value))); $(`[data-c="${id}"]`, m).checked = true; } info(); });
    info();
  };
  const info = () => {
    const say = [...sec.values()].reduce((a, n) => a + n, 0), yeni = [...sec.keys()].filter(id => !rows.find(r => r.id === id).kod).length;
    $('#einfo', m).innerHTML = `${sec.size} məhsul, cəmi <b>${say}</b> etiket${yeni ? ` · ${yeni} məhsula yeni barkod veriləcək` : ''}`;
  };
  $('#ea', m).oninput = ciz;
  if ($('#eqn', m)) $('#eqn', m).onchange = e => { qn = +e.target.value; ciz(); };
  $('#ehamisi', m).onclick = () => { rows.forEach(r => { if (!sec.has(r.id)) sec.set(r.id, 1); }); ciz(); };
  $('#eanbar', m).onclick = () => { rows.forEach(r => { if (r.anbar_izle && num(r.anbar) > 0) sec.set(r.id, Math.round(num(r.anbar))); }); ciz(); };
  $('#esil', m).onclick = () => { sec.clear(); ciz(); };
  ciz();
  $('#ecap', m).onclick = async () => {
    if (!sec.size) return toast('Ən azı bir məhsul seçin');
    $('#ecap', m).disabled = true;
    try {
      for (const id of sec.keys()) {
        const r = rows.find(x => x.id === id);
        if (!r.kod) { r.kod = daxiliBarkod(r.id); if (canWrite()) await q(sb.from('mehsullar').update({ kod: r.kod }).eq('id', r.id)); }
      }
      olcu = $('#eo', m).value; try { localStorage.setItem('etiket_olcu', olcu); } catch (_) {}
      S.etiket = { olcu, qn, kohne: !!($('#ekh', m) && $('#ekh', m).checked), qiymet: $('#eq', m).checked, firma: $('#ef', m).checked, list: [...sec.entries()].map(([id, n]) => ({ r: rows.find(x => x.id === id), n })) };
      closeModal(); S.cache = {}; location.hash = '#/etiket';
    } catch (er) { fail(er); $('#ecap', m).disabled = false; }
  };
}
async function pageEtiket() {
  const E = S.etiket;
  shell('', 'Barkod etiketləri', E ? `${E.list.reduce((a, x) => a + x.n, 0)} etiket · ${ETIKET_OLCU[E.olcu].ad}` : '',
    `<button class="btn" onclick="history.back()">← Geri</button><button class="btn primary" onclick="window.print()">${ico('print')}Çap et</button>`);
  if (!E) { $('#page').innerHTML = '<div class="card empty">Əvvəlcə "Məhsullar → Barkod etiketi" bölməsindən məhsul seçin</div>'; return; }
  const O = ETIKET_OLCU[E.olcu], a4 = E.olcu === 'a4';
  const firma = firmaAdi();
  const tek = r => `<div class="etk" style="width:${O.w}mm;height:${O.h}mm">
    ${E.firma ? `<div class="etk-f">${esc(firma)}</div>` : ''}
    <div class="etk-ad">${esc(r.ad)}</div>
    <div class="etk-bk">${barkodSvg(r.kod)}</div>
    ${E.qiymet ? (() => { const q1 = mQ(r, 1), qx = E.qn > 1 && mQ(r, E.qn) != null ? mQ(r, E.qn) : q1;
      return `<div class="etk-q">${E.kohne && qx !== q1 ? `<s class="etk-kq">${fmt(q1)} ₼</s> ` : ''}${fmt(qx)} ₼</div>`; })() : ''}</div>`;
  const hamisi = E.list.flatMap(x => Array.from({ length: x.n }, () => x.r));
  let st = $('#etkpage'); if (!st) { st = document.createElement('style'); st.id = 'etkpage'; document.head.appendChild(st); }
  st.textContent = a4 ? '@media print{@page{size:A4;margin:8mm 0 0 0} .topbar{display:none!important} .main{padding:0!important} body{background:#fff!important}}'
    : `@media print{@page{size:${O.w}mm ${O.h}mm;margin:0} .topbar{display:none!important} .main{padding:0!important} body{background:#fff!important} .etk-vereq{display:block!important;gap:0!important;padding:0!important;background:none!important} .etk{break-after:page;border:0!important;margin:0!important}}`;
  $('#page').innerHTML = `<div class="etk-vereq ${a4 ? 'a4' : ''}">${hamisi.map(tek).join('')}</div>
    <p class="muted no-print" style="font-size:13px;margin-top:14px">${a4 ? 'A4 üçün 70 × 37 mm-lik 24-lük yapışqan etiket vərəqi istifadə edin; çap pəncərəsində miqyas "100%" (Actual size) olsun.' : `Etiket printerində kağız ölçüsünü ${O.w} × ${O.h} mm seçin; çap pəncərəsində kənar boşluq "Yoxdur" (None) və miqyas "100%" olsun.`}</p>`;
}

/* =====================================================================
   SATIŞ ÇEKİ — 80 mm termal printer və ya A4
   ===================================================================== */
async function pageCek(id) {
  let olcu = 'a4'; try { olcu = localStorage.getItem('cek_olcu') || 'a4'; } catch (_) {}
  shell('', 'Satış çeki', '', `<button class="btn" onclick="history.back()">← Geri</button>
    <div class="seg" id="olcu"><button data-o="80" class="${olcu === '80' ? 'on' : ''}">Kiçik çek (80 mm)</button><button data-o="a4" class="${olcu === 'a4' ? 'on' : ''}">A4</button></div>
    <button class="btn primary" onclick="window.print()">${ico('print')}Çap / PDF</button>`);
  const [s, mallar, qr, A, sx] = await Promise.all([
    q(sb.from('v_satislar').select('*').eq('id', +id).single()),
    q(sb.from('satis_mallari').select('*').eq('satis_id', +id).order('id')),
    q(sb.from('v_qrafik').select('*').eq('id', +id).maybeSingle()), ayarlar(),
    q(sb.from('satislar').select('isci_id').eq('id', +id).single()).catch(() => ({})),
  ]);
  let satici = S.ad;
  if (sx && sx.isci_id) { try { const i = await q(sb.from('isciler').select('ad').eq('id', sx.isci_id).single()); satici = i.ad; } catch (_) {} }
  const setir = mallar.length ? mallar : [{ ad: s.mal || 'Mal', miqdar: 1, qiymet: s.deyer }];
  const cem = setir.reduce((a, x) => a + num(x.miqdar) * num(x.qiymet), 0);
  const endirim = Math.round((cem - num(s.deyer)) * 100) / 100;
  const kredit = num(s.deyer) - num(s.ilkin);
  const ay = qr && num(qr.ayliq) > 0 ? num(qr.ayliq) : 0;
  const ayS = ay ? Math.ceil(kredit / ay) : 0;
  const firma = A.firma_adi || firmaAdi();
  const draw = () => {
    const k = olcu === '80';
    let st = $('#cekpage'); if (!st) { st = document.createElement('style'); st.id = 'cekpage'; document.head.appendChild(st); }
    st.textContent = '@media print{.topbar{display:none!important} body,.main{background:#fff!important}}' + (k ? '@media print{@page{size:80mm auto;margin:3mm} .cek{width:auto!important;box-shadow:none!important;border:0!important;padding:0!important} .main{padding:0!important}}'
                       : '@media print{@page{size:A4;margin:14mm} .cek{box-shadow:none!important;border:0!important}}');
    const satirlar = setir.map(x => k
      ? `<div style="margin-top:6px">${esc(x.ad)}</div><div style="display:flex;justify-content:space-between"><span>${fmt(x.miqdar)} × ${fmt(x.qiymet, 2)}</span><b>${fmt(num(x.miqdar) * num(x.qiymet), 2)}</b></div>`
      : `<tr><td>${esc(x.ad)}</td><td class="n">${fmt(x.miqdar)}</td><td class="n">${fmt(x.qiymet, 2)}</td><td class="n"><b>${fmt(num(x.miqdar) * num(x.qiymet), 2)}</b></td></tr>`).join('');
    const sira = (a, b, guc) => `<div style="display:flex;justify-content:space-between;gap:10px;${guc ? 'font-weight:700;font-size:' + (k ? '15px' : '17px') : ''}"><span>${a}</span><span style="white-space:nowrap">${b}</span></div>`;
    const yekun = `${endirim > 0.001 ? sira('Cəm', man(cem)) + sira('Endirim', '−' + man(endirim)) : ''}
      ${sira('YEKUN', man(s.deyer), true)}
      ${s.odenis_usulu ? sira('Ödəniş üsulu', esc(s.odenis_usulu === 'Borc' ? 'Hissə-hissə' : s.odenis_usulu)) : ''}
      ${num(s.ilkin_pos) > 0 && num(s.ilkin_pos) < num(s.ilkin) ? sira('&nbsp;&nbsp;nağd', man(num(s.ilkin) - num(s.ilkin_pos))) + sira('&nbsp;&nbsp;kartla (POS)', man(s.ilkin_pos)) : ''}
      ${kredit > 0.001 ? sira('İlkin ödəniş (ödənildi)', man(s.ilkin)) + sira('<b>Kreditə qalan</b>', '<b>' + man(kredit) + '</b>') : sira('Ödənildi', man(s.deyer))}
      ${ay ? sira('Aylıq ödəniş', man(ay)) + sira('Müddət', ayS + ' ay') + (qr.ilk_odenis ? sira('Ödəniş tarixləri', `${fd(qr.ilk_odenis)} – ${fd(ayArtir(qr.ilk_odenis, ayS - 1))}`) : '') : ''}`;
    const vaxt = s.tarix === today() ? new Date().toTimeString().slice(0, 5) : '';
    $('#page').innerHTML = k ? `<div class="card cek" style="width:300px;margin:0 auto;padding:16px 14px;font-family:'Inter',monospace;font-size:12.5px;line-height:1.45;color:#000">
        <div style="text-align:center"><div style="font-size:16px;font-weight:700">${esc(firma)}</div>
        ${A.firma_unvan ? `<div>${esc(A.firma_unvan)}</div>` : ''}${A.firma_telefon ? `<div>Tel: ${esc(A.firma_telefon)}</div>` : ''}${A.firma_voen ? `<div>VÖEN: ${esc(A.firma_voen)}</div>` : ''}</div>
        <div style="border-top:1px dashed #000;margin:8px 0"></div>
        <div style="text-align:center;font-weight:700">SATIŞ ÇEKİ № ${esc(s.satis_no)}</div>
        ${sira('Tarix', fd(s.tarix) + (vaxt ? ' ' + vaxt : ''))}${sira('Müştəri', esc(s.musteri))}${s.telefon ? sira('Telefon', esc(s.telefon)) : ''}${sira('Satıcı', esc(satici))}
        <div style="border-top:1px dashed #000;margin:8px 0 2px"></div>${satirlar}
        <div style="border-top:1px dashed #000;margin:8px 0"></div>${yekun}
        <div style="border-top:1px dashed #000;margin:8px 0"></div>
        <div style="text-align:center">${esc(A.cek_altyazi || 'Təşəkkür edirik!')}</div></div>`
      : `<div class="card cek" style="max-width:720px;margin:0 auto;padding:32px 36px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;border-bottom:2px solid var(--brand);padding-bottom:12px">
          <div><div style="font-size:22px;font-weight:700;color:var(--brand);font-family:var(--serif)">${esc(firma)}</div><div class="muted" style="font-size:13px">${[A.firma_unvan, A.firma_telefon].filter(Boolean).map(esc).join(' · ')}${A.firma_voen ? '<br>VÖEN: ' + esc(A.firma_voen) : ''}</div></div>
          <div style="text-align:right"><div style="font-size:18px;font-weight:700">SATIŞ ÇEKİ</div><div>№ ${esc(s.satis_no)}</div><div class="muted">${fd(s.tarix)}${vaxt ? ' ' + vaxt : ''}</div></div></div>
        <div style="display:flex;justify-content:space-between;gap:16px;margin:16px 0;flex-wrap:wrap"><div><span class="muted">Müştəri:</span> <b>${esc(s.musteri)}</b>${s.telefon ? ' · ' + esc(s.telefon) : ''}${s.unvan ? '<br><span class="muted">' + esc(s.unvan) + '</span>' : ''}</div>
          <div><span class="muted">Satıcı:</span> ${esc(satici)}</div></div>
        <table class="t"><thead><tr><th>Məhsul</th><th class="n">Miqdar</th><th class="n">Qiymət</th><th class="n">Məbləğ</th></tr></thead><tbody>${satirlar}</tbody></table>
        <div style="max-width:330px;margin:16px 0 0 auto;display:grid;gap:5px">${yekun}</div>
        <p class="muted" style="text-align:center;margin-top:22px">${esc(A.cek_altyazi || 'Təşəkkür edirik!')}</p>
        ${imza('Satıcı (imza)', 'Alıcı (imza)')}</div>`;
  };
  $$('#olcu button').forEach(b => b.onclick = () => { olcu = b.dataset.o; try { localStorage.setItem('cek_olcu', olcu); } catch (_) {} $$('#olcu button').forEach(x => x.classList.toggle('on', x === b)); draw(); });
  draw();
}

/* =====================================================================
   RASXODLAR
   ===================================================================== */
const KATS = ['Material', 'Yanacaq', 'Nəqliyyat', 'Kirayə', 'Kommunal', 'Vergi', 'Digər'];

async function pageRasxodlar(params) {
  const ay = params.get('ay') || ayBasi(today());
  const aylar = await q(sb.from('v_aylar').select('ay').order('ay', { ascending: false }));
  shell('rasxodlar', 'Xərclər', ay === 'hamisi' ? 'Bütün aylar' : ayAdi(ay),
    `<input class="in search" id="axtar" placeholder="Axtar: açıqlama, kim">
     <select class="in" id="ay" style="width:auto"><option value="hamisi">Bütün aylar</option>${aylar.map(a => `<option value="${a.ay}" ${a.ay === ay ? 'selected' : ''}>${ayAdi(a.ay)}</option>`).join('')}</select>
     ${canWrite() ? `<button class="btn" id="idx">${ico('up')}İdxal</button><button class="btn primary" id="yeni">${ico('plus')}Yeni xərc</button>` : ''}
     <button class="btn" onclick="window.print()">${ico('print')}Çap / PDF</button>`);
  if (ay === 'hamisi') $('#ay').value = 'hamisi';
  $('#ay').onchange = e => location.hash = '#/rasxodlar?ay=' + e.target.value;
  if ($('#yeni')) $('#yeni').onclick = () => rasxodForm(null, ay);
  if ($('#idx')) $('#idx').onclick = () => rasxodIdxal();
  const rows = await all(() => {
    let b = sb.from('rasxodlar').select('*');
    if (ay !== 'hamisi') b = b.gte('tarix', ay).lte('tarix', aySonu(ay));
    return b.order('tarix').order('id');
  });
  const kat12 = await q(sb.from('v_rasxod_kateqoriya').select('*').order('ay', { ascending: false }));
  const draw = () => {
    const s = ($('#axtar').value || '').toLocaleLowerCase('az');
    const list = s ? rows.filter(r => [r.aciqlama, r.kim, r.kateqoriya].join(' ').toLocaleLowerCase('az').includes(s)) : rows;
    const cem = list.reduce((a, r) => a + num(r.mebleg), 0);
    const byKat = KATS.map(k => [k, list.filter(r => r.kateqoriya === k).reduce((a, r) => a + num(r.mebleg), 0)]);
    const aySirasi = [...new Set(kat12.map(k => k.ay))].slice(0, 12);
    $('.topbar .sub').textContent = `${ay === 'hamisi' ? 'Bütün aylar' : ayAdi(ay)} · ${list.length} xərc · cəmi ${man(cem)}`;
    $('#page').innerHTML = `
      <div class="grid two">
        <div class="tbl-wrap">${list.length ? `<table class="t">
          <thead><tr><th>Tarix</th><th>Açıqlama</th><th class="hide-m">Kim verib</th><th class="hide-m">Kateqoriya</th><th class="n">Məbləğ</th></tr></thead>
          <tbody>${list.map(r => `<tr class="${canWrite() ? 'click' : ''}" data-r="${r.id}"><td>${fd(r.tarix)}</td>
            <td><div class="cell-main">${esc(r.aciqlama || '—')}</div><div class="cell-sub">${esc(r.kateqoriya)}${r.kim ? ' · ' + esc(r.kim) : ''}</div></td>
            <td class="hide-m">${esc(r.kim || '')}</td><td class="hide-m"><span class="badge b-gray">${esc(r.kateqoriya)}</span></td><td class="n">${fmt(r.mebleg)}</td></tr>`).join('')}</tbody>
          <tfoot><tr><td colspan="2">${list.length} xərc</td><td class="hide-m"></td><td class="hide-m"></td><td class="n">${fmt(cem)}</td></tr></tfoot></table>`
          : '<div class="empty">Bu dövrdə xərc yoxdur</div>'}</div>
        <div>
          <div class="card"><h3>Kateqoriyalar üzrə</h3><table class="t"><tbody>${byKat.map(([k, v]) => `<tr><td>${k}</td><td class="n">${man(v)}</td></tr>`).join('')}</tbody>
            <tfoot><tr><td>Cəm</td><td class="n">${man(cem)}</td></tr></tfoot></table></div>
          <div class="card" style="margin-top:16px;padding:0;overflow:auto"><h3 style="padding:18px 20px 0">Son aylar</h3><table class="t">
            <thead><tr><th>Ay</th><th class="n">Material</th><th class="n">Digər xərclər</th><th class="n">Cəm</th></tr></thead>
            <tbody>${aySirasi.map(a => { const r = kat12.filter(k => k.ay === a); const mat = r.filter(k => k.kateqoriya === 'Material').reduce((x, k) => x + num(k.cem), 0); const c = r.reduce((x, k) => x + num(k.cem), 0);
              return `<tr class="click" data-ay="${a}"><td style="white-space:nowrap">${ayAdi(a)}</td><td class="n">${fmt(mat)}</td><td class="n">${fmt(c - mat)}</td><td class="n"><b>${fmt(c)}</b></td></tr>`; }).join('')}</tbody></table></div>
        </div>
      </div>`;
    $$('[data-ay]').forEach(tr => tr.onclick = () => location.hash = '#/rasxodlar?ay=' + tr.dataset.ay);
    if (canWrite()) $$('[data-r]').forEach(tr => tr.onclick = () => rasxodForm(rows.find(r => r.id === +tr.dataset.r), ay));
  };
  $('#axtar').oninput = draw;
  draw();
}

async function rasxodForm(r, ay) {
  const kimler = S.cache.kimler || (S.cache.kimler = [...new Set((await q(sb.from('rasxodlar').select('kim').order('id', { ascending: false }).range(0, 999))).map(x => x.kim).filter(Boolean))]);
  const defTarix = r ? r.tarix : (ay && ay !== 'hamisi' && ayBasi(today()) !== ay ? ay : today());
  const m = modal(r ? 'Xərci düzəlt' : 'Yeni xərc', `<form id="rf">
    <div class="field"><label class="f">Açıqlama</label><input class="in" name="a" value="${esc(r ? r.aciqlama || '' : '')}" placeholder="məs. Laminat, Fariz üçün" required></div>
    <div class="row2"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${defTarix}" required></div>
    <div class="field"><label class="f">Məbləğ</label><input class="in" type="number" step="0.01" min="0.01" name="m" value="${r ? r.mebleg : ''}" required></div></div>
    <div class="row2"><div class="field"><label class="f">Kateqoriya</label><select class="in" name="k">${KATS.map(k => `<option ${(r ? r.kateqoriya : 'Material') === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
    <div class="field"><label class="f">Kim verib</label><input class="in" name="kim" list="kimler" value="${esc(r ? r.kim || '' : (kimler[0] || ''))}"><datalist id="kimler">${kimler.map(k => `<option value="${esc(k)}">`).join('')}</datalist></div></div>
    </form>`,
    `${r ? '<button class="btn danger" id="sil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#rf', m);
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const row = { aciqlama: f.a.value.trim(), tarix: f.t.value, mebleg: num(f.m.value), kateqoriya: f.k.value, kim: f.kim.value.trim() || null };
    $('#ok', m).disabled = true;
    try {
      if (r) await q(sb.from('rasxodlar').update(row).eq('id', r.id)); else await q(sb.from('rasxodlar').insert(row));
      closeModal(); toast(r ? 'Xərc yeniləndi' : 'Xərc yazıldı'); refresh();
    } catch (er) { fail(er); $('#ok', m).disabled = false; }
  };
  if ($('#sil', m)) $('#sil', m).onclick = async () => {
    if (!await tesdiq('Bu xərc silinsin?')) return;
    try { await q(sb.from('rasxodlar').delete().eq('id', r.id)); closeModal(); toast('Xərc silindi'); refresh(); } catch (er) { fail(er); }
  };
}

/* =====================================================================
   İŞÇİLƏR — hesablama köməkçiləri
   ===================================================================== */
async function isciMelumati() {
  if (S.cache.isci) return S.cache.isci;
  const [isc, dov, ode, deg] = await Promise.all([
    q(sb.from('v_isciler').select('*').order('id')),
    all(() => sb.from('v_isci_dovrleri').select('*').order('isci_id').order('dovr')),
    all(() => sb.from('isci_odenisleri').select('*').order('tarix').order('id')),
    q(sb.from('maas_deyisiklikleri').select('*').order('tarixden').order('id')),
  ]);
  return (S.cache.isci = { isc, dov, ode, deg });
}

// İşçinin bütün əməliyyatları tarix sırası ilə, işləyən qalıqla
function hesabHereketi(isci, D) {
  const ev = [];
  D.dov.filter(d => d.isci_id === isci.id).forEach(d => ev.push({ t: d.tarix, s: 0, id: d.dovr, ad: `Maaş hesablandı (dövr ${d.dovr})`, hes: num(d.maas), ver: 0 }));
  D.ode.filter(o => o.isci_id === isci.id).forEach(o => ev.push({
    t: o.tarix, s: 1, id: o.id, odenis: o, ad: o.nov + (o.qeyd ? ' — ' + o.qeyd : ''),
    hes: o.nov === 'Bonus' ? num(o.mebleg) : 0, ver: o.nov === 'Bonus' ? 0 : num(o.mebleg) }));
  ev.sort((a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : (a.s - b.s) || (a.id - b.id));
  let q2 = 0; ev.forEach(e => { q2 += e.hes - e.ver; e.qaliq = q2; });
  return ev;
}

function buDovrdeGoturdu(isci, D) {
  if (isci.nov === 'Sahib' || !isci.dovr_sayi) return null;
  const son = D.dov.filter(d => d.isci_id === isci.id).slice(-1)[0];
  if (!son) return null;
  return D.ode.filter(o => o.isci_id === isci.id && o.tarix >= son.tarix && ['Avans', 'Maaş'].includes(o.nov)).reduce((a, o) => a + num(o.mebleg), 0);
}

/* =====================================================================
   İŞÇİLƏR
   ===================================================================== */
async function pageIsciler(params) {
  const fil = params.get('f') || 'isleyen';
  shell('isciler', 'İşçilər', '', `<div class="seg" id="fil">${[['isleyen', 'İşləyənlər'], ['hamisi', 'Hamısı']].map(([k, t]) => `<button data-f="${k}" class="${fil === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    ${canWrite() ? `<button class="btn green" id="ode">${ico('plus')}Ödəniş yaz</button><button class="btn primary" id="yeni">${ico('plus')}Yeni işçi</button>` : ''}`);
  iscTabBagla('isciler');
  $$('#fil button').forEach(b => b.onclick = () => location.hash = '#/isciler?f=' + b.dataset.f);
  if ($('#yeni')) $('#yeni').onclick = () => isciForm(null);
  if ($('#ode')) $('#ode').onclick = () => odenisForm(null);
  const D = await isciMelumati();
  let list = D.isc.slice();
  if (fil === 'isleyen') list = list.filter(i => i.status === 'İşləyir');
  list.sort((a, b) => (a.nov === b.nov ? 0 : a.nov === 'Sahib' ? 1 : -1) || (a.status === b.status ? 0 : a.status === 'İşləyir' ? -1 : 1) || a.id - b.id);
  const isleyenVer = D.isc.filter(i => i.nov === 'İşçi' && i.status === 'İşləyir').reduce((a, i) => a + num(i.verilecek), 0);
  const sahibCem = D.isc.filter(i => i.nov === 'Sahib').reduce((a, i) => a + num(i.goturduyu), 0);
  $('.topbar .sub').textContent = `${list.length} nəfər`;
  const gun = d => { if (!d) return ''; const n = Math.round((new Date(d) - new Date(today())) / 864e5); return n === 0 ? 'bu gün' : n > 0 ? `${n} gün qalıb` : `${-n} gün keçib`; };
  $('#page').innerHTML = `
    <div class="grid kpis" style="margin-bottom:16px">
      <div class="card kpi"><div class="lbl">İşləyən işçilərə veriləcək</div><div class="val ${isleyenVer < 0 ? 'neg' : ''}">${man(isleyenVer)}</div>${isleyenVer < 0 ? '<div class="cmp">Mənfi — işçilər artıq götürüb</div>' : ''}</div>
      <div class="card kpi"><div class="lbl">İşləyən işçi sayı</div><div class="val">${D.isc.filter(i => i.nov === 'İşçi' && i.status === 'İşləyir').length}</div></div>
      <div class="card kpi"><div class="lbl">Aylıq maaş fondu</div><div class="val">${man(D.isc.filter(i => i.nov === 'İşçi' && i.status === 'İşləyir').reduce((a, i) => a + num(i.cari_maas), 0))}</div></div>
      <div class="card kpi"><div class="lbl">Direktor götürmələri (cəmi)</div><div class="val">${man(sahibCem)}</div></div>
    </div>
    <div class="tbl-wrap"><table class="t">
      <thead><tr><th>Ad Soyad</th><th class="hide-m">Vəzifə</th><th class="hide-m">İşə giriş</th><th class="n">Maaş</th><th class="hide-m">Növbəti maaş günü</th><th class="n hide-m">Bu dövrdə götürüb</th><th class="n">Veriləcək</th><th class="hide-m">Status</th></tr></thead>
      <tbody>${list.map(i => { const bd = buDovrdeGoturdu(i, D); return `<tr class="click" data-i="${i.id}">
        <td><div class="cell-main">${esc(i.ad)}</div><div class="cell-sub">${i.nov === 'Sahib' ? 'Direktor' : esc(i.vezife || '')}</div></td>
        <td class="hide-m">${esc(i.vezife || '')}</td><td class="hide-m">${fd(i.ise_giris)}</td>
        <td class="n">${i.nov === 'Sahib' ? '—' : fmt(i.cari_maas)}</td>
        <td class="hide-m">${i.novbeti_maas_gunu ? `${fd(i.novbeti_maas_gunu)} <span class="muted">(${gun(i.novbeti_maas_gunu)})</span>` : '—'}</td>
        <td class="n hide-m">${bd == null ? '—' : fmt(bd)}</td>
        <td class="n">${i.nov === 'Sahib' ? `<span class="muted">götürüb ${fmt(i.goturduyu)}</span>` : `<b class="${num(i.verilecek) < 0 ? 'neg' : ''}">${fmt(i.verilecek)}</b>`}</td>
        <td class="hide-m">${i.status === 'İşləyir' ? '<span class="badge b-green">İşləyir</span>' : `<span class="badge b-gray">Çıxıb ${fd(i.cixis)}</span>`}</td></tr>`; }).join('')}</tbody>
    </table></div>
    <p class="muted" style="font-size:13px">Maaş dövrü hər işçinin işə giriş günündən hesablanır (məs. 10-u girib — hər ayın 10-u maaş günüdür). İşçinin üzərinə klikləyin — hesab çıxarışı açılacaq.</p>`;
  $$('[data-i]').forEach(tr => tr.onclick = () => location.hash = '#/cixaris/' + tr.dataset.i);
}

async function isciForm(i) {
  const D = await isciMelumati();
  const deg = i ? D.deg.filter(d => d.isci_id === i.id) : [];
  const m = modal(i ? `İşçi — ${esc(i.ad)}` : 'Yeni işçi', `<form id="if">
    <div class="row2"><div class="field"><label class="f">Ad Soyad</label><input class="in" name="ad" value="${esc(i ? i.ad : '')}" required></div>
    <div class="field"><label class="f">Vəzifə</label><input class="in" name="v" value="${esc(i ? i.vezife || '' : '')}" list="vez"><datalist id="vez">${[...new Set(D.isc.map(x => x.vezife).filter(Boolean))].map(v => `<option value="${esc(v)}">`).join('')}</datalist></div></div>
    <div class="row2"><div class="field"><label class="f">İşə giriş tarixi</label><input class="in" type="date" name="g" value="${i ? i.ise_giris || '' : today()}" required></div>
    <div class="field"><label class="f">Başlanğıc maaş</label><input class="in" type="number" step="0.01" min="0" name="m" value="${i ? i.baslangic_maas : ''}" required></div></div>
    <div class="row2"><div class="field"><label class="f">Növ</label><select class="in" name="n"><option ${!i || i.nov === 'İşçi' ? 'selected' : ''}>İşçi</option><option value="Sahib" ${i && i.nov === 'Sahib' ? 'selected' : ''}>Direktor</option></select></div>
    <div class="field"><label class="f">Çıxış tarixi (işdən çıxıbsa)</label><input class="in" type="date" name="c" value="${i ? i.cixis || '' : ''}"></div></div>
    <div class="row2"><div class="field"><label class="f">Satışdan bonus, % <span class="muted" style="font-weight:400">(satıcıdırsa)</span></label><input class="in" type="number" step="0.1" min="0" name="sf" value="${i ? num(i.satis_faizi) : 0}"></div><div></div></div>
    </form>
    ${i ? `<h4 style="margin:10px 0 8px">Maaş dəyişiklikləri</h4>
      ${deg.length ? `<table class="t" style="margin-bottom:10px"><tbody>${deg.map(d => `<tr><td>${fd(d.tarixden)}-dən</td><td class="n">${fmt(d.maas)}</td><td class="n"><button class="btn sm danger" data-dd="${d.id}">Sil</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">Maaş dəyişikliyi yoxdur.</p>'}
      <form id="df" class="row2" style="align-items:end;background:#faf4ea;padding:12px;border-radius:10px">
        <div class="field" style="margin:0"><label class="f">Tarixdən</label><input class="in" type="date" name="t" value="${today()}" required></div>
        <div class="field" style="margin:0"><label class="f">Yeni maaş</label><div style="display:flex;gap:8px"><input class="in" type="number" step="0.01" min="0" name="m" required><button class="btn">Əlavə et</button></div></div>
      </form>` : ''}`,
    `${i ? '<button class="btn danger" id="sil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#if', m);
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const row = { ad: f.ad.value.trim(), vezife: f.v.value.trim() || null, ise_giris: f.g.value, baslangic_maas: num(f.m.value), nov: f.n.value, cixis: f.c.value || null, satis_faizi: num(f.sf.value) };
    try {
      if (i) await q(sb.from('isciler').update(row).eq('id', i.id)); else await q(sb.from('isciler').insert(row));
      closeModal(); toast(i ? 'İşçi yeniləndi' : 'İşçi əlavə olundu'); refresh();
    } catch (er) { fail(er.message && er.message.includes('duplicate') ? { message: 'Bu adda işçi artıq var' } : er); }
  };
  const df = $('#df', m);
  if (df) df.onsubmit = async e => {
    e.preventDefault();
    try { await q(sb.from('maas_deyisiklikleri').insert({ isci_id: i.id, tarixden: df.t.value, maas: num(df.m.value) })); toast('Maaş dəyişikliyi yazıldı'); S.cache = {}; isciForm((await isciMelumati()).isc.find(x => x.id === i.id)); }
    catch (er) { fail(er); }
  };
  $$('[data-dd]', m).forEach(b => b.onclick = async () => {
    if (!await tesdiq('Bu maaş dəyişikliyi silinsin?')) return;
    try { await q(sb.from('maas_deyisiklikleri').delete().eq('id', +b.dataset.dd)); S.cache = {}; isciForm((await isciMelumati()).isc.find(x => x.id === i.id)); } catch (er) { fail(er); }
  });
  if ($('#sil', m)) $('#sil', m).onclick = async () => {
    if (D.ode.some(o => o.isci_id === i.id)) { toast('Bu işçi üzrə ödənişlər qeydə alınıb, ona görə silinə bilməz. Əvəzinə işdən çıxma tarixini qeyd edin.', 5000); return; }
    if (!await tesdiq(`${i.ad} silinsin?`)) return;
    try { await q(sb.from('isciler').delete().eq('id', i.id)); closeModal(); toast('Silindi'); location.hash = '#/isciler'; refresh(); } catch (er) { fail(er); }
  };
}

/* =====================================================================
   ÖDƏNİŞLƏR (avans, maaş, bonus, cərimə)
   ===================================================================== */
const ODENIS_NOV = ['Avans', 'Maaş', 'Bonus', 'Cərimə'];

async function pageOdenisler(params) {
  const ay = params.get('ay') || ayBasi(today());
  const isciId = params.get('i') || '';
  const D = await isciMelumati();
  const aylar = await q(sb.from('v_aylar').select('ay').order('ay', { ascending: false }));
  const setHash = (k, v) => { const p = new URLSearchParams({ ay, i: isciId }); p.set(k, v); location.hash = '#/odenisler?' + p.toString(); };
  shell('isciler', 'İşçi ödənişləri', '', `
    <select class="in" id="isc" style="width:auto"><option value="">Bütün işçilər</option>${D.isc.map(i => `<option value="${i.id}" ${String(i.id) === isciId ? 'selected' : ''}>${esc(i.ad)}${i.status === 'Çıxıb' ? ' (çıxıb)' : ''}</option>`).join('')}</select>
    <select class="in" id="ay" style="width:auto"><option value="hamisi">Bütün aylar</option>${aylar.map(a => `<option value="${a.ay}" ${a.ay === ay ? 'selected' : ''}>${ayAdi(a.ay)}</option>`).join('')}</select>
    ${canWrite() ? `<button class="btn green" id="yeni">${ico('plus')}Ödəniş yaz</button>` : ''}
    <button class="btn" onclick="window.print()">${ico('print')}Çap</button>`);
  iscTabBagla('odenisler');
  if (ay === 'hamisi') $('#ay').value = 'hamisi';
  $('#ay').onchange = e => setHash('ay', e.target.value);
  $('#isc').onchange = e => setHash('i', e.target.value);
  if ($('#yeni')) $('#yeni').onclick = () => odenisForm(null, isciId ? +isciId : null);
  // hər ödənişdən sonrakı qalıq
  const sonra = {};
  D.isc.forEach(i => hesabHereketi(i, D).forEach(e => { if (e.odenis) sonra[e.odenis.id] = e.qaliq; }));
  const ad = Object.fromEntries(D.isc.map(i => [i.id, i]));
  let list = D.ode.filter(o => (!isciId || String(o.isci_id) === isciId) && (ay === 'hamisi' || (o.tarix >= ay && o.tarix <= aySonu(ay))));
  list = list.slice().reverse();
  const cem = n => list.filter(o => n.includes(o.nov)).reduce((a, o) => a + num(o.mebleg), 0);
  $('.topbar .sub').textContent = `${isciId ? ad[isciId].ad + ' · ' : ''}${ay === 'hamisi' ? 'Bütün aylar' : ayAdi(ay)} · ${list.length} ödəniş`;
  $('#page').innerHTML = `
    <div class="grid kpis" style="margin-bottom:16px">
      <div class="card kpi"><div class="lbl">Avans + maaş</div><div class="val">${man(cem(['Avans', 'Maaş']))}</div></div>
      <div class="card kpi"><div class="lbl">Bonus</div><div class="val">${man(cem(['Bonus']))}</div></div>
      <div class="card kpi"><div class="lbl">Cərimə</div><div class="val">${man(cem(['Cərimə']))}</div></div>
      <div class="card kpi"><div class="lbl">Ödəniş sayı</div><div class="val">${list.length}</div></div>
    </div>
    <div class="tbl-wrap">${list.length ? `<table class="t">
      <thead><tr><th>Tarix</th><th>İşçi</th><th>Növ</th><th class="n">Məbləğ</th><th class="hide-m">Qeyd</th><th class="n">Sonrakı qalıq</th></tr></thead>
      <tbody>${list.map(o => { const i = ad[o.isci_id]; const qq = sonra[o.id]; return `<tr class="${canWrite() ? 'click' : ''}" data-o="${o.id}"><td>${fd(o.tarix)}</td>
        <td><div class="cell-main">${esc(i ? i.ad : '?')}</div><div class="cell-sub">${esc(i ? i.vezife || '' : '')}</div></td>
        <td><span class="badge ${o.nov === 'Bonus' ? 'b-green' : o.nov === 'Cərimə' ? 'b-red' : o.nov === 'Maaş' ? 'b-blue' : 'b-gray'}">${o.nov}</span></td>
        <td class="n">${fmt(o.mebleg)}</td><td class="hide-m">${esc(o.qeyd || '')}</td>
        <td class="n">${i && i.nov === 'Sahib' ? '—' : `<span class="${qq < 0 ? 'neg' : ''}">${fmt(qq)}</span>`}</td></tr>`; }).join('')}</tbody></table>`
      : '<div class="empty">Bu seçimə uyğun ödəniş yoxdur</div>'}</div>
    <p class="muted" style="font-size:13px">"Sonrakı qalıq" — həmin ödənişdən sonra işçiyə ödənilməli məbləğ (mənfi qalıq artıq ödənilmiş məbləği göstərir).</p>`;
  if (canWrite()) $$('[data-o]').forEach(tr => tr.onclick = () => odenisForm(D.ode.find(o => o.id === +tr.dataset.o)));
}

async function odenisForm(o, isciId) {
  const D = await isciMelumati();
  const aktiv = D.isc.filter(i => i.status === 'İşləyir' || (o && i.id === o.isci_id) || i.id === isciId);
  const m = modal(o ? 'Ödənişi düzəlt' : 'Ödəniş yaz', `<form id="of">
    <div class="field"><label class="f">İşçi</label><select class="in" name="i" required><option value="">— seçin —</option>${aktiv.map(i => `<option value="${i.id}" ${(o ? o.isci_id : isciId) === i.id ? 'selected' : ''}>${esc(i.ad)}${i.vezife ? ' — ' + esc(i.vezife) : ''}</option>`).join('')}</select></div>
    <div id="qinfo" class="muted" style="margin:-6px 0 12px"></div>
    <div class="row2"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${o ? o.tarix : today()}" required></div>
    <div class="field"><label class="f">Məbləğ</label><input class="in" type="number" step="0.01" min="0.01" name="m" value="${o ? o.mebleg : ''}" required></div></div>
    <div class="field"><label class="f">Növ</label><div class="seg" id="nov">${ODENIS_NOV.map(n => `<button type="button" data-n="${n}" class="${(o ? o.nov : 'Avans') === n ? 'on' : ''}">${n}</button>`).join('')}</div></div>
    <div class="field"><label class="f">Qeyd (istəyə bağlı)</label><input class="in" name="q" value="${esc(o ? o.qeyd || '' : '')}"></div>
    <div id="sonra" style="background:#faf4ea;border-radius:10px;padding:10px 12px;display:none"></div></form>`,
    `${o ? '<button class="btn danger" id="sil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn green" id="ok">Yadda saxla</button>`);
  const f = $('#of', m); let nov = o ? o.nov : 'Avans';
  const info = () => {
    const i = D.isc.find(x => x.id === +f.i.value);
    if (!i) { $('#qinfo', m).textContent = ''; $('#sonra', m).style.display = 'none'; return; }
    if (i.nov === 'Sahib') { $('#qinfo', m).textContent = `Direktor — cəmi götürüb: ${man(i.goturduyu)}`; $('#sonra', m).style.display = 'none'; return; }
    const indi = num(i.verilecek) + (o && o.isci_id === i.id ? (o.nov === 'Bonus' ? -num(o.mebleg) : num(o.mebleg)) : 0);
    $('#qinfo', m).innerHTML = `Hazırda veriləcək: <b class="${indi < 0 ? 'neg' : ''}">${man(indi)}</b> · aylıq maaş ${man(i.cari_maas)}`;
    const mb = num(f.m.value);
    if (mb > 0) { const s2 = indi + (nov === 'Bonus' ? mb : -mb); $('#sonra', m).style.display = ''; $('#sonra', m).innerHTML = `Bu ödənişdən sonra qalıq: <b class="${s2 < 0 ? 'neg' : 'pos'}">${man(s2)}</b>${s2 < 0 ? ' — işçi artıq götürmüş olacaq' : ''}`; }
    else $('#sonra', m).style.display = 'none';
  };
  f.i.onchange = info; f.m.oninput = info;
  $$('#nov button', m).forEach(b => b.onclick = () => { nov = b.dataset.n; $$('#nov button', m).forEach(x => x.classList.toggle('on', x === b)); info(); });
  info();
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const row = { isci_id: +f.i.value, tarix: f.t.value, mebleg: num(f.m.value), nov, qeyd: f.q.value.trim() || null };
    $('#ok', m).disabled = true;
    try {
      if (o) await q(sb.from('isci_odenisleri').update(row).eq('id', o.id)); else await q(sb.from('isci_odenisleri').insert(row));
      closeModal(); toast(o ? 'Ödəniş yeniləndi' : 'Ödəniş yazıldı'); refresh();
    } catch (er) { fail(er); $('#ok', m).disabled = false; }
  };
  if ($('#sil', m)) $('#sil', m).onclick = async () => {
    if (!await tesdiq('Bu ödəniş silinsin?')) return;
    try { await q(sb.from('isci_odenisleri').delete().eq('id', o.id)); closeModal(); toast('Ödəniş silindi'); refresh(); } catch (er) { fail(er); }
  };
}

/* =====================================================================
   İŞÇİ ÇIXARIŞI (tarix aralığı ilə)
   ===================================================================== */
async function pageCixaris(id, params) {
  const D = await isciMelumati();
  const isci = D.isc.find(i => String(i.id) === String(id)) || D.isc.find(i => i.status === 'İşləyir' && i.nov === 'İşçi');
  const d1 = params.get('d1') || '', d2 = params.get('d2') || '';
  shell('isciler', 'İşçi çıxarışı', '', '');
  if (!isci) { $('#page').innerHTML = '<div class="card empty">İşçi yoxdur</div>'; return; }
  const ev = hesabHereketi(isci, D);
  const evvel = ev.filter(e => d1 && e.t < d1);
  const aralig = ev.filter(e => (!d1 || e.t >= d1) && (!d2 || e.t <= d2));
  const acilis = evvel.length ? evvel[evvel.length - 1].qaliq : 0;
  const hes = aralig.reduce((a, e) => a + e.hes, 0), ver = aralig.reduce((a, e) => a + e.ver, 0);
  const son = acilis + hes - ver;
  const sahib = isci.nov === 'Sahib';
  $('.topbar').innerHTML = `<div><h2>${esc(isci.ad)}</h2><div class="sub">${sahib ? 'Direktor' : esc(isci.vezife || '')} · işə giriş ${fd(isci.ise_giris)}${isci.status === 'Çıxıb' ? ' · çıxıb ' + fd(isci.cixis) : ''} · çıxarış tarixi ${fd(today())}</div></div>
    <div class="tools no-print">
      <select class="in" id="isc" style="width:auto">${D.isc.map(i => `<option value="${i.id}" ${i.id === isci.id ? 'selected' : ''}>${esc(i.ad)}${i.status === 'Çıxıb' ? ' (çıxıb)' : ''}</option>`).join('')}</select>
      <label class="muted" style="font-size:13px">Tarixdən</label><input class="in" type="date" id="d1" value="${d1}" style="width:auto">
      <label class="muted" style="font-size:13px">Tarixədək</label><input class="in" type="date" id="d2" value="${d2}" style="width:auto">
      ${d1 || d2 ? '<button class="btn" id="sifirla">Hamısı</button>' : ''}
      ${canWrite() ? `<button class="btn green" id="ode">${ico('plus')}Ödəniş</button><button class="btn" id="ed">Düzəlt</button>` : ''}
      <button class="btn primary" onclick="window.print()">${ico('print')}PDF / Çap</button></div>`;
  const go = (iid, a, b) => { const p = new URLSearchParams(); if (a) p.set('d1', a); if (b) p.set('d2', b); location.hash = `#/cixaris/${iid}` + (p.toString() ? '?' + p : ''); };
  iscTabBagla('cixaris');
  $('#isc').onchange = e => go(e.target.value, d1, d2);
  $('#d1').onchange = e => go(isci.id, e.target.value, $('#d2').value);
  $('#d2').onchange = e => go(isci.id, $('#d1').value, e.target.value);
  if ($('#sifirla')) $('#sifirla').onclick = () => go(isci.id, '', '');
  if ($('#ode')) $('#ode').onclick = () => odenisForm(null, isci.id);
  if ($('#ed')) $('#ed').onclick = () => isciForm(isci);
  const dovrStr = d1 || d2 ? `${d1 ? fd(d1) : 'əvvəldən'} — ${d2 ? fd(d2) : 'bu günədək'}` : 'Bütün dövr';
  let rows = '';
  if (d1) rows += `<tr><td>${fd(d1)}</td><td><b>Əvvəlki dövrdən qalıq</b></td><td class="n"></td><td class="n"></td><td class="n"><b>${fmt(acilis)}</b></td></tr>`;
  rows += aralig.map(e => `<tr><td>${fd(e.t)}</td><td>${esc(e.ad)}</td><td class="n">${e.hes ? fmt(e.hes) : ''}</td><td class="n">${e.ver ? fmt(e.ver) : ''}</td><td class="n ${e.qaliq < 0 ? 'neg' : ''}">${fmt(e.qaliq)}</td></tr>`).join('');
  $('#page').innerHTML = `
    <div class="grid kpis">
      <div class="card kpi"><div class="lbl">Dövr</div><div class="val" style="font-size:17px;margin-top:10px">${dovrStr}</div><div class="cmp">${sahib ? '' : 'Aylıq maaş ' + man(isci.cari_maas)}</div></div>
      <div class="card kpi"><div class="lbl">${sahib ? 'Bonus' : 'Hesablanmış (maaş + bonus)'}</div><div class="val">${man(hes)}</div>${d1 ? `<div class="cmp">Dövrün əvvəlinə qalıq: ${man(acilis)}</div>` : ''}</div>
      <div class="card kpi"><div class="lbl">${sahib ? 'Götürüb' : 'Verilən və tutulan'}</div><div class="val">${man(ver)}</div></div>
      <div class="card kpi"><div class="lbl">${sahib ? 'Qalıq' : d2 ? 'Dövr sonu qalıq' : 'VERİLƏCƏK QALIQ'}</div><div class="val ${son < 0 ? 'neg' : 'pos'}">${man(son)}</div><div class="cmp">${son < 0 && !sahib ? 'Mənfi — işçi artıq götürüb' : (isci.novbeti_maas_gunu ? 'Növbəti maaş günü: ' + fd(isci.novbeti_maas_gunu) : '')}</div></div>
    </div>
    <div class="tbl-wrap" style="margin-top:16px"><table class="t">
      <thead><tr><th>Tarix</th><th>Əməliyyat</th><th class="n">Hesablandı</th><th class="n">Verildi / tutuldu</th><th class="n">Qalıq</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="5" class="empty">Bu dövrdə əməliyyat yoxdur</td></tr>'}</tbody>
      <tfoot><tr><td colspan="2">Cəm</td><td class="n">${fmt(hes)}</td><td class="n">${fmt(ver)}</td><td class="n sabit">${fmt(son)}</td></tr></tfoot></table></div>`;
}

/* =====================================================================
   KASSA
   ===================================================================== */
async function pageKassa() {
  await pageKassa0();
  try { await kassaBaglanis(); } catch (er) { console.warn(er); }
}
async function kassaBaglanis() {
  const w = canWrite();
  const [hes, son] = await Promise.all([q(sb.rpc('kassa_qaliq', { t: today() })), q(sb.from('kassa_baglanislari').select('*').order('tarix', { ascending: false }).limit(31))]);
  const bu = son.find(x => x.tarix === today());
  const card = document.createElement('div'); card.className = 'card'; card.style.marginBottom = '16px';
  card.innerHTML = `<h3>Günün bağlanışı — ${fd(today())}</h3>
    <div class="grid two" style="gap:16px;align-items:end">
      <div class="info" style="margin:0"><div><span>Proqrama görə kassada</span><b>${man(hes)}</b></div>
        <div><span>Sayılan pul</span><b>${bu ? man(bu.sayilan) : '—'}</b></div>
        <div><span>Fərq</span><b class="${bu && Math.abs(num(bu.sayilan) - num(bu.hesablanan)) > 0.009 ? 'neg' : 'pos'}">${bu ? (num(bu.sayilan) - num(bu.hesablanan) > 0 ? '+' : '') + man(num(bu.sayilan) - num(bu.hesablanan)) : '—'}</b></div></div>
      ${w ? `<form id="kbf" style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap"><div class="field" style="margin:0;flex:1;min-width:140px"><label class="f">Kassada sayılan pul</label><input class="in" type="number" step="0.01" name="s" value="${bu ? bu.sayilan : ''}" required></div>
        <div class="field" style="margin:0;flex:2;min-width:160px"><label class="f">Qeyd</label><input class="in" name="q" value="${esc(bu && bu.qeyd || '')}" placeholder="məs. 20 ₼ xırda pul banka verildi"></div>
        <button class="btn primary">${bu ? 'Yenilə' : 'Günü bağla'}</button></form>` : ''}</div>
    <div class="muted" id="kbfark" style="font-size:13px;margin-top:8px"></div>
    ${son.length ? `<details style="margin-top:10px"><summary style="cursor:pointer;font-size:13.5px">Son bağlanışlar</summary><table class="t" style="margin-top:8px"><thead><tr><th>Tarix</th><th class="n">Proqram</th><th class="n">Sayılan</th><th class="n">Fərq</th><th>Qeyd</th><th>Kim</th></tr></thead><tbody>
      ${son.map(x => { const d = num(x.sayilan) - num(x.hesablanan); return `<tr><td>${fd(x.tarix)}</td><td class="n">${fmt(x.hesablanan)}</td><td class="n">${fmt(x.sayilan)}</td><td class="n ${Math.abs(d) > 0.009 ? 'neg' : 'pos'}">${d > 0 ? '+' : ''}${fmt(d)}</td><td>${esc(x.qeyd || '')}</td><td class="muted">${esc(x.kim || '')}</td></tr>`; }).join('')}</tbody></table></details>` : ''}`;
  $('#page').prepend(card);
  const f = $('#kbf', card);
  if (f) {
    f.s.oninput = () => { const d = num(f.s.value) - num(hes); $('#kbfark', card).innerHTML = f.s.value === '' ? '' : Math.abs(d) < 0.01 ? '<span class="pos">Kassa düz gəlir</span>' : `<span class="neg">${d > 0 ? 'Artıq' : 'Əskik'}: ${man(Math.abs(d))}</span>`; };
    f.onsubmit = async e => {
      e.preventDefault();
      try {
        if (bu) await q(sb.from('kassa_baglanislari').update({ hesablanan: hes, sayilan: num(f.s.value), qeyd: f.q.value.trim() || null, kim: S.ad }).eq('id', bu.id));
        else await q(sb.from('kassa_baglanislari').insert({ tarix: today(), hesablanan: hes, sayilan: num(f.s.value), qeyd: f.q.value.trim() || null, kim: S.ad }));
        toast('Gün bağlandı'); route();
      } catch (er) { fail(er); }
    };
  }
}
async function pageKassa0() {
  const w = canWrite();
  shell('kassa', 'Kassa', 'Nağd vəsaitlərin mədaxil və məxarici (faktiki hərəkət tarixinə görə)',
    `${w ? `<button class="btn green" id="emel">${ico('plus')}Digər əməliyyat</button><button class="btn" id="ayar">Başlanğıc</button>` : ''}
     <button class="btn" onclick="window.print()">${ico('print')}Çap / PDF</button>`);
  if ($('#emel')) $('#emel').onclick = () => digerForm(null);
  const [aylar, diger, ayar] = await Promise.all([
    q(sb.from('v_kassa').select('*').order('ay')),
    q(sb.from('kassa_diger').select('*').order('tarix', { ascending: false }).order('id', { ascending: false })),
    q(sb.from('ayarlar').select('*')),
  ]);
  const A = Object.fromEntries(ayar.map(a => [a.acar, a.deyer]));
  const son = aylar[aylar.length - 1] || {};
  const bas = r => num(r.ay_sonu_kassa) - num(r.medaxil) + num(r.mexaric);
  if ($('#ayar')) $('#ayar').onclick = () => {
    const m = modal('Kassanın başlanğıcı', `<form id="kf"><p class="muted">Kassa hesabı bu tarixdən başlayır. O gün kassada olan pulu yazın.</p>
      <div class="row2"><div class="field"><label class="f">Başlanğıc tarixi</label><input class="in" type="date" name="t" value="${A.kassa_baslangic || ''}" required></div>
      <div class="field"><label class="f">O gün kassada olan pul</label><input class="in" type="number" step="0.01" name="m" value="${num(A.kassa_ilkin)}" required></div></div></form>`,
      `<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
    $('#ok', m).onclick = async () => {
      const f = $('#kf', m); if (!f.reportValidity()) return;
      try {
        await q(sb.from('ayarlar').update({ deyer: ayBasi(f.t.value) }).eq('acar', 'kassa_baslangic'));
        await q(sb.from('ayarlar').update({ deyer: String(num(f.m.value)) }).eq('acar', 'kassa_ilkin'));
        closeModal(); toast('Yadda saxlanıldı'); refresh();
      } catch (er) { fail(er); }
    };
  };
  $('#page').innerHTML = `
    <div class="grid kpis">
      <div class="card kpi"><div class="lbl">Hazırda kassada</div><div class="val ${num(son.ay_sonu_kassa) < 0 ? 'neg' : ''}">${man(son.ay_sonu_kassa)}</div><div class="cmp">Başlanğıc: ${fd(A.kassa_baslangic)} · ${man(A.kassa_ilkin)}</div></div>
      <div class="card kpi"><div class="lbl">Bu ay daxil olan</div><div class="val">${man(son.medaxil)}</div></div>
      <div class="card kpi"><div class="lbl">Bu ay çıxan</div><div class="val">${man(son.mexaric)}</div></div>
      <div class="card kpi"><div class="lbl">Bu ay POS / kartla</div><div class="val">${man(son.pos)}</div><div class="cmp">Banka daxil olur, kassaya düşmür</div></div>
      <div class="card kpi"><div class="lbl">Bu ay fərq</div><div class="val ${num(son.medaxil) - num(son.mexaric) < 0 ? 'neg' : 'pos'}">${man(num(son.medaxil) - num(son.mexaric))}</div></div>
    </div>
    <div class="tbl-wrap" style="margin-top:16px"><table class="t">
      <thead><tr><th>Ay</th><th class="n hide-m">Ayın əvvəli</th><th class="n hide-m">İlkin ödənişlər</th><th class="n hide-m">Müştəri ödənişləri</th><th class="n hide-m">Digər mədaxil</th><th class="n">Daxil olan (nağd)</th><th class="n hide-m">POS</th>
        <th class="n hide-m">Xərc</th><th class="n hide-m">Maaş</th><th class="n hide-m">Direktor</th><th class="n hide-m">Digər məxaric</th><th class="n">Çıxan</th><th class="n">Ayın sonu</th></tr></thead>
      <tbody>${aylar.slice().reverse().map(r => `<tr><td style="white-space:nowrap">${ayAdi(r.ay)}</td><td class="n hide-m">${fmt(bas(r))}</td><td class="n hide-m">${fmt(r.ilkin)}</td><td class="n hide-m">${fmt(r.musteri_odenisi)}</td><td class="n hide-m">${fmt(r.diger_medaxil)}</td><td class="n"><b>${fmt(r.medaxil)}</b></td><td class="n hide-m">${fmt(r.pos)}</td>
        <td class="n hide-m">${fmt(r.rasxod)}</td><td class="n hide-m">${fmt(r.maas)}</td><td class="n hide-m">${fmt(r.sahib)}</td><td class="n hide-m">${fmt(r.diger_mexaric)}</td><td class="n"><b>${fmt(r.mexaric)}</b></td>
        <td class="n ${num(r.ay_sonu_kassa) < 0 ? 'neg' : ''}"><b>${fmt(r.ay_sonu_kassa)}</b></td></tr>`).join('')}</tbody></table></div>
    <h3 style="margin:22px 0 10px">Digər kassa əməliyyatları <span class="muted" style="font-weight:400;font-size:13px">(kredit, bank, direktorun qoyduğu pul və s.)</span></h3>
    <div class="tbl-wrap">${diger.length ? `<table class="t"><thead><tr><th>Tarix</th><th>Növ</th><th>Açıqlama</th><th class="n">Məbləğ</th></tr></thead>
      <tbody>${diger.map(d => `<tr class="${w ? 'click' : ''}" data-d="${d.id}"><td>${fd(d.tarix)}</td><td><span class="badge ${d.nov === 'Mədaxil' ? 'b-green' : 'b-red'}">${d.nov}</span></td><td>${esc(d.aciqlama || '')}</td><td class="n">${fmt(d.mebleg)}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">Hələ digər əməliyyat yoxdur</div>'}</div>`;
  if (w) $$('[data-d]').forEach(tr => tr.onclick = () => digerForm(diger.find(d => d.id === +tr.dataset.d)));
}

function digerForm(d) {
  const m = modal(d ? 'Əməliyyatı düzəlt' : 'Digər kassa əməliyyatı', `<form id="gf">
    <div class="field"><label class="f">Növ</label><select class="in" name="n"><option ${!d || d.nov === 'Mədaxil' ? 'selected' : ''}>Mədaxil</option><option ${d && d.nov === 'Məxaric' ? 'selected' : ''}>Məxaric</option></select></div>
    <div class="row2"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${d ? d.tarix : today()}" required></div>
    <div class="field"><label class="f">Məbləğ</label><input class="in" type="number" step="0.01" min="0.01" name="m" value="${d ? d.mebleg : ''}" required></div></div>
    <div class="field"><label class="f">Açıqlama</label><input class="in" name="a" value="${esc(d ? d.aciqlama || '' : '')}" placeholder="məs. Direktor kassaya pul qoydu"></div></form>`,
    `${d ? '<button class="btn danger" id="sil" style="margin-right:auto">Sil</button>' : ''}<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#gf', m);
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    const row = { nov: f.n.value, tarix: f.t.value, mebleg: num(f.m.value), aciqlama: f.a.value.trim() || null };
    try { if (d) await q(sb.from('kassa_diger').update(row).eq('id', d.id)); else await q(sb.from('kassa_diger').insert(row)); closeModal(); toast('Yadda saxlanıldı'); refresh(); }
    catch (er) { fail(er); }
  };
  if ($('#sil', m)) $('#sil', m).onclick = async () => {
    if (!await tesdiq('Bu əməliyyat silinsin?')) return;
    try { await q(sb.from('kassa_diger').delete().eq('id', d.id)); closeModal(); toast('Silindi'); refresh(); } catch (er) { fail(er); }
  };
}

/* =====================================================================
   SİFARİŞLƏR
   ===================================================================== */
const SIF_STATUS = ['Gözləyir', 'Hazırdır', 'Təhvil verildi', 'Ləğv edildi'];
const sifBadge = s => `<span class="badge ${s === 'Gözləyir' ? 'b-amber' : s === 'Hazırdır' ? 'b-blue' : s === 'Təhvil verildi' ? 'b-green' : 'b-gray'}">${s}</span>`;

async function pageSifarisler(params) {
  const fil = params.get('f') || 'aktiv';
  shell('sifarisler', 'Sifarişlər', '', `<input class="in search" id="axtar" placeholder="Axtar: müştəri, mal, telefon">
    <div class="seg" id="fil">${[['aktiv', 'Aktiv'], ['hamisi', 'Hamısı']].map(([k, t]) => `<button data-f="${k}" class="${fil === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    ${canWrite() ? `<button class="btn primary" id="yeni">${ico('plus')}Yeni sifariş</button>` : ''}
    <button class="btn" onclick="window.print()">${ico('print')}Çap</button>`);
  $$('#fil button').forEach(b => b.onclick = () => location.hash = '#/sifarisler?f=' + b.dataset.f);
  if ($('#yeni')) $('#yeni').onclick = () => sifarisForm(null);
  const rows = await all(() => sb.from('sifarisler').select('*').order('tarix', { ascending: false }).order('id', { ascending: false }));
  const draw = () => {
    const s = ($('#axtar').value || '').toLocaleLowerCase('az');
    let list = fil === 'aktiv' ? rows.filter(r => ['Gözləyir', 'Hazırdır'].includes(r.status)) : rows;
    if (s) list = list.filter(r => [r.musteri, r.mal, r.telefon, r.unvan, r.aciqlama].join(' ').toLocaleLowerCase('az').includes(s));
    $('.topbar .sub').textContent = `${list.length} sifariş · cəmi ${man(list.reduce((a, r) => a + num(r.qiymet), 0))}`;
    $('#page').innerHTML = `<div class="tbl-wrap">${list.length ? `<table class="t">
      <thead><tr><th>Tarix</th><th>Müştəri</th><th>Sifariş edilən mal</th><th class="hide-m">Açıqlama</th><th class="n">Qiymət</th><th>Vəziyyət</th></tr></thead>
      <tbody>${list.map(r => `<tr class="${canWrite() ? 'click' : ''}" data-s="${r.id}"><td>${fd(r.tarix)}</td>
        <td><div class="cell-main">${esc(r.musteri || '—')}</div><div class="cell-sub">${esc(r.unvan || '')}${r.telefon ? ' · ' + esc(r.telefon) : ''}</div></td>
        <td>${esc(r.mal || '')}</td><td class="hide-m">${esc(r.aciqlama || '')}</td><td class="n">${r.qiymet != null ? fmt(r.qiymet) : ''}</td><td>${sifBadge(r.status)}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">Sifariş yoxdur</div>'}</div>`;
    if (canWrite()) $$('[data-s]').forEach(tr => tr.onclick = () => sifarisForm(rows.find(r => r.id === +tr.dataset.s)));
  };
  $('#axtar').oninput = draw;
  draw();
}

function sifarisForm(r) {
  const m = modal(r ? 'Sifariş' : 'Yeni sifariş', `<form id="pf2">
    <div class="field"><label class="f">Müştərinin adı</label><input class="in" name="ad" value="${esc(r ? r.musteri || '' : '')}" required></div>
    <div class="row2"><div class="field"><label class="f">Ünvan</label><input class="in" name="un" value="${esc(r ? r.unvan || '' : '')}"></div>
    <div class="field"><label class="f">Telefon</label><input class="in" name="tel" value="${esc(r ? r.telefon || '' : '')}"></div></div>
    <div class="row2"><div class="field"><label class="f">Tarix</label><input class="in" type="date" name="t" value="${r ? r.tarix : today()}" required></div>
    <div class="field"><label class="f">Qiymət</label><input class="in" type="number" step="0.01" min="0" name="q" value="${r && r.qiymet != null ? r.qiymet : ''}"></div></div>
    <div class="field"><label class="f">Sifariş edilən mal</label><input class="in" name="mal" value="${esc(r ? r.mal || '' : '')}" required></div>
    <div class="field"><label class="f">Açıqlama</label><input class="in" name="a" value="${esc(r ? r.aciqlama || '' : '')}" placeholder="ölçü, rəng, təhvil tarixi…"></div>
    <div class="field"><label class="f">Vəziyyət</label><select class="in" name="s">${SIF_STATUS.map(s => `<option ${(r ? r.status : 'Gözləyir') === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div></form>`,
    `${r ? '<button class="btn danger" id="sil" style="margin-right:auto">Sil</button>' : ''}${r && r.status !== 'Təhvil verildi' ? '<button class="btn green" id="sat">Satışa çevir</button>' : ''}<button class="btn" data-close>Bağla</button><button class="btn primary" id="ok">Yadda saxla</button>`);
  const f = $('#pf2', m);
  const row = () => ({ musteri: f.ad.value.trim(), unvan: f.un.value.trim() || null, telefon: f.tel.value.trim() || null, tarix: f.t.value,
    qiymet: f.q.value === '' ? null : num(f.q.value), mal: f.mal.value.trim(), aciqlama: f.a.value.trim() || null, status: f.s.value });
  $('#ok', m).onclick = async () => {
    if (!f.reportValidity()) return;
    try { if (r) await q(sb.from('sifarisler').update(row()).eq('id', r.id)); else await q(sb.from('sifarisler').insert(row())); closeModal(); toast('Yadda saxlanıldı'); refresh(); }
    catch (er) { fail(er); }
  };
  if ($('#sil', m)) $('#sil', m).onclick = async () => {
    if (!await tesdiq('Bu sifariş silinsin?')) return;
    try { await q(sb.from('sifarisler').delete().eq('id', r.id)); closeModal(); toast('Silindi'); refresh(); } catch (er) { fail(er); }
  };
  if ($('#sat', m)) $('#sat', m).onclick = () => {
    const x = row();
    yeniSatis(null, { ad: x.musteri, unvan: x.unvan, tel: x.telefon, mal: x.mal, deyer: x.qiymet, sifarisId: r.id });
  };
}

/* =====================================================================
   AYLIQ HESABAT (PDF)
   ===================================================================== */
async function pageHesabat(params) {
  const ay = params.get('ay') || ayBasi(today());
  const aylar = await q(sb.from('v_kassa').select('*').order('ay', { ascending: false }));
  shell('hesabat', 'Aylıq hesabat', '', `<select class="in" id="ay" style="width:auto">${aylar.map(a => `<option value="${a.ay}" ${a.ay === ay ? 'selected' : ''}>${ayAdi(a.ay)}</option>`).join('')}</select>
    <button class="btn primary" onclick="window.print()">${ico('print')}PDF / Çap</button>`);
  $('#ay').onchange = e => location.hash = '#/hesabat?ay=' + e.target.value;
  const A = aylar.find(a => a.ay === ay) || {};
  const son = aySonu(ay);
  const [sat, pays, rx, kat, iod, isc, mus] = await Promise.all([
    all(() => sb.from('v_satislar').select('*').gte('tarix', ay).lte('tarix', son).order('tarix').order('id')),
    all(() => sb.from('satis_odenisleri').select('*').gte('tarix', ay).lte('tarix', son).order('tarix').order('id')),
    all(() => sb.from('rasxodlar').select('*').gte('tarix', ay).lte('tarix', son).order('tarix').order('id')),
    q(sb.from('v_rasxod_kateqoriya').select('*').eq('ay', ay)),
    all(() => sb.from('isci_odenisleri').select('*').gte('tarix', ay).lte('tarix', son).order('tarix').order('id')),
    q(sb.from('isciler').select('id,ad,nov')),
    all(() => sb.from('v_musteriler').select('id,qaliq,gecikme_gun').order('id')),
  ]);
  const satIds = [...new Set(pays.map(p => p.satis_id))];
  const paySat = satIds.length ? await all(() => sb.from('v_satislar').select('id,satis_no,musteri').in('id', satIds).order('id')) : [];
  const sMap = Object.fromEntries(paySat.map(s => [s.id, s]));
  const iMap = Object.fromEntries(isc.map(i => [i.id, i]));
  const xalis = num(A.medaxil) - num(A.mexaric);
  const borc = mus.reduce((a, m) => a + num(m.qaliq), 0);
  const gec = mus.filter(m => num(m.qaliq) > 0 && m.gecikme_gun > 0);
  const sum = (l, k) => l.reduce((a, r) => a + num(r[k]), 0);
  const row2 = (a, b, cls) => `<tr><td>${a}</td><td class="n ${cls || ''}">${b}</td></tr>`;
  const sec = (title, body) => `<div class="card" style="padding:0;margin-top:16px;overflow:auto"><h3 style="padding:16px 20px 0">${title}</h3>${body}</div>`;
  $('#page').innerHTML = `
    <div class="card" style="margin-bottom:16px"><div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px">
      <div><div style="font-size:20px;font-weight:700;color:var(--brand)">${esc(firmaAdi())}</div><div class="muted">Aylıq hesabat — ${ayAdi(ay)}</div></div>
      <div class="muted" style="text-align:right">Hazırlanıb: ${fd(today())}<br>${esc(S.ad)}</div></div></div>
    <div class="grid two">
      <div class="card" style="padding:0"><h3 style="padding:16px 20px 0">Ümumi göstəricilər</h3><table class="t"><tbody>
        ${row2('Satış (malın dəyəri)', man(A.satis))}${row2('Satış sayı', fmt(A.satis_sayi))}
        ${row2('İlkin ödənişlər', man(A.ilkin))}${row2('Müştəri ödənişləri (kredit)', man(A.musteri_odenisi))}${row2('Digər mədaxil', man(A.diger_medaxil))}
        ${row2('<b>Kassaya daxil olan</b>', '<b>' + man(A.medaxil) + '</b>')}
        ${row2('Xərclər', man(A.rasxod))}${row2('İşçilərə maaş', man(A.maas))}${row2('Direktor götürmələri', man(A.sahib))}${row2('Digər məxaric', man(A.diger_mexaric))}
        ${row2('<b>Kassadan çıxan</b>', '<b>' + man(A.mexaric) + '</b>')}
        ${row2('<b>Fərq (daxil − çıxan)</b>', '<b>' + man(xalis) + '</b>', xalis < 0 ? 'neg' : 'pos')}
        ${row2('Ay sonu kassa', man(A.ay_sonu_kassa), num(A.ay_sonu_kassa) < 0 ? 'neg' : '')}
      </tbody></table></div>
      <div>
        <div class="card" style="padding:0"><h3 style="padding:16px 20px 0">Müştəri borcları (bu günə)</h3><table class="t"><tbody>
          ${row2('Ümumi qalıq borc', man(borc))}${row2('Gecikən borc (30+ gün)', man(gec.reduce((a, m) => a + num(m.qaliq), 0)))}${row2('Gecikən müştəri sayı', fmt(gec.length))}
          ${row2('Bu ayın satışlarından qalan borc', man(A.satisdan_qalan))}</tbody></table></div>
        <div class="card" style="padding:0;margin-top:16px"><h3 style="padding:16px 20px 0">Xərclər kateqoriyalar üzrə</h3><table class="t"><tbody>
          ${KATS.map(k => { const r = kat.find(x => x.kateqoriya === k); return row2(k, man(r ? r.cem : 0)); }).join('')}</tbody>
          <tfoot><tr><td>Cəm</td><td class="n">${man(sum(kat, 'cem'))}</td></tr></tfoot></table></div>
      </div>
    </div>
    ${sec(`Ayın satışları (${sat.length})`, sat.length ? `<table class="t"><thead><tr><th>№</th><th>Tarix</th><th>Müştəri</th><th class="hide-m">Mal</th><th class="n">Dəyəri</th><th class="n">İlkin</th><th class="n">Qalıq</th></tr></thead>
      <tbody>${sat.map(s => `<tr><td class="muted">${esc(s.satis_no)}</td><td>${fd(s.tarix)}</td><td>${esc(s.musteri)}</td><td class="hide-m">${esc(s.mal || '')}</td><td class="n">${fmt(s.deyer)}</td><td class="n">${fmt(s.ilkin)}</td><td class="n">${fmt(s.qaliq)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3">Cəm</td><td class="hide-m"></td><td class="n">${fmt(sum(sat, 'deyer'))}</td><td class="n">${fmt(sum(sat, 'ilkin'))}</td><td class="n">${fmt(sum(sat, 'qaliq'))}</td></tr></tfoot></table>` : '<div class="empty">Satış yoxdur</div>')}
    ${sec(`Müştərilərdən alınan kredit ödənişləri (${pays.length})`, pays.length ? `<table class="t"><thead><tr><th>Tarix</th><th>Müştəri</th><th>Satış</th><th class="n">Məbləğ</th></tr></thead>
      <tbody>${pays.map(p => `<tr><td>${fd(p.tarix)}</td><td>${esc(sMap[p.satis_id] ? sMap[p.satis_id].musteri : '')}</td><td class="muted">${esc(sMap[p.satis_id] ? sMap[p.satis_id].satis_no : '')}</td><td class="n">${fmt(p.mebleg)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3">Cəm</td><td class="n">${fmt(sum(pays, 'mebleg'))}</td></tr></tfoot></table>` : '<div class="empty">Ödəniş yoxdur</div>')}
    ${sec(`Xərclər (${rx.length})`, rx.length ? `<table class="t"><thead><tr><th>Tarix</th><th>Açıqlama</th><th class="hide-m">Kateqoriya</th><th class="n">Məbləğ</th></tr></thead>
      <tbody>${rx.map(r => `<tr><td>${fd(r.tarix)}</td><td>${esc(r.aciqlama || '')}</td><td class="hide-m">${esc(r.kateqoriya)}</td><td class="n">${fmt(r.mebleg)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="2">Cəm</td><td class="hide-m"></td><td class="n">${fmt(sum(rx, 'mebleg'))}</td></tr></tfoot></table>` : '<div class="empty">Xərc yoxdur</div>')}
    ${sec(`İşçi və direktor ödənişləri (${iod.length})`, iod.length ? `<table class="t"><thead><tr><th>Tarix</th><th>Ad</th><th>Növ</th><th class="n">Məbləğ</th></tr></thead>
      <tbody>${iod.map(o => `<tr><td>${fd(o.tarix)}</td><td>${esc(iMap[o.isci_id] ? iMap[o.isci_id].ad : '')}${iMap[o.isci_id] && iMap[o.isci_id].nov === 'Sahib' ? ' <span class="muted">(direktor)</span>' : ''}</td><td>${o.nov}</td><td class="n">${fmt(o.mebleg)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3">Cəm</td><td class="n">${fmt(sum(iod, 'mebleg'))}</td></tr></tfoot></table>` : '<div class="empty">Ödəniş yoxdur</div>')}`;
}

/* =====================================================================
   ÖDƏNİŞ QRAFİKİ — köməkçilər
   ===================================================================== */
function ayArtir(d, n) {
  const [y, m, g] = String(d).slice(0, 10).split('-').map(Number);
  const son = new Date(y, m - 1 + n + 1, 0).getDate();
  return iso(new Date(y, m - 1 + n, Math.min(g, son)));
}
function qrafikSaheleri(ayliq, ilk, maya) {
  return `<div style="background:#faf4ea;border-radius:10px;padding:12px 12px 2px;margin-bottom:14px">
    <b style="display:block;margin-bottom:8px">Ödəniş qrafiki <span class="muted" style="font-weight:400">(nağd satışda boş saxlayın)</span></b>
    <div class="row2"><div class="field"><label class="f">Aylıq ödəniş</label><input class="in" type="number" step="0.01" min="0.01" name="ay" value="${ayliq != null ? ayliq : ''}"></div>
    <div class="field"><label class="f">İlk ödəniş tarixi</label><input class="in" type="date" name="ilk" value="${ilk || ''}"></div></div>
    <div class="muted" id="qinfo2" style="margin:-6px 0 10px;font-size:13px"></div>
    <input type="hidden" name="maya" value="${maya != null ? maya : ''}"></div>`;
}
function qrafikIzle(f, yeni) {
  const info = () => {
    const kr = num(f.d.value) - num(f.i.value), ay = num(f.ay.value);
    if (yeni && ay > 0 && !f.ilk.value && f.t.value) f.ilk.value = ayArtir(f.t.value, 1);
    $('#qinfo2', f).textContent = kr > 0 && ay > 0 ? `Kredit ${man(kr)} → ${Math.ceil(kr / ay)} ay${f.ilk.value ? `, son ödəniş ${fd(ayArtir(f.ilk.value, Math.ceil(kr / ay) - 1))}` : ''}` : '';
  };
  ['d', 'i', 'ay', 'ilk', 't'].forEach(k => f[k] && f[k].addEventListener('input', info));
  info();
}
function qrafikDeyerleri(f) {
  const ay = num(f.ay.value);
  return { ayliq: ay > 0 ? ay : null, ilk_odenis: ay > 0 && f.ilk.value ? f.ilk.value : null, maya: f.maya.value === '' ? null : num(f.maya.value) };
}
function qrafikCetveli(s, qr) {
  const kr = num(s.deyer) - num(s.ilkin), ay = num(qr.ayliq);
  if (!(ay > 0) || !qr.ilk_odenis || kr <= 0) return [];
  const out = []; let cem = 0; const paid = num(s.odenilen); const bugun = today();
  for (let k = 1; cem < kr - 0.001 && k <= 240; k++) {
    const mb = Math.min(ay, kr - cem); cem += mb;
    const tarix = ayArtir(qr.ilk_odenis, k - 1);
    const status = paid >= cem - 0.001 ? 'odenib' : paid > cem - mb + 0.001 ? 'qismen' : tarix < bugun ? 'gecikib' : tarix === bugun ? 'bugun' : 'gozleyir';
    out.push({ no: k, tarix, mebleg: mb, cem, status });
  }
  return out;
}
// Qiymət növləri: məhsulda 4 qiymət (1 = əsas). Adları Ayarlarda dəyişilir.
const QNOV_DEF = ['Qiymət 1', 'Qiymət 2', 'Qiymət 3', 'Endirim qiyməti'];
const qAdlari = () => { const A = S.cache.ayar || {}; return QNOV_DEF.map((d, i) => (A['qiymet_ad_' + (i + 1)] || '').trim() || d); };
const mQ = (x, n) => { const v = x && x[n > 1 ? 'qiymet' + n : 'qiymet']; return v == null || v === '' ? null : num(v); };
const mNovler = x => [1, 2, 3, 4].filter(n => mQ(x, n) != null);
// Satış formasında məhsul sətirləri: kataloqdan seçim, miqdar, qiymət; malın adı/dəyəri/maya avtomatik
async function setirRedaktor(m, f, setirler, qal) {
  await ayarlar();
  const mehs = S.cache.mehs || (S.cache.mehs = await all(() => sb.from('v_mehsullar').select('id,ad,kod,kateqoriya,qiymet,qiymet2,qiymet3,qiymet4,maya,anbar_izle,anbar').eq('aktiv', true).order('ad')));
  const QA = qAdlari(), cox = mehs.some(x => mNovler(x).length > 1);
  const mh = id => mehs.find(z => z.id === id);
  let sev = 1;
  const novSecimi = (x, i) => {
    const p = mh(x.mehsul_id), nl = mNovler(p); if (nl.length < 2) return '';
    const cari = nl.find(n => mQ(p, n) === num(x.qiymet));
    return `<select class="in qsel" data-qn="${i}">${cari ? '' : '<option value="0" selected>Əl ilə</option>'}${nl.map(n => `<option value="${n}" ${n === cari ? 'selected' : ''}>${esc(QA[n - 1])} — ${fmt(mQ(p, n))} ₼</option>`).join('')}</select>`;
  };
  const yenile = (dyaz = true) => {
    $('#psetir', m).innerHTML = setirler.length ? `${cox ? `<div class="qnov-bar"><span class="muted">Qiymət növü:</span><div class="seg">${QA.map((a, i) => `<button type="button" data-sev="${i + 1}" class="${sev === i + 1 ? 'on' : ''}">${esc(a)}</button>`).join('')}</div></div>` : ''}<table class="t" style="margin-top:8px"><tbody>${setirler.map((x, i) => `<tr>
      <td style="padding-left:0">${esc(x.ad)}${novSecimi(x, i)}</td>
      <td style="width:70px"><input class="in" type="number" min="1" step="1" value="${x.miqdar}" data-mq="${i}" style="padding:5px 6px"></td>
      <td style="width:100px"><input class="in" type="number" min="0" step="0.01" value="${x.qiymet}" data-qy="${i}" style="padding:5px 6px"></td>
      <td class="n" style="width:80px"><b>${fmt(x.miqdar * x.qiymet)}</b></td><td style="width:30px;padding-right:0"><button type="button" class="btn sm danger" data-sl="${i}">×</button></td></tr>`).join('')}</tbody>
      <tfoot><tr><td style="padding-left:0">Cəm</td><td></td><td></td><td class="n">${fmt(setirler.reduce((a, x) => a + x.miqdar * x.qiymet, 0))}</td><td></td></tr></tfoot></table>` : '';
    if (dyaz && setirler.length) {
      f.mal.value = setirler.map(x => x.ad + (x.miqdar > 1 ? ' ×' + x.miqdar : '')).join(', ');
      f.d.value = Math.round(setirler.reduce((a, x) => a + x.miqdar * x.qiymet, 0) * 100) / 100;
      f.maya.value = setirler.every(x => x.maya != null) ? Math.round(setirler.reduce((a, x) => a + x.miqdar * num(x.maya), 0) * 100) / 100 : '';
      f.d.dispatchEvent(new Event('input'));
    }
    $$('[data-mq]', m).forEach(el => el.onchange = () => { setirler[+el.dataset.mq].miqdar = Math.max(1, num(el.value)); setTimeout(() => yenile()); });
    $$('[data-qy]', m).forEach(el => el.onchange = () => { setirler[+el.dataset.qy].qiymet = Math.max(0, num(el.value)); setTimeout(() => yenile()); });
    $$('[data-sl]', m).forEach(el => el.onclick = () => { setirler.splice(+el.dataset.sl, 1); yenile(); });
    $$('[data-qn]', m).forEach(el => el.onchange = () => { const x = setirler[+el.dataset.qn], v = mQ(mh(x.mehsul_id), +el.value); if (v != null) { x.qiymet = v; setTimeout(() => yenile()); } });
    $$('[data-sev]', m).forEach(el => el.onclick = () => {
      sev = +el.dataset.sev;
      setirler.forEach(x => { const p = mh(x.mehsul_id); if (!p) return; const v = mQ(p, sev); x.qiymet = v != null ? v : mQ(p, 1); });
      const yox = setirler.filter(x => mh(x.mehsul_id) && mQ(mh(x.mehsul_id), sev) == null).length;
      if (yox && sev > 1) toast(`${yox} məhsulda "${QA[sev - 1]}" yoxdur — əsas qiymət qaldı`, 3500);
      yenile();
    });
    if (qal) qal();
  };
  const psug = $('#psug', m);
  $('#pax', m).oninput = e => {
    const t = e.target.value.trim().toLocaleLowerCase('az');
    if (!t) { psug.style.display = 'none'; return; }
    const list = mehs.filter(x => [x.ad, x.kod, x.kateqoriya].join(' ').toLocaleLowerCase('az').includes(t)).slice(0, 20);
    psug.style.display = '';
    psug.innerHTML = list.length ? list.map(x => `<div data-pid="${x.id}"><b>${esc(x.ad)}</b> <span class="muted">${esc(x.kateqoriya || '')}${x.kod ? ' · ' + esc(x.kod) : ''}</span>
        ${x.anbar_izle ? `<span class="badge ${num(x.anbar) > 0 ? 'b-green' : 'b-red'}">anbarda ${fmt(x.anbar)}</span>` : ''} <span style="float:right"><b>${fmt(mQ(x, sev) != null ? mQ(x, sev) : x.qiymet)} ₼</b></span></div>`).join('')
      : `<div class="muted" style="cursor:default">Kataloqda yoxdur${canWrite() ? ' — "Məhsullar" bölməsindən əlavə edin' : ''}</div>`;
    $$('[data-pid]', psug).forEach(d => d.onclick = () => elaveEt(mehs.find(z => z.id === +d.dataset.pid)));
  };
  const elaveEt = x => {
    const var_ = setirler.find(z => z.mehsul_id === x.id);
    if (var_) var_.miqdar += 1; else setirler.push({ mehsul_id: x.id, ad: x.ad, miqdar: 1, qiymet: mQ(x, sev) != null ? mQ(x, sev) : num(x.qiymet), maya: x.maya == null ? null : num(x.maya) });
    if (x.anbar_izle && (var_ ? var_.miqdar : 1) > num(x.anbar)) toast(`Diqqət: "${x.ad}" anbarda ${fmt(x.anbar)} ədəddir`, 4000);
    else toast(`+ ${x.ad}${var_ ? ' (' + fmt(var_.miqdar) + ' ədəd)' : ''}`, 1500);
    psug.style.display = 'none'; $('#pax', m).value = ''; yenile(); $('#pax', m).focus();
  };
  // barkod oxuyucu kodu yazıb Enter basır: dəqiq uyğunluq varsa dərhal əlavə olunur
  const barkodla = t => {
    t = String(t || '').trim(); if (!t) return;
    const x = mehs.find(z => barkodBerabar(z, t));
    if (x) return elaveEt(x);
    const d = $('[data-pid]', psug); if (d && psug.style.display !== 'none') return d.click();
    toast(`"${t}" barkodu ilə məhsul tapılmadı`, 4000); $('#pax', m).select();
  };
  $('#pax', m).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); barkodla(e.target.value); } };
  $('#pcam', m).onclick = () => kameraOxu(barkodla);
  yenile(false);
  return yenile;
}
const USULLAR = ['Nağd', 'POS', 'Parçalı', 'Borc'];
const USUL_IZAH = { 'Nağd': 'Tam məbləğ nağd ödənilir', 'POS': 'Tam məbləğ kartla (POS terminal) ödənilir', 'Parçalı': 'Bir hissə nağd, bir hissə kartla; qalan olarsa borc kimi yazılır', 'Borc': 'Hissə-hissə ödəniş (kredit): ilkin ödəniş + aylıq qrafik' };
const usulBadge = u => u ? `<span class="badge ${u === 'Borc' ? 'b-amber' : u === 'POS' ? 'b-blue' : u === 'Parçalı' ? 'b-gray' : 'b-green'}">${esc(u)}</span>` : '';
// Satış formasında "Ödəniş üsulu": f.i (ilkin) və f.ip (ilkinin POS hissəsi) buradan idarə olunur
const USUL_SAHESI = (u, ilkin, ipos) => `<div class="field"><label class="f">Ödəniş üsulu</label>
    <div class="seg usul" id="usul">${USULLAR.map(x => `<button type="button" data-u="${x}" class="${x === u ? 'on' : ''}">${x}</button>`).join('')}</div>
    <div class="muted" id="usulizah" style="font-size:12.5px;margin-top:4px"></div></div>
  <input type="hidden" name="usul" value="${u}"><input type="hidden" name="ip" value="${ipos || 0}">
  <div class="row2" id="u-parca" style="display:none"><div class="field"><label class="f">Nağd</label><input class="in" type="number" step="0.01" min="0" name="pn" value="${u === 'Parçalı' ? Math.max(0, num(ilkin) - num(ipos)) : ''}"></div>
    <div class="field"><label class="f">Kartla (POS)</label><input class="in" type="number" step="0.01" min="0" name="pp" value="${u === 'Parçalı' ? num(ipos) : ''}"></div></div>
  <div class="row2" id="u-borc"><div class="field"><label class="f">İlkin ödəniş</label><input class="in" type="number" step="0.01" min="0" name="i" value="${ilkin != null ? ilkin : 0}"></div>
    <div class="field"><label class="f">İlkin ödənişin üsulu</label><select class="in" name="iu"><option>Nağd</option><option ${u === 'Borc' && num(ipos) > 0 ? 'selected' : ''}>POS</option></select></div></div>`;
function usulIzle(m, f) {
  const qr = f.ay ? f.ay.closest('div[style*="background"]') : null;
  const tetbiq = () => {
    const u = f.usul.value, d = num(f.d.value);
    $$('#usul button', m).forEach(b => b.classList.toggle('on', b.dataset.u === u));
    $('#u-parca', m).style.display = u === 'Parçalı' ? '' : 'none';
    $('#u-borc', m).style.display = u === 'Borc' ? '' : 'none';
    let izah = USUL_IZAH[u];
    if (u === 'Nağd') { f.i.value = d; f.ip.value = 0; }
    else if (u === 'POS') { f.i.value = d; f.ip.value = d; }
    else if (u === 'Parçalı') { const n = num(f.pn.value), pp = num(f.pp.value); f.i.value = Math.round((n + pp) * 100) / 100; f.ip.value = pp;
      const q_ = Math.round((d - n - pp) * 100) / 100; izah += q_ > 0.001 ? ` · <b class="neg">borc qalır: ${man(q_)}</b>` : q_ < -0.001 ? ` · <b class="neg">${man(-q_)} artıqdır</b>` : ' · <b class="pos">tam ödənilir</b>'; }
    else { f.ip.value = f.iu.value === 'POS' ? num(f.i.value) : 0; }
    $('#usulizah', m).innerHTML = izah;
    const borcVar = u === 'Borc' || (u === 'Parçalı' && num(f.i.value) < d - 0.001);
    if (qr) qr.style.display = borcVar ? '' : 'none';
    if (!borcVar && f.ay) { f.ay.value = ''; f.ilk.value = ''; }
    f.i.dispatchEvent(new Event('input'));
  };
  $$('#usul button', m).forEach(b => b.onclick = () => { f.usul.value = b.dataset.u; tetbiq(); });
  ['pn', 'pp', 'iu'].forEach(k => f[k].addEventListener(k === 'iu' ? 'change' : 'input', tetbiq));
  f.i.addEventListener('change', () => { if (f.usul.value === 'Borc') f.ip.value = f.iu.value === 'POS' ? num(f.i.value) : 0; });
  f.d.addEventListener('input', () => { if (f.usul.value !== 'Borc') tetbiq(); });
  tetbiq();
  return () => {
    const u = f.usul.value, d = num(f.d.value), ilkin = num(f.i.value), ip = u === 'Borc' ? (f.iu.value === 'POS' ? ilkin : 0) : num(f.ip.value);
    if (ilkin > d + 0.001) return { xeta: 'Ödənilən məbləğ satışın dəyərindən çox ola bilməz' };
    return { odenis_usulu: u, ilkin, ilkin_pos: Math.min(ip, ilkin) };
  };
}
const SATICI_SAHESI = `<div class="field"><label class="f">Satıcı</label><select class="in" name="sat"><option value="">— seçilməyib —</option></select></div>`;
async function saticiDoldur(sel, cari) {
  const isc = S.cache.isc0 || (S.cache.isc0 = await q(sb.from('isciler').select('id,ad,nov,cixis').order('ad')));
  const aktiv = isc.filter(i => !i.cixis || i.cixis >= today() || i.id === cari);
  let son = null; try { son = +localStorage.getItem('son_satici') || null; } catch (_) {}
  const sec = cari !== undefined ? cari : son;
  sel.innerHTML = '<option value="">— seçilməyib —</option>' + aktiv.map(i => `<option value="${i.id}" ${i.id === sec ? 'selected' : ''}>${esc(i.ad)}</option>`).join('');
  sel.onchange = () => { try { localStorage.setItem('son_satici', sel.value); } catch (_) {} };
}
const barkodBerabar = (x, t) => !!x.kod && String(x.kod).trim().toLowerCase() === String(t).trim().toLowerCase();
async function kameraOxu(cb) {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices) {
    toast('Bu brauzer kamera ilə barkod oxumur. USB barkod oxuyucudan istifadə edin və ya telefonda Chrome ilə açın.', 6000); return;
  }
  let formatlar = ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'itf', 'qr_code'];
  try { const d = await BarcodeDetector.getSupportedFormats(); formatlar = formatlar.filter(f => d.includes(f)); } catch (_) {}
  const det = new BarcodeDetector({ formats: formatlar });
  const ov = document.createElement('div'); ov.className = 'overlay kamera-ov';
  ov.innerHTML = `<div class="modal" style="max-width:480px"><div class="mh"><h3>Barkodu kameraya tutun</h3><button class="x" type="button">×</button></div>
    <div class="mb" style="padding:0;position:relative;background:#000"><video playsinline muted style="width:100%;display:block;max-height:60vh;object-fit:cover"></video>
    <div style="position:absolute;left:10%;right:10%;top:45%;height:2px;background:rgba(255,80,60,.9);box-shadow:0 0 8px rgba(255,80,60,.9)"></div></div>
    <div class="mf"><span class="muted" style="font-size:13px;margin-right:auto">Barkod xəttə düşəndə avtomatik oxunur</span><button class="btn" type="button" data-x>Bağla</button></div></div>`;
  document.body.appendChild(ov);
  let stream = null, dayan = false;
  const bitir = () => { dayan = true; if (stream) stream.getTracks().forEach(t => t.stop()); ov.remove(); };
  ov.querySelector('.x').onclick = bitir; ov.querySelector('[data-x]').onclick = bitir;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    const v = ov.querySelector('video'); v.srcObject = stream; await v.play();
    const dovr = async () => {
      if (dayan) return;
      try { const r = await det.detect(v); if (r.length) { const kod = r[0].rawValue; bitir(); if (navigator.vibrate) navigator.vibrate(80); cb(kod); return; } } catch (_) {}
      setTimeout(dovr, 200);
    };
    dovr();
  } catch (er) { bitir(); toast('Kameranı açmaq olmadı: ' + (er.message || er), 5000); }
}
const MEHSUL_SAHESI = `<div class="field"><label class="f">Məhsullar <span class="muted" style="font-weight:400">(kataloqdan seçin və ya aşağıda əl ilə yazın)</span></label>
      <div style="display:flex;gap:6px"><input class="in" id="pax" placeholder="Məhsul adı, kodu və ya barkodu oxudun…" autocomplete="off"><button type="button" class="btn" id="pcam" title="Kamera ilə barkod oxu">📷</button></div>
      <div class="suggest" id="psug" style="display:none"></div>
      <div id="psetir"></div></div>`;
// Zamin sahələri
const zaminSaheleri = s => `<details class="zamin" ${s && s.zamin_ad ? 'open' : ''}><summary>Zamin <span class="muted" style="font-weight:400">(istəyə bağlı)</span></summary>
    <div class="row2" style="margin-top:8px"><div class="field"><label class="f">Zaminin adı soyadı</label><input class="in" name="zad" value="${esc(s && s.zamin_ad || '')}"></div>
    <div class="field"><label class="f">Zaminin telefonu</label><input class="in" name="ztel" inputmode="tel" value="${esc(s && s.zamin_tel || '')}"></div></div>
    <div class="field"><label class="f">Şəxsiyyət vəsiqəsi / iş yeri / qeyd</label><input class="in" name="zq" value="${esc(s && s.zamin_qeyd || '')}"></div></details>`;
const zaminDeyerleri = f => ({ zamin_ad: f.zad.value.trim() || null, zamin_tel: f.ztel.value.trim() || null, zamin_qeyd: f.zq.value.trim() || null });

// Gecikmə cəriməsi: hər gecikən hissə üçün ödənməmiş məbləğ × günlük faiz × gecikmə günü (güzəşt günlərindən sonra), yuxarı hədd ilə
function cerimeHesabla(s, qr, A) {
  const gun = num(A.cerime_gunluk); if (!(gun > 0) || !qr || !qr.qrafikli) return null;
  const guz = num(A.cerime_guzest), maxF = num(A.cerime_max);
  const bugun = new Date(today() + 'T00:00:00'); let cem = 0, gecikmis = 0, maxGun = 0;
  for (const c of qrafikCetveli(s, qr)) {
    if (c.status !== 'gecikib' && c.status !== 'qismen') continue;
    const odenmemis = Math.max(0, Math.min(c.mebleg, c.cem - num(s.odenilen)));
    const g = Math.round((bugun - new Date(c.tarix + 'T00:00:00')) / 864e5) - guz;
    if (odenmemis <= 0 || g <= 0) continue;
    gecikmis += odenmemis; maxGun = Math.max(maxGun, g + guz);
    cem += odenmemis * gun / 100 * g;
  }
  if (maxF > 0) cem = Math.min(cem, gecikmis * maxF / 100);
  cem = Math.round(cem * 100) / 100;
  return cem > 0 ? { cem, gecikmis, gun: maxGun } : null;
}

const qrafikBadge = st => ({ odenib: '<span class="badge b-green">Ödənilib</span>', qismen: '<span class="badge b-amber">Qismən</span>', gecikib: '<span class="badge b-red">Gecikib</span>', bugun: '<span class="badge b-amber">Bu gün</span>', gozleyir: '<span class="badge b-gray">Gözləyir</span>' }[st] || '');

async function ayarlar() {
  if (S.cache.ayar) return S.cache.ayar;
  const r = await q(sb.from('ayarlar').select('*'));
  return (S.cache.ayar = Object.fromEntries(r.map(a => [a.acar, a.deyer || ''])));
}

/* =====================================================================
   ÖDƏNİŞ TƏQVİMİ
   ===================================================================== */
async function pageTeqvim(params) {
  shell('teqvim', 'Ödəniş təqvimi', 'Hissə-hissə ödəniş qrafiki olan satışlar üzrə gözlənilən daxilolmalar', `<input class="in search" id="axtar" placeholder="Axtar: müştəri, telefon">
    <button class="btn" onclick="window.print()">${ico('print')}Çap</button>`);
  const [qr, sat] = await Promise.all([
    all(() => sb.from('v_qrafik').select('*').eq('qrafikli', true).gt('qaliq', 0).order('id')),
    all(() => sb.from('v_satislar').select('id,satis_no,musteri,telefon,unvan,mal').gt('qaliq', 0).order('id')),
  ]);
  const sm = Object.fromEntries(sat.map(s => [s.id, s]));
  const bugun = today(), hefte = iso(new Date(Date.now() + 7 * 864e5)), ay30 = iso(new Date(Date.now() + 30 * 864e5));
  const rows = qr.map(r => Object.assign({}, r, sm[r.id] || {}));
  const draw = () => {
    const s = ($('#axtar').value || '').toLocaleLowerCase('az');
    const L = s ? rows.filter(r => [r.musteri, r.telefon, r.unvan, r.satis_no].join(' ').toLocaleLowerCase('az').includes(s)) : rows;
    const grup = [
      ['Vaxtı keçmiş', L.filter(r => num(r.gecikmis) > 0 && r.novbeti_tarix < bugun).sort((a, b) => a.novbeti_tarix < b.novbeti_tarix ? -1 : 1), 'b-red'],
      ['Bu gün', L.filter(r => r.novbeti_tarix === bugun), 'b-amber'],
      ['Bu həftə', L.filter(r => r.novbeti_tarix > bugun && r.novbeti_tarix <= hefte).sort((a, b) => a.novbeti_tarix < b.novbeti_tarix ? -1 : 1), 'b-blue'],
      ['Gələn 30 gün', L.filter(r => r.novbeti_tarix > hefte && r.novbeti_tarix <= ay30).sort((a, b) => a.novbeti_tarix < b.novbeti_tarix ? -1 : 1), 'b-gray'],
    ];
    const meb = r => Math.max(num(r.gecikmis), num(r.novbeti_mebleg));
    $('#page').innerHTML = (rows.length ? '' : `<div class="card" style="margin-bottom:16px">Hələ ödəniş qrafiki olan satış yoxdur. Yeni satış yazanda və ya köhnə satışı düzəldəndə <b>aylıq ödəniş</b> və <b>ilk ödəniş tarixi</b> yazın — burada görünəcək.</div>`) +
      `<div class="grid kpis" style="margin-bottom:16px">${grup.map(([t, l, b]) => `<div class="card kpi"><div class="lbl"><span class="badge ${b}">${t}</span></div><div class="val">${man(l.reduce((a, r) => a + meb(r), 0))}</div><div class="cmp">${l.length} satış</div></div>`).join('')}</div>` +
      grup.filter(g => g[1].length).map(([t, l, b]) => `<h3 style="margin:18px 0 8px">${t}</h3><div class="tbl-wrap"><table class="t">
        <thead><tr><th>Ödəniş günü</th><th>Müştəri</th><th class="hide-m">Mal</th><th class="n">Ödəməli</th><th class="n hide-m">Aylıq</th><th class="n">Qalıq borc</th></tr></thead>
        <tbody>${l.map(r => `<tr class="click" data-s="${r.id}"><td><span class="badge ${b}">${fd(r.novbeti_tarix)}</span>${r.novbeti_tarix < bugun ? `<div class="cell-sub">${Math.round((new Date(bugun) - new Date(r.novbeti_tarix)) / 864e5)} gün keçib</div>` : ''}</td>
          <td><div class="cell-main">${esc(r.musteri || '')}</div><div class="cell-sub">${esc(r.telefon || '')}${r.unvan ? ' · ' + esc(r.unvan) : ''}</div></td>
          <td class="hide-m">${esc(r.mal || '')} <span class="muted">${esc(r.satis_no || '')}</span></td><td class="n"><b>${fmt(meb(r))}</b></td><td class="n hide-m">${fmt(r.ayliq)}</td><td class="n">${fmt(r.qaliq)}</td></tr>`).join('')}</tbody></table></div>`).join('');
    $$('[data-s]').forEach(tr => tr.onclick = () => satisModal(+tr.dataset.s));
  };
  $('#axtar').oninput = draw; draw();
}

/* =====================================================================
   MƏNFƏƏT
   ===================================================================== */
async function pageMenfeet() {
  shell('menfeet', 'Mənfəət', 'Satış gəliri, xərclər və əmək haqqı əsasında maliyyə nəticəsi (təsisçinin götürmələri nəzərə alınmır)', `<button class="btn" onclick="window.print()">${ico('print')}Çap / PDF</button>`);
  const [aylar, kat, qr] = await Promise.all([
    q(sb.from('v_aylar').select('*').order('ay', { ascending: false })),
    q(sb.from('v_rasxod_kateqoriya').select('*')),
    all(() => sb.from('v_qrafik').select('id,maya').gt('maya', -1).order('id')),
  ]);
  const sat = qr.length ? await all(() => sb.from('v_satislar').select('id,ay,deyer').in('id', qr.map(r => r.id)).order('id')) : [];
  const mayaMap = Object.fromEntries(qr.map(r => [r.id, num(r.maya)]));
  const mat = a => kat.filter(k => k.ay === a && k.kateqoriya === 'Material').reduce((x, k) => x + num(k.cem), 0);
  const rows = aylar.map(a => {
    const m = mat(a.ay), diger = num(a.rasxod) - m, menf = num(a.satis) - num(a.rasxod) - num(a.maas);
    const ms = sat.filter(s => s.ay === a.ay);
    return { ay: a.ay, satis: num(a.satis), mat: m, diger, maas: num(a.maas), menf, faiz: num(a.satis) ? menf / num(a.satis) * 100 : 0,
      mayaSay: ms.length, mayaMenf: ms.reduce((x, s) => x + num(s.deyer) - mayaMap[s.id], 0) };
  });
  const s12 = rows.slice(0, 12), cem = k => s12.reduce((a, r) => a + r[k], 0);
  $('#page').innerHTML = `
    <div class="grid kpis">
      <div class="card kpi"><div class="lbl">Bu ayın mənfəəti</div><div class="val ${rows[0] && rows[0].menf < 0 ? 'neg' : 'pos'}">${man(rows[0] ? rows[0].menf : 0)}</div><div class="cmp">${rows[0] ? fmt(rows[0].faiz, 1) + '% satışdan' : ''}</div></div>
      <div class="card kpi"><div class="lbl">Keçən ay</div><div class="val ${rows[1] && rows[1].menf < 0 ? 'neg' : 'pos'}">${man(rows[1] ? rows[1].menf : 0)}</div></div>
      <div class="card kpi"><div class="lbl">Son 12 ay cəmi</div><div class="val ${cem('menf') < 0 ? 'neg' : 'pos'}">${man(cem('menf'))}</div><div class="cmp">Satış ${man(cem('satis'))}</div></div>
      <div class="card kpi"><div class="lbl">Maya dəyəri yazılmış satışlar</div><div class="val">${sat.length}</div><div class="cmp">Onlardan mənfəət: ${man(sat.reduce((x, s) => x + num(s.deyer) - mayaMap[s.id], 0))}</div></div>
    </div>
    <div class="tbl-wrap" style="margin-top:16px"><table class="t">
      <thead><tr><th>Ay</th><th class="n">Satış</th><th class="n hide-m">Material</th><th class="n hide-m">Digər xərclər</th><th class="n hide-m">Maaş</th><th class="n">Mənfəət</th><th class="n">%</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td style="white-space:nowrap">${ayAdi(r.ay)}</td><td class="n">${fmt(r.satis)}</td><td class="n hide-m">${fmt(r.mat)}</td><td class="n hide-m">${fmt(r.diger)}</td><td class="n hide-m">${fmt(r.maas)}</td>
        <td class="n ${r.menf < 0 ? 'neg' : ''}"><b>${fmt(r.menf)}</b></td><td class="n">${fmt(r.faiz, 1)}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td>Son 12 ay</td><td class="n">${fmt(cem('satis'))}</td><td class="n hide-m">${fmt(cem('mat'))}</td><td class="n hide-m">${fmt(cem('diger'))}</td><td class="n hide-m">${fmt(cem('maas'))}</td><td class="n">${fmt(cem('menf'))}</td><td class="n">${cem('satis') ? fmt(cem('menf') / cem('satis') * 100, 1) : ''}</td></tr></tfoot></table></div>
    <p class="muted" style="font-size:13px">Satış — həmin ayda satılan malların tam dəyəridir (kreditlə satılanlar da daxil). 2026-cı ilin fevralından əvvəlki aylarda xərclər Excel-də yazdığınız aylıq orta rəqəmdir.
    Satışa "maya dəyəri" yazsanız, hər satışın öz mənfəəti də görünəcək.</p>`;
}

/* =====================================================================
   JURNAL
   ===================================================================== */
const JC = { muqavileler: 'Müqavilə', satislar: 'Satış', satis_odenisleri: 'Müştəri ödənişi', musteriler: 'Müştəri', rasxodlar: 'Xərc', isciler: 'İşçi', isci_odenisleri: 'İşçi ödənişi',
  maas_deyisiklikleri: 'Maaş dəyişikliyi', kassa_diger: 'Kassa əməliyyatı', sifarisler: 'Sifariş', ayarlar: 'Ayar',
  qaimeler: 'Qaimə', qaime_odenisleri: 'Qaimə ödənişi', bank_emeliyyatlari: 'Bank / kassa əməliyyatı', bank_hesablari: 'Bank hesabı', gomruk: 'Gömrük bəyannaməsi',
  emekdaslar: 'Əməkdaş', emek_haqqi: 'Əmək haqqı', alis_aktlari: 'Alış aktı', mal_kataloq: 'Mal kataloqu', yazilan_qaimeler: 'Yazılan qaimə', uzvler: 'İstifadəçi' };
// jurnalda sahələrin oxunaqlı adları; texniki sahələr göstərilmir
const JF = { tarix: 'tarix', esas: 'məbləğ (ƏDV-siz)', edv: 'ƏDV', edvsiz: 'ƏDV-yə cəlb olunmayan', voen: 'VÖEN', kontragent: 'kontragent', mebleg: 'məbləğ', status: 'status',
  qeyd: 'qeyd', nov: 'növ', seriya: 'seriya', nomre: 'nömrə', hesab_id: 'hesab', teyinat: 'təyinat', kateqoriya: 'kateqoriya', maas: 'maaş', ad: 'ad', vezife: 'vəzifə',
  rol: 'vəzifə', icazeler: 'icazələr', ise_qebul: 'işə qəbul', cixis: 'işdən çıxış', ilkin_qaliq: 'ilkin qalıq', bank: 'bank', deyer: 'dəyər', qaytarma: 'qaytarma', ilkin: 'ilkin qalıq' };
const J_GIZLI = ['id', 'magaza_id', 'yaradildi', 'xam', 'status_bax', 'kohne_status', 'status_deyisib', 'secili', 'admin_giris', 'yazilib', 'user_id', 'qaime_id', 'sened'];
const ayarAd = k => k === 'bagli_tarix' ? 'Bağlı dövr' : /^mdss_gelir_/.test(k) ? 'Aylıq satış (ƏDV-li) — ' + ayAdi(k.slice(-7) + '-01') : /^satis_azad_/.test(k) ? 'Aylıq satış (azad) — ' + ayAdi(k.slice(-7) + '-01')
  : /^mal_qaliq_son_/.test(k) ? 'Mal qalığı (ilin sonu, faktiki) — ' + k.slice(-4) : /^mal_qaliq_/.test(k) ? 'Mal qalığı (ilin əvvəli) — ' + k.slice(-4)
  : /^emek_son_/.test(k) ? 'Əmək haqqı tarixədək — ' + ayAdi(k.slice(-7) + '-01') : (Object.fromEntries(REKVIZIT)[k] || ({ edv_rent: 'ƏDV rentabellik faizi', icare_aylik: 'Aylıq icarə', sade_derece: 'Sadələşdirilmiş vergi dərəcəsi', vergi_rejimi: 'Vergi rejimi' })[k] || k);
const JE = { INSERT: ['yazıldı', 'b-green'], UPDATE: ['dəyişdirildi', 'b-blue'], DELETE: ['silindi', 'b-red'] };
function jurnalIzah(j) {
  const r = j.yeni || j.kohne || {};
  const p = [];
  const jv = (k, v) => v == null || v === '' ? '—' : typeof v === 'boolean' ? (v ? 'bəli' : 'xeyr') : ['esas', 'edv', 'edvsiz', 'mebleg', 'maas', 'ilkin_qaliq'].includes(k) ? fmt(v, 2) + ' ₼'
    : /tarix|ise_qebul|cixis/.test(k) && /^\d{4}-\d{2}-\d{2}/.test(v) ? fd(String(v).slice(0, 10)) : k === 'rol' ? (VEZIFE_AD[v] || v) : typeof v === 'object' ? 'dəyişdi' : String(v);
  if (j.cedvel === 'qaimeler') { p.push(`${r.istiqamet === 'geden' ? 'Gedən' : 'Gələn'}${r.ilkin ? ' (ilkin qalıq)' : ''} ${[r.seriya, r.nomre].filter(Boolean).join(' ')}`.trim(), qisaAd(r.kontragent || '') || r.voen || '', fd(r.tarix), fmt(num(r.esas) + num(r.edv) + num(r.edvsiz), 2) + ' ₼'); }
  else if (j.cedvel === 'qaime_odenisleri') p.push(fd(r.tarix), fmt(r.mebleg, 2) + ' ₼' + (num(r.edv) ? ` (ƏDV ${fmt(r.edv, 2)})` : ''), r.qeyd || '');
  else if (j.cedvel === 'bank_emeliyyatlari') p.push(fd(r.tarix), r.nov || '', fmt(r.mebleg, 2) + ' ₼', r.kontragent || '', r.teyinat || '');
  else if (j.cedvel === 'bank_hesablari') p.push(r.bank || '', r.hesab_no || '', r.valyuta || '');
  else if (j.cedvel === 'gomruk') p.push(fd(r.tarix), r.beyanname || '', r.terefdas || '');
  else if (j.cedvel === 'emek_haqqi') p.push(r.ay ? ayAdi(r.ay) : '', r.hesablanan != null ? fmt(r.hesablanan, 2) + ' ₼' : '');
  else if (j.cedvel === 'ayarlar') { p.push(ayarAd(r.acar) + ': ' + (j.emeliyyat === 'DELETE' ? 'silindi' : (/tarix/.test(r.acar) && r.deyer ? fd(r.deyer) : r.deyer || '—'))); return p.filter(Boolean).join(' · '); }
  if (['qaimeler', 'qaime_odenisleri', 'bank_emeliyyatlari', 'bank_hesablari', 'gomruk', 'emek_haqqi'].includes(j.cedvel)) {
    if (j.emeliyyat === 'UPDATE' && j.kohne && j.yeni) { const d = Object.keys(j.yeni).filter(k => !J_GIZLI.includes(k) && JSON.stringify(j.yeni[k]) !== JSON.stringify(j.kohne[k]))
      .map(k => `${JF[k] || k}: ${jv(k, j.kohne[k])} → ${jv(k, j.yeni[k])}`); if (d.length) p.push('(' + d.join(', ') + ')'); }
    return p.filter(Boolean).join(' · ');
  }
  if (r.satis_no) p.push(r.satis_no);
  if (r.ad) p.push(r.ad);
  if (r.musteri) p.push(r.musteri);
  if (r.aciqlama) p.push(r.aciqlama);
  if (r.mal && !r.satis_no) p.push(r.mal);
  if (r.nov && j.cedvel === 'isci_odenisleri') p.push(r.nov);
  if (r.mebleg != null) p.push(fmt(r.mebleg) + ' ₼');
  if (r.deyer != null && j.cedvel === 'satislar') p.push(fmt(r.deyer) + ' ₼');
  if (r.acar) p.push(r.acar + ' = ' + (r.deyer || ''));
  if (j.emeliyyat === 'UPDATE' && j.kohne && j.yeni) {
    const d = Object.keys(j.yeni).filter(k => !J_GIZLI.includes(k) && JSON.stringify(j.yeni[k]) !== JSON.stringify(j.kohne[k]))
      .map(k => `${JF[k] || k}: ${jv(k, j.kohne[k])} → ${jv(k, j.yeni[k])}`);
    if (d.length) p.push('(' + d.join(', ') + ')');
  }
  return p.join(' · ');
}
async function pageJurnal(params) {
  const c = params.get('c') || '';
  shell('jurnal', 'Dəyişiklik jurnalı', 'İstifadəçilərin daxil etdiyi, dəyişdirdiyi və sildiyi məlumatların tarixçəsi', `<select class="in" id="ced" style="width:auto"><option value="">Hamısı</option>${Object.entries(JC).map(([k, v]) => `<option value="${k}" ${c === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <button class="btn" onclick="window.print()">${ico('print')}Çap</button>`);
  $('#ced').onchange = e => location.hash = '#/jurnal' + (e.target.value ? '?c=' + e.target.value : '');
  let b = sb.from('jurnal').select('*');
  if (c) b = b.eq('cedvel', c);
  const rows = await q(b.order('zaman', { ascending: false }).range(0, 299));
  $('#page').innerHTML = rows.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Vaxt</th><th>Kim</th><th>Nə</th><th>Təfərrüat</th></tr></thead>
    <tbody>${rows.map(j => { const z = new Date(j.zaman); const e = JE[j.emeliyyat] || [j.emeliyyat, 'b-gray']; return `<tr><td style="white-space:nowrap">${fd(iso(z))} ${String(z.getHours()).padStart(2, '0')}:${String(z.getMinutes()).padStart(2, '0')}</td>
      <td>${esc(girisAd(j.email || ''))}</td><td style="white-space:nowrap">${JC[j.cedvel] || j.cedvel} <span class="badge ${e[1]}">${e[0]}</span></td><td>${esc(jurnalIzah(j))}</td></tr>`; }).join('')}</tbody></table></div>
    <p class="muted" style="font-size:13px">Son 300 qeyd göstərilir.</p>` : '<div class="card empty">Hələ qeyd yoxdur — proqramda edilən hər dəyişiklik burada görünəcək.</div>';
}

/* =====================================================================
   AYARLAR: firma, istifadəçilər, Excel-ə ixrac
   ===================================================================== */
async function pageAyarlar(params) {
  params = params || new URLSearchParams();
  const w = canWrite() && icaze('ayarlar'), yaz = icaze('istifadeciler'), muh = muhFirma();
  const BOL = [['umumi', muh ? 'Abunə və şirkət' : 'Abunə və dükan'], ['rekv', 'Rekvizitlər'], ...(muh ? [['vergi', 'Vergi və ödənişlər']] : [['satis', 'Satış ayarları']]), ...(yaz ? [['bild', 'Telegram']] : []), ['ehtiyat', 'Ehtiyat nüsxə']];
  if (params.get('t') === 'ist') { location.hash = '#/heyet'; return; }
  const t = BOL.some(x => x[0] === params.get('t')) ? params.get('t') : 'umumi';
  shell('ayarlar', 'Ayarlar', '', '');
  const [A, ist0] = await Promise.all([ayarlar(), q(sb.from('uzvler').select('*').eq('magaza_id', S.magaza.id).order('yaradildi'))]);
  const ist = ist0.filter(i => !i.admin_giris || i.user_id === S.user.id);
  const rolAd = { gozleyir: '— Təsdiq gözləyir —', admin: 'Admin', muhasib: 'Mühasib', operator: 'Operator', sahibkar: 'Direktor', kuryer: 'Kuryer', bloklu: 'Bloklanıb' };
  const dis = w ? '' : 'disabled';
  const sat = (l, v) => `<tr><td class="muted" style="width:200px">${l}</td><td>${v}</td></tr>`;
  const el = [S.sistem.elaqe_telefon && esc(S.sistem.elaqe_telefon), S.sistem.elaqe_whatsapp && `<a href="https://wa.me/${S.sistem.elaqe_whatsapp.replace(/\D/g, '')}" target="_blank">WhatsApp</a>`].filter(Boolean).join(' · ');
  const icerik = {
    umumi: `<div class="card"><h3>Abunə ${S.magaza.dayandirilib ? '<span class="badge b-red">dayandırılıb</span>' : S.aktiv ? '<span class="badge b-green">qüvvədə</span>' : '<span class="badge b-red">bitib</span>'}</h3>
        <table class="ay-t"><tbody>
          ${sat('Vəziyyət', S.magaza.dayandirilib ? 'Hesab dayandırılıb — məlumatlara baxmaq və Excel-ə yükləmək olar' : S.aktiv ? 'Abunə qüvvədədir' : 'Abunə bitib — yeni yazı üçün uzadın')}
          ${sat('Bitmə', `<b>${fd(S.magaza.abune_bitir)}</b>${S.aktiv ? ` — ${S.qalan} gün qalıb` : ''}`)}
          ${sat('Qeydiyyat', fd(String(S.magaza.qeydiyyat || '').slice(0, 10)))}
          ${sat('Şirkət ID', `<code>${S.magaza.id}</code>`)}
          ${sat('İstifadəçilər', String(ist.length))}
          ${S.sistem.qiymet ? sat('Qiymət', esc(S.sistem.qiymet)) : ''}
          ${el ? sat('Uzatmaq üçün', el) : ''}</tbody></table></div>
      <div class="card" style="margin-top:16px"><h3>${muh ? 'Şirkət' : 'Dükan'}</h3>
        <form id="mgf" class="row3" style="margin:0"><div class="field"><label class="f">${muh ? 'Şirkətin adı' : 'Dükanın adı'}</label><input class="in" name="ad" value="${esc(S.magaza.ad)}" ${yaz ? '' : 'disabled'} required></div>
          <div class="field" ${BREND ? 'style="display:none"' : ''}><label class="f">Sahə</label><select class="in" name="sahe" ${yaz ? '' : 'disabled'}>${saheOpt(S.magaza.sahe || 'mebel')}</select></div>
          <div class="field"><label class="f">Telefon</label><input class="in" name="tel" value="${esc(S.magaza.telefon || '')}" ${yaz ? '' : 'disabled'}></div>
          ${yaz ? '<div><button class="btn primary">Yadda saxla</button></div>' : ''}</form></div>
      <div class="card" style="margin-top:16px;display:flex;gap:14px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:220px"><h3 style="margin:0 0 4px">🔒 Təhlükəsizlik</h3><p class="muted" style="font-size:13px;margin:0">Şifrənin dəyişdirilməsi və fəaliyyət olmadıqda avtomatik çıxış müddəti (hazırda: ${(CIXIS_SECIM.find(x => x[0] === cixisDeq()) || [0, cixisDeq() + ' dəqiqə'])[1]}).</p></div><button class="btn" id="tehb">Ayarla</button></div>
      ${quraşdırılıb() ? '' : `<div class="card" style="margin-top:16px;display:flex;gap:14px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:220px"><h3 style="margin:0 0 4px">📲 Telefonda və kompüterdə proqram kimi</h3><p class="muted" style="font-size:13px;margin:0">iPhone, Android və Windows-da ayrıca ikonla, öz pəncərəsində açılır. Yeniləmələr özü gəlir.</p></div><button class="btn primary" id="qurb">Proqram kimi quraşdır</button></div>`}
      <div class="card" id="dovrk"><h3 style="margin-bottom:4px">Dövrün bağlanması ${A.bagli_tarix ? `<span class="badge b-amber">🔒 ${fd(A.bagli_tarix)}-dək bağlıdır</span>` : '<span class="badge b-green">açıqdır</span>'}</h3>
        <p class="muted" style="font-size:13px;margin:0 0 10px">Bəyannamə verildikdən sonra həmin dövrü bağlayın: bağlı tarixədək olan qaimə, ödəniş, bank, gömrük, əmək haqqı${muh ? '' : ', satış və xərc'} məlumatı əlavə edilə, dəyişdirilə və silinə bilməz.</p>
        ${S.rol === 'admin' || S.magaza.sahib_id === S.user.id || S.admin ? `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><input class="in" type="date" id="dovrt" value="${A.bagli_tarix || ayinSonu(ayBasi(new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)))}" style="width:auto">
          <button class="btn primary" id="dovrok">Bu tarixədək bağla</button>${A.bagli_tarix ? '<button class="btn" id="dovrac">Dövrü aç</button>' : ''}</div>` : '<div class="muted" style="font-size:13px">Dövrü şirkət sahibi və ya admini bağlayır.</div>'}</div>`,
    rekv: `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center"><h3 style="margin:0">Rekvizitlər</h3><a href="#" id="kartac">Şirkət kartı →</a></div>
        <p class="muted" style="font-size:13px">${muh ? 'Şirkət kartında və üzləşmə aktlarında çıxır.' : 'Müqavilə, çek və qəbzlərdə çıxır.'}</p>
        <form id="rf">${(muh ? REKVIZIT : REKVIZIT.filter(([k]) => ['firma_adi', 'firma_voen', 'firma_unvan', 'firma_telefon', 'bank_adi', 'iban'].includes(k))).map(([k, n]) => `<div class="field"><label class="f">${n}</label>${k === 'edv_payer' ? `<select class="in" name="${k}" ${dis}>${['', 'Bəli', 'Xeyr'].map(o => `<option ${(A[k] || '') === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`
          : k === 'huquqi_forma' ? `<select class="in" name="${k}" ${dis}>${[['', 'VÖEN-ə görə avtomatik (' + (fsMi({ firma_voen: A.firma_voen }) ? 'fərdi sahibkar' : 'hüquqi şəxs') + ')'], ['Hüquqi şəxs', 'Hüquqi şəxs (MMC, ASC…)'], ['Fərdi sahibkar', 'Fərdi sahibkar (fiziki şəxs)']].map(([v, t]) => `<option value="${v}" ${(A[k] || '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`
          : k === 'vergi_rejimi' ? `<select class="in" name="${k}" ${dis}>${['', 'Mənfəət vergisi + ƏDV', 'Mənfəət vergisi', 'Sadələşdirilmiş vergi', 'Fərdi sahibkar (gəlir vergisi)'].map(o => `<option ${(A[k] || '') === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`
          : `<input class="in" name="${k}" value="${esc(A[k] || (k === 'firma_adi' ? S.magaza.ad : ''))}" ${dis}>`}</div>`).join('')}${w ? '<button class="btn primary">Yadda saxla</button>' : ''}</form></div>`,
    satis: `<div class="card"><h3>Satış ayarları</h3><form id="sf2">
        <div class="row3"><div class="field"><label class="f">Gecikmə cəriməsi, gündəlik %</label><input class="in" type="number" step="0.01" min="0" name="cerime_gunluk" value="${esc(A.cerime_gunluk || '0')}" ${dis}></div>
          <div class="field"><label class="f">Güzəşt (gün)</label><input class="in" type="number" min="0" name="cerime_guzest" value="${esc(A.cerime_guzest || '3')}" ${dis}></div>
          <div class="field"><label class="f">Maksimum %</label><input class="in" type="number" min="0" name="cerime_max" value="${esc(A.cerime_max || '20')}" ${dis}></div></div>
        <div class="muted" style="font-size:12.5px;margin:-6px 0 14px">0 yazsanız cərimə hesablanmır. Məs. 0,1% gündəlik: 300 ₼ gecikən ödəniş 10 gün gecikəndə 3 ₼.</div>
        <div class="field"><label class="f">Qiymət növlərinin adları</label><div class="row2" style="gap:6px">${QNOV_DEF.map((d, i) => `<input class="in" name="qiymet_ad_${i + 1}" value="${esc(A['qiymet_ad_' + (i + 1)] || '')}" placeholder="${esc(d)}" ${dis} style="margin-bottom:6px">`).join('')}</div></div>
        <div class="field"><label class="f">Çekin altındakı yazı</label><input class="in" name="cek_altyazi" value="${esc(A.cek_altyazi || '')}" ${dis}></div>
        <div class="field"><label class="f">Müqavilənin şərtləri</label><textarea class="in" name="muqavile_sertleri" rows="4" ${dis}>${esc(A.muqavile_sertleri || '')}</textarea></div>
        ${w ? '<button class="btn primary">Yadda saxla</button>' : ''}</form></div>`,
    ist: `<div class="card" style="padding:0"><h3 style="padding:18px 20px 0">İstifadəçilər</h3>
        <table class="t" data-flt="0"><tbody>${ist.map(i => `<tr><td><div class="cell-main">${esc(i.ad || i.email || '')}</div><div class="cell-sub">${esc(i.email || '')}${i.user_id === S.user.id ? ' · siz' : ''}</div>${i.rol === 'gozleyir' ? '<span class="badge b-amber">Qoşulmaq istəyir — rol seçib təsdiqləyin və ya bloklayın</span>' : ''}</td>
          <td style="width:220px">${yaz && i.user_id !== S.user.id ? `<select class="in" data-u="${i.user_id}">${Object.entries(rolAd).map(([k, v]) => `<option value="${k}" ${i.rol === k ? 'selected' : ''}>${v}</option>`).join('')}</select>` : `<span class="badge ${i.rol === 'muhasib' ? 'b-blue' : i.rol === 'bloklu' ? 'b-red' : 'b-gray'}">${rolAd[i.rol] || i.rol}</span>`}</td></tr>`).join('')}</tbody></table>
        ${yaz ? `<div style="padding:12px 20px 18px"><b style="font-size:14px">Dəvət kodu</b><div class="muted" style="font-size:13px;margin:4px 0 8px">Kodu yalnız etibar etdiyiniz şəxsə verin. O, qeydiyyatda və ya "Şirkətlər → Kodla qoşul" ilə bu kodu yazanda siyahıda <b>"Təsdiq gözləyir"</b> kimi görünür və siz rol seçənə qədər heç nə görə bilmir. Kod başqasının əlinə keçibsə, "Yeni kod" basın.</div>
          <div style="display:flex;align-items:center;gap:10px"><span class="dkod" id="kod">${esc(S.magaza.devet_kodu)}</span><button class="btn sm" id="kodkop">Kopyala</button><button class="btn sm" id="kodyen">Yeni kod</button></div></div>` : ''}</div>`,
    bild: '<div class="card" id="tg"><h3>Telegram xülasəsi</h3><div class="muted">Yüklənir…</div></div>',
    vergi: muh ? `<div class="card"><h3>Vergi və ödənişlər</h3><p class="muted" style="font-size:13px">"Büdcə ödənişləri" bu məlumatlarla hesablanır.</p>
        <form id="vf">
          <div class="field"><label class="f">Şirkətin növü</label><div style="padding:8px 0"><b>${fsMi(A) ? 'Fərdi sahibkar (fiziki şəxs)' : 'Hüquqi şəxs'}</b> <span class="muted" style="font-size:12.5px">— dəyişmək üçün: Rekvizitlər → Hüquqi forma</span></div></div>
          ${fsMi(A) ? `<div class="field"><label class="f">Sahibkarın fəaliyyət sahəsi</label><select class="in" name="fs_sahe" ${dis}>${Object.keys(FS_SAHE_KOD).map(x => `<option ${x === (A.fs_sahe || 'Ticarət') ? 'selected' : ''}>${x}</option>`).join('')}</select>
            <div class="muted" style="font-size:12.5px;margin-top:4px">Sahibkarın MDSS kodu: Ticarət — 121340, Tikinti — 121350</div></div>` : ''}
          <div class="field"><label class="f">Vergi rejimi</label><div style="padding:8px 0"><b>${esc(A.vergi_rejimi || 'seçilməyib')}</b> <span class="muted" style="font-size:12.5px">— dəyişmək üçün: Rekvizitlər → Vergi rejimi</span></div></div>
          ${sadeMi(A) ? `<div class="row2"><div class="field"><label class="f">Sadələşdirilmiş vergi dərəcəsi (%)</label><input class="in" name="sade_derece" value="${esc(A.sade_derece || '2')}" style="max-width:140px" ${dis}>
              <div class="muted" style="font-size:12.5px;margin-top:4px">Ümumi hal 2%; ictimai iaşə və bəzi fəaliyyətlər üçün fərqli dərəcə ola bilər.</div></div>
            <div class="field"><label class="f">Büdcə təsnifat kodu</label><input class="in" name="sade_kod" value="${esc(A.sade_kod || '')}" placeholder="ödəniş qəbzindəki kod" style="max-width:200px" ${dis}></div></div>
            <div class="muted" style="font-size:12.5px;margin:-4px 0 14px">Sadələşdirilmiş vergi "Aylıq satış"dakı bütün satışdan hesablanır; bəyannamə və ödəniş rübdən sonrakı ayın 20-dək. ƏDV hesablanmır.</div>` : `
          <div class="field"><label class="f">ƏDV — rentabellik faizi (%)</label><input class="in" name="edv_rent" value="${esc(A.edv_rent == null || A.edv_rent === '' ? '8' : A.edv_rent)}" style="max-width:140px" ${dis}>
            <div class="muted" style="font-size:12.5px;margin-top:4px">Ayın ƏDV-si = aylıq satışın ƏDV hissəsi (satış × 18/118) × bu faiz. Məs. 11 800 ₼ satış → 1 800 ₼ × 8% = 144 ₼. Kod: ${fsMi(A) ? '114118' : '114117'}.</div></div>`}
          <div class="row2"><div class="field"><label class="f">Fiziki şəxsə aylıq icarə haqqı (₼)</label><input class="in" name="icare_aylik" value="${esc(A.icare_aylik || '')}" placeholder="0,00" ${dis}></div>
            <div class="field"><label class="f">İcarəyə verən (soyad, ad, ata adı)</label><input class="in" name="icare_veren" value="${esc(A.icare_veren || '')}" ${dis}></div></div>
          <div class="row3"><div class="field"><label class="f">İcarəyə verənin FİN-i</label><input class="in" name="icare_fin" maxlength="7" value="${esc(A.icare_fin || '')}" placeholder="7 simvol" style="text-transform:uppercase" ${dis}></div>
            <div class="field"><label class="f">Doğum tarixi</label><input class="in" type="date" name="icare_dogum" value="${esc(A.icare_dogum || '')}" ${dis}></div>
            <div class="field"><label class="f">VÖEN-i (varsa)</label><input class="in" name="icare_voen" maxlength="10" value="${esc(A.icare_voen || '')}" ${dis}></div></div>
          <div class="muted" style="font-size:12.5px;margin:-4px 0 14px">Hər ay bu məbləğdən 14% vergi hesablanır (kod: ${fsMi(A) ? '111121' : '111254'}). Hüquqi şəxsə ödənilən icarəni yazmayın — ondan vergi tutulmur. İcarə yoxdursa boş saxlayın. Ad, FİN və doğum tarixi ÖMV bəyannaməsinin Əlavə 1-inə özü düşür.</div>
          ${w ? '<button class="btn primary">Yadda saxla</button>' : ''}</form></div>` : '',
    ehtiyat: `<div class="card"><h3>Ehtiyat nüsxə</h3><p class="muted" style="font-size:13px">${muh ? 'Bütün məlumatlar (qaimələr, ödənişlər, gömrük, bank, əmək haqqı, aktlar, kontragentlər) bir Excel faylına yüklənir.' : 'Bütün məlumatlar (müştərilər, satışlar, ödənişlər, xərclər, işçilər, kassa, sifarişlər) bir Excel faylına yüklənir.'}</p>
        <button class="btn primary" id="xls">${ico('down')}İxrac</button> <span class="muted" id="xlsinfo"></span></div>`,
  };
  $('#page').innerHTML = `<div class="ay-lay"><nav class="ay-nav">${BOL.map(([k, n]) => `<a href="#/ayarlar?t=${k}" class="${k === t ? 'on' : ''}">${n}</a>`).join('')}</nav><div class="ay-ic">${icerik[t]}</div></div>`;
  // --- hadisələr
  if ($('#qurb')) $('#qurb').onclick = proqramQur;
  if ($('#tehb')) $('#tehb').onclick = tehlukesizlikModal;
  if ($('#dovrok')) $('#dovrok').onclick = async () => {
    const t = $('#dovrt').value; if (!t) return toast('Tarixi seçin');
    if (!await tesdiq(`${fd(t)} tarixinədək (daxil) olan bütün məlumat bağlansın? Bundan sonra o dövrə heç kim yaza, dəyişə və silə bilməyəcək.`)) return;
    try { await q(sb.rpc('dovr_bagla', { t })); S.cache.ayar = null; toast(`${fd(t)}-dək dövr bağlandı`); route(); } catch (er) { fail(er); }
  };
  if ($('#dovrac')) $('#dovrac').onclick = async () => {
    if (!await tesdiq('Bağlı dövr açılsın? Köhnə məlumat yenidən dəyişdirilə biləcək.')) return;
    try { await q(sb.rpc('dovr_bagla', { t: null })); S.cache.ayar = null; toast('Dövr açıldı'); route(); } catch (er) { fail(er); }
  };
  if ($('#mgf')) {
    $('#mgf').sahe.onchange = async e => {
      if (await tesdiq(`Sahə "${saheAd(e.target.value)}" olaraq dəyişdirilsin?${e.target.value === 'muhasibat' ? ' Menyuda qaimə, ƏDV və əmək haqqı bölmələri açılacaq.' : ''}`)) $('#mgf').requestSubmit();
      else e.target.value = S.magaza.sahe || 'mebel';
    };
    $('#mgf').onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      try { await q(sb.from('magazalar').update({ ad: f.ad.value.trim(), telefon: f.tel.value.trim() || null, sahe: f.sahe.value }).eq('id', S.magaza.id));
        S.magaza.ad = f.ad.value.trim(); S.magaza.sahe = f.sahe.value; S.magaza.telefon = f.tel.value.trim(); S.firmalar.forEach(x => { if (x.id === S.magaza.id) x.ad = S.magaza.ad; }); toast('Yadda saxlanıldı'); route(); } catch (er) { fail(er); }
    };
  }
  if ($('#rf') && w) bankBagla($('#rf'), { iban: '[name=iban]', ad: '[name=bank_adi]', kod: '[name=bank_kod]', voen: '[name=bank_voen]', swift: '[name=bank_swift]', mh: '[name=bank_mh]' });
  if ($('#rf') && w) $('#rf').onsubmit = async e => { e.preventDefault(); const f = e.target;
    try { for (const el of f.elements) if (el.name) await ayarYaz(A, el.name, el.value.trim()); S.cache = {}; toast('Rekvizitlər yadda saxlanıldı'); } catch (er) { fail(er); } };
  if ($('#kartac')) $('#kartac').onclick = e => { e.preventDefault(); sirketKarti().catch(fail); };
  if ($('#vf') && w) $('#vf').onsubmit = async e => { e.preventDefault(); const f = e.target;
    const rq = n => f[n] ? f[n].value.trim().replace(/\s/g, '').replace(',', '.') : '';
    try { if (rq('icare_aylik') && isNaN(+rq('icare_aylik'))) return toast('İcarə haqqı rəqəm olmalıdır');
      if (rq('edv_rent') && isNaN(+rq('edv_rent'))) return toast('Rentabellik faizi rəqəm olmalıdır');
      if (rq('sade_derece') && isNaN(+rq('sade_derece'))) return toast('Dərəcə rəqəm olmalıdır');
      for (const el of f.elements) if (el.name) await ayarYaz(A, el.name, ['icare_aylik', 'edv_rent', 'sade_derece'].includes(el.name) ? rq(el.name) : el.value.trim()); S.cache = {}; toast('Yadda saxlanıldı'); } catch (er) { fail(er); } };
  if ($('#sf2') && w) $('#sf2').onsubmit = async e => { e.preventDefault(); const f = e.target;
    try { for (const el of f.elements) if (el.name) await ayarYaz(A, el.name, el.value.trim()); S.cache = {}; toast('Yadda saxlanıldı'); } catch (er) { fail(er); } };
  $$('[data-u]').forEach(sel => sel.onchange = async () => {
    try { await q(sb.rpc('isci_uzvluk', { u: sel.dataset.u, m: S.magaza.id, r: sel.value, ic: null })); toast('Vəzifə dəyişdirildi'); } catch (er) { fail(er); }
  });
  if ($('#kodkop')) $('#kodkop').onclick = () => { navigator.clipboard && navigator.clipboard.writeText($('#kod').textContent); toast('Kod kopyalandı'); };
  if ($('#kodyen')) $('#kodyen').onclick = async () => {
    if (!await tesdiq('Köhnə kod işləməyəcək. Yeni kod yaradılsın?')) return;
    try { const k = await q(sb.rpc('devet_yenile')); S.magaza.devet_kodu = k; $('#kod').textContent = k; toast('Yeni kod: ' + k); } catch (er) { fail(er); }
  };
  if ($('#xls')) $('#xls').onclick = () => (muh ? muhExcel() : excelIxrac()).catch(fail);
  if ($('#tg')) telegramKart().catch(er => { $('#tg').innerHTML = '<h3>Telegram xülasəsi</h3><div class="muted">Hələ qurulmayıb.</div>'; console.warn(er); });
}

/* ---------- Telegram gündəlik xülasə ---------- */
async function telegramKart() {
  const box = $('#tg');
  const [T] = await q(sb.from('telegram').select('*'));
  const al = await q(sb.from('telegram_alicilar').select('*').order('elave'));
  const api = (m, tk = T && T.token) => fetch(`https://api.telegram.org/bot${tk}/${m}`).then(r => r.json());
  const saat = T ? T.saat : 20;
  const qosulub = T && T.token;
  box.innerHTML = `<h3>Telegram xülasəsi</h3>
    <p class="muted" style="margin-top:-6px;font-size:13px">${muhFirma() ? 'Hər gün seçdiyiniz saatda Telegram-a günün və ayın qaimələri, ödənişlər, ƏDV, borclar, bank qalığı və növbəti bəyannamə müddəti göndərilir.' : 'Hər gün seçdiyiniz saatda Telegram-a günün satışları, kassa, xərclər, borclar və sabah ödəniş edəcək müştərilər göndərilir.'}</p>
    ${qosulub ? `<div class="info" style="margin-bottom:12px"><div><small style="display:block">Bot</small><b>${T.bot ? `<a href="https://t.me/${esc(T.bot)}" target="_blank">@${esc(T.bot)}</a>` : 'qoşulub'}</b></div>
       <div><small style="display:block">Göndərmə saatı (Bakı)</small><b><select class="in" id="tgsaat" style="padding:4px 8px;width:auto">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === saat ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select></b></div></div>` :
      `<ol style="font-size:13.5px;padding-left:18px;margin:0 0 12px;line-height:1.7">
        <li>Telegram-da <a href="https://t.me/BotFather" target="_blank"><b>@BotFather</b></a>-i açın, <b>/newbot</b> yazın.</li>
        <li>Bota ad verin (məs. <i>SimplePOS hesabat</i>), sonra sonu <b>bot</b> ilə bitən istifadəçi adı (məs. <i>simplepos_hesabat_bot</i>).</li>
        <li>BotFather-in verdiyi uzun kodu (token) aşağıya yapışdırın.</li></ol>`}
    <form id="tgf" class="field" style="display:flex;gap:8px;align-items:flex-end">
      <div style="flex:1"><label class="f">${qosulub ? 'Tokeni dəyiş' : 'Bot tokeni'}</label><input class="in" type="password" name="tk" autocomplete="off" placeholder="${qosulub ? '••••••••' : '123456789:ABC…'}"></div>
      <button class="btn ${qosulub ? '' : 'primary'}">Yoxla və saxla</button></form>
    ${qosulub ? `<div style="margin-top:14px"><label class="f">Kimə göndərilir</label>
      ${al.length ? `<table class="t"><tbody>${al.map(a => `<tr><td>${esc(a.ad || a.chat_id)}</td><td style="width:60px;text-align:right"><button class="btn danger" data-tgsil="${a.chat_id}" style="padding:4px 10px">Sil</button></td></tr>`).join('')}</tbody></table>`
        : '<div class="muted" style="font-size:13px">Hələ heç kim yoxdur.</div>'}
      <p class="muted" style="font-size:13px;margin:10px 0 8px">Mesaj almaq istəyən hər kəs Telegram-da ${T.bot ? `<a href="https://t.me/${esc(T.bot)}" target="_blank">@${esc(T.bot)}</a>` : 'bota'} yazıb <b>Start</b> bassın, sonra buradan “Alıcıları tap” düyməsini basın.</p>
      <button class="btn" id="tgtap">Alıcıları tap</button> <span id="tgyeni"></span></div>
      <div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="tgbax">Önizləmə</button><button class="btn green" id="tggon">İndi göndər</button><button class="btn danger" id="tgayir" style="margin-left:auto">Botu ayır</button></div>
      <pre id="tgpre" style="display:none;white-space:pre-wrap;font-family:inherit;font-size:13px;background:#faf4ea;border:1px solid var(--line);border-radius:10px;padding:12px;margin-top:10px"></pre>` : ''}`;

  $('#tgf').onsubmit = async e => {
    e.preventDefault();
    const tk = e.target.tk.value.trim();
    if (!/^\d+:[\w-]{20,}$/.test(tk)) return toast('Token düzgün deyil — BotFather-in verdiyi kodu tam yapışdırın');
    try {
      const r = await api('getMe', tk);
      if (!r.ok) return toast('Telegram bu tokeni qəbul etmədi');
      if (T) await q(sb.from('telegram').update({ token: tk, bot: r.result.username }).eq('magaza_id', S.magaza.id));
      else await q(sb.from('telegram').insert({ magaza_id: S.magaza.id, token: tk, bot: r.result.username, saat }));
      try { await q(sb.rpc('telegram_saat_qur', { h: saat })); } catch (_) {}
      toast('Bot qoşuldu: @' + r.result.username); telegramKart();
    } catch (er) { fail(er); }
  };
  if (!qosulub) return;
  $('#tgayir').onclick = async () => {
    if (!await tesdiq('Bot ayrılsın? Gündəlik mesajlar dayanacaq. Sonra yeni bot tokeni yapışdıra bilərsiniz.')) return;
    try { await q(sb.from('telegram').update({ token: null, bot: null }).eq('magaza_id', S.magaza.id)); toast('Bot ayrıldı'); telegramKart(); } catch (er) { fail(er); }
  };
  $('#tgsaat').onchange = async e => { try { await q(sb.rpc('telegram_saat_qur', { h: +e.target.value })); toast('Hər gün ' + e.target.selectedOptions[0].text + '-da göndəriləcək'); } catch (er) { fail(er); } };
  $$('[data-tgsil]').forEach(b => b.onclick = async () => { try { await q(sb.from('telegram_alicilar').delete().eq('magaza_id', S.magaza.id).eq('chat_id', b.dataset.tgsil)); telegramKart(); } catch (er) { fail(er); } });
  $('#tgtap').onclick = async () => {
    try {
      const r = await api('getUpdates');
      if (!r.ok) return toast('Telegram cavab vermədi: ' + (r.description || ''));
      const var_ = new Set(al.map(a => String(a.chat_id))), tap = new Map();
      for (const u of r.result) {
        const c = (u.message || u.my_chat_member || u.edited_message || {}).chat;
        if (c && !var_.has(String(c.id))) tap.set(String(c.id), c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || String(c.id));
      }
      $('#tgyeni').innerHTML = tap.size ? [...tap].map(([id, ad]) => `<button class="btn primary" data-tgel="${id}" data-ad="${esc(ad)}" style="margin:4px 4px 0 0">+ ${esc(ad)}</button>`).join('')
        : '<span class="muted" style="font-size:13px">Yeni yazan tapılmadı — bota Start basıb bir neçə saniyə sonra yenidən yoxlayın.</span>';
      $$('[data-tgel]').forEach(b => b.onclick = async () => {
        try {
          await q(sb.from('telegram_alicilar').insert({ magaza_id: S.magaza.id, chat_id: +b.dataset.tgel, ad: b.dataset.ad }));
          await api(`sendMessage?chat_id=${b.dataset.tgel}&text=${encodeURIComponent('✅ ' + firmaAdi() + ' — gündəlik xülasə bu çata göndəriləcək.')}`);
          toast(b.dataset.ad + ' əlavə olundu'); telegramKart();
        } catch (er) { fail(er); }
      });
    } catch (er) { fail(er); }
  };
  $('#tgbax').onclick = async () => {
    try { const t = await q(sb.rpc(muhFirma() ? 'telegram_metn_muh' : 'telegram_metn')); const pre = $('#tgpre'); pre.style.display = 'block'; pre.innerHTML = String(t).replace(/<(?!\/?b>)/g, '&lt;'); } catch (er) { fail(er); }
  };
  $('#tggon').onclick = async () => {
    try { const n = await q(sb.rpc('telegram_gonder')); toast(n ? n + ' alıcıya göndərildi' : 'Əvvəlcə alıcı əlavə edin'); } catch (er) { fail(er); }
  };
}

/* =====================================================================
   ADMIN PANEL — bütün dükanlar və abunələr
   ===================================================================== */
async function adminPaneleQayit() {
  try { await q(sb.rpc('admin_cix')); S.cache = {}; S.pos = null; YOL.length = 0; history.replaceState(null, '', SAYT() + '#/admin'); await start(); } catch (er) { fail(er); }
}
const ADM_TAB = a => `<div class="seg" id="admtab">${[['', 'Şirkətlər'], ['ist', 'Hesablar']].map(([k, t]) => `<button data-t="${k}" class="${k === a ? 'on' : ''}">${t}</button>`).join('')}</div>`;
const admTabBagla = () => $$('#admtab button').forEach(b => b.onclick = () => { location.hash = '#/admin' + (b.dataset.t ? '?t=' + b.dataset.t : ''); });
async function adminFirmaAc(id, ad) {
  try { await q(sb.rpc('admin_firmaya_gir', { m: id })); S.cache = {}; S.pos = null; YOL.length = 0; history.replaceState(null, '', SAYT()); await start(); toast(`${ad} açıldı`, 3000); } catch (er) { fail(er); }
}
async function pageAdminIst() {
  shell('admin', 'Admin panel', 'Qeydiyyatdan keçmiş istifadəçilər', `${ADM_TAB('ist')}<input class="in search" id="axtar" placeholder="Axtar: e-poçt, ad, şirkət">`);
  admTabBagla();
  const rows = await q(sb.rpc('admin_istifadeciler'));
  const rolA = VEZIFE_AD, sec = new Set();
  const silinir = r => r.user_id !== S.user.id;
  const draw = () => {
    const t = azLow($('#axtar').value || '');
    const l = rows.filter(r => !t || azLow([r.email, r.ad, r.telefon, ...(r.firmalar || []).map(f => f.ad)].join(' ')).includes(t));
    $('#page').innerHTML = `<div class="grid kpis"><div class="card kpi"><div class="lbl">İstifadəçilər</div><div class="val">${rows.length}</div></div>
        <div class="card kpi"><div class="lbl">Son 7 gündə girən</div><div class="val">${rows.filter(r => r.son_giris && gunFerqi(String(r.son_giris).slice(0, 10)) >= -7).length}</div></div>
        <div class="card kpi"><div class="lbl">Şirkəti olmayan</div><div class="val">${rows.filter(r => !(r.firmalar || []).length && !r.admin).length}</div></div></div>
      <div style="display:flex;align-items:center;gap:10px;margin-top:16px"><button class="btn danger" id="toplusil" ${sec.size ? '' : 'disabled'}>Seçilənləri sil${sec.size ? ` (${sec.size})` : ''}</button><span class="muted" style="font-size:12.5px">Öz hesabınız seçilmir. Vəzifələri dəyişmək üçün: <a href="#/heyet">İstifadəçilər</a></span></div>
      <div class="tbl-wrap" style="margin-top:10px"><table class="t"><thead><tr><th style="width:34px"><input type="checkbox" id="hamisec" ${l.filter(silinir).length && l.filter(silinir).every(r => sec.has(r.user_id)) ? 'checked' : ''}></th><th>İstifadəçi</th><th class="hide-m">Telefon</th><th class="hide-m">Məqsəd</th><th class="hide-m">Qeydiyyat</th><th class="hide-m">Son giriş</th><th>Şirkətləri</th><th class="hide-m"></th></tr></thead>
      <tbody>${l.map(r => `<tr><td>${silinir(r) ? `<input type="checkbox" data-sec="${r.user_id}" ${sec.has(r.user_id) ? 'checked' : ''}>` : ''}</td><td><div class="cell-main">${esc(r.ad || r.email)}${r.admin ? ' <span class="badge b-red">Super admin</span>' : ''}</div><div class="cell-sub">${esc(r.email)}</div>${r.user_id !== S.user.id ? `<button class="btn sm danger only-m" data-isil="${r.user_id}" style="margin-top:6px">Sil</button>` : ''}</td>
        <td class="hide-m">${esc(r.telefon || '')}</td><td class="hide-m">${esc(r.meqsed ? saheAd(r.meqsed) : '')}</td><td class="hide-m">${fd(String(r.qeydiyyat).slice(0, 10))}</td>
        <td class="hide-m">${r.son_giris ? fd(String(r.son_giris).slice(0, 10)) : '—'}</td>
        <td>${(r.firmalar || []).map(f => `<div style="display:flex;gap:8px;align-items:center;margin:2px 0"><button class="btn sm primary" data-ac="${f.id}" data-ad="${esc(f.ad)}">Aç →</button><span>${esc(f.ad)}</span><span class="muted" style="font-size:12px">${rolA[f.rol] || f.rol}</span></div>`).join('') || '<span class="muted">—</span>'}</td>
        <td class="hide-m">${r.user_id !== S.user.id ? `<button class="btn sm danger" data-isil="${r.user_id}">Sil</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">Tapılmadı</td></tr>'}</tbody></table></div>`;
    $$('[data-ac]').forEach(b => b.onclick = () => { b.disabled = true; adminFirmaAc(+b.dataset.ac, b.dataset.ad); });
    $$('[data-sec]').forEach(c => c.onchange = () => { c.checked ? sec.add(c.dataset.sec) : sec.delete(c.dataset.sec); draw(); });
    $('#hamisec').onchange = e => { l.filter(silinir).forEach(r => e.target.checked ? sec.add(r.user_id) : sec.delete(r.user_id)); draw(); };
    $('#toplusil').onclick = () => {
      const sl = rows.filter(r => sec.has(r.user_id)), fn = new Set(sl.flatMap(r => (r.firmalar || []).map(f => f.ad)));
      const m = modal(`${sl.length} istifadəçini sil`, `<div style="max-height:180px;overflow:auto;font-size:13.5px;margin-bottom:10px">${sl.map(r => `<div>${esc(r.email)}${r.ad ? ` <span class="muted">· ${esc(r.ad)}</span>` : ''}</div>`).join('')}</div>
        ${fn.size ? `<label style="display:flex;gap:8px;align-items:flex-start;font-size:13.5px"><input type="checkbox" id="fsil"> <span>Yalnız bu şəxslərin olan şirkətləri də <b>bütün məlumatları ilə</b> sil (${fn.size} şirkətə bağlıdırlar; başqa üzvü olan şirkətlərə toxunulmur)</span></label>` : ''}
        <div class="banner b-red-bg" style="margin-top:12px;font-size:13px">Bu əməliyyat geri qaytarılmır.</div>`,
        `<button class="btn" data-close>Ləğv et</button><button class="btn danger" id="silok">Hamısını sil</button>`);
      $('#silok', m).onclick = async () => { const fs = $('#fsil', m) && $('#fsil', m).checked;
        if (!await tesdiq(`${sl.length} hesab${fs ? ' və onların şirkətləri' : ''} həmişəlik silinsin?`)) return;
        $('#silok', m).disabled = true; let ok = 0, fc = 0; const xeta = [];
        for (const r of sl) { try { fc += await q(sb.rpc('admin_istifadeci_sil', { u: r.user_id, firmalar_da: !!fs })) || 0; ok++; } catch (er) { xeta.push(`${r.email}: ${(er && er.message) || er}`); } }
        closeModal(); toast(`${ok} hesab silindi${fc ? ` · ${fc} şirkət` : ''}`, 5000);
        if (xeta.length) await sorus('Silinmədi:\n' + xeta.join('\n'), { ok: 'Bağla', legv: 'Bağla', danger: false });
        pageAdminIst(); };
    };
    $$('[data-isil]').forEach(b => b.onclick = () => {
      const r = rows.find(x => x.user_id === b.dataset.isil), fl = r.firmalar || [];
      const m = modal('İstifadəçini sil', `<p style="margin-top:0">Hesab silinəcək: <b>${esc(r.email)}</b>${r.ad ? ` (${esc(r.ad)})` : ''}. Bu şəxs bir daha bu e-poçt və şifrə ilə daxil ola bilməyəcək — eyni e-poçtla yenidən qeydiyyatdan keçə bilər.</p>
        ${fl.length ? `<div style="font-size:13.5px;margin-bottom:8px">Bağlı olduğu şirkətlər: ${fl.map(f => `<b>${esc(f.ad)}</b> (${rolA[f.rol] || f.rol})`).join(', ')}</div>
          <label style="display:flex;gap:8px;align-items:flex-start;font-size:13.5px"><input type="checkbox" id="fsil"> <span>Yalnız bu şəxsin olan şirkətləri də <b>bütün məlumatları ilə</b> sil (başqa üzvü olan şirkətlərə toxunulmur)</span></label>` : ''}
        <div class="banner b-red-bg" style="margin-top:12px;font-size:13px">Bu əməliyyat geri qaytarılmır.</div>`,
        `<button class="btn" data-close>Ləğv et</button><button class="btn danger" id="silok">Hesabı sil</button>`);
      $('#silok', m).onclick = async () => { const fs = $('#fsil', m) && $('#fsil', m).checked;
        if (!await tesdiq(`${r.email} ${fs ? 'və onun şirkətləri ' : ''}həmişəlik silinsin?`)) return;
        $('#silok', m).disabled = true;
        try { const n = await q(sb.rpc('admin_istifadeci_sil', { u: r.user_id, firmalar_da: !!fs })); closeModal(); toast(`${r.email} silindi${n ? ` · ${n} şirkət silindi` : ''}`); pageAdminIst(); }
        catch (er) { $('#silok', m).disabled = false; await sorus(`Silinmədi: ${r.email}\n${(er && er.message) || er}`, { ok: 'Bağla', legv: 'Bağla', danger: false }); } };
    });
  };
  $('#axtar').oninput = draw; draw();
}
async function pageAdmin(params) {
  if (params && params.get('t') === 'ist') return pageAdminIst();
  shell('admin', 'Admin panel', 'Bütün şirkətlər və abunələr', `${ADM_TAB('')}<input class="in search" id="axtar" placeholder="Axtar: şirkət, ad, telefon, e-poçt">
    <div class="seg" id="nov">${[['hamisi', 'Hamısı'], ['satis', 'Satış'], ['muhasibat', 'Mühasibat']].map(([k, t], i) => `<button data-n="${k}" class="${i ? '' : 'on'}">${t}</button>`).join('')}</div>
    <div class="seg" id="fil">${[['hamisi', 'Hamısı'], ['aktiv', 'Aktiv'], ['bitir', 'Bitir (7 gün)'], ['bitib', 'Bitib']].map(([k, t], i) => `<button data-f="${k}" class="${i ? '' : 'on'}">${t}</button>`).join('')}</div>`);
  admTabBagla();
  const [rows, sis, ode] = await Promise.all([q(sb.rpc('admin_magazalar')), sistemOxu(), q(sb.from('abune_odenisleri').select('*').order('tarix', { ascending: false }))]);
  const buAy = ayBasi(today());
  const gelirAy = ode.filter(o => o.tarix >= buAy).reduce((a, o) => a + num(o.mebleg), 0);
  const gelirCem = ode.reduce((a, o) => a + num(o.mebleg), 0);
  const son12 = Array.from({ length: 12 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 11 + i); const a = iso(d).slice(0, 7);
    return { ay: a + '-01', c: ode.filter(o => o.tarix.slice(0, 7) === a).reduce((x, o) => x + num(o.mebleg), 0) }; });
  const mx = Math.max(1, ...son12.map(x => x.c));
  rows.forEach(r => { r.qalan = gunFerqi(r.abune_bitir); });
  let fil = 'hamisi', nov = 'hamisi';
  const wa = t => t ? `https://wa.me/${(t.replace(/\D/g, '').replace(/^0/, '994'))}` : '';
  const draw = () => {
    const s = ($('#axtar').value || '').toLocaleLowerCase('az');
    let list = rows.filter(r => !s || [r.ad, r.sahib_ad, r.telefon, r.email, r.uzvler].join(' ').toLocaleLowerCase('az').includes(s));
    if (nov === 'muhasibat') list = list.filter(r => r.sahe === 'muhasibat'); else if (nov === 'satis') list = list.filter(r => r.sahe !== 'muhasibat');
    if (fil === 'aktiv') list = list.filter(r => r.aktiv);
    if (fil === 'bitir') list = list.filter(r => r.aktiv && r.qalan <= 7);
    if (fil === 'bitib') list = list.filter(r => !r.aktiv);
    const say = f => rows.filter(f).length;
    $('#page').innerHTML = `
      <div class="grid kpis">
        <div class="card kpi"><div class="lbl">Şirkətlər</div><div class="val">${rows.length}</div><div class="cmp">satış ${say(r => r.sahe !== 'muhasibat')} · mühasibat ${say(r => r.sahe === 'muhasibat')}</div></div>
        <div class="card kpi"><div class="lbl">Aktiv</div><div class="val pos">${say(r => r.aktiv)}</div></div>
        <div class="card kpi"><div class="lbl">7 gün içində bitir</div><div class="val">${say(r => r.aktiv && r.qalan <= 7)}</div></div>
        <div class="card kpi"><div class="lbl">Bitib / dayandırılıb</div><div class="val neg">${say(r => !r.aktiv)}</div></div>
        <div class="card kpi"><div class="lbl">Gəlir — ${ayAdi(buAy)}</div><div class="val pos">${man(gelirAy)}</div><div class="cmp">Cəmi: ${man(gelirCem)}</div></div>
      </div>
      <div class="card" style="margin-top:16px"><h3>Abunə gəliri — son 12 ay</h3>
        <div class="bars">${son12.map(x => `<div class="col" title="${ayAdi(x.ay)}: ${man(x.c)}"><div class="pair"><div class="bar" style="height:${x.c / mx * 100}%;background:var(--c1)"></div></div><div class="lbl">${ayQisa(x.ay)}</div></div>`).join('')}</div></div>
      <div class="tbl-wrap" style="margin-top:16px"><table class="t"><thead><tr><th>Dükan</th><th class="hide-m">Əlaqə</th><th class="hide-m">Qeydiyyat</th><th>Abunə</th><th class="n hide-m">Ödəyib</th><th class="n hide-m">Müştəri / satış</th><th class="hide-m">Son iş</th><th class="hide-m"></th></tr></thead>
      <tbody>${list.map(r => `<tr><td><div class="cell-main">${esc(r.ad)} <span class="badge ${r.sahe === 'muhasibat' ? 'b-blue' : 'b-gray'}">${esc(saheAd(r.sahe))}</span></div><div class="cell-sub">${esc(r.uzvler || r.sahib_ad || '')}${r.uzv_sayi > 1 ? ` · ${r.uzv_sayi} istifadəçi` : ''}${r.admin_qeyd ? ` · <i>${esc(r.admin_qeyd)}</i>` : ''}</div>
          <div class="only-m" style="gap:6px;flex-wrap:wrap;margin-top:8px"><button class="btn sm primary" data-ac="${r.id}">Aç →</button><button class="btn sm green" data-od="${r.id}">₼ Ödəniş</button><button class="btn sm" data-uz="${r.id}" data-ay="1">+1 ay</button><button class="btn sm" data-ed="${r.id}">Düzəlt / Sil</button></div></td>
        <td class="hide-m"><div>${esc(r.telefon || '')}${r.telefon ? ` <a href="${wa(r.telefon)}" target="_blank" title="WhatsApp">WA</a>` : ''}</div><div class="cell-sub">${esc(r.email || '')}</div></td>
        <td class="hide-m">${fd(String(r.qeydiyyat).slice(0, 10))}</td>
        <td>${fd(r.abune_bitir)}<div>${r.dayandirilib ? '<span class="badge b-red">Dayandırılıb</span>' : r.qalan < 0 ? `<span class="badge b-red">${-r.qalan} gün keçib</span>` : `<span class="badge ${r.qalan <= 7 ? 'b-amber' : 'b-green'}">${r.qalan} gün qalıb</span>`}</div></td>
        <td class="n hide-m">${num(r.odenilib) ? fmt(r.odenilib) + ' ₼' : '—'}${r.son_odenis ? `<div class="cell-sub">${fd(r.son_odenis)}</div>` : ''}</td>
        <td class="n hide-m">${r.sahe === 'muhasibat' ? `${fmt(r.qaime_sayi)} qaimə` : `${fmt(r.musteri_sayi)} / ${fmt(r.satis_sayi)}`}</td>
        <td class="hide-m">${r.son_aktivlik ? fd(String(r.son_aktivlik).slice(0, 10)) : '—'}</td>
        <td class="n hide-m" style="white-space:nowrap"><button class="btn sm primary" data-ac="${r.id}">Aç →</button> <button class="btn sm green" data-od="${r.id}">₼ Ödəniş</button> <button class="btn sm" data-uz="${r.id}" data-ay="1">+1 ay</button> <button class="btn sm" data-ed="${r.id}">…</button></td></tr>`).join('')
        || '<tr><td colspan="8" class="empty">Şirkət tapılmadı</td></tr>'}</tbody></table></div>
      <div class="card" style="margin-top:16px;max-width:720px"><h3>Sistem ayarları</h3><p class="muted" style="margin-top:-6px;font-size:13px">Qeydiyyat səhifəsində və abunə xəbərdarlıqlarında görünür.</p>
        <form id="sf"><div class="row2"><div class="field"><label class="f">Əlaqə telefonu</label><input class="in" name="elaqe_telefon" value="${esc(sis.elaqe_telefon || '')}"></div>
        <div class="field"><label class="f">WhatsApp nömrəsi (994…)</label><input class="in" name="elaqe_whatsapp" value="${esc(sis.elaqe_whatsapp || '')}"></div></div>
        <div class="field"><label class="f">Əlaqə e-poçtu (giriş səhifəsində göstərilir)</label><input class="in" type="email" name="elaqe_email" value="${esc(sis.elaqe_email || '')}"></div>
        <div class="row2"><div class="field"><label class="f">Qiymət (məs. "ayda 20 ₼")</label><input class="in" name="qiymet" value="${esc(sis.qiymet || '')}"></div>
        <div class="field"><label class="f">Pulsuz sınaq (gün)</label><input class="in" type="number" min="0" name="sinaq_gun" value="${esc(sis.sinaq_gun || '14')}"></div></div>
        <button class="btn primary">Yadda saxla</button></form></div>`;
    $$('[data-ac]').forEach(b => b.onclick = async () => {
      const r = rows.find(x => x.id === +b.dataset.ac); b.disabled = true; adminFirmaAc(r.id, r.ad);
    });
    $$('[data-uz]').forEach(b => b.onclick = async () => {
      const r = rows.find(x => x.id === +b.dataset.uz), ay = +b.dataset.ay;
      if (!await tesdiq(`${r.ad} — abunə ${ay === 12 ? '1 il' : '1 ay'} uzadılsın?`)) return;
      try { const d = await q(sb.rpc('admin_uzat', { m: r.id, aylar: ay })); toast(`${r.ad}: ${fd(d)} tarixinə qədər`); pageAdmin(); } catch (er) { fail(er); }
    });
    $$('[data-od]').forEach(b => b.onclick = () => {
      const r = rows.find(x => x.id === +b.dataset.od);
      const md = modal(`Ödəniş qəbul et — ${esc(r.ad)}`, `<form id="of">
        <div class="row2"><div class="field"><label class="f">Məbləğ (₼)</label><input class="in" type="number" step="0.01" min="0" name="m" required></div>
        <div class="field"><label class="f">Neçə aylıq</label><select class="in" name="a">${[1, 2, 3, 6, 12].map(n => `<option value="${n}">${n === 12 ? '1 il' : n + ' ay'}</option>`).join('')}</select></div></div>
        <div class="field"><label class="f">Qeyd</label><input class="in" name="q" placeholder="məs. kartla, nağd"></div>
        <div class="muted" style="font-size:13px">İndiki bitmə tarixi: <b>${fd(r.abune_bitir)}</b></div></form>`,
        `<button class="btn" data-close>Ləğv et</button><button class="btn green" id="ok">Qəbul et və uzat</button>`);
      $('#ok', md).onclick = async () => {
        const f = $('#of', md); if (!f.reportValidity()) return;
        try { const d = await q(sb.rpc('admin_odenis', { m: r.id, mebleg: num(f.m.value), aylar: +f.a.value, qeyd: f.q.value })); closeModal(); toast(`${r.ad}: ${fd(d)} tarixinə qədər`); pageAdmin(); } catch (er) { fail(er); }
      };
    });
    $$('[data-ed]').forEach(b => b.onclick = () => {
      const r = rows.find(x => x.id === +b.dataset.ed);
      const ro = ode.filter(o => o.magaza_id === r.id);
      const md = modal(esc(r.ad), `<form id="af">
        <div class="row2"><div class="field"><label class="f">Abunə bitir</label><input class="in" type="date" name="d" value="${r.abune_bitir}" required></div>
        <div class="field"><label class="f">Vəziyyət</label><select class="in" name="st"><option value="0">Aktiv</option><option value="1" ${r.dayandirilib ? 'selected' : ''}>Dayandırılıb</option></select></div></div>
        <div class="field"><label class="f">Qeyd (yalnız siz görürsünüz)</label><input class="in" name="q" value="${esc(r.admin_qeyd || '')}" placeholder="məs. 3 ay ödəyib, kartla"></div></form>
        <h4 style="margin:12px 0 6px">Ödənişlər</h4>${ro.length ? `<table class="t"><tbody>${ro.map(o => `<tr><td>${fd(o.tarix)}</td><td class="n">${fmt(o.mebleg)} ₼</td><td>${o.aylar} ay</td><td class="muted">${esc(o.qeyd || '')}</td><td class="n"><button class="btn sm danger" data-os="${o.id}">Sil</button></td></tr>`).join('')}</tbody></table>` : '<div class="muted">Hələ ödəniş yoxdur</div>'}
        ${num(r.satis_sayi) === 0 ? `<div class="banner b-amber-bg" style="margin-top:12px;display:flex;justify-content:space-between;align-items:center;gap:10px">Bu dükan boşdur — tanıtım üçün nümunə məlumatla doldurmaq olar.<button class="btn sm" id="demo">Demo məlumatla doldur</button></div>` : ''}`,
        `<button class="btn danger" id="fsilbtn" style="margin-right:auto">Şirkəti sil</button><button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ok">Yadda saxla</button>`, true);
      $('#fsilbtn', md).onclick = async () => {
        const yaz = await sorus(`"${r.ad}" şirkəti BÜTÜN məlumatları ilə (satışlar, qaimələr, ödənişlər, istifadəçi bağlantıları) həmişəlik silinəcək. Təsdiq üçün şirkətin adını yazın:`, { input: '', ok: 'Sil', danger: true, legv: 'Ləğv et' });
        if (yaz == null) return; if (yaz.trim() !== r.ad.trim()) return toast('Ad düz yazılmayıb — silinmədi');
        try { await q(sb.rpc('admin_firma_sil', { m: r.id })); closeModal(); toast(`${r.ad} silindi`); pageAdmin(new URLSearchParams()); } catch (er) { fail(er); } };
      $$('[data-os]', md).forEach(x => x.onclick = async () => { if (!await tesdiq('Bu ödəniş qeydi silinsin? (bitmə tarixi dəyişmir)')) return;
        try { await q(sb.from('abune_odenisleri').delete().eq('id', +x.dataset.os)); closeModal(); pageAdmin(); } catch (er) { fail(er); } });
      if ($('#demo', md)) $('#demo', md).onclick = async () => { if (!await tesdiq(`"${r.ad}" dükanı 10 məhsul, 30 müştəri, ~45 satış, ödəniş və xərclərlə doldurulsun?`)) return;
        try { toast(await q(sb.rpc('admin_demo_doldur', { m: r.id }))); closeModal(); pageAdmin(); } catch (er) { fail(er); } };
      $('#ok', md).onclick = async () => {
        const f = $('#af', md); if (!f.reportValidity()) return;
        try { await q(sb.rpc('admin_deyis', { m: r.id, bitir: f.d.value, dayan: f.st.value === '1', qeyd: f.q.value.trim() })); closeModal(); toast('Yadda saxlanıldı'); pageAdmin(); } catch (er) { fail(er); }
      };
    });
    $('#sf').onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      try { for (const k of ['elaqe_telefon', 'elaqe_whatsapp', 'elaqe_email', 'qiymet', 'sinaq_gun']) if ((sis[k] || '') !== f[k].value.trim()) {
          if (k in sis) await q(sb.from('sistem').update({ deyer: f[k].value.trim() }).eq('acar', k)); else await q(sb.from('sistem').insert({ acar: k, deyer: f[k].value.trim() })); }
        await sistemOxu(); toast('Yadda saxlanıldı'); } catch (er) { fail(er); }
    };
  };
  $('#axtar').oninput = draw;
  $$('#fil button').forEach(b => b.onclick = () => { fil = b.dataset.f; $$('#fil button').forEach(x => x.classList.toggle('on', x === b)); draw(); });
  $$('#nov button').forEach(b => b.onclick = () => { nov = b.dataset.n; $$('#nov button').forEach(x => x.classList.toggle('on', x === b)); draw(); });
  draw();
}

/* ---------- Excel-ə ixrac (xarici kitabxanasız .xlsx) ---------- */
async function excelIxrac() {
  $('#xls').disabled = true; $('#xlsinfo').textContent = 'Hazırlanır…';
  const [mus, sat, pay, rx, isc, iod, kas, sif] = await Promise.all([
    all(() => sb.from('v_musteriler').select('*').order('id')),
    all(() => sb.from('v_satislar').select('*').order('id')),
    all(() => sb.from('satis_odenisleri').select('*').order('tarix').order('id')),
    all(() => sb.from('rasxodlar').select('*').order('tarix').order('id')),
    q(sb.from('v_isciler').select('*').order('id')),
    all(() => sb.from('isci_odenisleri').select('*').order('tarix').order('id')),
    q(sb.from('v_kassa').select('*').order('ay')),
    all(() => sb.from('sifarisler').select('*').order('tarix').order('id')),
  ]);
  const meh = await all(() => sb.from('v_mehsullar').select('*').order('ad'));
  const sM = Object.fromEntries(sat.map(s => [s.id, s])), iM = Object.fromEntries(isc.map(i => [i.id, i]));
  const sheets = [
    ['Müştərilər', ['ID', 'Ad', 'Ünvan', 'Telefon', 'Satış sayı', 'Cəm', 'Verilən', 'Qalıq borc', 'Son ödəniş/alış', 'Gecikmə (gün)'], mus.map(m => [m.id, m.ad, m.unvan, m.telefon, m.satis_sayi, num(m.cem), num(m.verilen), num(m.qaliq), m.son_tarix, m.gecikme_gun])],
    ['Satışlar', ['№', 'Tarix', 'Müştəri', 'Ünvan', 'Telefon', 'Mal', 'Dəyəri', 'İlkin', 'Ödənilən', 'Qalıq', 'Son ödəniş'], sat.map(s => [s.satis_no, s.tarix, s.musteri, s.unvan, s.telefon, s.mal, num(s.deyer), num(s.ilkin), num(s.odenilen), num(s.qaliq), s.son_odenis])],
    ['Müştəri ödənişləri', ['Tarix', 'Satış №', 'Müştəri', 'Məbləğ', 'Qeyd'], pay.map(p => [p.tarix, sM[p.satis_id] && sM[p.satis_id].satis_no, sM[p.satis_id] && sM[p.satis_id].musteri, num(p.mebleg), p.qeyd])],
    ['Xərclər', ['Tarix', 'Açıqlama', 'Kim verib', 'Kateqoriya', 'Məbləğ'], rx.map(r => [r.tarix, r.aciqlama, r.kim, r.kateqoriya, num(r.mebleg)])],
    ['İşçilər', ['Ad', 'Vəzifə', 'Növ', 'İşə giriş', 'Çıxış', 'Cari maaş', 'Status', 'Veriləcək'], isc.map(i => [i.ad, i.vezife, i.nov, i.ise_giris, i.cixis, num(i.cari_maas), i.status, i.verilecek == null ? '' : num(i.verilecek)])],
    ['İşçi ödənişləri', ['Tarix', 'Ad', 'Növ', 'Məbləğ', 'Qeyd'], iod.map(o => [o.tarix, iM[o.isci_id] && iM[o.isci_id].ad, o.nov, num(o.mebleg), o.qeyd])],
    ['Kassa', ['Ay', 'İlkin ödənişlər', 'Müştəri ödənişləri', 'Digər mədaxil', 'Daxil olan', 'Xərc', 'Maaş', 'Direktor', 'Digər məxaric', 'Çıxan', 'Ay sonu'], kas.map(k => [k.ay, num(k.ilkin), num(k.musteri_odenisi), num(k.diger_medaxil), num(k.medaxil), num(k.rasxod), num(k.maas), num(k.sahib), num(k.diger_mexaric), num(k.mexaric), num(k.ay_sonu_kassa)])],
    ['Məhsullar', ['Ad', 'Kateqoriya', 'Kod', ...qAdlari(), 'Maya', 'Aktiv', 'Satılıb (ədəd)', 'Satış cəmi'], meh.map(x => [x.ad, x.kateqoriya, x.kod, num(x.qiymet), ...[2, 3, 4].map(n => x['qiymet' + n] == null ? '' : num(x['qiymet' + n])), x.maya == null ? '' : num(x.maya), x.aktiv ? 'Bəli' : 'Xeyr', num(x.satilib), num(x.satis_cemi)])],
    ['Sifarişlər', ['Tarix', 'Müştəri', 'Ünvan', 'Telefon', 'Mal', 'Açıqlama', 'Qiymət', 'Vəziyyət'], sif.map(r => [r.tarix, r.musteri, r.unvan, r.telefon, r.mal, r.aciqlama, r.qiymet == null ? '' : num(r.qiymet), r.status])],
  ];
  const blob = xlsxYarat(sheets.map(([ad, h, rows]) => ({ ad, rows: [h, ...rows] })));
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `${firmaAdi().replace(/[^\wəöüğıçşƏÖÜĞIÇŞ -]/g, '')} ${today()}.xlsx`;
  document.body.appendChild(a); a.click(); a.remove();
  $('#xls').disabled = false; $('#xlsinfo').textContent = 'Yükləndi';
}

function xlsxYarat(sheets) {
  const enc = new TextEncoder();
  const x = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const col = n => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const serial = v => { const [y, m, d] = v.split('-').map(Number); return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 864e5); };
  const files = {};
  files['[Content_Types].xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
  files['_rels/.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  files['xl/workbook.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${x(s.ad.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
  files['xl/_rels/workbook.xml.rels'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  files['xl/styles.xml'] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`;
  sheets.forEach((s, i) => {
    const rows = s.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = col(ci) + (ri + 1);
      if (v == null || v === '') return '';
      if (ri === 0 && !s.basliqsiz) return `<c r="${ref}" s="1" t="inlineStr"><is><t>${x(v)}</t></is></c>`;
      if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${Number.isInteger(v) && Math.abs(v) < 1e6 && ci === 0 ? '' : ' s="3"'}><v>${v}</v></c>`;
      if (isDate(v)) return `<c r="${ref}" s="2"><v>${serial(v)}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
    }).join('')}</row>`).join('');
    const widths = s.rows[0].map((h, ci) => Math.min(45, Math.max(10, ...s.rows.slice(0, 200).map(r => String(r[ci] == null ? '' : r[ci]).length + 2))));
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${s.basliqsiz ? '' : '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'}</sheetView></sheetViews><cols>${widths.map((w2, ci) => `<col min="${ci + 1}" max="${ci + 1}" width="${w2}" customWidth="1"/>`).join('')}</cols><sheetData>${rows}</sheetData>${s.basliqsiz ? '' : `<autoFilter ref="A1:${col(s.rows[0].length - 1)}${s.rows.length}"/>`}</worksheet>`;
  });
  // ZIP (sıxılmadan)
  const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const parts = [], cen = []; let off = 0;
  const u16 = n => [n & 255, (n >> 8) & 255], u32 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  for (const [name, txt] of Object.entries(files)) {
    const nb = enc.encode(name), db = enc.encode(txt), c = crc(db);
    const lh = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(db.length), ...u32(db.length), ...u16(nb.length), ...u16(0)]);
    parts.push(lh, nb, db);
    cen.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(db.length), ...u32(db.length), ...u16(nb.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), nb);
    off += lh.length + nb.length + db.length;
  }
  const cenLen = cen.reduce((a, b) => a + b.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(Object.keys(files).length), ...u16(Object.keys(files).length), ...u32(cenLen), ...u32(off), ...u16(0)]);
  return new Blob([...parts, ...cen, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/* =====================================================================
   EXCEL-DƏN YÜKLƏMƏ — .xlsx / .csv oxuyucu (kitabxanasız) və idxal pəncərəsi
   ===================================================================== */
async function zipAc(buf) {
  const u = new Uint8Array(buf), dv = new DataView(buf); const out = {};
  let e = u.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Fayl Excel (.xlsx) deyil');
  let p = dv.getUint32(e + 16, true); const n = dv.getUint16(e + 10, true);
  for (let k = 0; k < n; k++) {
    const meth = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u.subarray(p + 46, p + 46 + nl));
    const ds = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
    out[name] = { meth, data: u.subarray(ds, ds + csize) };
    p += 46 + nl + xl + cl;
  }
  const oxu = async name => {
    const f = out[name]; if (!f) return null;
    if (f.meth === 0) return new TextDecoder().decode(f.data);
    const st = new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return await new Response(st).text();
  };
  return { oxu, adlar: Object.keys(out) };
}
async function xlsxOxu(buf) {
  const z = await zipAc(buf), P = t => new DOMParser().parseFromString(t, 'application/xml');
  const ss = []; const sst = await z.oxu('xl/sharedStrings.xml');
  if (sst) Array.from(P(sst).getElementsByTagName('si')).forEach(si => ss.push(Array.from(si.getElementsByTagName('t')).map(t => t.textContent).join('')));
  // tarix formatlı xanaları tanımaq üçün stillər
  const tarixStil = new Set(); const sty = await z.oxu('xl/styles.xml');
  if (sty) {
    const d = P(sty); const ozel = {};
    Array.from(d.getElementsByTagName('numFmt')).forEach(f => ozel[f.getAttribute('numFmtId')] = f.getAttribute('formatCode'));
    const xfs = d.getElementsByTagName('cellXfs')[0];
    if (xfs) Array.from(xfs.getElementsByTagName('xf')).forEach((xf, i) => {
      const id = +xf.getAttribute('numFmtId');
      if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (ozel[id] && /[dy]/i.test(ozel[id].replace(/\[[^\]]*\]|"[^"]*"/g, '')))) tarixStil.add(i);
    });
  }
  // birinci vərəq
  let yol = 'xl/worksheets/sheet1.xml';
  const wb = await z.oxu('xl/workbook.xml'), rels = await z.oxu('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const sh = P(wb).getElementsByTagName('sheet')[0];
    const rid = sh && (sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'));
    const r = Array.from(P(rels).getElementsByTagName('Relationship')).find(x => x.getAttribute('Id') === rid);
    if (r) { const t = r.getAttribute('Target'); yol = t.startsWith('/') ? t.slice(1) : 'xl/' + t; }
  }
  const xml = await z.oxu(yol); if (!xml) throw new Error('Vərəq tapılmadı');
  const rows = [];
  Array.from(P(xml).getElementsByTagName('row')).forEach(r => {
    const row = []; let auto = 0;
    Array.from(r.getElementsByTagName('c')).forEach(c => {
      const ref = c.getAttribute('r'); let ci = auto;
      if (ref) { const L = ref.replace(/\d+/g, ''); ci = 0; for (const ch of L) ci = ci * 26 + ch.charCodeAt(0) - 64; ci--; }
      auto = ci + 1;
      const t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0];
      let val = '';
      if (t === 's') val = ss[+(v && v.textContent)] || '';
      else if (t === 'inlineStr') val = Array.from(c.getElementsByTagName('t')).map(x => x.textContent).join('');
      else if (t === 'b') val = v && v.textContent === '1' ? 'Bəli' : 'Xeyr';
      else if (v) {
        val = v.textContent;
        if (t !== 'str' && tarixStil.has(+c.getAttribute('s')) && !isNaN(+val)) val = new Date(Math.round((+val - 25569) * 864e5)).toISOString().slice(0, 10);
      }
      row[ci] = val;
    });
    rows.push(Array.from(row, x => x == null ? '' : String(x)));
  });
  return rows;
}
// Köhnə Excel (.xls, BIFF8) oxuyucu — kitabxanasız. Birinci vərəqi sətirlər massivi kimi qaytarır (xlsxOxu kimi).
function xlsOxu(buf) {
  const u = new Uint8Array(buf), dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0xE011CFD0) throw new Error('Fayl köhnə Excel (.xls) deyil');
  const ss = 1 << dv.getUint16(30, true), mss = 1 << dv.getUint16(32, true), cutoff = dv.getUint32(56, true);
  const sec = n => 512 + n * ss;
  // DIFAT → FAT
  const difat = []; for (let i = 0; i < 109; i++) { const v = dv.getInt32(76 + i * 4, true); if (v >= 0) difat.push(v); }
  let ds = dv.getInt32(68, true), dn = dv.getUint32(72, true);
  while (ds >= 0 && dn-- > 0) { for (let i = 0; i < ss / 4 - 1; i++) { const v = dv.getInt32(sec(ds) + i * 4, true); if (v >= 0) difat.push(v); } ds = dv.getInt32(sec(ds) + ss - 4, true); }
  const fat = []; difat.forEach(s => { for (let i = 0; i < ss / 4; i++) fat.push(dv.getInt32(sec(s) + i * 4, true)); });
  const zencir = (s, f) => { const o = []; let g = 0; while (s >= 0 && g++ < 1e6) { o.push(s); s = f[s]; } return o; };
  const oxuZ = (start, size) => { const ch = zencir(start, fat), out = new Uint8Array(ch.length * ss); ch.forEach((s, i) => out.set(u.subarray(sec(s), sec(s) + ss), i * ss)); return out.subarray(0, size); };
  // qovluq
  const dir = oxuZ(dv.getInt32(48, true), 1 << 30), ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength), ent = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nl = ddv.getUint16(o + 64, true); let ad = ''; for (let i = 0; i < Math.max(0, nl / 2 - 1); i++) ad += String.fromCharCode(ddv.getUint16(o + i * 2, true));
    ent.push({ ad, tip: dir[o + 66], start: ddv.getInt32(o + 116, true), size: ddv.getUint32(o + 120, true) });
  }
  const wbE = ent.find(e => e.tip === 2 && /^(Workbook|Book)$/i.test(e.ad)); if (!wbE) throw new Error('Excel vərəqi tapılmadı');
  let wb;
  if (wbE.size < cutoff) { // mini axın
    const root = ent[0], mstream = oxuZ(root.start, root.size);
    const mfat = []; zencir(dv.getInt32(60, true), fat).forEach(s => { for (let i = 0; i < ss / 4; i++) mfat.push(dv.getInt32(sec(s) + i * 4, true)); });
    const ch = zencir(wbE.start, mfat); wb = new Uint8Array(ch.length * mss); ch.forEach((s, i) => wb.set(mstream.subarray(s * mss, s * mss + mss), i * mss)); wb = wb.subarray(0, wbE.size);
  } else wb = oxuZ(wbE.start, wbE.size);
  const w = new DataView(wb.buffer, wb.byteOffset, wb.byteLength);
  // qeydlər
  const rec = []; for (let p = 0; p + 4 <= wb.length;) { const t = w.getUint16(p, true), l = w.getUint16(p + 2, true); rec.push({ t, p: p + 4, l }); p += 4 + l; }
  const rk = (v) => { let n; if (v & 2) n = v >> 2; else { const b = new DataView(new ArrayBuffer(8)); b.setUint32(4, v & 0xFFFFFFFC, true); b.setUint32(0, 0, true); n = b.getFloat64(0, true); } return v & 1 ? n / 100 : n; };
  const dec = (p, n, hi) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(hi ? w.getUint16(p + i * 2, true) : wb[p + i]); return s; };
  // SST (CONTINUE-larla)
  const sst = []; const iS = rec.findIndex(r => r.t === 0x00FC);
  if (iS >= 0) {
    const segs = [rec[iS]]; for (let k = iS + 1; k < rec.length && rec[k].t === 0x003C; k++) segs.push(rec[k]);
    let si = 0, p = segs[0].p + 8, son = segs[0].p + segs[0].l;
    const kec = () => { si++; p = segs[si].p; son = p + segs[si].l; };
    const u8 = () => { if (p >= son) kec(); return wb[p++]; };
    const u16 = () => { if (p + 2 > son) kec(); const v = w.getUint16(p, true); p += 2; return v; };
    const u32 = () => { if (p + 4 > son) kec(); const v = w.getUint32(p, true); p += 4; return v; };
    const atla = n => { while (n > 0) { if (p >= son) kec(); const m = Math.min(n, son - p); p += m; n -= m; } };
    const say = w.getUint32(segs[0].p + 4, true);
    for (let k = 0; k < say && si < segs.length; k++) {
      let cch = u16(), fl = u8(); const rich = fl & 8 ? u16() : 0, ext = fl & 4 ? u32() : 0; let s = '';
      while (cch > 0) {
        if (p >= son) { kec(); fl = wb[p++]; }
        const hi = fl & 1, n = Math.min(cch, Math.floor((son - p) / (hi ? 2 : 1)));
        s += dec(p, n, hi); p += n * (hi ? 2 : 1); cch -= n;
      }
      atla(rich * 4); atla(ext); sst.push(s);
    }
  }
  // birinci iş vərəqi
  const rows = []; const qoy = (r, c, v) => { (rows[r] || (rows[r] = []))[c] = v; };
  let ic = false, sonF = null;
  for (const r of rec) {
    if (r.t === 0x0809) { if (w.getUint16(r.p + 2, true) === 0x10) { if (ic) break; ic = true; } continue; }
    if (!ic) continue;
    if (r.t === 0x000A) break;
    const row = r.l >= 4 ? w.getUint16(r.p, true) : 0, col = r.l >= 4 ? w.getUint16(r.p + 2, true) : 0;
    if (r.t === 0x00FD) qoy(row, col, sst[w.getUint32(r.p + 6, true)] || '');
    else if (r.t === 0x0203) qoy(row, col, w.getFloat64(r.p + 6, true));
    else if (r.t === 0x027E) qoy(row, col, rk(w.getInt32(r.p + 6, true)));
    else if (r.t === 0x00BD) { const n = (r.l - 6) / 6; for (let i = 0; i < n; i++) qoy(row, col + i, rk(w.getInt32(r.p + 4 + i * 6 + 2, true))); }
    else if (r.t === 0x0204 || r.t === 0x00D6) { const n = w.getUint16(r.p + 6, true), hi = wb[r.p + 8] & 1; qoy(row, col, dec(r.p + 9, n, hi)); }
    else if (r.t === 0x0006) {
      if (w.getUint16(r.p + 12, true) === 0xFFFF) { const tt = wb[r.p + 6]; if (tt === 0) sonF = [row, col]; else if (tt === 1) qoy(row, col, wb[r.p + 8] ? 'Bəli' : 'Xeyr'); }
      else qoy(row, col, w.getFloat64(r.p + 6, true));
    }
    else if (r.t === 0x0207 && sonF) { const n = w.getUint16(r.p, true), hi = wb[r.p + 2] & 1; qoy(sonF[0], sonF[1], dec(r.p + 3, n, hi)); sonF = null; }
  }
  return Array.from(rows, r => Array.from(r || [], x => x == null ? '' : typeof x === 'number' ? String(Math.round(x * 1e10) / 1e10) : String(x)));
}
async function excelOxu(f) {
  const buf = await f.arrayBuffer(), b = new Uint8Array(buf.slice(0, 4));
  if (b[0] === 0xD0 && b[1] === 0xCF) return xlsOxu(buf);
  if (b[0] === 0x50 && b[1] === 0x4B) return xlsxOxu(buf);
  return csvOxu(new TextDecoder().decode(buf));
}
function csvOxu(t) {
  t = t.replace(/^﻿/, '');
  const ilk = t.split(/\r?\n/)[0] || '';
  const ay = ilk.includes('\t') ? '\t' : (ilk.split(';').length > ilk.split(',').length ? ';' : ',');
  const rows = []; let row = [], cur = '', qt = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (qt) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else qt = false; } else cur += ch; }
    else if (ch === '"') qt = true;
    else if (ch === ay) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
const normBas = t => azLow(t).replace(/[^a-zəöüğıçş0-9]/g, '');
function idxalEded(v) {
  let t = String(v == null ? '' : v).replace(/[\s ₼]|AZN|azn|manat/g, '');
  if (t === '') return null;
  if (/,\d{1,2}$/.test(t) && !/\.\d/.test(t)) t = t.replace(/\.(?=\d{3})/g, '').replace(',', '.');   // 1.450,50
  else t = t.replace(/,/g, '');                                                                    // 1,450.50
  const n = Number(t); return isNaN(n) ? NaN : n;
}
function idxalTarix(v) {
  v = String(v == null ? '' : v).trim(); if (!v) return null;
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = v.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; if (+m[2] > 12 || +m[1] > 31) return 'X'; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  if (/^\d{5}(\.\d+)?$/.test(v)) return new Date(Math.round((+v - 25569) * 864e5)).toISOString().slice(0, 10);
  return 'X';
}
// sahələr: [{ k, ad, lazim, tip: 'metn'|'eded'|'tarix', ox: ['başlıq adları'] }]
function idxalPencere({ basliq, izah, saheler, numune, yaz, ust, xam }) {
  const m = modal(basliq, `<div id="ix1">
      ${izah ? `<div class="muted" style="margin:0 0 12px;font-size:13px">${izah}</div>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
        <label class="btn primary" style="cursor:pointer">${ico('up')}Fayl seç<input type="file" id="ixf" accept=".xlsx,.xls,.csv,.txt" style="display:none"></label>
        <button type="button" class="btn" id="ixnum">${ico('down')}Şablon</button></div>
      <div class="muted" style="font-size:13px;margin-bottom:6px">və ya cədvəli yapışdırın:</div>
      <textarea class="in" id="ixtx" rows="5" placeholder="${saheler.map(x => x.ad).join(' · ')}"></textarea></div>
    <div id="ix2" style="display:none"></div>`,
    `<button class="btn" data-close>Ləğv et</button><button class="btn primary" id="ixok" disabled>İdxal et</button>`, true);
  let cedvel = [], xer = [];
  $('#ixnum', m).onclick = () => {
    const blob = xlsxYarat([{ ad: 'Nümunə', rows: [saheler.map(x => x.ad), ...numune] }]);
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = basliq.replace(/[^\wəöüğıçşƏÖÜĞIÇŞ -]/g, '') + ' - numune.xlsx'; document.body.appendChild(a); a.click(); a.remove();
  };
  const goster = rows => {
    rows = rows.filter(r => r.some(x => String(x).trim()));
    { // başlıq sətri yuxarıda deyilsə (hesabat başlığı, boş sətirlər) — sahə adlarına ən çox uyğun gələn sətri tap
      const adlar = saheler.flatMap(sh => [sh.ad, ...(sh.ox || [])].map(normBas)).filter(x => x.length > 1);
      let en = 0, enI = 0;
      rows.slice(0, 20).forEach((r, i) => { const n = r.filter(c => { const b = normBas(c); return b && adlar.some(a => b === a || (b.length > 2 && a.length > 2 && (b.startsWith(a) || a.startsWith(b)))); }).length; if (n > en) { en = n; enI = i; } });
      if (ust) ust(rows.slice(0, enI));
      if (enI > 0) rows = rows.slice(enI);
    }
    if (rows.length < 2) { toast('Faylda başlıq sətri və ən azı bir məlumat sətri olmalıdır'); return; }
    const bas = rows[0].map(x => String(x).trim()), data = rows.slice(1);
    // başlıqları tanı: əvvəl dəqiq, sonra şəkilçisiz (Adı Soyadı → adsoyad), sonra başlanğıca görə; bir sütun bir sahəyə
    const sait = t => t.replace(/[ıiuü]/g, '');
    const B = bas.map(normBas), istifade = new Set();
    const uyg = saheler.map(() => -1);
    [(b, a) => b === a, (b, a) => sait(b) === sait(a), (b, a) => b.length > 2 && a.length > 2 && (b.startsWith(a) || a.startsWith(b) || sait(b).startsWith(sait(a)))]
      .forEach(test => saheler.forEach((sh, j) => {
        if (uyg[j] >= 0) return;
        const al = [sh.ad, ...(sh.ox || [])].map(normBas);
        const i = B.findIndex((b, bi) => !istifade.has(bi) && b && al.some(a => test(b, a)));
        if (i >= 0) { uyg[j] = i; istifade.add(i); }
      }));
    $('#ix1', m).style.display = 'none'; const box = $('#ix2', m); box.style.display = '';
    box.innerHTML = `<div class="muted" style="font-size:13.5px;margin-bottom:10px">Faylda <b>${data.length}</b> sətir tapıldı. Sütunların uyğunluğunu yoxlayın:</div>
      <div class="grid two" style="gap:8px 16px">${saheler.map((sh, j) => `<div class="field" style="margin:0"><label class="f">${esc(sh.ad)}${sh.lazim ? ' <span class="neg">*</span>' : ''}</label>
        <select class="in" data-sh="${j}"><option value="-1">— yoxdur —</option>${bas.map((b, i) => `<option value="${i}" ${uyg[j] === i ? 'selected' : ''}>${esc(b || ('Sütun ' + (i + 1)))}</option>`).join('')}</select></div>`).join('')}</div>
      <div id="ixon" style="margin-top:14px"></div>`;
    const hesabla = () => {
      const map = saheler.map((sh, j) => +$(`[data-sh="${j}"]`, box).value);
      cedvel = []; xer = [];
      data.forEach((r, ri) => {
        const o = {}, er = [];
        saheler.forEach((sh, j) => {
          const raw = map[j] >= 0 ? String(r[map[j]] == null ? '' : r[map[j]]).trim() : '';
          let v = raw === '' ? null : raw;
          if (v != null && sh.tip === 'eded') { v = idxalEded(raw); if (Number.isNaN(v)) { er.push(`${sh.ad}: "${raw}" rəqəm deyil`); v = null; } }
          if (v != null && sh.tip === 'tarix') { v = idxalTarix(raw); if (v === 'X') { er.push(`${sh.ad}: "${raw}" tarix deyil`); v = null; } }
          if (sh.lazim && v == null && !er.length) er.push(`${sh.ad} boşdur`);
          o[sh.k] = v;
        });
        if (xam) { o.__xam = {}; bas.forEach((h, hi) => { const v = r[hi]; if (h && v != null && String(v).trim() !== '') o.__xam[h] = v; }); }
        if (er.length) xer.push(`Sətir ${ri + 2}: ${er.join('; ')}`); else cedvel.push(o);
      });
      const yox = saheler.filter((sh, j) => sh.lazim && map[j] < 0);
      $('#ixon', box).innerHTML = (yox.length ? `<div class="banner b-red-bg">Bu sütunları seçin: ${yox.map(x => esc(x.ad)).join(', ')}</div>` : '') +
        `<div style="font-size:13.5px;margin-bottom:6px"><b class="pos">${cedvel.length}</b> sətir yüklənəcək${xer.length ? `, <b class="neg">${xer.length}</b> sətir xətaya görə buraxılacaq` : ''}.</div>
        ${cedvel.length ? `<div class="tbl-wrap" style="max-height:220px;box-shadow:none"><table class="t"><thead><tr>${saheler.map(sh => `<th>${esc(sh.ad)}</th>`).join('')}</tr></thead>
          <tbody>${cedvel.slice(0, 8).map(o => `<tr>${saheler.map(sh => `<td class="${sh.tip === 'eded' ? 'n' : ''}">${o[sh.k] == null ? '' : sh.tip === 'tarix' ? fd(o[sh.k]) : sh.tip === 'eded' ? fmt(o[sh.k]) : esc(o[sh.k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
          ${cedvel.length > 8 ? `<div class="muted" style="font-size:12.5px;margin-top:4px">… və daha ${cedvel.length - 8} sətir</div>` : ''}` : ''}
        ${xer.length ? `<details style="margin-top:8px;font-size:13px"><summary class="neg" style="cursor:pointer">Xətalı sətirlər</summary><div style="max-height:120px;overflow:auto">${xer.slice(0, 200).map(esc).join('<br>')}</div></details>` : ''}`;
      $('#ixok', m).disabled = !cedvel.length || yox.length > 0;
    };
    $$('[data-sh]', box).forEach(x => x.onchange = hesabla); hesabla();
  };
  $('#ixf', m).onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { goster(await excelOxu(f)); }
    catch (er) { toast('Faylı oxumaq olmadı: ' + er.message, 5000); }
  };
  $('#ixtx', m).addEventListener('paste', () => setTimeout(() => goster(csvOxu($('#ixtx', m).value)), 30));
  $('#ixok', m).onclick = async () => {
    const b = $('#ixok', m); b.disabled = true; b.textContent = 'Yüklənir…';
    try { const msj = await yaz(cedvel, (i, n) => { b.textContent = `Yüklənir… ${i}/${n}`; }); closeModal(); toast(msj, 5000); refresh(); }
    catch (er) { fail(er); b.disabled = false; b.textContent = 'Yüklə'; }
  };
}
const hisse = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };
const telAcar = t => String(t || '').replace(/\D/g, '').slice(-9);

function musteriIdxal() {
  idxalPencere({
    basliq: 'İdxal: müştərilər',
    izah: '',
    saheler: [{ k: 'ad', ad: 'Ad Soyad', lazim: true, ox: ['ad', 'müştəri', 'musteri', 'adsoyad', 'name', 'alıcı'] }, { k: 'telefon', ad: 'Telefon', ox: ['tel', 'mobil', 'nömrə', 'phone'] },
      { k: 'unvan', ad: 'Ünvan', ox: ['ünvan', 'unvan', 'address'] }, { k: 'qeyd', ad: 'Qeyd', ox: ['qeyd', 'açıqlama', 'note'] }],
    numune: [['Əli Həsənov', '050 123 45 67', 'Şərur, Heydər Əliyev 12', ''], ['Nigar Quliyeva', '055 765 43 21', 'Naxçıvan', 'Zamin: qardaşı']],
    yaz: async (rows, ir) => {
      const var_ = await all(() => sb.from('musteriler').select('ad,telefon').order('id'));
      const tel = new Set(var_.map(x => telAcar(x.telefon)).filter(x => x.length >= 7)), ad = new Set(var_.filter(x => !telAcar(x.telefon)).map(x => azLow(x.ad)));
      const yeni = []; let tekrar = 0;
      rows.forEach(r => {
        const t = telAcar(r.telefon);
        if ((t.length >= 7 && tel.has(t)) || (!t && ad.has(azLow(r.ad)))) { tekrar++; return; }
        if (t.length >= 7) tel.add(t); else ad.add(azLow(r.ad));
        yeni.push({ ad: r.ad, telefon: r.telefon, unvan: r.unvan, qeyd: r.qeyd });
      });
      let i = 0; for (const h of hisse(yeni, 500)) { await q(sb.from('musteriler').insert(h)); i += h.length; ir(i, yeni.length); }
      return `${yeni.length} müştəri əlavə olundu${tekrar ? `, ${tekrar} təkrar buraxıldı` : ''}`;
    },
  });
}

function mehsulIdxal() {
  idxalPencere({
    basliq: 'İdxal: məhsullar',
    izah: '',
    saheler: [{ k: 'ad', ad: 'Məhsulun adı', lazim: true, ox: ['ad', 'məhsul', 'mehsul', 'mal', 'malınadı', 'name'] }, { k: 'qiymet', ad: 'Satış qiyməti', lazim: true, tip: 'eded', ox: ['qiymət', 'qiymet', 'satışqiyməti', 'price'] },
      ...[2, 3, 4].map(n => ({ k: 'qiymet' + n, ad: qAdlari()[n - 1], tip: 'eded', ox: ['qiymət' + n, 'qiymet' + n, ...(n === 4 ? ['endirim', 'endirimqiyməti'] : [])] })),
      { k: 'maya', ad: 'Maya dəyəri', tip: 'eded', ox: ['maya', 'alış', 'alis', 'alışqiyməti', 'cost'] }, { k: 'kateqoriya', ad: 'Kateqoriya', ox: ['kateqoriya', 'qrup', 'növ', 'category'] },
      { k: 'kod', ad: 'Barkod / kod', ox: ['barkod', 'barcode', 'kod', 'artikul', 'code', 'sku', 'ean'] }],
    numune: [['Künc divan Milano', 1450, 980, 'Divanlar', 'DV-01'], ['Mətbəx dəsti 2.4 m', 2100, 1500, 'Mətbəx', '']],
    yaz: async (rows, ir) => {
      const var_ = await all(() => sb.from('mehsullar').select('id,ad').order('id')); const ix = new Map(var_.map(x => [azLow(x.ad), x.id]));
      const yeni = [], yen = []; const gor = new Set();
      rows.forEach(r => {
        const k = azLow(r.ad); if (gor.has(k)) return; gor.add(k);
        const v = { ad: r.ad, qiymet: r.qiymet, maya: r.maya, kateqoriya: r.kateqoriya, kod: r.kod };
        [2, 3, 4].forEach(n => { if (r['qiymet' + n] != null && !isNaN(r['qiymet' + n])) v['qiymet' + n] = r['qiymet' + n]; });
        if (ix.has(k)) yen.push([ix.get(k), v]); else yeni.push(v);
      });
      let i = 0; const n = yeni.length + yen.length;
      for (const h of hisse(yeni, 500)) { await q(sb.from('mehsullar').insert(h)); i += h.length; ir(i, n); }
      for (const [id, v] of yen) { await q(sb.from('mehsullar').update(v).eq('id', id)); i++; if (i % 10 === 0) ir(i, n); }
      return `${yeni.length} məhsul əlavə olundu${yen.length ? `, ${yen.length} məhsul yeniləndi` : ''}`;
    },
  });
}

function rasxodIdxal() {
  idxalPencere({
    basliq: 'İdxal: xərclər',
    izah: `Kateqoriyalar: ${KATS.join(', ')}`,
    saheler: [{ k: 'tarix', ad: 'Tarix', lazim: true, tip: 'tarix', ox: ['tarix', 'gün', 'date'] }, { k: 'mebleg', ad: 'Məbləğ', lazim: true, tip: 'eded', ox: ['məbləğ', 'mebleg', 'pul', 'amount', 'summa'] },
      { k: 'aciqlama', ad: 'Açıqlama', ox: ['açıqlama', 'aciqlama', 'təyinat', 'qeyd'] }, { k: 'kim', ad: 'Kim verib', ox: ['kim', 'verən', 'kimverib'] },
      { k: 'kateqoriya', ad: 'Kateqoriya', ox: ['kateqoriya', 'növ', 'qrup'] }],
    numune: [['01.11.2026', 250, 'Dükan kirayəsi', 'Adəm', 'Kirayə'], ['03.11.2026', 40, 'Benzin', 'Bəxtiyar', 'Yanacaq']],
    yaz: async (rows, ir) => {
      const kat = k => KATS.find(x => azLow(x) === azLow(k)) || 'Digər';
      const v = rows.map(r => ({ tarix: r.tarix, mebleg: r.mebleg, aciqlama: r.aciqlama, kim: r.kim, kateqoriya: kat(r.kateqoriya) }));
      let i = 0; for (const h of hisse(v, 500)) { await q(sb.from('rasxodlar').insert(h)); i += h.length; ir(i, v.length); }
      return `${v.length} xərc əlavə olundu`;
    },
  });
}

function satisIdxal() {
  idxalPencere({
    basliq: 'İdxal: satışlar',
    izah: '',
    saheler: [{ k: 'ad', ad: 'Müştəri', lazim: true, ox: ['müştəri', 'musteri', 'ad', 'adsoyad', 'alıcı'] }, { k: 'telefon', ad: 'Telefon', ox: ['tel', 'mobil', 'nömrə'] },
      { k: 'unvan', ad: 'Ünvan', ox: ['ünvan', 'unvan'] }, { k: 'tarix', ad: 'Satış tarixi', lazim: true, tip: 'tarix', ox: ['tarix', 'satıştarixi', 'date'] },
      { k: 'mal', ad: 'Mal', ox: ['mal', 'məhsul', 'götürdüyümal'] }, { k: 'deyer', ad: 'Dəyəri', lazim: true, tip: 'eded', ox: ['dəyəri', 'dəyər', 'deyer', 'malındəyəri', 'qiymət'] },
      { k: 'ilkin', ad: 'İlkin ödəniş', tip: 'eded', ox: ['ilkin', 'ilkinödəniş', 'beh', 'avans'] }, { k: 'odenilen', ad: 'Ödənilib (kredit)', tip: 'eded', ox: ['ödənilib', 'odenilen', 'ödənilən', 'kreditödənişləri'] },
      { k: 'son', ad: 'Son ödəniş tarixi', tip: 'tarix', ox: ['sonödənişt', 'sonödəniş', 'sonodenis'] },
      { k: 'ayliq', ad: 'Aylıq ödəniş', tip: 'eded', ox: ['aylıq', 'ayliq', 'aylıqödəniş'] }, { k: 'ilk_odenis', ad: 'İlk ödəniş tarixi', tip: 'tarix', ox: ['ilködənişt', 'ilködəniş', 'ilkodenis'] }],
    numune: [['Əli Həsənov', '050 123 45 67', 'Şərur', '15.03.2026', 'Künc divan', 1800, 300, 600, '15.09.2026', 150, '15.04.2026'],
             ['Nigar Quliyeva', '055 765 43 21', 'Naxçıvan', '02.06.2026', 'Mətbəx dəsti', 2400, 400, 0, '', 200, '02.07.2026']],
    yaz: async (rows, ir) => {
      const mus = await all(() => sb.from('musteriler').select('id,ad,telefon').order('id'));
      const pT = new Map(), pA = new Map();
      mus.forEach(x => { const t = telAcar(x.telefon); if (t.length >= 7) pT.set(t, x.id); if (!pA.has(azLow(x.ad))) pA.set(azLow(x.ad), x.id); });
      const tap = r => { const t = telAcar(r.telefon); return t.length >= 7 ? pT.get(t) : pA.get(azLow(r.ad)); };
      // 1) çatışmayan müştərilər
      const yeniM = [], gor = new Set();
      rows.forEach(r => {
        if (tap(r)) return;
        const k = telAcar(r.telefon).length >= 7 ? 't' + telAcar(r.telefon) : 'a' + azLow(r.ad);
        if (gor.has(k)) return; gor.add(k); yeniM.push({ ad: r.ad, telefon: r.telefon, unvan: r.unvan });
      });
      for (const h of hisse(yeniM, 500)) {
        const ins = await q(sb.from('musteriler').insert(h).select('id,ad,telefon'));
        ins.forEach(x => { const t = telAcar(x.telefon); if (t.length >= 7) pT.set(t, x.id); else pA.set(azLow(x.ad), x.id); });
      }
      // 2) satışlar (köhnədən yeniyə) və ödənişlər
      const sat = rows.slice().sort((a, b) => a.tarix < b.tarix ? -1 : a.tarix > b.tarix ? 1 : 0);
      let i = 0;
      for (const h of hisse(sat, 200)) {
        const ins = await q(sb.from('satislar').insert(h.map(r => ({
          musteri_id: tap(r), tarix: r.tarix, mal: r.mal, deyer: r.deyer, ilkin: Math.min(r.ilkin || 0, r.deyer),
          ayliq: r.ayliq > 0 ? r.ayliq : null, ilk_odenis: r.ayliq > 0 ? (r.ilk_odenis || ayArtir(r.tarix, 1)) : null, qeyd: 'Excel-dən köçürülüb',
        }))).select('id'));
        const od = [];
        ins.forEach((x, j) => { const r = h[j]; if (r.odenilen > 0) od.push({ satis_id: x.id, tarix: r.son || r.tarix, mebleg: r.odenilen, texmini: !r.son, qeyd: 'Köçürülmüş ödənişlər (cəmi)' }); });
        if (od.length) await q(sb.from('satis_odenisleri').insert(od));
        i += h.length; ir(i, sat.length);
      }
      return `${sat.length} satış yükləndi${yeniM.length ? `, ${yeniM.length} yeni müştəri yaradıldı` : ''}`;
    },
  });
}

/* =====================================================================
   QƏBZ və MÜQAVİLƏ (çap / PDF)
   ===================================================================== */
const imza = (a, b) => `<div style="display:flex;justify-content:space-between;gap:30px;margin-top:40px">
  <div style="flex:1"><div style="border-top:1px solid #333;padding-top:6px">${a}</div></div><div style="flex:1"><div style="border-top:1px solid #333;padding-top:6px">${b}</div></div></div>`;

async function pageQebz(id) {
  shell('', 'Ödəniş qəbzi', '', `<button class="btn" onclick="history.back()">← Geri</button><button class="btn primary" onclick="window.print()">${ico('print')}Çap / PDF</button>`);
  const ids = String(id).split(',').map(Number).filter(Boolean);
  const kartlar = [];
  for (const pid of ids) kartlar.push(await qebzKart(pid));
  $('#page').innerHTML = kartlar.join('<div style="height:24px;break-after:page"></div>');
}

async function qebzKart(id) {
  const p = await q(sb.from('satis_odenisleri').select('*').eq('id', +id).single());
  const [s, A, evvel] = await Promise.all([
    q(sb.from('v_satislar').select('*').eq('id', p.satis_id).single()), ayarlar(),
    q(sb.from('satis_odenisleri').select('id,tarix,mebleg').eq('satis_id', p.satis_id).order('tarix').order('id')),
  ]);
  const idx = evvel.findIndex(x => x.id === p.id);
  const odenilenBuDaxil = num(s.ilkin) + evvel.slice(0, idx + 1).reduce((a, x) => a + num(x.mebleg), 0);
  const qaliq = num(s.deyer) - odenilenBuDaxil;
  const firma = A.firma_adi || firmaAdi();
  return `<div class="card" style="max-width:640px;margin:0 auto;padding:30px 34px">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;border-bottom:2px solid var(--brand);padding-bottom:12px">
      <div><div style="font-size:20px;font-weight:700;color:var(--brand)">${esc(firma)}</div><div class="muted" style="font-size:13px">${esc(A.firma_unvan || '')}${A.firma_telefon ? ' · ' + esc(A.firma_telefon) : ''}${A.firma_voen ? '<br>VÖEN: ' + esc(A.firma_voen) : ''}</div></div>
      <div style="text-align:right"><div style="font-size:18px;font-weight:700">QƏBZ № ${p.id}</div><div class="muted">${fd(p.tarix)}</div></div></div>
    <table class="t" style="margin-top:16px"><tbody>
      <tr><td>Müştəri</td><td><b>${esc(s.musteri)}</b>${s.telefon ? ' · ' + esc(s.telefon) : ''}</td></tr>
      <tr><td>Satış</td><td>${esc(s.satis_no)} · ${fd(s.tarix)} · ${esc(s.mal || '')}</td></tr>
      <tr><td>Malın dəyəri</td><td>${man(s.deyer)}</td></tr>
      <tr><td><b>Ödənilən məbləğ</b></td><td><b style="font-size:18px">${man(p.mebleg)}</b></td></tr>
      <tr><td>Bu günə qədər cəmi ödənilib</td><td>${man(odenilenBuDaxil)}</td></tr>
      <tr><td>Qalıq borc</td><td><b>${man(qaliq)}</b></td></tr>
      ${p.qeyd ? `<tr><td>Qeyd</td><td>${esc(p.qeyd)}</td></tr>` : ''}</tbody></table>
    ${imza('Pulu qəbul etdi (imza)', 'Ödəyən (imza)')}</div>`;
}

async function pageMuqavile(id) {
  shell('', 'Kredit müqaviləsi', '', `<button class="btn" onclick="history.back()">← Geri</button><button class="btn primary" onclick="window.print()">${ico('print')}Çap / PDF</button>`);
  const [s, qr, A, z] = await Promise.all([
    q(sb.from('v_satislar').select('*').eq('id', +id).single()),
    q(sb.from('v_qrafik').select('*').eq('id', +id).maybeSingle()), ayarlar(),
    q(sb.from('satislar').select('zamin_ad,zamin_tel,zamin_qeyd').eq('id', +id).single()),
  ]);
  const cet = qr && qr.qrafikli ? qrafikCetveli(s, qr) : [];
  const firma = A.firma_adi || firmaAdi();
  const kr = num(s.deyer) - num(s.ilkin);
  const cerSert = num(A.cerime_gunluk) > 0 ? ` Ödəniş ${fmt(A.cerime_guzest)} gündən çox gecikdikdə gecikən məbləğə hər gün üçün ${fmt(A.cerime_gunluk, 2)}% cərimə hesablanır${num(A.cerime_max) > 0 ? ` (gecikən məbləğin ${fmt(A.cerime_max)}%-dən çox olmamaqla)` : ''}.` : '';
  $('#page').innerHTML = `<div class="card" style="max-width:760px;margin:0 auto;padding:30px 36px;line-height:1.55">
    <div style="text-align:center"><div style="font-size:19px;font-weight:700">HİSSƏ-HİSSƏ ÖDƏNİŞLƏ ALQI-SATQI MÜQAVİLƏSİ № ${esc(s.satis_no)}</div>
      <div class="muted">${fd(s.tarix)}${A.firma_unvan ? ' · ' + esc(A.firma_unvan) : ''}</div></div>
    <p><b>Satıcı:</b> ${esc(firma)}${A.firma_voen ? ', VÖEN ' + esc(A.firma_voen) : ''}${A.firma_telefon ? ', tel. ' + esc(A.firma_telefon) : ''}<br>
       <b>Alıcı:</b> ${esc(s.musteri)}${s.unvan ? ', ünvan: ' + esc(s.unvan) : ''}${s.telefon ? ', tel. ' + esc(s.telefon) : ''}
       ${z.zamin_ad ? `<br><b>Zamin:</b> ${esc(z.zamin_ad)}${z.zamin_tel ? ', tel. ' + esc(z.zamin_tel) : ''}${z.zamin_qeyd ? ', ' + esc(z.zamin_qeyd) : ''}` : ''}</p>
    <p>1. Satıcı aşağıdakı malı Alıcıya satır, Alıcı isə onun dəyərini bu müqavilədə göstərilən qaydada ödəyir.</p>
    <table class="t"><tbody>
      <tr><td>Mal</td><td><b>${esc(s.mal || '')}</b></td></tr>
      <tr><td>Malın dəyəri</td><td>${man(s.deyer)}</td></tr>
      <tr><td>İlkin ödəniş</td><td>${man(s.ilkin)}</td></tr>
      <tr><td>Hissə-hissə ödəniləcək məbləğ</td><td><b>${man(kr)}</b></td></tr>
      ${cet.length ? `<tr><td>Aylıq ödəniş</td><td>${man(qr.ayliq)} · ${cet.length} ay · ${fd(cet[0].tarix)} — ${fd(cet[cet.length - 1].tarix)}</td></tr>` : ''}</tbody></table>
    ${cet.length ? `<p style="margin-top:14px">2. Ödəniş qrafiki:</p><table class="t"><thead><tr><th>#</th><th>Ödəniş tarixi</th><th class="n">Məbləğ</th><th class="n">Qalıq</th></tr></thead>
      <tbody>${cet.map(c => `<tr><td>${c.no}</td><td>${fd(c.tarix)}</td><td class="n">${fmt(c.mebleg)}</td><td class="n">${fmt(kr - c.cem)}</td></tr>`).join('')}</tbody></table>` : ''}
    <p style="margin-top:14px">${cet.length ? '3' : '2'}. ${esc(A.muqavile_sertleri || '')}${cerSert}</p>
    ${z.zamin_ad ? `<p>${cet.length ? '4' : '3'}. Zamin Alıcının bu müqavilə üzrə öhdəliklərini yerinə yetirməsinə zəmanət verir.</p>` : ''}
    ${imza(`Satıcı: ${esc(firma)}`, `Alıcı: ${esc(s.musteri)}`)}
    ${z.zamin_ad ? imza(`Zamin: ${esc(z.zamin_ad)}`, '&nbsp;') : ''}
    <p class="muted no-print" style="font-size:12px;margin-top:24px">Bu, nümunə müqavilə şablonudur. Mətni "Ayarlar → Müqavilənin şərtləri" bölməsində dəyişə bilərsiniz; hüquqi məsələlərdə hüquqşünasla məsləhətləşin.</p></div>`;
}

/* =====================================================================
   SÜTUN FİLTRLƏRİ — bütün cədvəllərdə (ERP kimi): başlıq altında axtarış,
   az dəyərli sütunlarda siyahı, başlığa basanda sıralama, cəmlər yenilənir
   ===================================================================== */
const FLT = {};
const AXT = {};   // cədvəl axtarışı
const PG = {};    // cari səhifə
const SAY = () => { if (SAY._v == null) { let v = 20; try { const x = localStorage.getItem('cedvel_say'); if (x != null) v = +x; } catch (_) {} SAY._v = v; } return SAY._v; };
const AXT_IKON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0016 9.5 6.5 6.5 0 109.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>';   // səhifə + sütun → dəyər (cədvəl yenidən çəkiləndə qorunur)
const SRT = {};
const azLow = t => String(t || '').toLocaleLowerCase('az').trim();
// Xananın mətni: innerText əvəzinə DOM-u gəzir — səhifəni yenidən ölçmür (böyük cədvəllərdə çox sürətli)
const _XM = new WeakMap();
function _metnTopla(n, o) {
  for (let c = n.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === 3) o.push(c.data);
    else if (c.nodeType === 1) {
      const t = c.tagName;
      if (t === 'SCRIPT' || t === 'STYLE' || t === 'BUTTON' || c.hidden || c.classList.contains('print-only') || c.style.display === 'none') continue;
      if (t === 'SELECT') { const op = c.options[c.selectedIndex]; if (op) o.push(' ' + op.text + ' '); continue; }
      if (t === 'INPUT') { if (c.type !== 'checkbox' && c.type !== 'hidden') o.push(' ' + c.value + ' '); continue; }
      if (t === 'BR') { o.push(' '); continue; }
      o.push(' '); _metnTopla(c, o); o.push(' ');
    }
  }
  return o;
}
function xanaMetni(td) {
  if (!td) return '';
  if (td.tagName === 'TD' && td.parentElement && td.parentElement.parentElement && td.parentElement.parentElement.tagName === 'TBODY') {
    let v = _XM.get(td); if (v == null) { v = _metnTopla(td, []).join('').replace(/\s+/g, ' ').trim(); _XM.set(td, v); } return v;
  }
  return _metnTopla(td, []).join('').replace(/\s+/g, ' ').trim();
}
function ededle(t) {
  const x = String(t).replace(/[\s ₼%]/g, '').replace('−', '-').replace(/ədəd|gün|ay/g, '');
  if (!/^-?\d+(,\d+)?(\.\d+)?$/.test(x)) return null;
  if (/^0\d{3,}/.test(x) || /^\+?994/.test(String(t).trim())) return null;   // telefon nömrəsi rəqəm sayılmasın
  return Number(x.replace(',', '.'));
}
function tarixle(t) { const m = String(t).match(/^(\d{2})\.(\d{2})\.(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; }
function uygun(deyer, f) {
  if (!f) return true;
  if (f.startsWith('=')) return azLow(deyer) === azLow(f.slice(1));
  const m = f.replace(/\s/g, '').match(/^(>=|<=|>|<)(-?[\d.,]+)$/) || f.replace(/\s/g, '').match(/^(-?[\d.,]+)-(-?[\d.,]+)$/);
  if (m) {
    const n = ededle(deyer); if (n == null) return false;
    if (m[1] && /^[<>]/.test(m[1])) { const v = Number(m[2].replace(',', '.'));
      return m[1] === '>' ? n > v : m[1] === '<' ? n < v : m[1] === '>=' ? n >= v : n <= v; }
    return n >= Number(m[1].replace(',', '.')) && n <= Number(m[2].replace(',', '.'));
  }
  return azLow(deyer).includes(azLow(f));
}
// Cədvəli olduğu kimi (filtr və sıralama ilə) Excel-ə
function sehifeBasligi() { const h = $('.topbar h2'); return h ? h.innerText.trim() : 'Cədvəl'; }
function cedvelBasligi(tb) {
  const kart = tb.closest('.card'); const h = kart && $('h3', kart);
  return (h ? h.innerText.trim() : '') || sehifeBasligi();
}
function cedveliExcel(tb) {
  const ths = Array.from(tb.tHead.rows[0].cells);
  const cols = ths.map((th, i) => [i, th.innerText.replace(/[▲▼]/g, '').trim()]).filter(([, t]) => t);
  const deyer = t => { t = (t || '').replace(/\s+/g, ' ').trim(); if (!t) return ''; const n = ededle(t); if (n != null) return n; const d = tarixle(t); return d && t.length <= 16 ? d : t; };
  const data = Array.from(tb.tBodies[0].rows).filter(r => r.style.display !== 'none' && r.cells.length === ths.length)
    .map(r => cols.map(([i]) => deyer(r.cells[i].innerText)));
  const foot = tb.tFoot && tb.tFoot.rows[0];
  if (foot) { const fr = []; let k = 0; Array.from(foot.cells).forEach(c => { for (let j = 0; j < c.colSpan; j++) fr[k + j] = j ? '' : c.innerText; k += c.colSpan; });
    data.push(cols.map(([i]) => deyer(fr[i]))); }
  const ad = `${firmaAdi()} — ${cedvelBasligi(tb)} ${today()}`.replace(/[\\/:*?"<>|]/g, '');
  const blob = xlsxYarat([{ ad: cedvelBasligi(tb).replace(/[\\/:*?\[\]]/g, '').slice(0, 31) || 'Cədvəl', rows: [cols.map(c => c[1]), ...data] }]);
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = ad + '.xlsx';
  document.body.appendChild(a); a.click(); a.remove(); toast('Excel faylı yükləndi');
}
// Yalnız bu cədvəli çap et (brauzerdə "PDF kimi saxla" seçmək olar)
function cedveliPdf(tb) {
  const host = tb.closest('.card') || tb.closest('.tbl-wrap') || tb;
  const basliq = document.createElement('div'); basliq.className = 'pt-basliq';
  const alt = $('.topbar .sub') && $('.topbar .sub').innerText;
  basliq.innerHTML = `<b>${esc(firmaAdi())} — ${esc(cedvelBasligi(tb))}</b><span>${fd(today())}${alt ? ' · ' + esc(alt) : ''}</span>`;
  host.parentElement.insertBefore(basliq, host);
  host.setAttribute('data-pt', '1'); basliq.setAttribute('data-pt', '1'); document.body.classList.add('pt');
  const bitir = () => { document.body.classList.remove('pt'); host.removeAttribute('data-pt'); basliq.remove(); window.removeEventListener('afterprint', bitir); };
  window.addEventListener('afterprint', bitir);
  setTimeout(() => { window.print(); setTimeout(bitir, 500); }, 50);
}

const HUNI = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M3 4h18l-7 8.5V19l-4 2v-8.5z"/></svg>';
function fpBagla() { const x = document.getElementById('fpop'); if (x) x.remove(); document.removeEventListener('mousedown', fpKenar, true); }
function fpKenar(e) { const x = document.getElementById('fpop'); if (x && !x.contains(e.target) && !e.target.closest('.flt-btn')) fpBagla(); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') fpBagla(); });
window.addEventListener('hashchange', fpBagla);
function tabloFiltr(tb) {
  tb.dataset.flt = '1';
  const thead = tb.tHead, body = tb.tBodies[0];
  if (!thead || !body || !thead.rows[0]) return;
  const ths = Array.from(thead.rows[0].cells);
  const thT = ths.map(th => xanaMetni(th)); // başlıq mətnləri bir dəfə, layout-suz
  const rows = () => Array.from(body.rows).filter(r => r.cells.length === ths.length);
  if (!rows().length || tb.closest('.cek,.modal') || /^#\/(muqavile|qebz|cek)\//.test(location.hash)) return;
  const acar = location.hash.split('?')[0] + '|' + thT.join('/');
  const st = FLT[acar] || (FLT[acar] = {});
  const BOS = '(Boş)';
  const deyerAl = (r, i) => xanaMetni(r.cells[i]) || BOS;
  const kecir = (r, i, f) => (!f.q || uygun(xanaMetni(r.cells[i]), f.q)) && (!f.sec || f.sec.includes(deyerAl(r, i)));
  const sirKey = t => { const n = ededle(t); if (n != null) return [0, n]; const d = tarixle(t); return d ? [1, d] : [2, azLow(t)]; };
  const muqayise = (x, y) => x[0] !== y[0] ? x[0] - y[0] : (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0);
  ths.forEach((th, i) => {
    if (!thT[i]) return;
    th.classList.add('srt'); th.title = 'Sıralamaq üçün basın';
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'flt-btn no-print'; btn.title = 'Filtr'; btn.innerHTML = HUNI;
    th.appendChild(btn);
    th.addEventListener('click', e => {
      if (e.target.closest('.flt-btn')) return;
      const cur = SRT[acar]; SRT[acar] = cur && cur.i === i ? (cur.d === 1 ? { i, d: -1 } : null) : { i, d: 1 };
      PG[acar] = 0; sirala(); tetbiq();
    });
    btn.addEventListener('click', e => { e.stopPropagation(); const acik = document.getElementById('fpop'); const eyni = acik && acik.dataset.col === acar + i; fpBagla(); if (!eyni) popAc(i, btn); });
  });
  function popAc(i, btn) {
    const f = st[i] || {};
    // Excel kimi: siyahıda digər sütunların filtrindən keçən sətirlərin dəyərləri
    const diger = rows().filter(r => Object.entries(st).every(([k, v]) => +k === i || !v || kecir(r, +k, v)));
    const say = new Map(); diger.forEach(r => { const v = deyerAl(r, i); say.set(v, (say.get(v) || 0) + 1); });
    const vals = [...say.keys()].sort((x, y) => x === BOS ? 1 : y === BOS ? -1 : muqayise(sirKey(x), sirKey(y)));
    const reqem = vals.some(v => v !== BOS) && vals.every(v => v === BOS || ededle(v) != null);
    const pop = document.createElement('div'); pop.id = 'fpop'; pop.className = 'fpop'; pop.dataset.col = acar + i;
    pop.innerHTML = `<div class="fp-h">${esc(thT[i])}</div>
      <div class="fp-srt"><button type="button" data-s="1">${reqem ? 'Kiçikdən böyüyə' : 'A → Z'} ▲</button><button type="button" data-s="-1">${reqem ? 'Böyükdən kiçiyə' : 'Z → A'} ▼</button></div>
      <input class="fp-q" placeholder="${reqem ? 'Axtar və ya >100, <50, 100-500' : 'Axtar…'}" value="${esc(f.q || '')}">
      <label class="fp-all"><input type="checkbox"> <b>(Hamısını seç)</b></label>
      <div class="fp-list">${vals.slice(0, 1000).map(v => `<label><input type="checkbox" value="${esc(v)}" ${!f.sec || f.sec.includes(v) ? 'checked' : ''}> <span>${esc(v)}</span><i>${say.get(v)}</i></label>`).join('')}
        ${vals.length > 1000 ? `<div class="muted" style="padding:6px">… ${vals.length - 1000} dəyər daha — axtarışla daraldın</div>` : ''}</div>
      <div class="fp-foot"><button type="button" class="btn sm" data-t="sil">Təmizlə</button><button type="button" class="btn sm primary" data-t="ok">Tətbiq et</button></div>`;
    document.body.appendChild(pop);
    const r = btn.getBoundingClientRect(), w = Math.min(290, window.innerWidth - 16);
    pop.style.width = w + 'px';
    pop.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + window.scrollX + 'px';
    pop.style.top = r.bottom + 6 + window.scrollY + 'px';
    const q_ = $('.fp-q', pop), all_ = $('.fp-all input', pop), cbs = () => $$('.fp-list label', pop).filter(l => l.style.display !== 'none').map(l => $('input', l));
    const hamisiYoxla = () => { const c = cbs(); all_.checked = c.length && c.every(x => x.checked); all_.indeterminate = !all_.checked && c.some(x => x.checked); };
    const ifade = t => /^\s*(>=|<=|>|<)\s*-?[\d.,]+\s*$|^\s*-?[\d.,]+\s*-\s*-?[\d.,]+\s*$/.test(t);
    q_.oninput = () => { const t = q_.value; const ex = ifade(t);
      $$('.fp-list label', pop).forEach(l => { const v = $('input', l).value; const ok = !t || (ex ? uygun(v === BOS ? '' : v, t) : azLow(v).includes(azLow(t))); l.style.display = ok ? '' : 'none'; if (t) $('input', l).checked = ok; });
      hamisiYoxla(); };
    all_.onchange = () => { cbs().forEach(x => x.checked = all_.checked); hamisiYoxla(); };
    $('.fp-list', pop).addEventListener('change', hamisiYoxla);
    hamisiYoxla();
    $$('.fp-srt button', pop).forEach(b => b.onclick = () => { SRT[acar] = { i, d: +b.dataset.s }; sirala(); tetbiq(); fpBagla(); });
    $('[data-t=sil]', pop).onclick = () => { delete st[i]; PG[acar] = 0; tetbiq(); fpBagla(); };
    $('[data-t=ok]', pop).onclick = () => {
      const t = q_.value.trim();
      if (t && ifade(t)) st[i] = { q: t };
      else {
        const gorunen = $$('.fp-list label', pop).filter(l => l.style.display !== 'none').map(l => $('input', l));
        const sec = gorunen.filter(x => x.checked).map(x => x.value);
        const hamisi = !t && sec.length === $$('.fp-list label', pop).length;
        if (hamisi) delete st[i]; else st[i] = { sec, q: '' };
      }
      PG[acar] = 0; tetbiq(); fpBagla();
    };
    q_.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('[data-t=ok]', pop).click(); } };
    setTimeout(() => { document.addEventListener('mousedown', fpKenar, true); q_.focus(); }, 0);
  }
  // cəm sətri: hansı sütunlar yenilənə bilər
  const foot = tb.tFoot && tb.tFoot.rows[0] ? tb.tFoot.rows[0] : null;
  const fCell = [];
  if (foot) { let k = 0; Array.from(foot.cells).forEach(c => { if (c.colSpan === 1) fCell[k] = c; k += c.colSpan; }); }
  const cemSut = foot ? ths.map((th, i) => !!fCell[i] && i > 0 && fCell[i].classList.contains('n') && !fCell[i].classList.contains('sabit') && ededle(xanaMetni(fCell[i])) != null
    && rows().every(r => !xanaMetni(r.cells[i]) || ededle(xanaMetni(r.cells[i])) != null)) : [];
  const ilkFoot = foot ? foot.cells[0].innerHTML : '';
  let host = tb.closest('.tbl-wrap') || tb;
  let bar = host.previousElementSibling && host.previousElementSibling.classList.contains('flt-bar') ? host.previousElementSibling : null;
  if (!bar) {
    bar = document.createElement('div'); bar.className = 'flt-bar no-print'; bar.innerHTML = '<div class="flt-sol"></div><div class="flt-info"></div><div class="flt-tools"></div>';
    // cədvəl grid/flex içindədirsə, alət sətri ayrıca sütun olmasın: ikisini bir qutuya yığ
    const d = getComputedStyle(host.parentElement).display;
    if (/grid|flex/.test(d)) { const w = document.createElement('div'); w.className = 'flt-qutu'; w.style.minWidth = '0'; host.parentElement.insertBefore(w, host); w.appendChild(host); }
    host.parentElement.insertBefore(bar, host);
  }
  const info = $('.flt-info', bar);
  const coxSetir = true;
  $('.flt-sol', bar).innerHTML = true ? `<label class="flt-axtar">${AXT_IKON}<input type="search" placeholder="Cədvəldə axtar…" value="${esc(AXT[acar] || '')}"></label>` : '';
  const ax = $('.flt-axtar input', bar);
  if (ax) { let t0; ax.oninput = () => { clearTimeout(t0); t0 = setTimeout(() => { AXT[acar] = ax.value; PG[acar] = 0; tetbiq(); }, 150); }; }
  $('.flt-tools', bar).innerHTML = (coxSetir ? `<label class="flt-say" title="Bir səhifədə neçə sətir göstərilsin">Göstər <select>${[10, 20, 50, 100, 200, 0].map(n => `<option value="${n}" ${n === SAY() ? 'selected' : ''}>${n || 'Hamısı'}</option>`).join('')}</select></label>` : '') + `<button type="button" class="btn sm" data-x="xls" title="İxrac: görünən sətirlər (Excel)">${ico('down')}Excel</button><button type="button" class="btn sm" data-x="pdf" title="Yalnız bu cədvəli çap et və ya PDF kimi saxla">${ico('print')}PDF</button>`;
  if (!icaze('hesabat')) $$('[data-x]', bar).forEach(b => b.remove()); else $('[data-x=xls]', bar).onclick = () => cedveliExcel(tb);
  const saySel = $('.flt-say select', bar);
  if (saySel) saySel.onchange = () => { try { localStorage.setItem('cedvel_say', saySel.value); } catch (_) {} SAY._v = +saySel.value; PG[acar] = 0; tetbiq(); };
  // səhifə keçidləri cədvəlin altında
  let pager = host.nextElementSibling && host.nextElementSibling.classList.contains('flt-pager') ? host.nextElementSibling : null;
  if (!pager) { pager = document.createElement('div'); pager.className = 'flt-pager no-print'; host.parentElement.insertBefore(pager, host.nextSibling); }
  const metnler = new Map(); const setirMetni = r => { let m = metnler.get(r); if (m == null) { m = azLow(Array.from(r.cells).map(xanaMetni).join(' ')); metnler.set(r, m); } return m; };
  const xp = $('[data-x=pdf]', bar); if (xp) xp.onclick = () => cedveliPdf(tb);
  function sirala() {
    $$('th.srt', thead).forEach(th => th.classList.remove('asc', 'desc'));
    const sr = SRT[acar]; if (!sr) return;
    ths[sr.i].classList.add(sr.d === 1 ? 'asc' : 'desc');
    rows().map(r => [sirKey(xanaMetni(r.cells[sr.i])), r]).sort((a, b) => muqayise(a[0], b[0]) * sr.d).forEach(([, r]) => body.appendChild(r));
  }
  function tetbiq() {
    const aktiv = Object.entries(st).filter(([, v]) => v && (v.q || v.sec));
    ths.forEach((th, i) => { const b = $('.flt-btn', th); if (b) b.classList.toggle('on', !!(st[i] && (st[i].q || st[i].sec))); });
    let gor = 0; const hamisi = rows();
    const axt = azLow(AXT[acar] || '').split(/\s+/).filter(Boolean);
    const uygunlar = [];
    hamisi.forEach(r => {
      const ok = aktiv.every(([i, v]) => kecir(r, +i, v)) && axt.every(w => setirMetni(r).includes(w));
      const ds = ok ? '' : 'none'; if (r.style.display !== ds) r.style.display = ds; if (ok) { gor++; uygunlar.push(r); }
    });
    // səhifələmə (filtrdən sonra, cari sıralama ilə)
    const n = SAY(), sehSay = n ? Math.max(1, Math.ceil(gor / n)) : 1;
    let pgi = Math.min(PG[acar] || 0, sehSay - 1); PG[acar] = pgi;
    uygunlar.forEach((r, k) => { const gz = !!n && (k < pgi * n || k >= (pgi + 1) * n); if (r.classList.contains('pg-gizli') !== gz) r.classList.toggle('pg-gizli', gz); });
    if (n && gor > n) {
      const dug = (i, t, on, dis) => `<button type="button" class="btn sm ${on ? 'primary' : ''}" data-pg="${i}" ${dis ? 'disabled' : ''}>${t}</button>`;
      const nomreler = []; for (let i = 0; i < sehSay; i++) if (i === 0 || i === sehSay - 1 || Math.abs(i - pgi) <= 2) nomreler.push(i); else if (nomreler[nomreler.length - 1] !== '…') nomreler.push('…');
      pager.innerHTML = `<span class="muted">${fmt(pgi * n + 1)}–${fmt(Math.min(gor, (pgi + 1) * n))} / ${fmt(gor)}</span>
        <div>${dug(pgi - 1, '‹', false, pgi === 0)}${nomreler.map(i => i === '…' ? '<span class="muted" style="padding:0 4px">…</span>' : dug(i, i + 1, i === pgi)).join('')}${dug(pgi + 1, '›', false, pgi >= sehSay - 1)}</div>`;
      $$('[data-pg]', pager).forEach(b => b.onclick = () => { PG[acar] = +b.dataset.pg; tetbiq(); host.scrollIntoView({ block: 'nearest' }); });
    } else pager.innerHTML = '';
    if (foot) {
      cemSut.forEach((ok, i) => { if (!ok) return;
        const c = uygunlar.reduce((a, r) => a + (ededle(xanaMetni(r.cells[i])) || 0), 0);
        const t = fCell[i]; const b = t.querySelector('b') || t; b.textContent = fmt(Math.round(c * 100) / 100) + (/₼/.test(t.innerText) ? ' ₼' : ''); });
      foot.cells[0].innerHTML = aktiv.length || axt.length ? `${gor} sətir (süzülüb)` : ilkFoot;
    }
    info.innerHTML = aktiv.length || axt.length ? `<span>${HUNI} ${gor} / ${hamisi.length} sətir${aktiv.length ? ' · ' + aktiv.map(([i]) => esc(thT[+i])).join(', ') : ''}</span> <a href="#" class="flt-sil">Təmizlə ✕</a>` : '';
    const sil = info.querySelector('.flt-sil');
    if (sil) sil.onclick = e => { e.preventDefault(); Object.keys(st).forEach(k => delete st[k]); AXT[acar] = ''; if (ax) ax.value = ''; PG[acar] = 0; tetbiq(); };
  }
  sirala(); tetbiq();
}
let fltT = null;
new MutationObserver(() => { clearTimeout(fltT); fltT = setTimeout(() => $$('#page table.t:not([data-flt])').forEach(tabloFiltr), 60); })
  .observe(document.getElementById('app'), { childList: true, subtree: true });

/* ---------------- başla ---------------- */
if (!CFG.SUPABASE_URL || CFG.SUPABASE_URL.includes('SIZIN-LAYIHE')) {
  app.innerHTML = '<div class="login-wrap"><div class="login-card"><h1>Quraşdırma lazımdır</h1><p>config.js faylına Supabase ünvanını və açarını yazın.</p></div></div>';
} else {
  let berpa = /type=recovery/.test(location.hash);
  sb.auth.onAuthStateChange((ev) => {
    if (ev === 'SIGNED_OUT') { S.user = null; }
    if (ev === 'PASSWORD_RECOVERY') { berpa = true; sistemOxu().then(() => loginView('', 'yeni')); }
  });
  setTimeout(() => { if (!berpa) start(); else loginView('', 'yeni'); }, berpa ? 400 : 0);
}
})();
