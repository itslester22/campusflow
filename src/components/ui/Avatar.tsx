import { useState } from 'react'
import { initials } from '../../utils/format'
import { optimizedUrl } from '../../services/storage'

interface AvatarProps {
  name?: string | null
  src?: string | null
  size?: number
}

export function Avatar({ name, src, size = 36 }: AvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const style = { width: size, height: size, fontSize: Math.max(10, size * 0.38) }
  const url = optimizedUrl(src, 'w_128,h_128,c_fill,g_face')
  if (url && failedUrl !== url) {
    return (
      <span className="avatar" style={style}>
        <img
          src={url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(url)}
        />
      </span>
    )
  }
  return (
    <span className="avatar" style={style} aria-hidden>
      {initials(name)}
    </span>
  )
}
