"""FACTS Köməkçi — Windows pəncərəsi.

Köməkçi FACTS-dakı tapşırıqları gözləyir, Asan İmza girişini başladır (təsdiq sizin telefonunuzda),
vergi kabinetindən məlumatı oxuyub FACTS-a qaytarır. PIN-lər heç vaxt soruşulmur və saxlanmır.
"""
import os, sys, re, json, time, threading, socket, base64, ctypes, datetime, traceback
import tkinter as tk
from tkinter import ttk, messagebox
import vergi_core as V

SUPABASE_URL = 'https://eodjsbfdpdjtzxvemlrr.supabase.co'
SUPABASE_ACAR = 'sb_publishable_LSJYFA4_KAYIbh4vryE7kg_j87A29po'   # ictimai (brauzerdəki config.js ilə eyni)
QOVLUQ = os.path.join(os.environ.get('APPDATA') or os.path.expanduser('~'), 'FACTS-Vergi')
AYAR = os.path.join(QOVLUQ, 'ayar.json')
JURNAL = os.path.join(QOVLUQ, 'jurnal.txt')
BASLA_QOVLUQ = os.path.join(os.environ.get('APPDATA') or '', r'Microsoft\Windows\Start Menu\Programs\Startup')
BASLA_FAYL = os.path.join(BASLA_QOVLUQ, 'FACTS-Komekci.bat')
_KOHNE_BAT = os.path.join(BASLA_QOVLUQ, 'FACTS-Vergi.bat')
try:   # köhnə adla qurulmuş avtomatik başlamanı yeni proqrama keçir
    if os.path.exists(_KOHNE_BAT) and getattr(sys, 'frozen', False):
        with open(BASLA_FAYL, 'w', encoding='utf-8') as _f: _f.write(f'@echo off\r\nstart "" "{sys.executable}"\r\n')
        os.remove(_KOHNE_BAT)
except Exception: pass
PORT_TEK = 47811
ARALIQ = 5   # saniyə

BENOVSEYI, GOY, TUND, BOZ = '#6d5dfc', '#3b82f6', '#141633', '#6b7280'


# ---------------------------------------------------------------- Windows DPAPI (giriş açarını yalnız bu kompüterdə açılan şəkildə saxlamaq)
class _BLOB(ctypes.Structure):
    _fields_ = [('cbData', ctypes.c_uint32), ('pbData', ctypes.POINTER(ctypes.c_char))]

def _dpapi(data, sifrele):
    if os.name != 'nt': return data
    cr = ctypes.windll.crypt32; k32 = ctypes.windll.kernel32
    buf = ctypes.create_string_buffer(data, len(data)); gir = _BLOB(len(data), buf); cix = _BLOB()
    f = cr.CryptProtectData if sifrele else cr.CryptUnprotectData
    if not f(ctypes.byref(gir), None, None, None, None, 0, ctypes.byref(cix)): raise OSError('DPAPI')
    try: return ctypes.string_at(cix.pbData, cix.cbData)
    finally: k32.LocalFree(cix.pbData)

def _ac(x): return _dpapi(base64.b64decode(x), False).decode()
def _bagla(x): return base64.b64encode(_dpapi(x.encode(), True)).decode()

def ayar_oxu():
    try:
        with open(AYAR, encoding='utf-8') as f: a = json.load(f)
    except Exception: return {}
    try:
        if a.get('r'): a['refresh'] = _ac(a.pop('r'))
    except Exception: a.pop('r', None)
    B = []
    for g in a.get('banklar') or []:
        try: B.append({**{k: v for k, v in g.items() if k != 's'}, 'sifre': _ac(g['s'])})
        except Exception: pass
    a['banklar'] = B
    return a

def ayar_yaz(yeni):
    """Yalnız verilən sahələri dəyişir (bank girişləri və FACTS girişi bir-birini silmir)."""
    os.makedirs(QOVLUQ, exist_ok=True); a = ayar_oxu(); a.update(yeni)
    if a.get('refresh'): a['r'] = _bagla(a.pop('refresh'))
    else: a.pop('refresh', None)
    a['banklar'] = [{**{k: v for k, v in g.items() if k != 'sifre'}, 's': _bagla(g['sifre'])} for g in a.get('banklar') or []]
    with open(AYAR, 'w', encoding='utf-8') as f: json.dump(a, f)


# ---------------------------------------------------------------- avtomatik yenilənmə (GitHub-dakı son buraxılış)
YENI_API = 'https://api.github.com/repos/ademahmedov/simplepos/releases/latest'

def _ver(t): 
    try: return tuple(int(x) for x in str(t).split('v')[-1].split('.'))
    except Exception: return (0,)

def yenilik_yoxla():
    """Yeni versiya varsa (versiya, yükləmə linki) qaytarır."""
    import urllib.request
    rq = urllib.request.Request(YENI_API, headers={'User-Agent': 'FACTS-Komekci', 'Accept': 'application/vnd.github+json'})
    with urllib.request.urlopen(rq, timeout=20) as r: j = json.loads(r.read().decode())
    v = _ver(j.get('tag_name', ''))
    a = next((x['browser_download_url'] for x in j.get('assets') or [] if x.get('name', '').lower().endswith('.exe')), None)
    return ('.'.join(map(str, v)), a) if a and v > _ver(V.VERSIYA) else None

def ozunu_yenile(link, log):
    """Yeni exe-ni yükləyir, işləyən faylı .old adlandırır, yenisini yerinə qoyur və işə salır."""
    import urllib.request, subprocess
    exe = sys.executable; yeni = exe + '.new'; kohne = exe + '.old'
    rq = urllib.request.Request(link, headers={'User-Agent': 'FACTS-Komekci'})
    with urllib.request.urlopen(rq, timeout=180) as r, open(yeni, 'wb') as f:
        while True:
            b = r.read(1 << 16)
            if not b: break
            f.write(b)
    if os.path.getsize(yeni) < 1_000_000: raise RuntimeError('yüklənən fayl natamamdır')
    try: os.remove(kohne)
    except Exception: pass
    # əvvəlki yeniləmə yarımçıq qalıbsa (exe artıq .old adlanıb) — yalnız yenisini yerinə qoy
    if os.path.exists(exe):
        try: os.replace(exe, kohne)
        except FileNotFoundError: pass
    try: os.replace(yeni, exe)
    except Exception:
        if not os.path.exists(exe) and os.path.exists(kohne): os.replace(kohne, exe)   # geri qaytar — köməkçi itməsin
        raise
    # yeni proqram köhnənin müvəqqəti qovluğuna (_MEI…, Tcl/Tk) bağlı qalmasın — təmiz mühitlə, müstəqil proses kimi başlasın
    env = {k: v for k, v in os.environ.items() if not (k.startswith('_MEI') or k.startswith('_PYI') or k in ('TCL_LIBRARY', 'TK_LIBRARY', 'TIX_LIBRARY', 'PYTHONHOME', 'PYTHONPATH'))}
    env['PYINSTALLER_RESET_ENVIRONMENT'] = '1'
    # 2 saniyə sonra (köhnə proses tam bağlananda) yenisini Windows Explorer açır — Explorer-in öz təmiz mühiti ilə, sanki siz iki dəfə kliklədiniz
    try:
        subprocess.Popen(f'cmd /c ping -n 3 127.0.0.1 >nul & explorer.exe "{exe}"', close_fds=True, env=env, cwd=os.path.dirname(exe), creationflags=0x00000008 | 0x00000200 | 0x08000000)
    except Exception:
        subprocess.Popen([exe, '--yenilendi'], close_fds=True, env=env, cwd=os.path.dirname(exe), creationflags=0x00000008 | 0x00000200)   # DETACHED_PROCESS | NEW_PROCESS_GROUP
    log('Yeni versiya quruldu, köməkçi yenidən açılır…')


def exe_yolu():
    return sys.executable if getattr(sys, 'frozen', False) else os.path.abspath(sys.argv[0])


NOV_AD = {'gelen_qaimeler': 'Qaimələr (vergidən)', 'qaime_mallari': 'Qaimə malları', 'qaime_paket': 'Qaimə qaralamaları', 'gomruk_gb': 'Gömrük bəyannamələri',
          'edv_depozit': 'ƏDV depozit', 'edv_cixaris': 'ƏDV depozit çıxarışı', 'shv': 'Şəxsi hesab vərəqəsi', 'mektublar': 'Məktublar', 'edv_evez': 'ƏDV əvəzləşmə yoxlaması', 'mektub': 'Məktub', 'bank_kocurme': 'Bank köçürməsi', 'bank_imza': 'Bankda imza', 'bank_budce': 'Büdcə ödənişi (bank)', 'bank_budce_imza': 'Büdcə ödənişinin imzası', 'bank_maas': 'Əmək haqqı (bank)', 'bank_maas_imza': 'Əmək haqqının imzası', 'bank_budce_sil': 'Büdcə ödənişinin silinməsi', 'bank_maas_sil': 'Əmək haqqı paketinin silinməsi', 'bank_budce_st': 'Büdcə ödənişlərinin statusu', 'bank_cixaris': 'Bank çıxarışı', 'abb_cixaris': 'ABB çıxarışı', 'bank_kocurme_st': 'Köçürmələrin statusu', 'bank_kocurme_web': 'Bankda köçürmə', 'bank_maas_st': 'Əmək haqqı paketlərinin statusu', 'bank_status': 'Bank statusu', 'bank_yoxla': 'Bank girişi yoxlaması'}
ST_AD = {'gozleyir': ('Gözləyir', '#6b7280'), 'isleyir': ('İşlənir', '#3b82f6'), 'asan': ('Telefonda təsdiq', '#b54708'), 'sual': ('Cavab gözləyir', '#b54708'),
         'davam': ('Davam edilir', '#3b82f6'), 'dayan': ('Dayandırılır', '#6b7280'), 'bitdi': ('Hazırdır', '#1f8a4c'), 'xeta': ('Xəta', '#b42318'), 'legv': ('Ləğv edildi', '#6b7280')}
FON, KART, XETT = '#f5f6fb', '#ffffff', '#e3e5f0'
FACTS_SAYT = 'https://ademahmedov.github.io/simplepos/app/'


class App:
    def __init__(self):
        self.r = tk.Tk(); self.r.title(f'FACTS Köməkçi {V.VERSIYA}'); self.r.geometry('860x600'); self.r.minsize(720, 500)
        self.r.configure(bg=FON)
        try:
            if getattr(sys, 'frozen', False): self.r.iconbitmap(default=os.path.join(sys._MEIPASS, 'ikon.ico'))
        except Exception: pass
        self.f = V.Facts(SUPABASE_URL, SUPABASE_ACAR, log=self.log)
        self.f.saxla = lambda e, r: ayar_yaz({'email': e, 'refresh': r})
        self.isleyir = False; self.son_xeta = None; self.pauza = False; self.say = {'ok': 0, 'xeta': 0}; self.T = []; self.sual_gorulen = set()
        self.ciz()
        a = ayar_oxu()
        if a.get('refresh'): self.berpa_cehd(a)
        else: self.giris_goster(a.get('email', ''))
        self.r.protocol('WM_DELETE_WINDOW', self.bagla)

    # ---------------- pəncərə
    def kart(self, ana, **kw):
        return tk.Frame(ana, bg=KART, highlightthickness=1, highlightbackground=XETT, **kw)

    def ciz(self):
        s = ttk.Style(); s.theme_use('clam')
        s.configure('B.TButton', font=('Segoe UI', 10, 'bold'), foreground='white', background=BENOVSEYI, padding=8, borderwidth=0)
        s.map('B.TButton', background=[('active', GOY)])
        s.configure('TButton', font=('Segoe UI', 10), padding=6)
        s.configure('Treeview', font=('Segoe UI', 9), rowheight=24, background=KART, fieldbackground=KART, borderwidth=0)
        s.configure('Treeview.Heading', font=('Segoe UI', 9, 'bold'), background='#eef0f7', relief='flat')
        ust = tk.Frame(self.r, bg=TUND, height=56); ust.pack(fill='x'); ust.pack_propagate(False)
        tk.Label(ust, text='FACTS', fg='white', bg=TUND, font=('Segoe UI', 17, 'bold')).pack(side='left', padx=(18, 6))
        tk.Label(ust, text='Köməkçi', fg='#c7cbe8', bg=TUND, font=('Segoe UI', 12)).pack(side='left')
        tk.Label(ust, text=f'v{V.VERSIYA}', fg='#7d82b0', bg=TUND, font=('Segoe UI', 9)).pack(side='left', padx=8, pady=(6, 0))
        self.noqte = tk.Canvas(ust, width=12, height=12, bg=TUND, highlightthickness=0); self.noqte.pack(side='right', padx=(0, 18))
        self.noqte_i = self.noqte.create_oval(1, 1, 11, 11, fill='#6b7280', outline='')
        self.v_hal = tk.Label(ust, text='', fg='#c7cbe8', bg=TUND, font=('Segoe UI', 10)); self.v_hal.pack(side='right', padx=8)

        self.kod_q = tk.Frame(self.r, bg='#fff4d6', highlightthickness=1, highlightbackground='#f2c94c')
        self.kod_t = tk.Label(self.kod_q, text='', bg='#fff4d6', fg='#7a5500', font=('Segoe UI', 11)); self.kod_t.pack(pady=(10, 0))
        self.kod_l = tk.Label(self.kod_q, text='', bg='#fff4d6', fg='#3d2b00', font=('Segoe UI', 34, 'bold')); self.kod_l.pack(pady=(0, 10))

        # bankın sualı (balans çatmır — davam edilsin?)
        self.sual_q = tk.Frame(self.r, bg='#eef2ff', highlightthickness=1, highlightbackground='#a5b4fc')
        self.sual_t = tk.Label(self.sual_q, text='', bg='#eef2ff', fg='#1e1b4b', font=('Segoe UI', 11), wraplength=760, justify='left'); self.sual_t.pack(side='left', padx=14, pady=10, fill='x', expand=True)
        ttk.Button(self.sual_q, text='Davam et', style='B.TButton', command=lambda: self.sual_cavab('davam')).pack(side='right', padx=(4, 12), pady=8)
        ttk.Button(self.sual_q, text='Dayandır', command=lambda: self.sual_cavab('dayan')).pack(side='right', pady=8)
        self.sual_id = None

        self.giris_q = tk.Frame(self.r, bg=FON)
        gk = self.kart(self.giris_q); gk.pack(padx=40, pady=40)
        tk.Label(gk, text='FACTS hesabınıza daxil olun', bg=KART, font=('Segoe UI', 13, 'bold')).grid(row=0, column=0, columnspan=2, sticky='w', padx=20, pady=(18, 10))
        tk.Label(gk, text='E-poçt', bg=KART, font=('Segoe UI', 10)).grid(row=1, column=0, sticky='w', padx=(20, 8))
        self.e_mail = ttk.Entry(gk, width=36, font=('Segoe UI', 11)); self.e_mail.grid(row=1, column=1, pady=4, sticky='we', padx=(0, 20))
        tk.Label(gk, text='Şifrə', bg=KART, font=('Segoe UI', 10)).grid(row=2, column=0, sticky='w', padx=(20, 8))
        self.e_sifre = ttk.Entry(gk, width=36, show='•', font=('Segoe UI', 11)); self.e_sifre.grid(row=2, column=1, pady=4, sticky='we', padx=(0, 20))
        self.e_sifre.bind('<Return>', lambda e: self.daxil_ol())
        ttk.Button(gk, text='Daxil ol', style='B.TButton', command=self.daxil_ol).grid(row=3, column=1, sticky='e', pady=(8, 0), padx=(0, 20))
        tk.Label(gk, text='Şifrə saxlanmır — yalnız giriş açarı, Windows tərəfindən şifrələnmiş.', bg=KART, fg=BOZ,
                 font=('Segoe UI', 9)).grid(row=4, column=0, columnspan=2, sticky='w', padx=20, pady=(10, 18))

        # iş görünüşü: solda menyu, sağda bölmələr
        self.is_q = tk.Frame(self.r, bg=FON)
        menyu = tk.Frame(self.is_q, bg='#eceef7', width=170); menyu.pack(side='left', fill='y'); menyu.pack_propagate(False)
        self.icerik = tk.Frame(self.is_q, bg=FON); self.icerik.pack(side='left', fill='both', expand=True, padx=16, pady=14)
        self.bolmeler, self.m_dug = {}, {}
        for k, ad in (('icmal', 'İcmal'), ('tap', 'Tapşırıqlar'), ('bank', 'Bank girişləri'), ('ayar', 'Ayarlar'), ('jurnal', 'Jurnal')):
            b = tk.Label(menyu, text=ad, bg='#eceef7', fg='#1f2340', font=('Segoe UI', 10), anchor='w', padx=18, pady=9, cursor='hand2')
            b.pack(fill='x'); b.bind('<Button-1>', lambda e, k=k: self.bolme(k)); self.m_dug[k] = b
            self.bolmeler[k] = tk.Frame(self.icerik, bg=FON)
        self.ciz_icmal(); self.ciz_tap(); self.ciz_bank(self.bolmeler['bank']); self.ciz_ayar(); self.ciz_jurnal()
        self.bolme('icmal')

    def bolme(self, k):
        for x, f in self.bolmeler.items(): f.pack_forget(); self.m_dug[x].config(bg='#eceef7', font=('Segoe UI', 10))
        self.bolmeler[k].pack(fill='both', expand=True); self.m_dug[k].config(bg=KART, font=('Segoe UI', 10, 'bold'))
        if k == 'tap': self.tap_yenile()

    def ciz_icmal(self):
        b = self.bolmeler['icmal']
        k = self.kart(b); k.pack(fill='x')
        self.hal = tk.Label(k, text='', bg=KART, font=('Segoe UI', 13, 'bold'), fg='#1f8a4c', anchor='w'); self.hal.pack(fill='x', padx=16, pady=(14, 2))
        self.hal_alt = tk.Label(k, text='', bg=KART, fg=BOZ, font=('Segoe UI', 9), anchor='w', justify='left', wraplength=600); self.hal_alt.pack(fill='x', padx=16, pady=(0, 10))
        sat = tk.Frame(k, bg=KART); sat.pack(fill='x', padx=12, pady=(0, 12))
        self.p_dug = ttk.Button(sat, text='Fasilə ver', command=self.pauza_deyis); self.p_dug.pack(side='left', padx=4)
        ttk.Button(sat, text='FACTS-ı aç', command=lambda: __import__('webbrowser').open(FACTS_SAYT)).pack(side='left', padx=4)
        ttk.Button(sat, text='Birbank Biznes', command=lambda: __import__('webbrowser').open('https://my.birbank.business/')).pack(side='left', padx=4)
        ttk.Button(sat, text='E-taxes', command=lambda: __import__('webbrowser').open('https://new.e-taxes.gov.az/')).pack(side='left', padx=4)
        st = tk.Frame(b, bg=FON); st.pack(fill='x', pady=12)
        self.st_l = {}
        for i, (k_, ad) in enumerate((('ok', 'Bu gün icra olunub'), ('xeta', 'Xəta'), ('gozle', 'Növbədə'))):
            c = self.kart(st); c.pack(side='left', fill='x', expand=True, padx=(0 if i == 0 else 8, 0))
            l = tk.Label(c, text='0', bg=KART, font=('Segoe UI', 20, 'bold'), fg='#1f2340'); l.pack(anchor='w', padx=14, pady=(10, 0))
            tk.Label(c, text=ad, bg=KART, fg=BOZ, font=('Segoe UI', 9)).pack(anchor='w', padx=14, pady=(0, 10)); self.st_l[k_] = l
        tk.Label(b, text='Son tapşırıqlar', bg=FON, fg=BOZ, font=('Segoe UI', 9, 'bold')).pack(anchor='w')
        self.son_l = tk.Frame(b, bg=FON); self.son_l.pack(fill='both', expand=True)

    def ciz_tap(self):
        b = self.bolmeler['tap']
        ust = tk.Frame(b, bg=FON); ust.pack(fill='x', pady=(0, 8))
        tk.Label(ust, text='FACTS-dan gələn tapşırıqlar', bg=FON, font=('Segoe UI', 12, 'bold')).pack(side='left')
        ttk.Button(ust, text='Yenilə', command=self.tap_yenile).pack(side='right')
        self.tap_legv = ttk.Button(ust, text='Seçiləni ləğv et', command=self.tap_legv_et); self.tap_legv.pack(side='right', padx=6)
        cols = ('id', 'vaxt', 'nov', 'voen', 'status', 'mesaj')
        self.tv = ttk.Treeview(b, columns=cols, show='headings', selectmode='browse')
        for c, ad, w in (('id', '№', 60), ('vaxt', 'Vaxt', 110), ('nov', 'Tapşırıq', 150), ('voen', 'VÖEN', 95), ('status', 'Status', 110), ('mesaj', 'Mesaj', 360)):
            self.tv.heading(c, text=ad); self.tv.column(c, width=w, anchor='w', stretch=(c == 'mesaj'))
        for st_, (ad, rg) in ST_AD.items(): self.tv.tag_configure(st_, foreground=rg)
        sb = ttk.Scrollbar(b, orient='vertical', command=self.tv.yview); self.tv.configure(yscrollcommand=sb.set)
        sb.pack(side='right', fill='y'); self.tv.pack(fill='both', expand=True)
        self.tv.bind('<Double-1>', lambda e: self.tap_etrafli())

    def ciz_ayar(self):
        b = self.bolmeler['ayar']
        k = self.kart(b); k.pack(fill='x')
        tk.Label(k, text='Hesab', bg=KART, font=('Segoe UI', 11, 'bold')).pack(anchor='w', padx=16, pady=(12, 2))
        self.ay_email = tk.Label(k, text='', bg=KART, fg=BOZ, font=('Segoe UI', 10)); self.ay_email.pack(anchor='w', padx=16)
        ttk.Button(k, text='Hesabdan çıx', command=self.cix).pack(anchor='w', padx=16, pady=(6, 12))
        k2 = self.kart(b); k2.pack(fill='x', pady=10)
        tk.Label(k2, text='Windows', bg=KART, font=('Segoe UI', 11, 'bold')).pack(anchor='w', padx=16, pady=(12, 4))
        self.bas_var = tk.BooleanVar(value=os.path.exists(BASLA_FAYL))
        if os.name == 'nt':
            ttk.Checkbutton(k2, text='Windows açılanda avtomatik başlasın', variable=self.bas_var, command=self.basla_deyis).pack(anchor='w', padx=16)
            ttk.Button(k2, text='Masaüstündə simvol yarat', command=lambda: threading.Thread(target=self.simvol, args=(True,), daemon=True).start()).pack(anchor='w', padx=16, pady=(8, 12))
        k3 = self.kart(b); k3.pack(fill='x')
        tk.Label(k3, text='Versiya', bg=KART, font=('Segoe UI', 11, 'bold')).pack(anchor='w', padx=16, pady=(12, 2))
        tk.Label(k3, text=f'Qurulu versiya: {V.VERSIYA}', bg=KART, fg=BOZ, font=('Segoe UI', 10)).pack(anchor='w', padx=16)
        sat3 = tk.Frame(k3, bg=KART); sat3.pack(fill='x', padx=16, pady=(6, 12))
        ttk.Button(sat3, text='Yeniləməni yoxla', command=self.yenile_dugme).pack(side='left')
        self.yen_l = tk.Label(sat3, text='', bg=KART, fg=BOZ, font=('Segoe UI', 10)); self.yen_l.pack(side='left', padx=10)

    def ciz_jurnal(self):
        b = self.bolmeler['jurnal']
        ust = tk.Frame(b, bg=FON); ust.pack(fill='x', pady=(0, 6))
        tk.Label(ust, text='İş jurnalı', bg=FON, font=('Segoe UI', 12, 'bold')).pack(side='left')
        ttk.Button(ust, text='Qovluğu aç', command=lambda: os.name == 'nt' and os.startfile(QOVLUQ)).pack(side='right')
        ttk.Button(ust, text='Kopyala', command=self.jurnal_kopyala).pack(side='right', padx=6)
        ttk.Button(ust, text='Təmizlə', command=lambda: (self.jurnal.config(state='normal'), self.jurnal.delete('1.0', 'end'), self.jurnal.config(state='disabled'))).pack(side='right')
        self.jurnal = tk.Text(b, font=('Consolas', 9), bg='white', relief='flat', highlightthickness=1, highlightbackground=XETT, state='disabled')
        self.jurnal.tag_configure('x', foreground='#b42318'); self.jurnal.pack(fill='both', expand=True)

    def jurnal_kopyala(self):
        self.r.clipboard_clear(); self.r.clipboard_append(self.jurnal.get('1.0', 'end')); self.log('Jurnal kopyalandı')

    def berpa_cehd(self, a):
        # internet olmayanda (kompüter yuxudan oyananda və s.) hesabdan atmır — 30 saniyədən bir yenidən cəhd edir
        try: self.f.berpa(a['refresh']); self.f.email = a.get('email'); self.giris_ok()
        except Exception as e:
            if 'İnternet' in str(e) or 'HTTP 5' in str(e):
                self.log(f'Bağlantı yoxdur, giriş bərpası gözləyir: {e}'); self.v_hal.config(text='bağlantı gözlənilir')
                self.r.after(30000, lambda: self.berpa_cehd(a))
            else: self.log(f'Yadda saxlanmış giriş işləmədi: {e}'); self.giris_goster(a.get('email', ''))

    def giris_goster(self, email=''):
        self.is_q.pack_forget(); self.giris_q.pack(fill='both', expand=True)
        self.e_mail.delete(0, 'end'); self.e_mail.insert(0, email or ''); (self.e_sifre if email else self.e_mail).focus_set()
        self.v_hal.config(text='giriş edilməyib'); self.noqte.itemconfig(self.noqte_i, fill='#6b7280')

    def giris_ok(self):
        self.giris_q.pack_forget(); self.is_q.pack(fill='both', expand=True)
        self.v_hal.config(text=self.f.email or ''); self.ay_email.config(text=self.f.email or ''); self.hal_yaz('Hazırdır — tapşırıq gözlənilir', '#1f8a4c')
        ayar_yaz({'email': self.f.email, 'refresh': self.f.refresh})
        if not self.isleyir:
            self.isleyir = True; self.yeni_yox = True; self.f.yarimciq_bagla(); threading.Thread(target=self.dovr, daemon=True).start()
            threading.Thread(target=self.izle, daemon=True).start()
            if os.name == 'nt' and getattr(sys, 'frozen', False) and ayar_oxu().get('simvol') != sys.executable + '|2':
                threading.Thread(target=self.simvol, daemon=True).start()

    def hal_yaz(self, t, reng='#1f8a4c', alt=None):
        def y():
            self.hal.config(text=('⏸ Fasilədə — tapşırıqlar icra olunmur' if self.pauza else t), fg=('#b54708' if self.pauza else reng))
            if alt is not None: self.hal_alt.config(text=alt)
            self.noqte.itemconfig(self.noqte_i, fill='#b54708' if self.pauza else reng)
        try: self.r.after(0, y)
        except Exception: pass

    def pauza_deyis(self):
        self.pauza = not self.pauza; self.p_dug.config(text='Davam et' if self.pauza else 'Fasilə ver')
        self.log('Fasilə verildi — yeni tapşırıqlar götürülmür' if self.pauza else 'Fasilə bitdi'); self.hal_yaz('Hazırdır — tapşırıq gözlənilir')

    def log(self, m):
        s = f'{datetime.datetime.now():%d.%m %H:%M:%S}  {m}\n'
        def y():
            self.jurnal.config(state='normal'); self.jurnal.insert('end', s, ('x',) if re.search(r'xəta|alınmadı|işləmədi', m, re.I) else ()); self.jurnal.see('end'); self.jurnal.config(state='disabled')
        try: self.r.after(0, y)
        except Exception: pass
        try:
            os.makedirs(QOVLUQ, exist_ok=True)
            with open(JURNAL, 'a', encoding='utf-8') as f: f.write(s)
        except Exception: pass

    def one_cixar(self):
        try: self.r.deiconify(); self.r.lift(); self.r.attributes('-topmost', True); self.r.after(1500, lambda: self.r.attributes('-topmost', False)); self.r.bell()
        except Exception: pass

    def kod(self, k, voen):
        def y():
            if k:
                self.kod_t.config(text=f'VÖEN {voen} — telefonunuzda Asan İmza sorğusunu təsdiqləyin. Telefondakı kod bu olmalıdır:')
                self.kod_l.config(text=k); self.kod_q.pack(fill='x', padx=18, pady=(14, 0), after=self.r.winfo_children()[0])
            else: self.kod_q.pack_forget()
        self.r.after(0, y)

    # ---------------- tapşırıqların izlənməsi (siyahı, statistika, bankın sualları)
    def izle(self):
        while self.isleyir:
            try:
                T = self.f.son_tapsiriqlar(40); self.T = T
                self.r.after(0, self.izle_ciz)
            except Exception: pass
            time.sleep(4)

    def izle_ciz(self):
        T = self.T; bu = datetime.date.today().isoformat()
        self.st_l['ok'].config(text=str(sum(1 for t in T if t.get('status') == 'bitdi' and str(t.get('yenilenib') or '')[:10] == bu)))
        self.st_l['xeta'].config(text=str(sum(1 for t in T if t.get('status') == 'xeta' and str(t.get('yenilenib') or '')[:10] == bu)))
        self.st_l['gozle'].config(text=str(sum(1 for t in T if t.get('status') in ('gozleyir', 'isleyir', 'asan', 'sual'))))
        for w in self.son_l.winfo_children(): w.destroy()
        for t in T[:6]:
            ad, rg = ST_AD.get(t.get('status'), (t.get('status'), BOZ))
            c = tk.Frame(self.son_l, bg=KART, highlightthickness=1, highlightbackground=XETT); c.pack(fill='x', pady=2)
            tk.Label(c, text=ad, bg=KART, fg=rg, font=('Segoe UI', 9, 'bold'), width=16, anchor='w').pack(side='left', padx=(10, 4), pady=6)
            tk.Label(c, text=NOV_AD.get(t.get('nov'), t.get('nov')), bg=KART, font=('Segoe UI', 9, 'bold'), width=20, anchor='w').pack(side='left')
            tk.Label(c, text=(t.get('mesaj') or '')[:110], bg=KART, fg=BOZ, font=('Segoe UI', 9), anchor='w').pack(side='left', fill='x', expand=True, padx=(4, 10))
        if self.bolmeler['tap'].winfo_ismapped(): self.tap_ciz()
        S = [t for t in T if t.get('status') == 'sual']
        if S and self.sual_id != S[0]['id']:
            self.sual_id = S[0]['id']; self.sual_t.config(text=f"{NOV_AD.get(S[0].get('nov'), '')}: {S[0].get('mesaj') or ''}")
            self.sual_q.pack(fill='x', padx=18, pady=(12, 0), after=self.r.winfo_children()[0])
            if S[0]['id'] not in self.sual_gorulen: self.sual_gorulen.add(S[0]['id']); self.one_cixar()
        elif not S and self.sual_id: self.sual_id = None; self.sual_q.pack_forget()

    def sual_cavab(self, v):
        tid = self.sual_id
        if not tid: return
        try: self.f.yaz(tid, {'status': v, 'mesaj': 'Davam edilir…' if v == 'davam' else 'Dayandırılır…'}, sert='sual'); self.log(f'Bankın sualına cavab: {"davam et" if v == "davam" else "dayandır"}')
        except Exception as e: self.log(f'Cavab yazılmadı: {e}')
        self.sual_id = None; self.sual_q.pack_forget()

    def tap_yenile(self):
        threading.Thread(target=lambda: (setattr(self, 'T', self.f.son_tapsiriqlar(40)), self.r.after(0, self.tap_ciz)), daemon=True).start()

    def tap_ciz(self):
        sec = self.tv.selection()
        self.tv.delete(*self.tv.get_children())
        for t in self.T:
            v = str(t.get('yaradilib') or '')[:16].replace('T', ' ')
            try: v = datetime.datetime.fromisoformat(str(t.get('yaradilib')).replace('Z', '+00:00')).astimezone().strftime('%d.%m %H:%M')
            except Exception: pass
            self.tv.insert('', 'end', iid=str(t['id']), values=(t['id'], v, NOV_AD.get(t.get('nov'), t.get('nov')), t.get('voen') or '', ST_AD.get(t.get('status'), (t.get('status'),))[0], (t.get('mesaj') or '').replace('\n', ' ')), tags=(t.get('status'),))
        if sec and self.tv.exists(sec[0]): self.tv.selection_set(sec[0])

    def tap_secilen(self):
        s = self.tv.selection(); return next((t for t in self.T if str(t['id']) == (s[0] if s else '')), None)

    def tap_legv_et(self):
        t = self.tap_secilen()
        if not t: return
        if t.get('status') not in ('gozleyir', 'isleyir', 'asan', 'sual'): return messagebox.showinfo('Tapşırıq', 'Bu tapşırıq artıq bitib', parent=self.r)
        if not messagebox.askyesno('Tapşırıq', f"№ {t['id']} — {NOV_AD.get(t.get('nov'), t.get('nov'))} ləğv edilsin?", parent=self.r): return
        try: self.f.yaz(t['id'], {'status': 'legv', 'mesaj': 'Köməkçidə ləğv edildi', 'kod': None}); self.log(f"Tapşırıq № {t['id']} ləğv edildi"); self.tap_yenile()
        except Exception as e: messagebox.showerror('Tapşırıq', str(e), parent=self.r)

    def tap_etrafli(self):
        t = self.tap_secilen()
        if t: messagebox.showinfo(f"Tapşırıq № {t['id']}", f"{NOV_AD.get(t.get('nov'), t.get('nov'))}\nVÖEN: {t.get('voen') or '—'}\nStatus: {ST_AD.get(t.get('status'), (t.get('status'),))[0]}\n\n{t.get('mesaj') or ''}", parent=self.r)

    # ---------------- əməllər
    def daxil_ol(self):
        e, p = self.e_mail.get().strip(), self.e_sifre.get()
        if not e or not p: return
        try: self.f.giris(e, p); self.e_sifre.delete(0, 'end'); self.log(f'FACTS: {e} ilə daxil olundu'); self.giris_ok()
        except Exception as x: messagebox.showerror('Giriş', str(x))

    def cix(self):
        if not messagebox.askyesno('Hesabdan çıx', 'Köməkçi bu kompüterdə hesabdan çıxsın? Tapşırıqlar icra olunmayacaq.'): return
        self.isleyir = False; self.f.access = self.f.refresh = None
        try: ayar_yaz({'refresh': None})
        except Exception: pass
        self.giris_goster(self.f.email or '')

    def yen_yaz(self, t, reng=BOZ):
        try: self.r.after(0, lambda: self.yen_l.config(text=t, fg=reng))
        except Exception: pass

    def yenile_dugme(self):
        if not getattr(sys, 'frozen', False): return self.yen_yaz('Yeniləmə yalnız .exe versiyasında işləyir')
        self.yen_yaz('Yoxlanılır…'); self.log('Yeni versiya yoxlanılır…')
        threading.Thread(target=self.yenile_yoxla, args=(True,), daemon=True).start()

    def bank_pencere(self): self.bolme('bank')

    def ciz_bank(self, w):
        tk.Label(w, text='Birbank Biznes (Kapital Bank) API girişləri', bg=FON, font=('Segoe UI', 12, 'bold')).pack(anchor='w', pady=(0, 2))
        tk.Label(w, text='Şifrələr yalnız bu kompüterdə, Windows tərəfindən şifrələnmiş saxlanır və FACTS-a göndərilmir. '
                         'Köməkçi bankda köçürməni yaradır; imza yalnız telefonda PIN2 ilə olur.',
                 bg=FON, fg=BOZ, font=('Segoe UI', 9), wraplength=620, justify='left').pack(anchor='w')
        lb = tk.Listbox(w, height=5, font=('Segoe UI', 10), relief='flat', highlightthickness=1, highlightbackground=XETT); lb.pack(fill='x', pady=8)
        def yenile():
            lb.delete(0, 'end')
            for g in ayar_oxu().get('banklar') or []: lb.insert('end', f"{g.get('ad') or 'Birbank'}  ·  {'TEST' if g.get('muhit') == 'test' else 'REAL'}  ·  {g.get('istifadeci')}  ·  {('VÖEN ' + g['voen']) if g.get('voen') else 'bütün şirkətlər'}")
        yenile()
        fr = tk.Frame(w, bg=FON); fr.pack(fill='x')
        tk.Label(fr, text='Ad', bg=FON).grid(row=0, column=0, sticky='w'); e_ad = ttk.Entry(fr, width=30); e_ad.grid(row=0, column=1, sticky='we', pady=3); e_ad.insert(0, 'Kapital Bank')
        tk.Label(fr, text='Mühit', bg=FON).grid(row=1, column=0, sticky='w')
        mv = tk.StringVar(value='Test'); ttk.Combobox(fr, textvariable=mv, values=['Test', 'Real'], state='readonly', width=10).grid(row=1, column=1, sticky='w', pady=3)
        tk.Label(fr, text='İstifadəçi adı', bg=FON).grid(row=2, column=0, sticky='w'); e_u = ttk.Entry(fr, width=30); e_u.grid(row=2, column=1, sticky='we', pady=3)
        tk.Label(fr, text='Şifrə', bg=FON).grid(row=3, column=0, sticky='w'); e_p = ttk.Entry(fr, width=30, show='•'); e_p.grid(row=3, column=1, sticky='we', pady=3)
        tk.Label(fr, text='Şirkətin VÖEN-i', bg=FON).grid(row=4, column=0, sticky='w'); e_v = ttk.Entry(fr, width=30); e_v.grid(row=4, column=1, sticky='we', pady=3)
        tk.Label(fr, text='(bu giriş yalnız həmin şirkət üçün işlədilsin; boş qalsa — bütün şirkətlər üçün)', bg=FON, fg=BOZ, font=('Segoe UI', 8)).grid(row=5, column=1, sticky='w')
        def elave():
            u, pw = e_u.get().strip(), e_p.get()
            if not u or not pw: return messagebox.showwarning('Bank', 'İstifadəçi adı və şifrəni yazın', parent=self.r)
            vv = ''.join(ch for ch in e_v.get() if ch.isdigit())
            if vv and len(vv) != 10: return messagebox.showwarning('Bank', 'VÖEN 10 rəqəm olmalıdır', parent=self.r)
            g = {'ad': e_ad.get().strip() or 'Birbank', 'muhit': 'test' if mv.get() == 'Test' else 'real', 'istifadeci': u, 'sifre': pw, 'voen': vv}
            try: V.Birbank(g, self.log).giris()
            except Exception as x:
                if not messagebox.askyesno('Bank', f'Giriş yoxlanmadı:\n{x}\n\nYenə də saxlansın?', parent=self.r): return
            B = [b for b in ayar_oxu().get('banklar') or [] if not (b.get('istifadeci') == u and b.get('muhit') == g['muhit'] and (b.get('voen') or '') == vv)] + [g]
            ayar_yaz({'banklar': B}); e_p.delete(0, 'end'); yenile(); self.log(f"Bank girişi saxlandı: {g['ad']} ({g['muhit']})")
        def sil():
            i = lb.curselection()
            if not i or not messagebox.askyesno('Bank', 'Seçilmiş giriş bu kompüterdən silinsin?', parent=self.r): return
            B = ayar_oxu().get('banklar') or []; B.pop(i[0]); ayar_yaz({'banklar': B}); yenile()
        bt = tk.Frame(w, bg=FON); bt.pack(fill='x', pady=10)
        ttk.Button(bt, text='Yoxla və saxla', style='B.TButton', command=elave).pack(side='right')
        ttk.Button(bt, text='Seçiləni sil', command=sil).pack(side='left')

    def basla_deyis(self):
        try:
            if self.bas_var.get():
                os.makedirs(BASLA_QOVLUQ, exist_ok=True)
                with open(BASLA_FAYL, 'w', encoding='utf-8') as f: f.write(f'@echo off\r\nstart "" "{exe_yolu()}"\r\n')
                self.log('Windows açılanda avtomatik başlayacaq')
            elif os.path.exists(BASLA_FAYL): os.remove(BASLA_FAYL); self.log('Avtomatik başlama söndürüldü')
        except Exception as e: messagebox.showerror('Xəta', str(e))

    def simvol(self, el=False):
        """Masaüstündə və Başlat menyusunda FACTS Köməkçi simvolu. 3 üsul sınanır: PowerShell → VBScript → .url faylı."""
        if os.name != 'nt' or not getattr(sys, 'frozen', False): return el and self.log('Simvol yalnız .exe versiyasında yaradılır')
        import subprocess, tempfile
        exe = sys.executable; qov = os.path.dirname(exe); ad = 'FACTS Komekci'
        xetalar = []
        # simvol üçün şəkil: exe-nin içindəki ikon.ico daimi qovluğa köçürülür (bəzi Windows-larda exe-dən götürülən şəkil görünmür)
        ikon = exe
        try:
            import shutil
            menbe = os.path.join(getattr(sys, '_MEIPASS', qov), 'ikon.ico'); os.makedirs(QOVLUQ, exist_ok=True)
            hedef = os.path.join(QOVLUQ, 'ikon.ico'); shutil.copyfile(menbe, hedef); ikon = hedef
        except Exception as e: self.log(f'Simvol şəkli köçürülmədi: {e}')
        ikon_l = ikon + ',0'
        def yerler():
            L = []
            try:
                r = subprocess.run(['powershell', '-NoProfile', '-Command', "[Environment]::GetFolderPath('Desktop')"], capture_output=True, text=True, timeout=20, creationflags=0x08000000)
                if r.returncode == 0 and r.stdout.strip(): L.append(r.stdout.strip())
            except Exception: pass
            for d in (os.path.join(os.environ.get('USERPROFILE', ''), 'Desktop'), os.path.join(os.environ.get('USERPROFILE', ''), 'OneDrive', 'Desktop')):
                if os.path.isdir(d) and d not in L: L.append(d)
            L.append(os.path.join(os.environ.get('APPDATA', ''), 'Microsoft', 'Windows', 'Start Menu', 'Programs'))
            return L[:1] + L[-1:] if len(L) > 1 else L
        Y = yerler()
        # 1) PowerShell (-EncodedCommand: hərflər pozulmasın)
        try:
            q = lambda x: x.replace("'", "''")
            ps = '$ws=New-Object -ComObject WScript.Shell;' + ''.join(
                f"$l=$ws.CreateShortcut('{q(os.path.join(d, ad + '.lnk'))}');$l.TargetPath='{q(exe)}';$l.WorkingDirectory='{q(qov)}';$l.IconLocation='{q(ikon_l)}';$l.Save();" for d in Y)
            r = subprocess.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', base64.b64encode(ps.encode('utf-16-le')).decode()],
                               capture_output=True, text=True, timeout=40, creationflags=0x08000000)
            if r.returncode != 0: raise RuntimeError((r.stderr or r.stdout or '').strip()[:300])
        except Exception as e:
            xetalar.append(f'PowerShell: {e}')
            # 2) VBScript
            try:
                vb = 'Set ws = CreateObject("WScript.Shell")\r\n' + ''.join(
                    f'Set l = ws.CreateShortcut("{os.path.join(d, ad + ".lnk")}")\r\nl.TargetPath = "{exe}"\r\nl.WorkingDirectory = "{qov}"\r\nl.IconLocation = "{ikon_l}"\r\nl.Save\r\n' for d in Y)
                fn = os.path.join(tempfile.gettempdir(), 'facts_simvol.vbs')
                with open(fn, 'w', encoding='utf-16', newline='') as f: f.write(vb)
                r = subprocess.run(['cscript', '//nologo', fn], capture_output=True, text=True, timeout=40, creationflags=0x08000000)
                if r.returncode != 0: raise RuntimeError((r.stderr or r.stdout or '').strip()[:300])
            except Exception as e2:
                xetalar.append(f'VBScript: {e2}')
                # 3) .url qısayolu (heç bir əlavə proqram tələb etmir)
                try:
                    for d in Y:
                        with open(os.path.join(d, ad + '.url'), 'w', encoding='utf-8', newline='') as f:
                            f.write('[InternetShortcut]\r\nURL=file:///' + exe.replace('\\', '/') + '\r\nIconFile=' + ikon + '\r\nIconIndex=0\r\n')
                except Exception as e3:
                    xetalar.append(f'.url: {e3}')
                    return self.log('Simvol yaradılmadı. ' + ' | '.join(xetalar))
        if len(xetalar) < 2:   # .lnk alındı — əvvəlki sadə (.url) simvolu sil, iki simvol olmasın
            for d in Y:
                try: os.remove(os.path.join(d, ad + '.url'))
                except Exception: pass
        try: subprocess.run(['ie4uinit.exe', '-show'], timeout=15, creationflags=0x08000000)   # Windows-un simvol yaddaşını yenilə
        except Exception: pass
        ayar_yaz({'simvol': exe + '|2'})
        self.log('Masaüstündə "FACTS Komekci" simvolu yaradıldı' + (' (sadə üsulla)' if len(xetalar) >= 2 else ''))

    def yenile_yoxla(self, el=False):
        """Yeni versiya varsa yükləyib quraşdırır və yenidən açılır. True — proqram bağlanır."""
        try:
            y = yenilik_yoxla()
            if y:
                self.log(f'Yeni versiya var: {y[0]} — yüklənir…'); self.yen_yaz(f'Yeni versiya {y[0]} yüklənir — köməkçi özü yenidən açılacaq', '#3b82f6'); ozunu_yenile(y[1], self.log)
                self.isleyir = False; self.r.after(500, self.r.destroy); return True
            if el: self.log(f'Ən son versiya qurulub ({V.VERSIYA})'); self.yen_yaz(f'✓ Ən son versiya qurulub ({V.VERSIYA})', '#1f8a4c')
        except Exception as e: self.log(f'Yeniləmə yoxlanmadı: {e}'); self.yen_yaz(f'Yoxlanmadı: {e}', '#b42318')
        return False

    def bagla(self):
        if messagebox.askyesno('Bağla', 'Köməkçi bağlansın? Bağlı olanda FACTS-dakı vergi tapşırıqları icra olunmur.'): self.r.destroy()

    # ---------------- arxa plan
    def dovr(self):
        ic = V.Icraci(self.f, log=self.log, kod_cb=self.kod, banklar=lambda: ayar_oxu().get('banklar') or [])
        son_yox = 0
        while self.isleyir:
            # tapşırıqlar arasında (heç nə icra olunmayanda) hər 3 saatdan bir yeni versiyanı yoxla
            if getattr(sys, 'frozen', False) and (time.time() - son_yox > 3600 or self.yeni_yox):
                son_yox = time.time(); el = self.yeni_yox; self.yeni_yox = False
                if self.yenile_yoxla(el): return
            if self.pauza: time.sleep(ARALIQ); continue
            try:
                n = ic.bir_dovr()
                if self.son_xeta: self.log('Bağlantı bərpa olundu'); self.son_xeta = None
                self.hal_yaz('Hazırdır — tapşırıq gözlənilir' if not n else f'{n} tapşırıq icra olundu', '#1f8a4c')
            except V.Xeta as e:
                if str(e) != self.son_xeta: self.log(str(e)); self.son_xeta = str(e)
                self.hal_yaz('Bağlantı problemi — yenidən cəhd edilir', '#b54708')
            except Exception as e:
                if repr(e) != self.son_xeta: self.log('Xəta: ' + repr(e)); self.son_xeta = repr(e)
                self.hal_yaz('Xəta — jurnala baxın', '#b42318')
            time.sleep(ARALIQ)


def main():
    try:   # köhnə versiyanın faylını təmizlə
        if getattr(sys, 'frozen', False) and os.path.exists(sys.executable + '.old'): os.remove(sys.executable + '.old')
    except Exception: pass
    try:   # yalnız bir nüsxə işləsin (yenilənmədən sonra köhnə nüsxənin bağlanmasını gözləyir)
        for c in range(30 if '--yenilendi' in sys.argv else 1):
            try: sk = socket.socket(); sk.bind(('127.0.0.1', PORT_TEK)); sk.listen(1); main._sk = sk; break
            except OSError:
                if c >= (29 if '--yenilendi' in sys.argv else 0): raise
                sk.close(); time.sleep(1)
    except OSError:
        try:
            r = tk.Tk(); r.withdraw(); messagebox.showinfo('FACTS Köməkçi', 'Köməkçi artıq işləyir (tapşırıqlar panelində və ya kiçildilmiş pəncərədə).'); r.destroy()
        finally: return
    App().r.mainloop()


if __name__ == '__main__':
    main()
