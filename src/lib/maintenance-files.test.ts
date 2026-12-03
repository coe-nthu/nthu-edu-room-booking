import { describe, expect, it } from "vitest";
import { detectAllowedFileType } from "@/lib/maintenance-files";

const bytes = (...values: number[]) => new Uint8Array([...values, ...new Array(16).fill(0)]);

describe("detectAllowedFileType", () => {
  it.each([
    [bytes(0xff, 0xd8, 0xff, 0xe0), "image/jpeg"],
    [bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), "image/png"],
    [bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61), "image/gif"],
    [bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50), "image/webp"],
    [bytes(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31), "application/pdf"],
  ])("accepts real files by signature", (input, mime) => {
    expect(detectAllowedFileType(input)?.mime).toBe(mime);
  });

  it.each([
    ["html renamed to .jpg", new TextEncoder().encode("<html><script>alert(1)</script>")],
    ["svg", new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">')],
    ["exe", bytes(0x4d, 0x5a)],
    ["empty", new Uint8Array()],
  ])("rejects %s", (_name, input) => {
    expect(detectAllowedFileType(input)).toBeNull();
  });
});
