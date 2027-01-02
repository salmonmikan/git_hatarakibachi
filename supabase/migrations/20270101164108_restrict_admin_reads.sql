-- Keep existing admin-only ALL policies. Permissive SELECT policies are ORed.
drop policy "Enable read access for all users" on public.members;
drop policy "Enable read access for all users" on public.credits;
drop policy "Enable read access for all users" on public.update_info;

create policy published_members on public.members for select to anon, authenticated
using (state_flag = 1 and deleted_at is null);

create policy published_credits on public.credits for select to anon, authenticated
using (deleted_at is null and exists (
  select 1 from public.members m
  where m.id = credits.member_id and m.state_flag = 1 and m.deleted_at is null
));

alter view public.members_admin_view set (security_invoker = true);
revoke all on public.members_admin_view from public, anon;
grant select on public.members_admin_view to authenticated;
revoke select on public.update_info from public, anon;
grant select on public.update_info to authenticated;
grant select on public.member_affiliations to authenticated;
