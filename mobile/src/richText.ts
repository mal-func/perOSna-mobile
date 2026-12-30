/**
 * The formatted form of a note: the small set of HTML the editor writes.
 * The plain text kept beside it is what search, previews and exports read.
 */
export interface Run { text: string; bold?: boolean; italic?: boolean; underline?: boolean; href?: string }
export interface Block {
  type: "p" | "h1" | "h2" | "h3" | "ul" | "ol" | "check";
  runs: Run[];
  /** Checklist items only; `index` counts the note's checklist items from 0. */
  checked?: boolean; index?: number;
  /** Numbered items only. */
  number?: number;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
  if (body[0] !== "#") return NAMED[body.toLowerCase()] ?? whole;
  const code = body[1]!.toLowerCase() === "x" ? parseInt(body.slice(2), 16) : Number(body.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function parseRich(html: string): Block[] {
  const blocks: Block[] = [];
  let list: "ul" | "ol" | "check" | null = null;
  let block: Block | null = null;
  let number = 0;
  let checks = 0;
  const marks = { bold: 0, italic: 0, underline: 0 };
  let href: string | null = null;
  const open = (next: Block) => { block = next; blocks.push(next); };

  for (const token of html.match(/<[^>]*>|[^<]+/g) ?? []) {
    if (token[0] !== "<") {
      const text = decode(token.replace(/\n/g, ""));
      // Line breaks between tags are layout, not content.
      if (!text) continue;
      if (!block) open({ type: "p", runs: [] });
      block!.runs.push({
        text, ...(marks.bold ? { bold: true } : {}), ...(marks.italic ? { italic: true } : {}),
        ...(marks.underline ? { underline: true } : {}), ...(href ? { href } : {}),
      });
      continue;
    }
    const match = /^<\s*(\/?)\s*([a-z0-9]+)([^>]*?)\/?>$/i.exec(token);
    if (!match) continue;
    const closing = match[1] === "/";
    const tag = match[2]!.toLowerCase();
    const attributes = match[3]!;
    if (tag === "b" || tag === "strong") marks.bold += closing ? -1 : 1;
    else if (tag === "i" || tag === "em") marks.italic += closing ? -1 : 1;
    else if (tag === "u") marks.underline += closing ? -1 : 1;
    else if (tag === "a") href = closing ? null : decode(/href="([^"]*)"/i.exec(attributes)?.[1] ?? "") || null;
    else if (tag === "br") { open({ type: "p", runs: [] }); block = null; }
    else if (tag === "ul" || tag === "ol") {
      list = closing ? null : tag === "ol" ? "ol" : /data-type="checkbox"/i.test(attributes) ? "check" : "ul";
      number = 0;
      block = null;
    } else if (tag === "li") {
      if (closing) block = null;
      else if (list === "check") open({ type: "check", runs: [], checked: /\bchecked\b/i.test(attributes), index: checks++ });
      else if (list === "ol") open({ type: "ol", runs: [], number: ++number });
      else open({ type: "ul", runs: [] });
    } else if (tag === "p") {
      // A paragraph inside a list item belongs to that item.
      if (!list) { if (closing) block = null; else open({ type: "p", runs: [] }); }
    } else if (/^h[1-6]$/.test(tag)) {
      if (closing) block = null; else open({ type: tag === "h1" ? "h1" : tag === "h2" ? "h2" : "h3", runs: [] });
    }
  }
  return blocks;
}

export function plainText(html: string): string {
  return parseRich(html).map((block) => {
    const text = block.runs.map((run) => run.text).join("");
    if (block.type === "ul") return `• ${text}`;
    if (block.type === "ol") return `${block.number}. ${text}`;
    if (block.type === "check") return `${block.checked ? "☑" : "☐"} ${text}`;
    return text;
  }).join("\n").trim();
}

/** Opens an older plain note in the editor without changing what it says. */
export function fromPlain(text: string): string {
  return `<html>\n${text.split("\n").map((line) => line ? `<p>${escape(line)}</p>` : "<br>").join("\n")}\n</html>`;
}

/** Ticks or unticks one checklist item, leaving everything else byte for byte. */
export function toggleCheck(html: string, index: number): string {
  let inChecklist = false;
  let seen = 0;
  return html.replace(/<\/?(ul|li)\b[^>]*>/gi, (tag) => {
    if (/^<ul\b/i.test(tag)) inChecklist = /data-type="checkbox"/i.test(tag);
    else if (/^<\/ul/i.test(tag)) inChecklist = false;
    else if (inChecklist && /^<li\b/i.test(tag) && seen++ === index) {
      return /\bchecked\b/i.test(tag) ? "<li>" : "<li checked>";
    }
    return tag;
  });
}

/** The formatted form, unless the plain text has since been changed some other way. */
export const currentRich = (rich: string | null | undefined, text: string | null | undefined): string | null =>
  rich && plainText(rich) === (text ?? "").trim() ? rich : null;

/** Only ordinary web and mail links are opened. */
export function linkTarget(value: string): string | null {
  const text = value.trim();
  if (!text || /\s/.test(text)) return null;
  if (/^(https?:\/\/|mailto:)/i.test(text)) return text;
  return /^[a-z][a-z0-9+.-]*:/i.test(text) ? null : `https://${text}`;
}
