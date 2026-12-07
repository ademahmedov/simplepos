-- =====================================================================
--  Konsaltinq şirkəti → müştəri müəssisələri (Müştəri kartları)
--  * kons_musteri: hansı müəssisə hansı konsaltinq şirkətinin müştərisidir (yalnız bağlılıq qeydi)
--  * kons_kartlar(): aktiv (konsaltinq) şirkətin bütün müştərilərinin xülasə rəqəmləri — yalnız oxuyur
--  * kons_bagla / kons_ayir / kons_uzvler / kons_huquq: idarəetmə (şirkət sahibi və ya admin)
--  Mövcud cədvəllərə və məlumatlara toxunmur. Təkrar işlətmək təhlükəsizdir.
-- =====================================================================
create table if not exists public.kons_musteri (
  kons_id    bigint not null references public.magazalar(id) on delete cascade,
  musteri_id bigint not null references public.magazalar(id) on delete cascade,
  yaradildi  timestamptz not null default now(),
  primary key (kons_id, musteri_id),
  check (kons_id <> musteri_id)
);
alter table public.kons_musteri enable row level security;   -- birbaşa giriş yoxdur, yalnız funksiyalarla

create or replace function public.kons_idareci(k bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select public.adminem() or exists (select 1 from public.magazalar where id = k and sahib_id = auth.uid())
      or exists (select 1 from public.uzvler where magaza_id = k and user_id = auth.uid() and rol = 'admin' and not admin_giris)
$$;
create or replace function public.kons_uzvu(k bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select public.adminem() or exists (select 1 from public.uzvler where magaza_id = k and user_id = auth.uid() and rol not in ('bloklu', 'gozleyir'))
$$;

create or replace function public.kons_bagla(m bigint) returns void
language plpgsql security definer set search_path = public as $$
declare k bigint := public.magazam();
begin
  if k is null or not public.kons_idareci(k) then raise exception 'Müştəri əlavə etmək üçün şirkətin sahibi və ya admini olmalısınız'; end if;
  if m = k then raise exception 'Şirkət özünə müştəri ola bilməz'; end if;
  if not public.adminem() and not exists (select 1 from public.uzvler where magaza_id = m and user_id = auth.uid() and rol not in ('bloklu', 'gozleyir')) then
    raise exception 'Bu müəssisəyə girişiniz yoxdur'; end if;
  insert into public.kons_musteri(kons_id, musteri_id) values (k, m) on conflict do nothing;
end $$;

create or replace function public.kons_ayir(m bigint) returns void
language plpgsql security definer set search_path = public as $$
declare k bigint := public.magazam();
begin
  if k is null or not public.kons_idareci(k) then raise exception 'İcazə yoxdur'; end if;
  delete from public.kons_musteri where kons_id = k and musteri_id = m;
end $$;

create or replace function public.kons_kartlar() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare k bigint := public.magazam(); v_ay date := date_trunc('month', public.bugun())::date; v_ay2 date; v_il date := date_trunc('year', public.bugun())::date; r jsonb;
begin
  if k is null or not public.kons_uzvu(k) then raise exception 'İcazə yoxdur'; end if;
  v_ay2 := (v_ay + interval '1 month' - interval '1 day')::date;
  select coalesce(jsonb_agg(x order by x->>'ad'), '[]'::jsonb) into r from (
    select jsonb_build_object(
      'id', m.id, 'ad', m.ad, 'abune_bitir', m.abune_bitir, 'dayandirilib', m.dayandirilib, 'sahe', m.sahe,
      'rol', (select u.rol from public.uzvler u where u.magaza_id = m.id and u.user_id = auth.uid() and u.rol not in ('bloklu', 'gozleyir') limit 1),
      'a', coalesce((select jsonb_object_agg(y.acar, y.deyer) from public.ayarlar y where y.magaza_id = m.id
             and (y.acar in ('firma_adi', 'firma_voen', 'edv_payer', 'vergi_rejimi', 'huquqi_forma', 'icare_aylik', 'vt_emlak', 'vt_torpaq', 'firma_unvan', 'direktor', 'telefon') or y.acar like 'vtq:%')), '{}'::jsonb),
      'isci', (select count(*) from public.emekdaslar e where e.magaza_id = m.id and (e.cixis is null or e.cixis > public.bugun())),
      'fond', coalesce((select sum(h.hesablanan) from public.emek_haqqi h where h.magaza_id = m.id and h.ay = v_ay), 0),
      'bank', coalesce((select sum(b.ilkin_qaliq
                 + coalesce((select sum(case when e.nov = 'Mədaxil' then e.mebleg else -e.mebleg end) from public.bank_emeliyyatlari e where e.hesab_id = b.id and e.magaza_id = m.id), 0)
                 + coalesce((select sum(case when q.istiqamet = 'geden' then o.mebleg else -o.mebleg end) from public.qaime_odenisleri o join public.qaimeler q on q.id = o.qaime_id where o.hesab_id = b.id and o.magaza_id = m.id), 0))
               from public.bank_hesablari b where b.magaza_id = m.id), 0),
      'bank_say', (select count(*) from public.bank_hesablari b where b.magaza_id = m.id),
      'kred', coalesce((select sum(v.qaliq) from public.v_qaimeler v where v.magaza_id = m.id and v.istiqamet = 'gelen' and v.qaliq > 0), 0),
      'kred_say', (select count(*) from public.v_qaimeler v where v.magaza_id = m.id and v.istiqamet = 'gelen' and v.qaliq > 0),
      'deb', coalesce((select sum(v.qaliq) from public.v_qaimeler v where v.magaza_id = m.id and v.istiqamet = 'geden' and v.qaliq > 0), 0),
      'deb_say', (select count(*) from public.v_qaimeler v where v.magaza_id = m.id and v.istiqamet = 'geden' and v.qaliq > 0),
      'g_cem', coalesce((select sum(q.esas + q.edv + q.edvsiz) from public.qaimeler q where q.magaza_id = m.id and q.istiqamet = 'gelen' and not coalesce(q.ilkin, false) and q.tarix between v_ay and v_ay2), 0),
      'g_say', (select count(*) from public.qaimeler q where q.magaza_id = m.id and q.istiqamet = 'gelen' and not coalesce(q.ilkin, false) and q.tarix between v_ay and v_ay2),
      'd_cem', coalesce((select sum(q.esas + q.edv + q.edvsiz) from public.qaimeler q where q.magaza_id = m.id and q.istiqamet = 'geden' and not coalesce(q.ilkin, false) and q.tarix between v_ay and v_ay2), 0),
      'd_say', (select count(*) from public.qaimeler q where q.magaza_id = m.id and q.istiqamet = 'geden' and not coalesce(q.ilkin, false) and q.tarix between v_ay and v_ay2),
      'edv_h', coalesce((select sum(q.edv) from public.qaimeler q where q.magaza_id = m.id and q.istiqamet = 'geden' and not coalesce(q.ilkin, false) and q.tarix between v_ay and v_ay2), 0),
      'edv_e', coalesce((select sum(o.edv) from public.qaime_odenisleri o join public.qaimeler q on q.id = o.qaime_id where o.magaza_id = m.id and q.istiqamet = 'gelen' and o.tarix between v_ay and v_ay2), 0)
             + coalesce((select sum(g.edv) from public.gomruk g where g.magaza_id = m.id and g.nov = 'idxal' and g.tarix between v_ay and v_ay2), 0),
      'il_dov', coalesce((select sum(q.esas + q.edvsiz) from public.qaimeler q where q.magaza_id = m.id and q.istiqamet = 'geden' and not coalesce(q.ilkin, false) and q.tarix >= v_il), 0),
      'gozl', (select count(*) from public.ayarlar y where y.magaza_id = m.id and y.acar like 'gozl:%'),
      'son', greatest((select max(q.yaradildi) from public.qaimeler q where q.magaza_id = m.id), (select max(e.yaradildi) from public.bank_emeliyyatlari e where e.magaza_id = m.id))
    ) x
    from public.kons_musteri km join public.magazalar m on m.id = km.musteri_id
    where km.kons_id = k) t;
  return r;
end $$;

-- konsaltinq şirkətinin işçiləri və onların hər müştəridəki hüququ
create or replace function public.kons_uzvler() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare k bigint := public.magazam();
begin
  if k is null or not public.kons_idareci(k) then raise exception 'İcazə yoxdur'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', u.user_id, 'ad', coalesce(nullif(u.ad, ''), u.email), 'email', u.email, 'rol', u.rol,
      'h', coalesce((select jsonb_object_agg(z.magaza_id::text, z.rol) from public.uzvler z join public.kons_musteri km on km.musteri_id = z.magaza_id and km.kons_id = k
                     where z.user_id = u.user_id and not z.admin_giris), '{}'::jsonb),
      'sahib', (select jsonb_agg(m2.id) from public.magazalar m2 join public.kons_musteri km on km.musteri_id = m2.id and km.kons_id = k where m2.sahib_id = u.user_id))
    order by u.ad)
    from public.uzvler u where u.magaza_id = k and u.rol not in ('bloklu', 'gozleyir') and not u.admin_giris), '[]'::jsonb);
end $$;

-- hüquq: 'yox' — giriş yoxdur, 'baxis' — yalnız baxış (Direktor rolu), 'duzelis' — düzəliş (Mühasib rolu)
create or replace function public.kons_huquq(m bigint, u uuid, h text) returns void
language plpgsql security definer set search_path = public as $$
declare k bigint := public.magazam(); cari text; pad text; em text;
begin
  if k is null or not public.kons_idareci(k) then raise exception 'İcazə yoxdur'; end if;
  if not exists (select 1 from public.kons_musteri where kons_id = k and musteri_id = m) then raise exception 'Bu müəssisə sizin müştəriniz deyil'; end if;
  if not exists (select 1 from public.uzvler where magaza_id = k and user_id = u and rol not in ('bloklu', 'gozleyir')) then raise exception 'İstifadəçi şirkətinizin işçisi deyil'; end if;
  if u = auth.uid() then raise exception 'Öz hüququnuzu dəyişə bilməzsiniz'; end if;
  if exists (select 1 from public.magazalar where id = m and sahib_id = u) then raise exception 'Müəssisənin sahibinin hüququ dəyişdirilə bilməz'; end if;
  if h not in ('yox', 'baxis', 'duzelis') then raise exception 'Yanlış hüquq'; end if;
  select rol into cari from public.uzvler where magaza_id = m and user_id = u;
  if cari = 'admin' then raise exception 'Bu istifadəçi müəssisədə admindir — hüququ müəssisənin istifadəçilər bölməsindən dəyişin'; end if;
  if h = 'yox' then delete from public.uzvler where magaza_id = m and user_id = u and rol <> 'admin'; return; end if;
  select ad, email into pad, em from public.uzvler where magaza_id = k and user_id = u limit 1;
  if cari is null then
    insert into public.uzvler(user_id, magaza_id, rol, ad, email, secili) values (u, m, case when h = 'baxis' then 'sahibkar' else 'muhasib' end, pad, em, false);
  else
    update public.uzvler set rol = case when h = 'baxis' then 'sahibkar' else 'muhasib' end where magaza_id = m and user_id = u;
  end if;
end $$;

revoke all on function public.kons_bagla(bigint), public.kons_ayir(bigint), public.kons_kartlar(), public.kons_uzvler(), public.kons_huquq(bigint, uuid, text), public.kons_idareci(bigint), public.kons_uzvu(bigint) from public, anon;
grant execute on function public.kons_bagla(bigint), public.kons_ayir(bigint), public.kons_kartlar(), public.kons_uzvler(), public.kons_huquq(bigint, uuid, text), public.kons_idareci(bigint), public.kons_uzvu(bigint) to authenticated;
notify pgrst, 'reload schema';
