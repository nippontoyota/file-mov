import fs from 'fs';
import { PDFDocument } from 'pdf-lib';

async function main() {
  const bytes = fs.readFileSync('public/templates/form20_template.pdf');
  const doc = await PDFDocument.load(bytes);
  console.log('Pages:', doc.getPageCount());
}

main().catch(console.error);
