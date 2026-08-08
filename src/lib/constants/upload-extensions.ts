/** Canonical upload extension allowlist — single source of truth for the
 *  frontend accept list, the upload route's gate, and the document processor. */
export const ALLOWED_UPLOAD_EXTENSIONS = ['.txt', '.md', '.json', '.pdf', '.docx', '.doc'] as const;
export const UPLOAD_ACCEPT_ATTRIBUTE = ALLOWED_UPLOAD_EXTENSIONS.join(',');
