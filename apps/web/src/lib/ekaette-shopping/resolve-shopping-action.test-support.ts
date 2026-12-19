import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { compileResolvedAction } from './compile-resolved-action';
import { rememberCheckedChoice } from './remember-checked-choice';
import { resolveShoppingAction } from './resolve-shopping-action';

const phone = { model: 'iphone 12', conditions: [], colors: [], storage: [] };
const prior: ShoppingState = {
  version: 1,
  targets: [phone, { ...phone, model: 'iphone 13' }],
  budget: null,
  suggestion: { index: 0, gb: 256, condition: 'used' },
  focusedIndex: 1,
};
const lookup = { intent: 'lookup', priority: 'stock', budget: null };
const ref = { ...phone, anchor: 'recommendation', reference: 0 };
const run = (text: string, changes: object, saved = prior) =>
  resolveShoppingAction(
    { ...lookup, targets: [{ ...ref, ...changes }] },
    text,
    'NGN',
    saved
  );

export {
  compileResolvedAction,
  lookup,
  phone,
  prior,
  ref,
  rememberCheckedChoice,
  resolveShoppingAction,
  run,
  type ShoppingState,
};
