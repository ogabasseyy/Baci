import { id, phone, red, yellow } from './direct-product-card.test-support';
import { useState } from 'react';
import { DirectChoiceContext } from './direct-choice-context';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AgentUiEventRenderer } from './agent-ui-event-renderer';

vi.mock('next/link', () => ({ default: 'a' }));
const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  hydrated: true,
  sync: undefined as string | undefined,
  slug: 'ogabassey',
  addToCart: vi.fn(),
  cart: [] as { id: string; variantId: string; quantity: number; price?: number }[],
  open: vi.fn(),
}));
vi.mock('./read-direct-options', () => ({ readDirectOptions: mocks.load }));
vi.mock('@/hooks/cart', () => ({
  useCart: () => ({
    addToCart: mocks.addToCart,
    merchantSlug: mocks.slug,
    isHydrated: mocks.hydrated,
    cart: mocks.cart,
    syncStatus: mocks.sync,
    setIsCartOpen: mocks.open,
  }),
}));
vi.mock('@/hooks/merchant', () => ({
  useMerchantSafe: () => ({
    basePath: '',
    merchant: { id: 'store', slug: 'ogabassey', payout_currency: 'NGN' },
  }),
}));
vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: ({ src, alt }: { src: string; alt: string }) => (
    <span role="img" aria-label={alt} data-src={src} />
  ),
}));
afterEach(() => { vi.unstubAllEnvs(); });
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
  mocks.cart.length = 0;
  mocks.sync = undefined;
  mocks.hydrated = true;
  mocks.slug = 'ogabassey';
  vi.clearAllMocks();
  mocks.load.mockResolvedValue([red, yellow]);
  mocks.addToCart.mockReturnValue('applied');
});
function showCard(product: Omit<typeof phone,'imageUrl'> & { imageUrl:string|null; selection?:{variant_id:string} }) {
  render(<AgentUiEventRenderer events={[{
    type: 'present_products', intent: 'discover', title: 'Phones', products:[product],
  }]} />);
}
function deferOptions() {
  const load = Promise.withResolvers<typeof red[]>();
  mocks.load.mockReturnValue(load.promise);
  return load;
}
async function start(choose = vi.fn(), preset = true) {
  const user = userEvent.setup();
  function Conversation() {
    const [sku, save] = useState(preset ? yellow.id : undefined);
    const product = sku ? { ...phone, selection: { variant_id: sku } } : phone;
    return <DirectChoiceContext.Provider value={(choice, started) => {
      choose(choice, started);
      save(choice.variantId);
    }}>
      <AgentUiEventRenderer events={[{
        type: 'present_products', intent: 'discover', title: 'Phones', products: [product],
      }]} />
    </DirectChoiceContext.Provider>;
  }
  const view = render(<Conversation />);
  expect(mocks.load).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Options' }));
  if (preset) {
    const chosen = await screen.findByRole('button', { name: 'Yellow' });
    expect(chosen).toHaveAttribute('aria-pressed', 'true');
  }
  return Object.assign(user, { refreshCart: () => view.rerender(<Conversation />) });
}
it('restores the exact option and preserves its image, price and identity through cart', async () => {
  const user = await start();
  await user.click(screen.getByRole('button', { name: 'Red' }));
  expect(screen.getByRole('img')).toHaveAttribute('data-src', red.image);
  await user.click(screen.getByRole('button', { name: 'Yellow' }));
  await user.click(screen.getByRole('button', { name: 'Options' }));
  await user.click(screen.getByRole('button', { name: 'Options' }));
  await user.click(screen.getByRole('button', { name: 'Add to cart' }));
  expect(mocks.addToCart).toHaveBeenCalledWith(
    expect.objectContaining({
      id,
      price: yellow.price,
      image: yellow.image,
      stock: 3,
    }),
    1,
    expect.objectContaining({
      variantId: yellow.id,
      color: 'Yellow',
      storage: '256 GB',
      condition: 'used',
    })
  );
  expect(mocks.open).toHaveBeenCalledWith(true);
});
it('requires a second confirmation after a price change', async () => {
  const user = await start();
  mocks.load.mockResolvedValue([red, { ...yellow, price: 400000 }]);
  await user.click(screen.getByRole('button', { name: 'Add to cart' }));
  expect(mocks.addToCart).not.toHaveBeenCalled();
  expect(await screen.findByText(/price changed/i)).toBeVisible();
});
it('does not substitute a different variant when the selection disappears', async () => {
  const user = await start();
  mocks.load.mockResolvedValue([red]);
  await user.click(screen.getByRole('button', { name: 'Add to cart' }));
  expect(mocks.addToCart).not.toHaveBeenCalled();
  expect(await screen.findByText(/no longer available/i)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull();
  const alternative = screen.getByRole('button', { name: 'Red' });
  expect(alternative).toHaveAttribute('aria-pressed', 'false');
  await user.click(alternative);
  expect(screen.getByRole('button', { name: 'Add to cart' })).toBeEnabled();
  expect(mocks.addToCart).not.toHaveBeenCalled();
});
it('keeps the old product path when the pilot is off', () => {
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'false');
  showCard(phone);
  expect(screen.queryByRole('button', { name: 'Options' })).toBeNull();
  expect(screen.getByRole('link', { name: 'View product' })).toBeVisible();
});
it('asks the shopper to review a replacement image before adding', async () => {
  const user = await start();
  mocks.load.mockResolvedValue([
    red,
    { ...yellow, image: 'https://cdn.example/new' },
  ]);
  await user.click(screen.getByRole('button', { name: 'Add to cart' }));
  expect(mocks.addToCart).not.toHaveBeenCalled();
  expect(screen.getByRole('img')).toHaveAttribute(
    'data-src',
    'https://cdn.example/new'
  );
  expect(await screen.findByText(/image changed/i)).toBeVisible();
});
it('leaves quantity checks to the cart owner even if a peer preview fills the limit', async () => {
  for (const quantity of [1, 2]) mocks.cart.push({ id, variantId: yellow.id, quantity });
  const user = await start();
  await user.click(screen.getByRole('button', { name: 'Add to cart' }));
  expect(mocks.addToCart).toHaveBeenCalledOnce();
  expect(mocks.open).toHaveBeenCalledWith(true);
});
it('keeps other colours independent and accepts equivalent reordered attributes', async () => {
  mocks.cart.push({ id, variantId: red.id, quantity: 3 });
  const user = await start();
  mocks.load.mockResolvedValue([
    red,
    { ...yellow, attributes: { color: 'Yellow', storage: '256 GB' } },
  ]);
  await user.click(screen.getByRole('button', { name: 'Add to cart' }));
  expect(mocks.addToCart).toHaveBeenCalledTimes(1);
});
it('shows unverifiable stock without suggesting the selection was removed', async () => {
  mocks.load.mockResolvedValue([
    red,
    { ...yellow, unverified: true, availability: 'out_of_stock' },
  ]);
  const user = userEvent.setup();
  showCard({ ...phone, selection: { variant_id: yellow.id } });
  await user.click(screen.getByRole('button', { name: 'Options' }));
  expect(await screen.findByRole('button', { name: 'Yellow' })).toBeDisabled();
  expect(screen.getByText(/could not verify stock/i)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull();
});
it('reloads the selected variant price whenever Options reopens', async () => {
  const user = await start();
  await user.click(screen.getByRole('button', { name: 'Options' }));
  const reload = deferOptions();
  await user.click(screen.getByRole('button', { name: 'Options' }));
  expect(screen.getByRole('img')).toHaveAttribute('data-src', yellow.image);
  expect(screen.getByText(/306,818/)).toBeVisible();
  reload.resolve([red, { ...yellow, price: 345678 }]);
  expect(await screen.findByText(/345,678/)).toBeVisible();
  expect(mocks.load).toHaveBeenCalledTimes(2);
});
it('keeps legacy options on the product page', () => {
  showCard({ ...phone, variantModel: 'legacy' });
  expect(screen.queryByRole('button', { name: 'Options' })).toBeNull();
});

it.each([
  [false, 'ogabassey', /Loading your cart/i],
  [true, 'elsewhere', /cart is unavailable/i],
] as const)('explains a blocked cart when ready is %s', async (hydrated, slug, message) => {
  const user = await start();
  const load = deferOptions();
  await user.click(screen.getByRole('button', { name: 'Add to cart' }));
  mocks.hydrated = hydrated;
  mocks.slug = slug;
  user.refreshCart();
  load.resolve([red, yellow]);
  expect(await screen.findByText(/nothing was added/i)).toBeVisible();
  expect(mocks.addToCart).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Add to cart' })).toBeDisabled();
  expect(screen.getByText(message)).toBeVisible();
});
it('blocks placeholder cart lines if a colour photo cannot be checked', async () => {
  const user = await start();
  mocks.load.mockResolvedValue([
    red,
    { ...yellow, image: undefined, mediaIncomplete: true },
  ]);
  await user.click(screen.getByRole('button', { name: 'Add to cart' }));
  expect(
    await screen.findByText(/could not verify the colour image/i)
  ).toBeVisible();
  expect(mocks.addToCart).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Add to cart' }));
  expect(mocks.addToCart).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Red' }));
  await user.click(screen.getByRole('button', { name: 'Add to cart' }));
  expect(mocks.addToCart).toHaveBeenCalledTimes(1);
});
it('publishes both button and dropdown selections for the next question', async () => {
  const choose = vi.fn();
  const user = await start(choose);
  await user.click(screen.getByRole('button', { name: 'Red' }));
  expect(choose).toHaveBeenLastCalledWith(
    expect.objectContaining({ id, variantId: red.id, imageUrl: red.image }), expect.any(Number)
  );
  await user.selectOptions(screen.getByRole('combobox'), yellow.id);
  expect(choose).toHaveBeenLastCalledWith(
    expect.objectContaining({ id, variantId: yellow.id, imageUrl: yellow.image }), expect.any(Number)
  );
});
it('waits for an explicit selection on a general card before publishing a choice', async () => {
  const choose = vi.fn();
  const user = await start(choose, false);
  const menu = await screen.findByRole('combobox');
  expect(menu).toHaveValue('');
  expect(choose).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull();
  await user.selectOptions(menu, yellow.id);
  expect(choose.mock.calls[0]?.[0]).toMatchObject({ id, variantId: yellow.id });
});

it('retains the matching card image during a failed initial options check', async () => {
  const user = userEvent.setup();
  const load = deferOptions();
  showCard({ ...phone, imageUrl: yellow.image, selection: { variant_id: yellow.id } });
  await user.click(screen.getByRole('button', { name: 'Options' }));
  expect(screen.getByRole('img')).toHaveAttribute('data-src', yellow.image);
  load.reject(new Error('offline'));
  expect(await screen.findByText(/could not check current options/i)).toBeVisible();
  expect(screen.getByRole('img')).toHaveAttribute('data-src', yellow.image);
  expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull();
});
it('keeps the card open with a clear notice when the cart rejects a verified add', async () => {
  const user = await start();
  const load = deferOptions();
  mocks.addToCart.mockReturnValue('rejected');
  await user.click(screen.getByRole('button', { name: 'Add to cart' }));
  mocks.cart = [{ id, variantId: yellow.id, price: yellow.price - 1, quantity: 1 }];
  user.refreshCart();
  load.resolve([red, yellow]);
  expect(await screen.findByText(/if the price or photo changed.*remove.*cart.*add.*again/i)).toBeVisible();
  expect(mocks.addToCart).toHaveBeenCalledOnce();
  expect(mocks.open).not.toHaveBeenCalled();
  expect(screen.getByRole('combobox')).toHaveValue(yellow.id);
});

it('explains the one-unit chat limit only when a managed quantity is unknown', async()=>{
  mocks.load.mockResolvedValue([{...yellow,stock:null},red]);
  const user = await start();
  expect(screen.getByText(/one unit per cart/i)).toBeVisible();
  await user.click(screen.getByRole('button',{name:'Red'}));
  expect(screen.queryByText(/one unit per cart/i)).toBeNull();
});
it('shows the verified price of a selected card without opening Options', () => {
  showCard({ ...phone, price: yellow.price, imageUrl: yellow.image, selection: { variant_id: yellow.id } });
  expect(screen.getByText(/306,818/)).toBeVisible();
  expect(mocks.load).not.toHaveBeenCalled();
});

it('waits for the confirmed variant before opening the shared cart', async () => {
  mocks.sync = 'synced';
  const user = await start();
  mocks.addToCart.mockImplementationOnce(()=>{mocks.sync='pending';return 'applied'});
  await user.click(screen.getByRole('button',{name:'Add to cart'}));
  expect(mocks.open).not.toHaveBeenCalled();
  mocks.cart.push({id,variantId:yellow.id,quantity:1,price:yellow.price});
  mocks.sync='synced';
  user.refreshCart();
  expect(mocks.open).toHaveBeenCalledWith(true);
});
