import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { OGABASSEY_PRICE_TITLE_IDS } from './ogabassey-price-title-cohort';

it('pins the 901 audited product IDs and excludes all 20 pilot and 20 control products', () => {
  expect(OGABASSEY_PRICE_TITLE_IDS.size).toBe(901);
  const digest = createHash('sha256')
    .update([...OGABASSEY_PRICE_TITLE_IDS].sort().join('\n'))
    .digest('hex');
  expect(digest).toBe(
    '1861acb9112dc60c4486e169c1ef9dfc204d8f105f9ca1f3bb1b1882bfb5c905'
  );
  const experiment = [
    'f8e99615-2466-4cc2-a837-9e3dbab7a5fc',
    '81208331-a60c-493f-b124-d573b2ec2015',
    '02f16ba8-0349-41f2-a7a3-bc0ee6874560',
    '6ed1f9b1-0e54-4c11-96d9-3ed4e3c06a9d',
    '9d2996bd-4f65-4673-af20-7967b7181bc1',
    '07b64f34-81e3-4ae7-98c6-d86363ca78af',
    '6a4e84c1-ca36-4200-8882-ddbc656cfb50',
    '66478c45-6a82-4128-8897-8dd9d237c446',
    '9d6b42d1-b261-49b5-af16-215e1da575ea',
    'bf8acee9-916a-4d31-8fd8-39b299b472c0',
    'b42a6235-6e18-4d36-a6c7-6cc5c0678706',
    '1588dafc-f4d2-4a0e-a742-c608d9181e6e',
    '66e65a03-ddd7-494a-959f-583663f167b5',
    'd4fd15b0-a38c-414b-9c29-f5fd950d41b8',
    '5e2fe9d9-dee5-47b4-9bdc-55c8224a7222',
    '3e269038-c302-4082-9ae3-cb6f17a6dd2f',
    'd961ed8d-1fd4-4f32-bd40-74a08a540a30',
    'd65b4e56-c01a-4e29-a82e-2d4f8902c83b',
    '812593a3-7171-4a1b-bc51-7cd8c36f1be7',
    '0fb8e0f4-f792-43dc-8ed9-09b687fb3a39',
    '84123640-86fe-4527-8cbd-74ac58502caa',
    '5b80c4c6-b5ce-4afd-b21b-9a53d5ca3062',
    '2d179ed9-111b-42a5-b44c-851b3b00514e',
    'b37b95f8-e5e1-42b4-aa85-ed147d0e187a',
    '6b41ee33-24ed-4a80-970d-abb9d524bb78',
    '57ca2356-8098-4194-b698-dff4bab620a7',
    '1b2a27ae-b3a0-49ec-8445-ea6af39b74d7',
    '953ba6ff-3e83-403a-a07c-8c5ff54ede98',
    'a4336dde-5bd2-4a25-81fa-47408ad96812',
    '4b92a4cd-cda9-4adc-b615-ab33fee8147e',
    '16fd852a-e440-4add-a2cf-0618dbfb7043',
    'a7450c1a-0606-45e2-a504-1b2783725799',
    '5dab33a3-8803-4449-8ff8-49ba0edc08a7',
    '84ccc7a9-64d8-422c-a6db-18f4bc4f7244',
    '62018a18-7e69-4241-9af0-8ca958f6132b',
    'b4304be8-56c9-4777-a6f4-2eea4f1c2cab',
    '845e4d38-ca20-4833-9c76-6cafa9f1cfbf',
    '26b31df1-94c0-432f-b4f5-2b0995f6670c',
    '8cf089fd-0d39-4ad2-a598-5126a1f43b10',
    'fc9c9656-dd71-4938-bb85-e1a36484cd08',
  ];
  expect(new Set(experiment).size).toBe(40);
  expect(experiment.filter((id) => OGABASSEY_PRICE_TITLE_IDS.has(id))).toEqual(
    []
  );
});
