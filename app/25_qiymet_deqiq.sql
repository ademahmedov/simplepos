-- 25: qiymət və miqdar tam dəqiqliklə (EFP faylında qiymət 10 rəqəmə qədər onluq ola bilir)
alter table public.mal_kataloq alter column qiymet type numeric(24,10);
alter table public.yazilan_setirler alter column qiymet type numeric(24,10);
alter table public.yazilan_setirler alter column miqdar type numeric(20,6);
-- qarışıq ƏDV: bir sətirdə məbləğin bir hissəsi ƏDV-yə cəlb edilən, qalanı 0% / azad / cəlb edilməyən (məs. kənd təsərrüfatı malları)
alter table public.yazilan_setirler add column if not exists celb numeric(16,4), add column if not exists celbsiz numeric(16,4),
  add column if not exists azad numeric(16,4), add column if not exists sifir numeric(16,4);
alter table public.yazilan_setirler drop constraint if exists yazilan_setirler_edv_check;
alter table public.yazilan_setirler add constraint yazilan_setirler_edv_check check (edv in ('18','0','azad','celbsiz','qarisiq'));
