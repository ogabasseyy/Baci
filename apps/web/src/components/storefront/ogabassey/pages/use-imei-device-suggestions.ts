'use client';

import { useEffect, useState } from 'react';
import { fetchDeviceSuggestions } from './fetch-imei-device-suggestions';
import type { ProductSuggestion } from './imei-checker-types';

export function useImeiDeviceSuggestions(merchantId?: string) {
  const [deviceQuery, setDeviceQuery] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selection, setSelection] = useState<{
    merchantId: string | undefined;
    device: ProductSuggestion;
  } | null>(null);
  const [response, setResponse] = useState<{
    merchantId: string;
    query: string;
    items: ProductSuggestion[];
  } | null>(null);
  const [loading, setLoading] = useState<{
    merchantId: string;
    query: string;
  } | null>(null);
  const selectedDeviceSuggestion =
    selection?.merchantId === merchantId ? (selection?.device ?? null) : null;
  const suggestions =
    response?.merchantId === merchantId && response?.query === deviceQuery
      ? response.items
      : [];
  const searchLoading =
    loading?.merchantId === merchantId && loading?.query === deviceQuery;

  useEffect(() => {
    if (
      !merchantId ||
      deviceQuery.trim().length < 2 ||
      selectedDeviceSuggestion?.name === deviceQuery
    )
      return;
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading({ merchantId, query: deviceQuery });
      const items = await fetchDeviceSuggestions(
        deviceQuery,
        merchantId,
        controller.signal
      );
      if (!active) return;
      setResponse({ merchantId, query: deviceQuery, items: items ?? [] });
      setLoading(null);
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [deviceQuery, merchantId, selectedDeviceSuggestion?.name]);

  return {
    deviceQuery,
    selectedDeviceSuggestion,
    showSuggestions,
    suggestions,
    searchLoading,
    onQueryChange(value: string) {
      setDeviceQuery(value);
      setShowSuggestions(true);
      setSelection(null);
      setResponse(null);
      setLoading(null);
    },
    onFocus() {
      setShowSuggestions(true);
    },
    onSelectSuggestion(device: ProductSuggestion) {
      setSelection({ merchantId, device });
      setDeviceQuery(device.name);
      setShowSuggestions(false);
      setResponse(null);
      setLoading(null);
    },
  };
}
