import type { NextFunction, Request, Response } from 'express';

export function isLocalAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) return false;
  return (
    remoteAddress === '127.0.0.1' ||
    remoteAddress === '::1' ||
    remoteAddress === '::ffff:127.0.0.1'
  );
}

export function createWriteGuard(editorToken?: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const tokenHeader = req.header('x-editor-token');
    if (editorToken && tokenHeader === editorToken) {
      next();
      return;
    }
    if (isLocalAddress(req.socket.remoteAddress ?? req.ip)) {
      next();
      return;
    }
    res.status(403).json({
      ok: false,
      error: 'Write endpoints require localhost access or a valid x-editor-token',
    });
  };
}

/**
 * Validate uploaded image binary header (PNG or WebP magic bytes only).
 */
export function detectImageFormat(buf: Buffer): 'png' | 'webp' | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  // WebP: "RIFF" .... "WEBP"
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'webp';
  }
  return null;
}
