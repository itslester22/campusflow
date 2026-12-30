export const ONBOARDING_YEAR_LEVELS = [
  '1st Year',
  '2nd Year',
  '3rd Year',
  '4th Year',
  '5th Year',
  '6th Year or higher',
  'Graduate',
] as const

export const ONBOARDING_PROGRAMS = [
  'Bachelor of Science in Computer Science (BSCS)',
  'Bachelor of Science in Information Technology (BSIT)',
  'Bachelor of Science in Information Systems (BSIS)',
  'Bachelor of Science in Civil Engineering (BSCE)',
  'Bachelor of Science in Computer Engineering (BSCpE)',
  'Bachelor of Science in Electronics Engineering (BSECE)',
  'Bachelor of Science in Electrical Engineering (BSEE)',
  'Bachelor of Science in Mechanical Engineering (BSME)',
] as const

export interface OnboardingCatalogCollege {
  id: string
  name: string
  acronym: string
}

export interface OnboardingCatalogOrganization {
  id: string
  name: string
  acronym: string
  collegeId: string
}

export interface OnboardingCatalog {
  registrationOpen: boolean
  colleges: OnboardingCatalogCollege[]
  organizations: OnboardingCatalogOrganization[]
}

export interface OnboardingProfileInput {
  displayName: string
  studentId: string
  course: string
  yearLevel: string
  contactNumber?: string
  collegeId: string
  organizationId: string
  website?: string
}

export interface ValidatedOnboardingProfile {
  displayName: string
  studentId: string
  studentIdCanonical: string
  course: string
  yearLevel: string
  contactNumber: string | null
  collegeId: string
  organizationId: string
}

export class OnboardingValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OnboardingValidationError'
  }
}

const clean = (value: unknown) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''

export function validateOnboardingProfile(input: unknown): ValidatedOnboardingProfile {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new OnboardingValidationError('Complete the account form before continuing.')
  }

  const body = input as Record<string, unknown>
  if (clean(body.website)) throw new OnboardingValidationError('Account creation could not be completed.')

  const displayName = clean(body.displayName)
  const studentId = clean(body.studentId).toUpperCase()
  const course = clean(body.course)
  const yearLevel = clean(body.yearLevel)
  const contactNumber = clean(body.contactNumber)
  const collegeId = clean(body.collegeId)
  const organizationId = clean(body.organizationId)

  if (displayName.length < 2 || displayName.length > 100) {
    throw new OnboardingValidationError('Enter your complete name.')
  }
  if (!/^[\p{L}\p{M}][\p{L}\p{M} .,'-]{1,99}$/u.test(displayName)) {
    throw new OnboardingValidationError('Your name contains unsupported characters.')
  }
  if (!/^[A-Z0-9][A-Z0-9 -]{2,31}$/.test(studentId)) {
    throw new OnboardingValidationError('Enter a valid school ID using letters, numbers, spaces, or hyphens.')
  }
  if (!ONBOARDING_PROGRAMS.includes(course as (typeof ONBOARDING_PROGRAMS)[number])) {
    throw new OnboardingValidationError('Select a valid course or academic program.')
  }
  if (!ONBOARDING_YEAR_LEVELS.includes(yearLevel as (typeof ONBOARDING_YEAR_LEVELS)[number])) {
    throw new OnboardingValidationError('Select a valid year level.')
  }
  if (contactNumber && !/^\+?[0-9 ()-]{7,24}$/.test(contactNumber)) {
    throw new OnboardingValidationError('Enter a valid contact number or leave it blank.')
  }
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(collegeId)) {
    throw new OnboardingValidationError('Select your department or college.')
  }
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(organizationId)) {
    throw new OnboardingValidationError('Select your club or organization.')
  }

  return {
    displayName,
    studentId,
    studentIdCanonical: studentId.replace(/[ -]/g, ''),
    course,
    yearLevel,
    contactNumber: contactNumber || null,
    collegeId,
    organizationId,
  }
}
