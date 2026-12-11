begin;
create extension if not exists pg_net;
create schema if not exists private;
create table private.live_alerts (
  owner_hash text primary key,
  room text not null,
  player text not null,
  target text unique not null,
  refreshed timestamptz not null default now()
);
alter table private.live_alerts enable row level security;
revoke all on private.live_alerts from public, anon, authenticated;
create index live_alert_room on private.live_alerts(room);

create function public.live_alert_key() returns text
language sql security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'live_vapid_public'
$$;

-- A random, installation-specific capability controls updates and removal.
create function public.set_live_alert(device text, capability uuid, destination text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  h text := current_setting('request.headers', true)::jsonb ->> 'x-room-hash';
  owner_id text := encode(sha256(convert_to(capability::text, 'UTF8')), 'hex');
begin
  if h is null or h !~ '^[a-f0-9]{64}$' or capability is null
     or device is null or device !~ '^[a-zA-Z0-9-]{8,80}$' then
    raise exception 'Invalid enrollment';
  end if;
  if destination is null then
    delete from private.live_alerts where owner_hash = owner_id and room = h;
    return;
  end if;
  if length(destination) not between 32 and 2048 or not (
    destination ~ '^https://(fcm[.]googleapis[.]com|([a-z0-9-]+[.])*push[.]apple[.]com)/[A-Za-z0-9_:/=-]+$'
    or destination ~ '^[a-zA-Z0-9_:-]+$'
  ) then raise exception 'Unsupported destination'; end if;
  perform pg_advisory_xact_lock(hashtextextended(h, 0));
  delete from private.live_alerts where refreshed < now() - interval '90 days';
  if (select count(*) from private.live_alerts where room = h and owner_hash <> owner_id) >= 6
    then raise exception 'Room full'; end if;
  insert into private.live_alerts(owner_hash, room, player, target)
    values (owner_id, h, device, destination)
    on conflict (owner_hash) do update set room = excluded.room, player = excluded.player,
      target = excluded.target, refreshed = now();
exception when unique_violation then raise exception 'Already registered';
end $$;

create function private.send_live_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  targets jsonb;
  hook text;
begin
  select jsonb_agg(target) into targets from private.live_alerts
    where room = new.room_hash and player <> new.sender_id::text
      and refreshed > now() - interval '90 days';
  if targets is null then return new; end if;
  select decrypted_secret into hook from vault.decrypted_secrets where name = 'live_hook';
  if hook is not null then
    perform net.http_post(
      url := 'https://abfqqrxcxmyzianhvrfc.supabase.co/functions/v1/live-alert',
      headers := jsonb_build_object('Content-Type','application/json','x-live-hook',hook),
      body := jsonb_build_object('targets', targets, 'sent', floor(extract(epoch from now()))),
      timeout_milliseconds := 15000);
  end if;
  return new;
exception when others then
  raise warning 'Could not queue Live Play notification';
  return new;
end $$;
revoke all on function private.send_live_alert() from public;
revoke all on function public.set_live_alert(text,uuid,text), public.live_alert_key() from public;
grant execute on function public.set_live_alert(text,uuid,text), public.live_alert_key() to anon, authenticated;
create trigger live_alert_insert after insert on public.live_challenges
  for each row when (new.status = 'pending') execute function private.send_live_alert();
commit;
