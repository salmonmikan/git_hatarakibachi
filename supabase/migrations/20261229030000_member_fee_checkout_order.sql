-- The Checkout order identifies one registration attempt. Existing links may lack it.
alter table public.member_billing
  add column square_checkout_order_id text unique;

create function public.reset_member_fee_checkout_order()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.square_checkout_order_id := null;
  return new;
end;
$$;

revoke execute on function public.reset_member_fee_checkout_order()
  from public, anon, authenticated, service_role;

-- Starting or clearing an attempt must not carry an old order into the next one.
create trigger member_billing_reset_checkout_order
before update of registration_attempt_token on public.member_billing
for each row
when (
  old.registration_attempt_token is distinct from new.registration_attempt_token
  and old.square_checkout_order_id is not null
  and old.square_checkout_order_id is not distinct from new.square_checkout_order_id
)
execute function public.reset_member_fee_checkout_order();
