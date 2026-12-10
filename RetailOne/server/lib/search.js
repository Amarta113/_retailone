import { embed } from './embeddings.js'
import { englishSearchTerms } from './ai.js'
import { getDb } from './db.js'

const minimumVectorOnlyScore = 0.9

function tokens(value) {
  return String(value || '').toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || []
}

function lexicalScore(product, terms) {
  const fields = [
    [product.name, 5],
    [product.brand, 3],
    [product.category, 3],
    [product.subcategory, 3],
    [product.tags, 2],
    [product.description, 1],
    [product.ingredients, 1],
    [product.aisle, 1],
  ]
  let score = 0
  for (const term of terms) {
    if (term.length < 2) continue
    for (const [value, weight] of fields) {
      if (String(value || '').toLowerCase().includes(term)) score += weight
    }
  }
  return score
}

export async function searchProductCandidates(db, storeId, question, {
  embedFn = embed,
  expandTermsFn = englishSearchTerms,
  limit = 6,
} = {}) {
  const collection = db.collection('products')
  const products = await collection.find({ storeId }).limit(5000).toArray()
  if (!products.length) return []

  const query = String(question || '').trim()
  const terms = tokens(query)
  const scores = new Map()
  for (const product of products) {
    const exactId = String(product.productId || '').toLowerCase() === query.toLowerCase()
    const keywordScore = lexicalScore(product, terms) + (exactId ? 50 : 0)
    if (keywordScore > 0) {
      scores.set(product.productId, {
        product,
        score: keywordScore,
        keywordScore,
        vectorScore: 0,
        matchedBy: 'keyword',
      })
    }
  }

  if (products.some((product) => product.embeddingStatus === 'ready')) {
    try {
      const queryVector = await embedFn(query, 'query')
      const vectorResults = await collection.aggregate([
        {
          $vectorSearch: {
            index: 'product_vector',
            path: 'embedding',
            queryVector,
            numCandidates: 80,
            limit: 12,
            filter: { storeId },
          },
        },
        { $addFields: { vectorScore: { $meta: 'vectorSearchScore' } } },
      ]).toArray()
      for (const product of vectorResults) {
        if (product.storeId !== storeId) continue
        const vectorScore = Number(product.vectorScore)
        if (!Number.isFinite(vectorScore)) continue
        const existing = scores.get(product.productId)
        if (!existing && vectorScore < minimumVectorOnlyScore) continue
        const keywordScore = existing?.keywordScore || 0
        scores.set(product.productId, {
          product,
          score: keywordScore + vectorScore * 8,
          keywordScore,
          vectorScore,
          matchedBy: existing ? 'keyword+vector' : 'vector',
        })
      }
    } catch (error) {
      console.error('Product vector search unavailable:', String(error?.name || 'Error'))
    }
  }

  if (!scores.size) {
    try {
      const expanded = tokens(await expandTermsFn(query))
      for (const product of products) {
        const keywordScore = lexicalScore(product, expanded)
        if (!keywordScore) continue
        scores.set(product.productId, {
          product,
          score: keywordScore,
          keywordScore,
          vectorScore: 0,
          matchedBy: 'expanded-keyword',
        })
      }
    } catch (error) {
      console.error('Product search expansion unavailable:', String(error?.name || 'Error'))
    }
  }

  return [...scores.values()]
    .sort((left, right) => right.score - left.score)
    .slice(0, Math.max(1, Math.min(limit, 20)))
}

export async function searchProducts(storeId, question) {
  const db = await getDb()
  return (await searchProductCandidates(db, storeId, question)).map((entry) => entry.product)
}

export function rankLocalProducts(products, question) {
  const terms = tokens(question)
  const aliases = new Map([
    ['doodh', 'milk'],
    ['tel', 'oil'],
    ['atta', 'flour'],
    ['cheeni', 'sugar'],
    ['anday', 'egg'],
  ])
  for (const term of [...terms]) {
    if (aliases.has(term)) terms.push(aliases.get(term))
  }
  return products.map((product) => ({ product, score: lexicalScore(product, terms) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((entry) => entry.product)
}
