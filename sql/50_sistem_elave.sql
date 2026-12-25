-- =====================================================================
--  FACTS — admin "Sistem ayarları"na yeni sahə əlavə edə bilsin (məs. əlaqə e-poçtu)
--  Əvvəl yalnız mövcud sətirlər yenilənirdi; yeni açar (elaqe_email) yazılmırdı.
--  Mövcud məlumatı dəyişmir. Təkrar işlətmək təhlükəsizdir.
-- =====================================================================
insert into public.sistem(acar, deyer) values ('elaqe_email', '') on conflict (acar) do nothing;

drop policy if exists admin_elave on public.sistem;
create policy admin_elave on public.sistem for insert to authenticated with check ((select public.adminem()));
grant insert (acar, deyer) on public.sistem to authenticated;
notify pgrst, 'reload schema';
