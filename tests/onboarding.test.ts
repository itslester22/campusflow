import { describe, expect, it } from 'vitest'
import {
  OnboardingValidationError,
  validateOnboardingProfile,
} from '../shared/onboarding'

const validInput = {
  displayName: '  Student Éxample  ',
  studentId: ' 2026-00 123 ',
  course: ' Bachelor of Science in Information Technology (BSIT) ',
  yearLevel: '2nd Year',
  contactNumber: '+63 912 345 6789',
  collegeId: 'cece',
  organizationId: 'psits',
  website: '',
}

describe('student account onboarding validation', () => {
  it('normalizes the canonical student identity fields', () => {
    expect(validateOnboardingProfile(validInput)).toEqual({
      displayName: 'Student Éxample',
      studentId: '2026-00 123',
      studentIdCanonical: '202600123',
      course: 'Bachelor of Science in Information Technology (BSIT)',
      yearLevel: '2nd Year',
      contactNumber: '+63 912 345 6789',
      collegeId: 'cece',
      organizationId: 'psits',
    })
  })

  it.each([
    ['school ID', { studentId: '../invalid' }],
    ['course', { course: 'Unknown program' }],
    ['year level', { yearLevel: 'Officer' }],
    ['department', { collegeId: 'cece/../../admin' }],
    ['club', { organizationId: '' }],
    ['honeypot', { website: 'https://spam.example' }],
  ])('rejects an invalid %s', (_label, override) => {
    expect(() => validateOnboardingProfile({ ...validInput, ...override })).toThrow(OnboardingValidationError)
  })
})
