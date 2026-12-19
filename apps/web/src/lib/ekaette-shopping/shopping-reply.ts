import type { FastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import type { serviceGuidance } from './service-guidance';

export type ShoppingReply = {
  showWriter?: boolean;
  service?: keyof typeof serviceGuidance;
  reply: FastCatalogReply;
  state?: ShoppingState;
  checkpoint?: string;
};
