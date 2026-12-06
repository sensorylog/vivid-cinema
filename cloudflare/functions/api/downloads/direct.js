const ALLOWED_HOSTS=new Set(["upload.wikimedia.org","images-assets.nasa.gov","tile.loc.gov","d34w7g4gy10iej.cloudfront.net"]);
const VIDEO_EXT=/\.(?:mp4|m4v|webm|ogv|mov|mkv|avi|mpg|mpeg|m2ts)$/i;
function safeMediaUrl(value){
  try{const url=new URL(String(value||""));if(url.protocol!=="https:"||url.username||url.password||(url.port&&url.port!=="443")||!ALLOWED_HOSTS.has(url.hostname.toLowerCase())||!VIDEO_EXT.test(url.pathname))return null;return url;}catch{return null;}
}
function safeFilename(value,fallback){
  const cleaned=String(value||fallback||"Vivid-Cinema-download").replace(/[\\/:*?"<>|\u0000-\u001f]/g," ").replace(/\s+/g," ").trim().slice(0,150);
  return cleaned||"Vivid-Cinema-download";
}
export async function onRequest({request}){
  if(!["GET","HEAD"].includes(request.method))return new Response("Method not allowed.",{status:405,headers:{Allow:"GET, HEAD"}});
  const requestUrl=new URL(request.url),sourceUrl=safeMediaUrl(requestUrl.searchParams.get("url"));
  if(!sourceUrl)return new Response("This download source is not supported.",{status:400});
  let upstream,current=sourceUrl;
  for(let attempt=0;attempt<3;attempt++){
    const headers=new Headers({Accept:"application/octet-stream, video/*;q=0.9, */*;q=0.1","Accept-Encoding":"identity"});
    const range=request.headers.get("Range");if(range)headers.set("Range",range);
    try{upstream=await fetch(current.href,{method:request.method,headers,redirect:"manual"});}catch{return new Response("The download source could not be reached.",{status:502});}
    if(upstream.status>=300&&upstream.status<400){
      const location=upstream.headers.get("Location"),next=location?safeMediaUrl(new URL(location,current).href):null;
      if(!next)return new Response("The download source redirected to an unsupported location.",{status:502});
      current=next;continue;
    }
    break;
  }
  if(!upstream||(upstream.status>=300&&upstream.status<400))return new Response("The download source redirected too many times.",{status:502});
  if(!upstream.ok&&upstream.status!==416)return new Response("The selected file is currently unavailable.",{status:502});
  let fallback=current.pathname.split("/").pop()||"Vivid-Cinema-download";try{fallback=decodeURIComponent(fallback);}catch{}
  const filename=safeFilename(requestUrl.searchParams.get("filename"),fallback),ascii=filename.replace(/[^\x20-\x7E]/g,"_").replace(/["\\;]/g,"_");
  const headers=new Headers({"Content-Type":"application/octet-stream","Content-Disposition":'attachment; filename="'+ascii+'"; filename*=UTF-8\'\''+encodeURIComponent(filename),"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Vary":"Range"});
  for(const name of ["Content-Length","Content-Range","Accept-Ranges","ETag","Last-Modified"]){const value=upstream.headers.get(name);if(value)headers.set(name,value);}
  return new Response(request.method==="HEAD"?null:upstream.body,{status:upstream.status,headers});
}
