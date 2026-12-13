import test from "node:test";
import assert from "node:assert/strict";
import {filterNativeDownloads,groupNativeDownloads,normalizeNativeDownloadState,parseEpisodeCoordinate} from "../scripts/downloads/native-downloads-model.js";
const fixture=[
{id:"m1",title:"Dune",mediaType:"movie",state:3,totalBytes:900},
{id:"s1e2",title:"Severance",titleId:77,mediaType:"tv",episodeLabel:"S01E02 · Half Loop",state:3,totalBytes:200},
{id:"s1e1",title:"Severance",titleId:77,mediaType:"tv",episodeLabel:"S01E01 · Good News About Hell",state:2,percent:65,totalBytes:300},
{id:"s2e1",title:"Severance",titleId:77,mediaType:"tv",episodeLabel:"Season 2 Episode 1",state:0,totalBytes:250},
{id:"m2",title:"Arrival",mediaType:"movie",state:4,totalBytes:100}
];
test("native download states normalize Media3 and torrent values",()=>{assert.equal(normalizeNativeDownloadState(3),"completed");assert.equal(normalizeNativeDownloadState(2),"downloading");assert.equal(normalizeNativeDownloadState("finding"),"finding");});
test("episode labels parse season and episode coordinates",()=>{assert.deepEqual(parseEpisodeCoordinate("S01E02 · Half Loop"),{season:1,episode:2});assert.deepEqual(parseEpisodeCoordinate("Season 2 Episode 11"),{season:2,episode:11});assert.equal(parseEpisodeCoordinate("Season pack"),null);});
test("TV episodes are grouped by series and ordered by season and episode",()=>{const grouped=groupNativeDownloads(fixture);assert.equal(grouped.movies.length,2);assert.equal(grouped.series.length,1);assert.deepEqual(grouped.series[0].episodes.map(item=>item.id),["s1e1","s1e2","s2e1"]);});
test("series and movie filters keep each content type separate",()=>{const movies=filterNativeDownloads(fixture,{filter:"movies"}),series=filterNativeDownloads(fixture,{filter:"series"});assert.deepEqual(movies.movies.map(item=>item.id),["m1","m2"]);assert.equal(movies.series.length,0);assert.equal(series.movies.length,0);assert.equal(series.series.length,1);});
test("search finds a series episode without losing show grouping",()=>{const result=filterNativeDownloads(fixture,{filter:"series",query:"half loop"});assert.equal(result.series.length,1);assert.deepEqual(result.series[0].episodes.map(item=>item.id),["s1e2"]);});
test("attention filter surfaces failed items only",()=>{const result=filterNativeDownloads(fixture,{filter:"attention"});assert.deepEqual(result.movies.map(item=>item.id),["m2"]);assert.equal(result.series.length,0);});
