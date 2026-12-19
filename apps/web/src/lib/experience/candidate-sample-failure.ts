import type { ExperiencePerformanceReport } from '@/schemas/experience-performance';
import { EXPERIENCE_PERFORMANCE_QUALIFICATION_POLICY as qualification } from './candidate-performance-qualification';

type Sample = Pick<
  ExperiencePerformanceReport['samples'][number],
  | 'frameLcpMs'
  | 'hostLcpMs'
  | 'frameCls'
  | 'hostCls'
  | 'contentVisible'
  | 'imagesDecoded'
  | 'consoleErrors'
>;

// A fresh check per route and width prevents mixing unrelated LCP samples.
export function createSampleFailureCheck() {
  let slowFrame = 0;
  let slowHost = 0;
  return (parsed: Sample): boolean => {
    const { frameLcpMs, hostLcpMs, frameCls, hostCls } = parsed;
    if (frameLcpMs !== null && frameLcpMs > qualification.lcpTargetMs)
      slowFrame++;
    if (hostLcpMs !== null && hostLcpMs > qualification.lcpTargetMs) slowHost++;
    return (
      !parsed.contentVisible ||
      !parsed.imagesDecoded ||
      parsed.consoleErrors > 0 ||
      frameLcpMs === null ||
      hostLcpMs === null ||
      frameCls === null ||
      hostCls === null ||
      frameCls > qualification.maxCls ||
      hostCls > qualification.maxCls ||
      Math.max(slowFrame, slowHost) > qualification.coldSamplesPerCell / 2
    );
  };
}
