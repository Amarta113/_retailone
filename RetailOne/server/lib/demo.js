import { readFileSync } from 'node:fs'
import { parseProductCsv } from './products.js'

export const demoStore = {
  _id: 'demo-store',
  slug: 'retailone-demo',
  name: 'RetailOne Demo Store',
  description: 'A sample supermarket with products from the supplied CSV.',
  ownerId: 'demo',
  createdAt: new Date(),
}

let cachedProducts

export function demoProducts() {
  if (!cachedProducts) {
    const csv = readFileSync(new URL('../../superstore_products.csv', import.meta.url))
    cachedProducts = parseProductCsv(csv).map((product) => ({
      ...product,
      _id: product.productId,
      storeId: demoStore._id,
      updatedAt: demoStore.createdAt,
    }))
  }
  return cachedProducts
}
