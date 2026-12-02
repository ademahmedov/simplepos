-- =====================================================================
--  Vəzifə iyerarxiyası:
--    Sayt sahibi (adminler)  →  Şirkət sahibi (şirkəti yaradan)  →  Admin  →  Mühasib / Operator / Direktor / Kuryer
--  * Sayt sahibi bütün şirkətlərin istifadəçilərini görür və idarə edir.
--  * Şirkət sahibi öz şirkətində hər şeyi edir, adminləri o təyin edir; onu başqa admin dəyişə / silə bilməz.
--  * Admin adi istifadəçiləri idarə edir; başqa admini və şirkət sahibini dəyişə bilməz, admin təyin edə bilməz.
--  Təkrar işlətmək təhlükəsizdir.
-- =====================================================================

alter table public.magazalar add column if not exists sahib_id uuid references auth.users(id) on delete set null;

-- mövcud şirkətlər: ən əvvəl qoşulan admin şirkətin sahibidir
update public.magazalar m set sahib_id = (
  select z.user_id from public.uzvler z where z.magaza_id = m.id and z.rol = 'admin' and not z.admin_giris order by z.yaradildi, z.user_id limit 1)
where m.sahib_id is null;

-- yeni şirkət: ilk admin üzv avtomatik sahib olur (firma_yarat və qeydiyyat yolları üçün eyni)
create or replace function public.sahib_qoy() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.rol = 'admin' and not coalesce(new.admin_giris, false) then
    update public.magazalar set sahib_id = new.user_id where id = new.magaza_id and sahib_id is null;
  end if;
  return new;
end $$;
drop trigger if exists uzvler_sahib on public.uzvler;
create trigger uzvler_sahib after insert on public.uzvler for each row execute function public.sahib_qoy();

-- şirkətin sahibi və ya sayt sahibi
create or replace function public.sahibem(m bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select public.adminem() or exists (select 1 from public.magazalar where id = m and sahib_id = auth.uid())
$$;

-- idarə etdiyim şirkətlər (sayt sahibi — hamısı); sahib = bu şirkətdə admin təyin edə bilirəm
drop function if exists public.idare_firmalarim();
create function public.idare_firmalarim() returns table(id bigint, ad text, sahe text, sahib boolean)
language sql stable security definer set search_path = public as $$
  select m.id, m.ad, m.sahe, public.sahibem(m.id) from public.magazalar m
  where public.adminem()
     or exists (select 1 from public.uzvler u where u.magaza_id = m.id and u.user_id = auth.uid() and u.rol = 'admin' and not u.admin_giris)
  order by m.ad
$$;

-- idarə etdiyim istifadəçilər; hər üzvlükdə sahib bayrağı
drop function if exists public.isci_siyahi();
create function public.isci_siyahi() returns table(user_id uuid, email text, ad text, login text, isci boolean, son_giris timestamptz, uzvluk jsonb)
language sql stable security definer set search_path = public, auth as $$
  with mf as (select id as magaza_id from public.idare_firmalarim()),
       us as (select distinct z.user_id from public.uzvler z where z.magaza_id in (select magaza_id from mf) and z.user_id <> auth.uid() and not z.admin_giris
              union select a.id from auth.users a where a.raw_user_meta_data->>'yaradan' = auth.uid()::text)
  select a.id, a.email::text, coalesce(p.ad, a.raw_user_meta_data->>'ad'), a.raw_user_meta_data->>'login', a.raw_user_meta_data ? 'isci', a.last_sign_in_at,
         coalesce((select jsonb_agg(jsonb_build_object('m', z.magaza_id, 'ad', m.ad, 'rol', z.rol, 'icazeler', z.icazeler, 'sahib', m.sahib_id = z.user_id) order by m.ad)
                   from public.uzvler z join public.magazalar m on m.id = z.magaza_id
                   where z.user_id = a.id and not z.admin_giris and z.magaza_id in (select magaza_id from mf)), '[]'::jsonb)
  from us join auth.users a on a.id = us.user_id left join public.profiller p on p.user_id = a.id
  order by 3
$$;

-- vəzifə təyini, iyerarxiya ilə
create or replace function public.isci_uzvluk(u uuid, m bigint, r text, ic jsonb) returns boolean
language plpgsql security definer set search_path = public, auth as $$
declare kohne text;
begin
  if not exists (select 1 from public.uzvler where user_id = auth.uid() and magaza_id = m and rol = 'admin' and not admin_giris) and not public.adminem() then raise exception 'Bu şirkətdə admin deyilsiniz'; end if;
  if r not in ('admin', 'muhasib', 'operator', 'sahibkar', 'kuryer', 'bloklu') then raise exception 'Vəzifə səhvdir'; end if;
  if u = auth.uid() then raise exception 'Öz vəzifənizi dəyişə bilməzsiniz'; end if;
  if exists (select 1 from public.magazalar where id = m and sahib_id = u) and not public.adminem() then raise exception 'Şirkət sahibinin vəzifəsini dəyişmək olmaz'; end if;
  select rol into kohne from public.uzvler where user_id = u and magaza_id = m;
  if (r = 'admin' or kohne = 'admin') and not public.sahibem(m) then raise exception 'Admin təyin etmək və ya dəyişmək yalnız şirkət sahibinin səlahiyyətidir'; end if;
  insert into public.uzvler(user_id, magaza_id, rol, icazeler, ad, email, secili)
    values (u, m, r, ic, (select coalesce(p.ad, a.raw_user_meta_data->>'ad') from auth.users a left join public.profiller p on p.user_id = a.id where a.id = u), (select email from auth.users where id = u), false)
  on conflict (user_id, magaza_id) do update set rol = excluded.rol, icazeler = excluded.icazeler, admin_giris = false;
  return true;
end $$;

create or replace function public.isci_uzvluk_sil(u uuid, m bigint) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.uzvler where user_id = auth.uid() and magaza_id = m and rol = 'admin' and not admin_giris) and not public.adminem() then raise exception 'Bu şirkətdə admin deyilsiniz'; end if;
  if u = auth.uid() then raise exception 'Özünüzü çıxara bilməzsiniz'; end if;
  if exists (select 1 from public.magazalar where id = m and sahib_id = u) and not public.adminem() then raise exception 'Şirkət sahibini çıxarmaq olmaz'; end if;
  if exists (select 1 from public.uzvler where user_id = u and magaza_id = m and rol = 'admin') and not public.sahibem(m) then raise exception 'Admini yalnız şirkət sahibi çıxara bilər'; end if;
  delete from public.uzvler where user_id = u and magaza_id = m and not admin_giris;
  return true;
end $$;

-- sahibliyi başqasına vermək (şirkət sahibi və ya sayt sahibi); yeni sahib həmin şirkətdə admin olur
create or replace function public.sahib_ver(m bigint, u uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.sahibem(m) then raise exception 'Yalnız şirkət sahibi'; end if;
  if not exists (select 1 from public.uzvler where user_id = u and magaza_id = m and not admin_giris) then raise exception 'Bu şəxs şirkətin üzvü deyil'; end if;
  update public.uzvler set rol = 'admin', icazeler = null where user_id = u and magaza_id = m;
  update public.magazalar set sahib_id = u where id = m;
  return true;
end $$;

grant execute on function public.sahibem(bigint), public.idare_firmalarim(), public.isci_siyahi(), public.isci_uzvluk(uuid, bigint, text, jsonb),
  public.isci_uzvluk_sil(uuid, bigint), public.sahib_ver(bigint, uuid) to authenticated;
notify pgrst, 'reload schema';
