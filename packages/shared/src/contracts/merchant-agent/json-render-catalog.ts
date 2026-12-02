import { defineCatalog, defineSchema } from '@json-render/core';
import { z } from 'zod';
import { agentNavigateRouteSchema } from './context';

/**
 * Matches `@json-render/react-native`'s flat element-tree spec schema
 * (`{ root, elements, state }`) without importing `react-native`, so the exact
 * same catalog can run in `packages/shared`, `apps/web`, and `apps/mobile-admin`.
 */
export const baciMobileUiSchema = defineSchema((s) => ({
  spec: s.object({
    root: s.string(),
    elements: s.record(
      s.object({
        type: s.ref('catalog.components'),
        props: s.propsOf('catalog.components'),
        children: s.array(s.string()),
        visible: { ...s.any(), ...s.optional() },
        repeat: { ...s.any(), ...s.optional() },
      })
    ),
  }),
  catalog: s.object({
    components: s.map({
      props: s.zod(),
      slots: s.array(s.string()),
      description: s.string(),
      example: { ...s.any(), ...s.optional() },
      events: { ...s.array(s.string()), ...s.optional() },
    }),
    actions: s.map({
      params: s.zod(),
      description: s.string(),
    }),
  }),
}));

const badgeToneSchema = z.enum([
  'neutral',
  'primary',
  'success',
  'warning',
  'error',
]);

export const merchantAgentCatalog = defineCatalog(baciMobileUiSchema, {
  components: {
    Card: {
      props: z.object({
        title: z.string().nullable().optional(),
        subtitle: z.string().nullable().optional(),
        badge: z.string().nullable().optional(),
        badgeTone: badgeToneSchema.nullable().optional(),
      }),
      slots: ['default'],
      description:
        'Themed Baci surface card container with optional header title, subtitle, and status badge.',
    },
    Column: {
      props: z.object({
        gap: z.number().min(0).max(24).nullable().optional(),
      }),
      slots: ['default'],
      description: 'Vertical stack layout container.',
    },
    Row: {
      props: z.object({
        gap: z.number().min(0).max(24).nullable().optional(),
        justify: z.enum(['start', 'between', 'end']).nullable().optional(),
        wrap: z.boolean().nullable().optional(),
      }),
      slots: ['default'],
      description:
        'Horizontal flex row for badges, metrics, or action buttons.',
    },
    Divider: {
      props: z.object({
        margin: z.number().min(0).max(16).nullable().optional(),
      }),
      slots: [],
      description: 'Subtle horizontal divider line between sections.',
    },
    Heading: {
      props: z.object({
        text: z.string(),
        size: z.enum(['sm', 'md', 'lg']).nullable().optional(),
      }),
      slots: [],
      description: 'Bold section heading text.',
    },
    TextBlock: {
      props: z.object({
        text: z.string(),
        tone: z
          .enum(['default', 'muted', 'primary', 'success', 'warning', 'error'])
          .nullable()
          .optional(),
        bold: z.boolean().nullable().optional(),
      }),
      slots: [],
      description: 'Concise body or caption text.',
    },
    MetricTile: {
      props: z.object({
        label: z.string(),
        value: z.string(),
        sublabel: z.string().nullable().optional(),
        badge: z.string().nullable().optional(),
        tone: badgeToneSchema.nullable().optional(),
      }),
      slots: [],
      description:
        'Highlighted KPI tile showing a metric label, formatted value, and optional comparison sublabel.',
    },
    StatusBadge: {
      props: z.object({
        label: z.string(),
        tone: badgeToneSchema.nullable().optional(),
      }),
      slots: [],
      description:
        'Compact color-coded pill badge (e.g. Paid, Unpaid, Low Stock).',
    },
    KeyValueRow: {
      props: z.object({
        label: z.string(),
        value: z.string(),
        emphasize: z.boolean().nullable().optional(),
      }),
      slots: [],
      description: 'Two-column label/value detail row.',
    },
    OrderItemTile: {
      props: z.object({
        orderNumber: z.string(),
        customerName: z.string(),
        totalLabel: z.string(),
        paymentStatus: z.string(),
        shippingStatus: z.string(),
        meta: z.string().nullable().optional(),
      }),
      slots: ['default'],
      description:
        'Commerce order card showing order number, customer, formatted total, payment/shipping pills, and optional child ActionButtons.',
    },
    ProductItemTile: {
      props: z.object({
        name: z.string(),
        priceLabel: z.string(),
        stockLabel: z.string(),
        sku: z.string().nullable().optional(),
        statusTone: badgeToneSchema.nullable().optional(),
      }),
      slots: ['default'],
      description:
        'Commerce product card showing product name, price, stock status, optional SKU, and optional child ActionButtons.',
    },
    Callout: {
      props: z.object({
        title: z.string().nullable().optional(),
        message: z.string(),
        tone: z
          .enum(['info', 'success', 'warning', 'error'])
          .nullable()
          .optional(),
      }),
      slots: [],
      description: 'Highlighted insight, recommendation, or warning banner.',
    },
    ActionButton: {
      props: z.object({
        label: z.string(),
        variant: z
          .enum(['primary', 'secondary', 'warning', 'outline'])
          .nullable()
          .optional(),
      }),
      events: ['press'],
      slots: [],
      description:
        'Interactive button. Attach `on: { press: { action: "askAssistant" | "openScreen", params: ... } }`.',
    },
  },
  actions: {
    askAssistant: {
      params: z.object({
        prompt: z.string().min(1).max(300),
      }),
      description:
        'Send a follow-up prompt to Baci Assistant (e.g. inspect an order or trigger a server-verified approval proposal).',
    },
    openScreen: {
      params: z.object({
        route: agentNavigateRouteSchema,
        entityId: z.string().uuid().optional(),
      }),
      description:
        'Dismiss the assistant sheet and navigate to an allowlisted Baci mobile-admin screen.',
    },
  },
});

export type MerchantAgentCatalog = typeof merchantAgentCatalog;
