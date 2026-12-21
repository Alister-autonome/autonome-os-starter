/**
 * A Word document (.docx: Office Open XML in a ZIP) built in the Worker from
 * the same Markdown a Google Doc is made from (document-markdown.ts):
 * headings, paragraphs, bold, italic and code runs, bulleted and numbered
 * lists (nested), tables, quotes, rules and hyperlinks. The minimum Word,
 * OneDrive's viewer and LibreOffice need, and nothing else: no macros, no
 * embedded objects, no remote images, no fields.
 *
 * Every piece of text is XML-escaped where it is written, and a character
 * XML 1.0 doesn't allow (most control characters) is dropped, so nothing in
 * the Markdown can become markup or break the file. A hyperlink is only ever
 * an http(s) or mailto address (safeHref), written as an external
 * relationship whose target is escaped as an attribute.
 */
import { inlineText, parseMarkdown, type Block, type Inline } from "./document-markdown";
import { writeStoredZip } from "./zip-store";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Text for an XML text node or attribute: escaped, and with every character XML 1.0 forbids removed. */
export function xmlText(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]/g, "")
      .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;")
  );
}

const W_NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  link?: boolean;
}

/** What one document needs beyond its body: its hyperlinks and its numbered lists. */
class Builder {
  readonly links: string[] = [];
  /** One numbering instance per ordered list, so each starts again from its own number. */
  readonly orderedLists: number[] = [];

  linkId(href: string): string {
    this.links.push(href);
    return `rIdLink${this.links.length}`;
  }

  orderedNum(start: number): number {
    this.orderedLists.push(start);
    // numId 1 is the bullets; ordered lists are 2, 3, ...
    return this.orderedLists.length + 1;
  }
}

function runXml(text: string, style: RunStyle): string {
  if (!text) return "";
  const props: string[] = [];
  if (style.link) props.push('<w:rStyle w:val="Hyperlink"/>');
  if (style.code) props.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>');
  if (style.bold) props.push("<w:b/><w:bCs/>");
  if (style.italic) props.push("<w:i/><w:iCs/>");
  const rPr = props.length ? `<w:rPr>${props.join("")}</w:rPr>` : "";
  return `<w:r>${rPr}<w:t xml:space="preserve">${xmlText(text)}</w:t></w:r>`;
}

function inlinesXml(inlines: readonly Inline[], style: RunStyle, b: Builder): string {
  return inlines
    .map((x) => {
      switch (x.t) {
        case "text":
          return runXml(x.v, style);
        case "code":
          return runXml(x.v, { ...style, code: true });
        case "strong":
          return inlinesXml(x.c, { ...style, bold: true }, b);
        case "em":
          return inlinesXml(x.c, { ...style, italic: true }, b);
        case "br":
          return "<w:r><w:br/></w:r>";
        case "link":
          // A link inside a link isn't one: the inner text keeps the outer link.
          if (style.link) return inlinesXml(x.c, style, b);
          return `<w:hyperlink r:id="${b.linkId(x.href)}" w:history="1">${inlinesXml(x.c, { ...style, link: true }, b)}</w:hyperlink>`;
        default:
          return "";
      }
    })
    .join("");
}

function paragraph(content: string, pPr = ""): string {
  return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${content}</w:p>`;
}

function listXml(block: Extract<Block, { t: "list" }>, level: number, b: Builder): string {
  const numId = block.ordered ? b.orderedNum(block.start) : 1;
  const ilvl = Math.min(level, 8);
  return block.items
    .map((item) => {
      const own = paragraph(inlinesXml(item.c, {}, b), `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`);
      const nested = item.children.map((child) => (child.t === "list" ? listXml(child, level + 1, b) : blocksXml([child], b))).join("");
      return own + nested;
    })
    .join("");
}

function tableXml(block: Extract<Block, { t: "table" }>, b: Builder): string {
  const columns = Math.max(1, block.head.length);
  // A page's text width (A4/Letter with Word's default margins) shared by the columns.
  const width = Math.floor(9000 / columns);
  const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`;
  const borders = `<w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders>`;
  const cell = (c: Inline[], header: boolean) =>
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${paragraph(inlinesXml(c, header ? { bold: true } : {}, b))}</w:tc>`;
  const head = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${block.head.map((c) => cell(c, true)).join("")}</w:tr>`;
  const rows = block.rows.map((r) => `<w:tr>${r.map((c) => cell(c, false)).join("")}</w:tr>`).join("");
  const grid = `<w:tblGrid>${Array.from({ length: columns }, () => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid>`;
  // A paragraph after a table keeps two tables in a row (or a table at the very end) apart.
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${borders}<w:tblLook w:val="04A0"/></w:tblPr>${grid}${head}${rows}</w:tbl>${paragraph("")}`;
}

function blocksXml(blocks: readonly Block[], b: Builder, quoted = false): string {
  const quote = quoted ? '<w:pStyle w:val="Quote"/>' : "";
  return blocks
    .map((block) => {
      switch (block.t) {
        case "heading":
          return paragraph(inlinesXml(block.c, {}, b), `<w:pStyle w:val="Heading${Math.min(Math.max(block.level, 1), 6)}"/>`);
        case "para":
          return paragraph(inlinesXml(block.c, {}, b), quote);
        case "list":
          return listXml(block, 0, b);
        case "table":
          return tableXml(block, b);
        case "code":
          return block.v
            .split("\n")
            .map((line) => paragraph(runXml(line, { code: true }), '<w:pStyle w:val="Code"/>'))
            .join("");
        case "quote":
          return blocksXml(block.c, b, true);
        case "hr":
          return paragraph("", '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr>');
        default:
          return "";
      }
    })
    .join("");
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;

const PACKAGE_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;

const APP_PROPS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Autonome</Application></Properties>`;

function heading(level: number, size: number): string {
  return `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${level <= 2 ? 360 : 240}" w:after="120"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W_NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-AU"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading(1, 36)}${heading(2, 30)}${heading(3, 26)}${heading(4, 24)}${heading(5, 22)}${heading(6, 22)}<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:contextualSpacing/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="29"/><w:qFormat/><w:pPr><w:ind w:left="567"/></w:pPr><w:rPr><w:i/><w:iCs/><w:color w:val="555555"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style></w:styles>`;

function levels(kind: "bullet" | "decimal"): string {
  const bullets = ["•", "◦", "▪"];
  return Array.from({ length: 9 }, (_, i) => {
    const text = kind === "bullet" ? bullets[i % 3] : `%${i + 1}.`;
    const format = kind === "bullet" ? "bullet" : i % 3 === 1 ? "lowerLetter" : i % 3 === 2 ? "lowerRoman" : "decimal";
    return `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
  }).join("");
}

function numberingXml(orderedStarts: readonly number[]): string {
  const ordered = orderedStarts
    .map(
      (start, i) =>
        `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${Math.max(1, Math.floor(start))}"/></w:lvlOverride></w:num>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering ${W_NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels("bullet")}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels("decimal")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${ordered}</w:numbering>`;
}

function documentRels(links: readonly string[]): string {
  const linkRels = links
    .map((href, i) => `<Relationship Id="rIdLink${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlText(href)}" TargetMode="External"/>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${linkRels}</Relationships>`;
}

function coreProps(title: string, when: Date): string {
  const stamp = when.toISOString().replace(/\.\d{3}Z$/, "Z");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlText(title)}</dc:title><dc:creator>Autonome</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified></cp:coreProperties>`;
}

/** The document body's XML for some Markdown, with what it needs alongside (for the checks as much as the builder). */
export function documentXml(markdown: string): { xml: string; links: string[]; orderedLists: number[] } {
  const b = new Builder();
  const body = blocksXml(parseMarkdown(markdown), b) || paragraph("");
  const sect = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';
  return { xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W_NS}><w:body>${body}${sect}</w:body></w:document>`, links: b.links, orderedLists: b.orderedLists };
}

/** A whole .docx for some Markdown: the bytes to upload. */
export function markdownToDocx(markdown: string, title: string, when: Date = new Date()): Uint8Array {
  const encoder = new TextEncoder();
  const { xml, links, orderedLists } = documentXml(markdown);
  return writeStoredZip(
    [
      { name: "[Content_Types].xml", data: encoder.encode(CONTENT_TYPES) },
      { name: "_rels/.rels", data: encoder.encode(PACKAGE_RELS) },
      { name: "word/document.xml", data: encoder.encode(xml) },
      { name: "word/_rels/document.xml.rels", data: encoder.encode(documentRels(links)) },
      { name: "word/styles.xml", data: encoder.encode(STYLES) },
      { name: "word/numbering.xml", data: encoder.encode(numberingXml(orderedLists)) },
      { name: "docProps/core.xml", data: encoder.encode(coreProps(title, when)) },
      { name: "docProps/app.xml", data: encoder.encode(APP_PROPS) },
    ],
    when,
  );
}

/** The plain text of some Markdown, as a document would read it (for checks). */
export function markdownPlainText(markdown: string): string {
  const walk = (blocks: readonly Block[]): string[] =>
    blocks.flatMap((b) => {
      switch (b.t) {
        case "heading":
        case "para":
          return [inlineText(b.c)];
        case "list":
          return b.items.flatMap((i) => [inlineText(i.c), ...walk(i.children)]);
        case "table":
          return [b.head.map(inlineText).join(" | "), ...b.rows.map((r) => r.map(inlineText).join(" | "))];
        case "code":
          return [b.v];
        case "quote":
          return walk(b.c);
        default:
          return [];
      }
    });
  return walk(parseMarkdown(markdown)).join("\n");
}
