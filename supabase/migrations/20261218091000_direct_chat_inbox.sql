-- Baci owns direct chats even when the external support provider is unreachable.
-- Reserve a disjoint, JS safe integer range for native inbox links and pushes.
create table private.direct_chats (
 id bigint generated always as identity (start with 4000000000000 maxvalue 9007199254740991) primary key,
 merchant uuid not null references public.merchants(id) on delete cascade,
 token_hash text not null check(length(token_hash)=64),
 status text not null default 'open' check(status in ('open','resolved')),
 unread integer not null default 1,
 updated timestamptz not null default now(),
 last_message jsonb,
 unique(merchant,token_hash)
);
create index direct_chat_list on private.direct_chats(merchant, updated desc,id desc);
create table private.direct_turns (
 id bigint generated always as identity primary key,
 chat bigint not null references private.direct_chats(id) on delete cascade,
 client_id text,
 message jsonb not null,
 unique(chat,client_id)
);
create index direct_chat_history on private.direct_turns(chat,id desc);
alter table private.direct_chats enable row level security;
alter table private.direct_turns enable row level security;
revoke all on private.direct_chats,private.direct_turns from public,anon,authenticated;

create function private.direct_summary(c private.direct_chats) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('id',c.id,'status',c.status,'customerName','Storefront guest #'||c.id,
 'lastActivityAt',c.updated,'lastMessage',c.last_message,'unreadCount',c.unread,
 'tags',case when c.status='open' then array['needs-human'] else array[]::text[] end)
$$;
revoke all on function private.direct_summary(private.direct_chats) from public,anon,authenticated;

-- The server signs the entire operation, including merchant, action and payload.
create function public.direct_chat_inbox(p_merchant uuid,p_payload text,p_issued bigint,p_proof text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 a jsonb; op text; c private.direct_chats; item jsonb; msg jsonb; turns jsonb;
 fresh boolean:=false; mid bigint; key text; chunk text; part integer; waiting integer;
begin
 if p_issued is null or abs(extract(epoch from now())-p_issued)>90 or not exists(
  select 1 from private.chat_event_server_secrets s where extensions.digest(p_proof,'sha256')=
   extensions.digest(encode(extensions.hmac('direct-inbox:v1|'||p_issued||'|'||p_merchant||'|'||p_payload,s.secret,'sha256'),'hex'),'sha256')
 ) then raise insufficient_privilege; end if;
 a:=p_payload::jsonb; op:=a->>'op';
 if op='count' then
  select count(*) into waiting from private.direct_chats d where d.merchant=p_merchant and d.status='open' and d.last_message->>'sender'='customer';
  return jsonb_build_object('count',waiting);
 elsif op='list' then
  return jsonb_build_object('conversations',coalesce((select jsonb_agg(private.direct_summary(t) order by t.updated desc,t.id desc)
   from (select d.* from private.direct_chats d where merchant=p_merchant
    and case a->>'view'
      when 'needs_reply' then d.status='open' and d.last_message->>'sender'='customer'
      when 'unread' then d.unread>0 and d.status='open'
      when 'done' then d.status='resolved'
      when 'follow_up' then false when 'returning' then false
      else (coalesce(a->>'status','all')='all' or d.status=a->>'status') end
    order by updated desc,id desc limit 51 offset (coalesce((a->>'page')::int,1)-1)*50) t),'[]'::jsonb));
 end if;
 if op='start' then
  insert into private.direct_chats(merchant,token_hash) values(p_merchant,a->>'hash')
  on conflict(merchant,token_hash) do nothing;
  fresh:=found;
 end if;
 select * into c from private.direct_chats d where d.merchant=p_merchant and
  case when op in ('start','poll','send') then d.token_hash=a->>'hash' else d.id=(a->>'id')::bigint end for update;
 if not found then return '{"missing":true}'; end if;
 if op='resolve' then
  update private.direct_chats set status='resolved',unread=0 where id=c.id returning * into c;
 elsif op='read' then
  update private.direct_chats set unread=0 where id=c.id returning * into c;
 elsif fresh or op in ('send','reply') then
  if c.status='resolved' then return '{"closed":true}'; end if;
  key:=case when op='start' then null else op||':'||(a->>'clientMessageId') end;
  select message into msg from private.direct_turns where chat=c.id and client_id=key;
  if not found then
   for item in select value from jsonb_array_elements(a->'messages') loop
    for part in 0..((length(item->>'content')-1)/2000) loop
     chunk:=substr(item->>'content',part*2000+1,2000);
     insert into private.direct_turns(chat,client_id,message) values(c.id,case when part=0 then key end,'{}') returning id into mid;
     msg:=jsonb_strip_nulls(jsonb_build_object('id',mid,'sender',case when op='reply' then 'store'
       when item->>'role'='user' then 'customer' else 'assistant' end,
       'text',chunk,'kind','text','createdAt',clock_timestamp(),'clientMessageId',case when op='reply' then a->>'clientMessageId' end));
     update private.direct_turns set message=msg where id=mid;
    end loop;
   end loop;
   update private.direct_chats set last_message=msg,updated=clock_timestamp(),
    unread=case when op='reply' then 0 when fresh then 1 else unread+1 end where id=c.id returning * into c;
  end if;
 end if;
 if op in ('thread','poll') then
  select coalesce(jsonb_agg(t.message order by t.id),'[]'::jsonb) into turns from
   (select id,message from private.direct_turns where chat=c.id and
    id<coalesce((a->>'before')::bigint,9223372036854775807)
    and id>coalesce((a->>'after')::bigint,0)
    order by case when op='poll' then id else -id end limit 100) t;
 end if;
 return jsonb_strip_nulls(jsonb_build_object('conversation',private.direct_summary(c),'fresh',fresh,
  'closed',c.status='resolved','messages',turns,'message',msg));
end $$;
revoke all on function public.direct_chat_inbox(uuid,text,bigint,text) from public,anon,authenticated;
grant execute on function public.direct_chat_inbox(uuid,text,bigint,text) to anon;
