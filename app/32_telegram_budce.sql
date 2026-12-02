-- =====================================================================
--  Telegram (mühasibat): büdcəyə ödəniləcək vergi və sosial ödənişlər.
--  Hesablama proqramdakı "Büdcə ödənişləri" ilə eynidir:
--   * ay üçün yadda saxlanmış əmək haqqı cədvəli varsa — ondan, yoxdursa əməkdaşlardan (iş günlərinə görə);
--   * fərdi sahibkar: İTS (min. əməkhaqqının 4%-i) və MDSS (satışın 2%-i, 15%–100% min. əməkhaqqı);
--   * icarə vergisi (14%), aylıq satışdan ƏDV (18/118 × rentabellik).
--  Təkrar işlətmək təhlükəsizdir.
-- =====================================================================

-- iş günləri (B.e–Cümə, bayram və köçürülmüş istirahət günləri çıxılmaqla)
create or replace function public.is_gunleri(a date, b date) returns int
language sql immutable as $$
  select count(*)::int from generate_series(a, b, interval '1 day') d
  where extract(isodow from d) < 6
    and to_char(d, 'YYYY-MM-DD') <> all (array[
      '2026-01-01','2026-01-02','2026-01-20','2026-03-09','2026-03-20','2026-03-23','2026-03-24','2026-03-25','2026-03-26','2026-03-27',
      '2026-03-30','2026-05-11','2026-05-27','2026-05-28','2026-05-29','2026-06-15','2026-06-26','2026-11-09','2026-11-10','2026-12-31'])
$$;

-- bir işçinin aylıq vergi və sığortaları (proqramdakı emekHesabla ilə eyni)
create or replace function public.emek_hesabla(g numeric, il int, esas boolean,
  out gv numeric, out dsmf_i numeric, out dsmf_v numeric, out iss_i numeric, out iss_v numeric, out tib_i numeric, out tib_v numeric)
language plpgsql immutable as $$
declare p numeric; b1 numeric; b2 numeric; hed numeric;
begin
  g := coalesce(g, 0);
  if il < 2026 then gv := case when g <= 8000 then 0 else 0.14 * (g - 8000) end;
  else
    select x.p, x.b1, x.b2 into p, b1, b2 from (values (case when il = 2026 then 0.03 when il = 2027 then 0.05 else 0.07 end,
      case when il = 2026 then 75 when il = 2027 then 125 else 175 end, case when il = 2026 then 625 when il = 2027 then 675 else 725 end)) x(p, b1, b2);
    gv := case when g <= 2500 then p * greatest(0, g - case when esas then 200 else 0 end) when g <= 8000 then b1 + 0.10 * (g - 2500) else b2 + 0.14 * (g - 8000) end;
  end if;
  dsmf_i := case when g <= 200 then 0.03 * g when g <= 8000 then 6 + 0.10 * (g - 200) else 786 + 0.10 * (g - 8000) end;
  dsmf_v := case when g <= 200 then 0.22 * g when g <= 8000 then 44 + 0.15 * (g - 200) else 1214 + 0.11 * (g - 8000) end;
  iss_i := 0.005 * g; iss_v := 0.005 * g;
  hed := case when il >= 2026 then 2500 else 8000 end;
  tib_i := case when g <= hed then 0.02 * g else hed * 0.02 + 0.005 * (g - hed) end; tib_v := tib_i;
  gv := round(gv, 2); dsmf_i := round(dsmf_i, 2); dsmf_v := round(dsmf_v, 2); iss_i := round(iss_i, 2); iss_v := round(iss_v, 2); tib_i := round(tib_i, 2); tib_v := round(tib_v, 2);
end $$;

-- məbləğ qəpiklə: 1 234,56 ₼
create or replace function public.tg_m2(x numeric) returns text language sql immutable as $$
  select replace(replace(to_char(round(coalesce(x, 0), 2), 'FM999,999,999,990.00'), ',', ' '), '.', ',') || ' ₼'
$$;

-- şirkətin bir ay üzrə büdcə ödənişləri (qruplar üzrə)
create or replace function public.budce_ay(m bigint, ay date,
  out gv numeric, out dsmf numeric, out issizlik numeric, out tibbi numeric, out sahibkar numeric, out icare numeric, out edv numeric, out isci_say int)
language plpgsql stable security definer set search_path = public as $$
declare il int := extract(year from ay)::int; son date := (date_trunc('month', ay) + interval '1 month - 1 day')::date;
  me numeric := 400; fs boolean; hf text; voen text; satis numeric; azad numeric; rent numeric; ic numeric; tam int;
begin
  ay := date_trunc('month', ay)::date;
  select coalesce(sum(gelir_vergisi), 0), coalesce(sum(dsmf_isci + dsmf_isveren), 0), coalesce(sum(issizlik_isci + issizlik_isveren), 0), coalesce(sum(tibbi_isci + tibbi_isveren), 0), count(*)
    into gv, dsmf, issizlik, tibbi, isci_say from emek_haqqi h where h.magaza_id = m and h.ay = budce_ay.ay;
  if isci_say = 0 then   -- cədvəl saxlanmayıb: əməkdaşlardan hesabla (iş günlərinə görə)
    tam := public.is_gunleri(ay, son);
    select coalesce(sum(r.gv), 0), coalesce(sum(r.dsmf_i + r.dsmf_v), 0), coalesce(sum(r.iss_i + r.iss_v), 0), coalesce(sum(r.tib_i + r.tib_v), 0), count(*)
      into gv, dsmf, issizlik, tibbi, isci_say
      from emekdaslar e,
           lateral (select case when tam = 0 then coalesce(e.maas, 0)
                    else round(coalesce(e.maas, 0) * least(public.is_gunleri(greatest(ay, coalesce(e.ise_qebul, ay)), least(son, coalesce(e.cixis, son))), tam) / tam, 2) end g) x,
           lateral public.emek_hesabla(x.g, il, coalesce(e.esas_is, true)) r
     where e.magaza_id = m and (e.ise_qebul is null or e.ise_qebul <= son) and (e.cixis is null or e.cixis >= ay);
  end if;
  select max(deyer) filter (where acar = 'huquqi_forma'), max(deyer) filter (where acar = 'firma_voen'),
         coalesce(max(nullif(regexp_replace(deyer, '[^0-9.]', '', 'g'), '')::numeric) filter (where acar = 'mdss_gelir_' || to_char(ay, 'YYYY-MM')), 0),
         coalesce(max(nullif(regexp_replace(deyer, '[^0-9.]', '', 'g'), '')::numeric) filter (where acar = 'satis_azad_' || to_char(ay, 'YYYY-MM')), 0),
         coalesce(max(nullif(replace(deyer, ',', '.'), '')::numeric) filter (where acar = 'edv_rent'), 8),
         coalesce(max(nullif(regexp_replace(deyer, '[^0-9.]', '', 'g'), '')::numeric) filter (where acar = 'icare_aylik'), 0)
    into hf, voen, satis, azad, rent, ic from ayarlar where magaza_id = m;
  fs := case when coalesce(hf, '') <> '' then hf = 'Fərdi sahibkar' else right(regexp_replace(coalesce(voen, ''), '\D', '', 'g'), 1) = '2' end;
  sahibkar := case when fs and il >= 2026 then round(me * 0.04, 2) + round(least(greatest((satis + azad) * 0.02, me * 0.15), me), 2) else 0 end;
  icare := round(ic * 0.14, 2);
  edv := round(round(satis * 18 / 118, 2) * rent / 100, 2);
end $$;
revoke all on function public.budce_ay(bigint, date) from public, anon, authenticated;

-- mühasibat xülasəsinə "Büdcəyə ödəniləcək" bölməsi
create or replace function public.telegram_metn_muh(d date default null, mg bigint default null) returns text
language plpgsql stable security definer set search_path = public as $f$
declare
  g date := coalesce(d, public.bugun());
  ay0 date; m bigint;
  aylar text[] := array['yanvar','fevral','mart','aprel','may','iyun','iyul','avqust','sentyabr','oktyabr','noyabr','dekabr'];
  firma text; gs int; gc numeric; ge numeric; ds int; dc numeric; de numeric; odg numeric; odd numeric;
  ags int; agc numeric; age numeric; ads int; adc numeric; ade numeric; evez numeric;
  kred numeric; kred_n int; deb numeric; deb_n int; bank numeric; son date; t text; b record; bay date; bcem numeric;
begin
  if auth.uid() is not null then
    if not public.icazem('ayarlar') and not public.icazem('hesabat') then raise exception 'İcazə yoxdur'; end if;
    m := public.magazam();
  else
    m := mg;
  end if;
  ay0 := date_trunc('month', g)::date;
  select ad into firma from magazalar where id = m;
  select count(*) filter (where istiqamet = 'gelen'), coalesce(sum(esas + edv + edvsiz) filter (where istiqamet = 'gelen'), 0), coalesce(sum(edv) filter (where istiqamet = 'gelen'), 0),
         count(*) filter (where istiqamet = 'geden'), coalesce(sum(esas + edv + edvsiz) filter (where istiqamet = 'geden'), 0), coalesce(sum(edv) filter (where istiqamet = 'geden'), 0)
    into gs, gc, ge, ds, dc, de from qaimeler where magaza_id = m and tarix = g;
  select coalesce(sum(o.mebleg) filter (where q.istiqamet = 'gelen'), 0), coalesce(sum(o.mebleg) filter (where q.istiqamet = 'geden'), 0)
    into odg, odd from qaime_odenisleri o join qaimeler q on q.id = o.qaime_id where o.magaza_id = m and o.tarix = g;
  select count(*) filter (where istiqamet = 'gelen'), coalesce(sum(esas + edv + edvsiz) filter (where istiqamet = 'gelen'), 0), coalesce(sum(edv) filter (where istiqamet = 'gelen'), 0),
         count(*) filter (where istiqamet = 'geden'), coalesce(sum(esas + edv + edvsiz) filter (where istiqamet = 'geden'), 0), coalesce(sum(edv) filter (where istiqamet = 'geden'), 0)
    into ags, agc, age, ads, adc, ade from qaimeler where magaza_id = m and tarix between ay0 and g;
  select coalesce(sum(o.edv), 0) into evez from qaime_odenisleri o join qaimeler q on q.id = o.qaime_id
    where o.magaza_id = m and q.istiqamet = 'gelen' and o.tarix between ay0 and g;
  evez := evez + coalesce((select sum(edv) from gomruk where magaza_id = m and nov = 'idxal' and tarix between ay0 and g), 0);
  select coalesce(sum(x.qaliq) filter (where x.istiqamet = 'gelen' and x.qaliq > 0), 0), count(*) filter (where x.istiqamet = 'gelen' and x.qaliq > 0),
         coalesce(sum(x.qaliq) filter (where x.istiqamet = 'geden' and x.qaliq > 0), 0), count(*) filter (where x.istiqamet = 'geden' and x.qaliq > 0)
    into kred, kred_n, deb, deb_n
    from (select q.istiqamet, q.esas + q.edv + q.edvsiz - coalesce((select sum(mebleg) from qaime_odenisleri where qaime_id = q.id), 0) qaliq
          from qaimeler q where q.magaza_id = m) x;
  select coalesce(sum(h.ilkin_qaliq), 0)
       + coalesce((select sum(case when e.nov = 'Mədaxil' then e.mebleg else -e.mebleg end) from bank_emeliyyatlari e where e.magaza_id = m and e.hesab_id is not null), 0)
       + coalesce((select sum(case when q.istiqamet = 'geden' then o.mebleg else -o.mebleg end) from qaime_odenisleri o join qaimeler q on q.id = o.qaime_id where o.magaza_id = m and o.hesab_id is not null), 0)
    into bank from bank_hesablari h where h.magaza_id = m;
  -- növbəti müddət: ayın 20-si; ödəniş ondan əvvəlki ay üzrədir
  son := case when extract(day from g) <= 20 then ay0 + 19 else (ay0 + interval '1 month')::date + 19 end;
  bay := (date_trunc('month', son) - interval '1 month')::date;
  select * into b from public.budce_ay(m, bay);
  bcem := b.gv + b.dsmf + b.issizlik + b.tibbi + b.sahibkar + b.icare + b.edv;

  t := '📊 <b>' || tg_h(firma) || '</b> — ' || to_char(g, 'DD.MM.YYYY') || chr(10) || chr(10)
    || '<b>Bu gün</b>' || chr(10)
    || '📥 Gələn qaimə: ' || gs || ' · ' || tg_m(gc) || case when ge > 0 then ' (ƏDV ' || tg_m(ge) || ')' else '' end || chr(10)
    || '📤 Gedən qaimə: ' || ds || ' · ' || tg_m(dc) || case when de > 0 then ' (ƏDV ' || tg_m(de) || ')' else '' end || chr(10)
    || '💸 Təchizatçılara ödənilib: ' || tg_m(odg) || chr(10)
    || '💵 Alıcılardan daxil olub: ' || tg_m(odd) || chr(10) || chr(10)
    || '<b>Bu ay (' || aylar[extract(month from g)::int] || ')</b>' || chr(10)
    || 'Gələn: ' || ags || ' qaimə · ' || tg_m(agc) || ' (ƏDV ' || tg_m(age) || ')' || chr(10)
    || 'Gedən: ' || ads || ' qaimə · ' || tg_m(adc) || ' (ƏDV ' || tg_m(ade) || ')' || chr(10)
    || (case when ade - evez > 0 then '🔺' else '🔹' end) || ' ƏDV (hesablanmış − əvəzləşən): ' || tg_m(ade - evez) || chr(10) || chr(10)
    || '<b>Büdcəyə ödəniləcək — ' || aylar[extract(month from bay)::int] || ' üzrə</b>' || chr(10)
    || case when b.isci_say > 0 then '👥 Əmək haqqı: ' || b.isci_say || ' işçi' || chr(10)
         || '   • DSMF (sosial sığorta): ' || tg_m2(b.dsmf) || chr(10)
         || '   • İcbari tibbi sığorta: ' || tg_m2(b.tibbi) || chr(10)
         || '   • İşsizlikdən sığorta: ' || tg_m2(b.issizlik) || chr(10)
         || '   • Gəlir vergisi: ' || tg_m2(b.gv) || chr(10) else '' end
    || case when b.sahibkar > 0 then '👤 Sahibkarın MDSS və İTS-i: ' || tg_m2(b.sahibkar) || chr(10) else '' end
    || case when b.icare > 0 then '🏠 İcarə vergisi: ' || tg_m2(b.icare) || chr(10) else '' end
    || case when b.edv > 0 then '🧮 ƏDV (aylıq satışdan): ' || tg_m2(b.edv) || chr(10) else '' end
    || '💰 <b>Cəmi: ' || tg_m2(bcem) || '</b> — son tarix ' || extract(day from son)::int || ' ' || aylar[extract(month from son)::int]
    || ' (' || (son - g) || ' gün qalıb)' || chr(10) || chr(10)
    || '<b>Vəziyyət</b>' || chr(10)
    || '🏦 Bank qalığı: ' || tg_m(bank) || chr(10)
    || '📋 Təchizatçılara borc: ' || tg_m(kred) || ' (' || kred_n || ' qaimə)' || chr(10)
    || '📋 Alıcıların borcu: ' || tg_m(deb) || ' (' || deb_n || ' qaimə)';
  return t;
end $f$;
revoke all on function public.telegram_metn_muh(date, bigint) from public, anon;
grant execute on function public.telegram_metn_muh(date, bigint) to authenticated;
notify pgrst, 'reload schema';
