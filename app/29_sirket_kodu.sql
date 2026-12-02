-- =====================================================================
--  Şirkət kodu: hər şirkətin dəyişməyən 6 rəqəmli kodu.
--  İşçi girişdə kodu yazır → şirkətin adı görünür → həmin şirkətə daxil olur.
--  Təkrar işlətmək təhlükəsizdir.
-- =====================================================================
alter table public.magazalar add column if not exists giris_kodu text;
create unique index if not exists magazalar_giris_kodu on public.magazalar(giris_kodu);

create or replace function public.giris_kodu_yarat() returns text
language plpgsql volatile security definer set search_path = public as $$
declare k text;
begin
  loop
    k := (100000 + floor(random() * 900000))::int::text;
    exit when not exists (select 1 from public.magazalar where giris_kodu = k);
  end loop;
  return k;
end $$;

do $$ declare r record; begin
  for r in select id from public.magazalar where giris_kodu is null order by id loop
    update public.magazalar set giris_kodu = public.giris_kodu_yarat() where id = r.id;
  end loop;
end $$;

create or replace function public.giris_kodu_qoy() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.giris_kodu is null then new.giris_kodu := public.giris_kodu_yarat(); end if;
  return new;
end $$;
drop trigger if exists magazalar_giris_kodu on public.magazalar;
create trigger magazalar_giris_kodu before insert on public.magazalar for each row execute function public.giris_kodu_qoy();

-- giriş səhifəsi: kod → şirkətin adı (yalnız ad)
create or replace function public.sirket_kodla(k text) returns text
language sql stable security definer set search_path = public as $$
  select ad from public.magazalar where giris_kodu = trim(k) and not dayandirilib
$$;

-- girişdən sonra: kodla verilən şirkəti aç (üzvü deyilsə — xəta)
create or replace function public.magaza_sec_kodla(k text) returns bigint
language plpgsql security definer set search_path = public as $$
declare m bigint; r text;
begin
  select id into m from public.magazalar where giris_kodu = trim(k);
  if m is null then raise exception 'Şirkət kodu tapılmadı'; end if;
  select rol into r from public.uzvler where user_id = auth.uid() and magaza_id = m;
  if r is null then raise exception 'Bu şirkətdə hesabınız yoxdur'; end if;
  if r = 'bloklu' then raise exception 'Bu şirkətdə hesabınız bloklanıb'; end if;
  if r = 'gozleyir' then raise exception 'Qoşulma sorğunuz hələ təsdiqlənməyib'; end if;
  update public.uzvler set secili = false where user_id = auth.uid() and secili and magaza_id <> m;
  update public.uzvler set secili = true where user_id = auth.uid() and magaza_id = m;
  return m;
end $$;

-- idarə etdiyim şirkətlər + giriş kodu
drop function if exists public.idare_firmalarim();
create function public.idare_firmalarim() returns table(id bigint, ad text, sahe text, sahib boolean, giris_kodu text)
language sql stable security definer set search_path = public as $$
  select m.id, m.ad, m.sahe, public.sahibem(m.id), m.giris_kodu from public.magazalar m
  where public.adminem()
     or exists (select 1 from public.uzvler u where u.magaza_id = m.id and u.user_id = auth.uid() and u.rol = 'admin' and not u.admin_giris)
  order by m.ad
$$;

revoke all on function public.giris_kodu_yarat() from public, anon, authenticated;
grant execute on function public.sirket_kodla(text) to anon, authenticated;
grant execute on function public.magaza_sec_kodla(text), public.idare_firmalarim() to authenticated;
notify pgrst, 'reload schema';
