-- FACTS — hüquqi səhifələrdə göstərilən xidmət təminatçısının rekvizitləri (Admin panel → Ayarlar)
-- Boş dəyərlər səhifədə göstərilmir. Təkrar işlətmək təhlükəsizdir.
insert into public.sistem(acar, deyer) values
  ('operator_ad', ''), ('operator_voen', ''), ('operator_unvan', ''), ('elaqe_email', '')
on conflict (acar) do nothing;
