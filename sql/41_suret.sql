-- Qaimələr səhifəsinin sürəti:
-- 1) v_qaimeler ödənişləri bütün cədvəl üzrə qruplaşdırmaq əvəzinə hər qaimə üçün indekslə toplayır (LATERAL)
-- 2) qaime_odenisleri üçün (magaza_id, qaime_id) indeksi
create index if not exists qaime_odenisleri_mq on public.qaime_odenisleri (magaza_id, qaime_id);
create index if not exists qaimeler_mt on public.qaimeler (magaza_id, tarix);
create or replace view public.v_qaimeler with (security_invoker = true) as
 select q.id, q.magaza_id, q.istiqamet, q.voen, q.kontragent, q.seriya, q.nomre, q.tarix, q.esas, q.edv, q.edvsiz, q.status, q.qeyd, q.yaradildi,
    q.esas + q.edv + q.edvsiz as cem,
    coalesce(o.odenilib, 0::numeric) as odenilib,
    coalesce(o.edv_odenilib, 0::numeric) as edv_odenilib,
    q.esas + q.edv + q.edvsiz - coalesce(o.odenilib, 0::numeric) as qaliq,
    o.son_odenis, q.qaytarma, q.yazilib, q.ilkin
   from public.qaimeler q
   left join lateral (select sum(p.mebleg) as odenilib, sum(p.edv) as edv_odenilib, max(p.tarix) as son_odenis
                        from public.qaime_odenisleri p where p.qaime_id = q.id and p.magaza_id = q.magaza_id) o on true;
analyze public.qaimeler; analyze public.qaime_odenisleri;
