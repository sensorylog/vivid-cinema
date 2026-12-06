import test from "node:test";
import assert from "node:assert/strict";
import { searchWikimediaCommons, searchLibraryOfCongress, searchNasaMedia, searchDvidsMedia } from "../cloudflare/functions/_shared/download-direct-sources.js";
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


test("DVIDS returns real MP4 quality variants with source attribution and commercial-use notice", async () => {
  const seen = [];
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    seen.push({ url, options });
    if (url.pathname === "/search") return new Response(JSON.stringify({ results: [
      { id: "video:284392", type: "video", title: "Public Media Feature", url: "https://www.dvidshub.net/video/284392/public-media-feature" }
    ] }), { status: 200 });
    if (url.pathname === "/asset") return new Response(JSON.stringify({ results: {
      id: "video:284392", type: "video", title: "Public Media Feature",
      url: "https://www.dvidshub.net/video/284392/public-media-feature",
      credit: [{ rank: "Sgt.", name: "Example Creator" }],
      files: [
        { src: "https://d34w7g4gy10iej.cloudfront.net/video/2026/example-480x270.mp4", type: "video/mp4", height: 270, size: 1000, bitrate: 300 },
        { src: "https://d34w7g4gy10iej.cloudfront.net/video/2026/example-1280x720.mp4", type: "video/mp4", height: 720, size: 2000, bitrate: 1500 },
        { src: "https://unauthorized.example/video.mp4", type: "video/mp4", height: 1080, size: 3000, bitrate: 3000 }
      ]
    } }), { status: 200 });
    throw new Error("Unexpected DVIDS endpoint " + url.href);
  };
  try {
    const results = await searchDvidsMedia({ title: "Public Media Feature", mediaType: "movie" }, {
      DVIDS_API_KEY: "test-key",
      DVIDS_API_ORIGIN: "https://vivid-cinema.pages.dev"
    });
    assert.equal(results.length, 2);
    assert.equal(results[0].sourceType, "direct");
    assert.equal(results[0].provider, "DVIDS");
    assert.equal(results[0].licenseUrl, "https://api.dvidshub.net/docs/copyright");
    assert.match(results[0].attribution, /Example Creator/);
    assert.equal(results[1].quality, "720p");
    assert.ok(seen.every(item => item.options.headers.Origin === "https://vivid-cinema.pages.dev"));
    assert.ok(seen.some(item => item.url.searchParams.get("api_key") === "test-key"));
    assert.ok(results.every(item => !JSON.stringify(item).includes("test-key")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("DVIDS stays disabled until a server-side API key is configured", async () => {
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error("Should not call DVIDS without its key"); };
  try {
    assert.deepEqual(await searchDvidsMedia({ title: "anything" }, {}), []);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("direct catalogue search expands movie queries across year, localized title and broad title variants", async () => {
  const queries = [];
  globalThis.fetch = async input => {
    queries.push(new URL(String(input)).searchParams.get("gsrsearch"));
    return new Response(JSON.stringify({ query: { pages: {} } }), { status: 200 });
  };
  try {
    await searchWikimediaCommons({ title: "Example Film", originalTitle: "Original Film", year: "2024", mediaType: "movie" });
    assert.deepEqual(queries, ["Example Film 2024 filemime:video", "Original Film 2024 filemime:video", "Example Film filemime:video", "Original Film filemime:video"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("direct catalogue search expands TV episode and season queries without dropping alternate titles", async () => {
  const queries = [];
  globalThis.fetch = async input => {
    queries.push(new URL(String(input)).searchParams.get("gsrsearch"));
    return new Response(JSON.stringify({ query: { pages: {} } }), { status: 200 });
  };
  try {
    await searchWikimediaCommons({ title: "Example Series", originalTitle: "Original Series", mediaType: "tv", mode: "episode", season: 2, episode: 7 });
    assert.deepEqual(queries, [
      "Example Series S02E07 filemime:video",
      "Original Series S02E07 filemime:video",
      "Example Series Season 2 Episode 7 filemime:video",
      "Original Series Season 2 Episode 7 filemime:video"
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Commons accepts redistributable CC BY-ND files and additional video containers", async () => {
  globalThis.fetch = async input => {
    const url = String(input);
    if (!url.includes("commons.wikimedia.org/w/api.php")) throw new Error("Unexpected URL " + url);
    return new Response(JSON.stringify({ query: { pages: {
      7: { pageid: 7, title: "File:Open Film 360p.mkv", imageinfo: [{
        url: "https://upload.wikimedia.org/wikipedia/commons/a/a0/Open_Film_360p.mkv",
        descriptionurl: "https://commons.wikimedia.org/wiki/File:Open_Film_360p.mkv",
        mime: "video/x-matroska", mediatype: "VIDEO", size: 765432,
        extmetadata: { LicenseShortName: { value: "CC BY-ND 4.0" }, LicenseUrl: { value: "https://creativecommons.org/licenses/by-nd/4.0/" }, Artist: { value: "Film creator" } }
      }] }
    } } }), { status: 200 });
  };
  try {
    const results = await searchWikimediaCommons({ title: "Open Film", mediaType: "movie" });
    assert.equal(results.length, 1);
    assert.equal(results[0].license, "CC BY-ND 4.0");
    assert.equal(results[0].quality, "360p");
    assert.match(results[0].downloadUrl, /\.mkv$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("direct search does not emit suffix-only queries when no alternate title exists", async () => {
  const queries = [];
  globalThis.fetch = async input => {
    queries.push(new URL(String(input)).searchParams.get("gsrsearch"));
    return new Response(JSON.stringify({ query: { pages: {} } }), { status: 200 });
  };
  try {
    await searchWikimediaCommons({ title: "Single Title", year: "2022", mediaType: "movie" });
    assert.deepEqual(queries, ["Single Title 2022 filemime:video", "Single Title filemime:video", "Single Title film filemime:video"]);
    assert.ok(queries.every(query => query && !/^\\d{4} filemime/.test(query)));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
