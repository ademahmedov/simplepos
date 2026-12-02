-- =====================================================================
--  Kontragentlər üçün ilkin qalıqlar: proqrama başlamazdan əvvəlki borclar.
--  İlkin qalıq xüsusi qaimə kimi saxlanır (ilkin = true) — ona ödəniş bağlamaq olur,
--  dövriyyə və borclarda nəzərə alınır; ƏDV, mənfəət/zərər, mal-xidmət hesabatlarına düşmür.
--  Mənfi qalıq (avans) mümkündür. Təkrar işlətmək təhlükəsizdir.
-- =====================================================================
alter table public.qaimeler add column if not exists ilkin boolean not null default false;
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.qaimeler'::regclass and pg_get_constraintdef(oid) = 'CHECK ((esas >= (0)::numeric))' loop
    execute format('alter table public.qaimeler drop constraint %I', c);
  end loop;
end $$;
alter table public.qaimeler drop constraint if exists qaimeler_esas_ilkin;
alter table public.qaimeler add constraint qaimeler_esas_ilkin check (esas >= 0 or ilkin);

create or replace view public.v_qaimeler with (security_invoker = true) as
 select q.id, q.magaza_id, q.istiqamet, q.voen, q.kontragent, q.seriya, q.nomre, q.tarix, q.esas, q.edv, q.edvsiz, q.status, q.qeyd, q.yaradildi,
    q.esas + q.edv + q.edvsiz as cem,
    coalesce(o.odenilib, 0::numeric) as odenilib,
    coalesce(o.edv_odenilib, 0::numeric) as edv_odenilib,
    q.esas + q.edv + q.edvsiz - coalesce(o.odenilib, 0::numeric) as qaliq,
    o.son_odenis, q.qaytarma, q.yazilib, q.ilkin
   from public.qaimeler q
     left join (select qaime_id, sum(mebleg) as odenilib, sum(edv) as edv_odenilib, max(tarix) as son_odenis
                from public.qaime_odenisleri group by qaime_id) o on o.qaime_id = q.id;
notify pgrst, 'reload schema';
