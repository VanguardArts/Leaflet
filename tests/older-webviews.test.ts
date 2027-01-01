import { expect, it } from "vitest";

it("adds what older web engines lack", async () => {
  delete (ArrayBuffer.prototype as any).transferToFixedLength;
  delete (Promise as any).withResolvers;
  await import("../src/older-webviews");
  const from = new Uint8Array([1, 2, 3]).buffer as any;
  expect([...new Uint8Array(from.transferToFixedLength(2))]).toEqual([1, 2]);
  expect([...new Uint8Array(from.transferToFixedLength(5))]).toEqual([1, 2, 3, 0, 0]);
  expect(from.transferToFixedLength().byteLength).toBe(3);
  const { promise, resolve } = (Promise as any).withResolvers();
  resolve(7);
  expect(await promise).toBe(7);
});
