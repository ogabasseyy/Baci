import {test} from 'node:test';
import assert from 'node:assert/strict';
import {drainMerchants} from './email-scheduler.mjs';
test('continues after one merchant fails, with one active credential at a time',async()=>{
 const seen=[];const leaked=[];
 const result=await drainMerchants({EMAIL_MARKETING_WORKER_TOKEN:'one',EMAIL_MARKETING_WEBHOOK_WORKER_TOKENS:'["two","one"]'},async({env})=>{
 seen.push(env.EMAIL_MARKETING_WORKER_TOKEN);leaked.push(env.EMAIL_MARKETING_WEBHOOK_WORKER_TOKENS);
 if(seen.length===1)throw Error('offline');return 0;
 });
 assert.deepEqual(leaked,[undefined,undefined]);assert.deepEqual(seen,['one','two']);assert.equal(result,1);
});
test('refuses malformed merchant credentials',async()=>{
 await assert.rejects(drainMerchants({EMAIL_MARKETING_WORKER_TOKEN:'one',EMAIL_MARKETING_WEBHOOK_WORKER_TOKENS:'[null]'},async()=>0));
});
