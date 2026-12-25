-- FACTS təhlükəsizlik gücləndirməsi (2026-12-25)
-- 1) Vəzifə dəyişikliyi yalnız isci_uzvluk funksiyası ilə (sahib/admin qaydaları orada yoxlanır)
revoke update (rol) on public.uzvler from authenticated, anon;

-- 2) Giriş etməmiş (anon) ziyarətçi public funksiyaları çağıra bilməsin; yalnız dəvət kodu yoxlaması qalır
do $$ declare f record; begin
  for f in select p.oid, p.oid::regprocedure::text sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f' and p.proname <> 'devet_yoxla'
             and has_function_privilege('anon', p.oid, 'execute') loop
    if has_function_privilege('authenticated', f.oid, 'execute') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
    execute format('grant execute on function %s to service_role', f.sig);
    execute format('revoke execute on function %s from public, anon', f.sig);
  end loop;
end $$;

-- 3) search_path sabitlənir
do $$ declare f record; begin
  for f in select p.oid::regprocedure::text sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('bugun','tg_m','tg_h','tg_m2','icaze_def','is_gunleri','emek_hesabla','ayar_bagli_qoru')
             and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%') loop
    execute format('alter function %s set search_path = public, extensions', f.sig);
  end loop;
end $$;
