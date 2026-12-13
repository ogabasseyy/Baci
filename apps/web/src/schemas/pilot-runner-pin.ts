import { experienceRunnerInstallationPin } from './experience-runner-installation';

export const pilotRunnerPin = experienceRunnerInstallationPin.extend({
  gvisorBinDigest:
    experienceRunnerInstallationPin.shape.toolchainDigest.optional(),
});
