import {origin,headers} from './api.js'
import snapshot from './snapshot.json' with {type:'json'}

const tiers = {asap:'ASAP',balanced:'Balanced',flex:'Flex'}
const validID = /^[\w.-]+\/[\w.-]+$/
function cost(input,cached,output) {
  if (![input,cached,output].every(n => Number.isFinite(n) && n >= 0)) return
  return {input,output,cache:{read:cached}}
}

// Sail's Markdown pricing page contains HTML tables with a spanning model cell.
export function readPrices(text) {
  const prices = new Map()
  let id
  for (const [,row] of text.split('## Sailbox')[0].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),m=>m[1].trim())
    if (cells.length !== 4) {
      id = cells.length === 5 && cells.shift().match(/`([\w.-]+\/[\w.-]+)`/)?.[1]
    }
    if (!id) continue
    const label = cells.shift()
    const tier = label === 'Default (ASAP)' ? 'asap' : label.toLowerCase()
    if (!Object.hasOwn(tiers,tier) || !cells.every(v=>/^\d+(\.\d+)?$/.test(v))) continue
    prices.set(id+':'+tier,cost(...cells.map(Number)))
  }
  return prices
}

export async function listModels(key,signal) {
  const opts = {signal,redirect:'error'}
  const response = await fetch(origin+'/v1/models',{...opts,headers:headers(key)})
  if (!response.ok) throw Error('Sail models HTTP '+response.status)
  const {data} = await response.json()
  if (!Array.isArray(data) || !data.length) throw Error('Empty Sail model list')
  const models = {}
  let published
  for (const {id,service_tiers,pricing_usd_per_million_tokens:rates} of data) {
    if (typeof id !== 'string' || !validID.test(id) || !Array.isArray(service_tiers)) throw Error('Invalid Sail model')
    const prices = {}
    for (const tier of Object.keys(tiers)) {
      if (!service_tiers.includes(tier)) continue
      const rate = rates?.[tier]
      let price = cost(rate?.input,rate?.cached_input,rate?.output)
      if (!price) {
        if (!published) {
          const page = await fetch('https://docs.sailresearch.com/pricing.md',opts)
          if (!page.ok) throw Error('Sail pricing HTTP '+page.status)
          published = readPrices(await page.text())
        }
        price = published.get(id+':'+tier)
        if (!price) throw Error('Missing Sail price for '+id+':'+tier)
      }
      prices[tier] = price
    }
    if (!Object.keys(prices).length) throw Error('Missing Sail tiers for '+id)
    models[id] = prices
  }
  return models
}

export function catalog(defaultTier,models=snapshot) {
  const entries = {}
  // Keep the existing families together in Magpie's first 24 entries.
  for (const model of new Set([...Object.keys(snapshot),...Object.keys(models)])) {
    const prices = models[model]
    if (!prices) continue
    const available = Object.keys(prices)
    const name = model.split('/')[1]
    entries[model] = {name,serviceTiers:available,cost:prices[defaultTier] ?? prices[available[0]]}
    for (const tier of available) {
      entries[model+':'+tier] = {name:tiers[tier]+'/'+name,serviceTiers:[tier],cost:prices[tier],
        also:tier === 'flex' ? [] : ['@ai-sdk/openai-compatible','@ai-sdk/anthropic']}
    }
  }
  return entries
}
