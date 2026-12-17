import {
  getInitialTemplateProfile,
  normalizeBusinessType,
} from '@/lib/initial-template-profiles';

export function buildCuratedCopy(input: {
  businessName: string;
  businessType: string;
  country: string;
}) {
  const name = input.businessName.trim() || 'Your Store';
  const { shopNavLabel, subject } = getInitialTemplateProfile(
    input.businessType
  );
  const introductions: Record<string, [string, string]> = {
    electronics: [
      'From the desk to the daily commute.',
      'Start with how you use your tech. Compare the details that matter for work, travel or listening at home.',
    ],
    fashion: [
      'Find the pieces that feel like you.',
      'Build a look around a favourite colour, a familiar cut or a new silhouette.',
    ],
    food: [
      'What are you in the mood for?',
      'Take a look through the menu and choose something for the table.',
    ],
    home: [
      'Make room for the little details.',
      'Think about the colours and textures already in your space as you explore the collection.',
    ],
    art: [
      'Find a piece that catches your eye.',
      'Explore the collection by shape, colour and texture.',
    ],
    beauty: [
      'Make the routine your own.',
      'Start with the part of your daily routine you want to change.',
    ],
    hair: [
      'A routine for your hair.',
      'Explore the collection with your hair texture and styling routine in mind.',
    ],
    pharmacy: [
      'Find what you need for everyday care.',
      'Check product details and ask a qualified professional if you need advice.',
    ],
  };
  const category = normalizeBusinessType(input.businessType);
  const [subtitle, story] = Object.hasOwn(introductions, category)
    ? introductions[category]
    : [
        'Take a closer look at the collection.',
        'Choose a product to see its details, then decide what works for you.',
      ];
  return {
    header: {
      navigationLinks: [
        { label: 'Home', url: '/' },
        { label: shopNavLabel, url: '/products' },
        { label: 'About', url: '/about' },
      ],
      ctaButton: { show: false, text: 'Get Started', url: '/signup' },
    },
    hero: {
      title:
        category === 'electronics'
          ? 'Tech for your everyday.'
          : `Explore ${subject} from ${name}`,
      subtitle,
      ctaText: 'Explore products',
      ctaLink: '#products',
    },
    story: {
      title: `About ${name}`,
      content: story,
    },
    features: {
      title: `Browse ${subject}`,
      items: [
        {
          title: 'Browse',
          description: 'Find products that suit your needs.',
          icon: 'search',
        },
        {
          title: 'Discover',
          description: 'See the available collection.',
          icon: 'sparkles',
        },
        {
          title: 'Choose',
          description: 'Review products before ordering.',
          icon: 'shopping-bag',
        },
      ],
    },
    products: { title: 'Explore products' },
    newsletter: {
      title: `Updates from ${name}`,
      description: `Receive updates from ${name}.`,
      buttonText: 'Subscribe',
      placeholder: 'Enter your email',
    },
    footer: {
      brandName: name,
      copyrightText: `© ${name}. All rights reserved.`,
      quickLinksLabel: 'Quick Links',
      socialLinksLabel: 'Follow Us',
      quickLinks: [
        { label: 'About Us', url: '/about' },
        { label: 'Contact', url: '/contact' },
        { label: 'Privacy Policy', url: '/privacy' },
        { label: 'Terms', url: '/terms' },
      ],
    },
  };
}
