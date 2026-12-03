const q = selector => document.querySelector(selector)
const mode = q('#mode')
async function load() {
  await magpie.ready
  const options = await magpie.options.get() || {}
  mode.value = ['asap','balanced'].includes(options.mode) ? options.mode : 'flex'
  q('button').disabled = false
}
q('form').onsubmit = async event => {
  event.preventDefault()
  q('button').disabled = true
  try {
    await magpie.options.set({mode:mode.value})
    q('output').textContent = '已保存'
  } catch (e) { q('output').textContent = e.message }
  finally { q('button').disabled = false }
}
load().catch(e=>{ q('output').textContent = e.message })
