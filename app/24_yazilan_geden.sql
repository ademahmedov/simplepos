-- 24: saytda yazılan qaimə dərhal "Gedən qaimələr"-ə düşür (seriya/nömrəsiz), e-taxes faylı yüklənəndə həmin sətir yenilənir
alter table public.qaimeler add column if not exists yazilib boolean not null default false;
-- seriya/nömrəsi hələ olmayan qaimələr təkrar sayılmasın
drop index if exists public.qaimeler_tekrar;
create unique index qaimeler_tekrar on public.qaimeler(magaza_id, istiqamet, coalesce(seriya, ''), coalesce(nomre, ''), coalesce(voen, ''))
  where coalesce(seriya, '') <> '' or coalesce(nomre, '') <> '';
create or replace view public.v_qaimeler with (security_invoker = true) as
select q.id, q.magaza_id, q.istiqamet, q.voen, q.kontragent, q.seriya, q.nomre, q.tarix, q.esas, q.edv, q.edvsiz, q.status, q.qeyd, q.yaradildi,
       q.esas + q.edv + q.edvsiz as cem,
       coalesce(o.odenilib, 0) as odenilib, coalesce(o.edv_odenilib, 0) as edv_odenilib,
       q.esas + q.edv + q.edvsiz - coalesce(o.odenilib, 0) as qaliq, o.son_odenis, q.qaytarma, q.yazilib
from public.qaimeler q
left join (select qaime_id, sum(mebleg) odenilib, sum(edv) edv_odenilib, max(tarix) son_odenis
           from public.qaime_odenisleri group by qaime_id) o on o.qaime_id = q.id;
grant select on public.v_qaimeler to authenticated;
-- artıq yazılmış, amma gedənlərdə olmayan qaimələri əlavə et
do $$ declare y record; nid bigint; begin
  perform set_config('app.jurnal_off', '1', true);
  for y in select * from public.yazilan_qaimeler where qaime_id is null loop
    insert into public.qaimeler(magaza_id, istiqamet, voen, kontragent, tarix, esas, edv, edvsiz, status, qeyd, yazilib)
    values (y.magaza_id, 'geden', y.voen, y.kontragent, y.tarix, y.esas, y.edv, y.edvsiz, case when y.status = 'Paketləndi' then 'Paketləndi' else 'Saytda yazılıb' end, y.qeyd, true)
    returning id into nid;
    update public.yazilan_qaimeler set qaime_id = nid where id = y.id;
  end loop;
end $$;
