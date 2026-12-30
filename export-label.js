import { barcodeImage } from './barcode.js';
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

  return labelFile(file,name,format);
}

function labelFile(file,name,format) {
  const safeName = name.replace(/[<>:"/\\|?*\p{Cc}]/gu, "_").replace(/\s+/gu, "-").slice(0, 72);
  return new File([file], `label-${safeName}.${format}`, { type: file.type });
}

// Canvas encoders omit physical dimensions or use screen resolution. Replace
// any pHYs chunk before IDAT with 11811 pixels/metre on both axes (300 dpi).
async function stickerPng(canvas) {
  const blob = await new Promise((ok,fail)=>canvas.toBlob(data=>data ? ok(data) : fail(new Error('PNG export failed.')), 'image/png'));
  const bytes = new DataView(await blob.arrayBuffer());
  const density = new Uint8Array([
    0,0,0,9, 0x70,0x48,0x59,0x73, 0,0,0x2e,0x23, 0,0,0x2e,0x23, 1, 0x78,0xa5,0x3f,0x76
  ]);
  for (let offset=8; offset+12<=bytes.byteLength; offset+=12+bytes.getUint32(offset)) {
    const type = bytes.getUint32(offset+4);
    if (type===0x70485973 || type===0x49444154) {
      const resume = type===0x70485973 ? offset+12+bytes.getUint32(offset) : offset;
      return new Blob([blob.slice(0,offset),density,blob.slice(resume)],{type:'image/png'});
    }
  }
  throw new Error('PNG image data missing.');
}

export async function createBarcodeFile(pages, {width,height,orientation}, name, format) {
  const portrait = orientation === 'portrait';
  const large = pages[0].layout === '50x75';
  if (format !== 'pdf') {
    const single = large || format === 'single';
    const canvas = barcodeImage(pages[0],portrait,single,outputDpi);
    const blob = await stickerPng(canvas);
    return labelFile(blob,(large?'50x75-':single?'50x25-':'3up-')+name,'png');
  }
  await import('./jspdf.js');
  const size = [width,height];
  const pdf = new globalThis.jspdf.jsPDF({unit:'mm',format:size,orientation,compress:true,precision:6});
  let last, data, alias;
  pages.forEach((page,i)=>{
    if (i) pdf.addPage(size,orientation);
    if (last?.row !== page.row || last.count !== page.count) {
      data = barcodeImage(page,portrait).toDataURL();
      alias = 'sheet'+i;
      last = page;
    }
    pdf.addImage(data,'PNG',0,0,width,height,alias,'FAST');
  });
  return labelFile(pdf.output('blob'),(large?'50x75-':'3up-')+name,'pdf');
}
