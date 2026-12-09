-- Mal kataloqu: maya dəyəri (gömrük bəyannaməsindən: invoys + rüsum + yığımlar, vahid üzrə)
alter table public.mal_kataloq add column if not exists maya numeric(24,10);
alter table public.mal_kataloq add column if not exists maya_tarix date;
