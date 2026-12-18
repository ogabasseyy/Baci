import { describe, expect, it } from 'vitest';
import {
  DEVICE_GRADING_PROMPT,
  stripMarkdownJsonFences,
} from './grade-device-prompt';

describe('grade-device-prompt', () => {
  it('defines the required JSON grading schema in the prompt', () => {
    expect(DEVICE_GRADING_PROMPT).toContain('"model"');
    expect(DEVICE_GRADING_PROMPT).toContain('"grade"');
    expect(DEVICE_GRADING_PROMPT).toContain('"observations"');
  });

  it('strips Markdown JSON fences around model output', () => {
    expect(
      stripMarkdownJsonFences(
        '```json\n{"model":"iPhone 13","grade":"Good"}\n```'
      )
    ).toBe('{"model":"iPhone 13","grade":"Good"}');
  });
});
