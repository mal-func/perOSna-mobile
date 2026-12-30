import { describe, expect, it } from "vitest";

import { currentRich, fromPlain, linkTarget, parseRich, plainText, toggleCheck } from "./richText";

const note = `<html>
<h1>Plan &amp; notes</h1>
<p>Some <b>bold</b>, <i>slanted</i> and <u>lined</u> &#233;</p>
<br>
<ul>
<li>bullet</li>
</ul>
<ol>
<li>one</li>
<li>two</li>
</ol>
<ul data-type="checkbox">
<li checked>done</li>
<li>to do</li>
</ul>
<p><a href="https://example.org/?a=1&amp;b=2">link</a></p>
</html>`;

describe("rich notes", () => {
  it("reads headings, marks, lists, checklists and links", () => {
    const blocks = parseRich(note);
    expect(blocks.map((block) => block.type)).toEqual(["h1", "p", "p", "ul", "ol", "ol", "check", "check", "p"]);
    expect(blocks[1]!.runs.filter((run) => run.bold || run.italic || run.underline).map((run) => run.text)).toEqual(["bold", "slanted", "lined"]);
    expect(blocks[8]!.runs[0]).toEqual({ text: "link", href: "https://example.org/?a=1&b=2" });
  });

  it("keeps readable plain text for search and previews", () => {
    expect(plainText(note)).toBe("Plan & notes\nSome bold, slanted and lined é\n\n• bullet\n1. one\n2. two\n☑ done\n☐ to do\nlink");
  });

  it("toggles only the chosen checklist item and can be toggled back", () => {
    const changed = toggleCheck(note, 1);
    expect(parseRich(changed).filter((block) => block.type === "check").map((block) => block.checked)).toEqual([true, true]);
    expect(toggleCheck(changed, 1)).toBe(note);
  });

  it("round-trips an older plain note and drops a stale formatted form", () => {
    const text = "first <line>\n\nA & B";
    expect(plainText(fromPlain(text))).toBe(text);
    expect(currentRich(note, plainText(note))).toBe(note);
    expect(currentRich(note, "edited elsewhere")).toBeNull();
  });

  it("opens only web and mail links", () => {
    expect(linkTarget("example.org")).toBe("https://example.org");
    expect(linkTarget("mailto:a@b.c")).toBe("mailto:a@b.c");
    expect(linkTarget("javascript:alert(1)")).toBeNull();
  });
});
