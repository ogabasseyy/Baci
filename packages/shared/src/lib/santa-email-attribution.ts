// Public batch and button labels, never a per-recipient identifier. Do not pass through
// unrelated search parameters from the browser or arbitrary incoming app links.
const santaBatches = new Set([
  '1a_02c0b105',
  '1a_17de8cd1',
  '1a_57de19bc',
  '1a_5d315355',
  '1a_63e75c4c',
  '1a_75f215e1',
  '1a_c06381a3',
  '1a_ca29b23f',
  '1a_e2f0ca85',
  '1b_0a77bbaf',
  '1b_78abb12d',
  '1b_868e9d62',
  '1b_8e7224d6',
  '1b_dd8623b2',
  '2_79a88fb9',
  '3_ef588b49',
  '4_0a7f5b7e',
  '4_8a3d3d26',
  '5_01af0085',
  '5_57ae24a7',
  '6_f522ca2f',
  '7_5044f58e',
]);
export function santaEmailAttribution(params: Record<string, unknown>) {
  const { utm_source, utm_medium, utm_campaign, utm_content } = params;
  if (
    utm_source === 'ogabassey' &&
    utm_medium === 'email' &&
    utm_campaign === 'santa_2026' &&
    typeof utm_content === 'string' &&
    santaBatches.has(utm_content)
  )
    return {
      utm_source,
      utm_medium,
      utm_campaign,
      utm_content,
      ...(params.cta === 'top' || params.cta === 'bottom'
        ? { cta: params.cta }
        : {}),
    };
  return undefined;
}
