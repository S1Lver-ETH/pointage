// Export de la feuille en vrai fichier PDF (A4 paysage), directement depuis le téléphone.
// La feuille SVG est dessinée à 300 dpi puis posée dans un PDF avec jsPDF.

const JSPDF_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
const WIDTH_PX = 3508; // 297 mm à 300 dpi
const HEIGHT_PX = 2480; // 210 mm à 300 dpi

let jsPdfPromise = null;

function loadJsPDF() {
  if (globalThis.jspdf?.jsPDF) return Promise.resolve(globalThis.jspdf.jsPDF);
  jsPdfPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = JSPDF_URL;
    s.onload = () => (globalThis.jspdf?.jsPDF ? resolve(globalThis.jspdf.jsPDF) : reject(new Error('jsPDF absent')));
    s.onerror = () => {
      jsPdfPromise = null;
      reject(new Error('jsPDF non chargé'));
    };
    document.head.appendChild(s);
  });
  return jsPdfPromise;
}

async function svgToCanvas(svgMarkup) {
  const sized = svgMarkup.replace('<svg ', `<svg width="${WIDTH_PX}" height="${HEIGHT_PX}" `);
  const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('rendu SVG impossible'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH_PX;
    canvas.height = HEIGHT_PX;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, WIDTH_PX, HEIGHT_PX);
    ctx.drawImage(img, 0, 0, WIDTH_PX, HEIGHT_PX);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function sheetToPdfBlob(svgMarkup) {
  const [jsPDF, canvas] = await Promise.all([loadJsPDF(), svgToCanvas(svgMarkup)]);
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
  pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 297, 210, undefined, 'FAST');
  return pdf.output('blob');
}

// Dans une page Claude (artifact), le téléchargement passe par la capacité « downloads ».
export async function saveFile(blob, filename) {
  const downloads = await globalThis.claude?.use?.('downloads');
  if (downloads) {
    await downloads.save({ filename, data: blob });
    return 'saved';
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
  return 'saved';
}
