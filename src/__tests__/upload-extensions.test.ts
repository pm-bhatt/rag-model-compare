import { ALLOWED_UPLOAD_EXTENSIONS, UPLOAD_ACCEPT_ATTRIBUTE } from '@/lib/constants/upload-extensions';

describe('upload-extensions', () => {
  it('pins the canonical allowlist and its derived accept attribute', () => {
    // JSON knowledge-file upload is this project's primary use case — pin it explicitly
    // so a future edit can't silently drop it again (see documents/cross-check/023).
    expect(ALLOWED_UPLOAD_EXTENSIONS).toContain('.json');

    expect(ALLOWED_UPLOAD_EXTENSIONS).toEqual(['.txt', '.md', '.json', '.pdf', '.docx', '.doc']);

    expect(UPLOAD_ACCEPT_ATTRIBUTE).toBe('.txt,.md,.json,.pdf,.docx,.doc');
  });
});
