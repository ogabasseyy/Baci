'use client';
import { createContext } from 'react';
import type { ChatMessage } from './types';
export type DirectCardChoice = NonNullable<ChatMessage['directChoice']> & { imageUrl?: string | null; price?:number };
export const DirectChoiceContext = createContext<
  ((choice: DirectCardChoice, started?: number) => void) | null
>(null);
