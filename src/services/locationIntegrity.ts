import type { AttendanceLocation, LocationAvailability } from '../types'

const toRadians = (degrees: number) => (degrees * Math.PI) / 180

export function distanceMeters(a: AttendanceLocation, b: AttendanceLocation) {
  const earthRadius = 6_371_000
  const deltaLat = toRadians(b.latitude - a.latitude)
  const deltaLon = toRadians(b.longitude - a.longitude)
  const lat1 = toRadians(a.latitude)
  const lat2 = toRadians(b.latitude)
  const h =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2
  return 2 * earthRadius * Math.asin(Math.sqrt(h))
}

export interface AttendanceLocationResult {
  location: AttendanceLocation | null
  status: LocationAvailability
}

export async function captureAttendanceLocationResult(
  options: PositionOptions = { enableHighAccuracy: true, timeout: 8_000, maximumAge: 15_000 }
): Promise<AttendanceLocationResult> {
  if (typeof window === 'undefined' || !window.isSecureContext || !navigator.geolocation) {
    return { location: null, status: 'BROWSER_RESTRICTED' }
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const accuracy = Math.round(position.coords.accuracy)
        const status: LocationAvailability = accuracy > 150 ? 'POOR_ACCURACY' : 'AVAILABLE'
        resolve({
          status,
          location: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy,
            capturedAt: position.timestamp || Date.now(),
            availability: status,
          },
        })
      },
      (error) => resolve({
        location: null,
        status: error.code === error.PERMISSION_DENIED ? 'NOT_GRANTED' : 'UNAVAILABLE',
      }),
      options
    )
  })
}

export async function captureAttendanceLocation(
  options: PositionOptions = { enableHighAccuracy: true, timeout: 8_000, maximumAge: 15_000 }
): Promise<AttendanceLocation | null> {
  return (await captureAttendanceLocationResult(options)).location
}

export function locationAvailability(location: AttendanceLocation | null, capturedStatus?: LocationAvailability): LocationAvailability {
  if (capturedStatus) return capturedStatus
  if (location) return location.availability
  if (typeof window === 'undefined' || !window.isSecureContext || !navigator.geolocation) {
    return 'BROWSER_RESTRICTED'
  }
  return 'UNAVAILABLE'
}
