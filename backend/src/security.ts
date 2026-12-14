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
