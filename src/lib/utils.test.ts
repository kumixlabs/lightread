import { describe, expect, test } from "bun:test";

import {
  basename,
  createSlugger,
  dirname,
  extname,
  findMatches,
  formatBytes,
  fuzzyScore,
  relativePath,
  replaceAllMatches,
  resolveRelative,
  slugify,
  toPosix,
} from "./utils";

describe("basename/dirname/extname", () => {
  test("unix + windows separators", () => {
    expect(basename("/a/b/c.md")).toBe("c.md");
    expect(basename("D:\\a\\b\\c.md")).toBe("c.md");
    expect(dirname("/a/b/c.md")).toBe("/a/b");
    expect(dirname("D:\\a\\b\\c.md")).toBe("D:/a/b");
    expect(dirname("C:/a.md")).toBe("C:/");
    expect(dirname("D:\\a.md")).toBe("D:/");
    expect(extname("D:\\a\\ARCHIVE.TAR.GZ")).toBe(".gz");
    expect(extname("noext")).toBe("");
  });
});

describe("relativePath", () => {
  test("inside workspace normalizes separators", () => {
    expect(relativePath("D:\\ws\\src\\a.ts", "D:\\ws")).toBe("src/a.ts");
    expect(relativePath("/ws/src/a.ts", "/ws")).toBe("src/a.ts");
  });
  test("outside workspace returns the original path", () => {
    expect(relativePath("/elsewhere/a.ts", "/ws")).toBe("/elsewhere/a.ts");
  });
});

describe("resolveRelative", () => {
  test("resolves ./ and ../ against the file dir", () => {
    expect(resolveRelative("/ws/docs/readme.md", "./img/x.png")).toBe("/ws/docs/img/x.png");
    expect(resolveRelative("/ws/docs/readme.md", "../img/x.png")).toBe("/ws/img/x.png");
    expect(resolveRelative("D:/ws/docs/readme.md", ".\\img\\x.png")).toBe("D:/ws/docs/img/x.png");
    expect(resolveRelative("/readme.md", "./img.png")).toBe("/img.png");
    expect(resolveRelative("/ws/docs/readme.md", "./my%20pic.png?v=1")).toBe("/ws/docs/my pic.png");
  });
  test("rejects urls, anchors, absolute links and escapes past drive root", () => {
    expect(resolveRelative("/ws/a.md", "https://x.dev/i.png")).toBeNull();
    expect(resolveRelative("/ws/a.md", "file:///etc/passwd")).toBeNull();
    expect(resolveRelative("/ws/a.md", "tel:+123456")).toBeNull();
    expect(resolveRelative("/ws/a.md", "C:\\foo.png")).toBeNull();
    expect(resolveRelative("/ws/a.md", "#anchor")).toBeNull();
    expect(resolveRelative("/ws/a.md", "/abs.md")).toBeNull();
    expect(resolveRelative("D:/ws/a.md", "../../escape.md")).toBeNull();
    expect(resolveRelative("/ws/a.md", "../../escape.md")).toBeNull();
  });
});

describe("findMatches & replaceAllMatches", () => {
  test("case sensitivity and wrap-around navigation", () => {
    expect(findMatches("aA bA", "a", false)).toEqual([0, 1, 4]);
    expect(findMatches("aA bA", "a", true)).toEqual([0]);
    expect(findMatches("hello", "z", false)).toEqual([]);
  });
  test("treats $ replacement patterns literally", () => {
    expect(replaceAllMatches("foo bar FOO", "foo", "$$1 $& $'", false)).toBe(
      "$$1 $& $' bar $$1 $& $'",
    );
    expect(replaceAllMatches("foo FOO", "foo", "$100", true)).toBe("$100 FOO");
  });
});

describe("toPosix", () => {
  test("normalizes backslashes to forward slashes", () => {
    expect(toPosix("D:\\PROJECTS\\a\\b.md")).toBe("D:/PROJECTS/a/b.md");
    expect(toPosix("/a/b/c.md")).toBe("/a/b/c.md");
  });
});

describe("slugify & createSlugger", () => {
  test("deduplicates repeated headings GitHub-style", () => {
    const next = createSlugger();
    expect(slugify("Bab 1: Pendahuluan")).toBe("bab-1-pendahuluan");
    expect(next("Contoh")).toBe("contoh");
    expect(next("Contoh")).toBe("contoh-1");
    expect(next("Contoh")).toBe("contoh-2");
    expect(next("Contoh Lain")).toBe("contoh-lain");
  });
});

describe("formatBytes", () => {
  test("units", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(-10)).toBe("0 B");
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
    expect(formatBytes(1024 * 1024 * 5)).toBe("5 MB");
  });
});

describe("fuzzyScore", () => {
  test("exact > prefix > substring > subsequence, -1 on miss", () => {
    expect(fuzzyScore("app", "app")).toBe(1000);
    expect(fuzzyScore("app", "apple")).toBe(500);
    expect(fuzzyScore("ple", "apple")).toBe(250);
    expect(fuzzyScore("ape", "apple")).toBeGreaterThan(0);
    expect(fuzzyScore("app", "banana")).toBe(-1);
  });
});
