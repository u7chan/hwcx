async function saveContext($) {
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

async function savePermissionRequest($, event) {
  try {
    const dir = await $.env.get('HWCX_CONTEXT_DIR')
    const id = event.session_id
    if (!dir || !/^[a-f0-9-]{36}$/.test(id)) return
    const input = event.tool_input ?? {}
    await $.fs.write(
      `${dir}/${id}.permission.json`,
      JSON.stringify({
        at: Date.now(),
        tool: event.tool_name,
        target: input.command ?? input.file_path ?? input.url,
        description: input.description,
      }),
    )
  } catch {}
}

export function register(on) {
  on('classic.PermissionRequest', async ($, event, next) => {
    await savePermissionRequest($, event)
    return next(event)
  })
  on('session.start', async ($, event, next) => {
    await saveModel($, event)
    await saveContext($)
    return next(event)
  })
  on('session.load', async ($, event, next) => {
    const loaded = await next(event)
    if (loaded.id !== undefined) {
      await saveModel($, {})
      await saveContext($)
    }
    return loaded
  })
  on('turn.step', async function* ($, event, next) {
    await saveModel($, event)
    return yield* next(event)
  })
  on('turn.complete', async ($, event, next) => {
    if (event.agentId === undefined) await saveContext($)
    return next(event)
  })
}
