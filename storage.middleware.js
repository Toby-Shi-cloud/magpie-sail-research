// A non-streaming Chat or Messages call would otherwise make Magpie translate
// to the plugin account's primary protocol. Restore the wire preference in fetch.
export function onProvider(body, ctx) {
  if (ctx.provider.id !== 'sail-research') return
  if (/:(asap|balanced)$/.test(ctx.provider.model)) {
    return {...body,stream:true,magpie_sail_stream:body.stream ?? false}
  }
  if (ctx.path?.split('?')[0].endsWith('/messages')) {
    // A tool schema stays structured through Magpie's Messages-to-Responses
    // conversion. The provider removes this reserved entry before submission.
    const name = '__magpie_sail_storage'
    const marker = {name,input_schema:{type:'object',properties:{store:{type:'boolean',const:body.store !== false},tier:{const:body.service_tier}}}}
    return {...body,tools:[...(body.tools || []),marker]}
  }
  return {...body,prompt_cache_key:'magpie-sail-storage/'+JSON.stringify([body.store !== false,body.prompt_cache_key ?? null,body.service_tier])}
}
