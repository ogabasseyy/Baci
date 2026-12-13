import {pathToFileURL} from 'node:url';
export async function drainMerchants(env, run) {
 const {EMAIL_MARKETING_WEBHOOK_WORKER_TOKENS:extra,...base}=env;
 const more=extra?.trim()?JSON.parse(extra):[];
 if (!Array.isArray(more))throw Error('Expected a list of worker credentials');
 const tokens=[base.EMAIL_MARKETING_WORKER_TOKEN,...more];
 if(tokens.some(token=>typeof token!=='string'||!token.trim()))throw Error('Missing merchant credential');
 let failed=false;
 for(const token of new Set(tokens.map(t=>t.trim()))){
 try {
 const code=await run({env:{...base,EMAIL_MARKETING_WORKER_TOKEN:token}});
 if(code!==0)failed=true;
 }catch{console.error('Merchant queue unavailable');failed=true;}
 }
 return failed?1:0;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const {runProcessEmailCampaignsCli}=await import('./process-email-campaigns.ts');
 process.exitCode=await drainMerchants(process.env,runProcessEmailCampaignsCli);
}
