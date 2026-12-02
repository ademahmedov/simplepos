-- =====================================================================
--  Telegram xülasəsi mühasibat şirkətləri üçün: qaimələr, ödənişlər, ƏDV, borclar, bank, növbəti müddət.
--  Təkrar işlətmək təhlükəsizdir.
-- =====================================================================
create or replace function public.telegram_metn_muh(d date default null, mg bigint default null) returns text
language plpgsql stable security definer set search_path = public as $f$
declare
  g date := coalesce(d, public.bugun());
  ay0 date; m bigint;
  aylar text[] := array['yanvar','fevral','mart','aprel','may','iyun','iyul','avqust','sentyabr','oktyabr','noyabr','dekabr'];
  firma text; gs int; gc numeric; ge numeric; ds int; dc numeric; de numeric; odg numeric; odd numeric;
  ags int; agc numeric; age numeric; ads int; adc numeric; ade numeric; evez numeric;
  kred numeric; kred_n int; deb numeric; deb_n int; bank numeric; son date; t text;
begin
  if auth.uid() is not null then
    if not public.icazem('ayarlar') and not public.icazem('hesabat') then raise exception 'İcazə yoxdur'; end if;
    m := public.magazam();
  else
    m := mg;
  end if;
  ay0 := date_trunc('month', g)::date;
  select ad into firma from magazalar where id = m;
  -- bu gün
  select count(*) filter (where istiqamet = 'gelen'), coalesce(sum(esas + edv + edvsiz) filter (where istiqamet = 'gelen'), 0), coalesce(sum(edv) filter (where istiqamet = 'gelen'), 0),
         count(*) filter (where istiqamet = 'geden'), coalesce(sum(esas + edv + edvsiz) filter (where istiqamet = 'geden'), 0), coalesce(sum(edv) filter (where istiqamet = 'geden'), 0)
    into gs, gc, ge, ds, dc, de from qaimeler where magaza_id = m and tarix = g;
  select coalesce(sum(o.mebleg) filter (where q.istiqamet = 'gelen'), 0), coalesce(sum(o.mebleg) filter (where q.istiqamet = 'geden'), 0)
    into odg, odd from qaime_odenisleri o join qaimeler q on q.id = o.qaime_id where o.magaza_id = m and o.tarix = g;
  -- bu ay
  select count(*) filter (where istiqamet = 'gelen'), coalesce(sum(esas + edv + edvsiz) filter (where istiqamet = 'gelen'), 0), coalesce(sum(edv) filter (where istiqamet = 'gelen'), 0),
         count(*) filter (where istiqamet = 'geden'), coalesce(sum(esas + edv + edvsiz) filter (where istiqamet = 'geden'), 0), coalesce(sum(edv) filter (where istiqamet = 'geden'), 0)
    into ags, agc, age, ads, adc, ade from qaimeler where magaza_id = m and tarix between ay0 and g;
  select coalesce(sum(o.edv), 0) into evez from qaime_odenisleri o join qaimeler q on q.id = o.qaime_id
    where o.magaza_id = m and q.istiqamet = 'gelen' and o.tarix between ay0 and g;
  evez := evez + coalesce((select sum(edv) from gomruk where magaza_id = m and nov = 'idxal' and tarix between ay0 and g), 0);
  -- borclar
  select coalesce(sum(x.qaliq) filter (where x.istiqamet = 'gelen' and x.qaliq > 0), 0), count(*) filter (where x.istiqamet = 'gelen' and x.qaliq > 0),
         coalesce(sum(x.qaliq) filter (where x.istiqamet = 'geden' and x.qaliq > 0), 0), count(*) filter (where x.istiqamet = 'geden' and x.qaliq > 0)
    into kred, kred_n, deb, deb_n
    from (select q.istiqamet, q.esas + q.edv + q.edvsiz - coalesce((select sum(mebleg) from qaime_odenisleri where qaime_id = q.id), 0) qaliq
          from qaimeler q where q.magaza_id = m) x;
  -- bank qalığı
  select coalesce(sum(h.ilkin_qaliq), 0)
       + coalesce((select sum(case when e.nov = 'Mədaxil' then e.mebleg else -e.mebleg end) from bank_emeliyyatlari e where e.magaza_id = m and e.hesab_id is not null), 0)
       + coalesce((select sum(case when q.istiqamet = 'geden' then o.mebleg else -o.mebleg end) from qaime_odenisleri o join qaimeler q on q.id = o.qaime_id where o.magaza_id = m and o.hesab_id is not null), 0)
    into bank from bank_hesablari h where h.magaza_id = m;
  -- növbəti bəyannamə / ödəniş müddəti: ayın 20-si
  son := case when extract(day from g) <= 20 then ay0 + 19 else (ay0 + interval '1 month')::date + 19 end;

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
    || '<b>Vəziyyət</b>' || chr(10)
    || '🏦 Bank qalığı: ' || tg_m(bank) || chr(10)
    || '📋 Təchizatçılara borc: ' || tg_m(kred) || ' (' || kred_n || ' qaimə)' || chr(10)
    || '📋 Alıcıların borcu: ' || tg_m(deb) || ' (' || deb_n || ' qaimə)' || chr(10)
    || '🗓 Bəyannamə və ödəniş müddəti: ' || extract(day from son)::int || ' ' || aylar[extract(month from son)::int]
    || ' (' || (son - g) || ' gün qalıb)';
  return t;
end $f$;

-- göndərmə: şirkətin növünə görə mətn
create or replace function public.telegram_gonder_daxili(m bigint) returns int
language plpgsql security definer set search_path = public, extensions as $f$
declare tk text; t text; r record; n int := 0;
begin
  select token into tk from telegram where magaza_id = m;
  if tk is null or tk = '' or not public.aktivdir(m) then return 0; end if;
  t := case when (select sahe from magazalar where id = m) = 'muhasibat' then public.telegram_metn_muh(null, m) else public.telegram_metn(null, m) end;
  for r in select chat_id from telegram_alicilar where magaza_id = m loop
    perform net.http_post(
      url     := 'https://api.telegram.org/bot' || tk || '/sendMessage',
      body    := jsonb_build_object('chat_id', r.chat_id, 'text', t, 'parse_mode', 'HTML', 'disable_web_page_preview', true),
      headers := '{"Content-Type":"application/json"}'::jsonb);
    n := n + 1;
  end loop;
  return n;
end $f$;
revoke all on function public.telegram_gonder_daxili(bigint) from public, anon, authenticated;
revoke all on function public.telegram_metn_muh(date, bigint) from public, anon;
grant execute on function public.telegram_metn_muh(date, bigint) to authenticated;
notify pgrst, 'reload schema';
