"""CI: pəncərənin bütün bölmələri qurulur və nümunə tapşırıqlarla çəkilir (şəbəkə yoxdur)."""
import datetime, facts_vergi as F
a = F.App()
a.giris_q.pack_forget(); a.is_q.pack(fill='both', expand=True)
now = datetime.datetime.now(datetime.timezone.utc).isoformat()
a.T = [{'id': 3, 'nov': 'bank_imza', 'status': 'sual', 'mesaj': 'Balans çatmır — davam edilsin?', 'voen': '0701220521', 'yaradilib': now, 'yenilenib': now},
       {'id': 2, 'nov': 'gelen_qaimeler', 'status': 'bitdi', 'mesaj': '12 qaimə', 'voen': '0701220521', 'yaradilib': now, 'yenilenib': now},
       {'id': 1, 'nov': 'bank_kocurme', 'status': 'xeta', 'mesaj': 'xəta', 'voen': '', 'yaradilib': now, 'yenilenib': now}]
for k in a.bolmeler: a.bolme(k) if k != 'tap' else (a.bolmeler['tap'].pack(fill='both', expand=True), a.tap_ciz())
a.izle_ciz(); a.kod('1234', '0701220521'); a.hal_yaz('Hazırdır'); a.pauza_deyis(); a.pauza_deyis(); a.log('test xəta'); a.yen_yaz('test')
a.r.update()
import os
if os.environ.get('SHOT'):
    try:
        from PIL import ImageGrab
        a.r.geometry('860x600+0+0'); a.r.lift(); a.r.attributes('-topmost', True)
        for k in a.bolmeler:
            a.bolme(k) if k != 'tap' else (a.bolme('tap'), a.tap_ciz()); a.r.update(); a.r.after(400); a.r.update()
            x, y = a.r.winfo_rootx(), a.r.winfo_rooty(); ImageGrab.grab((x, y, x + a.r.winfo_width(), y + a.r.winfo_height())).save(f'shot_{k}.png')
    except Exception as e: print('shot', e)
a.r.after(300, a.r.destroy); a.r.mainloop()
assert a.st_l['gozle'].cget('text') == '1', a.st_l['gozle'].cget('text')
print('UI OK')
