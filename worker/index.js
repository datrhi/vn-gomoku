import { CaroRoom, ROOM_PATTERN } from './rooms.js';
export { CaroRoom };
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const json = (data,status=200) => Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (request.headers.get('Origin') && request.headers.get('Origin') !== url.origin) return json({error:'Nguồn truy cập không hợp lệ.'},403);
    if (Number(request.headers.get('Content-Length') || 0) > 4096) return json({error:'Yêu cầu quá lớn.'},413);
    try {
      if (url.pathname === '/api/rooms' && request.method === 'POST') {
        const body = await request.text();
        if (body.length > 4096) return json({error:'Yêu cầu quá lớn.'},413);
        const { rule, turnSeconds } = JSON.parse(body);
        for (let attempt = 0; attempt < 5; attempt++) {
          const bytes = crypto.getRandomValues(new Uint8Array(6));
          const code = [...bytes].map(n => alphabet[n % alphabet.length]).join('');
          const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
          const response = await stub.fetch(new Request('https://room/create',{method:'POST',body:JSON.stringify({code,rule,turnSeconds})}));
          if (response.status !== 409) return response;
        }
        return json({error:'Chưa tạo được phòng, vui lòng thử lại.'},503);
      }
      const match = url.pathname.match(/^\/api\/rooms\/([^/]+)\/(join|socket|session|leave)$/);
      if (!match || !ROOM_PATTERN.test(match[1])) return json({error:'Mã phòng không hợp lệ.'},404);
      const stub = env.ROOMS.get(env.ROOMS.idFromName(match[1]));
      const target = new URL(`https://room/${match[2]}`); target.search = url.search;
      return stub.fetch(new Request(target,request));
    } catch { return json({error:'Chưa xử lý được yêu cầu. Vui lòng thử lại.'},400); }
  }
};
