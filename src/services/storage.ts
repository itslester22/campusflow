import { CLOUDINARY_CLOUD_NAME, CLOUDINARY_UPLOAD_PRESET } from '../lib/cloudinary'

const MAX_FILE_SIZE = 5 * 1024 * 1024 // 5 MB, matches the upload preset limit
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
const BUG_IMAGE_MAX_SIZE = 10 * 1024 * 1024
const BUG_VIDEO_MAX_SIZE = 500 * 1024 * 1024
const STANDARD_UPLOAD_MAX_SIZE = 100 * 1024 * 1024
const UPLOAD_CHUNK_SIZE = 20 * 1024 * 1024

type CloudinaryResourceType = 'image' | 'video'

interface CloudinaryUploadResponse {
  secure_url?: string
  done?: boolean
  error?: { message?: string }
}

function uploadDestination(path: string, file: File) {
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : 'misc'
  const baseName =
    file.name
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9-_]/g, '-')
      .slice(0, 50) || 'file'
  return { folder: `campusflow/${dir}`, publicId: `${Date.now()}-${baseName}` }
}

function uploadError(data: CloudinaryUploadResponse, fallback: string) {
  return new Error(data.error?.message ?? fallback)
}

async function uploadCloudinaryAsset(
  path: string,
  file: File,
  resourceType: CloudinaryResourceType,
  onProgress?: (percent: number) => void,
): Promise<string> {
  const { folder, publicId } = uploadDestination(path, file)
  const endpoint = `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/${resourceType}/upload`

  if (file.size <= STANDARD_UPLOAD_MAX_SIZE) {
    const form = new FormData()
    form.append('file', file)
    form.append('upload_preset', CLOUDINARY_UPLOAD_PRESET)
    form.append('folder', folder)
    form.append('public_id', publicId)
    const response = await fetch(endpoint, { method: 'POST', body: form })
    const data = await response.json().catch(() => ({})) as CloudinaryUploadResponse
    if (!response.ok || !data.secure_url) throw uploadError(data, `${resourceType === 'video' ? 'Video' : 'Image'} upload failed. Please try again.`)
    onProgress?.(100)
    return data.secure_url
  }

  const uploadId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
  let finalUrl = ''
  for (let start = 0; start < file.size; start += UPLOAD_CHUNK_SIZE) {
    const end = Math.min(start + UPLOAD_CHUNK_SIZE, file.size)
    const form = new FormData()
    form.append('file', file.slice(start, end), file.name)
    form.append('upload_preset', CLOUDINARY_UPLOAD_PRESET)
    form.append('folder', folder)
    form.append('public_id', publicId)
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Range': `bytes ${start}-${end - 1}/${file.size}`,
        'X-Unique-Upload-Id': uploadId,
      },
      body: form,
    })
    const data = await response.json().catch(() => ({})) as CloudinaryUploadResponse
    if (!response.ok) throw uploadError(data, 'The video upload was interrupted. Please try again on a stable connection.')
    if (data.secure_url) finalUrl = data.secure_url
    onProgress?.(Math.round((end / file.size) * 100))
  }
  if (!finalUrl) throw new Error('Cloudinary did not return a video URL. Please try again.')
  return finalUrl
}

/**
 * Uploads an image to Cloudinary using the unsigned `CLOUDINARY_UPLOAD_PRESET` upload
 * preset and returns the delivered `secure_url`.
 *
 * `path` is a logical destination such as `users/{uid}/profile.png`,
 * `posts/{orgId}/photo.jpg` or `events/{orgId}/banner.jpg` — its directory
 * becomes the Cloudinary asset folder under `campusflow/`.
 */
export async function uploadImage(path: string, file: File): Promise<string> {
  if (!ALLOWED_TYPES.includes(file.type)) {
    throw new Error('Unsupported file type. Please choose a JPG, PNG, WebP, or GIF image.')
  }
  if (file.size > MAX_FILE_SIZE) {
    throw new Error('Image is too large. The maximum size is 5 MB.')
  }

  const { folder, publicId } = uploadDestination(path, file)

  const form = new FormData()
  form.append('file', file)
  form.append('upload_preset', CLOUDINARY_UPLOAD_PRESET)
  form.append('folder', folder)
  form.append('public_id', publicId)

  const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`, {
    method: 'POST',
    body: form,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.secure_url) {
    const message =
      data?.error?.message === 'File too large'
        ? 'Image is too large. The maximum size is 5 MB.'
        : data?.error?.message ?? 'Image upload failed. Please try again.'
    throw new Error(message)
  }
  return data.secure_url as string
}

/**
 * Returns a Cloudinary delivery URL with optimizations and optional
 * transformations applied (e.g. `w_400,h_400,c_fill`).
 * Non-Cloudinary URLs are returned unchanged.
 */
export function optimizedUrl(url?: string | null, transform?: string): string | null {
  if (!url) return null
  const marker = '/image/upload/'
  const idx = url.indexOf(marker)
  if (idx === -1) return url
  const chain = ['f_auto', 'q_auto', ...(transform ? [transform] : [])].join(',')
  return url.slice(0, idx + marker.length) + chain + '/' + url.slice(idx + marker.length)
}

/** Upload bug-report images or videos through the app's existing Cloudinary pipeline. */
export async function uploadBugEvidence(
  userId: string,
  reportId: string,
  file: File,
  onProgress?: (percent: number) => void,
) {
  const kind: CloudinaryResourceType | null = ALLOWED_TYPES.includes(file.type)
    ? 'image'
    : file.type.startsWith('video/')
      ? 'video'
      : null
  if (!kind) throw new Error('Evidence must be a JPG, PNG, WebP, GIF, MP4, WebM, MOV, AVI, or MPEG file.')
  if (kind === 'image' && file.size > BUG_IMAGE_MAX_SIZE) {
    throw new Error(`${file.name} is larger than the 10 MB screenshot limit.`)
  }
  if (kind === 'video' && file.size > BUG_VIDEO_MAX_SIZE) {
    throw new Error(`${file.name} is larger than the 500 MB video limit.`)
  }
  const assetPath = `bug-reports/${userId}/${reportId}/${kind}/${file.name}`
  return {
    name: file.name,
    assetPath,
    kind,
    size: file.size,
    url: await uploadCloudinaryAsset(assetPath, file, kind, onProgress),
  }
}
