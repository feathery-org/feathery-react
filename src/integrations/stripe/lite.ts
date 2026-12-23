import { useState } from 'react';
import { fieldValues, initState } from '../../utils/init';

const FEATHERY_CART = 'feathery.cart';

function getCartSelections(): Record<string, number> {
  return (
    (fieldValues[FEATHERY_CART] as Record<string, number>) ??
    ({} as Record<string, number>)
  );
}

export function isProductInPurchaseSelections(productId: string) {
  const cartSelections = getCartSelections();
  return cartSelections[productId] && cartSelections[productId] > 0;
}

export function getLiveOrTestProduct(
  productId: string,
  stripeConfig: any
): string {
  const liveProductsPriceCache =
    stripeConfig?.metadata?.live?.product_price_cache ?? {};
  const testProductsPriceCache =
    stripeConfig?.metadata?.test?.product_price_cache ?? {};
  const allProductsPriceCache = {
    ...liveProductsPriceCache,
    ...testProductsPriceCache
  };
  const product = allProductsPriceCache[productId];
  if (product) {
    const { name } = product;
    const targetCache = !initState?.isTestEnv
      ? liveProductsPriceCache
      : testProductsPriceCache;
    const products = Object.values(targetCache).filter(
      (p: any) => p.name === name
    ) as any[];
    if (products.length === 1) return products[0].id;
  }
  return productId;
}

export function usePayments(): [
  (key: string) => any,
  (key: string, cardElement: any) => void
] {
  const [cardElementMappings, setCardElementMappings] = useState<
    Record<string, any>
  >({});

  const setCardElement = (key: string, cardElement: any) => {
    setCardElementMappings((prev) => ({
      ...prev,
      [key]: cardElement
    }));
  };

  const getCardElement = (key: string) => cardElementMappings[key];

  return [getCardElement, setCardElement];
}
