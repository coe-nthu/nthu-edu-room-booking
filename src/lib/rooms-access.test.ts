import { describe, expect, it } from "vitest";
import { formatAccessMethods, normalizeAccessMethods } from "@/lib/rooms";

describe("room access methods", () => {
  it("defaults to key and drops unknown values", () => {
    expect(normalizeAccessMethods(null)).toEqual(["key"]);
    expect(normalizeAccessMethods([])).toEqual(["key"]);
    expect(normalizeAccessMethods(["bogus"])).toEqual(["key"]);
    expect(normalizeAccessMethods(["other", "key", "key"])).toEqual(["key", "other"]);
  });

  it("formats with the optional 'other' description", () => {
    expect(formatAccessMethods({ access_methods: ["key", "access_control"] })).toBe("鑰匙、門禁系統");
    expect(formatAccessMethods({ access_methods: ["other"], access_other: "向警衛室登記" })).toBe("其他（向警衛室登記）");
    expect(formatAccessMethods({})).toBe("鑰匙");
  });
});
