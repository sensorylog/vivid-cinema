import test from "node:test";
import assert from "node:assert/strict";
import { searchWikimediaCommons, searchLibraryOfCongress, searchNasaMedia } from "../cloudflare/functions/_shared/download-direct-sources.js";
const originalFetch=globalThis.fetch;
test("Wikimedia Commons returns direct files only with explicit reusable licence metadata",async()=>{
  globalThis.fetch=async input=>{
    const url=String(input);if(!url.includes("commons.wikimedia.org/w/api.php"))throw new Error("Unexpected URL "+url);
    return new Response(JSON.stringify({query:{pages:{
      1:{pageid:1,title:"File:Open Film 1080p.webm",imageinfo:[{url:"https://upload.wikimedia.org/wikipedia/commons/a/a0/Open_Film_1080p.webm",descriptionurl:"https://commons.wikimedia.org/wiki/File:Open_Film_1080p.webm",mime:"video/webm",mediatype:"VIDEO",size:123456,extmetadata:{LicenseShortName:{value:"CC BY 4.0"},LicenseUrl:{value:"https://creativecommons.org/licenses/by/4.0/"},Artist:{value:"Film creator"}}}]},
      2:{pageid:2,title:"File:Unlicensed Film.mp4",imageinfo:[{url:"https://upload.wikimedia.org/wikipedia/commons/a/a0/Unlicensed_Film.mp4",descriptionurl:"https://commons.wikimedia.org/wiki/File:Unlicensed_Film",mime:"video/mp4",mediatype:"VIDEO",size:1000,extmetadata:{LicenseShortName:{value:"Unknown"},Artist:{value:"Unknown"}}}]},
      3:{pageid:3,title:"File:NC Film.mp4",imageinfo:[{url:"https://upload.wikimedia.org/wikipedia/commons/a/a0/NC_Film.mp4",descriptionurl:"https://commons.wikimedia.org/wiki/File:NC_Film",mime:"video/mp4",mediatype:"VIDEO",size:1000,extmetadata:{LicenseShortName:{value:"CC BY-NC 4.0"},Artist:{value:"Creator"}}}]}
    }}}),{status:200,headers:{"Content-Type":"application/json"}});
  };
  try{const results=await searchWikimediaCommons({title:"Open Film",year:"2020",mediaType:"movie"});assert.equal(results.length,1);assert.equal(results[0].sourceType,"direct");assert.equal(results[0].rightsVerified,true);assert.equal(results[0].license,"CC BY 4.0");assert.equal(results[0].sizeBytes,123456);}
  finally{globalThis.fetch=originalFetch;}
});
test("Library of Congress searches its film catalogue and filters restricted video assets",async()=>{
  globalThis.fetch=async input=>{
    const url=String(input);
    if(url.includes("www.loc.gov/film-and-videos/"))return new Response(JSON.stringify({results:[
      {title:"Historical Film",id:"http://www.loc.gov/item/123/",online_format:["video"],rights:"No known restrictions on publication"},
      {title:"Restricted Film",id:"http://www.loc.gov/item/456/",online_format:["video"],rights:"Copyright restricted"}
    ]}),{status:200});
    if(url.includes("/item/123/"))return new Response(JSON.stringify({item:{title:"Historical Film",rights:["No known restrictions on publication"],access_restricted:false},resources:[
      {files:[{download:"https://tile.loc.gov/storage-services/master/mbrs/historical-film.mp4",mimetype:"video/mp4",rights_restricted:false,download_restricted:false}]},
      {files:[{download:"https://tile.loc.gov/storage-services/master/mbrs/restricted-cut.mp4",mimetype:"video/mp4",rights_restricted:true,download_restricted:false}]}
    ]}),{status:200});
    if(url.includes("/item/456/"))return new Response(JSON.stringify({item:{title:"Restricted Film",rights:["Copyright restricted"]},resources:[]}),{status:200});
    throw new Error("Unexpected URL "+url);
  };
  try{
    const results=await searchLibraryOfCongress({title:"Historical Film",mediaType:"movie"});
    assert.equal(results.length,1);
    assert.equal(results[0].provider,"Library of Congress");
    assert.equal(results[0].license,"No known restrictions on publication");
    assert.ok(results[0].downloadUrl.endsWith("historical-film.mp4"));
  }finally{globalThis.fetch=originalFetch;}
});
test("NASA search skips catalogue records marked with third-party copyright",async()=>{
  globalThis.fetch=async input=>{const url=String(input);if(!url.includes("images-api.nasa.gov/search"))throw new Error("Unexpected URL "+url);return new Response(JSON.stringify({collection:{items:[{data:[{nasa_id:"NASA-123",title:"Example Film",copyright:"Third party"}]}]}}),{status:200});};
  try{assert.deepEqual(await searchNasaMedia({title:"Example Film",mediaType:"movie"}),[]);}
  finally{globalThis.fetch=originalFetch;}
});
