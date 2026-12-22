import { Fragment, useEffect, useRef } from 'hono/jsx'
import type { Child } from 'hono/jsx'
import { Dialog, showDialog } from '../dialog'
import { UsageBar, UsageValue } from '../usage/usage'
import { usageLevel } from '../usage/usage-view'
import { cpuPercent, hostLoad, hostLoadShown } from './host-load-store'
import './host-load.css'

const bytesPerGb = 1024 ** 3

function gbText(bytes: number) {
  return `${(bytes / bytesPerGb).toFixed(1)} GB`
}

function loadView(percent: number | null) {
  return {
    fill: percent ?? 0,
    level: percent === null ? 'unknown' : usageLevel(percent),
    label: percent === null ? '—' : `${Math.round(percent)}%`,
    stopped: false,
  }
}

function LoadRow({ name, percent }: { name: string; percent: number | null }) {
  const view = loadView(percent)
  return (
    <span class="host-load-row">
      <span class="host-load-name">{name}</span>
      <UsageBar window={view} />
      <UsageValue window={view} />
    </span>
  )
}

function LoadDetail({
  title,
  percent,
  children,
}: {
  title: string
  percent: number | null
  children: Child
}) {
  const view = loadView(percent)
  return (
    <section class="host-load-detail">
      <div class="host-load-heading">
        {title}
        <UsageValue window={view} />
      </div>
      <UsageBar window={view} />
      <dl>{children}</dl>
    </section>
  )
}

export function HostLoadMeter() {
  const button = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      hostLoadShown.value = entries.at(-1)!.isIntersecting
    })
    observer.observe(button.current!)
    return () => {
      observer.disconnect()
      hostLoadShown.value = false
    }
  }, [])

  const load = hostLoad.value
  const usedBytes = load && load.memory.totalBytes - load.memory.availableBytes
  const memoryPercent = load && (usedBytes! / load.memory.totalBytes) * 100

  return (
    <>
      <button
        type="button"
        class="host-load"
        disabled={!load}
        ref={button}
        onClick={() => showDialog(dialog.current)}
      >
        <LoadRow name="CPU" percent={cpuPercent.value} />
        <LoadRow name="MEM" percent={memoryPercent} />
      </button>
      <Dialog dialogRef={dialog} title="サーバーの負荷" closesOnOutsideTap>
        {load && (
          <>
            <LoadDetail title="CPU" percent={cpuPercent.value}>
              <dt>コア数</dt>
              <dd>{String(load.coreCount)}</dd>
              {[1, 5, 15].map((minutes, index) => (
                <Fragment key={String(minutes)}>
                  <dt>ロードアベレージ（{minutes}分）</dt>
                  <dd>{load.loadAverages[index]!.toFixed(2)}</dd>
                </Fragment>
              ))}
            </LoadDetail>
            <LoadDetail title="メモリ" percent={memoryPercent}>
              <dt>使用中</dt>
              <dd>{gbText(usedBytes!)}</dd>
              <dt>使用可能</dt>
              <dd>{gbText(load.memory.availableBytes)}</dd>
              <dt>合計</dt>
              <dd>{gbText(load.memory.totalBytes)}</dd>
            </LoadDetail>
          </>
        )}
      </Dialog>
    </>
  )
}
