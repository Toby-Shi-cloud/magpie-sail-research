import {createHash,randomUUID} from 'node:crypto'
import {failure,json,poll} from './api.js'

const maxBytes = 256 * 1024 * 1024
const envelopeBytes = Buffer.byteLength(JSON.stringify({endpoint:'/v1/responses',requests:[]}))
const threshold = 10

export function adaptiveQueue({size,waitMs}) {
  const groups = new Map()
  // Keep only arrival times and an account fingerprint after a batch drains.
  const traffic = new Map()
  function useBatch(account) {
    const now = performance.now()
    let state = traffic.get(account)
    if (!state) {
      state = {batch:false,arrivals:[]}
      traffic.set(account,state)
    }
    if (state.batch) return true
    state.arrivals = state.arrivals.filter(t => now - t < waitMs)
    state.arrivals.push(now)
    if (state.arrivals.length > threshold) {
      state.batch = true
      state.arrivals = []
    }
    return state.batch
  }
  function detach(group) {
    clearTimeout(group.timer)
    groups.delete(group.key)
  }
  async function flush(group) {
    detach(group)
    const rows = [...group.rows]
    if (rows.length < threshold) traffic.delete(group.account)
    const controller = new AbortController()
    function stopIfEmpty() {
      if (rows.every(row => row.signal?.aborted)) controller.abort()
    }
    for (const row of rows) {
      row.signal?.removeEventListener('abort',row.drop)
      row.signal?.addEventListener('abort',stopIfEmpty,{once:true})
    }
    try {
      const job = await json(group.key,'/v1/batches',{endpoint:'/v1/responses',requests:rows.map(r=>r.request)},controller.signal)
      if (!job.id) throw failure('Sail 未返回批次 ID')
      const path = '/v1/batches/' + encodeURIComponent(job.id)
      const pending = new Map(rows.map(row => [row.request.custom_id,row]))
      async function deliver(snapshot, final) {
        const items = new Map((snapshot.results || []).map(item=>[item.custom_id,item]))
        const ids = final ? [...pending.keys()] : Object.entries(snapshot.request_status || {})
          .filter(([id,info]) => pending.has(id) && info?.status === 'COMPLETED').map(([id])=>id)
        const remaining = ids.values()
        async function read() {
          for (const id of remaining) {
            const row = pending.get(id)
            try {
              row.signal?.throwIfAborted()
              const item = items.get(id)
              if (item?.error) throw failure(item.error)
              let body = item?.response?.body
              if (!item && (!final || snapshot.results == null)) {
                try { body = await json(group.key,path+'/'+id,undefined,row.signal) }
                catch (e) {
                  // The item may only become readable on a later poll.
                  if (!final && !row.signal?.aborted) continue
                  throw e
                }
              }
              if (!['completed','incomplete'].includes(body?.status)) throw failure(body?.error || '批次缺少有效结果 '+id)
              row.resolve(body)
            } catch (e) { row.reject(e) }
            pending.delete(id)
          }
        }
        await Promise.all(Array.from({length:Math.min(8,ids.length)},read))
      }
      const result = await poll(group.key,path,{status:'in_progress',...job},controller.signal,snapshot=>deliver(snapshot,false))
      await deliver(result,true)
    } catch (e) { for (const row of rows) row.reject(e) }
    finally { for (const row of rows) row.signal?.removeEventListener('abort',stopIfEmpty) }
  }
  return function dispatch(key,params,signal,flex) {
    return new Promise((resolve,reject)=>{
      signal?.throwIfAborted()
      const account = createHash('sha256').update(key).digest('hex')
      if (!useBatch(account)) { resolve(flex()); return }
      const request = {custom_id:randomUUID(),params}
      const bytes = Buffer.byteLength(JSON.stringify(request)) + 1
      if (bytes + envelopeBytes > maxBytes) throw failure('单条请求超过 Sail 批次大小限制',413)
      let group = groups.get(key)
      if (group && group.bytes + bytes > maxBytes) {
        void flush(group)
        group = undefined
        // A short byte-limited batch returns this account to Flex immediately.
        if (!traffic.has(account)) {
          useBatch(account)
          resolve(flex())
          return
        }
      }
      if (!group) {
        group = {key,account,rows:new Set(),bytes:envelopeBytes}
        groups.set(key,group)
        group.timer = setTimeout(()=>flush(group),waitMs)
      }
      const row = {request,resolve,reject,signal,drop() {
        group.rows.delete(row)
        group.bytes -= bytes
        if (!group.rows.size) detach(group)
        reject(signal.reason)
      }}
      group.rows.add(row)
      group.bytes += bytes
      signal?.addEventListener('abort',row.drop,{once:true})
      if (group.rows.size >= size) void flush(group)
    })
  }
}
