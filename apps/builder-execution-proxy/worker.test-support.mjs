const executionOrigin = 'https://baci-builder-output.ogabassey-ai.workers.dev';
const upstreamOrigin = 'https://builder-output-origin.usebaci.com';
const key = 's'.repeat(43);
const env = { EXECUTION_ORIGIN_KEY: key };
const digest = 'a'.repeat(64);
const ticket = 'b'.repeat(64);
const opaqueOrigin = { Origin: 'null' };
const iframeHeaders = {
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Dest': 'iframe',
  'Sec-Fetch-Site': 'cross-site',
};

function opaqueCors(destination) {
  return {
    ...opaqueOrigin,
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': destination,
    'Sec-Fetch-Site': 'cross-site',
  };
}

function request(path, init) {
  return new Request(executionOrigin + path, init);
}

export {
  digest,
  env,
  executionOrigin,
  iframeHeaders,
  key,
  opaqueCors,
  opaqueOrigin,
  request,
  ticket,
  upstreamOrigin,
};
