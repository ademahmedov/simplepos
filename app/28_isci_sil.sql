-- =====================================================================
--  İstifadəçilər: super admin bütün hesabları görür (şirkətə bağlı olmayanlar da);
--  işçi hesabını silmək (şirkət sahibi/admini öz işçisini, super admin istənilən hesabı).
--  Təkrar işlətmək təhlükəsizdir.
-- =====================================================================
drop function if exists public.isci_siyahi();
create function public.isci_siyahi() returns table(user_id uuid, email text, ad text, login text, isci boolean, son_giris timestamptz, uzvluk jsonb)
language sql stable security definer set search_path = public, auth as $$
  with mf as (select id as magaza_id from public.idare_firmalarim()),
       us as (select distinct z.user_id from public.uzvler z where z.magaza_id in (select magaza_id from mf) and z.user_id <> auth.uid() and not z.admin_giris
              union select a.id from auth.users a where a.raw_user_meta_data->>'yaradan' = auth.uid()::text
              union select a.id from auth.users a where public.adminem() and a.id <> auth.uid())
  select a.id, a.email::text, coalesce(p.ad, a.raw_user_meta_data->>'ad'), a.raw_user_meta_data->>'login', a.raw_user_meta_data ? 'isci', a.last_sign_in_at,
         coalesce((select jsonb_agg(jsonb_build_object('m', z.magaza_id, 'ad', m.ad, 'rol', z.rol, 'icazeler', z.icazeler, 'sahib', m.sahib_id = z.user_id) order by m.ad)
                   from public.uzvler z join public.magazalar m on m.id = z.magaza_id
                   where z.user_id = a.id and not z.admin_giris and z.magaza_id in (select magaza_id from mf)), '[]'::jsonb)
  from us join auth.users a on a.id = us.user_id left join public.profiller p on p.user_id = a.id
  order by 3
$$;

-- işçi hesabını həmişəlik silmək
create or replace function public.isci_sil(u uuid) returns boolean
language plpgsql security definer set search_path = public, auth as $$
begin
  if u = auth.uid() then raise exception 'Öz hesabınızı silə bilməzsiniz'; end if;
  if not public.adminem() then
    if not exists (select 1 from auth.users where id = u and raw_user_meta_data ? 'isci') then raise exception 'Öz e-poçtu ilə qeydiyyatdan keçən hesabı yalnız super admin silə bilər — onu şirkətdən çıxarın'; end if;
    if exists (select 1 from public.magazalar where sahib_id = u) then raise exception 'Şirkət sahibini silmək olmaz'; end if;
    -- hesabın bütün şirkətləri məndə idarə olunmalıdır; admin üzvlük varsa — yalnız sahib silə bilər
    if exists (select 1 from public.uzvler z where z.user_id = u and not z.admin_giris and
               not exists (select 1 from public.uzvler a where a.user_id = auth.uid() and a.magaza_id = z.magaza_id and a.rol = 'admin' and not a.admin_giris))
       and not exists (select 1 from auth.users where id = u and raw_user_meta_data->>'yaradan' = auth.uid()::text and
                       not exists (select 1 from public.uzvler z2 where z2.user_id = u))
    then raise exception 'Bu işçi başqa şirkətlərdə də işləyir — onu yalnız öz şirkətinizdən çıxara bilərsiniz'; end if;
    if exists (select 1 from public.uzvler z where z.user_id = u and z.rol = 'admin' and not public.sahibem(z.magaza_id)) then raise exception 'Admini yalnız şirkət sahibi silə bilər'; end if;
  end if;
  delete from auth.users where id = u;
  return true;
end $$;
grant execute on function public.isci_siyahi(), public.isci_sil(uuid) to authenticated;
notify pgrst, 'reload schema';
