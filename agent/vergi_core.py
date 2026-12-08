"""FACTS Vergi köməkçisi — əsas hissə (pəncərəsiz).

İş qaydası:
  1. FACTS-da istifadəçi tapşırıq yaradır (vergi_tapsiriqlar cədvəli).
  2. Köməkçi eyni istifadəçinin girişi ilə tapşırığı götürür.
  3. Asan İmza girişi başladılır — təsdiqi istifadəçi ÖZ TELEFONUNDA verir.
     Köməkçi heç bir PIN bilmir və saxlamır.
  4. VÖEN seçilir, vergi kabinetindən məlumat OXUNUR (heç nə dəyişdirilmir).
  5. Nəticə tapşırığa yazılır, FACTS onu idxal edir.

Yalnız Python standart kitabxanası istifadə olunur.
"""
import json, time, re, datetime, urllib.request, urllib.error, urllib.parse, http.cookiejar

VERSIYA = '1.1.0'
VERGI = 'https://new.e-taxes.gov.az'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 FACTS-Vergi/' + VERSIYA

# e-taxes qaimə statusları (saytın öz adları)
STATUS_AD = {
    'approved': 'Təsdiqləndi', 'onApproval': 'Təsdiq gözləyir', 'updateApproval': 'Düzəliş edildi',
    'partiallyReturned': 'Qismən qaytarıldı', 'updateRequested': 'Düzəlişə qaytarıldı', 'cancelRequested': 'Ləğvə göndərildi',
    'cancelRequestedBySender': 'Ləğvin təsdiqi üçün göndərildi', 'cancelRequestedByReceiver': 'Ləğv edilməsi təklif edilmişdir',
    'canceled': 'Ləğv edildi', 'cancelled': 'Ləğv edildi', 'returned': 'Tam qaytarıldı', 'corrected': 'Düzəliş edildi',
}
STATUS_HAMISI = ['approved', 'onApproval', 'updateApproval', 'partiallyReturned', 'updateRequested', 'cancelRequested',
                 'cancelRequestedBySender', 'cancelRequestedByReceiver', 'canceled', 'returned', 'corrected']
STATUS_SAYT = ['approved', 'onApproval']   # saytın susmaya görə süzgəci (geniş siyahı qəbul olunmasa)


class Xeta(Exception):
    """İstifadəçiyə göstəriləcək aydın xəta."""


def tel_duzelt(t):
    """'050 123 45 67', '+994501234567', '501234567' → '+994501234567'"""
    d = re.sub(r'\D', '', str(t or ''))
    if d.startswith('994'): d = d[3:]
    if d.startswith('0'): d = d[1:]
    if len(d) != 9: raise Xeta(f'Asan İmza nömrəsi düzgün deyil: {t}')
    return '+994' + d


# ---------------------------------------------------------------- HTTP
class Http:
    def __init__(self, baza, zaman=40):
        self.baza = baza.rstrip('/'); self.zaman = zaman
        self.cj = http.cookiejar.CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cj))

    def sorgu(self, metod, yol, json_=None, basliq=None, xam=False):
        url = yol if yol.startswith('http') else self.baza + yol
        h = {'User-Agent': UA, 'Accept': 'application/json, text/plain, */*'}
        if basliq: h.update(basliq)
        data = None
        if json_ is not None:
            data = json.dumps(json_, ensure_ascii=False).encode('utf-8'); h['Content-Type'] = 'application/json'
        req = urllib.request.Request(url, data=data, headers=h, method=metod)
        try:
            r = self.op.open(req, timeout=self.zaman)
            b = r.read(); hd = {k.lower(): v for k, v in r.headers.items()}; kod = r.status
        except urllib.error.HTTPError as e:
            b = e.read(); hd = {k.lower(): v for k, v in e.headers.items()}; kod = e.code
        except urllib.error.URLError as e:
            raise Xeta(f'İnternet bağlantısı alınmadı: {e.reason}')
        if xam: return kod, hd, b
        try: j = json.loads(b.decode('utf-8')) if b else None
        except Exception: j = None
        return kod, hd, j


def mesaj_cixar(j, ehtiyat='naməlum xəta'):
    if isinstance(j, dict):
        m = j.get('message') or (j.get('error') if isinstance(j.get('error'), (str, dict)) else None)
        if isinstance(m, dict): m = m.get('az') or m.get('en') or next(iter(m.values()), None)
        if m: return str(m)
    return ehtiyat


# ---------------------------------------------------------------- e-taxes
class Vergi:
    """new.e-taxes.gov.az ilə iş. Sessiya bir Asan İmza üçündür; VÖEN-lər arasında keçid yeni təsdiq istəmir."""

    def __init__(self, baza=VERGI, log=print):
        self.h = Http(baza); self.log = log
        self.token = None; self.token_vaxt = 0; self.voen = None; self.uid = None; self.sert = []

    def _bh(self, t=None):
        return {'x-authorization': 'Bearer ' + (t or self.token), 'Referer': self.h.baza + '/eportal/', 'Origin': self.h.baza}

    def giris_basla(self, tel, uid):
        """Asan İmza sorğusunu göndərir. Qaytarır: (müvəqqəti token, yoxlama kodu)."""
        kod, hd, j = self.h.sorgu('POST', '/api/po/auth/public/v1/asanImza/start', {'phone': tel_duzelt(tel), 'userId': str(uid).strip()},
                                 {'Referer': self.h.baza + '/eportal/login/asan', 'Origin': self.h.baza})
        t = hd.get('x-authorization'); d = j or {}
        if kod >= 400 or not t or not d.get('started'):
            raise Xeta('Asan İmza girişi başlamadı: ' + mesaj_cixar(j, f'HTTP {kod}') +
                       ' — nömrəni, ID-ni, konturun və abunənin vaxtını yoxlayın.')
        return t.replace('Bearer ', ''), str(d.get('verificationCode') or '')

    def giris_gozle(self, t, saniye=150, dayan=None):
        """Telefonda təsdiqi gözləyir."""
        son = time.time() + saniye
        while time.time() < son:
            if dayan and dayan(): raise Xeta('Tapşırıq ləğv edildi')
            kod, hd, j = self.h.sorgu('GET', '/api/po/auth/public/v1/asanImza/status', basliq=self._bh(t))
            if kod >= 400: raise Xeta('Asan İmza: ' + mesaj_cixar(j, f'HTTP {kod}'))
            if isinstance(j, dict):
                if j.get('successful'):
                    return hd.get('x-authorization', '').replace('Bearer ', '') or t
                if j.get('error'): raise Xeta('Asan İmza: ' + mesaj_cixar({'message': j.get('error')}))
            time.sleep(2)
        raise Xeta('Telefonda təsdiq gözlənildi, amma vaxt bitdi (2,5 dəq). Yenidən cəhd edin.')

    def sertifikatlar(self, t):
        kod, hd, j = self.h.sorgu('GET', '/api/po/auth/public/v1/asanImza/certificates', basliq=self._bh(t))
        if kod >= 400 or not isinstance(j, dict): raise Xeta('Şirkətlərin siyahısı alınmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
        return j.get('certificates') or []

    def voen_sec(self, voen, t=None):
        """VÖEN-i seçir (girişdə və ya keçiddə). Yalnız VÖEN-li (hüquqi/sahibkar) hesablar."""
        kod, hd, j = self.h.sorgu('POST', '/api/po/auth/public/v1/asanImza/chooseTaxpayer', {'ownerType': 'legal', 'legalTin': voen}, self._bh(t))
        yeni = (hd.get('x-authorization') or '').replace('Bearer ', '')
        if kod >= 400 or not yeni:
            raise Xeta(f'VÖEN {voen} seçilmədi: ' + mesaj_cixar(j, f'HTTP {kod}'))
        if isinstance(j, dict) and j.get('serialRequired'):
            raise Xeta('Vergi bu giriş üçün əlavə seriya nömrəsi tələb edir — bu hələ dəstəklənmir.')
        self.token = yeni; self.token_vaxt = time.time(); self.voen = voen

    def daxil_ol(self, tel, uid, voen, kod_bildir=None, dayan=None):
        """Tam giriş: Asan İmza → telefonda təsdiq → VÖEN seçimi."""
        t, vk = self.giris_basla(tel, uid)
        if kod_bildir: kod_bildir(vk)
        self.log(f'Asan İmza sorğusu göndərildi, yoxlama kodu: {vk}')
        t = self.giris_gozle(t, dayan=dayan)
        self.sert = self.sertifikatlar(t); self.voen_yoxla(voen)
        self.voen_sec(voen, t); self.uid = uid
        self.log(f'Daxil olundu: VÖEN {voen}')

    def voenler(self):
        return [(c.get('legalInfo') or {}).get('tin') for c in self.sert if (c.get('legalInfo') or {}).get('tin') and c.get('hasAccess', True)]

    def voen_yoxla(self, voen):
        if voen not in self.voenler():
            raise Xeta(f'Bu Asan İmza ilə VÖEN {voen} hesabına giriş yoxdur. Mövcud VÖEN-lər: {", ".join(self.voenler()) or "yoxdur"}')

    def yenile(self):
        """Sessiyanı canlı saxlayır (sayt hər 4 dəqiqədən bir edir)."""
        if not self.token or time.time() - self.token_vaxt < 200: return
        kod, hd, j = self.h.sorgu('POST', '/api/po/auth/public/v1/renew', {}, self._bh())
        t = (hd.get('x-authorization') or '').replace('Bearer ', '')
        if kod < 400 and t: self.token = t; self.token_vaxt = time.time()
        elif kod in (401, 403): self.token = None

    def canli(self):
        if not self.token: return False
        self.yenile(); return bool(self.token)

    def gelen_qaimeler(self, a, b, irəli=None):
        """[a, b] tarix aralığında gələn qaimələr (siyahı məlumatı). a, b: 'YYYY-MM-DD'."""
        f = lambda s: datetime.date.fromisoformat(s)
        A = f(a).strftime('%d-%m-%Y 00:00'); B = (f(b) + datetime.timedelta(days=1)).strftime('%d-%m-%Y 00:00')
        statuslar = STATUS_HAMISI; L = []; off = 0
        while True:
            self.yenile()
            body = {'sortBy': 'creationDate', 'sortAsc': True, 'statuses': statuslar, 'types': ['current', 'corrected'],
                    'kinds': ['defaultInvoice', 'agent'], 'serialNumber': None, 'senderTin': None, 'senderName': None,
                    'productName': None, 'productCode': None, 'receiverTin': None, 'receiverName': None,
                    'creationDateFrom': A, 'creationDateTo': B, 'amountFrom': None, 'amountTo': None,
                    'offset': off, 'maxCount': 50, 'actionOwner': None}
            kod, hd, j = self.h.sorgu('POST', '/api/po/invoice/public/v2/invoice/find.inbox', body, self._bh())
            if kod == 400 and statuslar is STATUS_HAMISI and off == 0:
                self.log('Geniş status süzgəci qəbul olunmadı, saytın standart süzgəci ilə davam edilir')
                statuslar = STATUS_SAYT; continue
            if kod in (401, 403): raise Xeta('Vergi sessiyası bitib — yenidən Asan İmza ilə giriş lazımdır')
            if kod >= 400 or not isinstance(j, dict): raise Xeta('Gələn qaimələr alınmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
            p = j.get('invoices') or []
            L.extend(p); off += len(p)
            if irəli: irəli(len(L))
            if len(p) < 50: break
            time.sleep(0.4)
        return [qisa(x) for x in L]

    # ---------------- ƏDV depozit hesabı
    def depozit_qaliq(self):
        self.yenile()
        kod, hd, j = self.h.sorgu('GET', '/api/po/vatacc/public/v1/accountInfo', basliq=self._bh())
        if kod >= 400 or not isinstance(j, dict): raise Xeta('ƏDV depozit qalığı alınmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
        return float(j.get('mainAccount') or 0), float(j.get('blocked') or 0)

    def depozit_qaralama(self, tin, mebleg, teyinat, qaimeler):
        """Təchizatçıya qaimə üzrə ƏDV köçürməsi — İMZASIZ qaralama ("İmza gözləyən"). Qaytarır: əməliyyat id."""
        self.yenile()
        body = {'id': None, 'account': 'MAIN', 'tin': tin, 'paymentPurpose': teyinat[:250], 'isAdvance': False,
                'paymentAmount': round(float(mebleg), 2),
                'invoices': [{'serialNumber': q['serialNumber'], 'amount': round(float(q['amount']), 2), 'date': q['date']} for q in qaimeler]}
        kod, hd, j = self.h.sorgu('PUT', '/api/po/vatacc/public/v1/invoiceOperation/draft', body, self._bh())
        if kod >= 400 or not isinstance(j, dict) or j.get('status') != 'OK' or not j.get('id'):
            raise Xeta(mesaj_cixar({'message': (j or {}).get('errorMessage')} if isinstance(j, dict) and j.get('errorMessage') else j, f'HTTP {kod}'))
        return j['id']

    def depozit_qaralamalar(self):
        self.yenile(); il = datetime.date.today().year
        kod, hd, j = self.h.sorgu('POST', '/api/po/vatacc/public/v1/operation/find.draft',
                                 {'creationDateFrom': f'{il - 1}-01-01', 'creationDateTo': f'{il}-12-31', 'accounts': None, 'offset': 0, 'maxCount': 200, 'sortAsc': False, 'sortBy': 'DATE'}, self._bh())
        if kod >= 400 or not isinstance(j, dict): raise Xeta('Qaralamalar oxunmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
        return j.get('operations') or []

    def depozit_gonderilmis(self):
        self.yenile(); il = datetime.date.today().year
        kod, hd, j = self.h.sorgu('POST', '/api/po/vatacc/public/v1/operation/find.outbox',
                                 {'creationDateFrom': f'{il - 1}-01-01', 'creationDateTo': f'{il}-12-31', 'accounts': None, 'offset': 0, 'maxCount': 100, 'sortAsc': False, 'sortBy': 'DATE'}, self._bh())
        if kod >= 400 or not isinstance(j, dict): raise Xeta('Göndərilmiş əməliyyatlar oxunmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
        return j.get('operations') or []

    def depozit_imzaya(self, ids):
        """Qaralamaları Asan İmza ilə imzaya göndərir — təsdiq TELEFONDA verilir. Qaytarır: yoxlama kodu."""
        self.yenile()
        kod, hd, j = self.h.sorgu('POST', '/api/po/vatacc/public/v1/operation/check-insert-operation', {'ids': ids}, self._bh())
        if kod >= 400: raise Xeta('Vergi qaralamanı yoxlamadan keçirmədi: ' + mesaj_cixar(j, f'HTTP {kod}'))
        kod, hd, j = self.h.sorgu('POST', '/api/po/vatacc/public/v1/send/withAsanImza', {'operationsIds': ids}, self._bh())
        if kod >= 400 or not isinstance(j, dict) or j.get('status') != 'OK':
            raise Xeta('İmzaya göndərilmədi: ' + mesaj_cixar({'message': j.get('error')} if isinstance(j, dict) and j.get('error') else j, f'HTTP {kod}'))
        return str(j.get('verificationCode') or '')


def qisa(x):
    """e-taxes qaiməsini FACTS-ın idxal formatına çevirir. ƏDV dəqiq (4 rəqəm) saxlanır."""
    sn = str(x.get('serialNumber') or ''); m = re.match(r'^([A-Za-z]+\d{4})(\d+)$', sn)
    ser, no = (m.group(1), m.group(2)) if m else ('', sn)
    s = x.get('sender') or {}
    n = lambda k: float(x.get(k) or 0)
    return {
        'eid': x.get('id'), 'seriya': ser, 'nomre': no, 'voen': s.get('tin') or '', 'ad': (s.get('name') or '').strip(),
        'tarix': str(x.get('createdAt') or '')[:10], 'vaxt': str(x.get('createdAt') or '')[:19],
        'esas': n('vat18'), 'edv': n('vat'), 'azad': round(n('vatFree') + n('zeroVat') + n('withoutVat'), 4),
        'aksiz': n('excise'), 'yol': n('roadTax'), 'yekun': n('amount'),
        'odenmis_edv': n('payedVat'), 'status_kod': x.get('status') or '', 'status': STATUS_AD.get(x.get('status'), x.get('status') or ''),
        'tip': x.get('type') or '', 'nov': x.get('kind') or '', 'qeyd': x.get('invoiceComment') or '', 'qeyd2': x.get('invoiceComment2') or '',
    }


# ---------------------------------------------------------------- FACTS (Supabase)
class Facts:
    def __init__(self, url, acar, log=print):
        self.h = Http(url); self.acar = acar; self.log = log
        self.access = None; self.refresh = None; self.exp = 0; self.email = None

    def _auth(self, grant, body):
        kod, hd, j = self.h.sorgu('POST', f'/auth/v1/token?grant_type={grant}', body, {'apikey': self.acar})
        if kod >= 400 or not isinstance(j, dict) or not j.get('access_token'):
            raise Xeta('FACTS girişi alınmadı: ' + (j or {}).get('error_description', mesaj_cixar(j, f'HTTP {kod}')))
        self.access = j['access_token']; self.refresh = j.get('refresh_token'); self.exp = time.time() + int(j.get('expires_in') or 3600) - 120
        self.email = ((j.get('user') or {}).get('email')) or self.email

    def giris(self, email, sifre): self._auth('password', {'email': email, 'password': sifre})
    def berpa(self, refresh): self._auth('refresh_token', {'refresh_token': refresh})

    def _bh(self):
        if self.refresh and time.time() > self.exp: self.berpa(self.refresh)
        return {'apikey': self.acar, 'Authorization': 'Bearer ' + self.access}

    def tapsiriqlar(self):
        kod, hd, j = self.h.sorgu('GET', '/rest/v1/vergi_tapsiriqlar?status=eq.gozleyir&order=id.asc&limit=5', basliq=self._bh())
        if kod >= 400: raise Xeta('FACTS: tapşırıqlar oxunmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
        return j or []

    def status_al(self, tid):
        kod, hd, j = self.h.sorgu('GET', f'/rest/v1/vergi_tapsiriqlar?id=eq.{tid}&select=status', basliq=self._bh())
        return (j or [{}])[0].get('status') if kod < 400 else None

    def yaz(self, tid, sahe, sert=None):
        sahe = dict(sahe); sahe['yenilenib'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        q = f'/rest/v1/vergi_tapsiriqlar?id=eq.{tid}' + (f'&status=eq.{sert}' if sert else '')
        kod, hd, j = self.h.sorgu('PATCH', q, sahe, {**self._bh(), 'Prefer': 'return=representation'})
        if kod >= 400: raise Xeta('FACTS: tapşırıq yenilənmədi: ' + mesaj_cixar(j, f'HTTP {kod}'))
        return j or []


# ---------------------------------------------------------------- tapşırıq icrası
class Icraci:
    def __init__(self, facts, vergi_baza=VERGI, log=print, kod_cb=None):
        self.f = facts; self.vb = vergi_baza; self.log = log; self.sess = {}   # uid → Vergi
        self.kod_cb = kod_cb or (lambda k, voen: None)

    def bir_dovr(self):
        """Gözləyən tapşırıqları icra edir. Qaytarır: icra olunan sayı."""
        n = 0
        for t in self.f.tapsiriqlar():
            p = dict(t.get('parametr') or {}); tel, uid = p.pop('tel', None), p.pop('uid', None)
            # götür: status gozleyir → isleyir, nömrə/ID dərhal silinir
            if not self.f.yaz(t['id'], {'status': 'isleyir', 'parametr': p, 'mesaj': 'Köməkçi işə başladı'}, sert='gozleyir'): continue
            n += 1
            try:
                if t['nov'] not in ('gelen_qaimeler', 'edv_depozit'): raise Xeta(f"Bu köməkçi versiyası '{t['nov']}' tapşırığını bilmir — köməkçini yeniləyin")
                v = self._sessiya(t, tel, uid)
                if t['nov'] == 'gelen_qaimeler': self._gelen(t, p, v)
                else: self._depozit(t, p, v)
            except Xeta as e:
                self.log(f"Tapşırıq #{t['id']}: {e}"); self.f.yaz(t['id'], {'status': 'xeta', 'mesaj': str(e), 'kod': None})
            except Exception as e:  # gözlənilməz
                self.log(f"Tapşırıq #{t['id']}: gözlənilməz xəta {e!r}"); self.f.yaz(t['id'], {'status': 'xeta', 'mesaj': f'Gözlənilməz xəta: {e}', 'kod': None})
        return n

    def _gelen(self, t, p, v):
        self.f.yaz(t['id'], {'status': 'isleyir', 'mesaj': f"Gələn qaimələr oxunur ({p.get('a')} – {p.get('b')})…", 'kod': None})
        L = v.gelen_qaimeler(p['a'], p['b'], irəli=lambda k: self.f.yaz(t['id'], {'mesaj': f'Oxunur… {k} qaimə'}))
        self.f.yaz(t['id'], {'status': 'bitdi', 'netice': {'qaimeler': L, 'say': len(L), 'voen': t['voen'], 'a': p['a'], 'b': p['b']},
                             'mesaj': f'{len(L)} gələn qaimə oxundu', 'kod': None})
        self.log(f"Tapşırıq #{t['id']}: {len(L)} qaimə")

    def _depozit(self, t, p, v):
        """ƏDV depozitindən təchizatçılara ödəniş qaralamaları. Pul yalnız istifadəçi telefonda imzalayanda gedir."""
        O = p.get('odenisler') or []
        if not O: raise Xeta('Ödəniş siyahısı boşdur')
        cem = round(sum(float(o['mebleg']) for o in O), 2)
        qal, blok = v.depozit_qaliq()
        self.log(f'ƏDV depozit qalığı: {qal:.2f} ₼, ödəniləcək: {cem:.2f} ₼')
        if cem > qal + 0.004:
            raise Xeta(f'ƏDV depozit hesabında kifayət qədər vəsait yoxdur: qalıq {qal:.2f} ₼, lazımdır {cem:.2f} ₼')
        N = []
        for i, o in enumerate(O, 1):
            self.f.yaz(t['id'], {'status': 'isleyir', 'mesaj': f'Qaralama yaradılır {i}/{len(O)}: {o.get("ad") or o["tin"]}', 'kod': None})
            try:
                oid = v.depozit_qaralama(o['tin'], o['mebleg'], o['teyinat'], o['qaimeler'])
                N.append({**{k: o[k] for k in ('tin', 'ad', 'mebleg') if k in o}, 'qaimeler': o['qaimeler'], 'id': oid, 'ok': True})
            except Xeta as e:
                N.append({**{k: o[k] for k in ('tin', 'ad', 'mebleg') if k in o}, 'qaimeler': o['qaimeler'], 'ok': False, 'xeta': str(e)})
                self.log(f'{o.get("ad") or o["tin"]}: {e}')
            time.sleep(0.3)
        ids = [x['id'] for x in N if x.get('ok')]
        netice = {'odenisler': N, 'qaliq': qal, 'cem': cem, 'imza': 'gozlenmir'}
        if ids and p.get('imzaya'):
            kodu = v.depozit_imzaya(ids)
            self.kod_cb(kodu, t['voen'])
            netice['imza'] = 'gozlenir'
            self.f.yaz(t['id'], {'status': 'asan', 'kod': kodu, 'netice': netice,
                                 'mesaj': f'{len(ids)} ödəniş imzaya göndərildi. Telefonunuzda təsdiqləyin. Yoxlama kodu: {kodu}'})
            try:
                son = time.time() + 180
                while time.time() < son:
                    time.sleep(4)
                    qalan = {x.get('id') for x in v.depozit_qaralamalar()}
                    if not (set(ids) & qalan):
                        # qaralamadan çıxıb — göndərilmişlərdə varsa imzalanıb, yoxdursa silinib
                        gon = {x.get('id') for x in v.depozit_gonderilmis()}
                        netice['imza'] = 'imzalandi' if set(ids) <= gon else ('qismen' if set(ids) & gon else 'silindi')
                        for x in N:
                            if x.get('ok'): x['imzalandi'] = x['id'] in gon
                        break
                else: netice['imza'] = 'vaxt_bitdi'
            finally: self.kod_cb(None, t['voen'])
            if netice['imza'] in ('imzalandi', 'qismen'): netice['qaliq_sonra'] = v.depozit_qaliq()[0]
        ok = len(ids); sehv = len(N) - ok
        msj = {'imzalandi': f'{ok} ödəniş imzalandı və göndərildi', 'qismen': f'{sum(1 for x in N if x.get("imzalandi"))} ödəniş imzalandı, qalanları imzalanmadı',
               'silindi': 'Qaralamalar imzalanmadan silindi — heç bir ödəniş getmədi', 'vaxt_bitdi': f'{ok} qaralama yaradıldı, amma telefonda imza gözlənildi və vaxt bitdi — vergi kabinetində "İmza gözləyən" bölməsində imzalaya bilərsiniz',
               'gozlenmir': f'{ok} qaralama yaradıldı — vergi kabinetində "ƏDV depozit hesabı → İmza gözləyən" bölməsində yoxlayıb imzalayın'}[netice['imza']]
        if sehv: msj += f' · {sehv} ödəniş yaradılmadı (səbəbi nəticədə)'
        self.f.yaz(t['id'], {'status': 'bitdi' if ok and netice['imza'] != 'silindi' else 'xeta', 'netice': netice, 'mesaj': msj, 'kod': None})
        self.log(f"Tapşırıq #{t['id']}: {msj}")

    def _sessiya(self, t, tel, uid):
        voen = t['voen']; dayan = lambda: self.f.status_al(t['id']) == 'legv'
        # eyni Asan İmza ilə açıq sessiya varsa — yalnız VÖEN keçidi (yeni təsdiq yoxdur)
        for k, v in list(self.sess.items()):
            if (uid and k == uid or not uid) and v.canli():
                if voen not in v.voenler(): continue
                try:
                    if v.voen != voen: v.voen_sec(voen); self.log(f'VÖEN {voen}-ə keçildi (yeni təsdiq lazım olmadı)')
                    return v
                except Xeta as e:
                    self.log(f'Mövcud sessiya ilə keçid alınmadı: {e}')
        if not tel or not uid: raise Xeta('Asan İmza nömrəsi və ID yoxdur — FACTS-da şirkətin Asan İmza məlumatını doldurun')
        v = Vergi(self.vb, self.log)
        def bildir(k):
            self.kod_cb(k, voen)
            self.f.yaz(t['id'], {'status': 'asan', 'kod': k, 'mesaj': f'Telefonunuzda Asan İmza sorğusunu təsdiqləyin. Yoxlama kodu: {k}'})
        try: v.daxil_ol(tel, uid, voen, kod_bildir=bildir, dayan=dayan)
        finally: self.kod_cb(None, voen)
        self.sess[uid] = v
        return v
