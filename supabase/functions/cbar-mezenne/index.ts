// AMB (cbar.az) rəsmi məzənnələri: { tarixler: ["YYYY-MM-DD", ...] } → { netice: { tarix: { USD: 1.7, ... } }, tapilmadi: [...] }
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const js = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dmy = (t: string) => t.slice(8, 10) + '.' + t.slice(5, 7) + '.' + t.slice(0, 4);

async function gun(t: string): Promise<Record<string, number> | null> {
  const r = await fetch(`https://www.cbar.az/currencies/${dmy(t)}.xml`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) return null;
  const x = await r.text(), o: Record<string, number> = {};
  for (const m of x.matchAll(/<Valute\s+Code="([A-Z]{3})"\s*>\s*<Nominal>([^<]*)<\/Nominal>[\s\S]*?<Value>([^<]*)<\/Value>/g)) {
    const n = parseFloat(m[2].replace(',', '.')) || 1, v = parseFloat(m[3].replace(',', '.'));
    if (v > 0 && !/^X(AU|AG|PT|PD)$/.test(m[1])) o[m[1]] = Math.round(v / n * 1e6) / 1e6;
  }
  return Object.keys(o).length ? o : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  let b: { tarixler?: unknown };
  try { b = await req.json(); } catch (_) { return js({ xeta: 'JSON gözlənilir' }, 400); }
  const sabah = iso(new Date(Date.now() + 864e5));
  const T = [...new Set(Array.isArray(b.tarixler) ? b.tarixler : [])].filter((t): t is string => typeof t === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t) && t <= sabah && t >= '2000-01-01');
  if (!T.length || T.length > 60) return js({ xeta: '1–60 tarix göndərin' }, 400);
  const netice: Record<string, Record<string, number>> = {}, tapilmadi: string[] = [];
  await Promise.all(T.map(async (t) => {
    // Bayram / istirahət günü fayl yoxdursa, əvvəlki günlərə baxılır (7 günə qədər)
    for (let i = 0; i < 8; i++) {
      const d = new Date(t + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - i);
      try { const o = await gun(iso(d)); if (o) { netice[t] = o; return; } } catch (_) { /* növbəti gün */ }
    }
    tapilmadi.push(t);
  }));
  return js({ netice, tapilmadi });
});
