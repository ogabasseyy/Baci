import assert from 'node:assert/strict';
import type { FrameLocator, Page } from 'playwright-core';
export async function verifyCheckpointRoutes(
  page: Page,
  frame: FrameLocator,
  errors: string[]
) {
  for (const button of await page
    .getByRole('navigation', { name: 'Preview routes' })
    .getByRole('button')
    .all()) {
    await button.click();
    await frame.getByRole('heading', { level: 1 }).first().waitFor();
  }
  // Accessible inline SVGs also have the img role but no HTML image decoder.
  for (const img of await frame.locator('img').all()) {
    await img.evaluate((e: HTMLImageElement) => e.decode());
    assert.equal(
      await img.evaluate((e: HTMLImageElement) => e.naturalWidth > 0),
      true,
      'Design image did not decode'
    );
  }
  assert.deepEqual(errors, []);
}
