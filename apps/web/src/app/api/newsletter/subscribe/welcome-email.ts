function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildNewsletterWelcomeEmail(merchantName: string): {
  subject: string;
  htmlContent: string;
  textContent: string;
} {
  const safeName = escapeHtml(merchantName);
  return {
    subject: `Welcome to ${merchantName}!`,
    htmlContent: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
      </head>
      <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="text-align: center; margin-bottom: 30px;">
          <h1 style="color: #6366f1; margin: 0;">Welcome!</h1>
        </div>
        <p>Thanks for subscribing to <strong>${safeName}</strong>'s newsletter!</p>
        <p>You'll be the first to know about:</p>
        <ul style="padding-left: 20px;">
          <li>New product launches</li>
          <li>Exclusive discounts and offers</li>
          <li>Special promotions</li>
        </ul>
        <p>Stay tuned for exciting updates!</p>
        <hr style="border: none; border-top: 1px solid #eee; margin: 30px 0;">
        <p style="font-size: 12px; color: #666; text-align: center;">
          You received this email because you subscribed to ${safeName}'s newsletter.
        </p>
      </body>
      </html>
    `,
    textContent: `Welcome to ${merchantName}!\n\nThanks for subscribing to our newsletter. You'll be the first to know about new product launches, exclusive discounts, and special promotions.\n\nStay tuned for exciting updates!`,
  };
}
