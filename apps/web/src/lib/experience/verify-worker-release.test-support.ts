import { createHash } from 'node:crypto';

function sha256Chunks(chunks: readonly string[]): string {
  const hash = createHash('sha256');
  for (const chunk of chunks) {
    hash.update(chunk).update('\0');
  }
  return hash.digest('hex');
}

export function buildValidSyntheticWorkerRelease(
  label = 'v1',
  workerPrefix = ''
) {
  const sourceDigest = sha256Chunks([`source:${label}`]);
  const clientCode = `console.log(${JSON.stringify(label)});`;
  const clientAssetPath = `/_baci/assets/client.${sha256Chunks([clientCode]).slice(0, 12)}.js`;
  const workerTemplate = `${workerPrefix}export default { fetch(){ return "${clientAssetPath}:/_baci/assets/styles.__CSSHASH12_.css:${label}"; } };`;
  const cssTemplate = `.card{background:url("/published/orbit/__BACI_BUILD_DIGEST__/assets/hero")}/*${label}*/`;
  const buildDigest = sha256Chunks([
    sourceDigest,
    workerTemplate,
    clientCode,
    cssTemplate,
  ]);
  const cssCode = cssTemplate.replaceAll('__BACI_BUILD_DIGEST__', buildDigest);
  const cssAssetPath = `/_baci/assets/styles.${sha256Chunks([cssCode]).slice(0, 12)}.css`;
  const workerCode = workerTemplate.replaceAll(
    '/_baci/assets/styles.__CSSHASH12_.css',
    cssAssetPath
  );
  return {
    buildDigest,
    sourceDigest,
    workerCode,
    clientCode,
    cssCode,
    assets: { clientAssetPath, cssAssetPath },
    metrics: {
      workerRawBytes: Buffer.byteLength(workerCode, 'utf8'),
      workerGzipBytes: 64,
      clientRawBytes: Buffer.byteLength(clientCode, 'utf8'),
      clientGzipBytes: 32,
      cssRawBytes: Buffer.byteLength(cssCode, 'utf8'),
      cssGzipBytes: 32,
    },
    bindings: [] as const,
    cspGovernance: {
      allowlist: { scriptOrigins: [], connectOrigins: [], imgOrigins: [] },
      vettedOrigins: [],
      unvettedOrigins: [],
      unvettedByDirective: {
        scriptOrigins: [],
        connectOrigins: [],
        imgOrigins: [],
      },
    },
  };
}
