import test from 'node:test'
import assert from 'node:assert/strict'
import { agentLimits, runStoreAgent } from '../lib/agent.js'

const context = {
  db: { collection: () => ({}) },
  store: { _id: 'store-a', name: 'Example Store' },
  user: { _id: 'user-a' },
}

function toolCall(name, args, id = 'call-1') {
  return {
    choices: [{ message: { content: null, tool_calls: [{
      id, type: 'function', function: { name, arguments: JSON.stringify(args) },
    }] } }],
  }
}

test('product questions search then fetch fresh availability and show the SKU source', async () => {
  const requests = []
  const tokens = []
  const tools = []
  const sourceEvents = []
  const responses = [
    toolCall('search_products', { query: "Olper's milk" }),
  ]
  const answer = await runStoreAgent({
    ...context,
    question: "Do you have Olper's milk and what's the price?",
    complete: async (request) => { requests.push(request); return responses.shift() },
    stream: async (request, onToken, options) => {
      requests.push(request)
      assert.equal(options.maxBytes, 4096)
      onToken('Olper\'s milk is PKR 306.')
      return 'Olper\'s milk is PKR 306.'
    },
    makeTools: () => ({
      search_products: async () => ({ status: 'found', products: [{ productId: 'SKU0001', name: "Olper's Milk" }] }),
      get_product_availability: async () => ({
        status: 'found', product: {
          productId: 'SKU0001', name: "Olper's Milk", pricePkr: 340,
          salePricePkr: 306, stockStatus: 'In Stock', stockQty: 165,
          updatedAt: new Date('2026-10-20T00:00:00Z'),
        },
      }),
    }),
    onToken: (token) => tokens.push(token),
    onTool: (tool) => tools.push(tool.name),
    onSources: (sources) => sourceEvents.push(sources),
  })
  assert.deepEqual(tools, ['search_products', 'get_product_availability'])
  assert.equal(requests[0].tool_choice.function.name, 'search_products')
  assert.match(requests[0].messages[0].content, /Never offer to add items to an order/)
  assert.equal(requests[1].tool_choice, 'none')
  assert.ok(requests.every((request) => request.tools.length === 3))
  assert.match(JSON.stringify(requests[1].messages), /SKU0001/)
  assert.ok(requests[1].messages.some((message) => message.tool_calls?.some((call) =>
    call.function.name === 'get_product_availability')))
  assert.deepEqual(tokens, ["Olper's milk is PKR 306."])
  assert.equal(answer.sources[0].id, 'SKU0001')
  assert.equal(answer.sources[0].salePricePkr, 306)
  assert.equal(sourceEvents[0][0].updatedAt.toISOString(), '2026-10-20T00:00:00.000Z')
})

test('no-match answers use the selected English, Urdu, or Roman Urdu script without model generation', async () => {
  for (const languageChoice of ['english', 'urdu', 'roman-urdu']) {
    const sources = []
    const result = await runStoreAgent({
      ...context,
      question: 'Do you have an unobtainium xylophone?',
      languageChoice,
      history: [{ role: 'user', content: 'Earlier question' }],
      complete: async (request) => {
        assert.match(request.messages[0].content, /Answer language is/)
        assert.equal(request.messages.some((item) => String(item.content).includes('Answer the next question')), false)
        return toolCall('search_products', { query: 'unobtainium xylophone' })
      },
      stream: async () => { throw new Error('No-match answer must not call the model again') },
      makeTools: () => ({ search_products: async () => ({ status: 'no_match', products: [] }) }),
      onSources: (cards) => sources.push(...cards),
    })
    assert.deepEqual(result.calledTools, ['search_products'])
    assert.deepEqual(sources, [])
    if (languageChoice === 'urdu') assert.match(result.answer, /[\u0600-\u06FF]/)
    else assert.doesNotMatch(result.answer, /[\u0600-\u06FF]/)
    if (languageChoice === 'english') assert.match(result.answer, /couldn't find/)
    if (languageChoice === 'roman-urdu') assert.match(result.answer, /Mujhe/)
  }
  await assert.rejects(runStoreAgent({ ...context, question: 'Milk?', languageChoice: 'hindi' }),
    /Choose English, Urdu, or Roman Urdu/)
})

test('a broad product answer verifies three IDs in one call and gives each a card', async () => {
  const candidates = [
    { productId: 'SKU0001', name: 'Olper Milk', brand: 'Olper' },
    { productId: 'SKU0002', name: 'Nestle Milk', brand: 'Nestle' },
    { productId: 'SKU0003', name: 'Haleeb Milk', brand: 'Haleeb' },
    { productId: 'SKU0004', name: 'Dayfresh Milk', brand: 'Dayfresh' },
  ]
  const productFacts = candidates.slice(0, 3).map((product) => ({
    productId: product.productId, name: product.name, pricePkr: 300, salePricePkr: 290,
    stockStatus: 'In Stock', stockQty: 10, updatedAt: new Date('2026-10-23T00:00:00Z'),
  }))
  const called = []
  const tokens = []
  const result = await runStoreAgent({
    ...context,
    question: 'What milk do you have?',
    complete: async (request) => {
      const name = request.tool_choice.function.name
      return toolCall(name, name === 'search_products' ? { query: 'milk' } : { productIds: ['SKU0001'] }, name)
    },
    stream: async (request, onToken) => {
      const searchEvidence = request.messages.filter((item) => item.role === 'tool')
        .map((item) => JSON.parse(item.content)).find((item) => Array.isArray(item.products) && item.products[0]?.brand)
      assert.deepEqual(searchEvidence.products.map((item) => item.productId), ['SKU0001', 'SKU0002', 'SKU0003'])
      onToken('Olper Milk, Nestle Milk, and Haleeb Milk are available. Tell me a brand to narrow it down.')
      return 'Olper Milk, Nestle Milk, and Haleeb Milk are available. Tell me a brand to narrow it down.'
    },
    makeTools: () => ({
      search_products: async () => ({ status: 'found', products: candidates }),
      get_product_availability: async (args) => {
        called.push(args.productIds)
        return { status: 'found', products: productFacts }
      },
    }),
    onToken: (token) => tokens.push(token),
  })
  assert.deepEqual(called, [['SKU0001', 'SKU0002', 'SKU0003']])
  assert.deepEqual(result.calledTools, ['search_products', 'get_product_availability'])
  assert.deepEqual(result.sources.map((item) => item.id), ['SKU0001', 'SKU0002', 'SKU0003'])
  assert.match(result.answer, /narrow it down/)
  assert.equal(result.answer.match(/narrow it down/g).length, 1)
  assert.ok(tokens.join('').includes('Olper Milk, Nestle Milk, and Haleeb Milk'))
})

test('the agent removes an unverified product name from a generated list answer', async () => {
  const candidates = [
    { productId: 'A', name: 'Olper Milk', brand: 'Olper' },
    { productId: 'B', name: 'Nestle Milk', brand: 'Nestle' },
    { productId: 'C', name: 'Haleeb Milk', brand: 'Haleeb' },
    { productId: 'D', name: 'Dayfresh Milk', brand: 'Dayfresh' },
  ]
  const result = await runStoreAgent({
    ...context,
    question: 'What milk do you have?',
    complete: async (request) => toolCall(request.tool_choice.function.name,
      request.tool_choice.function.name === 'search_products' ? { query: 'milk' } : { productIds: ['A'] }),
    stream: async (_request, onToken) => {
      onToken('We also have Dayfresh Milk.')
      return 'We also have Dayfresh Milk.'
    },
    makeTools: () => ({
      search_products: async () => ({ status: 'found', products: candidates }),
      get_product_availability: async () => ({ status: 'found', products: candidates.slice(0, 3).map((product) => ({
        productId: product.productId, name: product.name, salePricePkr: 300,
        stockStatus: 'In Stock', stockQty: 5,
      })) }),
    }),
  })
  assert.doesNotMatch(result.answer, /Dayfresh/)
  assert.deepEqual(result.sources.map((item) => item.id), ['A', 'B', 'C'])
})

test('a mixed product and return question fits batched availability plus policy lookup', async () => {
  const names = ['Olper Milk', 'Nestle Milk']
  let modelRounds = 0
  const result = await runStoreAgent({
    ...context,
    question: 'Do you have milk and can I return it?',
    complete: async (request) => {
      modelRounds += 1
      const name = request.tool_choice.function.name
      const args = name === 'search_products' ? { query: 'milk' }
        : name === 'get_product_availability' ? { productIds: ['SKU0001'] }
          : { query: 'milk return policy' }
      const response = toolCall(name, args)
      const count = name === 'search_products' ? 2 : name === 'get_product_availability' ? 9 : 1
      response.choices[0].message.tool_calls = Array.from({ length: count }, (_, index) => ({
        id: 'call-' + name + '-' + index,
        type: 'function',
        function: { name, arguments: JSON.stringify(args) },
      }))
      return response
    },
    stream: async () => { throw new Error('Missing policy should produce a grounded fixed answer') },
    makeTools: () => ({
      search_products: async () => ({ status: 'found', products: names.map((name, index) => ({
        productId: 'SKU000' + (index + 1), name, brand: name.split(' ')[0],
      })) }),
      get_product_availability: async () => ({ status: 'found', products: names.map((name, index) => ({
        productId: 'SKU000' + (index + 1), name, salePricePkr: 300,
        stockStatus: 'In Stock', stockQty: 5,
      })) }),
      search_store_knowledge: async () => ({ status: 'no_evidence', documents: [] }),
    }),
  })
  assert.deepEqual(result.calledTools, ['search_products', 'get_product_availability', 'search_store_knowledge'])
  assert.equal(modelRounds, 1)
  assert.deepEqual(result.sources.map((item) => item.id), ['SKU0001', 'SKU0002'])
  assert.match(result.answer, /don't know this store's policy/)
})

test('a published return policy becomes a versioned policy source', async () => {
  const policies = []
  const result = await runStoreAgent({
    ...context,
    question: 'Can I return frozen chicken nuggets?',
    complete: async (request) => {
      assert.equal(request.tool_choice.function.name, 'search_store_knowledge')
      return toolCall('search_store_knowledge', { query: 'frozen chicken nuggets return policy' })
    },
    stream: async (request, onToken) => {
      assert.equal(request.tool_choice, 'none')
      onToken('Frozen items cannot be returned.')
      return 'Frozen items cannot be returned.'
    },
    makeTools: () => ({
      search_store_knowledge: async () => ({ status: 'found', documents: [{
        sourceId: 'policy-1', title: 'Return Policy', version: 2, chunkIndex: 0,
        text: 'Frozen food cannot be returned after purchase.',
        updatedAt: new Date('2026-10-21T00:00:00Z'),
      }] }),
    }),
    onSources: (sources) => policies.push(...sources),
  })
  assert.equal(result.calledTools[0], 'search_store_knowledge')
  assert.deepEqual(policies.map(({ type, title, version }) => ({ type, title, version })), [
    { type: 'policy', title: 'Return Policy', version: 2 },
  ])
})

test('a delivery question with unrelated return text says it does not know', async () => {
  let streamed = false
  const sources = []
  const result = await runStoreAgent({
    ...context,
    question: 'Do you offer home delivery?',
    complete: async () => toolCall('search_store_knowledge', { query: 'home delivery' }),
    stream: async () => { streamed = true; return 'We offer delivery.' },
    makeTools: () => ({
      search_store_knowledge: async () => ({ status: 'found', documents: [{
        sourceId: 'return-1', title: 'Return Policy', version: 1,
        text: 'Returns are accepted within seven days for unopened items.',
      }] }),
    }),
    onSources: (items) => sources.push(...items),
  })
  assert.equal(streamed, false)
  assert.match(result.answer, /I don't know/)
  assert.deepEqual(sources, [])
})

test('tool arguments and results stay bounded; failed verification never creates a policy answer', async () => {
  assert.deepEqual(agentLimits, {
    maxToolCalls: 4, timeoutMs: 60000, maxAnswerBytes: 4096,
    maxToolResultBytes: 8192, maxAnswerTokens: 350,
  })
  const requests = []
  let calls = 0
  await assert.rejects(runStoreAgent({
    ...context,
    question: 'What is the return policy?',
    complete: async (request) => {
      requests.push(request)
      calls += 1
      return toolCall('search_store_knowledge', { query: 'returns', storeId: 'other-store' }, 'bad-' + calls)
    },
    stream: async () => { throw new Error('Should not generate an answer from failed lookups') },
    makeTools: () => ({
      search_store_knowledge: async (args) => {
        if (args.storeId) throw Object.assign(new Error('Invalid query tool arguments'), { status: 400 })
      },
    }),
  }), /could not verify/i)
  assert.equal(calls, 4)
  assert.ok(requests.every((request) => request.tools.length === 3))
})

test('an expired agent deadline does not start another provider request', async () => {
  const originalTimeout = AbortSignal.timeout
  let requested = false
  AbortSignal.timeout = () => AbortSignal.abort()
  try {
    await assert.rejects(runStoreAgent({
      ...context,
      question: 'Do you have milk?',
      complete: async () => { requested = true; throw new Error('Unexpected provider request') },
    }), /took too long/)
    assert.equal(requested, false)
  } finally {
    AbortSignal.timeout = originalTimeout
  }
})
