const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { webcrypto, createHash } = require('node:crypto');

const id = 'publicvid01';
const watch = 'https://www.youtube.com/watch?v=' + id;
const board = 'https://i.ytimg.com/sb/' + id + '/storyboard3_L$L/$N.jpg?sqp=abc';
const spec = board + '|80#45#48#3#2#1000#M$M#rs$low|160#90#24#3#2#2000#M$M#rs$high';
const bin = (start, width, score) => ({startMillis:start, durationMillis:width, intensityScoreNormalized:score});

function page() {
  const list = {markerType:'MARKER_TYPE_HEATMAP', markers:[bin(0,2000,0.2), bin(18000,2000,1), bin(24000,2000,0.8)],
    markersDecoration:{timedMarkerDecorations:[{decorationTimeMillis:20000}]}};
  const item = {externalVideoId:id, markersList:list};
  return {
    player:{playabilityStatus:{status:'OK'}, videoDetails:{videoId:id, lengthSeconds:48},
      storyboards:{playerStoryboardSpecRenderer:{spec}}},
    data:{currentVideoEndpoint:{watchEndpoint:{videoId:id}},
      frameworkUpdates:{entityBatchUpdate:{mutations:[{payload:{macroMarkersListEntity:item}}]}}},
    list, item
  };
}

// Tiny downsampled fixtures keep the real selection algorithm in the test.
// Dark scenes can be legible even when no pixel is bright.
const scene = (_url, _tile, x, y) => [45 + (9*x + 7*y) % 147, 54 + (3*x*y) % 131, 80 + (17*x + y) % 133];
const darkScene = (url, tile, x, y) => scene(url, tile, x, y).map(c => 2 + Math.floor(c / 4));
const black = () => [0,0,0];
const logo = (_url, _tile, x, y) => x >= 18 && x < 30 && y >= 13 && y < 19 ? [240,240,240] : [5,5,5];

function worker(input, onImage, sheetSize = [480,180], pixelsFor = scene, encodedBytes) {
  const fetches = [], crops = [], bytes = new Uint8Array([0xff,0xd8,3,4,0xff,0xd9]);
  let imageUrl;
  const samples = [], decodes = [];
  const ctx = vm.createContext({ TextDecoder, URL, Uint8Array, Blob, AbortSignal, Date, btoa,
    crypto:webcrypto, chrome:{storage:{onChanged:{addListener(){}}}, runtime:{onMessage:{addListener(){}}}},
    async fetch(url, opts) {
      fetches.push(url);
      assert.equal(opts.credentials, 'omit');
      assert.equal(opts.redirect, 'error');
      if (url === watch) return new Response('var ytInitialPlayerResponse = ' + JSON.stringify(input.player) +
        '; var ytInitialData = ' + JSON.stringify(input.data) + ';');
      imageUrl = url;
      return onImage ? onImage(url) : new Response(bytes, {headers:{'content-type':'image/jpeg'}});
    },
    async createImageBitmap() {
      decodes.push(imageUrl);
      const [width,height] = typeof sheetSize === 'function' ? sheetSize(imageUrl) : sheetSize;
      return {width,height,url:imageUrl,close(){}};
    },
    OffscreenCanvas: class {
      constructor(w,h) { this.width=w; this.height=h; }
      getContext() {
        return {
          drawImage: (img,...args) => {
            this.source = img.url;
            this.tile = args;
            if (this.width === 48 && this.height === 32) samples.push({url:img.url,tile:args.slice(0,4)});
            else crops.push(args);
          },
          getImageData: () => {
            const data = new Uint8ClampedArray(this.width * this.height * 4);
            for (let y=0; y<this.height; y++) for (let x=0; x<this.width; x++) {
              const pixel = pixelsFor(this.source, this.tile, x, y);
              data.set([...pixel,255], (y*this.width+x)*4);
            }
            return {data};
          }
        };
      }
      async convertToBlob() { return new Blob([encodedBytes ? encodedBytes(this) : bytes], {type:'image/jpeg'}); }
    }
  });
  for (const file of ['vision.js','ai.js','replay-frame.js']) vm.runInContext(readFileSync(join(__dirname, '../src', file),'utf8'), ctx);
  return {api:vm.runInContext('MYTUBE_REPLAY_FRAME',ctx), fetches, crops, bytes, samples, decodes};
}

test('replay label selects the nearest frame on the correct sheet and the raster gets a stable identity', async () => {
  const {api,fetches,crops,bytes} = worker(page());
  const [a,b] = await Promise.all([api.get(id),api.get(id)]);
  assert.equal(a,b);
  assert.equal(a.timestamp,20);
  assert.equal(a.kind,'peak');
  assert.equal(a.key,'mytube-frame:'+id+':'+createHash('sha256').update(bytes).digest('hex'));
  assert.ok(a.image.startsWith('data:image/jpeg;base64,'));
  assert.deepEqual(fetches,[watch, board.replace('$L','1').replace('$N','M1')+'&sigh=rs$high']);
  assert.deepEqual(crops,[[160,90,160,90,0,0,160,90]]);
  assert.equal(await api.get(id),a);
  assert.equal(fetches.length,2);
});

test('private, mismatched, restricted and live videos never issue image requests', async () => {
  for (const alter of [
    p=>{p.player.videoDetails.videoId='different01';}, p=>{p.player.videoDetails.isPrivate=true;},
    p=>{p.player.playabilityStatus.status='LOGIN_REQUIRED';}, p=>{p.player.videoDetails.isLive=true;},
    p=>{p.player.videoDetails.isUpcoming=true;}, p=>{delete p.player.videoDetails;}
  ]) {
    const input=page();
    alter(input);
    const {api,fetches}=worker(input);
    assert.equal(await api.get('invalid'),null);
    assert.equal(await api.get(id),null);
    assert.equal(await api.get(id),null);
    assert.deepEqual(fetches,[watch]);
  }
});

test('only this video’s usable replay graph identifies a peak, otherwise select its middle', async () => {
  for (const alter of [
    p=>{p.list.markers=[];}, p=>{p.list.markerType='MARKER_TYPE_CHAPTERS';},
    p=>{p.item.externalVideoId='different01';}, p=>{p.data.currentVideoEndpoint.watchEndpoint.videoId='different01';},
    p=>{p.list.markers=[bin(-2,2000,1),bin('oops',1,1),bin(0,0,1),bin(0,1000,1.3),bin(48000,1,1)];},
    p=>{p.list.markers=Array.from({length:2001},()=>bin(0,100,1));}
  ]) {
    const input=page();
    alter(input);
    const {api,fetches}=worker(input);
    const frame=await api.get(id);
    assert.equal(frame.timestamp,24);
    assert.equal(frame.kind,'middle');
    assert.deepEqual(fetches,[watch, board.replace('$L','1').replace('$N','M2')+'&sigh=rs$high']);
  }
});

test('unavailable or foreign storyboards only fall back to this video’s generated still, with no attributed timestamp', async () => {
  for (const alter of [
    p=>{delete p.player.storyboards;},
    p=>{p.player.storyboards.playerStoryboardSpecRenderer.spec=spec.replace('i.ytimg.com','untrusted.example');},
    p=>{p.player.storyboards.playerStoryboardSpecRenderer.spec=spec.replace('/'+id+'/','/different01/');}
  ]) {
    const input=page();
    alter(input);
    const {api,fetches}=worker(input);
    const frame=await api.get(id);
    assert.equal(frame.timestamp,null);
    assert.equal(frame.kind,'still');
    assert.deepEqual(fetches,[watch,'https://i.ytimg.com/vi/'+id+'/mq2.jpg']);
  }
});

test('scores are compared across valid bins with deterministic ties independent of order', async () => {
  const p=page();
  p.list.markers=[bin(36000,1200,1),bin(4000,4000,1),bin(2000,500,0)];
  p.list.markersDecoration={timedMarkerDecorations:[{decorationTimeMillis:36000}]};
  const {api, crops}=worker(p);
  assert.equal((await api.get(id)).timestamp,6);
  assert.deepEqual(crops,[[0,90,160,90,0,0,160,90]]);
});

test('legacy overlay graph and zero-interval storyboard use the video duration and frame count', async () => {
  const p=page();
  delete p.data.frameworkUpdates;
  p.player.storyboards.playerStoryboardSpecRenderer.spec=board+'|80#45#24#3#2#0#M$M#rs$low';
  p.data.playerOverlays={playerOverlayRenderer:{decoratedPlayerBarRenderer:{decoratedPlayerBarRenderer:{playerBar:{
    multiMarkersPlayerBarRenderer:{markersMap:[{key:'HEATSEEKER',value:{heatmap:{heatmapRenderer:{heatMarkers:[
      {heatMarkerRenderer:{timeRangeStartMillis:10000,markerDurationMillis:1000,heatMarkerIntensityScoreNormalized:0.9}}
    ]}}}}]}
  }}}}};
  const {api,crops}=worker(p);
  assert.equal((await api.get(id)).timestamp,10);
  assert.deepEqual(crops,[[160,45,80,45,0,0,80,45]]);
});

test('an oversized or missing sheet can fall back to another rendition at the peak', async () => {
  const {api, fetches, crops}=worker(page(),url => url.includes('_L1/')
    ? new Response('too large',{headers:{'content-type':'image/jpeg','content-length':'5000000'}})
    : new Response('ok',{headers:{'content-type':'image/jpeg'}}));
  assert.equal((await api.get(id)).timestamp,20);
  assert.ok(fetches.length <= 5);
  assert.equal(new Set(fetches).size,fetches.length);
  assert.deepEqual(crops,[[160,0,80,45,0,0,80,45]]);
});

test('a CDN placeholder or failed automatic still leaves the original cover in place', async () => {
  const p=page();
  delete p.player.storyboards;
  for (const fetchImage of [undefined, () => new Response('not found', {status:404})]) {
    const {api,fetches,crops}=worker(p,fetchImage,[120,90]);
    assert.equal(await api.get(id),null);
    assert.equal(await api.get(id),null);
    assert.deepEqual(crops,[]);
    assert.deepEqual(fetches,[watch,'https://i.ytimg.com/vi/'+id+'/mq2.jpg','https://i.ytimg.com/vi/'+id+'/hq2.jpg']);
  }
});

function frameTime(url, [x, y, width, height]) {
  const sheet = Number(/\/M(\d+)\.jpg/.exec(url)[1]);
  return (sheet * 6 + y/height * 3 + x/width) * (width === 160 ? 2 : 1);
}

test('a dark intro logo at the early replay peak gives way to a readable neighbouring scene', async () => {
  const input = page();
  input.list.markers = [bin(1000,2000,1)];
  input.list.markersDecoration = {timedMarkerDecorations:[{decorationTimeMillis:2000}]};
  const {api, fetches, crops, samples, decodes} = worker(input, undefined, [480,180], (url,tile,x,y) => {
    const time = frameTime(url, tile);
    if (time === 4) return darkScene(url,tile,x,y);
    return time === 2 ? logo(url,tile,x,y) : black();
  });
  const frame = await api.get(id);
  assert.equal(frame.anchorTimestamp,2);
  assert.equal(frame.timestamp,4);
  assert.equal(frame.kind,'peak');
  assert.equal(decodes.length,1);
  assert.equal(fetches.length,2);
  assert.deepEqual(crops,[[320,0,160,90,0,0,160,90]]);
  assert.ok(samples.length >= 3 && samples.length <= 7);
});

test('a flat midpoint at a sheet boundary can select a clear shot from the preceding sheet', async () => {
  const input = page();
  input.list.markers = [];
  const {api, crops, decodes} = worker(input, undefined, [480,180], (url,tile,x,y) => {
    return frameTime(url,tile) === 22 ? scene(url,tile,x,y) : [239,239,239];
  });
  const frame = await api.get(id);
  assert.equal(frame.kind,'middle');
  assert.equal(frame.anchorTimestamp,24);
  assert.equal(frame.timestamp,22);
  assert.deepEqual(crops,[[320,90,160,90,0,0,160,90]]);
  assert.equal(decodes.length,2);
  assert.equal(new Set(decodes).size,decodes.length);
});

test('a sparse 30-second storyboard can replace a black target with its immediate neighbour', async () => {
  const p = page();
  p.player.videoDetails.lengthSeconds = 1800;
  p.player.storyboards.playerStoryboardSpecRenderer.spec = board + '|160#90#60#3#2#30000#M$M#rs$high';
  p.list.markers = [bin(599000,2000,1)];
  p.list.markersDecoration = {timedMarkerDecorations:[{decorationTimeMillis:600000}]};
  const {api, samples, decodes} = worker(p, undefined, [480,180], (url,tile,x,y) => {
    const sheet = Number(/\/M(\d+)\.jpg/.exec(url)[1]);
    const [left, top, width, height] = tile;
    const index = sheet * 6 + top/height * 3 + left/width;
    return index === 21 ? scene(url,tile,x,y) : black();
  });
  const result = await api.get(id);
  assert.equal(result.kind,'peak');
  assert.equal(result.anchorTimestamp,600);
  assert.equal(result.timestamp,630);
  assert.equal(samples.length,3);
  assert.equal(decodes.length,1);
});

test('a sparse logo loses to distributed scene detail and blank shots never become displayed fallback frames', async () => {
  for (const usableStill of [true,false]) {
    const {api, fetches, samples} = worker(page(), undefined, [480,180], (url,tile,x,y) => {
      if (usableStill && url.endsWith('/mq2.jpg')) return scene(url,tile,x,y);
      return logo(url,tile,x,y);
    });
    const frame = await api.get(id);
    if (usableStill) {
      assert.equal(frame.kind,'still');
      assert.equal(frame.timestamp,null);
    } else assert.equal(frame,null);
    assert.ok(fetches.filter(url => url.includes('/sb/')).length <= 4);
    assert.ok(samples.length <= 16);
    assert.equal(new Set(fetches).size,fetches.length);
  }
});

test('a wide card skips a small storyboard, obtains an SD still, and keeps each displayed raster addressable', async () => {
  const p = page();
  p.player.storyboards.playerStoryboardSpecRenderer.spec = board + '|320#180#24#3#2#2000#M$M#rs$low';
  const sizes = url => url.includes('/sb/') ? [960,360] : [640,480];
  const pixels = (url,tile,x,y) => {
    if (url.endsWith('sd2.jpg') && tile[1] === 0 && (y < 4 || y >= 28)) return black();
    return scene(url,tile,x,y);
  };
  const {api,fetches,crops} = worker(p, undefined, sizes, pixels, c => new Uint8Array([0xff,0xd8,c.width / 16,0xff,0xd9]));
  const small = await api.get(id,315);
  const [wide,sameTier] = await Promise.all([api.get(id,569), api.get(id,620)]);
  assert.equal(small.kind,'peak');
  assert.deepEqual([small.width,small.height],[320,180]);
  assert.equal(wide.kind,'still');
  assert.equal(wide.timestamp,null);
  assert.deepEqual([wide.width,wide.height],[640,360]);
  assert.deepEqual(crops.at(-1),[0,60,640,360,0,0,640,360]);
  assert.equal(wide,sameTier);
  assert.notEqual(wide.key,small.key);
  assert.equal(api.peek(id,317),small);
  assert.equal(api.peek(id,569),wide);
  assert.equal(api.peek(id,1140),null);
  assert.equal(api.getByKey(id,small.key),small);
  assert.equal(api.getByKey(id,wide.key),wide);
  assert.equal(api.getByKey('otherclip01',wide.key),null);
  assert.equal(fetches.filter(url => url.includes('/sb/')).length,1);
  assert.equal(fetches.filter(url => url.endsWith('/sd2.jpg')).length,1);
});

test('a high-density card uses a genuine HD still and never enlarges a CDN placeholder or undersized image', async () => {
  for (const [width,height] of [[1280,720],[640,360],[1280,160],[120,90]]) {
    const {api,fetches} = worker(page(), undefined, [width,height]);
    const frame = await api.get(id,569 * 2);
    if (width === 1280 && height === 720) {
      assert.equal(frame.kind,'still');
      assert.deepEqual([frame.width,frame.height],[1280,720]);
    } else assert.equal(frame,null);
    assert.deepEqual(fetches,[watch,'https://i.ytimg.com/vi/'+id+'/maxres2.jpg']);
  }
});

test('a sufficiently large storyboard keeps its peak; a real 4:3 still retains content in its top and bottom bands', async () => {
  const p = page();
  p.player.storyboards.playerStoryboardSpecRenderer.spec = board + '|640#360#24#3#2#2000#M$M#rs$large';
  const boardTest = worker(p, undefined, [1920,720]);
  const peak = await boardTest.api.get(id,569);
  assert.deepEqual([peak.width,peak.height,peak.kind,peak.timestamp],[640,360,'peak',20]);
  assert.ok(boardTest.fetches.every(url => !url.includes('/vi/')));

  const fallback = worker(page(), undefined, url => url.endsWith('/sd2.jpg') ? [120,90] : [1280,960]);
  const result = await fallback.api.get(id,569);
  assert.deepEqual([result.width,result.height,result.kind],[640,480,'still']);
  assert.deepEqual(fallback.crops.at(-1),[0,0,1280,960,0,0,640,480]);
  assert.deepEqual(fallback.fetches,[watch,'https://i.ytimg.com/vi/'+id+'/sd2.jpg','https://i.ytimg.com/vi/'+id+'/maxres2.jpg']);
});
