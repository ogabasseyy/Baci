import type {
  ExperienceManifest,
  PublicBootstrap,
} from '@baci/shared/experience';
import type { QualificationExecutor } from '../../../tools/experience-runner/local-oci-executor';
import type { OfflineAsset } from '../../../tools/experience-runner/materialize-assets';
import type { CompiledCandidate } from './compiled-candidate';
import { verifyIndependentBuilds } from './finalize-build';
import { digestBytes } from './manifest-digest';

/** Render proof only. Owner authorization, attempt checks and durable acceptance
 * remain in the trusted build supervisor before and after this bounded matrix. */
export async function qualifyBuildRender(input: {
  execute: QualificationExecutor;
  candidate: CompiledCandidate;
  independentOutput: unknown;
  readCandidate(): unknown;
  manifest: ExperienceManifest;
  bootstrap: PublicBootstrap;
  hostOrigins: string[];
  assets: OfflineAsset[];
  pairWidths?: boolean;
}) {
  if (input.hostOrigins.length < 1 || input.hostOrigins.length > 2)
    throw Error('BUILD_FAILED');
  const proofs = [];
  // One job per engine for small pilot builds. Older runners ignore the
  // extra origin and keep the full per-origin fallback below.
  const [first, second] = input.hostOrigins;
  const pairOrigins =
    input.pairWidths &&
    input.manifest.routes.length === 1 &&
    first?.startsWith('https://') &&
    second?.startsWith('https://') &&
    first !== second;
  const pending = new Map<string, Awaited<ReturnType<QualificationExecutor>>>();
  for (const hostOrigin of input.hostOrigins)
    for (const engine of ['chromium', 'firefox', 'webkit']) {
      let paired = !!input.pairWidths;
      for (const initialWidth of [390, 1440]) {
        if (paired && initialWidth === 1440) continue;
        const extra =
          pairOrigins && paired && hostOrigin === first ? second : undefined;
        const cached =
          hostOrigin === second && paired ? pending.get(engine) : undefined;
        const proof =
          cached ??
          (await input.execute('capture', {
            ...(extra ? { secondHostOrigin: extra } : {}),
            mode: 'checkpoint-b',
            verificationOnly: true,
            engine,
            width: initialWidth,
            ...(paired ? { pairWidths: true } : {}),
            bundle: input.candidate,
            manifest: input.manifest,
            bootstrap: input.bootstrap,
            hostOrigin,
            assets: input.assets,
          }));
        let output: unknown = proof.output;
        if (output && typeof output === 'object' && 'originPairs' in output) {
          const pairs = output.originPairs;
          if (
            !extra ||
            !Array.isArray(pairs) ||
            pairs.length !== 2 ||
            'captures' in output ||
            'screenshot' in output
          )
            throw Error('BUILD_FAILED');
          for (const [i, pair] of pairs.entries()) {
            if (
              pair?.hostOrigin !== input.hostOrigins[i] ||
              !Array.isArray(pair.captures) ||
              pair.captures.length !== 2 ||
              pair.captures.some(
                (item: unknown) =>
                  !item ||
                  typeof item !== 'object' ||
                  !('engine' in item) ||
                  item.engine !== engine
              )
            )
              throw Error('BUILD_FAILED');
          }
          pending.set(engine, {
            ...proof,
            output: { captures: pairs[1].captures },
          });
          output = { captures: pairs[0].captures };
        }
        // The original runner ignores pairWidths and returns only its requested
        // 390px capture. Verify it normally, then explicitly request desktop.
        // Never degrade a malformed pair or contradictory capture metadata.
        if (
          paired &&
          output &&
          typeof output === 'object' &&
          !Array.isArray(output) &&
          !('captures' in output) &&
          'buildDigest' in output &&
          'screenshot' in output &&
          'status' in output &&
          (!('width' in output) || output.width === initialWidth) &&
          (!('engine' in output) || output.engine === engine)
        )
          paired = false;
        const frames = paired
          ? (output as { captures?: unknown[] } | null)?.captures
          : [output];
        if (!Array.isArray(frames) || frames.length !== (paired ? 2 : 1))
          throw Error('BUILD_FAILED');
        for (const [index, item] of frames.entries()) {
          const width = paired ? (index === 0 ? 390 : 1440) : initialWidth;
          const render = item as {
            engine?: string;
            width?: number;
            status?: string;
            buildDigest?: string;
            screenshot?: string;
          };
          if (
            !render ||
            (render.engine !== undefined && render.engine !== engine) ||
            ((paired || render.width !== undefined) &&
              render.width !== width) ||
            typeof render.screenshot !== 'string'
          )
            throw Error('BUILD_FAILED');
          verifyIndependentBuilds(
            input.readCandidate(),
            input.independentOutput,
            render
          );
          if (
            render.buildDigest !== input.candidate.digest ||
            !render.screenshot
          )
            throw Error('BUILD_FAILED');
          const bytes = Buffer.from(render.screenshot, 'base64');
          if (
            bytes.length > 2097152 ||
            bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
          )
            throw Error('BUILD_FAILED');
          proofs.push({
            jobId: proof.jobId,
            engine,
            width,
            screenshotDigest: digestBytes(bytes),
            hostOrigin,
          });
        }
      }
    }
  return proofs;
}
