const q = selector => document.querySelector(selector)
const mode = q('#mode')
function show() { q('fieldset').hidden = mode.value !== 'adaptive' }
mode.onchange = show
async function load() {
  await magpie.ready
  const options = await magpie.options.get() || {}
  mode.value = ['batch','flex'].includes(options.mode) ? 'adaptive' : (options.mode ?? 'asap')
  q('#size').value = options.size ?? 16
  q('#waitMs').value = options.waitMs ?? 1500
  show()
  q('button').disabled = false
}
q('form').onsubmit = async event => {
  event.preventDefault()
  q('button').disabled = true
  try {
    await magpie.options.set({mode:mode.value,size:q('#size').valueAsNumber,waitMs:q('#waitMs').valueAsNumber})
    q('output').textContent = '已保存'
  } catch (e) { q('output').textContent = e.message }
  finally { q('button').disabled = false }
}
load().catch(e=>{ q('output').textContent = e.message })
