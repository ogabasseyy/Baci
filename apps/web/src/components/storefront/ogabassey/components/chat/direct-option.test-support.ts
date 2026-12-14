const make = (
  id: string,
  storage: string,
  color: string,
  condition: 'used' | 'open_box' = 'used',
  available = true
) => ({
  id,
  attributes: { Storage: storage, Color: color },
  price: id === 'yellow' ? 306818 : 240000,
  availability: available ? ('in_stock' as const) : ('out_of_stock' as const),
  condition,
  image: `https://shop.example/${color}`,
});
export const variants = [
  make('red', '128GB', 'Red'),
  make('black', '256GB', 'Black'),
  make('yellow', '256GB', 'Yellow'),
  make('other', '256GB', 'Yellow', 'open_box'),
  make('out', '128GB', 'Yellow', 'used', false),
];
