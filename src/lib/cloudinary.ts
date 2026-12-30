/**
 * Cloudinary configuration for CampusFlow.
 *
 * The cloud name and unsigned upload preset are public identifiers used for
 * authenticated app users' image and bug-evidence uploads.
 * The API secret is NEVER used in the frontend.
 */
export const CLOUDINARY_CLOUD_NAME = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || ''
export const CLOUDINARY_UPLOAD_PRESET = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || ''
