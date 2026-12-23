import { requireStaff } from '@/modules/identity/session';
import { uuid } from '@/lib/errors';
export async function GET(_:Request,{params}:{params:Promise<{id:string}>}) {
 const {id}=await params;
 if(!uuid.test(id)) return new Response('Not found',{status:404});
 const { client, user } = await requireStaff();
 if(!user) return new Response('Sign in required',{status:401});
 const {data:d,error}=await client.from('booking_documents').select('filename,mime_type,status,bookings(deleted_at)').eq('id',id).single();
 const parentBooking = d ? (Array.isArray(d.bookings) ? d.bookings[0] : d.bookings) as { deleted_at?: string | null } | null : null;
 if(error || !d || d.status!=='ready' || parentBooking?.deleted_at) return new Response('Not found',{status:404});
 const file=await client.storage.from('booking-documents').download(id);
 if(file.error) return new Response('Document unavailable',{status:404});
 const audit=await client.rpc('record_document_download',{p_document:id});
 if(audit.error) return new Response('Document unavailable',{status:403});
 const ext = d.mime_type === 'application/pdf' ? 'pdf' : d.mime_type === 'image/png' ? 'png' : 'jpg';
 return new Response(file.data,{headers:{'Content-Type':d.mime_type,'Content-Disposition':`attachment; filename="document.${ext}"; filename*=UTF-8''${encodeURIComponent(d.filename).replace(/['()*]/g,c=>`%${c.charCodeAt(0).toString(16)}`)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"sandbox; default-src 'none'"}});
}
