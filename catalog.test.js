import test from 'node:test'
import assert from 'node:assert/strict'
import sail from './provider.js'
import {catalog,listModels} from './catalog.js'

const id = 'deepseek-ai/DeepSeek-V4.1-Flash-1214'
const rate = {input:0.05,cached_input:0,output:0.15}
const auth = {key:'test'}
const model = {id:'vendor/new',service_tiers:['flex'],pricing_usd_per_million_tokens:{flex:rate}}

test('offline snapshot preserves zero prices and tier aliases',()=>{
  const models = catalog('asap')
  assert.equal(Object.keys(models).length,46)
  assert.equal(models[id+':flex'].cost.cache.read,0)
  assert.equal(models[id].cost.input,0.09)
  assert.equal(models['zai-org/GLM-5.3-Flash:flex'].cost.output,0.5)
  assert.equal(models['Qwen/Qwen3.6-35B-A3B:asap'],undefined)
})

test('live API refresh updates existing loader, rejects unsupported tiers',async t=>{
  const plugin = await sail({}, {mode:'asap'})
  const loader = await plugin.auth.loader(async()=>auth)
  const mock = t.mock.method(globalThis,'fetch',async()=>Response.json({data:[model]}))
  const entries = await plugin.provider.models({}, {auth})
  assert.deepEqual(Object.keys(entries),['vendor/new','vendor/new:flex'])
  assert.equal(mock.mock.callCount(),1)
  mock.mock.mockImplementation(async(url,opts)=>{
    const body = JSON.parse(opts.body)
    assert.equal(body.model,'vendor/new')
    assert.equal(body.service_tier,'flex')
    assert.equal(body.background,true)
    return Response.json({id:'done',status:'completed'})
  })
  const send = model=>loader.fetch('https://api.sailresearch.com/v1/responses',{method:'POST',body:JSON.stringify({model})})
  assert.equal((await send(model.id)).status,200)
  assert.equal((await send(model.id+':asap')).status,400)
  assert.equal(mock.mock.callCount(),2)
})

test('missing price uses public table without credentials',async t=>{
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url.endsWith('/models')) return Response.json({data:[{...model,pricing_usd_per_million_tokens:{}}]})
    assert.equal(opts.headers,undefined)
    assert.equal(opts.redirect,'error')
    return new Response('<tr><td>`vendor/new`</td><td>Flex</td><td>0.05</td><td>0</td><td>0.15</td></tr>')
  })
  assert.equal((await listModels('test'))[model.id].flex.cache.read,0)
})

test('failed or empty refresh asks Magpie to keep the previous list',async t=>{
  const plugin = await sail()
  const mock = t.mock.method(globalThis,'fetch',async()=>Response.json({data:[]}))
  for (const status of [200,503]) {
    mock.mock.mockImplementation(async()=>Response.json({data:[]},{status}))
    const entries = await plugin.provider.models({}, {auth})
    assert.equal(entries[Symbol.for('magpie.fellBack')],true)
    assert.ok(entries[id])
  }
})
