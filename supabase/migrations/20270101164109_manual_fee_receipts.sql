-- Squareの請求とは別の台帳。受取と取消の記録を残し、訂正は取消後に再登録する。
create table public.member_fee_receipts (
  id bigint generated always as identity primary key,
  member_id bigint not null references public.members(id) on delete restrict,
  target_month date not null check (target_month >= date '0001-01-01' and extract(day from target_month) = 1),
  method text not null check (method in ('paypay', 'bank', 'cash')),
  amount integer not null default 1000 check (amount = 1000),
  paid_at timestamptz not null default now(),
  recorded_by uuid not null default auth.uid(),
  voided boolean not null default false,
  voided_at timestamptz,
  voided_by uuid,
  check (voided = (voided_at is not null) and voided = (voided_by is not null))
);
create unique index member_fee_receipts_active
  on public.member_fee_receipts (member_id, target_month) where not voided;

alter table public.member_fee_receipts enable row level security;
revoke all on public.member_fee_receipts from public, anon, authenticated;
revoke all on sequence public.member_fee_receipts_id_seq from public, anon, authenticated;
grant select, insert (member_id, target_month, method), update (voided)
  on public.member_fee_receipts to authenticated;

create policy receipt_read on public.member_fee_receipts for select to authenticated
using (exists (select 1 from public.admin_users where uuid = (select auth.uid())));

create policy receipt_add on public.member_fee_receipts for insert to authenticated
with check (
  exists (select 1 from public.admin_users where uuid = (select auth.uid()))
  and target_month <= date_trunc('month', now() at time zone 'Asia/Tokyo')::date
  and exists (select 1 from public.members m where m.id = member_fee_receipts.member_id and m.deleted_at is null)
  and not exists (
    select 1 from public.member_fee_payments p
    where p.member_id = member_fee_receipts.member_id and p.target_month = member_fee_receipts.target_month
      and p.status in ('PAID','PARTIAL','PARTIALLY_REFUNDED') and p.amount > 0
  )
);

create policy receipt_void on public.member_fee_receipts for update to authenticated
using (not voided and exists (select 1 from public.admin_users where uuid = (select auth.uid())))
with check (voided and voided_by = (select auth.uid()));

create function public.stamp_member_fee_void() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.voided_at := now();
  new.voided_by := auth.uid();
  return new;
end;
$$;
revoke execute on function public.stamp_member_fee_void() from public, anon, authenticated;
create trigger stamp_member_fee_void before update of voided on public.member_fee_receipts
for each row execute function public.stamp_member_fee_void();
