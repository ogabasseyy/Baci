import { expect, it } from 'vitest';
import { mobileCopy } from './mobile-copy';

it('edits only the static heading and preserves surrounding interactions', () => {
  const file =
    'const a="<h1>Fake</h1>"; export default ()=> <h1 className="x">Orbit at sunrise</h1>';
  const edit = mobileCopy(file);
  expect(edit?.title).toBe('Orbit at sunrise');
  expect(edit?.replace('Clear sound')).toBe(
    file.replace('Orbit at sunrise', 'Clear sound')
  );
  expect(() => edit?.replace('<img/>')).toThrow();
  expect(() => edit?.replace('{danger()}')).toThrow();
});
it('does not guess between headings or overwrite expressions', () => {
  for (const source of [
    'const a=<h1>{x}</h1>',
    'const a=<><h1>A</h1><h1>B</h1></>',
    'const a=<h1><b>T</b></h1>',
  ])
    expect(mobileCopy(source)).toBeNull();
});
it('keeps non-TSX sources inspectable and normalizes multiline copy', () => {
  expect(mobileCopy('const a = <string>value')).toBeNull();
  expect(mobileCopy('const a=<h1>Shop\n now</h1>')?.title).toBe('Shop now');
});
