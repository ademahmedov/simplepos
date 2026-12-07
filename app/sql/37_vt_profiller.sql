-- =====================================================================
--  Vergi təqvimi: istifadəçinin bütün şirkətlərinin profilini bir sorğu ilə qaytarır
--  (şirkət seçimini dəyişmədən). Təkrar işlətmək təhlükəsizdir.
-- =====================================================================
create or replace function public.vt_profiller()
returns table(id bigint, ad text, a jsonb, isci int)
language sql stable security definer set search_path = public as $$
  select m.id, m.ad,
    coalesce((select jsonb_object_agg(y.acar, y.deyer) from public.ayarlar y
              where y.magaza_id = m.id
                and (y.acar in ('firma_adi', 'firma_voen', 'edv_payer', 'vergi_rejimi', 'huquqi_forma', 'icare_aylik', 'vt_emlak', 'vt_torpaq')
                     or y.acar like 'vtq:%')), '{}'::jsonb),
    (select count(*)::int from public.emekdaslar e where e.magaza_id = m.id and (e.cixis is null or e.cixis > current_date))
  from public.uzvler u join public.magazalar m on m.id = u.magaza_id
  where u.user_id = auth.uid() and u.rol not in ('bloklu', 'gozleyir') and not u.admin_giris
$$;
revoke all on function public.vt_profiller() from public, anon;
grant execute on function public.vt_profiller() to authenticated;
