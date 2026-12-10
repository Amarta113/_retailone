export type User = {
  id: string;
  email: string;
  role: "customer" | "seller";
};

export type Store = {
  id: string;
  slug: string;
  name: string;
  description: string;
  ownerId: string;
};

export type Product = {
  id?: string;
  productId: string;
  name: string;
  brand: string;
  category: string;
  subcategory: string;
  packSize: string;
  pricePkr: number;
  discountPercent: number;
  salePricePkr: number;
  aisle: string;
  countryOfOrigin: string;
  halal: boolean;
  vegetarian: boolean;
  shelfLifeDays: number;
  storage: string;
  ingredients: string;
  stockStatus: "In Stock" | "Low Stock" | "Out of Stock";
  stockQty: number;
  description: string;
  tags: string;
};

export type SourceCard =
  | {
      type: "product";
      id: string;
      title: string;
      updatedAt: string | null;
      pricePkr: number;
      salePricePkr: number;
      stockStatus: string;
      stockQty: number;
    }
  | {
      type: "policy";
      id: string;
      title: string;
      version: number;
      updatedAt: string | null;
    };

export type RetrievalToolName =
  | "search_products"
  | "get_product_availability"
  | "search_store_knowledge";

export type VoiceLanguageChoice = "english" | "urdu" | "roman-urdu";

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch("/api/v1" + path, {
    ...init,
    credentials: "same-origin",
    headers: {
      ...(init.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...init.headers,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data as T;
}

export function price(value: number) {
  return new Intl.NumberFormat("en-PK", {
    style: "currency",
    currency: "PKR",
    maximumFractionDigits: 0,
  }).format(value);
}
