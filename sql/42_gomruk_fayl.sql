-- Gömrük bəyannamələri köməkçi ilə: köməkçi e.customs.gov.az-dan GB-nin imzalı ADOC faylındakı PDF-ləri gətirir, FACTS onları oxuyub "gomruk"-a yazır.
create table if not exists public.gomruk_fayllar (
  id          bigserial primary key,
  user_id     uuid not null default auth.uid(),
  magaza_id   bigint not null references public.magazalar(id) on delete cascade,
  tapsiriq_id bigint,
  gb_id       text not null,                -- gömrük sistemindəki ID (ADOC faylının adı)
  nomre       text,
  tarix       date,
  siyahi      jsonb,                         -- siyahıdakı sətir: növ, status, göndərən, broker…
  pdfler      jsonb not null default '[]',   -- base64 PDF-lər (1-ci, 2-ci, 3-cü vərəqlər)
  idxal       boolean not null default false,
  yaradilib   timestamptz not null default now(),
  unique (magaza_id, gb_id)
);
alter table public.gomruk_fayllar enable row level security;
drop policy if exists gf_oz on public.gomruk_fayllar;
create policy gf_oz on public.gomruk_fayllar for all using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.gomruk_fayllar to authenticated;
grant usage, select on sequence public.gomruk_fayllar_id_seq to authenticated;

alter table public.gomruk add column if not exists gb_id text;
alter table public.gomruk add column if not exists mallar jsonb;
alter table public.gomruk add column if not exists odenisler jsonb;
