-- F2: room notes may now contain links, so allow up to 1000 characters.
alter table public.rooms drop constraint if exists rooms_admin_note_length;
alter table public.rooms
  add constraint rooms_admin_note_length
  check (admin_note is null or char_length(admin_note) <= 1000);
