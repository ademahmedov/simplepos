/* FACTS Android tətbiqi: brauzerin işlərini (fayl endirmə, yeni pəncərə, çap) telefona uyğunlaşdırır */
(function () {
  if (window.__factsApp) return; window.__factsApp = 1;
  var A = window.FACTSAndroid; if (!A) return;
  var pops = [];

  function saxla(url, ad) {
    fetch(url).then(function (r) { return r.blob(); }).then(function (bl) {
      var fr = new FileReader();
      fr.onload = function () { A.save(String(fr.result).split(',')[1] || '', ad || '', bl.type || ''); };
      fr.readAsDataURL(bl);
    }).catch(function () { A.toast('Fayl hazırlanmadı'); });
  }

  function linkIsle(a) {
    var h = a.href || '';
    if (/^(blob:|data:)/i.test(h)) { saxla(h, a.getAttribute('download') || ''); return true; }
    return false;
  }
  var klik = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (linkIsle(this)) return; return klik.apply(this, arguments); };
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href]');
    if (a && !e.defaultPrevented && linkIsle(a)) { e.preventDefault(); e.stopPropagation(); }
  }, true);

  function btn(t) { return '<button style="font:600 15px system-ui;padding:8px 14px;border:0;border-radius:8px;background:rgba(255,255,255,.16);color:#fff">' + t + '</button>'; }
  function pencere(src) {
    var o = document.createElement('div');
    o.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#fff;display:flex;flex-direction:column';
    var bar = document.createElement('div');
    bar.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;background:#0f2c56';
    bar.innerHTML = btn('✕ Bağla') + btn('Çap / PDF');
    var f = document.createElement('iframe');
    f.style.cssText = 'flex:1;border:0;width:100%;background:#fff';
    o.appendChild(bar); o.appendChild(f); document.body.appendChild(o);
    var w = f.contentWindow;
    function bagla() { o.remove(); var i = pops.indexOf(bagla); if (i >= 0) pops.splice(i, 1); }
    function cap() {
      try {
        var html = '<!doctype html>' + w.document.documentElement.outerHTML.replace(/<script[\s\S]*?<\/script>/gi, '');
        A.printHtml(html, w.document.title || document.title || 'FACTS', location.href);
      } catch (e) { A.toast('Çap alınmadı'); }
    }
    w.close = bagla; w.print = cap;
    var b = bar.querySelectorAll('button'); b[0].onclick = bagla; b[1].onclick = cap;
    pops.push(bagla);
    if (src) f.src = src;
    return w;
  }
  function bos() { return { closed: false, close: function () {}, focus: function () {}, document: { write: function () {}, close: function () {} } }; }

  window.open = function (u) {
    u = u == null ? '' : String(u);
    if (!u || u === 'about:blank') return pencere('');
    if (/^(blob:|data:)/i.test(u)) { saxla(u, ''); return bos(); }
    var abs = new URL(u, location.href);
    if (abs.origin === location.origin) return pencere(abs.href);
    A.openExternal(abs.href); return bos();
  };

  window.print = function () {
    try { window.dispatchEvent(new Event('beforeprint')); } catch (e) {}
    setTimeout(function () { A.printPage(document.title || 'FACTS'); }, 80);
  };

  window.__factsGeri = function () { if (pops.length) { pops[pops.length - 1](); return true; } return false; };
})();
