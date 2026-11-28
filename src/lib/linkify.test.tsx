import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { linkifyText } from "@/lib/linkify";
import { Linkify } from "@/components/linkify";

describe("linkifyText", () => {
  it("turns http(s) URLs into links and keeps the rest as text", () => {
    expect(linkifyText("請先填表 https://forms.gle/abc 再借用")).toEqual([
      { type: "text", value: "請先填表 " },
      { type: "link", value: "https://forms.gle/abc", href: "https://forms.gle/abc" },
      { type: "text", value: " 再借用" },
    ]);
  });

  it("strips trailing punctuation (half and full width)", () => {
    const parts = linkifyText("見（https://a.example/x）。或 https://b.example/y.");
    const links = parts.filter((p) => p.type === "link").map((p) => p.value);
    expect(links).toEqual(["https://a.example/x", "https://b.example/y"]);
  });

  it("handles Chinese text glued to a URL and several URLs with line breaks", () => {
    const parts = linkifyText("申請表https://a.example/form\n規則：http://b.example/rule");
    expect(parts.filter((p) => p.type === "link")).toHaveLength(2);
  });

  it("keeps balanced parentheses inside a URL", () => {
    const links = linkifyText("見 https://en.wikipedia.org/wiki/Foo_(bar)。")
      .filter((p) => p.type === "link")
      .map((p) => p.value);
    expect(links).toEqual(["https://en.wikipedia.org/wiki/Foo_(bar)"]);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "ftp://files.example",
    "www.example.com",
    "https://",
  ])("does not link %s", (input) => {
    expect(linkifyText(input).some((p) => p.type === "link")).toBe(false);
  });
});

describe("<Linkify>", () => {
  it("renders safe links that open in a new tab and never injects HTML", () => {
    const { container } = render(
      <Linkify text={'<img src=x onerror="alert(1)"> https://example.com/a'} />,
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "https://example.com/a");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">');
  });
});
