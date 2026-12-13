export function normalizeNativeDownloadState(value) {
  if (typeof value === "string") return value.toLowerCase();
  return ({0:"queued",1:"paused",2:"downloading",3:"completed",4:"failed",5:"removing",7:"queued"})[Number(value)] || "queued";
}
export function parseEpisodeCoordinate(label) {
  const text=String(label||"");
  const match=text.match(/\bS(?:EASON)?\s*(\d{1,2})\s*[-.]?\s*E(?:P(?:ISODE)?)?\s*(\d{1,3})\b/i)
    || text.match(/\bSEASON\s*(\d{1,2})\D+EPISODE\s*(\d{1,3})\b/i);
  return match ? {season:Number(match[1]),episode:Number(match[2])} : null;
}
const sizeOf=item=>Math.max(Number(item.totalBytes)||0,Number(item.bytesDownloaded)||0);
const stateMatches=(item,filter)=>{
  const state=normalizeNativeDownloadState(item.state);
  if(filter==="completed")return state==="completed";
  if(filter==="active")return !["completed","failed","paused","stopped","removing"].includes(state);
  if(filter==="attention")return ["failed","paused","stopped"].includes(state);
  return true;
};
export function groupNativeDownloads(items=[]) {
  const movies=[],groups=new Map();
  for(const item of items){
    if(String(item.mediaType||"movie").toLowerCase()!=="tv"){movies.push(item);continue;}
    const key="tv:"+(item.titleId||String(item.title||"").trim().toLowerCase());
    let group=groups.get(key);
    if(!group){group={key,title:item.title||"Untitled series",titleId:item.titleId,year:item.year||"",posterUrl:item.posterUrl||"",episodes:[]};groups.set(key,group);}
    group.episodes.push(item);
    if(!group.posterUrl&&item.posterUrl)group.posterUrl=item.posterUrl;
    if(!group.year&&item.year)group.year=item.year;
  }
  const compare=(a,b)=>{
    const x=parseEpisodeCoordinate(a.episodeLabel),y=parseEpisodeCoordinate(b.episodeLabel);
    if(x&&y)return x.season-y.season||x.episode-y.episode;
    if(x)return -1;if(y)return 1;
    return String(a.episodeLabel||"").localeCompare(String(b.episodeLabel||""));
  };
  const series=[...groups.values()];
  series.forEach(group=>group.episodes.sort(compare));
  return {movies,series};
}
export function filterNativeDownloads(items=[],options={}) {
  const filter=options.filter||"all",query=String(options.query||"").trim().toLowerCase(),sort=options.sort||"recent";
  const grouped=groupNativeDownloads(items);
  const matches=item=>!query||[item.title,item.year,item.episodeLabel,item.quality,item.sourceName].join(" ").toLowerCase().includes(query);
  let movies=filter==="series"?[]:grouped.movies.filter(item=>stateMatches(item,filter)&&matches(item));
  let series=filter==="movies"?[]:grouped.series.map(group=>{
    const titleMatches=!query||[group.title,group.year].join(" ").toLowerCase().includes(query);
    const episodes=group.episodes.filter(item=>stateMatches(item,filter)&&(titleMatches||matches(item)));
    return {...group,episodes};
  }).filter(group=>group.episodes.length);
  if(sort==="title"){movies.sort((a,b)=>String(a.title).localeCompare(String(b.title)));series.sort((a,b)=>String(a.title).localeCompare(String(b.title)));}
  if(sort==="largest"){movies.sort((a,b)=>sizeOf(b)-sizeOf(a));series.sort((a,b)=>b.episodes.reduce((n,x)=>n+sizeOf(x),0)-a.episodes.reduce((n,x)=>n+sizeOf(x),0));}
  return {movies,series};
}
