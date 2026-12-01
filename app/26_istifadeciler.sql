-- =====================================================================
--  İstifadəçilər: ilk girişdə parol dəyişmə, işçi parolunu müəssisə admini də yeniləyə bilər.
--  Təkrar işlətmək təhlükəsizdir.
-- =====================================================================

-- yeni işçi hesabı ilk girişdə öz parolunu təyin edir
create or replace function public.isci_yarat(login text, parol text, ad text) returns uuid
language plpgsql security definer set search_path = public, auth, extensions as $$
declare u uuid := gen_random_uuid(); l text := lower(trim(login)); em text;
begin
  if not exists (select 1 from public.uzvler where user_id = auth.uid() and rol = 'admin') and not public.adminem() then raise exception 'İcazə yoxdur'; end if;
  if l !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then raise exception 'İstifadəçi adı 3–30 simvol olmalıdır: kiçik latın hərfləri, rəqəm, nöqtə, defis'; end if;
  if length(coalesce(parol, '')) < 6 then raise exception 'Parol ən azı 6 simvol olmalıdır'; end if;
  em := l || '@isci.simplepos.az';
  if exists (select 1 from auth.users where email = em) then raise exception 'Bu istifadəçi adı artıq tutulub — başqa ad seçin'; end if;
  insert into auth.users(instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                         created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', em, crypt(parol, gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}', jsonb_build_object('ad', trim(ad), 'login', l, 'isci', true, 'yaradan', auth.uid()::text, 'parol_deyis', true),
          now(), now(), '', '', '', '', '', '', '', '');
  insert into auth.identities(id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), u::text, u, jsonb_build_object('sub', u::text, 'email', em, 'email_verified', true), 'email', now(), now(), now());
  return u;
end $$;

-- işçi parolunu yeniləmək: yaradan, işçinin bağlı olduğu müəssisənin admini və ya sayt admini.
-- Yalnız işçi hesablarına (istifadəçi adı ilə) aiddir — öz e-poçtu ilə qeydiyyatdan keçənlərə yox.
create or replace function public.isci_parol(u uuid, parol text) returns boolean
language plpgsql security definer set search_path = public, auth, extensions as $$
begin
  if not exists (select 1 from auth.users where id = u and raw_user_meta_data ? 'isci') then raise exception 'Bu hesabın parolunu yalnız sahibi dəyişə bilər'; end if;
  if not public.adminem()
     and not exists (select 1 from auth.users where id = u and raw_user_meta_data->>'yaradan' = auth.uid()::text)
     and not exists (select 1 from public.uzvler z join public.uzvler a on a.magaza_id = z.magaza_id
                     where z.user_id = u and not z.admin_giris and a.user_id = auth.uid() and a.rol = 'admin' and not a.admin_giris)
  then raise exception 'İcazə yoxdur'; end if;
  if length(coalesce(parol, '')) < 6 then raise exception 'Parol ən azı 6 simvol olmalıdır'; end if;
  update auth.users set encrypted_password = crypt(parol, gen_salt('bf')), updated_at = now(),
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"parol_deyis": true}'::jsonb
   where id = u;
  return true;
end $$;
grant execute on function public.isci_yarat(text, text, text), public.isci_parol(uuid, text) to authenticated;
notify pgrst, 'reload schema';
