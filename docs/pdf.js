// A minimal PDF writer: rectangles, images and text, with the Helvetica font that all the PDF readers have.

// Characters of the PDF encoding (Windows-1252) that don't have the same code in Unicode
const SPECIAL_CODES = new Map(
  [..."€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ"].map((char, i) => [char, 0x80 + i])
);

/** The coordinates start at the top left corner of the page, in points (1/72 inch). */
export class PdfDocument {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.pages = []; // drawing commands of each page
    this.images = []; // { data, width, height } of the JPEG images
  }

  addPage() {
    this.pages.push([]);
  }

  rect(x, y, w, h, color) {
    this.draw(`${getRgb(color)} rg ${[x, this.height - y - h, w, h].map(format).join(" ")} re f`);
  }

  text(text, x, y, size, isBold, color) {
    const font = isBold ? "F2" : "F1";
    this.draw(`${getRgb(color)} rg BT /${font} ${format(size)} Tf ${format(x)} ${format(this.height - y)} Td <${encode(text)}> Tj ET`);
  }

  /** Draw a canvas, as a JPEG image. */
  image(canvas, x, y, w, h) {
    const data = atob(canvas.toDataURL("image/jpeg", 0.9).split(",")[1]);
    this.images.push({ data, width: canvas.width, height: canvas.height });
    this.draw(`q ${[w, 0, 0, h, x, this.height - y - h].map(format).join(" ")} cm /I${this.images.length} Do Q`);
  }

  draw(command) {
    this.pages[this.pages.length - 1].push(command);
  }

  toBlob() {
    // objects 1 to 4, then 2 objects for each page, then the images
    const pageIds = this.pages.map((_, i) => 5 + 2 * i);
    const firstImageId = 5 + 2 * this.pages.length;
    const imageNames = this.images.map((_, i) => `/I${i + 1} ${firstImageId + i} 0 R`).join(" ");
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    ];
    this.pages.forEach((commands, i) => {
      const content = commands.join("\n");
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.width} ${this.height}] ` +
          `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${imageNames} >> >> /Contents ${pageIds[i] + 1} 0 R >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
      );
    });

    for (const { data, width, height } of this.images) {
      objects.push(
        `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB ` +
          `/BitsPerComponent 8 /Filter /DCTDecode /Length ${data.length} >>\nstream\n${data}\nendstream`
      );
    }

    // each character is one byte, so the length of the text is its size in the file
    let file = "%PDF-1.4\n";
    const positions = objects.map((object, i) => {
      const position = file.length;
      file += `${i + 1} 0 obj\n${object}\nendobj\n`;
      return position;
    });
    const tablePosition = file.length;
    file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    file += positions.map((position) => `${String(position).padStart(10, "0")} 00000 n \n`).join("");
    file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${tablePosition}\n%%EOF\n`;
    const bytes = Uint8Array.from(file, (char) => char.charCodeAt(0));
    return new Blob([bytes], { type: "application/pdf" });
  }
}

/** "#ff0000" -> "1 0 0" */
const getRgb = (color) => [1, 3, 5].map((i) => format(parseInt(color.slice(i, i + 2), 16) / 255)).join(" ");

const format = (number) => String(Math.round(number * 1000) / 1000);

/** Text in hexadecimal. A character that doesn't exist in the font loses its accent, or becomes a "?". */
function encode(text) {
  return [...text.normalize("NFC")]
    .map((char) => {
      const code = getCode(char) ?? getCode(char.normalize("NFD")[0]) ?? 0x3f;
      return code.toString(16).padStart(2, "0");
    })
    .join("");
}

function getCode(char) {
  const code = char.codePointAt(0);
  if ((code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0xff)) return code;
  return SPECIAL_CODES.get(char);
}
