const INSPECTION = {
  activation:
    'Have the seller remove the previous owner’s account and let you complete setup. Walk away if the phone still asks for their password.',
  battery:
    'Check battery health on the actual phone and watch for sudden drops in charge.',
  repairs:
    'Ask what has been replaced and check for parts or service warnings in Settings.',
  network: 'Try your own SIM and make a call before committing.',
  hardware:
    'Test the cameras, microphone, charging port and touch response across the screen.',
};

export function phoneInspectionAdvice(
  checks: readonly (keyof typeof INSPECTION)[],
  practicalAdvice?: string
) {
  const tips = [...new Set(checks)].map((key) => INSPECTION[key]);
  return [practicalAdvice, ...tips].filter(Boolean).join('\n\n');
}
