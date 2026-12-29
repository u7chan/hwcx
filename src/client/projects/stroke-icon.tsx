export const externalLinkIconPath =
  'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'

export const unlockIconPath =
  'M7 11V7a5 5 0 0 1 10 0M6 11h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z'

export const checkIconPath = 'M4 12 9 17 20 6'

export const completedIconPath = 'M8 12l3 3 5-6M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z'

export const plusIconPath = 'M12 5v14M5 12h14'

export const warningIconPath = 'M12 3.5 2.5 20h19Z M12 10v4.5 M12 17.2v.1'

export const switchIconPath = 'M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7'

export const trashIconPath =
  'M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6'

export const downloadIconPath = 'M12 4v11m-5-5 5 5 5-5 M5 20h14'

export const lockIconPath =
  'M8 11V7a4 4 0 0 1 8 0v4 M6 11h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z'

export const fileIconPath =
  'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z M14 2v4a2 2 0 0 0 2 2h4'

export function StrokeIcon({
  path,
  size = 20,
  strokeWidth = 1.8,
}: {
  path: string
  size?: number
  strokeWidth?: number
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={strokeWidth}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  )
}

export const fetchIconPath =
  'M6 16a4.5 4.5 0 0 1-.8-8.9A7 7 0 0 1 18.5 8a4 4 0 0 1-.5 8M12 11v10m-4-4 4 4 4-4'

export const pullIconPath = 'M12 3v13m-5-5 5 5 5-5M5 21h14'

export const settingsIconPath = 'M4 7h9m6 0h1M4 17h1m6 0h9M16 4.5v5M8 14.5v5'

export const refreshIconPath = 'M21 12a9 9 0 1 1-9-9c2.5 0 4.9 1 6.7 2.7L21 8M21 3v5h-5'

export const terminalIconPath =
  'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM7 9l3 3-3 3M13 15h4'

export const favoriteIconPath =
  'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9Z'

export const promptIconPath =
  'M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2ZM8 8h8M8 12h5'

export const folderIconPath =
  'M2 6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z'

export const skillsOffIconPath =
  'M12 3l1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3Z M3 3l18 18'

export const systemPromptIconPath =
  'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z M14 2v4a2 2 0 0 0 2 2h4 M8 12l2.5 2.5L8 17 M13 17h3'

export const systemPromptOutdatedIconPath =
  'M16 22h2a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v3 M14 2v4a2 2 0 0 0 2 2h4 M14 16a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z M9.5 17.5 8 16.2V13.5'

export const compactionIconPath = 'M3 3h18M3 21h18M12 3v7m-3-3 3 3 3-3M12 21v-7m-3 3 3-3 3 3'

export const boxIconPath = 'M21 8 12 3 3 8v8l9 5 9-5ZM3 8l9 5 9-5M12 13v8'

export const listIconPath = 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01'

export const infoIconPath = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 11v5M12 8h.01'

export const trustIconPath =
  'M12 3 4.5 6v5.5c0 4.4 3.1 8.2 7.5 9.5 4.4-1.3 7.5-5.1 7.5-9.5V6Z M8.5 12l2.5 2.5 4.5-5'

export const bellIconPath = 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0'

export const pullRequestIconPath =
  'M18 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM13 6h3a2 2 0 0 1 2 2v7M6 9v12'

export const mergedPullRequestIconPath =
  'M18 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM6 21V9a9 9 0 0 0 9 9'

export const clockIconPath = 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z'

export const eyeIconPath =
  'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'

export const eyeOffIconPath = `${eyeIconPath} M4 3l16 18`

export const keyIconPath =
  'M15.5 7.5l2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4M21 2l-9.6 9.6M13 15.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0Z'

export const remoteIconPath =
  'M5 3h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM5 13h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2ZM7 7h.01M7 17h.01'
