-- Hər sorğu öz şirkətini "x-magaza" başlığı ilə bildirir: seçilmiş şirkət artıq cihazlar arasında qarışmır.
-- Başlıq yoxdursa və ya istifadəçinin həmin şirkətə girişi yoxdursa — köhnə qayda (uzvler.secili).
create or replace function public.magazam() returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select u.magaza_id from public.uzvler u
      where u.user_id = auth.uid() and u.rol <> 'bloklu' and (not u.admin_giris or u.secili)
        and u.magaza_id = (select case when h ~ '^\d{1,18}$' then h::bigint end
                           from (select coalesce(current_setting('request.headers', true), '{}')::json ->> 'x-magaza' as h) t)
      limit 1),
    (select magaza_id from public.uzvler
      where user_id = auth.uid() and rol <> 'bloklu' and (not admin_giris or secili)
      order by secili desc, yaradildi, magaza_id
      limit 1));
$$;
