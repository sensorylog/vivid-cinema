const VIDEO_EXT = /\.(?:mp4|m4v|webm|ogv|mov|mkv|avi|mpg|mpeg|m2ts)(?:$|[?#])/i;
const MAX_RESULTS = 18;
async function mapLimit(items,limit,mapper){const output=new Array(items.length);let cursor=0;await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{while(cursor<items.length){const index=cursor++;output[index]=await mapper(items[index],index);}}));return output;}
function clean(value,max=240){return String(value??"").replace(/<[^>]*>/g," ").replace(/&nbsp;/gi," ").replace(/&amp;/gi,"&").replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/\s+/g," ").trim().slice(0,max);}
function queryVariants(request={}) {
  const title=clean(request.title,140), original=clean(request.originalTitle,140);
  const names=[...new Set([title,original].filter(Boolean))];
  const year=/^\d{4}$/.test(String(request.year||""))?String(request.year):"";
  const season=Number(request.season), episode=Number(request.episode);
  let candidates;
  if(request.mediaType==="tv"&&request.mode==="episode"){
    const coordinates=" S"+String(season).padStart(2,"0")+"E"+String(episode).padStart(2,"0");
    const natural=" Season "+season+" Episode "+episode;
    candidates=[...names.map(name=>name+coordinates),...names.map(name=>name+natural),...names.map(name=>name+" "+episode),...names];
  }else if(request.mediaType==="tv"&&request.mode==="season"){
    candidates=[...names.map(name=>name+" Season "+season+" Complete"),...names.map(name=>name+" Season "+season),...names.map(name=>name+" S"+String(season).padStart(2,"0")),...names];
  }else{
    candidates=[...names.map(name=>name+(year?" "+year:"")),...names,...names.map(name=>name+" film")];
  }
  return [...new Set(candidates.map(value=>value.trim()).filter(Boolean))].slice(0,4);
}
async function fetchJson(url,timeoutMs=6500){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    const response=await fetch(url,{signal:controller.signal,headers:{Accept:"application/json","User-Agent":"VividCinema/1.0 (+https://vivid-cinema.pages.dev; authorized public-media discovery)"},redirect:"follow"});
    if(!response.ok)throw new Error("Media catalogue returned HTTP "+response.status);
    const raw=await response.text();if(raw.length>1500000)throw new Error("Media catalogue response was too large.");return JSON.parse(raw);
  }finally{clearTimeout(timer);}
}
function safeFileUrl(value,hosts){
  try{const url=new URL(String(value||"")),ext=url.pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase()||"";
    if(url.protocol!=="https:"||url.username||url.password||(url.port&&url.port!=="443")||!hosts.has(url.hostname.toLowerCase()))return null;
    if(!VIDEO_EXT.test(url.pathname)||!["mp4","m4v","webm","ogv","mov","mkv","avi","mpg","mpeg","m2ts"].includes(ext))return null;return url;
  }catch{return null;}
}
function qualityFrom(value){const text=String(value||"");if(/\b(?:2160p|4k|uhd)\b/i.test(text))return"4K";if(/\b1440p\b/i.test(text))return"1440p";if(/\b1080p\b/i.test(text))return"1080p";if(/\b720p\b/i.test(text))return"720p";if(/\b480p\b/i.test(text))return"480p";if(/\b360p\b/i.test(text))return"360p";return"Unspecified";}
function sizeLabel(bytes){let value=Math.max(0,Number(bytes)||0);if(!value)return"";const units=["B","KB","MB","GB","TB"];let unit=0;while(value>=1024&&unit<units.length-1){value/=1024;unit++;}return value.toFixed(1)+" "+units[unit];}
function directResult({id,title,provider,downloadUrl,sourcePage,sizeBytes,mime,license,licenseUrl,attribution,filename}){
  const file=safeFileUrl(downloadUrl,new Set(["upload.wikimedia.org","images-assets.nasa.gov","tile.loc.gov","d34w7g4gy10iej.cloudfront.net"]));if(!file||!sourcePage||!license||!attribution)return null;
  let page;try{page=new URL(sourcePage);if(page.protocol!=="https:"||!["commons.wikimedia.org","images.nasa.gov","www.loc.gov","www.dvidshub.net"].includes(page.hostname))return null;}catch{return null;}
  const name=clean(filename||file.pathname.split("/").pop(),180),bytes=Math.max(0,Number(sizeBytes)||0);
  return{id:String(id||file.href).slice(0,180),title:clean(title||name,300),provider,sourceType:"direct",transport:"direct-http",downloadUrl:file.href,sourcePage:page.href,filename:name,sizeBytes:bytes,size:sizeLabel(bytes),quality:qualityFrom(title+" "+name),format:String(mime||("video/"+(file.pathname.split(".").pop()||"mp4"))).slice(0,80),license:clean(license,120),licenseUrl:/^https:\/\//i.test(String(licenseUrl||""))?String(licenseUrl).slice(0,500):"",attribution:clean(attribution,240),rightsVerified:true};
}
function commonsLicense(metadata={}){
  const short=clean(metadata.LicenseShortName?.value||metadata.License?.value||"");
  if(!short||/\bNC\b|non.?commercial/i.test(short))return null;
  if(/^(?:CC0\b|Public domain\b|CC BY(?:-SA|-ND)?(?:\s|$))/i.test(short))return{name:short,url:clean(metadata.LicenseUrl?.value||metadata.LicenseURL?.value||"",500),attribution:clean(metadata.Artist?.value||metadata.Credit?.value||metadata.Attribution?.value||"Wikimedia Commons contributor",240)};
  return null;
}
export async function searchWikimediaCommons(request={}){
  const results=[];
  for(const query of queryVariants(request)){
    const params=new URLSearchParams({action:"query",format:"json",origin:"*",generator:"search",gsrnamespace:"6",gsrlimit:"20",gsrsearch:query+" filemime:video",prop:"imageinfo",iiprop:"url|size|mime|mediatype|extmetadata"});
    const data=await fetchJson("https://commons.wikimedia.org/w/api.php?"+params.toString()).catch(()=>null);
    for(const page of Object.values(data?.query?.pages||{})){
      const info=page?.imageinfo?.[0];if(!info||(info.mediatype&&info.mediatype!=="VIDEO")||!String(info.mime||"").startsWith("video/"))continue;
      const rights=commonsLicense(info.extmetadata||{});if(!rights)continue;
      const filename=String(page.title||"").replace(/^File:/i,"");
      const sourcePage=info.descriptionurl||("https://commons.wikimedia.org/wiki/"+encodeURIComponent(String(page.title||"").replace(/ /g,"_")));
      const result=directResult({id:"commons:"+page.pageid,title:filename,provider:"Wikimedia Commons",downloadUrl:info.url,sourcePage,sizeBytes:info.size,mime:info.mime,license:rights.name,licenseUrl:rights.url,attribution:rights.attribution,filename});
      if(result)results.push(result);
    }
  }
  return [...new Map(results.map(item=>[item.downloadUrl,item])).values()].slice(0,MAX_RESULTS);
}
function collectLoCVideoFiles(value,inheritedRestricted=false,output=[]){
  if(Array.isArray(value)){for(const item of value)collectLoCVideoFiles(item,inheritedRestricted,output);return output;}
  if(!value||typeof value!=="object")return output;
  const restricted=inheritedRestricted||value.rights_restricted===true||value.download_restricted===true||value.access_restricted===true;
  if(restricted)return output;
  const mime=String(value.mimetype||value.mime_type||"").toLowerCase();
  for(const key of ["download","video","video_stream","filename","url"]){
    const candidate=value[key];
    if(typeof candidate==="string"&&VIDEO_EXT.test(candidate)&&(!mime||mime.startsWith("video/")))output.push(candidate);
  }
  for(const [childKey,childValue]of Object.entries(value)){
    if(["download","video","video_stream","filename","url"].includes(childKey))continue;
    collectLoCVideoFiles(childValue,restricted,output);
  }
  return output;
}
function locRights(record,detail){
  const item=detail?.item||{};
  const values=[record?.rights,record?.rights_statement,record?.rights_advisory,item?.rights,item?.rights_statement,item?.rights_advisory,detail?.rights,detail?.rights_statement,detail?.rights_advisory].map(value => clean(value)).filter(Boolean);
  const text=values.join(" ").toLowerCase();
  if(!text||/permission required|copyright restricted|restricted access|rights restricted|unknown rights|copyright status unknown/.test(text))return"";
  if(/public domain|no known restrictions|no known copyright restrictions|no known restrictions on publication/.test(text))return clean(values.find(value=>/public domain|no known restrictions|no known copyright restrictions/i.test(value))||"No known restrictions on publication",180);
  return"";
}
export async function searchLibraryOfCongress(request={}){
  const results=[];
  for(const query of queryVariants(request)){
    const params=new URLSearchParams({q:query,fo:"json",c:"20",at:"results"});
    const data=await fetchJson("https://www.loc.gov/film-and-videos/?"+params.toString()).catch(()=>null);
    const records=(Array.isArray(data?.results)?data.results:[]).filter(record=>{
      const formats=Array.isArray(record?.online_format)?record.online_format.join(" "):String(record?.online_format||"");
      return /\bvideo\b/i.test(formats)||/\bvideo\b/i.test(String(record?.item_type||""));
    }).slice(0,2);
    const detailed=await mapLimit(records,2,async record=>{
      try{
        const itemUrl=new URL(String(record.id||record.url||"").replace(/^http:\/\//i,"https://"));if(itemUrl.protocol!=="https:"||itemUrl.hostname!=="www.loc.gov")return[];
        itemUrl.searchParams.set("fo","json");
        const detail=await fetchJson(itemUrl.href),rights=locRights(record,detail);
        const item=detail?.item||{};
        if(!rights||item.access_restricted===true||item.download_restricted===true)return[];
        const itemTitle=item.title||record.title||"";
        const urls=[...new Set(collectLoCVideoFiles(detail?.resources||detail?.resource||item?.resources||[]))];
        return urls.map(fileUrl=>directResult({id:"loc:"+String(record.id||record.url||itemTitle),title:itemTitle,provider:"Library of Congress",downloadUrl:fileUrl,sourcePage:itemUrl.origin+itemUrl.pathname,sizeBytes:0,mime:"video/"+(fileUrl.split(".").pop()?.split(/[?#]/)[0]||"mp4"),license:rights,licenseUrl:"",attribution:"Library of Congress",filename:fileUrl.split("/").pop()})).filter(Boolean);
      }catch{return[];}
    });
    results.push(...detailed.flat());
  }
  return [...new Map(results.map(item=>[item.downloadUrl,item])).values()].slice(0,MAX_RESULTS);
}
export async function searchNasaMedia(request={}){
  const results=[];
  for(const query of queryVariants(request)){
    const params=new URLSearchParams({q:query,media_type:"video",page_size:"15"});
    const data=await fetchJson("https://images-api.nasa.gov/search?"+params.toString()).catch(()=>null);
    const items=Array.isArray(data?.collection?.items)?data.collection.items.slice(0,2):[];
    const files=await mapLimit(items,2,async item=>{
      const metadata=item?.data?.[0]||{};
      if(!metadata.nasa_id||metadata.copyright||/copyright(?:ed| holder)|third.party copyright/i.test(String(metadata.description||"")))return[];
      try{
        const manifest=await fetchJson("https://images-api.nasa.gov/asset/"+encodeURIComponent(metadata.nasa_id));
        const entries=Array.isArray(manifest?.collection?.items)?manifest.collection.items:[];
        const fileUrl=entries.find(value=>typeof value==="string"&&safeFileUrl(value,new Set(["images-assets.nasa.gov"])));
        if(!fileUrl)return[];
        const result=directResult({id:"nasa:"+metadata.nasa_id,title:metadata.title||metadata.nasa_id,provider:"NASA Image and Video Library",downloadUrl:fileUrl,sourcePage:"https://images.nasa.gov/details/"+encodeURIComponent(metadata.nasa_id),sizeBytes:0,mime:"video/mp4",license:"NASA Media Usage Guidelines (no third-party copyright notice in catalogue record)",licenseUrl:"https://www.nasa.gov/nasa-brand-center/images-and-media/",attribution:"NASA",filename:fileUrl.split("/").pop()});
        return result?[result]:[];
      }catch{return[];}
    });
    results.push(...files.flat());
  }
  return [...new Map(results.map(item=>[item.downloadUrl,item])).values()].slice(0,MAX_RESULTS);
}


async function fetchDvidsJson(url, origin, timeoutMs = 6500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        Origin: origin,
        Referer: origin + "/",
        "User-Agent": "VividCinema/1.0 (+https://vivid-cinema.pages.dev; DVIDS API client)"
      },
      redirect: "follow"
    });
    if (!response.ok) throw new Error("DVIDS returned HTTP " + response.status);
    const raw = await response.text();
    if (raw.length > 1_500_000) throw new Error("DVIDS response was too large.");
    return JSON.parse(raw);
  } finally {
    clearTimeout(timer);
  }
}

export async function searchDvidsMedia(request = {}, env = {}) {
  const apiKey = String(env.DVIDS_API_KEY || "").trim();
  if (!apiKey) return [];
  let origin = "https://vivid-cinema.pages.dev";
  try {
    const configured = new URL(String(env.DVIDS_API_ORIGIN || origin));
    if (configured.protocol !== "https:" || configured.username || configured.password) return [];
    origin = configured.origin;
  } catch {
    return [];
  }

  const results = [];
  for (const query of queryVariants(request)) {
    const params = new URLSearchParams({
      q: query,
      type: "video",
      max_results: "8",
      api_key: apiKey
    });
    const search = await fetchDvidsJson("https://api.dvidshub.net/search?" + params.toString(), origin).catch(() => null);
    const records = (Array.isArray(search?.results) ? search.results : [])
      .filter(item => item?.type === "video" && /^video:\d+$/i.test(String(item.id || "")))
      .slice(0, 2);
    const assets = await mapLimit(records,2,async record => {
      try {
        const assetParams = new URLSearchParams({ id: record.id, api_key: apiKey });
        const detail = await fetchDvidsJson("https://api.dvidshub.net/asset?" + assetParams.toString(), origin);
        const asset = detail?.results;
        if (!asset || asset.type !== "video") return [];
        const explicitRights = clean(asset.copyright || asset.copyright_status || asset.rights || "");
        if (explicitRights && !/public domain|free for commercial use/i.test(explicitRights)) return [];
        const sourcePage = asset.url || record.url || "";
        const credit = Array.isArray(asset.credit)
          ? asset.credit.map(person => [person?.rank, person?.name].filter(Boolean).join(" ")).filter(Boolean).join(", ")
          : clean(asset.credit || "DVIDS public media", 240);
        const files = (Array.isArray(asset.files) ? asset.files : [])
          .filter(file => file && /^video\/mp4$/i.test(String(file.type || "")) &&
            safeFileUrl(file.src, new Set(["d34w7g4gy10iej.cloudfront.net"])));
        return files.map(file => {
          const height = Math.max(0, Number(file.height) || 0);
          const quality = height >= 2000 ? "4K" : height ? height + "p" : "";
          const title = [asset.title || record.title, quality].filter(Boolean).join(" ");
          return directResult({
            id: "dvids:" + record.id + ":" + height + ":" + Number(file.bitrate || 0),
            title,
            provider: "DVIDS",
            downloadUrl: file.src,
            sourcePage,
            sizeBytes: file.size,
            mime: file.type,
            license: "DVIDS public media; free for commercial use unless another copyright status is indicated",
            licenseUrl: "https://api.dvidshub.net/docs/copyright",
            attribution: credit || "DVIDS",
            filename: String(file.src).split("/").pop()
          });
        }).filter(Boolean);
      } catch {
        return [];
      }
    });
    results.push(...assets.flat());
  }
  return [...new Map(results.filter(Boolean).map(item => [item.downloadUrl, item])).values()].slice(0, MAX_RESULTS);
}
