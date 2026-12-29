import { createHash } from 'node:crypto';
export const documentLimit = 10 * 1024 * 1024;
export function inspectDocument(bytes: Uint8Array, mime: string) {
  const b=Buffer.from(bytes);
  if(!b.length || b.length>documentLimit) throw new Error('Choose a file up to 10 MB.');
  const pdf=mime==='application/pdf' && b.subarray(0,5).toString()==='%PDF-' && b.subarray(-1024).includes(Buffer.from('%%EOF'));
  const jpeg=mime==='image/jpeg' && b[0]===255 && b[1]===216 && b[2]===255 && b[b.length-2]===255 && b[b.length-1]===217;
  const png=mime==='image/png' && b.length>=8 && b[0]===137 && b[1]===80 && b[2]===78 && b[3]===71 && b[4]===13 && b[5]===10 && b[6]===26 && b[7]===10;
  if(!pdf && !jpeg && !png) throw new Error('Choose a PDF, JPEG, or PNG file. The file contents must match its type.');
  return createHash('sha256').update(b).digest('hex');
}
export const requiredBookingFields = {
  booking_number:'Order ID', booking_date:'Booking date',
  registration_type:'Registration type',
  customer_name:'Customer name', communication_address:'Customer address',
  contact_person:'Contact person', pin:'PIN', model:'Model', suffix_1:'Suffix', colour_1:'Colour',
};
