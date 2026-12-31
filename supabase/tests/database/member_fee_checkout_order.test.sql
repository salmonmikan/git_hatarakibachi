begin;

create extension if not exists pgtap with schema extensions;

select plan(8);

select ok(
  not has_function_privilege('anon', 'public.reset_member_fee_checkout_order()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.reset_member_fee_checkout_order()', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.reset_member_fee_checkout_order()', 'EXECUTE'),
  'the checkout order trigger is not exposed to API roles'
);

select ok(
  not has_column_privilege('anon', 'public.member_billing', 'square_checkout_order_id', 'SELECT')
  and not has_column_privilege('authenticated', 'public.member_billing', 'square_checkout_order_id', 'UPDATE')
  and has_column_privilege('service_role', 'public.member_billing', 'square_checkout_order_id', 'UPDATE'),
  'the checkout order retains existing billing access restrictions'
);

insert into public.members (name, hurigana, affiliation_code) values
  ('checkout-order-a', 'checkout-order-a', 'associate'),
  ('checkout-order-b', 'checkout-order-b', 'associate');

select is(
  (select count(*) from public.member_billing b join public.members m on m.id = b.member_id
   where m.name in ('checkout-order-a', 'checkout-order-b') and b.square_checkout_order_id is null),
  2::bigint,
  'multiple members can have no checkout order'
);

update public.member_billing
set registration_attempt_token = gen_random_uuid(), square_checkout_order_id = 'checkout-order-one'
where member_id = currval('public.members_id_seq');

select throws_ok(
  $$update public.member_billing set square_checkout_order_id = 'checkout-order-one'
    where member_id in (select id from public.members where name = 'checkout-order-a')$$,
  '23505', null, 'an order cannot identify two members'
);

update public.member_billing
set registration_attempt_token = registration_attempt_token, subscription_status = 'CANCELED'
where member_id = currval('public.members_id_seq');

select is(
  (select square_checkout_order_id from public.member_billing where member_id = currval('public.members_id_seq')),
  'checkout-order-one', 'updates to the same attempt keep its order'
);

do $$
begin
  perform public.claim_member_fee_registration_attempt(
    (select id from public.member_billing where member_id = currval('public.members_id_seq')),
    'checkout-order@example.test'
  );
end;
$$;

select is(
  (select square_checkout_order_id from public.member_billing where member_id = currval('public.members_id_seq')),
  null::text, 'the existing registration RPC discards the previous order on re-registration'
);

update public.member_billing set square_checkout_order_id = 'checkout-order-two'
where member_id = currval('public.members_id_seq');
update public.member_billing
set registration_attempt_token = gen_random_uuid(), square_checkout_order_id = 'checkout-order-three'
where member_id = currval('public.members_id_seq');

select is(
  (select square_checkout_order_id from public.member_billing where member_id = currval('public.members_id_seq')),
  'checkout-order-three', 'a new order written with the new attempt is retained'
);

update public.member_billing set registration_attempt_token = null
where member_id = currval('public.members_id_seq');

select is(
  (select square_checkout_order_id from public.member_billing where member_id = currval('public.members_id_seq')),
  null::text, 'clearing an attempt clears its order'
);

select * from finish();
rollback;
