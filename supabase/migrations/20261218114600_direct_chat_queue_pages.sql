create or replace function public.direct_chat_inbox(p_merchant uuid,p_payload text,p_issued bigint,p_proof text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 a jsonb; op text; c private.direct_chats; item jsonb; msg jsonb; turns jsonb;
 fresh boolean:=false; mid bigint; key text; chunk text; part integer; waiting integer; observed boolean;
begin
 if p_issued is null or abs(extract(epoch from now())-p_issued)>90 or not exists(
  select 1 from private.chat_event_server_secrets s where extensions.digest(p_proof,'sha256')=
   extensions.digest(encode(extensions.hmac('direct-inbox:v1|'||p_issued||'|'||p_merchant||'|'||p_payload,s.secret,'sha256'),'hex'),'sha256')
 ) then raise insufficient_privilege; end if;
 a:=p_payload::jsonb; op:=a->>'op';
 if op='count' then
  select count(*) into waiting from private.direct_chats d where d.merchant=p_merchant and d.status='open' and d.needs_reply;
  return jsonb_build_object('count',waiting);
 elsif op='list' then
  return jsonb_build_object('conversations',coalesce((select jsonb_agg(private.direct_summary(t) order by case when a->>'view'='needs_reply' then t.waiting_since end asc,t.updated desc,t.id desc)
   from (select d.* from private.direct_chats d where merchant=p_merchant
    and case a->>'view'
      when 'needs_reply' then d.status='open' and d.needs_reply
      when 'unread' then d.unread>0 and d.status='open'
      when 'done' then d.status='resolved'
      when 'follow_up' then false when 'returning' then false
      else (coalesce(a->>'status','all')='all' or d.status=a->>'status') end
    order by case when a->>'view'='needs_reply' then d.waiting_since end asc,updated desc,id desc limit 51 offset (coalesce((a->>'page')::int,1)-1)*50) t),'[]'::jsonb));
 end if;
 if op='start' then
  insert into private.direct_chats(merchant,token_hash) values(p_merchant,a->>'hash')
  on conflict(merchant,token_hash) do nothing;
  fresh:=found;
 end if;
 select * into c from private.direct_chats d where d.merchant=p_merchant and
  case when op in ('start','poll','send') then d.token_hash=a->>'hash' else d.id=(a->>'id')::bigint end for update;
 if not found then return '{"missing":true}'; end if;
 -- Compare the observed snapshot with the newest customer turn under the chat lock.
 -- A store reply in between cannot invalidate a newer customer notification.
 if op in ('read','reply','resolve') then
  select exists(
    select 1 from private.direct_turns t where t.chat=c.id
    and t.id = (select d.id from private.direct_turns d where d.chat=c.id
        and d.message->>'sender'='customer' order by d.id desc limit 1)
    and a->>'readReceipt'='direct:' || c.id::text || ':' || t.id::text
  ) into observed;
 end if;
 if op='resolve' then
  -- Read and reply only acknowledge the observed watermark under this same row lock.
  if c.status='open' and not observed then return '{"stale":true}'; end if;
  update private.direct_chats set status='resolved',unread=0 where id=c.id returning * into c;
 elsif op='read' then
  -- The row lock serializes customer writes with the compare-and-clear.
  -- A stale read must never clear a newer, unseen message.
  if observed then
   update private.direct_chats set unread=0 where id=c.id returning * into c;
  end if;
 elsif fresh or op in ('send','reply') then
  key:=case when op='start' then null else op||':'||(a->>'clientMessageId') end;
  select message into msg from private.direct_turns where chat=c.id and client_id=key;
  -- A retry can arrive after the merchant marked a delivered turn done.
  if found and c.status='resolved' then
   return jsonb_build_object('conversation',private.direct_summary(c),'message',msg,'closed',false,'duplicate',true);
  elsif c.status='resolved' then
   return '{"closed":true}';
  elsif msg is null then
   for item in select value from jsonb_array_elements(a->'messages') loop
    for part in 0..((length(item->>'content')-1)/2000) loop
     chunk:=substr(item->>'content',part*2000+1,2000);
     -- Replaying a write must return the same final chunk as the first delivery.
     insert into private.direct_turns(chat,client_id,message) values(c.id,case when part=(length(item->>'content')-1)/2000 then key end,'{}') returning id into mid;
     msg:=jsonb_strip_nulls(jsonb_build_object('id',mid,'sender',case when op='reply' then 'store'
       when item->>'role'='user' then 'customer' else 'assistant' end,
       'text',chunk,'kind','text','createdAt',clock_timestamp(),'clientMessageId',case when op='reply' then a->>'clientMessageId' end));
     update private.direct_turns set message=msg where id=mid;
    end loop;
   end loop;
   -- A late reply to an earlier message must leave the unseen turn waiting.
   update private.direct_chats set last_message=msg,updated=clock_timestamp(),
    waiting_since=case when op='reply' and observed then null when op='reply' then c.waiting_since
     else coalesce(c.waiting_since,(msg->>'createdAt')::timestamptz) end,
    needs_reply=case when op<>'reply' then true when observed then false else c.needs_reply end,
    unread=case when op='reply' and observed then 0 when op='reply' then c.unread when fresh then 1 else unread+1 end where id=c.id returning * into c;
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
  'customerWatermark',case when op='thread' then (select d.id from private.direct_turns d
   where d.chat=c.id and d.message->>'sender'='customer' order by d.id desc limit 1) end,
  'closed',c.status='resolved','messages',turns,'message',msg));
end $$;
revoke all on function public.direct_chat_inbox(uuid,text,bigint,text) from public,anon,authenticated;
grant execute on function public.direct_chat_inbox(uuid,text,bigint,text) to anon;
