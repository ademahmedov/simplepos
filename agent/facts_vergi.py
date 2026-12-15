"""FACTS Köməkçi — Windows pəncərəsi.

Köməkçi FACTS-dakı tapşırıqları gözləyir, Asan İmza girişini başladır (təsdiq sizin telefonunuzda),
vergi kabinetindən məlumatı oxuyub FACTS-a qaytarır. PIN-lər heç vaxt soruşulmur və saxlanmır.
"""
import os, sys, json, time, threading, socket, base64, ctypes, datetime, traceback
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


class App:
    def __init__(self):
        self.r = tk.Tk(); self.r.title(f'FACTS Köməkçi {V.VERSIYA}'); self.r.geometry('640x560'); self.r.minsize(560, 480)
        self.r.configure(bg='#f5f6fb')
        try:
            if getattr(sys, 'frozen', False): self.r.iconbitmap(default=os.path.join(sys._MEIPASS, 'ikon.ico'))
        except Exception: pass
        self.f = V.Facts(SUPABASE_URL, SUPABASE_ACAR, log=self.log)
        self.isleyir = False; self.son_xeta = None
        self.ciz()
        a = ayar_oxu()
        if a.get('refresh'):
            try: self.f.berpa(a['refresh']); self.f.email = a.get('email'); self.giris_ok()
            except Exception as e: self.log(f'Yadda saxlanmış giriş işləmədi: {e}'); self.giris_goster(a.get('email', ''))
        else: self.giris_goster(a.get('email', ''))
        self.r.protocol('WM_DELETE_WINDOW', self.bagla)

    # ---------------- pəncərə
    def ciz(self):
        s = ttk.Style(); s.theme_use('clam')
        s.configure('B.TButton', font=('Segoe UI', 10, 'bold'), foreground='white', background=BENOVSEYI, padding=8, borderwidth=0)
        s.map('B.TButton', background=[('active', GOY)])
        s.configure('TButton', font=('Segoe UI', 10), padding=6)
        ust = tk.Frame(self.r, bg=TUND, height=64); ust.pack(fill='x')
        tk.Label(ust, text='FACTS', fg='white', bg=TUND, font=('Segoe UI', 18, 'bold')).pack(side='left', padx=(18, 8), pady=12)
        tk.Label(ust, text='Köməkçi', fg='#c7cbe8', bg=TUND, font=('Segoe UI', 12)).pack(side='left', pady=12)
        self.v_hal = tk.Label(ust, text='', fg='#c7cbe8', bg=TUND, font=('Segoe UI', 10)); self.v_hal.pack(side='right', padx=18)

        self.kod_q = tk.Frame(self.r, bg='#fff4d6', highlightthickness=1, highlightbackground='#f2c94c')
        self.kod_t = tk.Label(self.kod_q, text='', bg='#fff4d6', fg='#7a5500', font=('Segoe UI', 11)); self.kod_t.pack(pady=(10, 0))
        self.kod_l = tk.Label(self.kod_q, text='', bg='#fff4d6', fg='#3d2b00', font=('Segoe UI', 34, 'bold')); self.kod_l.pack(pady=(0, 10))

        self.giris_q = tk.Frame(self.r, bg='#f5f6fb')
        tk.Label(self.giris_q, text='FACTS hesabınıza daxil olun', bg='#f5f6fb', font=('Segoe UI', 13, 'bold')).grid(row=0, column=0, columnspan=2, sticky='w', pady=(0, 8))
        tk.Label(self.giris_q, text='E-poçt', bg='#f5f6fb', font=('Segoe UI', 10)).grid(row=1, column=0, sticky='w')
        self.e_mail = ttk.Entry(self.giris_q, width=36, font=('Segoe UI', 11)); self.e_mail.grid(row=1, column=1, pady=4, sticky='we')
        tk.Label(self.giris_q, text='Şifrə', bg='#f5f6fb', font=('Segoe UI', 10)).grid(row=2, column=0, sticky='w')
        self.e_sifre = ttk.Entry(self.giris_q, width=36, show='•', font=('Segoe UI', 11)); self.e_sifre.grid(row=2, column=1, pady=4, sticky='we')
        self.e_sifre.bind('<Return>', lambda e: self.daxil_ol())
        ttk.Button(self.giris_q, text='Daxil ol', style='B.TButton', command=self.daxil_ol).grid(row=3, column=1, sticky='e', pady=(8, 0))
        tk.Label(self.giris_q, text='Şifrə bu kompüterdə saxlanmır — yalnız giriş açarı, Windows tərəfindən şifrələnmiş şəkildə.', bg='#f5f6fb', fg=BOZ,
                 font=('Segoe UI', 9), wraplength=520, justify='left').grid(row=4, column=0, columnspan=2, sticky='w', pady=(10, 0))

        self.is_q = tk.Frame(self.r, bg='#f5f6fb')
        sat = tk.Frame(self.is_q, bg='#f5f6fb'); sat.pack(fill='x')
        self.hal = tk.Label(sat, text='', bg='#f5f6fb', font=('Segoe UI', 11, 'bold'), fg='#1f8a4c'); self.hal.pack(side='left')
        ttk.Button(sat, text='Hesabdan çıx', command=self.cix).pack(side='right')
        ttk.Button(sat, text='Bank girişləri', command=self.bank_pencere).pack(side='right', padx=(0, 8))
        ttk.Button(sat, text='Yeniləməni yoxla', command=self.yenile_dugme).pack(side='right', padx=(0, 8))
        self.bas_var = tk.BooleanVar(value=os.path.exists(BASLA_FAYL))
        if os.name == 'nt':
            ttk.Checkbutton(self.is_q, text='Windows açılanda avtomatik başlasın', variable=self.bas_var, command=self.basla_deyis).pack(anchor='w', pady=(8, 0))
        if os.name == 'nt':
            ttk.Button(self.is_q, text='Masaüstündə simvol yarat', command=lambda: self.simvol(True)).pack(anchor='w', pady=(6, 0))
        tk.Label(self.is_q, text='Bu pəncərəni bağlamayın — kiçildə bilərsiniz. Tapşırıqları FACTS-da "Köməkçi" bölməsindən verin.',
                 bg='#f5f6fb', fg=BOZ, font=('Segoe UI', 9), wraplength=580, justify='left').pack(anchor='w', pady=(6, 0))

        jq = tk.Frame(self.r, bg='#f5f6fb'); jq.pack(side='bottom', fill='both', expand=True, padx=18, pady=(4, 14))
        tk.Label(jq, text='İş jurnalı', bg='#f5f6fb', fg=BOZ, font=('Segoe UI', 9, 'bold')).pack(anchor='w')
        self.jurnal = tk.Text(jq, height=12, font=('Consolas', 9), bg='white', relief='flat', highlightthickness=1, highlightbackground='#e3e5f0', state='disabled')
        self.jurnal.pack(fill='both', expand=True)

    def giris_goster(self, email=''):
        self.is_q.pack_forget(); self.giris_q.pack(fill='x', padx=18, pady=16)
        self.e_mail.delete(0, 'end'); self.e_mail.insert(0, email or ''); (self.e_sifre if email else self.e_mail).focus_set()
        self.v_hal.config(text='giriş edilməyib')

    def giris_ok(self):
        self.giris_q.pack_forget(); self.is_q.pack(fill='x', padx=18, pady=16)
        self.v_hal.config(text=self.f.email or ''); self.hal_yaz('Hazırdır — tapşırıq gözlənilir', '#1f8a4c')
        ayar_yaz({'email': self.f.email, 'refresh': self.f.refresh})
        if not self.isleyir:
            self.isleyir = True; self.yeni_yox = True; self.f.yarimciq_bagla(); threading.Thread(target=self.dovr, daemon=True).start()
            if os.name == 'nt' and getattr(sys, 'frozen', False) and ayar_oxu().get('simvol') != sys.executable + '|2':
                threading.Thread(target=self.simvol, daemon=True).start()

    def hal_yaz(self, t, reng='#1f8a4c'): self.r.after(0, lambda: self.hal.config(text=t, fg=reng))

    def log(self, m):
        s = f'{datetime.datetime.now():%d.%m %H:%M:%S}  {m}\n'
        def y():
            self.jurnal.config(state='normal'); self.jurnal.insert('end', s); self.jurnal.see('end'); self.jurnal.config(state='disabled')
        try: self.r.after(0, y)
        except Exception: pass
        try:
            os.makedirs(QOVLUQ, exist_ok=True)
            with open(JURNAL, 'a', encoding='utf-8') as f: f.write(s)
        except Exception: pass

    def kod(self, k, voen):
        def y():
            if k:
                self.kod_t.config(text=f'VÖEN {voen} — telefonunuzda Asan İmza sorğusunu təsdiqləyin. Telefondakı kod bu olmalıdır:')
                self.kod_l.config(text=k); self.kod_q.pack(fill='x', padx=18, pady=(14, 0), after=self.r.winfo_children()[0])
                # pəncərə önə çıxarılmır — kod saytdakı pəncərədə də göstərilir
            else: self.kod_q.pack_forget()
        self.r.after(0, y)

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

    def yenile_dugme(self):
        if not getattr(sys, 'frozen', False): return self.log('Yeniləmə yalnız .exe versiyasında işləyir')
        self.log('Yeni versiya yoxlanılır…')
        threading.Thread(target=self.yenile_yoxla, args=(True,), daemon=True).start()

    def bank_pencere(self):
        w = tk.Toplevel(self.r); w.title('Bank girişləri'); w.geometry('600x480'); w.configure(bg='#f5f6fb'); w.transient(self.r); w.grab_set()
        tk.Label(w, text='Birbank Biznes (Kapital Bank) API girişləri', bg='#f5f6fb', font=('Segoe UI', 12, 'bold')).pack(anchor='w', padx=16, pady=(14, 2))
        tk.Label(w, text='Şifrələr yalnız bu kompüterdə, Windows tərəfindən şifrələnmiş saxlanır və FACTS-a göndərilmir. '
                         'Köməkçi bankda köçürməni yalnız YARADIR — imzalamaq sizin özünüzün Birbank Biznesdə işidir.',
                 bg='#f5f6fb', fg=BOZ, font=('Segoe UI', 9), wraplength=520, justify='left').pack(anchor='w', padx=16)
        lb = tk.Listbox(w, height=5, font=('Segoe UI', 10)); lb.pack(fill='x', padx=16, pady=8)
        def yenile():
            lb.delete(0, 'end')
            for g in ayar_oxu().get('banklar') or []: lb.insert('end', f"{g.get('ad') or 'Birbank'}  ·  {'TEST' if g.get('muhit') == 'test' else 'REAL'}  ·  {g.get('istifadeci')}  ·  {('VÖEN ' + g['voen']) if g.get('voen') else 'bütün şirkətlər'}")
        yenile()
        fr = tk.Frame(w, bg='#f5f6fb'); fr.pack(fill='x', padx=16)
        tk.Label(fr, text='Ad', bg='#f5f6fb').grid(row=0, column=0, sticky='w'); e_ad = ttk.Entry(fr, width=30); e_ad.grid(row=0, column=1, sticky='we', pady=3); e_ad.insert(0, 'Kapital Bank')
        tk.Label(fr, text='Mühit', bg='#f5f6fb').grid(row=1, column=0, sticky='w')
        mv = tk.StringVar(value='Test'); ttk.Combobox(fr, textvariable=mv, values=['Test', 'Real'], state='readonly', width=10).grid(row=1, column=1, sticky='w', pady=3)
        tk.Label(fr, text='İstifadəçi adı', bg='#f5f6fb').grid(row=2, column=0, sticky='w'); e_u = ttk.Entry(fr, width=30); e_u.grid(row=2, column=1, sticky='we', pady=3)
        tk.Label(fr, text='Şifrə', bg='#f5f6fb').grid(row=3, column=0, sticky='w'); e_p = ttk.Entry(fr, width=30, show='•'); e_p.grid(row=3, column=1, sticky='we', pady=3)
        tk.Label(fr, text='Şirkətin VÖEN-i', bg='#f5f6fb').grid(row=4, column=0, sticky='w'); e_v = ttk.Entry(fr, width=30); e_v.grid(row=4, column=1, sticky='we', pady=3)
        tk.Label(fr, text='(bu giriş yalnız həmin şirkət üçün işlədilsin; boş qalsa — bütün şirkətlər üçün)', bg='#f5f6fb', fg=BOZ, font=('Segoe UI', 8)).grid(row=5, column=1, sticky='w')
        def elave():
            u, pw = e_u.get().strip(), e_p.get()
            if not u or not pw: return messagebox.showwarning('Bank', 'İstifadəçi adı və şifrəni yazın', parent=w)
            vv = ''.join(ch for ch in e_v.get() if ch.isdigit())
            if vv and len(vv) != 10: return messagebox.showwarning('Bank', 'VÖEN 10 rəqəm olmalıdır', parent=w)
            g = {'ad': e_ad.get().strip() or 'Birbank', 'muhit': 'test' if mv.get() == 'Test' else 'real', 'istifadeci': u, 'sifre': pw, 'voen': vv}
            try: V.Birbank(g, self.log).giris()
            except Exception as x:
                if not messagebox.askyesno('Bank', f'Giriş yoxlanmadı:\n{x}\n\nYenə də saxlansın?', parent=w): return
            B = [b for b in ayar_oxu().get('banklar') or [] if not (b.get('istifadeci') == u and b.get('muhit') == g['muhit'] and (b.get('voen') or '') == vv)] + [g]
            ayar_yaz({'banklar': B}); e_p.delete(0, 'end'); yenile(); self.log(f"Bank girişi saxlandı: {g['ad']} ({g['muhit']})")
        def sil():
            i = lb.curselection()
            if not i or not messagebox.askyesno('Bank', 'Seçilmiş giriş bu kompüterdən silinsin?', parent=w): return
            B = ayar_oxu().get('banklar') or []; B.pop(i[0]); ayar_yaz({'banklar': B}); yenile()
        bt = tk.Frame(w, bg='#f5f6fb'); bt.pack(fill='x', padx=16, pady=10)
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
                self.log(f'Yeni versiya var: {y[0]} — yüklənir…'); ozunu_yenile(y[1], self.log)
                self.isleyir = False; self.r.after(500, self.r.destroy); return True
            if el: self.log(f'Ən son versiya qurulub ({V.VERSIYA})')
        except Exception as e: self.log(f'Yeniləmə yoxlanmadı: {e}')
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
