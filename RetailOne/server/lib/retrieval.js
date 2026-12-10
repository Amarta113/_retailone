import { HttpError } from './errors.js'
import { demoStore } from './demo.js'
import { searchProductCandidates } from './search.js'
import { searchStoreKnowledge } from './knowledge.js'

function argument(args, field, maximum) {
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
    Object.keys(args).length !== 1 || typeof args[field] !== 'string') {
    throw new HttpError(400, 'Invalid ' + field + ' tool arguments')
  }
  const value = args[field].trim()
  if (!value || value.length > maximum) {
    throw new HttpError(400, field + ' must be 1 to ' + maximum + ' characters')
  }
  return value
}

function availabilityIds(args) {
  if (args && typeof args === 'object' && !Array.isArray(args) &&
    Object.keys(args).length === 1 && typeof args.productId === 'string') {
    return { ids: [argument(args, 'productId', 40)], legacy: true }
  }
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
    Object.keys(args).length !== 1 || !Array.isArray(args.productIds) ||
    args.productIds.length < 1 || args.productIds.length > 3 ||
    args.productIds.some((id) => typeof id !== 'string')) {
    throw new HttpError(400, 'productIds must contain 1 to 3 product IDs')
  }
  const ids = args.productIds.map((id) => id.trim())
  if (ids.some((id) => !id || id.length > 40) || new Set(ids).size !== ids.length) {
    throw new HttpError(400, 'productIds must contain 1 to 3 distinct product IDs')
  }
  return { ids, legacy: false }
}

export const retrievalToolDefinitions = [
  {
    type: 'function',
    function: {
      name: 'search_products',
      description: 'Find product candidates in the authenticated store. Call get_product_availability before stating a price or stock level.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Product name, category, or shopper question' } },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_product_availability',
      description: 'Read current price, stock, and availability for 1 to 3 product IDs returned by search_products in the authenticated store.',
      parameters: {
        type: 'object',
        properties: {
          productIds: {
            type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 3,
            description: 'One to three product IDs returned by search_products',
          },
        },
        required: ['productIds'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_store_knowledge',
      description: 'Find approved public FAQ or policy evidence for the authenticated store.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Question about store policies or FAQs' } },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
]

export function createRetrievalTools({
  db, store, user,
  productSearch = searchProductCandidates,
  knowledgeSearch = searchStoreKnowledge,
}) {
  if (!db?.collection || !user?._id || !store?._id) {
    throw new HttpError(400, 'An authenticated MongoDB store context is required')
  }
  const storeId = store._id.toString()
  if (storeId === demoStore._id.toString()) {
    throw new HttpError(400, 'The read-only CSV demo does not use MongoDB retrieval tools')
  }

  return {
    async search_products(args) {
      const query = argument(args, 'query', 300)
      if (query.length < 2) throw new HttpError(400, 'query must be at least 2 characters')
      const candidates = await productSearch(db, storeId, query)
      return {
        status: candidates.length ? 'found' : 'no_match',
        multipleMatches: candidates.length > 1,
        products: candidates.map(({ product, score, matchedBy }) => ({
          productId: product.productId,
          name: product.name,
          brand: product.brand,
          category: product.category,
          subcategory: product.subcategory,
          packSize: product.packSize,
          aisle: product.aisle,
          description: product.description,
          ingredients: product.ingredients,
          halal: product.halal,
          vegetarian: product.vegetarian,
          matchedBy,
          score: Number(score.toFixed(3)),
        })),
      }
    },

    async get_product_availability(args) {
      const { ids, legacy } = availabilityIds(args)
      const records = await Promise.all(ids.map((productId) =>
        db.collection('products').findOne({ storeId, productId })))
      const products = records.filter(Boolean).map((product) => ({
          productId: product.productId,
          name: product.name,
          pricePkr: product.pricePkr,
          salePricePkr: product.salePricePkr,
          stockStatus: product.stockStatus,
          stockQty: product.stockQty,
          available: product.stockQty > 0 && product.stockStatus !== 'Out of Stock',
          updatedAt: product.updatedAt,
      }))
      const result = {
        status: products.length ? 'found' : 'no_match',
        products,
        missingProductIds: ids.filter((id) => !products.some((product) => product.productId === id)),
      }
      if (products.length === 1) result.product = products[0]
      if (legacy && !products.length) result.productId = ids[0]
      return result
    },

    async search_store_knowledge(args) {
      const query = argument(args, 'query', 300)
      if (query.length < 2) throw new HttpError(400, 'query must be at least 2 characters')
      const documents = await knowledgeSearch(db, storeId, query)
      return { status: documents.length ? 'found' : 'no_evidence', documents }
    },
  }
}
