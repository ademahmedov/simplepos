"""FACTS Köməkçi — əsas hissə (pəncərəsiz).

İş qaydası:
  1. FACTS-da istifadəçi tapşırıq yaradır (vergi_tapsiriqlar cədvəli).
  2. Köməkçi eyni istifadəçinin girişi ilə tapşırığı götürür.
  3. Asan İmza girişi başladılır — təsdiqi istifadəçi ÖZ TELEFONUNDA verir.
     Köməkçi heç bir PIN bilmir və saxlamır.
  4. VÖEN seçilir, vergi kabinetindən məlumat OXUNUR (heç nə dəyişdirilmir).
  5. Nəticə tapşırığa yazılır, FACTS onu idxal edir.

Yalnız Python standart kitabxanası istifadə olunur.
"""
import json, os, base64, io, zipfile, html, html.parser, time, re, datetime, urllib.request, urllib.error, urllib.parse, http.cookiejar
KONF_DIR = os.path.join(os.environ.get('APPDATA') or os.path.expanduser('~'), 'FACTS-Vergi')

VERSIYA = '1.9.39'
VERGI = 'https://new.e-taxes.gov.az'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 FACTS-Vergi/' + VERSIYA

# e-taxes qaimə statusları (saytın öz adları)
STATUS_AD = {
    'approved': 'Təsdiqləndi', 'onApproval': 'Təsdiq gözləyir', 'updateApproval': 'Düzəliş edildi',
    'partiallyReturned': 'Qismən qaytarıldı', 'updateRequested': 'Düzəlişə qaytarıldı', 'cancelRequested': 'Ləğvə göndərildi',
    'cancelRequestedBySender': 'Ləğvin təsdiqi üçün göndərildi', 'cancelRequestedByReceiver': 'Ləğv edilməsi təklif edilmişdir',
    'approvedBySystem': 'Sistem tərəfindən təsdiqləndi', 'deletedBySystem': 'Sistem tərəfindən silindi', 'correctionRefused': 'Düzəliş rədd edildi',
    'canceled': 'Ləğv edildi', 'cancelled': 'Ləğv edildi', 'returned': 'Tam qaytarıldı', 'corrected': 'Düzəliş edildi',
}
def status_ad(k):
    if not k: return ''
    if k in STATUS_AD: return STATUS_AD[k]
    kl = k.lower()
    if 'delet' in kl or 'cancel' in kl: return 'Ləğv edildi'
    if ('system' in kl or 'auto' in kl) and 'approv' in kl: return 'Sistem tərəfindən təsdiqləndi'
    return k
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
        except (TimeoutError, ConnectionError, OSError) as e:   # oxuma zamanı vaxt bitməsi, bağlantının qırılması
            raise Xeta(f'İnternet bağlantısı alınmadı: {e}')
        if xam: return kod, hd, b
        try: j = json.loads(b.decode('utf-8')) if b else None
        except Exception: j = None
        return kod, hd, j


def mesaj_cixar(j, ehtiyat='naməlum xəta'):
    if isinstance(j, dict):
        m = j.get('message') or (j.get('error') if isinstance(j.get('error'), (str, dict)) else None)
        if isinstance(m, dict): m = m.get('az') or m.get('en') or next(iter(m.values()), None)
        E = [str(e.get('message')) for e in (j.get('errors') or []) if isinstance(e, dict) and e.get('message')]
        if m and E: return f"{m} ({'; '.join(E)})"
        if m: return str(m)
    return ehtiyat


# ---------------------------------------------------------------- Birbank Biznes (Kapital Bank) B2B API
BIRBANK = {'test': 'https://pre-my.birbank.business', 'real': 'https://my.birbank.business'}


def _sade(x, d=0):
    """Cavabı jurnal/FACTS üçün qısaldır (iç-içə böyük obyektlər kəsilir)."""
    if isinstance(x, dict): return {k: _sade(v, d + 1) for k, v in list(x.items())[:40]} if d < 4 else '…'
    if isinstance(x, list): return [_sade(v, d + 1) for v in x[:50]] if d < 4 else '…'
    return x


def _ilk_siyahi(j):
    if isinstance(j, list): return j
    if isinstance(j, dict):
        for v in j.values():
            r = _ilk_siyahi(v)
            if r: return r
    return []


class Birbank:
    """Köçürmə yalnız YARADILIR — imzalamaq/təsdiqləmək istifadəçinin özü tərəfindən Birbank Biznesdə edilir."""

    def __init__(self, giris, log=print):
        self.g = giris; self.muhit = giris.get('muhit') or 'test'
        self.h = Http(BIRBANK[self.muhit]); self.log = log; self.token = None; self._hesab = None

    def _xeta(self, ne, kod, j, b=None):
        m = None
        if isinstance(j, dict):
            r = j.get('response') if isinstance(j.get('response'), dict) else {}
            m = r.get('message') or j.get('message') or j.get('error') or j.get('detail') or j.get('title')
            if isinstance(j.get('errors'), (list, dict)): m = f"{m or ''} {json.dumps(j['errors'], ensure_ascii=False)[:400]}".strip()
        if not m and b: m = b[:300]
        return Xeta(f"Birbank ({self.g.get('ad') or self.muhit}): {ne} alınmadı — {m or 'HTTP ' + str(kod)} [HTTP {kod}]")

    def giris(self):
        kod, hd, j = self.h.sorgu('POST', '/api/b2b/login', {'username': self.g['istifadeci'], 'password': self.g['sifre']})
        rd = (j or {}).get('responseData') if isinstance(j, dict) else None
        if kod >= 400 or not isinstance(rd, dict) or not rd.get('jwttoken'):
            if kod in (400, 401, 403): raise Xeta(f"Birbank ({self.g.get('ad') or self.muhit}): istifadəçi adı və ya şifrə qəbul olunmadı [HTTP {kod}]")
            raise self._xeta('giriş', kod, j)
        self.token = rd['jwttoken']
        u = rd.get('userInfo') or {}
        self.log(f"Birbank {self.muhit}: daxil olundu ({(u.get('chatData') or {}).get('clientData', {}).get('company') or u.get('name') or ''})")

    def _s(self, metod, yol, json_=None, ne='sorğu'):
        if not self.token: self.giris()
        for c in range(2):
            kod, hd, b = self.h.sorgu(metod, yol, json_, {'Authorization': 'Bearer ' + self.token}, xam=True)
            try: j = json.loads(b.decode('utf-8')) if b else None
            except Exception: j = None
            if kod == 401 and c == 0: self.giris(); continue
            if kod >= 400: raise self._xeta(ne, kod, j, b.decode('utf-8', 'replace') if b else None)
            return j
        raise self._xeta(ne, 401, None)

    def hesablar(self):
        if self._hesab is None:
            L = _ilk_siyahi(self._s('GET', '/b2b/accounts/portal/v1', ne='hesablar'))
            self._hesab = []
            for x in L:
                if not isinstance(x, dict): continue
                iban = next((str(v) for k, v in x.items() if 'iban' in k.lower() and v), '')
                val = ''
                for k, v in x.items():
                    if ('curr' in k.lower() or 'ccy' in k.lower() or 'valyut' in k.lower()) and v:
                        if isinstance(v, dict): v = v.get('code') or v.get('name') or v.get('alphaCode') or ''
                        val = str(v); break
                # rəqəmli kod və ya heç yoxdursa: Azərbaycan hesab nömrəsində valyuta kodu (IBAN-ın 16-18-ci simvolları)
                KOD = {'944': 'AZN', '840': 'USD', '978': 'EUR', '643': 'RUB', '826': 'GBP', '949': 'TRY'}
                if val in KOD: val = KOD[val]
                if not val and len(iban) == 28: val = KOD.get(iban[15:18], '')
                qal = next((v for k, v in x.items() if 'balance' in k.lower() and isinstance(v, (int, float))), None)
                self._hesab.append({'iban': iban.replace(' ', '').upper(), 'valyuta': val, 'qaliq': qal, 'xam': _sade(x)})
        return self._hesab

    def bank_id(self, iban):
        j = self._s('GET', '/b2b/dictionaries/portal/v1/banks?iban=' + urllib.parse.quote(iban), ne='alanın bankı')
        L = (j or {}).get('banks') if isinstance(j, dict) else _ilk_siyahi(j)
        if not L: raise Xeta(f'Birbank: {iban} IBAN-ına görə bank tapılmadı — IBAN-ı yoxlayın')
        return L[0]['id']

    def kocurme(self, transfer_no, payer_iban, mebleg, teyinat, alan, budce_kod=None, budce_sev=None):
        # alanın hesabı da Kapital Bankdadırsa (IBAN-da AIIB) — bankdaxili köçürmə, digər banklara — ölkədaxili
        if not budce_kod and str(alan['iban']).upper()[4:8] == 'AIIB':
            body = {'transferNo': transfer_no, 'payer': {'iban': payer_iban}, 'amount': round(float(mebleg), 2), 'description': teyinat[:140], 'payee': {'iban': alan['iban']}}
            return self._s('POST', '/b2b/transfers/portal/v1/national-currency/internal', body, ne='bankdaxili köçürmə') or {}
        body = {'transferNo': transfer_no, 'payer': {'iban': payer_iban}, 'amount': round(float(mebleg), 2), 'description': teyinat[:140],
                'payee': {'bank': {'id': self.bank_id(alan['iban'])}, 'iban': alan['iban'], 'name': alan['ad'][:100], 'tin': alan['voen']}}
        if budce_kod: body['budgetCode'] = budce_kod
        if budce_sev: body['budgetLevel'] = budce_sev
        return self._s('POST', '/b2b/transfers/portal/v1/national-currency/inland', body, ne='köçürmə') or {}

    def edv(self, ana_no, mebleg, teyinat=None):
        body = {'parentTransferNo': ana_no, 'amount': round(float(mebleg), 2)}
        if teyinat: body['purpose'] = teyinat[:140]
        return self._s('POST', '/b2b/transfers/portal/v1/vat', body, ne='ƏDV köçürməsi') or {}

    def status(self, tid):
        return self._s('GET', f'/b2b/transfers/portal/v1/{tid}', ne='köçürmə statusu')



class StompSockJS:
    """Birbank veb-kabinetinin bildiriş kanalı (SockJS + STOMP, /user/queue/message).
    İmza prosesi balans çatmayanda "davam edilsin?" sualını, nəticəni (COMPLETED / ERROR) bu kanalla göndərir."""

    def __init__(self, host, yol, token, cihaz, log=print):
        import socket, ssl, base64, os as _os, random, string, threading, queue
        self.log = log; self.q = queue.Queue(); self.acik = True
        srv = '%03d' % random.randint(0, 999); ses = ''.join(random.choice(string.ascii_lowercase + string.digits) for _ in range(8))
        kok = socket.create_connection((host, 443), timeout=20)
        self.s = ssl.create_default_context().wrap_socket(kok, server_hostname=host)
        key = base64.b64encode(_os.urandom(16)).decode()
        req = (f'GET {yol}/{srv}/{ses}/websocket HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
               f'Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\nOrigin: https://{host}\r\nUser-Agent: {UA}\r\n'
               f'Cookie: Authorization=Bearer%20{token}\r\nAuthorization: Bearer {token}\r\nX-Device-ID: {cihaz}\r\n\r\n')
        self.s.sendall(req.encode())
        bas = b''
        while b'\r\n\r\n' not in bas:
            c = self.s.recv(4096)
            if not c: raise Xeta('Birbank bildiriş kanalı açılmadı')
            bas += c
        h, self.buf = bas.split(b'\r\n\r\n', 1)
        if b' 101 ' not in h.split(b'\r\n')[0]: raise Xeta('Birbank bildiriş kanalı açılmadı: ' + h.split(b'\r\n')[0].decode(errors='ignore'))
        self.s.settimeout(None)
        threading.Thread(target=self._oxu, daemon=True).start()
        self.bagli = threading.Event()
        self._stomp('CONNECT', {'accept-version': '1.2,1.1,1.0', 'heart-beat': '0,0'})

    def _cerceve(self, op, data):
        import os as _os, struct
        m = _os.urandom(4); n = len(data)
        h = bytes([0x80 | op]) + (bytes([0x80 | n]) if n < 126 else (bytes([0x80 | 126]) + struct.pack('>H', n) if n < 65536 else bytes([0x80 | 127]) + struct.pack('>Q', n)))
        self.s.sendall(h + m + bytes(b ^ m[i % 4] for i, b in enumerate(data)))

    def _stomp(self, emr, bas, body=''):
        fr = emr + '\n' + ''.join(f'{k}:{v}\n' for k, v in bas.items()) + '\n' + body + '\x00'
        self._cerceve(1, json.dumps([fr]).encode())

    def _al(self, n):
        while len(self.buf) < n:
            c = self.s.recv(65536)
            if not c: raise EOFError
            self.buf += c
        d, self.buf = self.buf[:n], self.buf[n:]; return d

    def _oxu(self):
        import struct
        try:
            while self.acik:
                b1, b2 = self._al(2); op = b1 & 0x0F; n = b2 & 0x7F
                if n == 126: n = struct.unpack('>H', self._al(2))[0]
                elif n == 127: n = struct.unpack('>Q', self._al(8))[0]
                if b2 & 0x80: mk = self._al(4)
                d = self._al(n)
                if op == 8: break
                if op == 9: self._cerceve(10, d); continue
                if op != 1: continue
                t = d.decode('utf-8', 'ignore')
                if t[:1] == 'a':   # SockJS: a["STOMP frame", ...]
                    for fr in json.loads(t[1:]):
                        emr, _, qalan = fr.partition('\n'); bas, _, body = qalan.partition('\n\n')
                        if emr == 'CONNECTED':
                            self._stomp('SUBSCRIBE', {'id': 'sub-0', 'destination': '/user/queue/message'}); self.bagli.set()
                        elif emr == 'MESSAGE':
                            try: self.q.put(json.loads(body.rstrip('\x00')))
                            except Exception: pass
                        elif emr == 'ERROR': self.q.put({'status': 'ERROR', 'message': body.rstrip('\x00')[:200], 'stomp': True})
        except Exception: pass
        self.acik = False

    def bagla(self):
        self.acik = False
        try: self._cerceve(8, b''); self.s.close()
        except Exception: pass


class AbbWeb:
    """ABB Biznes (cb.abb-bank.az) — Asan İmza ilə giriş (PIN1 sahibkarda), yalnız çıxarış oxuyur."""
    BAZA = 'https://api-cb.abb-bank.az'

    def __init__(self, log=print):
        self.h = Http(self.BAZA, 90); self.log = log; self.token = None; self.vaxt = 0

    def canli(self): return bool(self.token) and time.time() - self.vaxt < 600

    def _bh(self):
        h = {'Origin': 'https://cb.abb-bank.az', 'Referer': 'https://cb.abb-bank.az/', 'Accept-Language': 'az',
             'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'}
        if self.token: h['Authorization'] = 'Bearer ' + self.token
        return h

    def _s(self, metod, yol, json_=None, ne='sorğu', xam=False):
        kod, hd, j = self.h.sorgu(metod, yol, json_, self._bh(), xam=xam)
        if kod == 401: self.token = None; raise Xeta('ABB: sessiya bitib — yenidən cəhd edin')
        if kod >= 400:
            if xam:
                try: j = json.loads(j.decode('utf-8'))
                except Exception: j = None
            raise Xeta(f"ABB: {ne} alınmadı — {mesaj_cixar(j, 'HTTP ' + str(kod))} [HTTP {kod}]", )
        return j

    def daxil_ol(self, tel, uid, voen, kod_bildir=None, dayan=None):
        n = re.sub(r'\D', '', str(tel or ''))
        if n.startswith('994'): n = n[3:]
        if n.startswith('0'): n = n[1:]
        kod, hd, j = self.h.sorgu('POST', '/auth/v1/auth/login/asanimza', {'phoneNumber': '+994' + n, 'asanId': str(uid).strip(), 'lang': 'AZ'}, self._bh())
        if kod >= 400 or not isinstance(j, dict) or not j.get('sid'): raise Xeta(f"ABB: Asan İmza ilə giriş başlamadı — {mesaj_cixar(j, 'HTTP ' + str(kod))}")
        sid = j['sid']
        if kod_bildir: kod_bildir(str(j.get('verificationCode') or ''))
        son = time.time() + 150; T = None
        while time.time() < son:
            if dayan and dayan(): raise Xeta('Tapşırıq ləğv edildi')
            time.sleep(2.5)
            kod, hd, j = self.h.sorgu('GET', '/auth/v1/auth/check-status/asanimza?sid=' + urllib.parse.quote(str(sid)), basliq=self._bh())
            if kod >= 400: raise Xeta(f"ABB: Asan İmza girişi təsdiqlənmədi — {mesaj_cixar(j, 'HTTP ' + str(kod))}")
            if isinstance(j, dict) and j.get('code') == 1 and j.get('accessToken'): T = j; break
            if isinstance(j, dict) and isinstance(j.get('code'), int) and j['code'] < 0: raise Xeta('ABB: Asan İmza girişi rədd edildi')
        if not T: raise Xeta('ABB: Asan İmza girişi vaxtında təsdiqlənmədi')
        self.token = T['accessToken']
        C = self._s('GET', '/user/v1/users/intermediate/companies', ne='şirkətlər') or []
        if isinstance(C, dict): C = _ilk_siyahi(C)
        v = re.sub(r'\D', '', str(voen or ''))
        c = next((x for x in C if isinstance(x, dict) and v and any(re.sub(r'\D', '', str(z)) == v for z in x.values() if isinstance(z, (str, int)))), None) or (C[0] if len(C) == 1 else None)
        if not c: raise Xeta(f'ABB: bu Asan İmzada {v} VÖEN-li şirkət tapılmadı')
        import platform
        q = urllib.parse.urlencode({'userAgent': self._bh()['User-Agent'], 'deviceModel': 'Windows', 'deviceType': '', 'deviceModelId': '', 'osVersion': 'Windows ' + platform.release(),
                                    'browserVersion': '131.0', 'browserLanguage': 'az', 'sessionCookies': '', 'octopusId': ''})
        j = self._s('GET', f"/auth/v1/auth/token/intermediate/{urllib.parse.quote(str(c.get('cif')))}?{q}", ne='şirkətə giriş')
        if isinstance(j, dict) and j.get('accessToken'): self.token = j['accessToken']
        self.vaxt = time.time(); self.log(f"ABB: daxil olundu ({c.get('name') or v})")

    def hesablar(self):
        j = self._s('GET', '/account/v1/accounts', ne='hesablar')
        return [x for x in (j if isinstance(j, list) else _ilk_siyahi(j)) if isinstance(x, dict)]

    def _siyahi(self):
        j = self._s('GET', '/statement/v1/statement', ne='çıxarışlar')
        return [x for x in (j if isinstance(j, list) else _ilk_siyahi(j)) if isinstance(x, dict)]

    def cixaris(self, hesab, a, b, dayan=None):
        """hesab: accountNo. Excel çıxarış yaradır, hazır olanda endirir. Qaytarır: bytes."""
        tap = lambda: next((x for x in self._siyahi() if str(x.get('accountNumber')) == hesab and str(x.get('startedAt'))[:10] == a and str(x.get('finishedAt'))[:10] == b
                            and str(x.get('fileType')).upper() == 'EXCEL'), None)
        kod, hd, j = self.h.sorgu('POST', '/statement/v1/statement/generate', {'account': hesab, 'startedAt': a, 'finishedAt': b, 'type': 'EXCEL', 'statementType': 'STATEMENT'}, self._bh())
        if kod == 401: self.token = None; raise Xeta('ABB: sessiya bitib — yenidən cəhd edin')
        if kod >= 400 and 'ALREADY_EXIST' not in json.dumps(j or {}):
            m = mesaj_cixar(j, 'HTTP ' + str(kod))
            if 'DATE_RANGE' in json.dumps(j or {}): m = 'dövr bank üçün çox uzundur — qısa dövr seçin'
            raise Xeta(f'ABB: çıxarış yaradılmadı — {m}')
        son = time.time() + 180; x = None
        while time.time() < son:
            if dayan and dayan(): raise Xeta('Tapşırıq ləğv edildi')
            x = tap()
            if x and str(x.get('status')).upper() == 'SUCCESS': break
            if x and str(x.get('status')).upper() in ('FAILED', 'ERROR'): raise Xeta('ABB: bank çıxarışı hazırlaya bilmədi')
            time.sleep(4)
        if not x or str(x.get('status')).upper() != 'SUCCESS': raise Xeta('ABB: çıxarış vaxtında hazır olmadı')
        b_ = self._s('GET', f"/statement/v1/statement/download/{x['id']}", ne='çıxarışın endirilməsi', xam=True)
        if not b_ or len(b_) < 200: raise Xeta('ABB: çıxarış faylı boşdur')
        return b_


class BirbankWeb:
    """Birbank Biznes veb-kabineti (Asan İmza ilə giriş). İmza gözləyən köçürmələri oxuyur və imzaya göndərir.
    Köməkçi imzalamır: girişi sahibkar telefonda PIN1 ilə, ödənişi PIN2 ilə özü təsdiqləyir."""

    def __init__(self, log=print, muhit='real'):
        self.h = Http(BIRBANK[muhit]); self.log = log; self.muhit = muhit; self.token = None; self.bitir = 0; self.voen = None
        import uuid; self.cihaz = str(uuid.uuid4())

    def canli(self): return bool(self.token) and time.time() < self.bitir - 60

    def _bh(self, tok=True):
        h = {'x-device-id': self.cihaz, 'Accept-Language': 'az-AZ'}
        if tok and self.token: h['Authorization'] = 'Bearer ' + self.token
        return h

    def daxil_ol(self, tel, uid, voen, kod_bildir=None, dayan=None):
        n = re.sub(r'\D', '', str(tel or ''))
        if n.startswith('994'): n = n[3:]
        if n.startswith('0'): n = n[1:]
        kod, hd, j = self.h.sorgu('POST', '/w/auth/asan', {'username': n, 'password': str(uid).strip()}, self._bh(False))
        if kod >= 400 or not isinstance(j, dict) or not j.get('code'): raise Xeta(f"Birbank: Asan İmza ilə giriş başlamadı — {mesaj_cixar(j, 'HTTP ' + str(kod))}")
        k = j['code']
        if kod_bildir: kod_bildir(j.get('verificationCode') or '')
        son = time.time() + 150; S = None
        while time.time() < son:
            if dayan and dayan(): raise Xeta('Tapşırıq ləğv edildi')
            time.sleep(3)
            kod, hd, j = self.h.sorgu('GET', '/w/auth/asan/status?code=' + urllib.parse.quote(k), basliq=self._bh(False))
            if kod == 204: continue
            if kod >= 400: raise Xeta(f"Birbank: Asan İmza girişi təsdiqlənmədi — {mesaj_cixar(j, 'HTTP ' + str(kod))}")
            S = (j or {}).get('certificates') or []; break
        if S is None: raise Xeta('Birbank: Asan İmza girişi vaxtında təsdiqlənmədi')
        v = re.sub(r'\D', '', str(voen or ''))
        c = next((x for x in S if re.sub(r'\D', '', str(x.get('tin') or '')) == v), None) or (S[0] if len(S) == 1 else None)
        if not c: raise Xeta(f'Birbank: bu Asan İmzada {v} VÖEN-li şirkət yoxdur')
        kod, hd, j = self.h.sorgu('POST', '/w/auth/asan/verify?id=' + urllib.parse.quote(str(c['id'])), {'code': k}, self._bh(False))
        if kod >= 400 or not isinstance(j, dict) or not j.get('accessToken'): raise Xeta(f"Birbank: giriş tamamlanmadı — {mesaj_cixar(j, 'HTTP ' + str(kod))}")
        self.token = j['accessToken']; self.bitir = time.time() + float(j.get('expiresIn') or 900); self.voen = v
        self.log(f"Birbank veb-kabinet: daxil olundu ({c.get('organizationName') or v})")

    def _s(self, metod, yol, json_=None, ne='sorğu'):
        kod, hd, j = self.h.sorgu(metod, yol, json_, self._bh())
        if kod == 401: self.token = None; raise Xeta('Birbank: sessiya bitib — yenidən cəhd edin (Asan İmza ilə giriş təkrarlanacaq)')
        if kod >= 400: raise Xeta(f"Birbank: {ne} alınmadı — {mesaj_cixar(j, 'HTTP ' + str(kod))} [HTTP {kod}]")
        return j

    def gozleyenler(self):
        """Birbank Biznesdə imza gözləyən köçürmələr (əl ilə yaradılanlar da)."""
        L = []
        for sehife in range(5):
            j = self._s('GET', f'/w/transfers/waiting-for-sign?size=50&page={sehife}&sort=createdDate%2Cdesc', ne='imza gözləyən köçürmələr')
            l = _ilk_siyahi(j)
            L += [x for x in l if isinstance(x, dict)]
            if len(l) < 50: break
        return L

    @staticmethod
    def _deyer_var(x, deyer):
        """Köçürmə qeydinin hər hansı sahəsində dəqiq bu dəyər var? (sənəd nömrəsi)"""
        if isinstance(x, dict): return any(BirbankWeb._deyer_var(v, deyer) for v in x.values())
        if isinstance(x, list): return any(BirbankWeb._deyer_var(v, deyer) for v in x)
        return str(x).strip() == deyer

    @staticmethod
    def _uygun(x, voen, iban, mebleg):
        """Köçürmə qeydində alanın VÖEN-i / IBAN-ı və məbləğ var?"""
        t = json.dumps(x, ensure_ascii=False).upper()
        if not ((voen and voen in t) or (iban and iban in t.replace(' ', ''))): return False
        def say(o):
            if isinstance(o, dict): return [z for v in o.values() for z in say(v)]
            if isinstance(o, list): return [z for v in o for z in say(v)]
            try: return [float(str(o).replace(',', '.'))] if isinstance(o, (int, float, str)) and str(o).replace('.', '', 1).replace(',', '', 1).isdigit() else []
            except Exception: return []
        return any(abs(v - mebleg) < 0.015 for v in say(x))

    def imzaya_gonder(self, ids):
        """Köçürmələri Asan İmza ilə imzaya göndərir: sahibkarın telefonuna PIN2 sorğusu gedir.
        Köməkçi imzalamır — ödəniş yalnız sahibkar telefonda PIN2-ni təsdiqləyəndə gedir, təsdiqləməsə getmir."""
        return self._s('POST', '/w/bpmn/transfers/sign', {'signType': 'ASAN', 'transferIds': [int(i) for i in ids]}, ne='imzaya göndərmə') or {}

    def davam(self, uuid, davam=True):
        return self._s('POST', '/w/bpmn/transfers/continue', {'uuid': uuid, 'continueProcess': bool(davam)}, ne='imzanın davamı')

    # ---- Milli valyutada köçürmə (veb-kabinetin "Köçürmə yarat" forması ilə eyni sorğu) — İMZASIZ yaradılır
    def banklar(self, iban):
        j = self._s('GET', '/w/dictionary/banks?iban=' + urllib.parse.quote(iban), ne='alanın bankı') or {}
        return [x for x in (j.get('banks') or []) if isinstance(x, dict) and not x.get('blackListed')]

    def kocurme_tarixce(self, n=200):
        """Əvvəlki köçürmələr (alanın IBAN-ı, adı, VÖEN-i) — kontragentlərin hesab siyahısı üçün."""
        R = []
        for sehife in range(max(1, n // 50)):
            j = self._s('GET', f'/w/transfers/individuals?size=50&page={sehife}&sort=createdDate%2Cdesc', ne='köçürmə tarixçəsi') or {}
            L = [x for x in (j.get('content') or []) if isinstance(x, dict)]
            R += L
            if len(L) < 50: break
        return R

    def kocurme_detal(self, tid):
        return self._s('GET', f'/w/transfers/{int(tid)}', ne='köçürmə') or {}

    def kocurme_yarat(self, payer_iban, alan, mebleg, teyinat, edv=0, edv_teyinat=None, bank_kod=None):
        """POST bpmn/transfers/national-currency/{inland|internal}. Qaytarır: (processKey, transferNo). Nəticə bildiriş kanalı ilə gəlir."""
        payer_iban = payer_iban.replace(' ', '').upper(); iban = str(alan['iban']).replace(' ', '').upper()
        daxili = iban[4:8] == payer_iban[4:8]
        bank = None
        if not daxili:
            B = self.banklar(iban)
            if not B: raise Xeta(f'{iban}: bank tapılmadı')
            bank = next((x for x in B if bank_kod and str(x.get('bankCode')) == str(bank_kod)), None) or (B[0] if len(B) == 1 else None) \
                or next((x for x in B if not re.search(r'fil|şöb|sob|ş$|ofis|office|branch', str(x.get('name') or ''), re.I)), None) or B[0]
        no = 'MV' + str((self._s('GET', '/w/transfers/next-transfer-no', ne='köçürmə nömrəsi') or {}).get('transferNo') or '')
        if len(no) < 4: raise Xeta('Köçürmə nömrəsi alınmadı')
        mebleg = round(float(mebleg), 2); edv = round(float(edv or 0), 2)
        q_ = {'type': 'INLAND', 'amount': mebleg, 'payerIban': payer_iban, 'payeeIban': iban, 'payeeBankCode': (bank or {}).get('bankCode') or '', 'budget': 'false', 'urgent': 'false'}
        try: meta = self._s('GET', '/w/bpmn/transfers/metadata?' + urllib.parse.urlencode(q_), ne='komissiya') or {}
        except Xeta: meta = {}
        body = {'transferNo': no, 'payer': {'iban': payer_iban, 'account': None, 'currency': 'AZN', 'maskedPan': None},
                'payee': {'iban': iban, 'account': None, 'currency': None, 'maskedPan': None, 'name': alan.get('ad') or '', 'tin': alan.get('voen') or '',
                          'email': None, 'phone': None, 'address': None,
                          **({'bank': {'id': bank.get('id'), 'name': bank.get('name'), 'code': bank.get('bankCode'), 'label': f"{bank.get('bankCode')} - {bank.get('name')}"}} if bank else {})},
                'amount': f'{mebleg:.2f}', 'chargeAmount': float(meta.get('chargeAmount') or 0), 'coin': None, 'description': teyinat[:190],
                'descriptionLength': int(meta.get('descriptionLength') or 190), 'files': [], 'self': False, 'urgent': False,
                'budgetCode': None, 'budgetLevel': None, 'transferPurpose': None,
                'vat': {'selected': True, 'iban': payer_iban, 'amount': edv, 'payeeName': alan.get('ad') or '', 'description': (edv_teyinat or ('EDV odenisi ' + teyinat))[:130], 'descriptionLength': 130} if edv > 0 else None}
        r = self._s('POST', '/w/bpmn/transfers/national-currency/' + ('internal' if daxili else 'inland'), body, ne='köçürmənin yaradılması') or {}
        return str(r.get('processKey') or ''), no

    def kocurme_davam(self, uuid, davam=True):
        try: return self._s('POST', '/w/bpmn/transfers/national-currency/continue', {'uuid': uuid, 'continueProcess': bool(davam)}, ne='köçürmənin davamı')
        except Xeta: return self.davam(uuid, davam)

    def kanal(self):
        try:
            k = StompSockJS('my.birbank.business' if self.muhit == 'real' else 'pre-my.birbank.business', '/w/ws/notification', self.token, self.cihaz, self.log)
            if not k.bagli.wait(15): k.bagla(); return None
            return k
        except Exception as e:
            self.log(f'Birbank bildiriş kanalı: {e}'); return None

    def gozleyen_varmi(self, ids):
        """Köçürmələr hələ imza gözləyirmi (imzalanıbsa / rədd edilibsə siyahıdan çıxır)."""
        L = self.gozleyenler(); var = {str(x.get('id') or x.get('transferId')) for x in L}
        return {str(i): str(i) in var for i in ids}


    # ---- Dövlət xidmətləri ödənişi (HÖP, bankın daxili "Dövlət Vergi Xidməti" xidməti) — büdcə ödənişləri
    GPP_XIDMET = {'id': 363, 'ad': 'Dövlət Vergi Xidməti', 'kateqoriya': 'Dövlət'}

    def _gpp(self, yol, body, ne):
        return self._s('POST', '/w/gpp/paylogic/' + yol, body, ne=ne) or {}

    def budce_yarat(self, voen, iban, kod, mebleg, xerite=None, log=None):
        """Bankın HÖP xidmətində bir büdcə ödənişi yaradır (imzasız). Qaytarır: bankın cavabı (id, transferNo, chargeAmount…).
        kod — büdcə təsnifat kodu (məs. 121111). Ödəniş növü bankın siyahısında bu kodu saxlayan bölmədən tapılır."""
        kod = str(kod).strip(); iban = iban.replace(' ', '').upper(); xerite = xerite if xerite is not None else {}
        X = self.GPP_XIDMET
        s = self._gpp('start', {'locale': 'az-AZ', 'service': str(X['id']), 'validate': True}, 'HÖP ödənişinin başlanması'); S = s.get('session')
        if not S: raise Xeta('Birbank: HÖP ödənişi başlamadı')
        addim = [{'id1': {'title': 'VÖEN', 'value': voen}}]
        r = self._gpp('action', {'action': 'next', 'session': S, 'fieldRequests': [{'code': 'id1', 'value': voen}]}, 'VÖEN-in yoxlanışı')
        F = (r.get('fields') or [{}])[0]
        if F.get('code') != 'select-pre-paid-type': raise Xeta(f"Birbank: {voen} VÖEN-i üzrə ödəniş növləri gəlmədi — {r.get('title') or r.get('code')}")
        novler = [v['value'] for v in F.get('values') or []]
        sira = ([xerite[kod]] if xerite.get(kod) in novler else []) + [n for n in novler if n != xerite.get(kod)]
        secim = None
        for nov in sira:
            r2_ = self._gpp('action', {'action': 'next', 'session': S, 'fieldRequests': [{'code': 'select-pre-paid-type', 'value': nov}]}, 'ödəniş növü')
            F2 = next((f for f in r2_.get('fields') or [] if f.get('code') == 'select-pre-paid'), None)
            v = next((x['value'] for x in (F2 or {}).get('values') or [] if str(x.get('value') or '').startswith(kod)), None)
            if v: secim = (nov, v, F.get('title') or 'Ödəniş növü', F2.get('title') or 'Təyinat'); break
            self._gpp('action', {'action': 'prev', 'session': S, 'fieldRequests': None}, 'geri')
        if not secim: raise Xeta(f'Birbank: {kod} kodu bankın HÖP siyahısında tapılmadı')
        xerite[kod] = secim[0]
        addim += [{'select-pre-paid-type': {'title': secim[2], 'value': secim[0]}}, {'select-pre-paid': {'title': secim[3], 'value': secim[1]}}]
        r = self._gpp('action', {'action': 'next', 'session': S, 'fieldRequests': [{'code': 'select-pre-paid', 'value': secim[1]}]}, 'təyinat')
        if (r.get('action') or {}).get('current') != 'SHOW_PAYMENT_ITEM': raise Xeta(f"Birbank: {kod} — ödəniş məlumatı gəlmədi ({r.get('title') or r.get('code')})")
        v = self._gpp('validate', {'action': 'next', 'session': S, 'totalPurchaseSum': round(float(mebleg), 2), 'source': {'code': 'CURRENT_ACCOUNT', 'params': [{'code': 'IBAN', 'value': iban}]}}, 'məbləğin yoxlanışı')
        if v.get('code') != 'SUCCESS_FINAL': raise Xeta(f"Birbank: {kod} — {v.get('title') or v.get('message') or v.get('code')}")
        due = (v.get('payment') or {}).get('totalDueAmount') or {}
        ad = (((v.get('customer') or {}).get('info') or [{}])[0]).get('value') or ''
        no = self._s('GET', '/w/transfers/next-transfer-no', ne='köçürmə nömrəsi')
        if isinstance(no, dict): no = no.get('transferNo') or no.get('number') or next(iter(no.values()), None)
        sahe = [{'title': d['title'], 'name': k, 'value': d['value'], 'sequence': i + 1} for i, a in enumerate(addim) for k, d in a.items()]
        t = self._s('POST', '/w/gpp/transfer', {'transferNo': no, 'amount': round(float(mebleg), 2), 'chargeAmount': float(due.get('feeSum') or 0),
            'payer': {'sourceCode': 'CURRENT_ACCOUNT', 'iban': iban, 'accountNumber': iban[8:], 'cardUuid': None, 'customerName': ad},
            'gppExtra': {'categoryName': X['kateqoriya'], 'serviceName': X['ad'], 'serviceId': X['id']}, 'fields': sahe}, ne='ödənişin yaradılması') or {}
        t['_nov'], t['_teyinat'] = secim[0], secim[1]
        return t

    def hesablar(self):
        j = self._s('GET', '/w/accounts?fetchBranchName=true', ne='hesablar') or {}
        return [x for x in (j.get('accounts') if isinstance(j, dict) else j) or [] if isinstance(x, dict)]

    def cixaris(self, iban, a, b, dayan=None):
        """Hesabın çıxarışı (a, b — YYYY-MM-DD): hər əməliyyat qarşı tərəfin adı, VÖEN-i və IBAN-ı ilə. 7 günlük hissələrlə oxunur."""
        acc = iban[8:]; R = []; ilkin = None
        d = datetime.date.fromisoformat(a); son = datetime.date.fromisoformat(b)
        while d <= son:
            if dayan and dayan(): raise Xeta('Ləğv edildi')
            ay_son = min(son, d + datetime.timedelta(days=6))   # bank bir sorğuda ən çox 10 günü verir
            q = f'accountNo={acc}&dateFrom={d.isoformat()}&dateTo={ay_son.isoformat()}&type=ALL'
            st = (self._s('GET', '/w/accounts/statements?' + q, ne='çıxarış') or {}).get('accountStatements') or []
            cd = self._s('GET', '/w/accounts/statements/credit-debit?' + q, ne='çıxarışın qarşı tərəfləri') or {}
            K = {}
            for x in (cd.get('debitStatements') or []) + (cd.get('creditStatements') or []):
                r0 = str(x.get('trnRefNo') or '').split('/')[0].strip()
                try: am = round(float(x.get('fcyAmount') or x.get('lcyAmount') or 0), 2)
                except Exception: am = 0
                K.setdefault((r0, am), []).append(x); K.setdefault((r0, None), []).append(x)
            for x in st:
                ref = str(x.get('trnRefNo') or '').strip(); m = float(x.get('fcyAmount') or x.get('lcyAmount') or 0); r0 = ref.split('/')[0].strip()
                lst = K.get((r0, round(m, 2))) or K.get((r0, None)) or []
                y = lst.pop(0) if lst else {}
                mx = m < 0 or x.get('drcrInd') == 'D'
                ad = (y.get('beneficiaryName') if mx else y.get('payrollName')) or ''
                voen = (y.get('receiverTaxId') if mx else y.get('payrollTaxId')) or ''
                eiban = (y.get('contrPayingIban') if mx else y.get('contrReceiverIban')) or ''
                bal = x.get('fcyBalance') or x.get('lcyBalance')
                if ilkin is None and bal is not None:
                    try: ilkin = round(float(bal) - m, 2)
                    except Exception: pass
                R.append({'tarix': x.get('trnDt'), 'sened': ref, 'mebleg': m if not mx else -abs(m), 'ad': ad, 'voen': re.sub(r'\D', '', str(voen)), 'eiban': eiban,
                          'teyinat': x.get('purpose') or '', 'balans': bal, 'valyuta': x.get('acCcy')})
            d = ay_son + datetime.timedelta(days=1)
        return {'iban': iban, 'ilkin': ilkin, 'setirler': R}

    def gpp_siyahi(self, n=100):
        j = self._s('GET', f'/w/gpp/transfer?sort=id%2Cdesc&size={n}', ne='HÖP ödənişləri')
        return [x for x in _ilk_siyahi(j) if isinstance(x, dict)]

    def gpp_imza_info(self, ids):
        """HÖP ödənişlərini Asan İmza ilə imzaya hazırlayır: yoxlama kodu qaytarır. İmzanı sahibkar telefonda PIN2 ilə verir."""
        return self._s('POST', '/w/gpp/sign/asan/info', {'ids': [int(i) for i in ids]}, ne='imzaya hazırlıq') or {}

    def gpp_imza(self, ids, tid):
        """Sahibkarın telefonuna PIN2 sorğusu gedir; o təsdiqləyənə (və ya rədd edənə) qədər gözləyir."""
        return self._s('POST', '/w/gpp/sign/asan', {'ids': [int(i) for i in ids], 'transactionId': str(tid)}, ne='imza')

    # ---- Əmək haqqı layihəsi (kartlara mədaxil): bankın öz Excel faylı ilə paket yaradılır, imzanı sahibkar verir
    def _multipart(self, yol, sahe, fayllar, ne):
        sinir = '----FACTS' + os.urandom(8).hex(); g = b''
        for ad, v in sahe.items():
            g += f'--{sinir}\r\nContent-Disposition: form-data; name="{ad}"\r\n\r\n'.encode() + str(v).encode('utf-8') + b'\r\n'
        for ad, (fad, b, tip) in fayllar.items():
            g += f'--{sinir}\r\nContent-Disposition: form-data; name="{ad}"; filename="{fad}"\r\nContent-Type: {tip}\r\n\r\n'.encode('utf-8') + b + b'\r\n'
        g += f'--{sinir}--\r\n'.encode()
        h = {'User-Agent': UA, 'Accept': 'application/json, text/plain, */*', 'Content-Type': f'multipart/form-data; boundary={sinir}', **self._bh()}
        try:
            r = self.h.op.open(urllib.request.Request(self.h.baza + yol, data=g, headers=h, method='POST'), timeout=120); kod = r.status; b = r.read()
        except urllib.error.HTTPError as e: kod = e.code; b = e.read()
        except (urllib.error.URLError, OSError) as e: raise Xeta(f'İnternet bağlantısı alınmadı: {e}')
        try: j = json.loads(b.decode('utf-8')) if b else None
        except Exception: j = None
        if kod == 401: self.token = None; raise Xeta('Birbank: sessiya bitib — yenidən cəhd edin')
        if kod >= 400:
            x = (j or {}).get('errors') if isinstance(j, dict) else None
            raise Xeta(f"Birbank: {ne} alınmadı — {mesaj_cixar(j, 'HTTP ' + str(kod))}" + (f' ({x})' if x else '') + f' [HTTP {kod}]')
        return j

    def maas_paketleri(self):
        return [x for x in _ilk_siyahi(self._s('GET', '/w/salary/cards/auth?batchType=1&page=0&size=50', ne='imza gözləyən əmək haqqı paketləri')) if isinstance(x, dict)]

    def maas_yarat(self, iban, fayl, cem, teyinat='1'):
        """Kartlara mədaxil paketi (imzasız). fayl — bankın formatında xlsx (Hesab nömrəsi · Soyad, Ad, Ata Adı · Məbləğ)."""
        iban = iban.replace(' ', '').upper(); cem = round(float(cem), 2)
        O = [o for o in (self._s('GET', '/w/salary/cards/customer-organizations', ne='təşkilat kodu') or []) if isinstance(o, dict)]
        if not O: raise Xeta('Birbank: əmək haqqı layihəsi üzrə təşkilat kodu yoxdur')
        org = next((o for o in O if o.get('main') == 'Y'), O[0])
        no = self._s('GET', '/w/salary/cards/common/document-number', ne='sənəd nömrəsi')
        ad = 'KM' + str(no if not isinstance(no, dict) else next(iter(no.values()), ''))
        kom = self._s('GET', f'/w/salary/batch-charge-amount?amount={cem}&account={urllib.parse.quote(iban)}&purpose={teyinat}', ne='komissiya') or {}
        dto = {'purpose': str(teyinat), 'accountNo': iban, 'salaryName': ad, 'companyCode': org.get('orgCode'), 'amount': cem, 'commission': float(kom.get('chargeAmount') or 0)}
        evvel = {x.get('batchId') for x in self.maas_paketleri()}
        self._multipart('/w/salary/cards/income-by-file', {'incomeFileRequestDto': json.dumps(dto, ensure_ascii=False)},
                        {'salaryFileName': ('emek_haqqi.xlsx', fayl, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}, 'əmək haqqı paketi')
        for _ in range(6):
            yeni = [x for x in self.maas_paketleri() if x.get('batchId') not in evvel]
            p = next((x for x in yeni if x.get('custBatchNo') == ad), yeni[0] if yeni else None)
            if p: return {**p, 'commission': dto['commission']}
            time.sleep(2)
        return {'custBatchNo': ad, 'fullAmount': cem, 'commission': dto['commission']}

    def maas_imza(self, ids):
        """Sahibkarın telefonuna PIN2 sorğusu. Qaytarır: bankın cavab kodu (SUCCESS / NOT_ENOUGH_BALANCE / …)."""
        ids = [int(i) for i in ids]
        j = self._s('POST', '/w/salary/cards/batch-sign-info', {'operationIdList': ids, 'isCardIncome': True}, ne='imzaya hazırlıq') or {}
        c = (j.get('response') or {})
        if c.get('code') not in (None, 'SUCCESS'): raise Xeta(f"Birbank: {c.get('message') or c.get('code')}" + (' — balansda kifayət qədər məbləğ yoxdur' if c.get('code') == 'NOT_ENOUGH_BALANCE' else ''))
        return j

    def gpp_sil(self, i):
        return self._s('DELETE', f'/w/gpp/transfer/{int(i)}', ne='ödənişin silinməsi')

    def maas_sil(self, i):
        return self._s('DELETE', f'/w/salary/delete?batchId={int(i)}', ne='paketin silinməsi')

    def maas_imza_tesdiq(self, ids, tid):
        return self._s('POST', '/w/salary/cards/asan-auth', {'operationIdList': [int(i) for i in ids], 'transactionId': tid}, ne='imza')


# ---------------------------------------------------------------- e-taxes
GOMRUK_API = 'https://c2b-fbusiness.customs.gov.az/api'


def _acil(j):
    """c2b-fbusiness cavabları çox vaxt {data: …} içində gəlir."""
    return j['data'] if isinstance(j, dict) and isinstance(j.get('data'), (dict, list)) else j


class _Forma(html.parser.HTMLParser):
    """ASP.NET səhifəsi: gizli sahələr, seçimlər və GB cədvəlinin sətirləri."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.saheler = {}; self.setirler = []; self.sehifeler = set(); self._cdv = 0; self._tr = None; self._td = None; self._sel = None
    def handle_starttag(self, tag, a):
        a = dict(a)
        if tag == 'input' and a.get('name') and a.get('type', 'text') in ('hidden', 'text'): self.saheler[a['name']] = a.get('value') or ''
        if tag == 'input' and a.get('name') and a.get('type') in ('checkbox', 'radio') and 'checked' in a: self.saheler[a['name']] = a.get('value') or 'on'
        if tag == 'select': self._sel = a.get('name')
        if tag == 'a' and 'Page$' in (a.get('href') or ''): self.sehifeler.update(re.findall(r'Page\$(\d+|Last|Next)', html.unescape(a['href'])))
        if tag == 'option' and self._sel and 'selected' in a: self.saheler[self._sel] = a.get('value') or ''
        if tag == 'table' and 'gvCCDMain' in (a.get('id') or ''): self._cdv = 1
        elif tag == 'table' and self._cdv: self._cdv += 1
        if self._cdv == 1 and tag == 'tr': self._tr = {'h': [], 'img': None}
        if self._tr is not None and tag == 'td' and self._cdv == 1: self._td = []
        if tag == 'br' and self._td is not None: self._td.append(' ')
        if self._tr is not None and tag == 'input' and a.get('type') == 'image' and 'ImageButton2' in (a.get('name') or ''): self._tr['img'] = a['name']
    def handle_endtag(self, tag):
        if tag == 'select': self._sel = None
        if tag == 'td' and self._td is not None and self._cdv == 1: self._tr['h'].append(' '.join(''.join(self._td).split())); self._td = None
        if tag == 'tr' and self._tr is not None and self._cdv == 1:
            if self._tr['img']: self.setirler.append(self._tr)
            self._tr = None
        if tag == 'table' and self._cdv: self._cdv -= 1
    def handle_data(self, d):
        if self._td is not None: self._td.append(d)


class Gomruk:
    """e.customs.gov.az: Asan İmza ilə giriş → GB siyahısı (egbtrader2) → hər bəyannamənin imzalı ADOC faylı (içində PDF-lər)."""
    def __init__(self, log=print):
        self.h = Http(GOMRUK_API, zaman=90); self.log = log; self.token = None; self.gb = None; self.voen = None; self._sr = False

    def _bh(self, t=None):
        h = {'Origin': 'https://e.customs.gov.az', 'Referer': 'https://e.customs.gov.az/', 'requestSource': 'ECustoms', 'lang': 'az'}
        if t or self.token: h['Authorization'] = 'Bearer ' + (t or self.token)
        return h

    def daxil_ol(self, tel, uid, voen, kod_bildir=None, dayan=None):
        nomre = tel_duzelt(tel)
        for n in (nomre, nomre.lstrip('+'), nomre[4:]):   # saytın gözlədiyi format dəqiq bilinmir — üç variant
            kod, hd, j = self.h.sorgu('POST', '/v1/asan-sign/authenticate', {'phoneNumber': n, 'userId': str(uid).strip()}, self._bh(''))
            d = _acil(j) or {}
            if kod < 400 and isinstance(d, dict) and d.get('transactionId'): break
        else: raise Xeta('Gömrük: Asan İmza girişi başlamadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
        tid = d['transactionId']; vk = str(d.get('verificationCode') or '')
        if kod_bildir: kod_bildir(vk)
        self.log(f'Gömrük: Asan İmza sorğusu göndərildi, yoxlama kodu: {vk}')
        son = time.time() + 150; q = urllib.parse.quote(str(tid)); S = None; sonst = ''
        while True:
            if dayan and dayan(): raise Xeta('Tapşırıq ləğv edildi')
            if time.time() > son: raise Xeta(f'Gömrük: telefonda təsdiq gözlənildi, amma giriş tamamlanmadı (2,5 dəq). Saytın son cavabı: {sonst[:200]}')
            kod, hd, j = self.h.sorgu('GET', f'/v1/asan-sign/authentication-status?transactionId={q}', basliq=self._bh(''))
            st = _acil(j); sonst = f'HTTP {kod} ' + json.dumps(j, ensure_ascii=False)[:300]
            ss = json.dumps(st, ensure_ascii=False).lower() if st is not None else ''
            # sayt: "OUTSTANDING_TRANSACTION" — gözlənilir, "USER_AUTHENTICATED" — təsdiqləndi, qalanları — xəta
            if isinstance(st, dict) and st.get('status') and str(st['status']).upper() not in ('OUTSTANDING_TRANSACTION', 'USER_AUTHENTICATED'): raise Xeta(f"Gömrük: Asan İmza təsdiqlənmədi ({st['status']})")
            if kod >= 400 and kod not in (404, 425): self.log(f'Gömrük: status sorğusu HTTP {kod}: {sonst[:200]}')
            ok = st is True or (isinstance(st, dict) and (st.get('successful') or st.get('success') or st.get('isSuccess') or st.get('authenticated') or str(st.get('status') or st.get('state') or '').lower() in ('user_authenticated', 'success', 'successful', 'completed', 'complete', 'ok', 'true', 'authenticated', 'signed', 'done')))
            # cavabın forması dəqiq bilinmir — sertifikatlar gəlirsə, təsdiq olunub
            if not ok:
                k2, h2, j2 = self.h.sorgu('GET', f'/v1/asan-sign/certificates?transactionId={q}', basliq=self._bh(''))
                d2 = _acil(j2); c2 = d2.get('certificates') if isinstance(d2, dict) else d2
                if k2 < 400 and isinstance(c2, list) and c2: S = c2; ok = True
            if ok: break
            time.sleep(3)
        if S is None:
            kod, hd, j = self.h.sorgu('GET', f'/v1/asan-sign/certificates?transactionId={q}', basliq=self._bh(''))
            d = _acil(j); S = d.get('certificates') if isinstance(d, dict) else d
            if kod >= 400 or not isinstance(S, list): raise Xeta('Gömrük: şirkətlərin siyahısı alınmadı: ' + f'HTTP {kod} ' + json.dumps(j, ensure_ascii=False)[:200])
        self.log('Gömrük: sertifikatlar: ' + json.dumps([((c or {}).get('structureData') or {}) for c in S], ensure_ascii=False)[:400])
        vler = [str(((c or {}).get('structureData') or {}).get('voen') or '') for c in (S or [])]
        if voen not in vler: raise Xeta(f'Gömrük: bu Asan İmza ilə VÖEN {voen} üçün giriş yoxdur. Mövcud: {", ".join(v for v in vler if v) or "yoxdur"}')
        kod, hd, j = self.h.sorgu('POST', '/v1/asan-sign/login', {'voen': voen, 'transactionId': tid}, self._bh(''))
        d = _acil(j) or {}
        if kod >= 400 or not isinstance(d, dict) or not d.get('token'): raise Xeta(f'Gömrük: giriş alınmadı: HTTP {kod} ' + json.dumps(j, ensure_ascii=False)[:250])
        self.token = d['token']; self.voen = voen; self.log(f'Gömrük: daxil olundu, VÖEN {voen}')

    def _gb_ac(self):
        kod, hd, j = self.h.sorgu('GET', '/v1/user/frame-url/1', basliq=self._bh())
        u = (_acil(j) or {}).get('frameUrl') if isinstance(_acil(j), dict) else None
        if kod >= 400 or not u: raise Xeta('Gömrük: bəyannamələr bölməsi açılmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
        self.gb = Http('https://egbtrader2.customs.gov.az', zaman=120)
        kod, hd, b = self.gb.sorgu('GET', u, basliq={'Referer': 'https://e.customs.gov.az/'}, xam=True)
        if kod >= 400: raise Xeta(f'Gömrük: bəyannamələr səhifəsi açılmadı (HTTP {kod})')
        return self._oxu(b)

    def _oxu(self, b):
        f = _Forma(); f.feed(b.decode('utf-8', 'replace'))
        if '__VIEWSTATE' not in f.saheler: raise Xeta('Gömrük: bəyannamələr səhifəsi tanınmadı (sessiya bitmiş ola bilər)')
        return f

    def _post(self, f, hedef='', arq='', elave=None):
        d = {k: v for k, v in f.saheler.items()}
        d['__EVENTTARGET'] = hedef; d['__EVENTARGUMENT'] = arq
        if elave: d.update(elave)
        govde = urllib.parse.urlencode(d).encode()
        req = urllib.request.Request('https://egbtrader2.customs.gov.az/GBList.aspx', data=govde, method='POST',
                                     headers={'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', 'Referer': 'https://egbtrader2.customs.gov.az/GBList.aspx'})
        try: r = self.gb.op.open(req, timeout=120); return r.read()
        except urllib.error.HTTPError as e:
            try: t = e.read().decode('utf-8', 'replace')
            except Exception: t = ''
            m = re.search(r'<title>(.*?)</title>', t, re.S | re.I); ms = re.search(r'<h2>\s*<i>(.*?)</i>', t, re.S | re.I) or re.search(r'Exception Details:\s*</b>(.*?)<br', t, re.S | re.I)
            izah = ' '.join(html.unescape(re.sub(r'<[^>]+>', ' ', (ms or m).group(1))).split())[:160] if (ms or m) else ''
            self.log(f'Gömrük: POST {hedef or ",".join(k for k in (elave or {}) if not k.startswith("ctl00$ContentPlaceHolder1$f"))[:60]} → HTTP {e.code} {izah}')
            raise Xeta(f'Gömrük: sorğu alınmadı (HTTP {e.code}{" — " + izah if izah else ""})')
        except TimeoutError as e: raise Xeta(f'İnternet bağlantısı alınmadı: {e}')
        except (urllib.error.URLError, OSError) as e: raise Xeta(f'İnternet bağlantısı alınmadı: {e}')

    @staticmethod
    def _setir(s):
        h = s['h'] + [''] * 21
        return {'id': h[1], 'status': h[2], 'nov': h[5], 'emeliyyat': h[6], 'nomre': h[7], 'tarix': h[8], 'say': h[9], 'gonderen': h[11],
                'alan_voen': h[12], 'alan': h[13], 'broker_voen': h[14], 'broker': h[15], 'img': s['img'],
                't': '-'.join(reversed(h[8].split('.'))) if h[8].count('.') == 2 else ''}

    def _post_url(self, url, saheler, hedef='', elave=None):
        d = dict(saheler); d['__EVENTTARGET'] = hedef; d['__EVENTARGUMENT'] = ''
        if elave: d.update(elave)
        req = urllib.request.Request('https://egbtrader2.customs.gov.az/' + url, data=urllib.parse.urlencode(d).encode(), method='POST',
                                     headers={'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', 'Referer': 'https://egbtrader2.customs.gov.az/' + url})
        try: return self.gb.op.open(req, timeout=120).read()
        except urllib.error.HTTPError as e: raise Xeta(f'Gömrük: sorğu alınmadı (HTTP {e.code})')

    def senedler(self, nomre):
        """Bəyannamənin "Baxış" səhifəsindəki malların sənədləri (Invoys, CMR, Müqavilə və s.) — PDF-lər. Qaytarır: [(ad, bytes)]."""
        f = self._gb_ac(); self._signalr(f.saheler.get('ctl00$SLOTN', ''))
        for f2 in ('2', '1', '3'):   # təmsilçinin tərtib etdikləri, şəxsən tərtib edilənlər
            b_ = self._post(f, 'ctl00$ContentPlaceHolder1$btn_search', '', {'ctl00$ContentPlaceHolder1$filter': '3', 'ctl00$ContentPlaceHolder1$filter2': f2, 'ctl00$ContentPlaceHolder1$txtRegNo': nomre})
            f = self._oxu(b_)
            if nomre in b_.decode('utf-8', 'replace') and 'Select$0' in b_.decode('utf-8', 'replace'): break
        else: raise Xeta(f'Gömrük: {nomre} siyahıda tapılmadı')
        f = self._oxu(self._post(f, 'ctl00$ContentPlaceHolder1$gvCCDMain', 'Select$0'))
        ed = self._post(f, '', '', {'ctl00$ContentPlaceHolder1$btnView': 'Baxış'}).decode('utf-8', 'replace')
        if 'GV_BC' not in ed and nomre not in ed: raise Xeta(f'Gömrük: {nomre} baxış səhifəsi açılmadı')
        L = re.findall(r'WebForm_PostBackOptions\(&quot;(ctl00\$ContentPlaceHolder1\$GV_BC\$ctl\d+\$LinkButton\d+)&quot;[^>]*>([^<]+)</a>', ed)
        out, gor = [], set()
        for ad_ in [x for x in L]:
            hedef, ad = ad_[0], html.unescape(ad_[1]).strip()
            fe = _Forma(); fe.feed(ed)
            b = self._post_url('GBEditor.aspx', fe.saheler, hedef).decode('utf-8', 'replace')
            m = re.search(r'window\.open\(["\'](pdfshow\.aspx[^"\']+)', b)
            if '__VIEWSTATE' in b: ed = b
            if not m: self.log(f'Gömrük: {nomre} — "{ad}" faylı verilmədi'); continue
            kod, hd, z = self.gb.sorgu('GET', 'https://egbtrader2.customs.gov.az/' + re.sub(r'\s', '', m.group(1)), basliq={'Referer': 'https://egbtrader2.customs.gov.az/GBEditor.aspx'}, xam=True)
            if kod >= 400 or not z or z[:4] != b'%PDF': self.log(f'Gömrük: {nomre} — "{ad}" PDF deyil'); continue
            k = (ad, len(z))
            if k in gor: continue
            gor.add(k); out.append((ad, z)); time.sleep(0.3)
        # "Mallar" addımındakı 44-cü qrafanın sənədləri (müqavilə və s.) — "Sənədə bax"
        try:
            fe = _Forma(); fe.feed(ed)
            mb = self._post_url('GBEditor.aspx', fe.saheler, '', {'ctl00$ContentPlaceHolder1$btnStep4.x': '10', 'ctl00$ContentPlaceHolder1$btnStep4.y': '10'}).decode('utf-8', 'replace')
            ADL = {'4011': 'Müqavilə', '4012': 'Müqavilə', '4021': 'Müqavilə', '4041': 'Müqavilə əlavəsi', '3001': 'Sertifikat', '8001': 'Hesab-faktura'}
            for tr in re.findall(r'<tr[^>]*>(?:(?!</tr>).)*?GridView4\$ctl\d+\$LinkButton\d+(?:(?!</tr>).)*</tr>', mb, re.S):
                hm = re.search(r'&quot;(ctl00\$ContentPlaceHolder1\$GridView4\$ctl\d+\$LinkButton\d+)&quot;', tr)
                if not hm: continue
                td = [' '.join(html.unescape(re.sub(r'<[^>]+>', ' ', x)).split()) for x in re.findall(r'<td[^>]*>(.*?)</td>', tr, re.S)]
                kodx = next((x for x in td if re.fullmatch(r'\d{4}', x)), ''); i = td.index(kodx) if kodx in td else -1
                ad = f"{ADL.get(kodx, 'Sənəd ' + kodx).strip()} {td[i + 1] if 0 <= i < len(td) - 1 else ''}".strip()
                fe = _Forma(); fe.feed(mb)
                b = self._post_url('GBEditor.aspx', fe.saheler, hm.group(1)).decode('utf-8', 'replace')
                if '__VIEWSTATE' in b: mb = b
                m = re.search(r'window\.open\(["\'](pdfshow\.aspx[^"\']+)', b)
                if not m: self.log(f'Gömrük: {nomre} — "{ad}" faylı verilmədi'); continue
                kod, hd, z = self.gb.sorgu('GET', 'https://egbtrader2.customs.gov.az/' + re.sub(r'\s', '', m.group(1)), basliq={'Referer': 'https://egbtrader2.customs.gov.az/GBEditor.aspx'}, xam=True)
                if kod >= 400 or not z or z[:4] != b'%PDF': continue
                if (ad, len(z)) in gor: continue
                gor.add((ad, len(z))); out.append((ad, z)); time.sleep(0.3)
        except Xeta as e: self.log(f'Gömrük: {nomre} — mallar addımının sənədləri alınmadı ({e})')
        return out

    def _signalr(self, slot):
        """Səhifə brauzerdə SignalR ilə "login" olur — köməkçi də eyni şeyi edir (longPolling) və bağlantını arxa planda canlı saxlayır."""
        import threading
        cd = urllib.parse.quote(json.dumps([{'name': 'loghub'}]))
        try:
            kod, hd, j = self.gb.sorgu('GET', f'/signalr/negotiate?clientProtocol=2.1&connectionData={cd}')
            q = f"transport=longPolling&clientProtocol=2.1&connectionToken={urllib.parse.quote(j['ConnectionToken'])}&connectionData={cd}"
            kod, hd, c = self.gb.sorgu('GET', f'/signalr/connect?{q}'); self.gb.sorgu('GET', f'/signalr/start?{q}', xam=True)
            req = urllib.request.Request(self.gb.baza + f'/signalr/send?{q}', method='POST', headers={'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'},
                                         data=('data=' + urllib.parse.quote(json.dumps({'H': 'loghub', 'M': 'login', 'A': [slot], 'I': 0}))).encode())
            self.gb.op.open(req, timeout=30).read()
            self._sr = True; mid = [(c or {}).get('C') or '']
            def poll():
                while self._sr:
                    try:
                        k_, h_, x = self.gb.sorgu('GET', f"/signalr/poll?{q}&messageId={urllib.parse.quote(mid[0])}")
                        if isinstance(x, dict) and x.get('C'): mid[0] = x['C']
                    except Exception: time.sleep(5)
            threading.Thread(target=poll, daemon=True).start()
        except Exception as e:
            self.log(f'Gömrük: SignalR bağlantısı alınmadı ({e}) — davam edilir')

    def bagla(self): self._sr = False

    def gez(self, a, b, cb, gedis=None):
        """a..b ('YYYY-MM-DD') dövründəki bütün GB-ləri gəzir. cb(x, yukle) — yukle() həmin sətirin ADOC-undakı PDF-ləri qaytarır.
        Sayt arabir HTTP 500 qaytarır (sessiya/ViewState pozulanda) — onda siyahı yenidən açılır, həmin səhifəyə qayıdılır və bir də cəhd edilir."""
        tr = lambda d: '.'.join(reversed(d.split('-')))
        st = {'f': None}
        def ac(f2, sehife):
            f = self._gb_ac(); self._signalr(f.saheler.get('ctl00$SLOTN', ''))
            f = self._oxu(self._post(f, '', '', {'ctl00$ContentPlaceHolder1$btnAdSearch': 'Ətraflı axtarış'}))
            el = {'ctl00$ContentPlaceHolder1$filter': '3', 'ctl00$ContentPlaceHolder1$filter2': f2, 'ctl00$ContentPlaceHolder1$ch_d': 'on',
                  'ctl00$ContentPlaceHolder1$f1': tr(a), 'ctl00$ContentPlaceHolder1$f2': tr(b), 'ctl00$ContentPlaceHolder1$btn_addSearch': 'Axtar'}
            f = self._oxu(self._post(f, '', '', el))
            # cədvəlin altındakı ox (ImageButton1) bütün sətirləri bir səhifədə açır — alınsa, səhifələrə keçmək lazım olmur
            if f.sehifeler:
                try:
                    h = self._oxu(self._post(f, '', '', {'ctl00$ContentPlaceHolder1$ImageButton1.x': '8', 'ctl00$ContentPlaceHolder1$ImageButton1.y': '8'}))
                    if len(h.setirler) > len(f.setirler): self.log(f'Gömrük: bütün sətirlər bir səhifədə ({len(h.setirler)})'); st['f'] = h; return h
                except Xeta as e: self.log(f'Gömrük: hamısını bir səhifədə açmaq alınmadı ({e}) — səhifə-səhifə')
            for n in range(2, sehife + 1): f = self._oxu(self._post(f, 'ctl00$ContentPlaceHolder1$gvCCDMain', f'Page${n}'))
            st['f'] = f; return f
        def cehd(ne, f2, sehife, fn):
            for c in range(3):
                try: return fn()
                except Xeta as e:
                    if c == 2 or ('HTTP 5' not in str(e) and 'tanınmadı' not in str(e) and 'İnternet' not in str(e)): raise Xeta(f'{e} [{ne}]')
                    self.log(f'Gömrük: {ne} alınmadı ({e}) — {10 * (c + 1)} san. sonra siyahı yenidən açılır'); time.sleep(10 * (c + 1))
                    self.bagla()
                    try: ac(f2, sehife)
                    except Xeta as e2: self.log(f'Gömrük: siyahı açılmadı ({e2})')
        say = 0; gorulen = set()
        for f2 in ('2', '1'):   # təmsilçinin (broker) tərtib etdikləri, sonra şəxsən tərtib edilənlər
            cehd('axtarış', f2, 1, lambda: ac(f2, 1))   # ac() özü də cəhd daxilindədir
            for sehife in range(2, 300):
                for s in list(st['f'].setirler):
                    x = self._setir(s)
                    if not x['id'] or x['id'] in gorulen: continue
                    gorulen.add(x['id']); say += 1
                    def yukle(x=x, sehife=sehife):
                        def bir():
                            f = st['f']; img = next((r['img'] for r in f.setirler if r['h'][1] == x['id']), None)
                            if not img: raise Xeta(f"Gömrük: {x['nomre']} siyahıda tapılmadı")
                            b_ = self._post(f, '', '', {img + '.x': '8', img + '.y': '8'})
                            try: st['f'] = self._oxu(b_)
                            except Xeta: pass
                            m = re.search(r'window\.open\("(pdfshow\.aspx[^"]+)"', b_.decode('utf-8', 'replace'))
                            if not m: raise Xeta(f"Gömrük: {x['nomre']} faylı verilmədi (HTTP 500 kimi qəbul edilir)")
                            kod, hd, z = self.gb.sorgu('GET', 'https://egbtrader2.customs.gov.az/' + re.sub(r'\s', '', m.group(1)), basliq={'Referer': 'https://egbtrader2.customs.gov.az/GBList.aspx'}, xam=True)
                            if kod >= 400 or z[:2] != b'PK': raise Xeta(f"Gömrük: {x['nomre']} faylı yüklənmədi (HTTP {kod if kod >= 400 else 500})")
                            with zipfile.ZipFile(io.BytesIO(z)) as zf:
                                return [zf.read(n) for n in sorted(zf.namelist(), key=lambda n: (len(n), n)) if n.lower().endswith('.pdf')]
                        return cehd(f"{x['nomre']} faylı", f2, sehife - 1, bir)
                    cb(x, yukle)
                if gedis: gedis(say)
                f = st['f']
                if str(sehife) not in f.sehifeler: break   # növbəti səhifənin linki yoxdur — siyahı bitdi
                evv = [r['h'][1] for r in f.setirler]
                y = cehd(f'{sehife}-ci səhifə', f2, sehife - 1, lambda: self._oxu(self._post(st['f'], 'ctl00$ContentPlaceHolder1$gvCCDMain', f'Page${sehife}')))
                if not y.setirler or [r['h'][1] for r in y.setirler] == evv: break
                st['f'] = y
        return say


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

    def gelen_qaimeler(self, a, b, irəli=None, xam=False):
        """[a, b] tarix aralığında gələn qaimələr (siyahı məlumatı). a, b: 'YYYY-MM-DD'."""
        return self._qaime_siyahi('find.inbox', a, b, irəli, xam)

    def gonderilen_qaimeler(self, a, b, irəli=None, xam=False):
        return self._qaime_siyahi('find.outbox', a, b, irəli, xam)

    def _qaime_siyahi(self, yol, a, b, irəli=None, xam=False):
        f = lambda s: datetime.date.fromisoformat(s)
        A = f(a).strftime('%d-%m-%Y 00:00'); B = (f(b) + datetime.timedelta(days=1)).strftime('%d-%m-%Y 00:00')
        # status süzgəci boş (None) — bütün statuslar, o cümlədən "Sistem tərəfindən təsdiqləndi"; qəbul olunmasa siyahıya keçilir
        statuslar = None; L = []; off = 0; novler = None; tipler = None   # None — bütün növlər və tiplər (avans, ixrac, düzəliş və s.)
        while True:
            self.yenile()
            body = {'sortBy': 'creationDate', 'sortAsc': True, 'statuses': statuslar, 'types': tipler,
                    'kinds': novler, 'serialNumber': None, 'senderTin': None, 'senderName': None,
                    'productName': None, 'productCode': None, 'receiverTin': None, 'receiverName': None,
                    'creationDateFrom': A, 'creationDateTo': B, 'amountFrom': None, 'amountTo': None,
                    'offset': off, 'maxCount': 50, 'actionOwner': None}
            kod, hd, j = self.h.sorgu('POST', '/api/po/invoice/public/v2/invoice/' + yol, body, self._bh())
            if kod == 400 and tipler is None and off == 0:
                self.log('Bütün qaimə tipləri süzgəci qəbul olunmadı, standart tiplərlə davam edilir')
                tipler = ['current', 'corrected']; continue
            if kod == 400 and novler is None and off == 0:
                self.log('Bütün qaimə növləri süzgəci qəbul olunmadı, standart növlərlə davam edilir')
                novler = ['defaultInvoice', 'agent']; continue
            if kod == 400 and statuslar is None and off == 0:
                self.log('Boş status süzgəci qəbul olunmadı, statuslar siyahısı ilə davam edilir')
                statuslar = STATUS_HAMISI; continue
            if kod == 400 and statuslar is STATUS_HAMISI and off == 0:
                self.log('Geniş status süzgəci qəbul olunmadı, saytın standart süzgəci ilə davam edilir')
                statuslar = STATUS_SAYT; continue
            if kod in (401, 403): raise Xeta('Vergi sessiyası bitib — yenidən Asan İmza ilə giriş lazımdır')
            if kod >= 400 or not isinstance(j, dict): raise Xeta(('Gələn' if 'inbox' in yol else 'Göndərilən') + ' qaimələr alınmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
            p = j.get('invoices') or []
            if off == 0: self.log(f"{'Gələn' if 'inbox' in yol else 'Göndərilən'} qaimələr: cavabdakı sahələr {sorted(k for k in j.keys() if k != 'invoices')} · növlər={novler} tiplər={tipler} statuslar={'hamısı' if statuslar is None else len(statuslar)}")
            L.extend(p); off += len(p)
            if irəli: irəli(len(L))
            if len(p) < 50: break
            time.sleep(0.4)
        self.son_tam = statuslar is None and tipler is None and novler is None   # süzgəcsiz oxundu — dövrdə vergidə olan bütün qaimələr
        return L if xam else [qisa(x, 'outbox' in yol) for x in L]

    def qaime_mallari(self, eid, menbe='avis'):
        """Bir qaimənin mal sətirləri (sayt qaiməni açanda istifadə etdiyi sorğu)."""
        self.yenile()
        kod, hd, j = self.h.sorgu('GET', f'/api/po/invoice/public/v2/invoice/{eid}?sourceSystem={menbe}', basliq=self._bh())
        if kod in (401, 403): raise Xeta('Vergi sessiyası bitib — yenidən Asan İmza ilə giriş lazımdır')
        if kod >= 400: raise Xeta('Qaimənin malları alınmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
        return _mal_setirleri(j)

    def qaime_bax(self, eid, menbe='lk'):
        self.yenile()
        kod, hd, j = self.h.sorgu('GET', f'/api/po/invoice/public/v2/invoice/{eid}?sourceSystem={menbe}', basliq=self._bh())
        if kod >= 400 or not isinstance(j, dict): raise Xeta('Qaimə oxunmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
        return j

    def paket_yukle(self, ad, zip_bytes):
        """Qaimə paketini (zip) vergi kabinetinə yükləyir — qaimələr QARALAMA kimi düşür, göndərilmir."""
        self.yenile()
        sinir = '----FACTS' + os.urandom(8).hex()
        govde = (f'--{sinir}\r\nContent-Disposition: form-data; name="file"; filename="{ad}"\r\nContent-Type: application/zip\r\n\r\n').encode() + zip_bytes + f'\r\n--{sinir}--\r\n'.encode()
        url = self.h.baza + '/api/po/invoice/public/v1/package/upload?type=invoice'
        h = {'User-Agent': UA, 'Accept': 'application/json, text/plain, */*', 'Content-Type': f'multipart/form-data; boundary={sinir}', **self._bh()}
        try:
            r = self.h.op.open(urllib.request.Request(url, data=govde, headers=h, method='POST'), timeout=120); kod = r.status; b = r.read()
        except urllib.error.HTTPError as e: kod = e.code; b = e.read()
        except (urllib.error.URLError, OSError) as e: raise Xeta(f'İnternet bağlantısı alınmadı: {e}')
        try: j = json.loads(b.decode('utf-8'))
        except Exception: j = None
        if kod >= 400 or not isinstance(j, dict) or not j.get('packageId'): raise Xeta('Paket yüklənmədi: ' + mesaj_cixar(j, f'HTTP {kod}'))
        return j['packageId']

    def paket_netice(self, pid):
        self.yenile()
        kod, hd, j = self.h.sorgu('GET', f'/api/po/invoice/public/v1/package/{pid}', basliq=self._bh())
        if kod >= 400 or not isinstance(j, dict): raise Xeta('Paketin nəticəsi oxunmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
        return j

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

    def depozit_cixaris(self, a, b, dayan=None):
        """ƏDV depozit hesabının çıxarışı (yalnız oxuyur): find.outbox — sorğuda ən çox 100 sətir, ona görə ay-ay və səhifə-səhifə."""
        self.yenile(); M = {}
        d0 = datetime.date.fromisoformat(a); d1 = datetime.date.fromisoformat(b)
        while d0 <= d1:
            son = min(d1, (d0.replace(day=28) + datetime.timedelta(days=4)).replace(day=1) - datetime.timedelta(days=1))
            off = 0
            while True:
                if dayan and dayan(): return []
                kod, hd, j = self.h.sorgu('POST', '/api/po/vatacc/public/v1/operation/find.outbox',
                                         {'creationDateFrom': d0.isoformat(), 'creationDateTo': son.isoformat(), 'accounts': None, 'operationTypes': [], 'operationStatuses': [],
                                          'receiptNumber': None, 'taxCodes': None, 'offset': off, 'maxCount': 100, 'counterpartyTin': None, 'sortAsc': True, 'sortBy': 'DATE', 'paymentTypes': None}, self._bh())
                if kod >= 400 or not isinstance(j, dict): raise Xeta('ƏDV depozit çıxarışı alınmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
                L = j.get('operations') or []
                for x in L: M[x.get('id')] = x
                if len(L) < 100: break
                off += 100
            d0 = son + datetime.timedelta(days=1)
        R = []
        for x in sorted(M.values(), key=lambda z: str(z.get('operationDate') or '')):
            if str(x.get('operationStatus') or 'SUCCESS') != 'SUCCESS': continue
            od = str(x.get('operationDate') or '')
            gel, ged = float(x.get('income') or 0), float(x.get('expense') or 0)
            rn = str(x.get('receiptNumber') or '').strip()
            R.append({'id': x.get('id'), 'tarix': f'{od[:4]}-{od[4:6]}-{od[6:8]}', 'mebleg': round(gel - ged, 2), 'voen': str(x.get('tin') or ''), 'ad': x.get('name') or '',
                      'sened': rn if rn and rn.lower() != 'nb' else None, 'teyinat': re.sub(r'\s*\n\s*', ' ', str(x.get('explanation') or '')).strip(),
                      'tip': x.get('operationType'), 'hesab': x.get('account'), 'hedef': x.get('destination'), 'kod': (x.get('taxCodeInfo') or {}).get('code'),
                      'qaimeler': [q.get('serialNumber') for q in (x.get('invoices') or []) if q.get('serialNumber')]})
        return R

    def edv_evez(self, a, b, ir=None):
        """ƏDV bəyannamələrinin 'Əvəzləşdirmə üçün elektron qaimələr' əlavəsi: hər ay üçün qüvvədə olan (son təqdim olunan) bəyannamə."""
        self.yenile(); B = {}
        for il in range(int(a[:4]), int(b[:4]) + 1):
            kod, hd, j = self.h.sorgu('GET', f'/api/po/declaration/public/v1/declaration/list?year={il}', None, self._bh())
            if kod >= 400: raise Xeta(f"Bəyannamələr oxunmadı — {mesaj_cixar(j, 'HTTP ' + str(kod))}")
            for x in (j or {}).get('declarations') or []:
                d = x.get('declaration') or {}; rp = d.get('reportingPeriod') or {}
                if d.get('taxCode') != '_0300' or d.get('declarationStatus') != 'CONFIRMED' or not rp.get('month'): continue
                ay = '%04d-%02d-01' % (rp['year'], rp['month'])
                if ay < a[:7] + '-01' or ay > b: continue
                if ay not in B or str(d.get('submissionDate') or '') > str(B[ay].get('submissionDate') or ''): B[ay] = d
        S = []; BL = []
        for i, ay in enumerate(sorted(B), 1):
            d = B[ay]; reg = d['registrationNumber']
            if ir: ir(f'Bəyannamələr oxunur {i}/{len(B)}')
            BL.append({'ay': ay, 'reg': reg, 'tip': d.get('declarationType'), 'tarix': str(d.get('submissionDate') or '')[:10]})
            off = 0
            while True:
                kod, hd, j = self.h.sorgu('GET', f'/api/po/declaration/public/v1/calc/VAT_APPENDIX_1_REPORT_PERIOD_INVOICE?reg_number={reg}&offset={off}&maxCount=500', None, self._bh())
                if kod >= 400: raise Xeta(f"{ay[:7]} bəyannaməsi oxunmadı — {mesaj_cixar(j, 'HTTP ' + str(kod))}")
                try: L = json.loads((j or {}).get('calcPartJson') or '[]')
                except Exception: L = []
                for r in L:
                    S.append({'ay': ay, 'seriya': r.get('documentSerial'), 'nomre': r.get('documentNumber'), 'tarix': r.get('documentDate'), 'voen': r.get('tin'),
                              'mebleg': r.get('amount'), 'edv': r.get('vat'), 'evez': r.get('paidVat'), 'evez_mebleg': r.get('paidAmount'), 'ind': r.get('indicator')})
                if not (j or {}).get('hasMore') or not L: break
                off = (j or {}).get('maxOrder') or (off + len(L))
        return {'beyannameler': BL, 'setirler': S}

    def mektublar(self, a, b):
        """Elektron kargüzarlıq: daxil olan məktublar (vergi orqanı və vergi ödəyicilərindən). Yalnız siyahı — oxunmuş kimi işarələnmir."""
        self.yenile(); M = []
        for kind in ('taxauthority', 'taxpayer'):
            off = 0
            while True:
                body = {'offset': off, 'maxCount': 100, 'containsText': '', 'categoryCodes': [], 'docGroups': None, 'unreadOnly': None, 'registerNumber': None,
                        'withActionOnly': None, 'withAttachmentsOnly': None, 'startDate': a, 'endDate': b, 'correspondent': {'kind': kind, 'tin': None, 'taxAuthorityCode': None, 'name': None, 'fin': None}}
                kod, hd, j = self.h.sorgu('POST', '/api/po/edi/public/v1/message/find.inbox', body, self._bh())
                if kod >= 400: raise Xeta(f"Məktublar oxunmadı — {mesaj_cixar(j, 'HTTP ' + str(kod))}")
                L = (j or {}).get('messages') or []
                for x in L:
                    c = x.get('correspondent') or {}; ad = (c.get('name') or {}).get('az') if isinstance(c.get('name'), dict) else c.get('name')
                    M.append({'id': x.get('id'), 'tarix': x.get('createdAt'), 'mövzu': x.get('subject'), 'kimden': ad or c.get('tin') or '', 'nov': kind, 'tip': x.get('typeCode'),
                              'oxunub': bool(x.get('isRead')), 'qosma': bool(x.get('hasAttachment')), 'nomre': x.get('newRegisterNumber') or x.get('registerNumber'), 'son': x.get('deadlineDate')})
                if len(L) < 100: break
                off += 100
        return sorted(M, key=lambda x: x['tarix'] or '', reverse=True)

    def mektub(self, mid):
        """Bir məktubun mətni və qoşmaları (PDF/ADOC)."""
        import base64
        self.yenile()
        for ss in ('avis', 'edi', ''):
            kod, hd, j = self.h.sorgu('GET', f'/api/po/edi/public/v1/message/{urllib.parse.quote(str(mid))}?sourceSystem={ss}', None, self._bh())
            if kod < 400 and isinstance(j, dict): break
        else: raise Xeta('Məktub açılmadı')
        F = []
        for f in (j.get('files') or [])[:10]:
            k2, h2, bt = self.h.sorgu('GET', f"/api/po/filestorage/public/v1/download/attachment/{f.get('id')}?type={ss or 'avis'}", None, self._bh(), xam=True)
            if k2 >= 400 or not bt: continue
            ad = f.get('name') or 'fayl'
            if ad.lower().endswith('.adoc'):
                try:
                    import zipfile, io
                    z = zipfile.ZipFile(io.BytesIO(bt))
                    for n in z.namelist():
                        if n.lower().endswith('.pdf'): F.append({'ad': os.path.basename(n), 'b64': base64.b64encode(z.read(n)).decode()})
                    continue
                except Exception: pass
            F.append({'ad': ad, 'b64': base64.b64encode(bt).decode()})
        return {'mövzu': j.get('subject'), 'mətn': j.get('content'), 'fayllar': F}

    def shv(self, a, b):
        """Şəxsi hesab vərəqəsi (yalnız oxuyur): kabinetin "Detallı · Əməliyyat tarixçəsi" çıxarışı — vərəqələr və icmal."""
        self.yenile()
        q = f"startDate={a.replace('-', '/')}&endDate={b.replace('-', '/')}&amountType=1&reportType=2&format=html&detail=1&customBalance=0"
        kod, hd, bt = self.h.sorgu('GET', '/api/po/budget/public/v1/operations/shv/extract/excel?&' + q, None, self._bh(), xam=True)
        if kod >= 400 or not bt: raise Xeta(f'Şəxsi hesab vərəqəsi alınmadı (HTTP {kod})')
        try: t = bt.decode('utf-8')
        except UnicodeDecodeError: t = bt.decode('cp1252', 'replace')
        class P(html.parser.HTMLParser):
            def __init__(s_):
                super().__init__(); s_.T = []; s_.r = None; s_.c = None; s_.d = 0; s_.son = ''
            def handle_starttag(s_, tag, at):
                if tag == 'table':
                    s_.d += 1
                    if s_.d == 1: s_.T.append({'ad': s_.son.strip(), 'rows': []})
                elif tag == 'tr' and s_.d: s_.r = []
                elif tag in ('td', 'th') and s_.r is not None: s_.c = ''
                elif tag == 'br' and s_.c is not None: s_.c += ' '
            def handle_endtag(s_, tag):
                if tag == 'table': s_.d -= 1; s_.son = ''
                elif tag == 'tr' and s_.r is not None:
                    if s_.d and s_.T: s_.T[-1]['rows'].append(s_.r)
                    s_.r = None
                elif tag in ('td', 'th') and s_.c is not None and s_.r is not None: s_.r.append(re.sub(r'\s+', ' ', s_.c).strip()); s_.c = None
            def handle_data(s_, x):
                if s_.c is not None: s_.c += x
                elif not s_.d and x.strip(): s_.son = x
        pr = P(); pr.feed(t)
        V_, ic = [], {}
        for tb in pr.T:
            R = tb['rows']
            if not R: continue
            if R[0] and R[0][0] == 'Yazılış tarixi':
                L = []
                for r in R[1:]:
                    if len(r) < 5 or not re.match(r'\d{2}\.\d{2}\.\d{4}$', r[0] or ''): continue
                    L.append({'yazilis': r[0], 'ad': r[1], 'nov': r[2], 'odeme': r[3], 'mebleg': r[4], 'qaliq': r[5] if len(r) > 5 else '', 'artiq': r[6] if len(r) > 6 else '', 'faiz': r[7] if len(r) > 7 and len(r) <= 8 else '', 'x': r[5:]})
                V_.append({'ad': tb['ad'], 'setirler': L})
            elif R[0] and R[0][0] == 'Çap kriteriyası':
                for r in R:
                    if len(r) >= 2: ic[r[0]] = r[1]
        if not V_: raise Xeta('Şəxsi hesab vərəqəsində cədvəl tapılmadı')
        return {'vereqeler': V_, 'icmal': ic}

    def depozit_imzaya(self, ids):
        """Qaralamaları Asan İmza ilə imzaya göndərir — təsdiq TELEFONDA verilir. Qaytarır: yoxlama kodu."""
        self.yenile()
        kod, hd, j = self.h.sorgu('POST', '/api/po/vatacc/public/v1/operation/check-insert-operation', {'ids': ids}, self._bh())
        if kod >= 400: raise Xeta('Vergi qaralamanı yoxlamadan keçirmədi: ' + mesaj_cixar(j, f'HTTP {kod}'))
        kod, hd, j = self.h.sorgu('POST', '/api/po/vatacc/public/v1/send/withAsanImza', {'operationsIds': ids}, self._bh())
        if kod >= 400 or not isinstance(j, dict) or j.get('status') != 'OK':
            raise Xeta('İmzaya göndərilmədi: ' + mesaj_cixar({'message': j.get('error')} if isinstance(j, dict) and j.get('error') else j, f'HTTP {kod}'))
        return str(j.get('verificationCode') or '')


def _mal_setirleri(j):
    """Qaimə cavabında mal sətirləri siyahısını tapır və FACTS kataloq formatına çevirir."""
    def siyahilar(x, d=0):
        if d > 5: return
        if isinstance(x, list):
            if x and all(isinstance(e, dict) for e in x) and any(any('name' in k.lower() for k in e) for e in x): yield x
            for e in x: yield from siyahilar(e, d + 1)
        elif isinstance(x, dict):
            for v in x.values(): yield from siyahilar(v, d + 1)
    L = max(list(siyahilar(j)), key=len, default=[])
    def tap(e, *ac, tip=None):
        for k, v in e.items():
            kl = k.lower()
            if any(a in kl for a in ac) and v not in (None, ''):
                if isinstance(v, dict): v = v.get('name') or v.get('code') or v.get('value')
                if tip is float:
                    try: return float(v)
                    except Exception: continue
                return v
        return None
    out = []
    for e in L:
        ad = tap(e, 'productname', 'goodsname', 'itemname') or tap(e, 'name')
        if not ad: continue
        pg = e.get('productGroup') if isinstance(e.get('productGroup'), dict) else {}
        kodu = str(pg.get('code') or tap(e, 'productcode', 'goodscode', 'classif') or '')
        kodu = ''.join(ch for ch in kodu if ch.isdigit())
        vat18 = tap(e, 'vat18', tip=float) or 0; azad = (e.get('exempt') or 0) if isinstance(e.get('exempt'), (int, float)) else 0
        sifir = tap(e, 'vat0', 'zerovat', tip=float) or 0; celbsiz = tap(e, 'vatfree', 'withoutvat', tip=float) or 0
        edv = '18' if vat18 else 'azad' if azad else '0' if sifir else 'celbsiz' if celbsiz else '18'
        bk = str(tap(e, 'barcode', 'gtin') or '')
        out.append({'ad': str(ad).strip(), 'kod': kodu if len(kodu) == 10 else '', 'olcu': str(tap(e, 'unit', 'measure') or 'ədəd'),
                    'qiymet': tap(e, 'priceperunit', 'unitprice', 'price', tip=float) or 0, 'miqdar': tap(e, 'quantity', 'count', 'amountofgoods', tip=float) or 0,
                    'aksiz': tap(e, 'exciserate', 'excisepercent', tip=float) or 0, 'edv': edv, 'barkod': bk if bk and bk != '0' else None})
    return out, (L[0] if L else (list(j.keys()) if isinstance(j, dict) else None))


def qisa(x, gonderilen=False):
    """e-taxes qaiməsini FACTS-ın idxal formatına çevirir. ƏDV dəqiq (4 rəqəm) saxlanır."""
    sn = str(x.get('serialNumber') or ''); m = re.match(r'^([A-Za-z]+\d{4})(\d+)$', sn)
    ser, no = (m.group(1), m.group(2)) if m else ('', sn)
    s = (x.get('receiver') or x.get('buyer') or {'tin': x.get('receiverTin'), 'name': x.get('receiverName')}) if gonderilen else (x.get('sender') or {})   # göndərilən qaimədə qarşı tərəf alıcıdır
    n = lambda k: float(x.get(k) or 0)
    return {
        'eid': x.get('id'), 'seriya': ser, 'nomre': no, 'voen': s.get('tin') or '', 'ad': (s.get('name') or '').strip(),
        'tarix': str(x.get('createdAt') or '')[:10], 'vaxt': str(x.get('createdAt') or '')[:19],
        'esas': n('vat18'), 'edv': n('vat'), 'azad': round(n('vatFree') + n('zeroVat') + n('withoutVat'), 4),
        'aksiz': n('excise'), 'yol': n('roadTax'), 'yekun': n('amount'),
        'odenmis_edv': n('payedVat'), 'status_kod': x.get('status') or '', 'status': status_ad(x.get('status')),
        'tip': x.get('type') or '', 'nov': x.get('kind') or '', 'qeyd': x.get('invoiceComment') or '', 'qeyd2': x.get('invoiceComment2') or '',
    }


# ---------------------------------------------------------------- FACTS (Supabase)
class Facts:
    def __init__(self, url, acar, log=print):
        self.h = Http(url); self.acar = acar; self.log = log
        self.access = None; self.refresh = None; self.exp = 0; self.email = None
        self.saxla = None   # yeni refresh token hər dəfə diskə yazılsın (köməkçi yenidən açılanda hesabdan atmasın)

    def _auth(self, grant, body):
        kod, hd, j = self.h.sorgu('POST', f'/auth/v1/token?grant_type={grant}', body, {'apikey': self.acar})
        if kod >= 400 or not isinstance(j, dict) or not j.get('access_token'):
            raise Xeta('FACTS girişi alınmadı: ' + (j or {}).get('error_description', mesaj_cixar(j, f'HTTP {kod}')))
        self.access = j['access_token']; self.refresh = j.get('refresh_token'); self.exp = time.time() + int(j.get('expires_in') or 3600) - 120
        self.email = ((j.get('user') or {}).get('email')) or self.email
        if self.saxla:
            try: self.saxla(self.email, self.refresh)
            except Exception: pass

    def giris(self, email, sifre): self._auth('password', {'email': email, 'password': sifre})
    def berpa(self, refresh): self._auth('refresh_token', {'refresh_token': refresh})

    def _bh(self):
        if self.refresh and time.time() > self.exp: self.berpa(self.refresh)
        return {'apikey': self.acar, 'Authorization': 'Bearer ' + self.access}

    def tapsiriqlar(self):
        kod, hd, j = self.h.sorgu('GET', '/rest/v1/vergi_tapsiriqlar?status=eq.gozleyir&order=id.asc&limit=5', basliq=self._bh())
        if kod >= 400: raise Xeta('FACTS: tapşırıqlar oxunmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
        return j or []

    def yarimciq_bagla(self):
        """Köməkçi yenidən başlayanda əvvəlki işləmə zamanı yarımçıq qalmış tapşırıqları "xəta" kimi bağlayır (FACTS-da əbədi 'işləyir' qalmasın)."""
        try:
            self.h.sorgu('PATCH', '/rest/v1/vergi_tapsiriqlar?status=in.(isleyir,asan)', {'status': 'xeta', 'kod': None, 'mesaj': 'Köməkçi bağlanıb yenidən açıldığı üçün iş yarımçıq qaldı — tapşırığı yenidən verin'}, self._bh())
        except Exception: pass

    def netice_al(self, tid):
        kod, hd, j = self.h.sorgu('GET', f'/rest/v1/vergi_tapsiriqlar?id=eq.{int(tid)}&select=netice', basliq=self._bh())
        return (j[0].get('netice') if isinstance(j, list) and j else None) or {}

    def son_tapsiriqlar(self, n=40):
        kod, hd, j = self.h.sorgu('GET', f'/rest/v1/vergi_tapsiriqlar?select=id,nov,status,mesaj,voen,yaradilib,yenilenib,kod&order=id.desc&limit={int(n)}', basliq=self._bh())
        if kod >= 400: raise Xeta('FACTS: tapşırıqlar oxunmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))
        return j or []

    def status_al(self, tid):
        kod, hd, j = self.h.sorgu('GET', f'/rest/v1/vergi_tapsiriqlar?id=eq.{tid}&select=status', basliq=self._bh())
        return (j or [{}])[0].get('status') if kod < 400 else None

    def gomruk_var(self, mid):
        kod, hd, j = self.h.sorgu('GET', f'/rest/v1/gomruk_fayllar?select=gb_id&magaza_id=eq.{int(mid)}', basliq=self._bh())
        return {x['gb_id'] for x in (j or [])} if kod < 400 and isinstance(j, list) else set()

    def mektub_var(self, mid):
        kod, hd, j = self.h.sorgu('GET', f'/rest/v1/vergi_tapsiriqlar?select=parametr&magaza_id=eq.{int(mid)}&nov=eq.mektub&status=eq.bitdi&limit=5000', basliq=self._bh())
        return {str((x.get('parametr') or {}).get('id')) for x in (j or [])} if kod < 400 and isinstance(j, list) else set()

    def bitmis_yaz(self, mid, voen, nov, parametr, netice, mesaj):
        kod, hd, j = self.h.sorgu('POST', '/rest/v1/vergi_tapsiriqlar', {'magaza_id': mid, 'voen': voen, 'nov': nov, 'status': 'bitdi', 'parametr': parametr, 'netice': netice, 'mesaj': mesaj}, {**self._bh(), 'Prefer': 'return=minimal'})
        if kod >= 400: raise Xeta('FACTS: nəticə yazılmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))

    def mektub_yaz(self, mid, voen, mid_, netice):
        kod, hd, j = self.h.sorgu('POST', '/rest/v1/vergi_tapsiriqlar', {'magaza_id': mid, 'voen': voen, 'nov': 'mektub', 'status': 'bitdi', 'parametr': {'id': mid_},
                                  'netice': netice, 'mesaj': f"Məktub açıldı — {len(netice.get('fayllar') or [])} qoşma"}, {**self._bh(), 'Prefer': 'return=minimal'})
        if kod >= 400: raise Xeta('FACTS: məktub yazılmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))

    def gomruk_sensiz(self, mid, n=200):
        # 1.9.30-dan: müqavilə də gətirilir — "m":1 nişanı olmayan (köhnə) yazılar da yenidən oxunur
        fl = urllib.parse.quote('(senedler.is.null,senedler.not.cs.[{"m":1}])', safe='(),.')
        kod, hd, j = self.h.sorgu('GET', f'/rest/v1/gomruk_fayllar?select=gb_id,nomre&magaza_id=eq.{int(mid)}&or={fl}&order=tarix.desc&limit={int(n)}', basliq=self._bh())
        return j if kod < 400 and isinstance(j, list) else []

    def gomruk_sened_yaz(self, mid, gb_id, senedler):
        L = [{'ad': a, 'b64': base64.b64encode(b).decode()} for a, b in senedler]
        if L: L[0]['m'] = 1
        else: L = [{'m': 1}]   # sənəd yoxdur — bir daha axtarılmasın
        sahe = {'senedler': L}
        kod, hd, j = self.h.sorgu('PATCH', f'/rest/v1/gomruk_fayllar?magaza_id=eq.{int(mid)}&gb_id=eq.{urllib.parse.quote(str(gb_id))}', sahe, {**self._bh(), 'Prefer': 'return=minimal'})
        if kod >= 400: raise Xeta('FACTS: bəyannamənin sənədləri yazılmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))

    def gomruk_fayl(self, tid, mid, x, pdfler):
        sahe = {'magaza_id': mid, 'tapsiriq_id': tid, 'idxal': False, 'gb_id': x['id'], 'nomre': x['nomre'], 'tarix': x.get('t') or None, 'siyahi': {k: v for k, v in x.items() if k not in ('img',)},
                'pdfler': [base64.b64encode(b).decode() for b in pdfler]}
        kod, hd, j = self.h.sorgu('POST', '/rest/v1/gomruk_fayllar?on_conflict=magaza_id,gb_id', sahe, {**self._bh(), 'Prefer': 'resolution=merge-duplicates,return=minimal'})
        if kod >= 400: raise Xeta('FACTS: bəyannamə faylı yazılmadı: ' + mesaj_cixar(j, f'HTTP {kod}'))

    def yaz(self, tid, sahe, sert=None):
        sahe = dict(sahe); sahe['yenilenib'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        q = f'/rest/v1/vergi_tapsiriqlar?id=eq.{tid}' + (f'&status=eq.{sert}' if sert else '')
        kod, hd, j = self.h.sorgu('PATCH', q, sahe, {**self._bh(), 'Prefer': 'return=representation'})
        if kod >= 400: raise Xeta('FACTS: tapşırıq yenilənmədi: ' + mesaj_cixar(j, f'HTTP {kod}'))
        return j or []


# ---------------------------------------------------------------- tapşırıq icrası
class Icraci:
    def __init__(self, facts, vergi_baza=VERGI, log=print, kod_cb=None, banklar=None):
        self.f = facts; self.vb = vergi_baza; self.log = log; self.sess = {}; self.gsess = {}   # uid → Vergi / Gomruk
        self.banklar = banklar or (lambda: [])   # köməkçidə saxlanmış bank girişləri (şifrələr yalnız bu kompüterdə)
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
                if t['nov'] == 'bank_imza': self._bank_imza(t, p, tel, uid); continue
                if t['nov'] in ('bank_budce', 'bank_budce_imza', 'bank_budce_sil', 'bank_budce_st'): self._bank_budce(t, p, tel, uid); continue
                if t['nov'] == 'bank_cixaris': self._bank_cixaris(t, p, tel, uid); continue
                if t['nov'] == 'abb_cixaris': self._abb_cixaris(t, p, tel, uid); continue
                if t['nov'] == 'bank_kocurme_st': self._kocurme_st(t, p, tel, uid); continue
                if t['nov'] == 'bank_kocurme_web': self._kocurme_web(t, p, tel, uid); continue
                if t['nov'] in ('bank_maas', 'bank_maas_imza', 'bank_maas_sil', 'bank_maas_st'): self._bank_maas(t, p, tel, uid); continue   # veb-kabinet: Asan İmza (PIN1 giriş, PIN2 imza — sahibkarda)
                if t['nov'].startswith('bank_'): self._bank(t, p); continue   # B2B tapşırıqları Asan İmza istəmir
                if t['nov'] == 'gomruk_gb': self._gomruk(t, p, tel, uid); continue
                if t['nov'] not in ('gelen_qaimeler', 'edv_depozit', 'edv_cixaris', 'qaime_mallari', 'qaime_paket', 'shv', 'mektublar', 'mektub', 'edv_evez'): raise Xeta(f"Bu köməkçi versiyası '{t['nov']}' tapşırığını bilmir — köməkçini yeniləyin")
                v = self._sessiya(t, tel, uid)
                if t['nov'] == 'gelen_qaimeler': self._gelen(t, p, v)
                elif t['nov'] == 'qaime_mallari': self._mallar(t, p, v)
                elif t['nov'] == 'qaime_paket': self._paket(t, p, v)
                elif t['nov'] == 'edv_cixaris': self._edv_cixaris(t, p, v)
                elif t['nov'] == 'shv': self._shv(t, p, v)
                elif t['nov'] == 'mektublar': self._mektublar(t, p, v)
                elif t['nov'] == 'edv_evez': self._edv_evez(t, p, v)
                elif t['nov'] == 'mektub': self._mektub(t, p, v)
                else: self._depozit(t, p, v)
            except Xeta as e:
                self.log(f"Tapşırıq #{t['id']}: {e}"); self.f.yaz(t['id'], {'status': 'xeta', 'mesaj': str(e), 'kod': None})
            except Exception as e:  # gözlənilməz
                self.log(f"Tapşırıq #{t['id']}: gözlənilməz xəta {e!r}"); self.f.yaz(t['id'], {'status': 'xeta', 'mesaj': f'Gözlənilməz xəta: {e}', 'kod': None})
        return n

    # ---------------- bank
    def _bank_girisleri(self, muhit=None, voen=None):
        # hər giriş bir şirkətə (VÖEN) bağlana bilər — başqa şirkətin bank hesabları görünməsin
        G = [g for g in self.banklar() if (not muhit or g.get('muhit') == muhit) and (not voen or not g.get('voen') or g.get('voen') == voen)]
        if not G: raise Xeta('Köməkçidə ' + ({'test': 'test ', 'real': 'real '}.get(muhit, '')) + 'bank girişi yoxdur — köməkçi pəncərəsində "Bank girişləri" düyməsi ilə əlavə edin')
        return [Birbank(g, self.log) for g in G]

    def _bw(self, t, tel, uid):
        """Birbank veb-kabinet sessiyası (Asan İmza PIN1 ilə). Hər imzalayanın öz sessiyası saxlanılır."""
        voen = re.sub(r'\D', '', str(t['voen'] or '')); dayan = lambda: self.f.status_al(t['id']) == 'legv'
        if not hasattr(self, 'bwsess'): self.bwsess = {}
        ks = f'{voen}:{uid or ""}'; w = self.bwsess.get(ks)
        if not w or not w.canli():
            if not tel or not uid: raise Xeta('Asan İmza nömrəsi və ID yoxdur — FACTS-da şirkətin Asan İmza məlumatını doldurun')
            w = BirbankWeb(self.log)
            def bildir(k):
                self.kod_cb(k, voen)
                self.f.yaz(t['id'], {'status': 'asan', 'kod': k, 'mesaj': f'Birbank-a giriş: telefonda PIN1. Yoxlama kodu: {k}'})
            try: w.daxil_ol(tel, uid, voen, kod_bildir=bildir, dayan=dayan)
            finally: self.kod_cb(None, voen)
            self.bwsess[ks] = w
            self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': 'Daxil olundu'})
            time.sleep(8)
        return w

    def _gpp_xerite(self):
        if not hasattr(self, 'gppx'):
            try: self.gppx = json.load(open(os.path.join(KONF_DIR, 'hop_kodlar.json'), encoding='utf-8'))
            except Exception: self.gppx = {}
        return self.gppx

    def _kocurme_web(self, t, p, tel, uid):
        """Təchizatçıya köçürmə veb-kabinetdə (PIN1 girişi) İMZASIZ yaradılır: əsas — alanın hesabına, ƏDV — bank özü ayrıca ƏDV köçürməsi yaradır.
        Balans çatmırsa bank "davam edilsin?" soruşur — cavabı FACTS-da istifadəçi verir. İmzanı sahibkar telefonda verir."""
        import queue as _q
        dayan = lambda: self.f.status_al(t['id']) == 'legv'
        O = p.get('odenisler') or []
        if not O: raise Xeta('Köçürmə yoxdur')
        w = self._bw(t, tel, uid); N = []
        kn = w.kanal()
        try:
            for i, o in enumerate(O, 1):
                if dayan(): break
                ad = (o.get('alan') or {}).get('ad') or ''
                self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': f"Bankda köçürmə yaradılır {i}/{len(O)}: {ad} · {float(o['mebleg']):.2f}" + (f" + ƏDV {float(o.get('edv') or 0):.2f}" if float(o.get('edv') or 0) > 0 else '')})
                try:
                    pk, no = w.kocurme_yarat(o['payer_iban'], o['alan'], o['mebleg'], o['teyinat'], o.get('edv') or 0, o.get('edv_teyinat'), (o.get('alan') or {}).get('bank_kod'))
                    son, bitdi, xeta, qeyd = time.time() + 150, False, None, []
                    while time.time() < son and not bitdi and not xeta:
                        if dayan(): xeta = 'Ləğv edildi'; break
                        try: msj = kn.q.get(timeout=3) if kn else None
                        except _q.Empty: msj = None
                        if not msj:
                            if not kn and time.time() > son - 120: break   # kanal yoxdursa — siyahıdan yoxlanılacaq
                            continue
                        if pk and msj.get('processKey') and str(msj.get('processKey')) != pk: continue
                        kod, st, ms = str(msj.get('code') or ''), str(msj.get('status') or ''), str(msj.get('message') or '')
                        if kod == 'CONTINUE_OR_NOT' and (msj.get('data') or {}).get('uuid'):
                            self.f.yaz(t['id'], {'status': 'sual', 'mesaj': f'{ad}: {ms or "Hesabda balans çatmır"} — davam edilsin? (pul hesaba gələndə ödəniş gedəcək)'})
                            cv, son2 = None, time.time() + 110
                            while time.time() < son2:
                                time.sleep(2); st2 = self.f.status_al(t['id'])
                                if st2 in ('davam', 'dayan', 'legv'): cv = st2; break
                            w.kocurme_davam(msj['data']['uuid'], cv == 'davam')
                            if cv != 'davam': xeta = 'Balans çatmır — davam edilmədi, köçürmə yaradılmadı'; break
                            qeyd.append('balans çatmır — davam edildi, pul gələndə gedəcək')
                            self.f.yaz(t['id'], {'status': 'isleyir', 'mesaj': f'{ad}: davam edildi'})
                        elif st == 'ERROR' or kod in ('TIMEOUT', 'ERROR'): xeta = ms or kod
                        elif kod == 'COMPLETED' or (kod == 'TRANSFER_CREATE_SUCCESS' and not float(o.get('edv') or 0) > 0): bitdi = True
                    # yaradılmış köçürmələri siyahıdan tap (nömrə ilə)
                    # ƏDV köçürməsini bank bir az sonra yaradır — siyahıda görünənədək bir neçə dəfə yoxla
                    e = v = None
                    for _ in range(8):
                        T = {str(x.get('transferNo')): x for x in w.kocurme_tarixce(50)}
                        e, v = T.get(no), T.get(no + 'EDV')
                        if e and (v or not float(o.get('edv') or 0) > 0): break
                        time.sleep(4)
                    if not e: raise Xeta(xeta or 'Köçürmə bankda tapılmadı')
                    N.append({'gid': o.get('gid'), 'alan': o['alan'], 'mebleg': o['mebleg'], 'edv': o.get('edv') or 0, 'no': no, 'id': e.get('id'),
                              'edv_id': (v or {}).get('id'), 'payer_iban': o['payer_iban'], 'ok': True, 'muhit': 'real', 'qeyd': '; '.join(qeyd),
                              **({'edv_xeta': 'ƏDV köçürməsi tapılmadı'} if float(o.get('edv') or 0) > 0 and not v else {})})
                except Xeta as e:
                    N.append({'gid': o.get('gid'), 'alan': o.get('alan'), 'mebleg': o.get('mebleg'), 'payer_iban': o.get('payer_iban'), 'ok': False, 'xeta': str(e)}); self.log(str(e))
        finally:
            if kn: kn.bagla()
        try: A = [{'iban': (x.get('payee') or {}).get('iban'), 'ad': (x.get('payee') or {}).get('name'), 'voen': (x.get('payee') or {}).get('tin'), 'bank': ((x.get('payee') or {}).get('bank') or {}).get('name'), 'tarix': x.get('createdDate')} for x in w.kocurme_tarixce(200)]
        except Xeta: A = []
        ok = sum(1 for x in N if x['ok'])
        msj = (f'{ok} köçürmə bankda yaradıldı — telefonda imzalayın' if ok else 'Köçürmə yaradılmadı') + (f' · {len(N) - ok} alınmadı' if 0 < ok < len(N) else '')
        self.f.yaz(t['id'], {'status': 'bitdi' if ok else 'xeta', 'kod': None, 'netice': {'kocurmeler': N, 'alanlar': A, 'versiya': VERSIYA},
                             'mesaj': msj if ok else (N[0].get('xeta') if N else msj)})

    def _kocurme_st(self, t, p, tel, uid):
        """Veb-kabinetdə yaradılmış köçürmələr hələ imza gözləyirmi (yalnız oxuyur). Siyahıda yoxdursa — imzalanıb və ya bankda silinib."""
        w = self._bw(t, tel, uid); K = p.get('kocurmeler') or []
        if not K: raise Xeta('Yoxlanılacaq köçürmə yoxdur')
        if any(not x.get('id') and x.get('ref') for x in K):   # id-si yazılmamış köçürmələr (məs. ƏDV hissəsi) — nömrəyə görə tap
            T = {str(z.get('transferNo')): z for z in w.kocurme_tarixce(200)}
            K = [{**x, 'id': x.get('id') or (T.get(str(x.get('ref'))) or {}).get('id')} for x in K]
            K = [x for x in K if x.get('id')]
            if not K: raise Xeta('Köçürmələr bankda tapılmadı')
        if self.f.status_al(t['id']) == 'legv': return
        self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': f'{len(K)} köçürmənin statusu oxunur'})
        qalan = w.gozleyen_varmi([x['id'] for x in K])
        S = [{**x, 'ok': True, 'cavab': {'status': 'IMZA_GOZLEYIR' if qalan.get(str(x['id'])) else 'IMZALANDI'}} for x in K]
        g = sum(1 for z in S if z['cavab']['status'] == 'IMZA_GOZLEYIR')
        self.f.yaz(t['id'], {'status': 'bitdi', 'kod': None, 'netice': {'statuslar': S}, 'mesaj': f'{len(S)} köçürmə yoxlandı — {g} imza gözləyir'})

    def _abb_cixaris(self, t, p, tel, uid):
        """ABB çıxarışları (Excel). Fayl FACTS-da bank çıxarışı kimi yüklənir. Yalnız oxuyur."""
        import base64
        voen = re.sub(r'\D', '', str(t['voen'] or '')); dayan = lambda: self.f.status_al(t['id']) == 'legv'
        if not hasattr(self, 'abbsess'): self.abbsess = {}
        ks = f'{voen}:{uid or ""}'; w = self.abbsess.get(ks)
        if not w or not w.canli():
            if not tel or not uid: raise Xeta('Asan İmza nömrəsi və ID yoxdur — FACTS-da şirkətin Asan İmza məlumatını doldurun')
            w = AbbWeb(self.log)
            def bildir(k):
                self.kod_cb(k, voen)
                self.f.yaz(t['id'], {'status': 'asan', 'kod': k, 'mesaj': f'ABB-yə giriş: telefonda PIN1. Yoxlama kodu: {k}'})
            try: w.daxil_ol(tel, uid, voen, kod_bildir=bildir, dayan=dayan)
            finally: self.kod_cb(None, voen)
            self.abbsess[ks] = w
        a, b = p.get('a'), p.get('b'); L = [str(x).replace(' ', '').upper() for x in p.get('hesablar') or []]
        if not L: raise Xeta('Hesab seçilməyib')
        A = w.hesablar(); H = []
        for i, iban in enumerate(L, 1):
            self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': f'Çıxarış hazırlanır {i}/{len(L)}: {iban[-4:]} · {a} — {b}'})
            h = next((x for x in A if iban in (str(x.get('iban') or '').upper(), str(x.get('accountNo') or ''))), None)
            if not h: H.append({'iban': iban, 'ok': False, 'xeta': 'Bu hesab ABB kabinetində tapılmadı'}); continue
            try: H.append({'iban': iban, 'ok': True, 'fayl': base64.b64encode(w.cixaris(str(h['accountNo']), a, b, dayan)).decode(), 'bank_qaliq': h.get('currentBalance')})
            except Xeta as e: H.append({'iban': iban, 'ok': False, 'xeta': str(e)}); self.log(str(e))
        ok = sum(1 for x in H if x.get('ok'))
        self.f.yaz(t['id'], {'status': 'bitdi' if ok else 'xeta', 'kod': None, 'netice': {'hesablar': H, 'a': a, 'b': b},
                             'mesaj': f'{ok} hesabın çıxarışı alındı' if ok else (H[0].get('xeta') if H else 'Çıxarış yoxdur')})

    def _bank_cixaris(self, t, p, tel, uid):
        """Seçilmiş hesabların çıxarışı Birbank-dan (yalnız oxuyur). Nəticə FACTS-da bank çıxarışı kimi yüklənir."""
        w = self._bw(t, tel, uid); a, b = p.get('a'), p.get('b'); H = []
        if self.f.status_al(t['id']) == 'legv': return
        L = [str(x).replace(' ', '').upper() for x in p.get('hesablar') or []]
        if not L: raise Xeta('Hesab seçilməyib')
        for i, iban in enumerate(L, 1):
            self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': f'Çıxarış oxunur {i}/{len(L)}: {iban[-4:]} · {a} — {b}'})
            if self.f.status_al(t['id']) == 'legv': return
            try: H.append({**w.cixaris(iban, a, b, dayan=lambda: self.f.status_al(t['id']) == 'legv'), 'ok': True})
            except Xeta as e: H.append({'iban': iban, 'ok': False, 'xeta': str(e)}); self.log(str(e))
        try: B = {str(x.get('iban') or '').upper(): x.get('balance') for x in w.hesablar()}
        except Xeta: B = {}
        for x in H: x['bank_qaliq'] = B.get(x.get('iban'))
        n = sum(len(x.get('setirler') or []) for x in H if x.get('ok'))
        ok = sum(1 for x in H if x.get('ok'))
        self.f.yaz(t['id'], {'status': 'bitdi' if ok else 'xeta', 'kod': None, 'netice': {'hesablar': H, 'a': a, 'b': b},
                             'mesaj': f'{ok} hesabın çıxarışı oxundu — {n} əməliyyat' if ok else (H[0].get('xeta') if H else 'Çıxarış yoxdur')})

    def _bank_budce(self, t, p, tel, uid):
        """Büdcə ödənişləri bankın daxili HÖP xidməti ilə: yaratma (imzasız) və ya imzaya göndərmə (PIN2 sahibkarda)."""
        voen = re.sub(r'\D', '', str(t['voen'] or '')); dayan = lambda: self.f.status_al(t['id']) == 'legv'
        w = self._bw(t, tel, uid)
        if t['nov'] in ('bank_budce_sil', 'bank_maas_sil'):
            S = []
            for i in [int(x) for x in p.get('ids') or []]:
                try: (w.gpp_sil if t['nov'] == 'bank_budce_sil' else w.maas_sil)(i); S.append({'id': i, 'ok': True})
                except Xeta as e: S.append({'id': i, 'ok': False, 'xeta': str(e)}); self.log(str(e))
            ok = sum(1 for x in S if x['ok'])
            self.f.yaz(t['id'], {'status': 'bitdi' if ok else 'xeta', 'kod': None, 'netice': {'silinen': S},
                                 'mesaj': f'{ok} ödəniş bankda silindi' if ok else (S[0]['xeta'] if S else 'Silinəcək ödəniş yoxdur')})
            return
        if t['nov'] == 'bank_budce_st':   # yalnız statusları oxu (heç nə dəyişmir)
            L = {str(x.get('id')): x for x in w.gpp_siyahi(200)}
            S = [{'id': i, 'status': ((L.get(str(i)) or {}).get('state') or (L.get(str(i)) or {}).get('frontState') or 'YOXDUR')} for i in [int(x) for x in p.get('ids') or []]]
            self.f.yaz(t['id'], {'status': 'bitdi', 'kod': None, 'netice': {'statuslar': S}, 'mesaj': f'{len(S)} ödənişin statusu yeniləndi'})
            return
        if t['nov'] == 'bank_budce':
            iban = str(p.get('iban') or '').replace(' ', '').upper()
            if not iban: raise Xeta('Göndərənin hesabı seçilməyib')
            X = self._gpp_xerite(); N = []; L = p.get('setirler') or []
            for i, x in enumerate(L, 1):
                if dayan(): break
                self.f.yaz(t['id'], {'status': 'isleyir', 'mesaj': f"Bankda yaradılır {i}/{len(L)}: {x.get('kod')} · {float(x.get('mebleg') or 0):.2f}"})
                try:
                    r = w.budce_yarat(voen, iban, x['kod'], x['mebleg'], X)
                    N.append({**x, 'ok': True, 'id': r.get('id'), 'no': r.get('transferNo'), 'fee': r.get('chargeAmount'), 'status': r.get('frontState'), 'nov': r.get('_nov'), 'teyinat': r.get('_teyinat'), 'iban': iban})
                except Xeta as e:
                    N.append({**x, 'ok': False, 'xeta': str(e)}); self.log(str(e))
            try:
                os.makedirs(KONF_DIR, exist_ok=True); json.dump(X, open(os.path.join(KONF_DIR, 'hop_kodlar.json'), 'w', encoding='utf-8'), ensure_ascii=False)
            except Exception: pass
            ok = sum(1 for x in N if x['ok'])
            self.f.yaz(t['id'], {'status': 'bitdi' if ok else 'xeta', 'kod': None, 'netice': {'odenisler': N},
                                 'mesaj': (f'{ok} büdcə ödənişi bankda yaradıldı — imza gözləyir' + (f' · {len(N) - ok} alınmadı' if ok < len(N) else '')) if ok else (N[0]['xeta'] if N else 'Ödəniş yoxdur')})
            return
        ids = [int(i) for i in p.get('ids') or []]
        if not ids: raise Xeta('Ödəniş seçilməyib')
        info = w.gpp_imza_info(ids); tid = info.get('transactionId'); k = info.get('verificationCode') or ''
        if not tid: raise Xeta('Birbank: imzaya hazırlıq alınmadı')
        self.kod_cb(k, voen); self.f.yaz(t['id'], {'status': 'asan', 'kod': k, 'mesaj': f'Telefonda PIN2. Yoxlama kodu: {k}'})
        xeta = None
        try: w.h.zaman = 200; w.gpp_imza(ids, tid)
        except Xeta as e: xeta = str(e)
        finally: w.h.zaman = 40; self.kod_cb(None, voen)
        try: L = {str(x.get('id')): x for x in w.gpp_siyahi()}
        except Xeta: L = {}
        st = lambda y: (y or {}).get('state') or (y or {}).get('frontState')
        S = [{'id': i, 'status': st(L.get(str(i))), 'no': (L.get(str(i)) or {}).get('transferNo')} for i in ids]
        imz = sum(1 for x in S if x['status'] and x['status'] != 'CREATED')
        self.f.yaz(t['id'], {'status': 'bitdi' if imz or not xeta else 'xeta', 'kod': None, 'netice': {'statuslar': S},
                             'mesaj': f'{imz} ödəniş imzalandı' if imz else (xeta or 'İmza təsdiqlənmədi — ödəniş imza gözləyir')})

    def _bank_maas(self, t, p, tel, uid):
        """Əmək haqqı: Kapital Bank əmək haqqı layihəsində kartlara mədaxil paketi (imzasız) və ya onun imzası (PIN2 sahibkarda)."""
        voen = re.sub(r'\D', '', str(t['voen'] or ''))
        w = self._bw(t, tel, uid)
        if t['nov'] in ('bank_budce_sil', 'bank_maas_sil'):
            S = []
            for i in [int(x) for x in p.get('ids') or []]:
                try: (w.gpp_sil if t['nov'] == 'bank_budce_sil' else w.maas_sil)(i); S.append({'id': i, 'ok': True})
                except Xeta as e: S.append({'id': i, 'ok': False, 'xeta': str(e)}); self.log(str(e))
            ok = sum(1 for x in S if x['ok'])
            self.f.yaz(t['id'], {'status': 'bitdi' if ok else 'xeta', 'kod': None, 'netice': {'silinen': S},
                                 'mesaj': f'{ok} ödəniş bankda silindi' if ok else (S[0]['xeta'] if S else 'Silinəcək ödəniş yoxdur')})
            return
        if t['nov'] == 'bank_maas_st':   # imza gözləyən paketlərin siyahısına görə: siyahıda yoxdursa — imzalanıb və ya silinib
            qalan = {x.get('batchId') for x in w.maas_paketleri()}
            S = [{'id': i, 'status': 'CREATED' if i in qalan else 'SIGNED'} for i in [int(x) for x in p.get('ids') or []]]
            self.f.yaz(t['id'], {'status': 'bitdi', 'kod': None, 'netice': {'statuslar': S}, 'mesaj': f'{len(S)} paketin statusu yeniləndi'})
            return
        if t['nov'] == 'bank_maas':
            iban = str(p.get('iban') or '').replace(' ', '').upper()
            if not iban: raise Xeta('Göndərənin hesabı seçilməyib')
            fayl = base64.b64decode(p.get('fayl') or '')
            if not fayl: raise Xeta('Əmək haqqı faylı yoxdur')
            self.f.yaz(t['id'], {'status': 'isleyir', 'mesaj': f"Bankda əmək haqqı paketi yaradılır: {p.get('say')} işçi · {float(p.get('cem') or 0):.2f}"})
            r = w.maas_yarat(iban, fayl, p.get('cem') or 0)
            self.f.yaz(t['id'], {'status': 'bitdi', 'kod': None, 'netice': {'paket': {'id': r.get('batchId'), 'no': r.get('custBatchNo'), 'say': r.get('batchEntryCount') or p.get('say'), 'cem': r.get('fullAmount') or p.get('cem'), 'fee': r.get('commission'), 'iban': iban}},
                                 'mesaj': f"Əmək haqqı paketi bankda yaradıldı ({r.get('custBatchNo') or ''}) — imza gözləyir"})
            return
        ids = [int(i) for i in p.get('ids') or []]
        if not ids: raise Xeta('Paket seçilməyib')
        info = w.maas_imza(ids); tid = info.get('transactionId'); k = info.get('verificationCode') or ''
        if not tid: raise Xeta('Birbank: imzaya hazırlıq alınmadı')
        self.kod_cb(k, voen); self.f.yaz(t['id'], {'status': 'asan', 'kod': k, 'mesaj': f'Telefonda PIN2. Yoxlama kodu: {k}'})
        xeta = None
        try: w.h.zaman = 200; w.maas_imza_tesdiq(ids, tid)
        except Xeta as e: xeta = str(e)
        finally: w.h.zaman = 40; self.kod_cb(None, voen)
        try: qalan = {x.get('batchId') for x in w.maas_paketleri()}
        except Xeta: qalan = set(ids)
        S = [{'id': i, 'status': 'CREATED' if i in qalan else 'SIGNED'} for i in ids]
        imz = sum(1 for x in S if x['status'] == 'SIGNED')
        self.f.yaz(t['id'], {'status': 'bitdi' if imz or not xeta else 'xeta', 'kod': None, 'netice': {'statuslar': S},
                             'mesaj': f'{imz} əmək haqqı paketi imzalandı' if imz else (xeta or 'İmza təsdiqlənmədi — paket imza gözləyir')})

    def _bank_imza(self, t, p, tel, uid):
        voen = re.sub(r'\D', '', str(t['voen'] or '')); dayan = lambda: self.f.status_al(t['id']) == 'legv'
        if not hasattr(self, 'bwsess'): self.bwsess = {}
        ks = f'{voen}:{uid or ""}'; w = self.bwsess.get(ks)   # hər imzalayanın (Asan İmza) öz sessiyası
        if not w or not w.canli():
            if not tel or not uid: raise Xeta('Asan İmza nömrəsi və ID yoxdur — FACTS-da şirkətin Asan İmza məlumatını doldurun')
            w = BirbankWeb(self.log)
            def bildir(k):
                self.kod_cb(k, voen)
                self.f.yaz(t['id'], {'status': 'asan', 'kod': k, 'mesaj': f'Birbank-a giriş: telefonda PIN1. Yoxlama kodu: {k}'})
            try: w.daxil_ol(tel, uid, voen, kod_bildir=bildir, dayan=dayan)
            finally: self.kod_cb(None, voen)
            self.bwsess[ks] = w
            self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': 'Daxil olundu — imzaya hazırlanır…'})
            time.sleep(8)   # Asan İmza PIN1 sessiyasını bağlasın, sonra PIN2 sorğusu getsin
        K = p.get('kocurmeler') or []
        self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': 'İmza gözləyən köçürmələr oxunur…'})
        L = w.gozleyenler(); tid = lambda y: y.get('id') or y.get('transferId')
        var = {str(tid(y)) for y in L}
        tap = []
        for x in K:
            v = re.sub(r'\D', '', str(x.get('voen') or '')); ib = str(x.get('iban') or '').replace(' ', '').upper()
            cem, edv = round(float(x.get('mebleg') or 0), 2), round(float(x.get('edv') or 0), 2); esas = round(cem - edv, 2)
            ad = x.get('ad') or v
            ref = str(x.get('ref') or '').strip()
            if ref:   # bankdakı sənəd nömrəsi: əsas — "MVrQ8Jr7", ƏDV — "MVrQ8Jr7EDV"
                def refde(rv):
                    R = [y for y in L if BirbankWeb._deyer_var(y, rv)]
                    if len(R) != 1: raise Xeta(f"{ad}: {rv} — imza gözləyənlər arasında {'bir neçə köçürmədə var' if R else 'yoxdur'}")
                    return tid(R[0])
                x['id'] = refde(ref); x['edv_id'] = refde(ref + 'EDV') if edv > 0 else None
            for k in ('id', 'edv_id'):   # əl ilə yazılmış bank nömrəsi — imza gözləyənlər arasında olmalıdır
                if x.get(k) and str(x[k]) not in var: raise Xeta(f"{ad}: № {x[k]} imza gözləyən köçürmələr arasında yoxdur")
            # bankda əsas və ƏDV ayrı köçürmələrdir: əsas — alanın cari hesabına, ƏDV — ƏDV depozitinə (alanın VÖEN-i ilə)
            if not x.get('id'):
                E = [y for y in L if BirbankWeb._uygun(y, v, ib, esas if edv > 0 else cem)]
                if len(E) != 1: raise Xeta(f"{ad}: əsas {esas if edv > 0 else cem:.2f} — imza gözləyənlər arasında {'bir neçə uyğun köçürmə var — bank nömrəsini yazın' if E else 'uyğun köçürmə yoxdur'}")
                x['id'] = tid(E[0])
            if edv > 0 and not x.get('edv_id'):
                V = [y for y in L if BirbankWeb._uygun(y, v, '', edv) and str(tid(y)) != str(x['id'])]
                if len(V) != 1: raise Xeta(f"{ad}: ƏDV {edv:.2f} — imza gözləyənlər arasında {'bir neçə uyğun köçürmə var — bank nömrəsini yazın' if V else 'uyğun köçürmə yoxdur'}")
                x['edv_id'] = tid(V[0])
            tap.append(f"{ad}: № {x['id']}" + (f" + ƏDV № {x['edv_id']}" if x.get('edv_id') else ''))
        if tap: self.f.yaz(t['id'], {'status': 'isleyir', 'mesaj': 'Tapıldı: ' + '; '.join(tap)})
        ids = [i for x in K for i in (x.get('id'), x.get('edv_id')) if i]
        kn = w.kanal()   # bank "balans çatmır — davam edilsin?" sualını və nəticəni bu kanalla göndərir
        import queue as _q
        try:
            r_ = w.imzaya_gonder(ids); pk = str((r_ or {}).get('processKey') or '')
            self.f.yaz(t['id'], {'status': 'isleyir', 'mesaj': 'İmzaya göndərildi — telefonda PIN2', 'kod': None})
            son, qalan, xeta, qeyd = time.time() + 240, {str(i): True for i in ids}, None, []
            yox = time.time() + 6
            while time.time() < son and any(qalan.values()):
                if dayan(): break
                try: msj = kn.q.get(timeout=3) if kn else None
                except _q.Empty: msj = None
                if msj:
                    if pk and msj.get('processKey') and str(msj.get('processKey')) != pk: continue
                    kod, st, ms = str(msj.get('code') or ''), str(msj.get('status') or ''), str(msj.get('message') or '')
                    if kod == 'SIGN_TOTAL_BALANCE' and (msj.get('data') or {}).get('uuid'):
                        # bank soruşur: balans çatmır — davam edilsin? Cavabı FACTS-da istifadəçi verir
                        self.f.yaz(t['id'], {'status': 'sual', 'mesaj': f'{ms or "Hesabda balans çatmır"} — davam edilsin? (pul hesaba gələndə ödəniş gedəcək)'})
                        cv, son2 = None, time.time() + 110
                        while time.time() < son2:
                            time.sleep(2); st2 = self.f.status_al(t['id'])
                            if st2 in ('davam', 'dayan', 'legv'): cv = st2; break
                        w.davam(msj['data']['uuid'], cv == 'davam')
                        if cv != 'davam':
                            self.f.yaz(t['id'], {'status': 'bitdi', 'mesaj': 'Dayandırıldı — köçürmə imza gözləyir', 'kod': None}); return
                        qeyd.append('balans çatmır — davam edildi, pul gələndə gedəcək')
                        self.f.yaz(t['id'], {'status': 'isleyir', 'mesaj': 'Davam edildi — telefonda PIN2'})
                    elif st == 'ERROR': xeta = ms or kod or 'bank xətası'; break
                    elif kod == 'COMPLETED' or st == 'SUCCESS': qeyd.append(ms or 'tamamlandı')
                    continue
                if time.time() >= yox:
                    yox = time.time() + 6
                    try: qalan = w.gozleyen_varmi(ids)
                    except Xeta: break
        finally:
            if kn: kn.bagla()
        if xeta: raise Xeta(f'Birbank: {xeta}')
        S = [{**x, 'ok': True, 'cavab': {'status': 'IMZA_GOZLEYIR' if qalan.get(str(x['id'])) else 'IMZALANDI'}} for x in K]
        imz = sum(1 for z in S if z['cavab']['status'] == 'IMZALANDI')
        self.f.yaz(t['id'], {'status': 'bitdi', 'netice': {'imza': _sade(r_), 'statuslar': S}, 'kod': None,
                             'mesaj': (f'{imz} köçürmə imzalandı' if imz else 'İmza təsdiqlənmədi — köçürmə imza gözləyir') + (' · ' + '; '.join(dict.fromkeys(qeyd)) if qeyd else '')})

    def _bank(self, t, p):
        if t['nov'] == 'bank_yoxla':
            N = []
            for b in self._bank_girisleri(voen=t['voen']):
                try: N.append({'ad': b.g.get('ad'), 'muhit': b.muhit, 'ok': True, 'hesablar': [{k: x[k] for k in ('iban', 'valyuta', 'qaliq')} for x in b.hesablar()]})
                except Xeta as e: N.append({'ad': b.g.get('ad'), 'muhit': b.muhit, 'ok': False, 'xeta': str(e)})
            ok = sum(1 for x in N if x['ok'])
            self.f.yaz(t['id'], {'status': 'bitdi' if ok else 'xeta', 'netice': {'girisler': N}, 'kod': None,
                                 'mesaj': f'{ok} bank girişi işləyir' + (f', {len(N) - ok} işləmir' if ok < len(N) else '') if ok else N[0]['xeta']})
            return
        if t['nov'] == 'bank_status':
            S = []
            B = {b.muhit: b for b in self._bank_girisleri(voen=t['voen'])}
            for x in p.get('kocurmeler') or []:
                b = B.get(x.get('muhit') or 'real') or next(iter(B.values()))
                try: S.append({**x, 'cavab': _sade(b.status(x['id'])), 'ok': True})
                except Xeta as e: S.append({**x, 'ok': False, 'xeta': str(e)})
            self.f.yaz(t['id'], {'status': 'bitdi', 'netice': {'statuslar': S}, 'mesaj': f'{len(S)} köçürmənin statusu oxundu', 'kod': None})
            return
        if t['nov'] != 'bank_kocurme': raise Xeta(f"Bu köməkçi versiyası '{t['nov']}' tapşırığını bilmir — köməkçini yeniləyin")
        test = bool(p.get('test')); B = self._bank_girisleri('test' if test else 'real', t['voen'])
        O = p.get('odenisler') or []; N = []
        for i, o in enumerate(O, 1):
            self.f.yaz(t['id'], {'status': 'isleyir', 'mesaj': f"Bankda köçürmə yaradılır {i}/{len(O)}: {o['alan']['ad']}", 'kod': None})
            iban = ''
            try:
                # ödəyən hesab: hansı girişə aiddirsə, o girişlə; test rejimində test girişinin ilk AZN hesabı
                b, iban = None, str(o.get('payer_iban') or '').replace(' ', '').upper()
                for bb in B:
                    H = bb.hesablar()
                    if test:   # FACTS-da seçilmiş test hesabı, yoxdursa ilk AZN hesabı
                        h = next((x for x in H if x['iban'] == iban and str(x['valyuta']).upper() == 'AZN'), None) or next((x for x in H if str(x['valyuta']).upper() == 'AZN'), None)
                        if h: b, iban = bb, h['iban']; break
                    elif any(x['iban'] == iban for x in H): b = bb; break
                if not b: raise Xeta('Test girişində AZN hesabı tapılmadı' if test else f'{iban or "Ödəyən hesab"} bu kompüterdəki heç bir Birbank girişinə aid deyil')
                no = o.get('no') or f"FACTS{t['id']}N{i}"
                r = b.kocurme(no, iban, o['mebleg'], o['teyinat'], o['alan'], o.get('budce_kod'), o.get('budce_sev'))
                x = {'gid': o.get('gid'), 'alan': o['alan'], 'mebleg': o['mebleg'], 'edv': o.get('edv') or 0, 'no': no, 'id': r.get('id'), 'processKey': r.get('processKey'), 'muhit': b.muhit, 'payer_iban': iban, 'ok': True}
                if float(o.get('edv') or 0) > 0:
                    try: e = b.edv(no, o['edv'], o.get('edv_teyinat')); x['edv_id'] = e.get('id')
                    except Xeta as e: x['edv_xeta'] = str(e)
                N.append(x)
            except Xeta as e:
                N.append({'gid': o.get('gid'), 'alan': o['alan'], 'mebleg': o['mebleg'], 'payer_iban': iban, 'ok': False, 'xeta': str(e)}); self.log(str(e))
        ok = sum(1 for x in N if x['ok'])
        msj = (f'{ok} köçürmə bankda yaradıldı — Birbank Biznesdə yoxlayıb imzalayın' if ok else 'Köçürmə yaradılmadı') + (f' · {len(N) - ok} alınmadı' if 0 < ok < len(N) else '')
        if any(x.get('edv_xeta') for x in N): msj += ' · ƏDV hissəsi bəzilərində yaradılmadı (nəticəyə baxın)'
        self.f.yaz(t['id'], {'status': 'bitdi' if ok else 'xeta', 'netice': {'kocurmeler': N, 'test': test, 'versiya': VERSIYA}, 'mesaj': msj if ok else (N[0].get('xeta') if N else msj), 'kod': None})
        self.log(f"Tapşırıq #{t['id']}: {msj}")

    def _mallar(self, t, p, v):
        """Dövrdəki qaimələrin içindəki malları toplayır (ildə bir dəfə kataloq üçün) — hər mal bir dəfə, son qiymətlə.
        İnternet kəsilsə gözləyir və davam edir; hər 10 qaimədən bir gediş FACTS-da saxlanır — köməkçi bağlansa da, "Davam et" ilə qaldığı yerdən davam edilir."""
        def yaz_(d):
            try: self.f.yaz(t['id'], d)
            except Exception: pass
        ck = {}
        if p.get('davam'):
            try: ck = (self.f.netice_al(p['davam']) or {}).get('yarimciq') or {}
            except Exception: ck = {}
        QS = ck.get('QS') or []; setirli = bool(p.get('setirler'))   # mal hərəkəti üçün: hər qaimənin mal sətirləri ayrıca
        M = ck.get('M') or {}; oxunan = set(ck.get('oxunan') or []); numune = ck.get('numune'); sehv = ck.get('sehv') or 0
        Q = [tuple(x) for x in ck['Q']] if ck.get('Q') else None
        if Q is None:
            Q = []
            for ist in (p.get('istiqamet') or ['gonderilen', 'gelen']):
                yaz_({'status': 'isleyir', 'mesaj': f"{'Göndərilən' if ist == 'gonderilen' else 'Gələn'} qaimələrin siyahısı oxunur…", 'kod': None})
                try: L = (v.gonderilen_qaimeler if ist == 'gonderilen' else v.gelen_qaimeler)(p['a'], p['b'], xam=True)
                except Xeta as e:
                    if ist == 'gonderilen' and len(p.get('istiqamet') or ['', '']) > 1: self.log(f'Göndərilən qaimələr oxunmadı: {e}'); continue
                    raise
                def _qt(x, ist=ist):
                    t_ = (x.get('sender') or {}) if ist == 'gelen' else (x.get('receiver') or x.get('buyer') or {'tin': x.get('receiverTin'), 'name': x.get('receiverName')})
                    return t_.get('tin') or '', (t_.get('name') or '').strip()
                Q += [(ist, x['id'], x.get('createdAt') or x.get('creationDate') or '', (x.get('sender') or {}).get('name') if ist == 'gelen' else None, x.get('sourceSystem') or 'avis',
                       str(x.get('serialNumber') or ''), *_qt(x), str(x.get('type') or ''))
                      for x in L if str(x.get('status') or '').lower() not in ('canceled', 'cancelled', 'deleted')]
        elif oxunan: self.log(f'Davam: {len(oxunan)}/{len(Q)} qaimə əvvəl oxunub')
        def saxla(msj):
            yaz_({'status': 'isleyir', 'mesaj': msj, 'netice': {'yarimciq': {'Q': Q, 'M': M, 'QS': QS, 'oxunan': sorted(oxunan), 'numune': numune, 'sehv': sehv}, 'gedis': [len(oxunan), len(Q)]}})
        saxla(f'Qaimələrin malları oxunur… {len(oxunan)}/{len(Q)}')
        for i, (ist, eid, tarix, satici, *mn) in enumerate(Q, 1):
            if eid in oxunan: continue
            S = None
            for c in range(45):   # internet kəsilərsə ~30 dəqiqəyə qədər gözlə
                try: S, xam = v.qaime_mallari(eid, (mn or ['avis'])[0]); break
                except Xeta as e:
                    if 'İnternet' in str(e) or 'HTTP 5' in str(e):
                        g = min(60, 5 * (c + 1))
                        saxla(f'İnternet bağlantısı yoxdur — {g} san. sonra yenidən yoxlanılacaq ({len(oxunan)}/{len(Q)} oxunub)'); time.sleep(g); continue
                    if 'sessiya' in str(e).lower(): saxla(f'Vergi sessiyası bitdi ({len(oxunan)}/{len(Q)} oxunub)'); raise Xeta('Vergi sessiyası bitdi — "Davam et" ilə qaldığı yerdən davam edin')
                    sehv += 1; S = []; break
            else:
                saxla(f'İnternet uzun müddət yoxdur ({len(oxunan)}/{len(Q)} oxunub)')
                raise Xeta('İnternet uzun müddət olmadı — iş dayandı. "Davam et" ilə qaldığı yerdən davam edin')
            if S and numune is None: numune = _sade(xam)
            if setirli and S:
                sn, tin, tad, tip = (list(mn[1:5]) + ['', '', '', ''])[:4]
                QS.append({'e': eid, 'i': ist, 't': str(tarix)[:10], 'sn': sn, 'v': tin, 'k': tad or satici or '', 'tip': tip,
                           's': [{'ad': m['ad'], 'kod': m.get('kod') or '', 'olcu': m.get('olcu') or '', 'm': m.get('miqdar') or 0, 'q': m.get('qiymet') or 0} for m in S]})
            for m in S or []:
                k = m['ad'].lower().strip(); o = M.get(k)
                if not o or tarix >= o['_t']: M[k] = {**m, '_t': tarix, 'say': (o['say'] if o else 0) + 1, 'ist': ist, 'satici': satici}
                else: o['say'] += 1
            oxunan.add(eid)
            if len(oxunan) % 10 == 0: saxla(f'Qaimələrin malları oxunur… {len(oxunan)}/{len(Q)}')
            time.sleep(0.25)
        mallar = sorted(({k: v_ for k, v_ in m.items() if k != '_t'} for m in M.values()), key=lambda m: m['ad'].lower())
        self.f.yaz(t['id'], {'status': 'bitdi' if mallar or not Q else 'xeta', 'kod': None, 'netice': {'mallar': mallar, 'qaime_say': len(Q), 'sehv': sehv, 'numune': numune, **({'qaimeler': QS} if setirli else {})},
                             'mesaj': f'{len(Q)} qaimədən {len(mallar)} müxtəlif mal tapıldı' + (f' · {sehv} qaimə oxunmadı' if sehv else '') if mallar or not Q else 'Qaimələrin içindən mal tanınmadı — nəticəni proqramçıya göndərin'})
        self.log(f"Tapşırıq #{t['id']}: {len(mallar)} mal")

    def _gomruk(self, t, p, tel, uid):
        """Gömrük bəyannamələri: dövrdəki GB-lər → yeni olanların ADOC faylları (PDF-lər) FACTS-a. PDF-lərin oxunması FACTS-da olur."""
        voen = t['voen']; dayan = lambda: self.f.status_al(t['id']) == 'legv'
        g = self.gsess.get(uid) if uid else None
        if not g or not g.token or g.voen != voen:
            if not tel or not uid: raise Xeta('Asan İmza nömrəsi və ID yoxdur — FACTS-da şirkətin Asan İmza məlumatını doldurun')
            g = Gomruk(self.log)
            def bildir(k):
                self.kod_cb(k, voen)
                self.f.yaz(t['id'], {'status': 'asan', 'kod': k, 'mesaj': f'Gömrük saytına giriş: telefonunuzda Asan İmza sorğusunu təsdiqləyin. Yoxlama kodu: {k}'})
            try: g.daxil_ol(tel, uid, voen, kod_bildir=bildir, dayan=dayan)
            finally: self.kod_cb(None, voen)
            self.gsess[uid] = g
        self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': 'Bəyannamələrin siyahısı oxunur…'})
        var = self.f.gomruk_var(t['magaza_id']) if not p.get('hamisi') else set()
        st = {'ok': 0, 'yeni': 0, 'sehv': []}
        def cb(x, yukle):
            if dayan(): raise Xeta('Tapşırıq ləğv edildi')
            if x['id'] in var or x['nov'].startswith('11'): return   # 11 — qısa idxal bəyannaməsi (QİB), əsas bəyannamə deyil
            st['yeni'] += 1
            self.f.yaz(t['id'], {'mesaj': f"Bəyannamə gətirilir: {x['nomre']} ({x['tarix']}) · {st['ok']} hazır"})
            try: self.f.gomruk_fayl(t['id'], t['magaza_id'], x, yukle()); st['ok'] += 1
            except Xeta as e: st['sehv'].append(f"{x['nomre']}: {e}"); self.log(str(e))
            time.sleep(0.5)
        try:
            cem = g.gez(p['a'], p['b'], cb)
            # malların sənədləri (Invoys, CMR, Müqavilə…) — sənədi hələ gətirilməmiş bəyannamələr üçün
            S_ = self.f.gomruk_sensiz(t['magaza_id']); sn = 0
            for i, y in enumerate(S_):
                if dayan(): raise Xeta('Tapşırıq ləğv edildi')
                self.f.yaz(t['id'], {'mesaj': f"Sənədlər gətirilir: {y['nomre']} ({i + 1}/{len(S_)})"})
                for c in range(3):   # gömrük saytı arabir bağlantını kəsir — gözləyib yenidən
                    try: L = g.senedler(y['nomre']); self.f.gomruk_sened_yaz(t['magaza_id'], y['gb_id'], L); sn += len(L); break
                    except Xeta as e:
                        if c == 2 or not any(z in str(e) for z in ('İnternet', 'HTTP 5', 'tanınmadı')): st['sehv'].append(f"{y['nomre']} sənədləri: {e}"); self.log(str(e)); break
                        self.log(f"Gömrük: {y['nomre']} sənədləri alınmadı ({e}) — {15 * (c + 1)} san. sonra yenidən"); time.sleep(15 * (c + 1))
                time.sleep(2)
            st['sened'] = sn
        except Xeta:
            g.token = None; raise
        finally: g.bagla()
        ok = st['ok']
        self.f.yaz(t['id'], {'status': 'bitdi' if ok or not st['yeni'] else 'xeta', 'kod': None, 'netice': {'say': ok, 'cem': cem, 'yeni': st['yeni'], 'sehv': st['sehv'][:20]},
                             'mesaj': (f'{ok} yeni bəyannamə gətirildi' if st['yeni'] else 'Yeni bəyannamə yoxdur') + (f" · {st.get('sened', 0)} sənəd" if st.get('sened') else '') + f' (dövrdə {cem} sətir)' + (f" · {len(st['sehv'])} alınmadı" if st['sehv'] else '')})
        self.log(f"Tapşırıq #{t['id']}: gömrük {ok}/{st['yeni']}")

    def _paket(self, t, p, v):
        """FACTS-da yazılmış qaimələrin paketi vergi kabinetinə yüklənir — qaimələr QARALAMA olur, göndərmək istifadəçinin işidir."""
        self.f.yaz(t['id'], {'status': 'isleyir', 'mesaj': f"Paket yüklənir: {p.get('ad')}", 'kod': None})
        pid = v.paket_yukle(p['ad'], base64.b64decode(p['zip']))
        n = {}
        for c in range(30):
            time.sleep(2); n = v.paket_netice(pid)
            if str(n.get('status') or '').lower() not in ('', 'new', 'processing', 'inprogress', 'in_progress', 'pending', 'uploaded'): break
        Q = []
        for x in n.get('invoices') or []:
            y = {'fayl': x.get('fileName'), 'ok': x.get('status') == 'ok', 'mesaj': x.get('message'), 'id': x.get('invoiceId'), 'mebleg': x.get('amount')}
            if y['ok'] and y['id']:
                try: y['seriya'] = v.qaime_bax(y['id']).get('serialNumber')
                except Xeta: pass
            Q.append(y)
        ok = sum(1 for x in Q if x['ok'])
        self.f.yaz(t['id'], {'status': 'bitdi' if ok else 'xeta', 'kod': None, 'netice': {'paket_id': pid, 'status': n.get('status'), 'qaimeler': Q, 'ids': p.get('ids'), 'say': ok, 'cem': n.get('totalCount')},
                             'mesaj': (f'{ok}/{n.get("totalCount") or len(Q)} qaimə vergi kabinetində QARALAMA kimi yaradıldı — kabinetdə yoxlayıb göndərin' if ok else 'Paket qəbul olunmadı: ' + '; '.join(filter(None, (x.get('mesaj') for x in Q))) or str(n.get('status')))})
        self.log(f"Tapşırıq #{t['id']}: paket {n.get('status')} ({ok})")

    def _gelen(self, t, p, v):
        gon = p.get('istiqamet') == 'gonderilen'; ad = 'Göndərilən' if gon else 'Gələn'
        self.f.yaz(t['id'], {'status': 'isleyir', 'mesaj': f"{ad} qaimələr oxunur ({p.get('a')} – {p.get('b')})…", 'kod': None})
        L = (v.gonderilen_qaimeler if gon else v.gelen_qaimeler)(p['a'], p['b'], irəli=lambda k: self.f.yaz(t['id'], {'mesaj': f'Oxunur… {k} qaimə'}))
        self.f.yaz(t['id'], {'status': 'bitdi', 'netice': {'qaimeler': L, 'say': len(L), 'voen': t['voen'], 'a': p['a'], 'b': p['b'], 'istiqamet': 'gonderilen' if gon else 'gelen', 'tam': bool(getattr(v, 'son_tam', False))},
                             'mesaj': f'{len(L)} {ad.lower()} qaimə oxundu', 'kod': None})
        self.log(f"Tapşırıq #{t['id']}: {len(L)} qaimə")

    def _edv_cixaris(self, t, p, v):
        """ƏDV depozit hesabının çıxarışı vergi kabinetindən (yalnız oxuyur, heç nə yaratmır)."""
        a, b = p.get('a'), p.get('b')
        if not a or not b: raise Xeta('Dövr seçilməyib')
        self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': f'ƏDV depozit çıxarışı oxunur: {a} — {b}'})
        L = v.depozit_cixaris(a, b, dayan=lambda: self.f.status_al(t['id']) == 'legv')
        if self.f.status_al(t['id']) == 'legv': return
        try: qal = v.depozit_qaliq()[0]
        except Xeta: qal = None
        self.f.yaz(t['id'], {'status': 'bitdi', 'kod': None, 'netice': {'setirler': L, 'qaliq': qal, 'a': a, 'b': b},
                             'mesaj': f'ƏDV depozit çıxarışı oxundu — {len(L)} əməliyyat'})

    def _edv_evez(self, t, p, v):
        a, b = p.get('a'), p.get('b'); ir = lambda m: self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': m})
        # 1) gələn qaimələr — FACTS-a yazılmaq üçün saxlanır
        ir(f'Gələn qaimələr oxunur: {a} — {b}')
        Q = v.gelen_qaimeler(a, b, irəli=lambda k: ir(f'Gələn qaimələr oxunur… {k}'))
        self.f.bitmis_yaz(t['magaza_id'], t.get('voen'), 'gelen_qaimeler', {'a': a, 'b': b}, {'qaimeler': Q, 'say': len(Q), 'voen': t.get('voen'), 'a': a, 'b': b, 'istiqamet': 'gelen', 'tam': bool(getattr(v, 'son_tam', False))}, f'{len(Q)} gələn qaimə oxundu')
        # 2) bəyannamələrin əvəzləşmə əlavələri
        N = v.edv_evez(a, b, ir=ir)
        try:   # eyni dövrün ƏDV depozit çıxarışı da (qarşı tərəfin depozitinə köçürmələr)
            self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': f'ƏDV depozit çıxarışı oxunur: {a} — {b}'})
            L = v.depozit_cixaris(a, b, dayan=lambda: self.f.status_al(t['id']) == 'legv')
            self.f.bitmis_yaz(t['magaza_id'], t.get('voen'), 'edv_cixaris', {'a': a, 'b': b}, {'setirler': L, 'a': a, 'b': b}, f'ƏDV depozit çıxarışı oxundu — {len(L)} əməliyyat')
        except Xeta as e: self.log(f'Depozit çıxarışı: {e}')
        self.f.yaz(t['id'], {'status': 'bitdi', 'kod': None, 'netice': {'a': a, 'b': b, **N}, 'mesaj': f"{len(N['beyannameler'])} bəyannamə, {len(N['setirler'])} qaimə sətri"})

    def _mektublar(self, t, p, v):
        a, b = p.get('a') or time.strftime('%Y-01-01'), p.get('b') or time.strftime('%Y-%m-%d')
        self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': 'Məktublar oxunur'})
        M = v.mektublar(a, b)
        var = self.f.mektub_var(t['magaza_id']); yeni = [x for x in M if str(x['id']) not in var]
        for i, x in enumerate(yeni, 1):   # hər məktubun mətni və qoşmaları da birbaşa gətirilir
            if self.f.status_al(t['id']) == 'legv': raise Xeta('Tapşırıq ləğv edildi')
            self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': f'Məktublar gətirilir {i}/{len(yeni)}'})
            try: self.f.mektub_yaz(t['magaza_id'], t.get('voen'), x['id'], v.mektub(x['id']))
            except Xeta as e: self.log(f"Məktub {x.get('nomre') or x['id']}: {e}")
        self.f.yaz(t['id'], {'status': 'bitdi', 'kod': None, 'netice': {'a': a, 'b': b, 'mektublar': M}, 'mesaj': f"{len(M)} məktub, {sum(1 for x in M if not x['oxunub'])} oxunmamış"})

    def _mektub(self, t, p, v):
        self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': 'Məktub açılır'})
        N = v.mektub(p.get('id'))
        self.f.yaz(t['id'], {'status': 'bitdi', 'kod': None, 'netice': N, 'mesaj': f"Məktub açıldı — {len(N['fayllar'])} qoşma"})

    def _shv(self, t, p, v):
        """Şəxsi hesab vərəqəsi vergi kabinetindən (yalnız oxuyur)."""
        a, b = p.get('a'), p.get('b')
        if not a or not b: raise Xeta('Dövr seçilməyib')
        self.f.yaz(t['id'], {'status': 'isleyir', 'kod': None, 'mesaj': f'Şəxsi hesab vərəqəsi oxunur: {a} — {b}'})
        N = v.shv(a, b); N.update({'a': a, 'b': b})
        self.f.yaz(t['id'], {'status': 'bitdi', 'kod': None, 'netice': N, 'mesaj': f"Şəxsi hesab vərəqəsi oxundu — {sum(len(x['setirler']) for x in N['vereqeler'])} əməliyyat"})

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
