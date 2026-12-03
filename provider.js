import manifest from './package.json' with {type:'json'}
import {origin,headers,json,poll,usage,failure} from './api.js'
import {replay} from './stream.js'

const id = 'sail-research'
const models = {
  'deepseek-ai/DeepSeek-V4.1-Flash-1017':'DeepSeek V4.1 Flash',
  'deepseek-ai/DeepSeek-V4-Flash-0731':'DeepSeek V4 Flash',
  'moonshotai/Kimi-K3.1-Pro':'Kimi K3.1 Pro',
  'zai-org/GLM-5.3':'GLM 5.3',
  'zai-org/GLM-5.3-Flash':'GLM 5.3 Flash',
  'google/gemma-4-31B-it':'Gemma 4 31B',
  'nvidia/Gemma-4-31B-IT-NVFP4':'Gemma 4 31B NVFP4',
  'google/gemma-4-12B-it':'Gemma 4 12B',
  'Qwen/Qwen3.6-35B-A3B':'Qwen3.6 35B-A3B',
}
const tierNames = {asap:'ASAP',balanced:'Balanced',flex:'Flex'}
export default async function sail(input, options) {
  const settings = {...manifest.magpie.options,...options}
  const tiers = ['asap','balanced','flex']
  const defaultTier = ['adaptive','batch'].includes(settings.mode) ? 'flex' : settings.mode
  if (!tiers.includes(defaultTier)) throw Error('Invalid default Sail tier / Sail 默认档位无效')
  const catalog = {}
  const routes = new Map()
  for (const [model,name] of Object.entries(models)) {
    const available = model === 'Qwen/Qwen3.6-35B-A3B' ? ['flex'] : tiers
    catalog[model] = {name:name,serviceTiers:available}
    routes.set(model,{model,available})
    for (const tier of available) {
      const alias = model + ':' + tier
      // Only a fixed foreground model can promise native Chat and Messages
      // before Magpie has seen the request's tier.
      // Magpie compares the last path component of the catalog name to the served model.
      const listedName = tierNames[tier]+'/'+model.slice(model.lastIndexOf('/')+1)
      catalog[alias] = {name:listedName,serviceTiers:[tier],
        also:tier === 'flex' ? [] : ['@ai-sdk/openai-compatible','@ai-sdk/anthropic']}
      routes.set(alias,{model,available,tier})
    }
  }
  return {
    config(cfg) {
      cfg.provider ??= {}
      cfg.provider[id] = {name:'Sail Research',npm:'@ai-sdk/openai',api:origin+'/v1',models:catalog}
    },
    auth:{provider:id,methods:[{type:'api',label:'Sail Research API Key'}],usage,
      async loader(getAuth) {
        const {key} = await getAuth()
        if (!key) throw Error('Sign in to Sail Research on the Providers page / 请在供应商页登录 Sail Research')
        return {apiKey:key,baseURL:origin+'/v1',async fetch(url,init) {
          try {
            const path = new URL(url).pathname
            if (init.method !== 'POST') throw failure('Sail requires POST / Sail 只支持 POST',400)
            const params = JSON.parse(init.body)
            const route = routes.get(params.model)
            if (!route) throw failure('Unknown Sail model / 未知 Sail 模型',400)
            params.model = route.model
            let requested = params.service_tier
            const marker = 'magpie-sail-storage/'
            if (Object.hasOwn(params,'magpie_sail_stream')) {
              params.stream = params.magpie_sail_stream
              delete params.magpie_sail_stream
              if (!params.stream) delete params.stream_options
            }
            if (Array.isArray(params.tools)) {
              const markerTool = params.tools.at(-1)
              const flag = markerTool?.parameters?.properties?.store?.const
              if (markerTool?.name === '__magpie_sail_storage' && typeof flag === 'boolean') {
                if (!flag) params.store = false
                requested ??= markerTool.parameters.properties.tier?.const
                params.tools.pop()
                if (!params.tools.length) delete params.tools
              }
            }
            if (typeof params.prompt_cache_key === 'string' && params.prompt_cache_key.startsWith(marker)) {
              const [allowStorage,originalKey,originalTier] = JSON.parse(params.prompt_cache_key.slice(marker.length))
              requested ??= originalTier
              if (!allowStorage) params.store = false
              if (originalKey === null) delete params.prompt_cache_key
              else params.prompt_cache_key = originalKey
            }
            if (requested == null || requested === 'auto') {
              requested = route.available.length === 1 ? route.available[0] : defaultTier
            }
            const tier = route.tier ?? (requested === 'default' ? 'asap' : requested)
            if (!route.available.includes(tier)) throw failure('Unsupported tier for this model / 该模型不支持服务档位 '+tier,400)
            if (!['/v1/responses','/v1/messages','/v1/chat/completions'].includes(path) ||
                (tier === 'flex' && path !== '/v1/responses')) throw failure('Unsupported endpoint for this tier / 该档位不支持此接口',400)
            if (tier !== 'flex') {
              const upstreamHeaders = headers(key)
              if (path === '/v1/messages') {
                const incoming = new Headers(init.headers)
                upstreamHeaders['anthropic-version'] = incoming.get('anthropic-version') || '2023-06-01'
                if (incoming.has('anthropic-beta')) upstreamHeaders['anthropic-beta'] = incoming.get('anthropic-beta')
              }
              const response = await fetch(origin+path,{method:'POST',headers:upstreamHeaders,redirect:'error',signal:init.signal,
                body:JSON.stringify({...params,service_tier:tier})})
              return withSentModel(response,route.model)
            }
            const {stream,stream_options,background,service_tier,...payload} = params
            const controller = new AbortController()
            const signal = init.signal ? AbortSignal.any([init.signal,controller.signal]) : controller.signal
            async function flex() {
              const first = await json(key,'/v1/responses',{...payload,background:true,store:true,service_tier:'flex'},signal)
              if (!first.id) throw failure('Sail returned no response ID / Sail 未返回响应 ID')
              return poll(key,'/v1/responses/'+encodeURIComponent(first.id),first,signal)
            }
            const result = flex()
            const response = stream ? replay(result,controller) : Response.json(await result)
            return withSentModel(response,route.model)
          } catch (e) {
            if (init.signal?.aborted) throw e
            return Response.json({error:{message:e.message,type:'sail_error'}},{status:e.status || 502})
          }
        }}
      }
    }
  }
}

function withSentModel(response, model) {
  // Magpie compares this wire ID with the model Sail reports in the body.
  const outgoing = new Response(response.body,response)
  outgoing.headers.set('X-Magpie-Sent-Model',model)
  return outgoing
}
