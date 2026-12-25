-- İnternetsiz satış: hər satışın cihazda yaradılan nömrəsi — eyni satış serverə iki dəfə yazılmasın
alter table public.satislar add column if not exists yerli_id text;
create unique index if not exists satislar_yerli_id on public.satislar (yerli_id) where yerli_id is not null;
