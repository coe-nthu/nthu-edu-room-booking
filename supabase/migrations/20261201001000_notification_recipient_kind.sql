-- Staging finding (2026-11-29): when the reporter's email is also an admin
-- notification address, the reporter's "已受理" mail and the admin's
-- "新報修" mail shared one (request, event, recipient) key, so only one of
-- them was sent. They are different mails: include recipient_kind in the key.
alter table public.maintenance_notifications
  drop constraint if exists maintenance_notifications_request_id_event_recipient_key;

alter table public.maintenance_notifications
  add constraint maintenance_notifications_request_event_kind_recipient_key
  unique (request_id, event, recipient_kind, recipient);
