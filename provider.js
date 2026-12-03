import manifest from './package.json' with {type:'json'}
import {origin,headers,json,poll,usage,failure} from './api.js'
import {replay} from './stream.js'

const id = 'sail-research'
const models = ['deepseek-ai/DeepSeek-V4.1-Flash-1017','deepseek-ai/DeepSeek-V4-Flash-0731','moonshotai/Kimi-K3.1-Pro','zai-org/GLM-5.3','zai-org/GLM-5.3-Flash','google/gemma-4-31B-it','nvidia/Gemma-4-31B-IT-NVFP4','google/gemma-4-12B-it','Qwen/Qwen3.6-35B-A3B']
export default async function sail(input, options) {
  const settings = {...manifest.magpie.options,...options}
  const tiers = ['asap','balanced','flex']
  const defaultTier = ['adaptive','batch'].includes(settings.mode) ? 'flex' : settings.mode
  if (!tiers.includes(defaultTier)) throw Error('Sail 默认档位无效')
  const catalog = {}
  const routes = new Map()
  for (const model of models) {
    const available = model === 'Qwen/Qwen3.6-35B-A3B' ? ['flex'] : tiers
    catalog[model] = {name:model,serviceTiers:available}
    routes.set(model,{model,available})
    for (const tier of available) {
      const alias = model + ':' + tier
      // Only a fixed foreground model can promise native Chat and Messages
      // before Magpie has seen the request's tier.
      catalog[alias] = {name:model+' · '+tier,serviceTiers:[tier],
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
        if (!key) throw Error('请在供应商页登录 Sail Research')
        return {apiKey:key,baseURL:origin+'/v1',async fetch(url,init) {
          try {
            const path = new URL(url).pathname
            if (init.method !== 'POST') throw failure('Sail 只支持 POST',400)
            const params = JSON.parse(init.body)
            const route = routes.get(params.model)
            if (!route) throw failure('未知 Sail 模型',400)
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
                if (!flag) throw failure('Sail 无法接受禁止存储的请求或保留工具名',400)
                requested ??= markerTool.parameters.properties.tier?.const
                params.tools.pop()
                if (!params.tools.length) delete params.tools
                if (params.store === false) delete params.store
              }
            }
            if (typeof params.prompt_cache_key === 'string' && params.prompt_cache_key.startsWith(marker)) {
              const [allowStorage,originalKey,originalTier] = JSON.parse(params.prompt_cache_key.slice(marker.length))
              requested ??= originalTier
              if (!allowStorage) throw failure('Sail 会保存响应，无法接受显式 store=false',400)
              if (originalKey === null) delete params.prompt_cache_key
              else params.prompt_cache_key = originalKey
              if (params.store === false) delete params.store
            }
            if (params.store === false) throw failure('Sail 会保存响应，无法接受 store=false；请检查 Sail 网关中间件是否启用',400)
            if (requested == null || requested === 'auto') {
              requested = route.available.length === 1 ? route.available[0] : defaultTier
            }
            const tier = route.tier ?? (requested === 'default' ? 'asap' : requested)
            if (!route.available.includes(tier)) throw failure('该模型不支持服务档位 '+tier,400)
            if (!['/v1/responses','/v1/messages','/v1/chat/completions'].includes(path) ||
                (tier === 'flex' && path !== '/v1/responses')) throw failure('该档位不支持此接口',400)
            if (tier !== 'flex') {
              const upstreamHeaders = headers(key)
              if (path === '/v1/messages') {
                const incoming = new Headers(init.headers)
                upstreamHeaders['anthropic-version'] = incoming.get('anthropic-version') || '2023-06-01'
                if (incoming.has('anthropic-beta')) upstreamHeaders['anthropic-beta'] = incoming.get('anthropic-beta')
              }
              return await fetch(origin+path,{method:'POST',headers:upstreamHeaders,redirect:'error',signal:init.signal,
                body:JSON.stringify({...params,service_tier:tier})})
            }
            const {stream,stream_options,background,service_tier,...payload} = params
            const controller = new AbortController()
            const signal = init.signal ? AbortSignal.any([init.signal,controller.signal]) : controller.signal
            async function flex() {
              const first = await json(key,'/v1/responses',{...payload,background:true,service_tier:'flex'},signal)
              if (!first.id) throw failure('Sail 未返回响应 ID')
              return poll(key,'/v1/responses/'+encodeURIComponent(first.id),first,signal)
            }
            const result = flex()
            return stream ? replay(result,controller) : Response.json(await result)
          } catch (e) {
            if (init.signal?.aborted) throw e
            return Response.json({error:{message:e.message,type:'sail_error'}},{status:e.status || 502})
          }
        }}
      }
    }
  }
}
