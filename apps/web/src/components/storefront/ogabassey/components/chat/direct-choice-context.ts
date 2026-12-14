'use client';
import { createContext } from 'react';
import type { ChatMessage } from './types';
export const DirectChoiceContext = createContext<
  ((choice: NonNullable<ChatMessage['directChoice']>) => void) | null
>(null);
