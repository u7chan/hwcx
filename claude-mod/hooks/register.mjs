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
export function register(on) {
  on('session.start', update)
  on('turn.complete', update)
}
