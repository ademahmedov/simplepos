-- =====================================================================
--  Əsas (konsaltinq) şirkət: istifadəçinin "konsaltinq" işarəli şirkəti, yoxdursa — ilk yaratdığı mühasibat şirkəti
--  (özü başqasının müştərisi olmayan). Sonra yaratdığı şirkətlər avtomatik onun müştərisi olur.
--  Mövcud məlumatlara toxunmur. Təkrar işlətmək təhlükəsizdir.
-- =====================================================================
create or replace function public.kons_esas() returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select m.id from public.magazalar m join public.ayarlar a on a.magaza_id = m.id and a.acar = 'konsaltinq' and a.deyer = '1'
      where (m.sahib_id = auth.uid() or exists (select 1 from public.uzvler u where u.magaza_id = m.id and u.user_id = auth.uid() and u.rol = 'admin' and not u.admin_giris))
      order by m.qeydiyyat, m.id limit 1),
    (select m.id from public.magazalar m where m.sahib_id = auth.uid() and m.sahe = 'muhasibat'
      and not exists (select 1 from public.kons_musteri k where k.musteri_id = m.id)
      order by m.qeydiyyat, m.id limit 1))
$$;

-- yeni yaradılan şirkəti əsas şirkətin müştərisi kimi bağla (əsas şirkətin özü deyilsə)
create or replace function public.kons_avto_bagla(m bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare e bigint := public.kons_esas();
begin
  if e is null or e = m then return null; end if;
  if not exists (select 1 from public.uzvler where magaza_id = m and user_id = auth.uid() and rol not in ('bloklu', 'gozleyir')) then return null; end if;
  if not exists (select 1 from public.magazalar where id = e and sahib_id = auth.uid())
     and not exists (select 1 from public.uzvler where magaza_id = e and user_id = auth.uid() and rol = 'admin' and not admin_giris) then return null; end if;
  insert into public.kons_musteri(kons_id, musteri_id) values (e, m) on conflict do nothing;
  return e;
end $$;
revoke all on function public.kons_esas(), public.kons_avto_bagla(bigint) from public, anon;
grant execute on function public.kons_esas(), public.kons_avto_bagla(bigint) to authenticated;
notify pgrst, 'reload schema';
