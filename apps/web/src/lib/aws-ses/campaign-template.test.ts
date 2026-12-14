import { expect, it } from 'vitest';
import { campaignTemplate } from './campaign-template';
import { renderCampaignForRecipient } from './campaign-tenant';

it('leaves unrelated prepared content alone', () => {
  expect(
    campaignTemplate('another', {
      id: '1',
      subject: 'X',
      html_body: 'html',
      text_body: 'text',
    })
  ).toEqual({ subject: 'X', html: 'html', text: 'text' });
});
it.each([
  ['8a3d3d26-7eca-509c-9d5a-08f9f40b133a', '/', '4_8a3d3d26'],
  [
    '01af0085-36bb-5e56-888e-440779973605',
    '/black-friday#wishes',
    '5_01af0085',
  ],
])('tags the locked Santa batch %s at delivery only', (id, path, tag) => {
  const url = `https://ogabassey.com${path}`;
  const html = `<a href="${url}">Visit</a> <a href="https://ogabassey.com">Home</a>`;
  const render = (merchantId: string, campaignId = id) =>
    renderCampaignForRecipient({
      campaign: {
        id: campaignId,
        subject: 'Santa',
        html_body: html,
        text_body: url,
      },
      merchantId,
      config: { region: 'eu-west-1', configured: true },
      storeName: 'Ogabassey',
      recipientEmail: 'test@example.com',
    }).rendered;
  const merchant = '6b5cb8a4-5575-456c-b936-8cdfae30db74';
  const result = render(merchant);
  const expected =
    url.split('#')[0] +
    '?utm_source=ogabassey&utm_medium=email&utm_campaign=santa_2026&utm_content=' +
    tag +
    (path.includes('#') ? '#wishes' : '');
  const expectedHtml =
    url.split('#')[0] +
    '?utm_source=ogabassey&amp;utm_medium=email&amp;utm_campaign=santa_2026&amp;utm_content=' +
    tag +
    (path.includes('#') ? '#wishes' : '');
  expect(result.text).toBe(expected);
  expect(result.html).toContain(`href="${expectedHtml}"`);
  expect(result.html).toContain('com?utm_source=ogabassey');
  expect(render('other').html).toBe(html);
  expect(render(merchant, 'other').text).toBe(url);
});
