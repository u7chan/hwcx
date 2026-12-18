async function update($, event, next) {
  if (event.agentId === undefined) {
    try {
      const dir = await $.env.get('HWCX_CONTEXT_DIR')
      const id = await $.session.id()
      if (dir && /^[a-f0-9-]{36}$/.test(id)) {
        const at = Date.now()
        const context = (await $.session.usage({ breakdown: 'summary' }))?.context
        await $.fs.write(
          `${dir}/${id}.json`,
          JSON.stringify({
            at,
            tokens: context?.tokens,
            window: context?.window,
            compactAt: context?.breakdown?.autoCompactThreshold,
          }),
        )
      }
    } catch {}
  }
  return next(event)
}
async function saveModel($, event) {
  if (event.agentId !== undefined) return
  try {
    const dir = await $.env.get('HWCX_CONTEXT_DIR')
    const id = await $.session.id()
    if (!dir || !/^[a-f0-9-]{36}$/.test(id)) return
    const model = event.model ?? (await $.session.model())
    await $.fs.write(
      `${dir}/${id}.model.json`,
      JSON.stringify({ model, effort: event.effort, initial: event.turnId === undefined }),
    )
  } catch {}
}

export function register(on) {
  on('session.start', async ($, event, next) => {
    await saveModel($, event)
    return update($, event, next)
  })
  on('turn.step', async function* ($, event, next) {
    await saveModel($, event)
    return yield* next(event)
  })
  on('turn.complete', update)
}
