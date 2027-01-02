begin;
create extension if not exists pgtap with schema extensions;
select plan(11);
insert into public.members(id,name,hurigana,affiliation_code,state_flag,deleted_at)
values (-801,'a','a','associate',1,null),(-802,'b','b','associate',8,null),(-803,'c','c','associate',1,now());
insert into public.credits(id,member_id,deleted_at) values
(-801,-801,null),(-802,-802,null),(-803,-803,null),(-804,-801,now());
insert into public.update_info(id,update_title) values (-801,'test');
insert into public.admin_users(uuid) values ('00000000-0000-4000-8000-000000000801');
set local role anon;
select is((select count(*) from public.members where id between -803 and -801),1::bigint,'public members');
select is((select count(*) from public.credits where id between -804 and -801),1::bigint,'public credits');
select throws_ok('select * from public.update_info','42501',null,'private updates');
select throws_ok('select * from public.members_admin_view','42501',null,'private view');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000802';
select is((select count(*) from public.members_admin_view where id between -803 and -801),1::bigint,'view respects RLS');
select is((select count(*) from public.credits where id between -804 and -801),1::bigint,'restricted credits');
select is((select count(*) from public.update_info where id=-801),0::bigint,'restricted updates');
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000801';
select is((select count(*) from public.members_admin_view where id between -803 and -801),3::bigint,'admin view');
select is((select count(*) from public.members where id between -803 and -801),3::bigint,'admin members');
select is((select count(*) from public.credits where id between -804 and -801),4::bigint,'admin credits');
select is((select count(*) from public.update_info where id=-801),1::bigint,'admin updates');
select * from finish();
rollback;
