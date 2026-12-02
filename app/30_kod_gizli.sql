-- =====================================================================
--  Təhlükəsizlik: kodla şirkətin adı girişdən əvvəl göstərilmir (kod sınama ilə şirkətləri tapmaq olmasın).
--  Təkrar işlətmək təhlükəsizdir.
-- =====================================================================
drop function if exists public.sirket_kodla(text);

-- girişdən sonra: kod səhvdirsə və ya şəxs bu şirkətin üzvü deyilsə — eyni ümumi xəta
create or replace function public.magaza_sec_kodla(k text) returns bigint
language plpgsql security definer set search_path = public as $$
declare m bigint; r text;
begin
  select id into m from public.magazalar where giris_kodu = trim(k);
  if m is not null then select rol into r from public.uzvler where user_id = auth.uid() and magaza_id = m; end if;
  if r is null then raise exception 'Şirkət kodu, istifadəçi adı və ya şifrə yanlışdır'; end if;
  if r = 'bloklu' then raise exception 'Bu şirkətdə hesabınız bloklanıb'; end if;
  if r = 'gozleyir' then raise exception 'Qoşulma sorğunuz hələ təsdiqlənməyib'; end if;
  update public.uzvler set secili = false where user_id = auth.uid() and secili and magaza_id <> m;
  update public.uzvler set secili = true where user_id = auth.uid() and magaza_id = m;
  return m;
end $$;

-- dəvət kodu: adı yox, yalnız kodun düzgün olduğunu bildirir
create or replace function public.devet_yoxla(kod text) returns text
language sql stable security definer set search_path = public as $$
  select 'ok'::text from public.magazalar where devet_kodu = upper(trim(kod)) and not dayandirilib
$$;
grant execute on function public.magaza_sec_kodla(text) to authenticated;
grant execute on function public.devet_yoxla(text) to anon, authenticated;
notify pgrst, 'reload schema';
