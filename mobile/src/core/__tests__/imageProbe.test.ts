import { assertCoverImage, coverFileName, coverKind } from '../imageProbe';

describe('imageProbe', () => {
  it('accepts jpeg and png magic bytes', () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(coverKind(jpeg)).toBe('jpeg');
    expect(coverKind(png)).toBe('png');
    expect(coverFileName(assertCoverImage(jpeg))).toBe('cover.jpg');
    expect(coverFileName(assertCoverImage(png))).toBe('cover.png');
  });

  it('rejects other files', () => {
    expect(() => assertCoverImage(Uint8Array.from([0, 1, 2, 3]))).toThrow(/JPEG ou PNG/);
  });
});
