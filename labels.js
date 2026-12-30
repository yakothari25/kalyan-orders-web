import { batchDefaults, code128, findProduct, labelPageSize, labelProducts, matchLabel, normalizeProductName, parseQuantity, readCatalog } from "./label.js";
import { createBarcodeFile, createLabelFile } from "./export-label.js";
import { barcodeStock, barcodeImage, barcodePlan, barcodeProblem, barcodeFormats, barcodeSpec, installPending } from "./barcode.js";
import { filterPrintHistory, printRecord, historyFormat } from "./label-history.js";

export function createLabels(loadCatalog, history) {
  const section = document.querySelector("#labels");
  const form = document.querySelector("#label-form");
  const field = name => form.elements.namedItem(name);
  const preview = document.querySelector("#preview");
  const surface = document.querySelector("#preview-surface");
  const printOutput = document.querySelector("#print-output");
  const pageSize = document.querySelector("#page-size");
  const labelStatus = document.querySelector("#label-status");
  const exportButtons = document.querySelectorAll("[data-label-export]");
  const exportResult = document.querySelector("#export-result");
  const exportDownload = document.querySelector("#export-download");
  const exportShare = document.querySelector("#export-share");
  const isAndroid = navigator.userAgentData?.platform === "Android" || /\bAndroid\b/i.test(navigator.userAgent);
  const catalogs = { products: new Map(), nutrition: new Map() };
  const unitPriceFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3, minimumFractionDigits: 3 });
  let labelRevision = 0;
  let labelSignature = "";
  let preparedFile = null;
  let layout = "";
  const stockHint = document.querySelector("#stock-hint");
  const standardHint = stockHint.textContent;
  const formatButtons = section.querySelectorAll("[data-layout]");
  const savedCopies = new Map();
  let standardSize;

  function selectFormat(next) {
    if (layout === next) return;
    savedCopies.set(layout,field("copies").value);
    if (!layout) standardSize = {width:field("width").value,height:field("height").value};
    layout = next;
    const spec = layout && barcodeSpec(layout);
    for (const button of formatButtons) button.setAttribute("aria-pressed",String(button.dataset.layout === layout));
    document.querySelector("#barcode-help").hidden = layout !== "3-up";
    document.querySelector("#large-help").hidden = layout !== "50x75";
    document.querySelector("#copies-label").textContent = layout === "3-up" ? "Stickers" : "Copies";
    for (const block of form.querySelectorAll("[data-full]")) {
      block.hidden = !!layout;
      for (const input of block.querySelectorAll("input,select,textarea")) input.disabled = !!layout;
    }
    const original = savedCopies.get("");
    field("copies").value = savedCopies.get(layout) ?? (original === "1" ? spec.slots : original);
    field("copies").max = layout ? spec.limit : 100;
    if (!layout) stockHint.textContent = standardHint;
    document.querySelector("#barcode-paper").hidden = !layout;
    for (const name of ["width","height"]) {
      field(name).value = (layout ? barcodeStock : standardSize)[name];
      field(name).readOnly = !!layout;
      field(name).closest("label").hidden = !!layout;
    }
    updatePreview();
  }
  for (const button of formatButtons) button.onclick = () => selectFormat(button.dataset.layout);

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function status(node, message, error = false) {
    node.textContent = message;
    node.dataset.error = String(error);
  }

  function dateLabel(value, format) {
    if (format === "mm-yy" && value) {
      const [year, month] = value.split("-");
      return month + "/" + year.slice(-2);
    }
    return value.split("-").reverse().join("/");
  }

  function renderLabel(label, values, barcode) {
    const head = element("div", "label-head");
    const hindi = element("p", "label-hindi", values.hindiName);
    hindi.lang = "hi";
    head.append(element("p", "label-name", values.name || "Product name"), hindi);

    const details = element("div", "label-details");
    const left = element("div", "label-left");
    const nutrients = catalogs.nutrition.get(values.nutritionId);
    const note = values.note;
    if (nutrients?.length) {
      const table = element("table", "label-nutrition");
      table.append(element("caption", "", "Nutritional information (approx.) per 100 g"));
      const rows = table.createTBody();
      for (const [name, value] of nutrients) {
        const row = rows.insertRow();
        const heading = element("th", "", name);
        heading.scope = "row";
        row.append(heading, element("td", "", value));
      }
      left.append(table);
    }
    if (note) left.append(element("p", "label-note", note));

    const right = element("div", "label-right");
    const quantity = parseQuantity(values.weight);
    const price = values.price === "" ? NaN : Number(values.price);
    const unitPrice = quantity && Number.isFinite(price / quantity.amount)
      ? "₹" + unitPriceFormat.format(price / quantity.amount) + " per " + quantity.unit : "—";
    const priceBlock = element("p", "");
    for (const line of [
      "NET QTY · " + (values.weight || "—"),
      "MRP · " + (Number.isFinite(price) ? "₹" + price.toFixed(2) : "—"),
      "(including GST)",
      "USP · " + unitPrice,
    ]) priceBlock.append(element("span", "", line));
    right.append(priceBlock);
    for (const [title, value] of [
      ["BATCH NO.", values.batch],
      ["MFG. DATE", dateLabel(values.manufactured, values.dateFormat)],
      ["USE BY", dateLabel(values.useBy, values.dateFormat)],
    ]) {
      const block = element("p", "");
      block.append(element("strong", "", title), element("span", "", value || "—"));
      right.append(block);
    }
    details.append(left, right);

    const barcodeBox = element("div", "label-barcode");
    const canvas = element("canvas");
    canvas.setAttribute("aria-hidden", "true");
    barcodeBox.append(canvas, element("p", "label-code", values.itemCode || "Item code"));
    if (barcode) {
      const pixelsPerModule = 8;
      canvas.width = barcode.length * pixelsPerModule;
      canvas.height = 128;
      const context = canvas.getContext("2d");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = "#000";
      for (let i = 0; i < barcode.length; i++) {
        if (barcode[i] === "1") context.fillRect(i * pixelsPerModule, 0, pixelsPerModule, canvas.height);
      }
    }

    const footer = element("div", "label-footer");
    for (const [title, value] of [["UDYAM NO.", values.udyam], ["FSSAI LICENCE NO.", values.fssai]]) {
      const registration = element("p");
      registration.append(element("strong", "", title), document.createElement("br"), value || "—");
      footer.append(registration);
    }
    const marketer = [
      values.seller && "MKT BY " + values.seller,
      values.address,
      values.email && "Email " + values.email,
      values.phone && "Customer care " + values.phone,
    ].filter(Boolean).join("\n");
    if (marketer) footer.append(element("p", "marketer", marketer));
    label.replaceChildren(head, details, barcodeBox, footer);
  }

  function getDimensions() {
    const width = field("width");
    const height = field("height");
    return {
      width: width.validity.valid ? width.valueAsNumber : Number(width.defaultValue),
      height: height.validity.valid ? height.valueAsNumber : Number(height.defaultValue),
    };
  }

  function fitPreview() {
    if (section.hidden || !surface.clientWidth) return;
    const style = getComputedStyle(surface);
    const inset = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const verticalInset = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const scale = Math.max(0, Math.min(layout ? 2 : 1, (surface.clientWidth - inset) / preview.offsetWidth, 400 / preview.offsetHeight));
    surface.style.setProperty("--preview-scale", scale);
    surface.style.height = Math.ceil(preview.offsetHeight * scale + verticalInset) + "px";
  }

  function clearPreparedFile() {
    if (!preparedFile) return;
    const url = exportDownload.href;
    preparedFile = null;
    exportResult.hidden = true;
    exportDownload.removeAttribute("href");
    // A download already handed to the browser may still be reading the URL.
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function updatePreview() {
    const values = Object.fromEntries(Array.from(new FormData(form), ([name, value]) => [name, value.trim()]));
    const signature = JSON.stringify([layout, values, catalogs.nutrition.get(values.nutritionId)]);
    const labelChanged = signature !== labelSignature;
    if (labelChanged) {
      labelSignature = signature;
      labelRevision++;
      clearPreparedFile();
    }
    const { width, height } = getDimensions();
    const large = layout === "50x75";
    document.querySelector("#label-dimensions").textContent = large ? "50 × 75 mm" : width + " × " + height + " mm";
    preview.style.setProperty("--label-width", (large ? 50 : width) + "mm");
    preview.style.setProperty("--label-height", (large ? 75 : height) + "mm");
    preview.classList.toggle("barcode-sheet", !!layout);
    field("name").setCustomValidity(field("name").value && !values.name ? "Enter a product name." : "");
    field("itemCode").setCustomValidity("");
    if (layout) {
      const {slots} = barcodeSpec(layout);
      const copies = Number(values.copies);
      const pages = Math.ceil(copies / slots);
      const row = {...values,copies};
      let error = barcodeProblem(row,layout);
      if (!error) {
        try { preview.replaceChildren(sheetImage({row,layout,count:Math.min(slots,copies)},false,large)); }
        catch (reason) { error = reason.message; }
      }
      if (error) preview.replaceChildren(element("p","barcode-placeholder","Enter a product name, item code, MRP and quantity to preview the sheet."));
      stockHint.textContent = (field("copies").validity.valid ? pages + (pages === 1 ? " sheet. " : " sheets. ") : "") +
        "Print at 100% on 76 × 51 mm stock. PDF includes all sheets." + (large ? "" : " PNG saves the first sheet.");
      fitPreview();
      if (labelChanged || error) status(labelStatus, values.name && values.itemCode && values.price ? error : "", !!error);
      return {layout,values,width,height,error};
    }
    field("weight").setCustomValidity(values.weight && !parseQuantity(values.weight)
      ? "Enter a positive quantity in g, kg, ml, litres or pieces." : "");
    for (const name of ["batch", "udyam"]) {
      field(name).setCustomValidity(field(name).value && !values[name] ? "Enter a value." : "");
    }
    field("useBy").setCustomValidity(values.useBy && values.manufactured && field("useBy").valueAsNumber < field("manufactured").valueAsNumber
      ? "The use-by date must be on or after the manufacture date." : "");
    field("nutritionId").setCustomValidity(values.nutritionId && !catalogs.nutrition.has(values.nutritionId)
      ? "Enter a matching nutrition ID, load a nutrition CSV or clear this field." : "");
    let barcode = "";
    let barcodeError = "";
    if (field("itemCode").value) {
      try {
        barcode = code128(values.itemCode);
      } catch (error) {
        barcodeError = error.message;
      }
    }
    renderLabel(preview, values, barcode);
    fitPreview();
    if (barcode && 0.95 * (width - 6) / barcode.length < 0.19) {
      barcodeError = "The barcode is too dense for this label. Use a shorter item code or a wider label.";
    }
    field("itemCode").setCustomValidity(barcodeError);
    const overflow = [preview, ...preview.querySelectorAll(".label-left, .label-right")].some(
      part => part.scrollHeight > part.clientHeight + 1 || part.scrollWidth > part.clientWidth + 1,
    );
    const error = barcodeError || (overflow ? "Some label text does not fit. Increase the label size or shorten the text." : "");
    if (labelChanged || error) status(labelStatus, error, Boolean(error));
    return { values, barcode, width, height, error };
  }

  let autofilled = null;
  let autofilledName = "";
  function selectProduct(chosen) {
    const name = normalizeProductName(field("name").value);
    const product = chosen || findProduct(catalogs.products, field("name").value);
    if (product === autofilled) return;
    if (product) {
      for (const [key, value] of Object.entries(product)) {
        if (name !== autofilledName || !autofilled || field(key).value === autofilled[key]) field(key).value = value;
      }
    } else if (autofilled) {
      for (const [name, value] of Object.entries(autofilled)) {
        if (field(name).value === value) field(name).value = "";
      }
    }
    autofilled = product;
    autofilledName = product ? name : "";
  }

  function resetBatch() {
    const {batch, useBy} = batchDefaults(field("manufactured").value);
    field("batch").value = batch;
    field("useBy").value = useBy;
  }

  function updateFromField({ target, type }) {
    if (target.form !== form) return;
    if (target === field("manufactured")) resetBatch();
    if (target === field("name")) {
      const query = target.value.trim();
      const match = type === "change" && query && [...catalogs.products].filter(([,p]) => p.itemCode === query);
      if (match?.length === 1) target.value = match[0][0];
      selectProduct();
    }
    updatePreview();
  }
  document.addEventListener("input", updateFromField);
  document.addEventListener("change", updateFromField);

  form.addEventListener("invalid", ({ target }) => {
    const details = target.closest("details");
    if (details) details.open = true;
  }, true);

  const desktopPrint = document.querySelector("#desktop-print");
  let printJob;
  const confirmBrowserPrint = installHistory(history, labelStatus);
  function pagesFor(job, copies) {
    return barcodePlan(job.pending || [{...job.values,copies:Number(copies)}],job.layout);
  }
  function sheetImage(part, portrait = false, single = false) {
    const img = element("img");
    img.src = barcodeImage(part, portrait, single).toDataURL();
    img.alt = part.row.name + " · " + part.count + " × " + part.row.itemCode;
    return img;
  }
  function makeBarcodePage(part,page) {
    const label = element("article","label barcode-sheet");
    if (part.layout === "3-up") label.classList.add("three-up");
    label.style.setProperty("--label-width", page.width + "mm");
    label.style.setProperty("--label-height", page.height + "mm");
    label.append(sheetImage(part,page.orientation === "portrait"));
    return label;
  }
  function makeLabelPage({values, barcode, width, height}, page) {
    const label = element("article", "label");
    label.style.setProperty("--label-width", width + "mm");
    label.style.setProperty("--label-height", height + "mm");
    renderLabel(label, values, barcode);
    if (!page.rotated) return label;
    const sheet = element("div", "turned-label");
    sheet.style.width = page.width + "mm";
    sheet.style.height = page.height + "mm";
    sheet.append(label);
    return sheet;
  }
  function renderPrintPages(job, copies, orientation) {
    const page = labelPageSize(job, orientation);
    pageSize.textContent = `@page { size: ${page.width}mm ${page.height}mm; margin: 0; }`;
    const pages = document.createDocumentFragment();
    if (job.layout) {
      let last, sheet;
      for (const part of pagesFor(job,copies)) {
        if (last?.row !== part.row || last.count !== part.count) {
          sheet = makeBarcodePage(part,page);
          last = part;
        }
        pages.append(sheet.cloneNode(true));
      }
    } else {
      for (let i = 0; i < copies; i++) pages.append(makeLabelPage(job, page));
    }
    printOutput.replaceChildren(pages);
  }
  function clearPrintPages() {
    printOutput.replaceChildren();
    pageSize.textContent = "";
  }
  if (desktopPrint) {
    const stage = desktopPrint.querySelector(".print-sheet");
    const orientation = desktopPrint.querySelector("#print-orientation");
    const selected = () => orientation.querySelector(":checked").value;
    const copies = desktopPrint.querySelector("#print-copies");
    const prev = desktopPrint.querySelector("#sheet-prev");
    const next = desktopPrint.querySelector("#sheet-next");
    let sheetIndex = 0;
    function fitSheet() {
      const paper = stage.firstElementChild;
      if (!desktopPrint.open || !paper?.offsetWidth || !paper.offsetHeight) return;
      const zoom = Math.min((stage.clientWidth - 56) / paper.offsetWidth, (stage.clientHeight - 56) / paper.offsetHeight);
      paper.style.setProperty("--print-zoom", zoom);
    }
    function showSheet() {
      if (!printJob) return;
      const page = labelPageSize(printJob, selected());
      desktopPrint.querySelector("#print-stock").textContent = page.width + " × " + page.height + " mm";
      const sheets = printJob.layout ? pagesFor(printJob,copies.validity.valid ? copies.value : printJob.values.copies) : [];
      desktopPrint.querySelector("#sheet-pages").hidden = sheets.length < 2;
      if (sheets.length) {
        sheetIndex = Math.min(sheets.length-1, Math.max(sheetIndex,0));
        prev.disabled = sheetIndex === 0;
        next.disabled = sheetIndex === sheets.length-1;
        desktopPrint.querySelector("#sheet-number").textContent = "Sheet " + (sheetIndex+1) + " of " + sheets.length;
        stage.replaceChildren(makeBarcodePage(sheets[sheetIndex],page));
      } else stage.replaceChildren(makeLabelPage(printJob, page));
      fitSheet();
    }
    prev.onclick = () => { sheetIndex--; showSheet(); };
    next.onclick = () => { sheetIndex++; showSheet(); };
    copies.addEventListener("input", () => { if (printJob?.layout) showSheet(); });
    new ResizeObserver(fitSheet).observe(stage);
    orientation.addEventListener("change", showSheet);
    desktopPrint.addEventListener("preview-label", () => {
      sheetIndex = 0;
      copies.value = printJob.values.copies;
      orientation.querySelector("input[checked]").checked = true;
      showSheet();
    });
    desktopPrint.addEventListener("save-label-pdf", () => {
      exportLabel("pdf",selected(),{...printJob,values:{...printJob.values,copies:copies.value}});
    });
    desktopPrint.addEventListener("prepare-label-pages", () => {
      if (printJob && copies.validity.valid) renderPrintPages(printJob, copies.valueAsNumber, selected());
    });
    desktopPrint.addEventListener("close", () => {
      if (desktopPrint.open) return;
      printJob = null;
      delete desktopPrint.dataset.plan;
      stage.replaceChildren();
      clearPrintPages();
    });
    desktopPrint.addEventListener("clear-label-pages", clearPrintPages);
  } else window.addEventListener("afterprint", () => {
    clearPrintPages();
    if (!printJob) return;
    const job = printJob;
    printJob = null;
    try {
      const records = (job.pending || [job.values]).map(row=>printRecord(row,{
        copies:Number(row.copies),width:job.width,height:job.height,layout:job.layout
      }));
      confirmBrowserPrint(records,job.pending);
    } catch {
      status(labelStatus, "Could not prepare the history entry. Check the label details.", true);
    }
  });
  document.addEventListener("keydown", event => {
    if (section.hidden || !event.ctrlKey || event.key.toLowerCase() !== "p") return;
    event.preventDefault();
    if (!document.querySelector("dialog[open]") && !section.inert) form.requestSubmit();
  });

  async function launch(job) {
    if (desktopPrint ? desktopPrint.open : printJob) return;
    printJob = job;
    const copies = Number(job.values.copies);
    if (desktopPrint) {
      desktopPrint.dataset.plan = JSON.stringify({
        width:job.width,height:job.height,copies,max:job.layout ? barcodeSpec(job.layout).limit : 100,
        layout:job.layout,pending:job.pending
      });
      desktopPrint.dispatchEvent(new Event("preview-label"));
      return;
    }
    try {
      renderPrintPages(job,copies);
      if (job.layout) await Promise.all([...printOutput.querySelectorAll("img")].map(img=>img.decode()));
      window.print();
    } catch {
      printJob = null;
      clearPrintPages();
      status(labelStatus,"Could not prepare the print preview. Check your label details.",true);
    }
  }
  installPending(history.pending, (pending,format) => launch({
    ...barcodeStock,layout:format,pending,
    values:{name:"Pending barcodes",copies:pending.reduce((n,row)=>n+row.copies,0)}
  }), !desktopPrint, () => layout);
  form.addEventListener("submit", event => {
    event.preventDefault();
    const job = updatePreview();
    if (form.reportValidity() && !job.error) launch(job);
  });

  exportShare.addEventListener("click", async () => {
    const file = preparedFile;
    if (!file) return;
    try {
      await navigator.share({ files: [file] });
    } catch (error) {
      if (file === preparedFile && error.name !== "AbortError") {
        status(labelStatus, "Sharing is unavailable. Use the download link to save your file.", true);
      }
    }
  });

  for (const button of exportButtons) {
    button.addEventListener("click", () => exportLabel(button.dataset.labelExport));
  }

  async function exportLabel(format, orientation, fromDialog) {
    const job = fromDialog || updatePreview();
    if ((!fromDialog && !form.reportValidity()) || job.error) return;
    const page = labelPageSize(job, orientation);
    const revision = labelRevision;
    clearPreparedFile();
    for (const action of exportButtons) action.disabled = true;
    status(labelStatus, format === "pdf" ? "Preparing PDF…" : "Preparing image…");
    const exportArea = element("div", "export-layout");
    exportArea.setAttribute("aria-hidden", "true");
    try {
      let file;
      if (job.layout) {
        file = await createBarcodeFile(pagesFor(job, job.values.copies),page,job.values.name,format);
      } else {
        const label = makeLabelPage(job, page);
        exportArea.append(label);
        document.body.append(exportArea);
        file = await createLabelFile(label, { width: page.width, height: page.height, copies: Number(job.values.copies), name: job.values.name, format });
      }
      if (revision !== labelRevision) {
        if (!labelStatus.textContent) status(labelStatus, "Label changed. Export again to save the updated label.");
        return;
      }
      const fileType = format === "pdf" ? "PDF" : "PNG";
      exportDownload.href = URL.createObjectURL(file);
      exportDownload.download = file.name;
      exportDownload.textContent = `Download ${fileType}`;
      preparedFile = file;
      exportShare.hidden = typeof navigator.share !== "function" || !navigator.canShare?.({ files: [file] });
      exportResult.hidden = false;
      status(labelStatus, `${fileType} ready.`);
      // Android gets an explicit tap for the download or native share action.
      if (isAndroid) exportResult.scrollIntoView({ block: "nearest" });
      else exportDownload.click();
    } catch (error) {
      console.error("Label export failed", error);
      if (revision === labelRevision) {
        status(labelStatus, "The download could not be created. Try again or use Print labels.", true);
      }
    } finally {
      exportArea.remove();
      for (const action of exportButtons) action.disabled = false;
    }
  }

  const sourceStatus = document.querySelector("#label-source");
  const catalogMessage = document.querySelector("#catalog-message");
  const reload = document.querySelector("#label-reload");
  let loaded = false;
  let catalogSource = "Google Sheets";
  let busy = false;
  let baseProducts = [];
  let fromOrder;

  function displayCatalog() {
    for (const [name,id] of [["products","products"],["nutrition","nutrition-ids"]]) {
      const options = document.createDocumentFragment();
      for (const [key,value] of catalogs[name]) {
        const option = element("option");
        option.value = key;
        if (value.itemCode) option.label = "Item " + value.itemCode;
        options.append(option);
      }
      document.getElementById(id).replaceChildren(options);
    }
    const count = catalogs.products.size, ids = catalogs.nutrition.size;
    status(sourceStatus, catalogSource + " · " + count + (count === 1 ? " product" : " products") +
      " · " + ids + (ids === 1 ? " nutrition ID" : " nutrition IDs"));
    if (fromOrder) {
      const item = fromOrder;
      fromOrder = null;
      const found = matchLabel(catalogs.products,item.id,item.name);
      field("name").value = item.name;
      autofilled = null;
      selectProduct(found || {itemCode:item.id,price:"",weight:"",hindiName:"",nutritionId:""});
      const validUnits = Number.isInteger(item.units) && item.units > 0;
      savedCopies.set("",validUnits && item.units <= 100 ? item.units : 1);
      for (const spec of barcodeFormats) savedCopies.set(spec.id,validUnits && item.units <= spec.limit ? item.units : 1);
      field("copies").value = savedCopies.get(layout);
      resetBatch();
      if (item.units > Number(field("copies").max)) status(sourceStatus,"This order exceeds " + field("copies").max + " copies. Choose a smaller print batch.",true);
      else if (!found) status(sourceStatus,"No matching item code in the label catalog. Check the product details.",true);
    } else selectProduct();
    updatePreview();
  }

  async function load() {
    if (busy) return;
    busy = true;
    section.inert = true;
    section.setAttribute("aria-busy","true");
    status(sourceStatus,"Loading label data…");
    status(catalogMessage,"");
    let warning = "";
    try {
      const data = await loadCatalog();
      if (!data.products.length && !data.nutrition.length) throw new Error("Missing label tabs");
      catalogs.products = labelProducts(baseProducts,data.products);
      catalogs.nutrition = new Map(data.nutrition);
      catalogSource = "Google Sheets";
      if (!data.products.length || !data.nutrition.length) warning = "Some label data is unavailable. Check the catalog settings.";
      loaded = true;
    } catch {
      if (!loaded) catalogs.products = labelProducts(baseProducts,[]);
      warning = "Could not refresh label data. Check all fields or choose a CSV under Catalog settings.";
    } finally {
      busy = false;
      section.inert = false;
      section.removeAttribute("aria-busy");
    }
    displayCatalog();
    if (warning) status(sourceStatus,warning,true);
  }

  let sourceRevision = 0;
  reload.onclick = () => { sourceRevision++; load(); };
  for (const input of section.querySelectorAll("input[data-source]")) {
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      input.value = "";
      const revision = sourceRevision;
      try {
        const catalog = readCatalog(await file.text(),input.dataset.source);
        if (revision !== sourceRevision) return;
        catalogs[input.dataset.source] = catalog;
        loaded = true;
        catalogSource = "CSV override";
        displayCatalog();
        status(catalogMessage,file.name + " loaded for this session.");
      } catch (err) {
        status(catalogMessage,err.message,true);
      }
    };
  }
  field("manufactured").value = new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Kolkata"});
  resetBatch();
  // The preview adjusts its own height. Resize only when available width changes.
  let previewWidth;
  new ResizeObserver(([entry]) => {
    if (entry.contentRect.width === previewWidth) return;
    previewWidth = entry.contentRect.width;
    requestAnimationFrame(fitPreview);
  }).observe(surface);
  return {
    open(products,item) {
      baseProducts = products || [];
      if (item) fromOrder = item;
      if (!loaded) load();
      else if (fromOrder && !busy) displayCatalog();
      else updatePreview();
    }
  };
}

function installHistory(history, labelStatus) {
  const $ = id => document.getElementById(id);
  const dialog = $("print-history"), results = $("print-list"), note = $("print-history-note");
  const query = $("print-search"), day = $("print-day"), refresh = $("print-refresh");
  const pageSize = 6;
  const date = new Intl.DateTimeFormat("en-IN", {day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Kolkata"});
  const clock = new Intl.DateTimeFormat("en-IN", {hour:"numeric",minute:"2-digit",second:"2-digit",timeZone:"Asia/Kolkata"});
  let entries = [], page = 0, loaded = false;

  function line(parent, tag, text, style = "") {
    const node = document.createElement(tag);
    node.className = style;
    node.textContent = text;
    parent.append(node);
    return node;
  }
  function group(row, main, detail, style) {
    const cell = line(row, "div", "", style);
    line(cell, "strong", main);
    line(cell, "span", detail);
    return cell;
  }
  function render() {
    if (!loaded) return;
    const matches = filterPrintHistory(entries, query.value, day.value);
    const total = matches.reduce((sum, item) => sum + item.copies, 0);
    $("print-total").textContent = matches.length + (matches.length === 1 ? " job" : " jobs") +
      " · " + total.toLocaleString("en-IN") + (total === 1 ? " label" : " labels");
    const start = page * pageSize;
    const slice = matches.slice(start, start+pageSize);
    results.replaceChildren();
    if (!slice.length) line(results, "li", entries.length ? "No prints match these filters." :
      "No label prints recorded yet. New jobs will appear here.", "print-empty");
    for (const item of slice) {
      const time = new Date(item.time.replace(" ","T") + "+05:30");
      const row = line(results, "li", "");
      group(row, date.format(time), clock.format(time), "print-when");
      const product = group(row, item.name, [item.itemCode,item.weight,item.price && "₹"+item.price].filter(Boolean).join(" · "), "print-item");
      const barcode = historyFormat(item);
      line(product, "span", barcode ? barcode.title : "Batch " + item.batch);
      const job = group(row, item.printer || "Browser confirmed",
        [item.width + " × " + item.height + " mm", item.orientation].filter(Boolean).join(" · "), "print-target");
      if (item.pending) line(job, "span", "Waiting to sync", "print-waiting");
      group(row, String(item.copies), item.copies === 1 ? "label" : "labels", "print-count");
      const sheets = barcode && Math.ceil(item.copies / barcode.slots);
      line(row, "small", barcode ? sheets + (sheets === 1 ? " sheet" : " sheets") + " · " + barcode.size + " labels" :
        "Made " + item.manufactured + "  ·  Use by " + item.useBy, "print-dates");
    }
    results.scrollTop = 0;
    $("print-pagination").hidden = matches.length <= pageSize;
    $("print-range").textContent = (start+1) + "–" + (start+slice.length) + " of " + matches.length;
    $("print-page").textContent = (page+1) + " / " + Math.ceil(matches.length/pageSize);
    $("print-prev").disabled = page === 0;
    $("print-next").disabled = start + pageSize >= matches.length;
  }
  function firstPage() { page = 0; render(); }
  async function load() {
    if (refresh.disabled) return;
    refresh.disabled = true;
    note.hidden = true;
    $("print-total").textContent = "Loading print history…";
    try {
      const result = await history.list();
      entries = result.entries;
      loaded = true;
      note.textContent = result.offline ? "Showing unsynced jobs on this PC. Refresh when connected." :
        result.skipped ? "Some rows are incomplete. Check the Label Print History tab in Google Sheets." : "";
      note.hidden = !note.textContent;
      firstPage();
    } catch {
      note.hidden = false;
      note.textContent = "Could not refresh print history. Check your connection and sheet access, then refresh.";
      $("print-total").textContent = loaded ? "Last loaded history" : "History unavailable";
    } finally { refresh.disabled = false; }
  }
  query.oninput = day.onchange = firstPage;
  $("print-prev").onclick = () => { page--; render(); };
  $("print-next").onclick = () => { page++; render(); };
  $("print-reset").onclick = () => { query.value = day.value = ""; firstPage(); query.focus(); };
  refresh.onclick = load;
  $("show-print-history").onclick = () => {
    query.value = day.value = "";
    firstPage();
    dialog.showModal();
    load();
  };

  const confirm = $("confirm-label-print"), save = $("save-label-print"), skip = $("skip-label-print");
  const message = $("confirm-label-message");
  let current;
  skip.onclick = () => confirm.close();
  confirm.oncancel = event => { if (save.disabled) event.preventDefault(); };
  confirm.addEventListener("click",event=>{
    if (save.disabled && event.target === confirm) event.stopImmediatePropagation();
  },true);
  save.onclick = async () => {
    if (!current || save.disabled) return;
    save.disabled = skip.disabled = true;
    message.textContent = "Saving to Google Sheets…";
    try {
      const result = await history.save(current.record,current.pending);
      current = null;
      confirm.close();
      labelStatus.dataset.error = String(!!result?.queueError);
      labelStatus.textContent = result?.queueError ?
        "History saved. Check column G before printing again. Some updates could not be confirmed." :
        "Saved to print history.";
    } catch {
      message.textContent = "Save unconfirmed. Check your connection and editor access, then retry here without printing again.";
    } finally { save.disabled = skip.disabled = false; }
  };
  return (records,pending) => {
    const first = records[0];
    current = {record:pending ? records : first,pending};
    const total = records.reduce((sum,row)=>sum+row.copies,0);
    const title = records.length === 1 ? first.name : records.length + " products";
    $("confirm-label-details").textContent = title + " · " + (historyFormat(first)?.title || "Batch " + first.batch) +
      " · " + total + (total === 1 ? " label" : " labels");
    message.textContent = pending ? "Confirm only if all selected labels printed. This marks the selected rows done in Sheets." : "";
    save.textContent = pending ? "Save & mark done" : "Save to history";
    confirm.showModal();
  };
}
