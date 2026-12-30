import type { Worker } from 'tesseract.js'

export interface IdScanResult {
  rawText: string
  confidence: number
}

export type IdScannerStatus =
  | { state: 'idle' }
  | { state: 'stabilizing' }
  | { state: 'loading'; progress: number }
  | { state: 'reading'; progress: number }
  | { state: 'result'; rawText: string; confidence: number }
  | { state: 'error'; error: Error }

export interface IdScannerController {
  startCamera: () => Promise<MediaStream>
  switchCamera: () => Promise<MediaStream>
  scanNow: () => Promise<void>
  setAutoCapture: (enabled: boolean) => void
  resumeAfterMovement: () => void
  reset: () => void
  stop: () => void
  destroy: () => Promise<void>
}

interface CreateIdScannerOptions {
  video: HTMLVideoElement
  guide: HTMLElement
  onState?: (status: IdScannerStatus) => void
  onResult?: (result: IdScanResult) => void
  onError?: (error: Error) => void
  autoCapture?: boolean
  autoCaptureDelay?: number
}

/**
 * Camera/OCR controller adapted from the scanner sample in the repository.
 * It keeps camera mechanics outside React and captures only the visible ID guide.
 */
export function createIdScanner({
  video,
  guide,
  onState = () => undefined,
  onResult = () => undefined,
  onError = () => undefined,
  autoCapture = true,
  autoCaptureDelay = 3000,
}: CreateIdScannerOptions): IdScannerController {
  let stream: MediaStream | null = null
  let facingMode: 'environment' | 'user' = 'environment'
  let timer: ReturnType<typeof setInterval> | null = null
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null
  let previousPixels: Uint8ClampedArray | null = null
  let stableFrames = 0
  let processing = false
  let autoCaptureEnabled = autoCapture
  let waitingForMovement = false
  let worker: Worker | null = null

  const analysis = document.createElement('canvas')
  const analysisContext = analysis.getContext('2d', { willReadFrequently: true })
  if (!analysisContext) throw new Error('This browser cannot prepare camera frames for OCR.')

  const stopWatch = () => {
    if (timer) clearInterval(timer)
    if (fallbackTimer) clearTimeout(fallbackTimer)
    timer = null
    fallbackTimer = null
    previousPixels = null
    stableFrames = 0
  }

  const captureGuide = () => {
    const videoRect = video.getBoundingClientRect()
    const guideRect = guide.getBoundingClientRect()
    if (!video.videoWidth || !video.videoHeight || !videoRect.width || !videoRect.height) {
      throw new Error('The camera is not ready yet.')
    }

    const displayAspect = videoRect.width / videoRect.height
    const sourceAspect = video.videoWidth / video.videoHeight
    let sx = 0
    let sy = 0
    let sw = video.videoWidth
    let sh = video.videoHeight
    if (sourceAspect > displayAspect) {
      sw = video.videoHeight * displayAspect
      sx = (video.videoWidth - sw) / 2
    } else {
      sh = video.videoWidth / displayAspect
      sy = (video.videoHeight - sh) / 2
    }

    const display = document.createElement('canvas')
    display.width = 1080
    display.height = Math.round(1080 / displayAspect)
    const displayContext = display.getContext('2d')
    if (!displayContext) throw new Error('Could not capture the camera image.')
    displayContext.drawImage(video, sx, sy, sw, sh, 0, 0, display.width, display.height)

    const x = ((guideRect.left - videoRect.left) / videoRect.width) * display.width
    const y = ((guideRect.top - videoRect.top) / videoRect.height) * display.height
    const width = (guideRect.width / videoRect.width) * display.width
    const height = (guideRect.height / videoRect.height) * display.height
    const output = document.createElement('canvas')
    output.width = Math.max(1, Math.round(width * 1.5))
    output.height = Math.max(1, Math.round(height * 1.5))
    const outputContext = output.getContext('2d')
    if (!outputContext) throw new Error('Could not prepare the ID image.')
    outputContext.filter = 'contrast(1.18) saturate(0)'
    outputContext.drawImage(display, x, y, width, height, 0, 0, output.width, output.height)
    return output
  }

  const getWorker = async () => {
    if (worker) return worker
    const { PSM, createWorker } = await import('tesseract.js')
    worker = await createWorker('eng', undefined, {
      logger: (message) => {
        if (message.status === 'recognizing text') {
          onState({ state: 'reading', progress: message.progress })
        } else if (/loading|initializing/i.test(message.status)) {
          onState({ state: 'loading', progress: message.progress })
        }
      },
    })
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
    })
    return worker
  }

  const scanNow = async () => {
    if (processing || !stream) return
    processing = true
    stopWatch()
    onState({ state: 'reading', progress: 0 })
    try {
      const response = await (await getWorker()).recognize(captureGuide())
      const rawText = response.data.text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
      const result = { rawText, confidence: response.data.confidence }
      onState({ state: 'result', ...result })
      onResult(result)
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause))
      onState({ state: 'error', error })
      onError(error)
    } finally {
      processing = false
    }
  }

  const inspect = () => {
    if (!stream || processing || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
    analysis.width = 144
    analysis.height = 108
    analysisContext.drawImage(video, 0, 0, analysis.width, analysis.height)
    const pixels = analysisContext.getImageData(0, 0, analysis.width, analysis.height).data
    let detail = 0
    let motion = 0
    let luminance = 0
    let count = 0
    for (let y = 1; y < analysis.height; y += 2) {
      for (let x = 1; x < analysis.width; x += 2) {
        const index = (y * analysis.width + x) * 4
        const left = index - 8
        const above = index - analysis.width * 8
        const luma = pixels[index]! * 0.299 + pixels[index + 1]! * 0.587 + pixels[index + 2]! * 0.114
        const leftLuma = pixels[left]! * 0.299 + pixels[left + 1]! * 0.587 + pixels[left + 2]! * 0.114
        const aboveLuma = pixels[above]! * 0.299 + pixels[above + 1]! * 0.587 + pixels[above + 2]! * 0.114
        detail += Math.abs(luma - leftLuma) + Math.abs(luma - aboveLuma)
        luminance += luma
        if (previousPixels) {
          const previousLuma = previousPixels[index]! * 0.299 + previousPixels[index + 1]! * 0.587 + previousPixels[index + 2]! * 0.114
          motion += Math.abs(luma - previousLuma)
        }
        count += 1
      }
    }
    const detailScore = detail / count
    const motionScore = previousPixels ? motion / count : Number.POSITIVE_INFINITY
    const averageLuminance = luminance / count
    if (waitingForMovement) {
      if (previousPixels && motionScore > 6) {
        waitingForMovement = false
        if (autoCaptureDelay > 0 && !fallbackTimer) {
          fallbackTimer = setTimeout(() => void scanNow(), autoCaptureDelay)
        }
      }
      previousPixels = pixels
      stableFrames = 0
      return
    }
    // Stillness is the main blur guard. A deliberately low detail floor keeps
    // legitimate IDs readable on soft laptop cameras and in low-contrast light.
    const clearAndStill = detailScore > 1.25
      && motionScore < 18
      && averageLuminance > 28
      && averageLuminance < 232
    stableFrames = clearAndStill ? stableFrames + 1 : 0
    previousPixels = pixels
    if (stableFrames >= 6) void scanNow()
  }

  const watch = (requireMovement = false) => {
    stopWatch()
    processing = false
    waitingForMovement = requireMovement
    onState({ state: 'stabilizing' })
    timer = setInterval(inspect, 220)
    if (autoCaptureDelay > 0 && !requireMovement) {
      fallbackTimer = setTimeout(() => void scanNow(), autoCaptureDelay)
    }
  }

  const setAutoCapture = (enabled: boolean) => {
    autoCaptureEnabled = enabled
    if (!stream || processing) return
    if (enabled) watch(false)
    else {
      stopWatch()
      waitingForMovement = false
      onState({ state: 'idle' })
    }
  }

  const resumeAfterMovement = () => {
    if (autoCaptureEnabled && stream) watch(true)
  }

  const startCamera = async () => {
    try {
      stream?.getTracks().forEach((track) => track.stop())
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode },
        audio: false,
      })
      video.srcObject = stream
      video.style.transform = facingMode === 'user' ? 'scaleX(-1)' : 'none'
      await video.play()
      if (autoCaptureEnabled) watch(false)
      else onState({ state: 'idle' })
      return stream
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause))
      onState({ state: 'error', error })
      onError(error)
      throw error
    }
  }

  const switchCamera = async () => {
    facingMode = facingMode === 'environment' ? 'user' : 'environment'
    return startCamera()
  }

  const reset = () => {
    processing = false
    if (autoCaptureEnabled) watch(false)
    else {
      stopWatch()
      onState({ state: 'idle' })
    }
  }

  const stop = () => {
    stopWatch()
    stream?.getTracks().forEach((track) => track.stop())
    stream = null
    video.srcObject = null
    processing = false
    waitingForMovement = false
    onState({ state: 'idle' })
  }

  const destroy = async () => {
    stop()
    if (worker) await worker.terminate().catch(() => undefined)
    worker = null
  }

  return { startCamera, switchCamera, scanNow, setAutoCapture, resumeAfterMovement, reset, stop, destroy }
}

export interface FuzzyMember {
  userId: string
  displayName: string
  email?: string
  photoURL?: string | null
  program?: string
}

export interface FuzzyMemberMatch {
  member: FuzzyMember
  score: number
  runnerUpScore: number
  matchedText: string
  source: 'uppercase' | 'fullText' | 'partial'
  detectedProgram?: string
  programScore?: number
  programAssisted?: boolean
}

const normalizeOcrText = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const IGNORED_ID_WORDS = new Set(['CAMPUS', 'COLLEGE', 'SCHOOL'])

interface KnownProgram {
  canonical: string
  aliases: string[]
}

const KNOWN_PROGRAMS: KnownProgram[] = [
  { canonical: 'COMPUTER SCIENCE', aliases: ['COMPUTER SCIENCE', 'BSCS', 'B S C S'] },
  { canonical: 'INFORMATION TECHNOLOGY', aliases: ['INFORMATION TECHNOLOGY', 'BSIT', 'B S I T'] },
  { canonical: 'COMPUTER ENGINEERING', aliases: ['COMPUTER ENGINEERING', 'BSCPE', 'BSCOE', 'B S C P E', 'B S C O E'] },
  { canonical: 'ELECTRONICS ENGINEERING', aliases: ['ELECTRONICS ENGINEERING', 'ELECTRONICS AND COMMUNICATIONS ENGINEERING', 'BSECE', 'B S E C E'] },
  { canonical: 'CIVIL ENGINEERING', aliases: ['CIVIL ENGINEERING', 'BSCE', 'B S C E'] },
  { canonical: 'ELECTRICAL ENGINEERING', aliases: ['ELECTRICAL ENGINEERING', 'BSEE', 'B S E E'] },
  { canonical: 'MECHANICAL ENGINEERING', aliases: ['MECHANICAL ENGINEERING', 'BSME', 'B S M E'] },
  { canonical: 'INFORMATION SYSTEMS', aliases: ['INFORMATION SYSTEMS', 'BSIS', 'B S I S'] },
]

const PROGRAM_BOILERPLATE = new Set([
  'BACHELOR', 'BACHELORS', 'DEGREE', 'OF', 'SCIENCE', 'ARTS', 'IN', 'PROGRAM', 'COURSE',
])

const normalizeProgramText = (value: string) => normalizeOcrText(
  value
    .toUpperCase()
    .replace(/0/g, 'O')
    .replace(/[1|!]/g, 'I')
    .replace(/5/g, 'S')
)

const compactProgramText = (value: string) => normalizeProgramText(value).replace(/ /g, '')

function canonicalProgram(value: string) {
  const normalized = normalizeProgramText(value)
  const compact = compactProgramText(value)
  for (const program of KNOWN_PROGRAMS) {
    if (program.aliases.some((alias) => {
      const normalizedAlias = normalizeProgramText(alias)
      const compactAlias = compactProgramText(alias)
      return normalized === normalizedAlias
        || normalized.includes(normalizedAlias)
        || (compactAlias.length <= 6 && compact === compactAlias)
    })) return program.canonical
  }
  const subject = normalized
    .split(' ')
    .filter((token) => !PROGRAM_BOILERPLATE.has(token))
    .join(' ')
  return subject || normalized
}

const displayProgram = (canonical: string) => canonical
  .toLowerCase()
  .replace(/\b\w/g, (letter) => letter.toUpperCase())

/** Remove school branding before it can influence either full-text or token matching. */
const cleanIdOcrText = (value: string) =>
  value
    .split(/\r?\n/)
    .map((line) => line
      .split(/\s+/)
      .filter((part) => !IGNORED_ID_WORDS.has(normalizeOcrText(part)))
      .join(' '))
    .join('\n')

function levenshtein(a: string, b: string) {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  const current = new Array<number>(b.length + 1)
  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        current[j - 1]! + 1,
        previous[j]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)
      )
    }
    for (let j = 0; j <= b.length; j += 1) previous[j] = current[j]!
  }
  return previous[b.length]!
}

const similarity = (a: string, b: string) => {
  const longest = Math.max(a.length, b.length)
  return longest === 0 ? 1 : 1 - levenshtein(a, b) / longest
}

/**
 * OCR often truncates the right side of a name. A clean prefix is useful
 * evidence even when ordinary edit-distance similarity would punish it heavily.
 */
const tokenFragmentSimilarity = (nameToken: string, ocrToken: string) => {
  const editScore = similarity(nameToken, ocrToken)
  const shorterLength = Math.min(nameToken.length, ocrToken.length)
  const longerLength = Math.max(nameToken.length, ocrToken.length)
  if (shorterLength >= 2 && (nameToken.startsWith(ocrToken) || ocrToken.startsWith(nameToken))) {
    const prefixCoverage = shorterLength / longerLength
    return Math.max(editScore, 0.7 + prefixCoverage * 0.3)
  }
  return editScore
}

function scoreNameAgainstOcr(displayName: string, rawText: string) {
  const name = normalizeOcrText(displayName)
  const nameTokens = name.split(' ').filter((token) => token.length > 1)
  const raw = normalizeOcrText(rawText)
  const rawTokens = raw.split(' ').filter((token) => token.length > 1)
  if (name.length < 4 || nameTokens.length === 0 || rawTokens.length === 0) {
    return { score: 0, matchedText: '' }
  }
  if (` ${raw} `.includes(` ${name} `)) return { score: 1, matchedText: name }

  let bestWindowScore = 0
  let matchedText = ''
  const minimumWindow = Math.max(1, nameTokens.length - 1)
  const maximumWindow = Math.min(rawTokens.length, nameTokens.length + 1)
  for (let size = minimumWindow; size <= maximumWindow; size += 1) {
    for (let start = 0; start + size <= rawTokens.length; start += 1) {
      const window = rawTokens.slice(start, start + size).join(' ')
      const score = similarity(name, window)
      if (score > bestWindowScore) {
        bestWindowScore = score
        matchedText = window
      }
    }
  }

  const tokenCoverage = nameTokens.reduce((sum, nameToken) => {
    const bestToken = rawTokens.reduce((best, rawToken) => Math.max(best, similarity(nameToken, rawToken)), 0)
    return sum + bestToken
  }, 0) / nameTokens.length
  return {
    score: Math.max(bestWindowScore, bestWindowScore * 0.55 + tokenCoverage * 0.45),
    matchedText,
  }
}

function scoreProgramAliasAgainstOcr(alias: string, rawText: string) {
  const normalizedAlias = normalizeProgramText(alias)
  const normalizedRaw = normalizeProgramText(rawText)
  if (!normalizedAlias || !normalizedRaw) return 0
  if (` ${normalizedRaw} `.includes(` ${normalizedAlias} `)) return 1

  const compactAlias = compactProgramText(alias)
  const compactRaw = compactProgramText(rawText)
  if (compactAlias.length >= 4 && compactAlias.length <= 6 && compactRaw.includes(compactAlias)) return 0.98

  const aliasTokens = normalizedAlias.split(' ').filter((token) => token.length > 1)
  const rawTokens = normalizedRaw.split(' ').filter((token) => token.length > 1)
  if (aliasTokens.length === 0 || rawTokens.length === 0) return 0
  const tokenCoverage = aliasTokens.reduce((sum, aliasToken) => {
    const bestToken = rawTokens.reduce(
      (best, rawToken) => Math.max(best, tokenFragmentSimilarity(aliasToken, rawToken)),
      0
    )
    return sum + bestToken
  }, 0) / aliasTokens.length
  return Math.max(scoreNameAgainstOcr(normalizedAlias, normalizedRaw).score, tokenCoverage * 0.92)
}

interface DetectedProgram {
  canonical: string
  displayName: string
  score: number
}

function detectProgramFromOcr(rawText: string, members: FuzzyMember[]): DetectedProgram | null {
  const programs = new Map<string, Set<string>>()
  members.forEach((member) => {
    if (!member.program?.trim()) return
    const canonical = canonicalProgram(member.program)
    if (!canonical) return
    const aliases = programs.get(canonical) ?? new Set<string>()
    aliases.add(member.program)
    aliases.add(canonical)
    KNOWN_PROGRAMS.find((program) => program.canonical === canonical)?.aliases.forEach((alias) => aliases.add(alias))
    programs.set(canonical, aliases)
  })

  const ranked = [...programs.entries()]
    .map(([canonical, aliases]) => ({
      canonical,
      displayName: displayProgram(canonical),
      score: Math.max(...[...aliases].map((alias) => scoreProgramAliasAgainstOcr(alias, rawText))),
    }))
    .sort((a, b) => b.score - a.score)
  const best = ranked[0]
  if (!best || best.score < 0.62) return null
  const runnerUp = ranked[1]?.score ?? 0
  if (best.score < 0.84 && best.score - runnerUp < 0.08) return null
  return best
}

/**
 * A readable first or last name is still useful when the rest of the printed
 * name is blurred. Ambiguity checks later ensure a shared token cannot silently
 * choose between two people.
 */
function scorePartialNameAgainstOcr(displayName: string, rawText: string) {
  const nameTokens = normalizeOcrText(displayName).split(' ').filter((token) => token.length >= 3)
  const rawTokens = normalizeOcrText(cleanIdOcrText(rawText)).split(' ').filter((token) => token.length >= 3)
  if (nameTokens.length === 0 || rawTokens.length === 0) return { score: 0, matchedText: '' }

  let bestScore = 0
  let matchedText = ''
  for (const nameToken of nameTokens) {
    for (const rawToken of rawTokens) {
      const score = tokenFragmentSimilarity(nameToken, rawToken)
      if (score > bestScore) {
        bestScore = score
        matchedText = rawToken
      }
    }
  }
  if (bestScore < 0.78) return { score: 0, matchedText: '' }
  return { score: 0.52 + bestScore * 0.36, matchedText }
}

interface UppercaseOcrRegion {
  original: string
  uppercaseRatio: number
}

/**
 * Names on student IDs are printed in uppercase. Keep casing long enough to find
 * those lines before normalization makes every OCR token uppercase.
 */
function uppercaseOcrRegions(rawText: string): UppercaseOcrRegion[] {
  const regions = new Map<string, UppercaseOcrRegion>()
  rawText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).forEach((original) => {
      const letters = original.match(/[A-Za-z]/g) ?? []
      const uppercaseLetters = letters.filter((letter) => letter === letter.toUpperCase()).length
      const uppercaseRatio = letters.length === 0 ? 0 : uppercaseLetters / letters.length
      if (letters.length >= 5 && uppercaseRatio >= 0.8) {
        regions.set(original, { original, uppercaseRatio })
      }

      // Also pick uppercase multi-word spans out of mixed-case label lines, for
      // example: "Name of Student: SURNAME GIVEN NAME".
      const uppercaseRun = /(?:^|[^A-Za-z])((?:[A-Z][A-Z'’.-]*[ \t]+){1,}[A-Z][A-Z'’.-]*)(?=$|[^A-Za-z])/g
      for (const match of original.matchAll(uppercaseRun)) {
        const segment = match[1]?.trim()
        const segmentLetters = segment?.match(/[A-Z]/g)?.length ?? 0
        if (segment && segmentLetters >= 5) {
          regions.set(segment, { original: segment, uppercaseRatio: 1 })
        }
      }
    })
  return [...regions.values()]
    .sort((a, b) => b.uppercaseRatio - a.uppercaseRatio)
}

function scoreNameAgainstUppercaseFragments(displayName: string, rawText: string) {
  const nameTokens = normalizeOcrText(displayName).split(' ').filter((token) => token.length > 1)
  const ocrTokens = uppercaseOcrRegions(rawText)
    .flatMap((region) => normalizeOcrText(region.original).split(' '))
    .filter((token) => token.length > 1 && !IGNORED_ID_WORDS.has(token))
  if (nameTokens.length === 0 || ocrTokens.length === 0) {
    return { score: 0, matchedText: '' }
  }

  // Assign OCR fragments uniquely so one lucky token cannot satisfy multiple
  // parts of a member's name.
  const pairs = nameTokens.flatMap((nameToken, nameIndex) =>
    ocrTokens.map((ocrToken, ocrIndex) => ({
      nameIndex,
      ocrIndex,
      ocrToken,
      score: tokenFragmentSimilarity(nameToken, ocrToken),
    }))
  ).sort((a, b) => b.score - a.score)
  const usedNameTokens = new Set<number>()
  const usedOcrTokens = new Set<number>()
  const assignedScores = new Array<number>(nameTokens.length).fill(0)
  const matchedOcrTokens: string[] = []
  for (const pair of pairs) {
    if (usedNameTokens.has(pair.nameIndex) || usedOcrTokens.has(pair.ocrIndex)) continue
    usedNameTokens.add(pair.nameIndex)
    usedOcrTokens.add(pair.ocrIndex)
    assignedScores[pair.nameIndex] = pair.score
    if (pair.score >= 0.7) matchedOcrTokens.push(pair.ocrToken)
  }

  const strongMatches = assignedScores.filter((score) => score >= 0.7)
  if (strongMatches.length < Math.min(2, nameTokens.length)) {
    return { score: 0, matchedText: '' }
  }
  const averageAllTokens = assignedScores.reduce((sum, score) => sum + score, 0) / nameTokens.length
  const averageStrongMatches = strongMatches.reduce((sum, score) => sum + score, 0) / strongMatches.length
  const evidenceCoverage = strongMatches.length / nameTokens.length
  return {
    score: averageAllTokens * 0.55 + averageStrongMatches * 0.3 + evidenceCoverage * 0.15,
    matchedText: matchedOcrTokens.join(' '),
  }
}

function scoreMemberAgainstId(displayName: string, rawText: string) {
  const cleanedText = cleanIdOcrText(rawText)
  const fullText = scoreNameAgainstOcr(displayName, cleanedText)
  const fragmentMatch = scoreNameAgainstUppercaseFragments(displayName, cleanedText)
  const partialMatch = scorePartialNameAgainstOcr(displayName, cleanedText)
  const bestUppercaseLine = uppercaseOcrRegions(cleanedText)
    .map((line) => ({
      ...scoreNameAgainstOcr(displayName, line.original),
      original: line.original,
      uppercaseRatio: line.uppercaseRatio,
    }))
    .sort((a, b) => b.score - a.score)[0]

  const bestUppercase = !bestUppercaseLine || fragmentMatch.score > bestUppercaseLine.score
    ? { ...fragmentMatch, original: fragmentMatch.matchedText, uppercaseRatio: 1 }
    : bestUppercaseLine

  // An uppercase-heavy line only takes priority when it resembles this member
  // at all. The boost lets a partially damaged printed name outrank incidental
  // mixed-case text elsewhere on the card.
  if (bestUppercase && bestUppercase.score >= 0.48) {
    const capsBoost = 0.1 + (bestUppercase.uppercaseRatio - 0.8) * 0.1
    const uppercaseResult = {
      score: Math.min(1, bestUppercase.score + capsBoost),
      matchedText: bestUppercase.matchedText || normalizeOcrText(bestUppercase.original),
      source: 'uppercase' as const,
    }
    if (partialMatch.score > uppercaseResult.score) {
      return { ...partialMatch, source: 'partial' as const }
    }
    return uppercaseResult
  }

  const fullTextResult = {
    score: fullText.score * 0.9,
    matchedText: fullText.matchedText,
    source: 'fullText' as const,
  }
  if (partialMatch.score > fullTextResult.score) {
    return { ...partialMatch, source: 'partial' as const }
  }
  return fullTextResult
}

function rankMemberNames(rawText: string, members: FuzzyMember[]) {
  return members
    .map((member) => ({ member, ...scoreMemberAgainstId(member.displayName, rawText) }))
    .sort((a, b) => b.score - a.score)
}

function selectConfidentNameMatch(
  rawText: string,
  members: FuzzyMember[],
  minimumScore: number
): Omit<FuzzyMemberMatch, 'detectedProgram' | 'programScore' | 'programAssisted'> | null {
  const ranked = members
    .length > 0 ? rankMemberNames(rawText, members) : []
  const best = ranked[0]
  if (!best || best.score < minimumScore) return null
  const runnerUpScore = ranked[1]?.score ?? 0
  // For weaker reads, require separation from the next-best member to avoid
  // confidently selecting the wrong person when names are similar. A one-token
  // read is always checked because two people may share that first/last name.
  if ((best.source === 'partial' || best.score < 0.84) && best.score - runnerUpScore < 0.06) return null
  return { ...best, runnerUpScore }
}

/**
 * Finds a confident member name and uses a fuzzy program read to resolve
 * otherwise ambiguous partial names. Program is a supporting signal only:
 * members without a saved program stay eligible, and a global name-only pass is
 * always used when the program read cannot help.
 */
export function findFuzzyMemberMatch(
  rawText: string,
  members: FuzzyMember[],
  minimumScore = 0.65
): FuzzyMemberMatch | null {
  const detectedProgram = detectProgramFromOcr(rawText, members)
  if (detectedProgram) {
    const programCandidates = members.filter((member) => {
      if (!member.program?.trim()) return true
      return canonicalProgram(member.program) === detectedProgram.canonical
    })
    const scopedMatch = selectConfidentNameMatch(rawText, programCandidates, minimumScore)
    if (scopedMatch) {
      const memberProgram = scopedMatch.member.program?.trim()
      return {
        ...scopedMatch,
        detectedProgram: detectedProgram.displayName,
        programScore: detectedProgram.score,
        programAssisted: Boolean(memberProgram && canonicalProgram(memberProgram) === detectedProgram.canonical),
      }
    }
  }

  const fallbackMatch = selectConfidentNameMatch(rawText, members, minimumScore)
  if (!fallbackMatch) return null
  return {
    ...fallbackMatch,
    detectedProgram: detectedProgram?.displayName,
    programScore: detectedProgram?.score,
    programAssisted: false,
  }
}

/** Fuzzy member lookup used by the manual test field as well as OCR. */
export function fuzzySearchMembers(query: string, members: FuzzyMember[], limit = 6) {
  const normalized = normalizeOcrText(query)
  if (normalized.length < 2) return []
  return members
    .map((member) => {
      const name = normalizeOcrText(member.displayName)
      const email = member.email?.toUpperCase() ?? ''
      const direct = name.includes(normalized) || email.includes(query.trim().toUpperCase())
      return { member, score: direct ? 1 : similarity(normalized, name) }
    })
    .filter(({ score }) => score >= 0.45)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ member }) => member)
}
