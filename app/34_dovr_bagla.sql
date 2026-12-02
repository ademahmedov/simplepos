-- =====================================================================
--  Dövrün bağlanması: bağlı tarixədək (daxil) olan məlumatı əlavə etmək, dəyişmək, silmək olmaz.
--  Bağlı tarixi yalnız şirkət sahibi / admini (və super admin) dəyişir.
--  e-taxes status yenilənməsi (qaimə statusu, qeyd, mal/xidmət növü) bağlı dövrdə də işləyir.
--  Təkrar işlətmək təhlükəsizdir.
-- =====================================================================
create or replace function public.dovr_yoxla() returns trigger
language plpgsql security definer set search_path = public as $$
declare col text := tg_argv[0]; m bigint; t date; yeni jsonb; kohne jsonb;
  serbest text[] := array['status','kohne_status','status_deyisib','status_bax','xam','qeyd','yazilib','nov','odenilib'];
begin
  -- sistem işləri (cron) və şirkət silinərkən kaskad silmələr yoxlanmır
  if auth.uid() is null or pg_trigger_depth() > 1 then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op <> 'DELETE' then yeni := to_jsonb(new); end if;
  if tg_op <> 'INSERT' then kohne := to_jsonb(old); end if;
  m := coalesce((yeni->>'magaza_id')::bigint, (kohne->>'magaza_id')::bigint);
  select nullif(deyer, '')::date into t from public.ayarlar where magaza_id = m and acar = 'bagli_tarix';
  if t is null then return case when tg_op = 'DELETE' then old else new end; end if;
  if kohne is not null and (kohne->>col)::date <= t then
    if tg_op = 'UPDATE' and (yeni - serbest) = (kohne - serbest) then return new; end if;   -- yalnız status/qeyd dəyişir
    raise exception 'Dövr bağlıdır: % tarixinədək olan məlumatı dəyişmək olmaz', to_char(t, 'DD.MM.YYYY');
  end if;
  if yeni is not null and (yeni->>col)::date <= t then
    raise exception 'Dövr bağlıdır: % və əvvəlki tarixə yazmaq olmaz', to_char(t, 'DD.MM.YYYY');
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

do $$ declare r record; begin
  for r in select * from (values ('qaimeler','tarix'),('qaime_odenisleri','tarix'),('bank_emeliyyatlari','tarix'),('gomruk','tarix'),('alis_aktlari','tarix'),
                                 ('emek_haqqi','ay'),('yazilan_qaimeler','tarix'),('satislar','tarix'),('satis_odenisleri','tarix'),('satis_qaytarmalari','tarix'),
                                 ('satis_cerimeleri','tarix'),('rasxodlar','tarix'),('kassa_diger','tarix'),('isci_odenisleri','tarix'),('kassa_baglanislari','tarix')) v(tb, col)
  loop
    if to_regclass('public.' || r.tb) is not null then
      execute format('drop trigger if exists dovr_bagli on public.%I', r.tb);
      execute format('create trigger dovr_bagli before insert or update or delete on public.%I for each row execute function public.dovr_yoxla(%L)', r.tb, r.col);
    end if;
  end loop;
end $$;

-- bağlı tarixi yalnız bu funksiya ilə dəyişmək olar
create or replace function public.ayar_bagli_qoru() returns trigger
language plpgsql as $$
begin
  if coalesce(new.acar, old.acar) = 'bagli_tarix' and coalesce(current_setting('app.dovr', true), '') <> '1' and auth.uid() is not null then
    raise exception 'Bağlı dövrü yalnız "Dövrün bağlanması" bölməsindən dəyişmək olar';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists ayar_bagli on public.ayarlar;
create trigger ayar_bagli before insert or update or delete on public.ayarlar for each row execute function public.ayar_bagli_qoru();

create or replace function public.dovr_bagla(t date) returns date
language plpgsql security definer set search_path = public as $$
declare m bigint := public.magazam();
begin
  if not (public.sahibem(m) or exists (select 1 from public.uzvler where user_id = auth.uid() and magaza_id = m and rol = 'admin' and not admin_giris)) then
    raise exception 'Dövrü yalnız şirkət sahibi və ya admini bağlaya / aça bilər';
  end if;
  perform set_config('app.dovr', '1', true);
  if t is null then delete from public.ayarlar where magaza_id = m and acar = 'bagli_tarix';
  else insert into public.ayarlar(magaza_id, acar, deyer) values (m, 'bagli_tarix', t::text)
       on conflict (magaza_id, acar) do update set deyer = excluded.deyer; end if;
  return t;
end $$;
grant execute on function public.dovr_bagla(date) to authenticated;
notify pgrst, 'reload schema';
