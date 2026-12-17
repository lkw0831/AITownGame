/**
 * Install method objects onto a class prototype. Used to split very large classes into
 * per-domain modules (each module exports `{ method(this: Class, ...) {} }`) while keeping
 * identical runtime behaviour: methods stay non-enumerable prototype members.
 */
export function applyMixins(target: { prototype: object }, sources: object[]): void {
  for (const source of sources) {
    for (const key of Object.getOwnPropertyNames(source)) {
      if (Object.prototype.hasOwnProperty.call(target.prototype, key)) {
        throw new Error(`applyMixins: ${key} is already defined`);
      }
      Object.defineProperty(target.prototype, key, {
        value: (source as Record<string, unknown>)[key],
        writable: true,
        configurable: true,
        enumerable: false,
      });
    }
  }
}
