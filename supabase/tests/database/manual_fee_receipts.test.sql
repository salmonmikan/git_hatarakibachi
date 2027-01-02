begin;
create extension if not exists pgtap with schema extensions;
select plan(13);
insert into public.members(id,name,hurigana,affiliation_code) values (-912,'receipt','receipt','associate');
insert into public.admin_users(uuid) values ('00000000-0000-4000-8000-000000000912');
select ok(not has_table_privilege('anon','public.member_fee_receipts','select'),'anonymous no read');
select ok(not has_column_privilege('authenticated','public.member_fee_receipts','recorded_by','insert'),'cannot spoof author');
select ok(not has_column_privilege('authenticated','public.member_fee_receipts','method','update'),'cannot edit method');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000911';
select throws_ok($$insert into public.member_fee_receipts(member_id,target_month,method)
  values(-912,'2020-01-01','bank')$$,'42501',null,'non-admin denied');
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000912';
select lives_ok($$insert into public.member_fee_receipts(member_id,target_month,method)
  values(-912,'2020-01-01','paypay')$$,'record receipt');
select throws_ok($$insert into public.member_fee_receipts(member_id,target_month,method)
  values(-912,'2020-01-01','cash')$$,'23505',null,'duplicate rejected');
select throws_ok($$insert into public.member_fee_receipts(member_id,target_month,method)
  values(-912,'2020-02-02','cash')$$,'23514',null,'first of month only');
select throws_ok($$insert into public.member_fee_receipts(member_id,target_month,method)
  values(-912,'9999-02-01','cash')$$,'42501',null,'future month denied');
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000911';
select is((select count(*) from public.member_fee_receipts where member_id=-912),0::bigint,'non-admin cannot read');
update public.member_fee_receipts set voided=true where member_id=-912;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000912';
select is((select amount from public.member_fee_receipts where member_id=-912 and not voided),1000,'non-admin cannot void');
update public.member_fee_receipts set voided=true where member_id=-912;
select ok((select voided and voided_at is not null and voided_by=auth.uid() and recorded_by=auth.uid()
  from public.member_fee_receipts where member_id=-912),'void retains audit');
select lives_ok($$insert into public.member_fee_receipts(member_id,target_month,method)
  values(-912,'2020-01-01','cash')$$,'re-entry allowed');
reset role;
insert into public.member_fee_payments(member_id,target_month,amount,square_invoice_id,square_invoice_version,status)
  values(-912,'2020-02-01',1000,'receipt-test',1,'PAID');
set local role authenticated;
select throws_ok($$insert into public.member_fee_receipts(member_id,target_month,method)
  values(-912,'2020-02-01','bank')$$,'42501',null,'Square collected already');
reset role;
select * from finish();
rollback;
