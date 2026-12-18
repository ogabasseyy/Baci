create or replace function private.direct_summary(c private.direct_chats) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('id',c.id,'status',c.status,'customerName','Storefront guest #'||c.id,
 'lastActivityAt',c.updated,'lastMessage',c.last_message,'unreadCount',c.unread,
 'needsReply',c.status='open' and c.needs_reply,
 'waitingSince',case when c.status='open' and c.needs_reply then
    (select t.message->>'createdAt' from private.direct_turns t where t.chat=c.id
     and t.message->>'sender'='customer' order by t.id desc limit 1) end,
 'tags',case when c.status='open' then array['needs-human'] else array[]::text[] end)
$$;
revoke all on function private.direct_summary(private.direct_chats) from public,anon,authenticated;
