-- Security review follow-up: profiles are created by the sign-up
-- trigger and deleted by the server (service role) only. Users keep UPDATE on
-- their own non-privileged fields (RLS + protect_profile_columns trigger).
revoke delete on public.profiles from authenticated;
