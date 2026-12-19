// These navigational replies never collect personal details. Only the
// checkout channel may ask for them and mark the exact collection step.
export const serviceGuidance = {
  orders:
    'Open your account orders to check payment or delivery status, or select an order and confirm a cancellation.',
  checkout_help:
    'You need at least one item in your cart to check out. Choose your options, add the item, then open your cart and select Checkout. You can review delivery and the total before paying.',
  checkout:
    'Open your cart and select Checkout. If your cart is empty, add an item first. Review your delivery address and total before paying.',
  delivery:
    'Delivery options and fees depend on your destination. You can review both at checkout before paying.',
  payment_help:
    'For a new purchase, choose a payment method at checkout in your cart. For a payment you already made, check the order in your account. Please keep payment details out of chat.',
  handoff:
    'You can reach the Ogabassey team here: https://ogabassey.com/contact',
};

// Clients replace this fallback only after the staff inbox accepts a session.
export const supportUnavailable =
  'I couldn’t start a support chat. Please try again here or use the store’s Contact page. Keep payment details out of chat.';
