import { useState } from 'react'
import { optimizedUrl } from '../../services/storage'

interface OrganizationLogoProps {
  acronym?: string | null
  className?: string
  name?: string | null
  pixelSize?: number
  src?: string | null
}

export function OrganizationLogo({
  acronym,
  className = '',
  name,
  pixelSize = 160,
  src,
}: OrganizationLogoProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const url = optimizedUrl(src, `w_${pixelSize},h_${pixelSize},c_pad,b_transparent`)
  const fallback = (acronym || name || 'Org').slice(0, 4)

  return (
    <span className={`${className} organization-logo`.trim()} aria-hidden>
      {url && failedUrl !== url ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(url)}
        />
      ) : (
        fallback
      )}
    </span>
  )
}
