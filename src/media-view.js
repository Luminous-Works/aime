// What media looks like on the page: a letter as its sender laid it out, with its
// pictures, and pictures and sound in AIME Chat. Joined in by src/console.js.
//
// A letter's HTML is a stranger's. It is shown in a frame that may run no script,
// with everything active taken out, and nothing is fetched from the web until the
// person asks: a fetched picture tells its sender who opened the letter, and when.

export const MEDIA_BUTTON = '<button class="wbtn" id="medbtn" title="Send a picture or a sound">📎 Media</button><input type="file" id="medfile" multiple hidden accept="image/png,image/jpeg,image/gif,image/webp,audio/*">';

export const MEDIA_CSS = String.raw`
/* ---- media (src/media-view.js) ---- */
.mailframe{display:block;width:100%;min-height:120px;border:0;border-radius:10px;background:#fff;margin-top:12px}
.picbar{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:center;margin-top:12px;padding:10px 14px;border:1px solid var(--line);border-radius:10px;color:var(--text);font-size:16px}.picbar span{flex:1 1 200px}.picbar .btn{font-size:14px;padding:7px 14px}
.pics{display:flex;flex-wrap:wrap;gap:12px;margin-top:14px}.pics img{max-width:100%;max-height:420px;border-radius:10px;display:block}
.chatpic{display:block;margin:6px 0}.chatpic img{max-width:min(420px,100%);max-height:340px;border-radius:10px;display:block;cursor:zoom-in}.chataud{display:block;margin:6px 0}.chataud audio{display:block;width:min(420px,100%);margin-top:4px}
.log.drophere{outline:3px dashed var(--gold);outline-offset:-6px}
#bigpic{position:fixed;inset:0;z-index:99;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.82);cursor:zoom-out}#bigpic img{max-width:94vw;max-height:94vh;border-radius:8px}
nav .badge:not(.zero){background:#8a1c12!important;color:#fff!important}
`;

export const MEDIA_SCRIPT = String.raw`
/* ---- a letter as it was laid out (src/media-view.js) ---- */
function showLetter(rd,m){
  var old=rd.querySelector('.body');
  (m.pictures||[]).length&&function(){var d=document.createElement('div');d.className='pics';m.pictures.forEach(function(p){if(!/^data:image\/(png|jpe?g|gif|webp);base64,/.test(p.url))return;var i=document.createElement('img');i.src=p.url;i.alt=p.name||'Picture';i.title=p.name||'';i.style.cursor='zoom-in';i.onclick=function(){bigPic(p.url)};d.appendChild(i)});old.after(d)}();
  if(!m.html||!/<[a-z]/i.test(m.html)) return;
  var doc=new DOMParser().parseFromString(m.html,'text/html'),far=0;
  Array.prototype.forEach.call(doc.querySelectorAll('script,meta,link,base,iframe,frame,object,embed,form,svg,video,audio'),function(e){if(e.tagName==='FORM'){while(e.firstChild)e.parentNode.insertBefore(e.firstChild,e)}e.remove()});
  Array.prototype.forEach.call(doc.querySelectorAll('*'),function(e){Array.prototype.slice.call(e.attributes).forEach(function(a){if(/^on/i.test(a.name)||/^\s*(javascript|vbscript):/i.test(a.value))e.removeAttribute(a.name)})});
  Array.prototype.forEach.call(doc.querySelectorAll('img'),function(i){if(/^https?:/i.test(i.getAttribute('src')||''))far++});
  if(/url\(\s*['"]?https?:/i.test(m.html)||/background=["']?https?:/i.test(m.html)) far++;
  var f=document.createElement('iframe'),bar=null;f.className='mailframe';f.title='The letter';f.setAttribute('sandbox','allow-same-origin');
  var draw=function(pics){
    var csp="default-src 'none'; style-src 'unsafe-inline'; img-src data:"+(pics?' https: http:':'')+"; font-src 'none'";
    f.srcdoc='<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="'+csp+'"><meta name="referrer" content="no-referrer"><style>html,body{margin:0;background:#fff;color:#1a1a1a;font:16px/1.5 Twemoji Country Flags,"Segoe UI",system-ui,sans-serif;overflow-wrap:anywhere}body{padding:14px}img{max-width:100%;height:auto}table{max-width:100%}</style>'+Array.prototype.map.call(doc.querySelectorAll('head style'),function(s){return s.outerHTML}).join('')+'</head>'+doc.body.outerHTML+'</html>';
  };
  f.onload=function(){
    var d=f.contentDocument;if(!d||!d.body) return;
    var size=function(){f.style.height=Math.min(20000,Math.max(120,d.documentElement.scrollHeight))+'px'};size();
    Array.prototype.forEach.call(d.images,function(i){i.addEventListener('load',size);i.addEventListener('error',size)});
    if(window.ResizeObserver) new ResizeObserver(size).observe(d.body);
    // A link opens in the person's own browser, never in here.
    d.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(!a) return;e.preventDefault();var u=a.getAttribute('href');if(/^https?:/i.test(u)) openWeb(u);else if(/^mailto:/i.test(u)) writeMail(rd,inbAccount(inb),u.slice(7).split('?')[0],'','')});
  };
  var always=stored('aimePictures','ask')==='always';
  if(far&&!always){
    bar=document.createElement('div');bar.className='picbar';bar.innerHTML='<span>Pictures from the web are off. Loading them tells the sender you opened this.</span><button type="button" class="btn">Show pictures</button><button type="button" class="btn ghost">Always show</button>';
    var b=bar.querySelectorAll('button');b[0].onclick=function(){draw(true);bar.remove()};b[1].onclick=function(){store('aimePictures','always');draw(true);bar.remove()};old.before(bar);
  }
  draw(always);old.replaceWith(f);
}

/* ---- pictures and sound in the room ---- */
function bigPic(u){var d=document.createElement('div');d.id='bigpic';var i=document.createElement('img');i.src=u;i.alt='';d.appendChild(i);var shut=function(){d.remove();document.removeEventListener('keydown',k)},k=function(e){if(e.key==='Escape')shut()};d.onclick=shut;document.addEventListener('keydown',k);document.body.appendChild(d)}
function mediaLine(body){
  var m=/^\[\[media (\d+) (image|audio) ([^\[\]]+)\]\]$/.exec(body);if(!m) return '';
  var u='/api/chat/media/'+m[1];
  return m[2]==='image'?'<span class="chatpic"><img loading="lazy" src="'+u+'" alt="'+esc(m[3])+'" title="'+esc(m[3])+'" data-big="'+u+'"></span>':'<span class="chataud">'+esc(m[3])+'<audio controls preload="none" src="'+u+'"></audio></span>';
}
// A phone photo is far bigger than the room needs. Smaller first, then sent.
function slim(file){
  if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size<900000) return Promise.resolve(file);
  return createImageBitmap(file).then(function(b){var k=Math.min(1,2000/Math.max(b.width,b.height)),c=document.createElement('canvas');c.width=Math.round(b.width*k);c.height=Math.round(b.height*k);c.getContext('2d').drawImage(b,0,0,c.width,c.height);return new Promise(function(ok){c.toBlob(function(x){ok(x&&x.size<file.size?x:file)},file.type==='png'?'image/png':'image/jpeg',.88)})}).catch(function(){return file});
}
function sendMedia(files){
  Array.prototype.slice.call(files,0,10).reduce(function(p,file){return p.then(function(){
    $('cstat').textContent='Sending '+file.name+'...';
    return slim(file).then(function(b){return fetch('/api/chat/media?name='+encodeURIComponent(file.name),{method:'POST',credentials:'same-origin',headers:{'content-type':b.type||file.type||'application/octet-stream'},body:b})}).then(function(r){return r.json().catch(function(){return {}})}).then(function(r){if(!r.ok) throw new Error(r.error||'It did not go through.')});
  })},Promise.resolve()).then(function(){$('cstat').textContent='';pollChat()}).catch(function(e){$('cstat').textContent=e.message;toast('Not sent',e.message)});
}
$('medbtn').onclick=function(){$('medfile').click()};$('medfile').onchange=function(){if(this.files.length)sendMedia(this.files);this.value=''};
$('msg').addEventListener('paste',function(e){var f=e.clipboardData&&e.clipboardData.files;if(f&&f.length){e.preventDefault();sendMedia(f)}});
(function(){var v=document.getElementById('v-chat'),l=$('log');v.addEventListener('dragover',function(e){e.preventDefault();l.classList.add('drophere')});v.addEventListener('dragleave',function(e){if(!v.contains(e.relatedTarget))l.classList.remove('drophere')});v.addEventListener('drop',function(e){e.preventDefault();l.classList.remove('drophere');if(e.dataTransfer.files.length)sendMedia(e.dataTransfer.files)});l.addEventListener('click',function(e){if(e.target.dataset&&e.target.dataset.big)bigPic(e.target.dataset.big)});
l.addEventListener('load',function(e){if(e.target.tagName==='IMG'&&l.scrollTop+l.clientHeight>=l.scrollHeight-420)l.scrollTop=l.scrollHeight},true)})();
`;
