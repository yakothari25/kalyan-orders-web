const outputDpi = 300;
const mmPerInch = 25.4;

export async function createLabelFile(label, { width, height, copies, name, format }) {
  await import("./html-to-image.js");
  await document.fonts.ready;
  const bounds = label.getBoundingClientRect();
  const canvas = await globalThis.htmlToImage.toCanvas(label, {
    width: bounds.width,
    height: bounds.height,
    canvasWidth: Math.round(width * outputDpi / mmPerInch),
    canvasHeight: Math.round(height * outputDpi / mmPerInch),
    pixelRatio: 1,
    backgroundColor: "#fff",
    skipFonts: true,
  });
  const image = await new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG encoding failed.")), "image/png");
  });

  let file = image;
  if (format === "pdf") {
    await import("./jspdf.js");
    const { jsPDF } = globalThis.jspdf;
    const orientation = width > height ? "landscape" : "portrait";
    const pageSize = [width, height];
    const pdf = new jsPDF({ unit: "mm", format: pageSize, orientation, compress: true, precision: 6 });
    const imageData = new Uint8Array(await image.arrayBuffer());
    for (let index = 0; index < copies; index++) {
      if (index > 0) pdf.addPage(pageSize, orientation);
      pdf.addImage(imageData, "PNG", 0, 0, width, height, "label", "FAST");
    }
    file = pdf.output("blob");
  }

  const safeName = name.replace(/[<>:"/\\|?*\p{Cc}]/gu, "_").replace(/\s+/gu, "-").slice(0, 72);
  return new File([file], `label-${safeName}.${format}`, { type: file.type });
}
