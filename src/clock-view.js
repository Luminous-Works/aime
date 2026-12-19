// The clock popover: click the time in the header and a liquid-glass card opens with the
// time, the date, the temperature (only if turned on in Settings > Appearance) and a month
// calendar. Days with a reminder light up in the skin's accent colour. Joined into the
// console page by src/console.js. CLOCK_SCRIPT is plain browser JavaScript and uses the
// page's own helpers (api, esc) and the REM list that src/alerts-view.js keeps.

export const CLOCK_SETTING = '<label style="margin-top:14px">Clock</label><div class="seg" id="tempSeg"><button data-w="off">No temperature</button><button data-w="c">°C</button><button data-w="f">°F</button></div><p class="lead" style="margin-top:6px">Click the time in the header for the calendar. Temperature asks for your location once and only uses it to fetch the weather.</p>';

export const CLOCK_CSS = String.raw`
/* ---- clock popover (src/clock-view.js) ---- */
#clock{cursor:pointer;border-radius:8px;padding:2px 6px;transition:background .15s}
#clock:hover{background:var(--greend)}
.glasscal{position:fixed;z-index:9000;width:340px;padding:22px 22px 18px;border-radius:28px;color:var(--text);
  background:linear-gradient(160deg,rgba(255,255,255,.34),rgba(255,255,255,.10));
  border:1px solid rgba(255,255,255,.55);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.75),inset 0 -1px 0 rgba(255,255,255,.18),0 24px 60px rgba(0,0,0,.28),0 2px 8px rgba(0,0,0,.12);
  -webkit-backdrop-filter:blur(26px) saturate(180%);backdrop-filter:blur(26px) saturate(180%);
  opacity:0;transform:translateY(-6px) scale(.98);transition:opacity .18s,transform .18s;pointer-events:none}
html[data-theme=dark] .glasscal,html.dark .glasscal{background:linear-gradient(160deg,rgba(255,255,255,.16),rgba(255,255,255,.04));border-color:rgba(255,255,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.28),0 24px 60px rgba(0,0,0,.5)}
.glasscal.on{opacity:1;transform:none;pointer-events:auto}
.glasscal .gt{font:700 54px/1 var(--head);letter-spacing:.01em;text-align:center;text-shadow:0 1px 0 rgba(255,255,255,.25)}
.glasscal .gt small{font-size:22px;opacity:.6;margin-left:4px}
.glasscal .gd{text-align:center;font:600 16px var(--body);margin-top:6px;opacity:.85}
.glasscal .gw{display:flex;align-items:center;justify-content:center;gap:8px;margin-top:8px;font:600 20px var(--body)}
.glasscal .gw[hidden]{display:none}
.glasscal .gw i{font-style:normal;font-size:26px;filter:drop-shadow(0 2px 4px rgba(0,0,0,.2))}
.glasscal .gw span{opacity:.75;font-size:15px;font-weight:500}
.glasscal .gm{display:flex;align-items:center;justify-content:space-between;margin:16px 2px 8px}
.glasscal .gm b{font:700 17px var(--head);letter-spacing:.04em}
.glasscal .gm button{all:unset;cursor:pointer;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-size:16px;background:rgba(255,255,255,.22);border:1px solid rgba(255,255,255,.4)}
.glasscal .gm button:hover{background:rgba(255,255,255,.4)}
.glasscal .gg{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;text-align:center}
.glasscal .gg .h{font:700 11px var(--mono);letter-spacing:.08em;opacity:.55;padding:4px 0}
.glasscal .gg button{all:unset;cursor:default;height:36px;border-radius:12px;display:grid;place-items:center;font:600 15px var(--body);position:relative}
.glasscal .gg button.out{opacity:.3}
.glasscal .gg button.today{box-shadow:inset 0 0 0 2px var(--green)}
.glasscal .gg button.has{cursor:pointer;background:var(--green);color:var(--ink,#fff);box-shadow:inset 0 1px 0 rgba(255,255,255,.45),0 4px 12px rgba(0,0,0,.18)}
.glasscal .gg button.has.today{box-shadow:inset 0 0 0 2px rgba(255,255,255,.9),0 4px 12px rgba(0,0,0,.18)}
.glasscal .gg button.pick{outline:2px solid var(--text);outline-offset:1px}
.glasscal .gl{margin-top:12px;max-height:120px;overflow:auto;font:15px/1.4 var(--body)}
.glasscal .gl div{padding:7px 10px;border-radius:12px;background:rgba(255,255,255,.22);border:1px solid rgba(255,255,255,.35);margin-top:6px}
.glasscal .gl div b{font-weight:700;margin-right:6px}
.glasscal .gl .none{opacity:.6;background:none;border:none;padding:4px 2px}
.remPick{z-index:9500}
.remPick input,.remPick select{font:600 17px var(--body);color:var(--text);background:rgba(255,255,255,.35);border:1px solid rgba(255,255,255,.55);border-radius:12px;padding:8px 10px}
.remPick input{width:100%;box-sizing:border-box}
.remPick .pt{display:flex;align-items:center;gap:6px;margin-top:10px}.remPick .pt select{flex:1}.remPick .pt b{font-size:20px}
.remPick .pb{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
`;

export const CLOCK_SCRIPT = String.raw`
/* ---- clock popover (src/clock-view.js) ---- */
(function(){
  var cal=null, shown=new Date(), picked=null, wx=null, wxAt=0;
  function unit(){try{return localStorage.getItem('aimeTemp')||'off'}catch(e){return 'off'}}
  function setUnit(u){try{localStorage.setItem('aimeTemp',u)}catch(e){} wx=null;paintSeg();if(cal&&cal.classList.contains('on')) paint()}
  function paintSeg(){var s=document.getElementById('tempSeg');if(!s) return;[].forEach.call(s.querySelectorAll('button'),function(b){b.classList.toggle('on',b.dataset.w===unit())})}
  function key(d){return d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate()}
  function rems(){return (typeof REM!=='undefined'&&REM)||[]}
  function byDay(){var m={};rems().forEach(function(r){var t=Date.parse(r.due_at);if(!isFinite(t)) return;var k=key(new Date(t));(m[k]=m[k]||[]).push(r)});return m}
  var WX={0:['☀️','Clear'],1:['🌤️','Mostly clear'],2:['⛅','Partly cloudy'],3:['☁️','Cloudy'],45:['🌫️','Fog'],48:['🌫️','Fog'],51:['🌦️','Drizzle'],53:['🌦️','Drizzle'],55:['🌦️','Drizzle'],61:['🌧️','Rain'],63:['🌧️','Rain'],65:['🌧️','Heavy rain'],71:['🌨️','Snow'],73:['🌨️','Snow'],75:['❄️','Heavy snow'],80:['🌦️','Showers'],81:['🌧️','Showers'],82:['⛈️','Downpour'],95:['⛈️','Thunder'],96:['⛈️','Thunder'],99:['⛈️','Thunder']};
  function weather(){
    var u=unit(), el=cal&&cal.querySelector('.gw'); if(!el) return;
    if(u==='off'){el.hidden=true;return}
    el.hidden=false;
    if(wx&&Date.now()-wxAt<15*60000){showWx(el,u);return}
    if(!navigator.geolocation){el.innerHTML='<span>Location is not available here</span>';return}
    el.innerHTML='<span>Getting the weather…</span>';
    navigator.geolocation.getCurrentPosition(function(p){
      var q='https://api.open-meteo.com/v1/forecast?latitude='+p.coords.latitude.toFixed(2)+'&longitude='+p.coords.longitude.toFixed(2)+'&current=temperature_2m,weather_code&temperature_unit='+(u==='f'?'fahrenheit':'celsius');
      fetch(q).then(function(r){return r.json()}).then(function(j){wx=j.current;wxAt=Date.now();showWx(el,u)}).catch(function(){el.innerHTML='<span>Weather is not reachable right now</span>'});
    },function(){el.innerHTML='<span>Allow location to see the temperature</span>'},{timeout:8000,maximumAge:3600000});
  }
  function showWx(el,u){if(!wx){el.hidden=true;return}var w=WX[wx.weather_code]||['🌡️',''];el.innerHTML='<i>'+w[0]+'</i>'+Math.round(wx.temperature_2m)+'°'+(u==='f'?'F':'C')+' <span>'+esc(w[1])+'</span>'}
  function paintTime(){if(!cal) return;var d=new Date(),h=d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
    cal.querySelector('.gt').innerHTML=esc(h)+'<small>'+String(d.getSeconds()).padStart(2,'0')+'</small>';
    cal.querySelector('.gd').textContent=d.toLocaleDateString([],{weekday:'long',day:'numeric',month:'long',year:'numeric'})}
  function paint(){
    paintTime();weather();
    var m=byDay(), y=shown.getFullYear(), mo=shown.getMonth(), first=new Date(y,mo,1), start=new Date(y,mo,1-first.getDay()), today=key(new Date());
    cal.querySelector('.gm b').textContent=first.toLocaleDateString([],{month:'long',year:'numeric'});
    var h=['S','M','T','W','T','F','S'].map(function(x){return '<span class="h">'+x+'</span>'}).join('');
    for(var i=0;i<42;i++){var d=new Date(start);d.setDate(start.getDate()+i);var k=key(d),n=m[k]?m[k].length:0;
      h+='<button data-k="'+k+'" class="'+(d.getMonth()!==mo?'out ':'')+(k===today?'today ':'')+(n?'has ':'')+(k===picked?'pick':'')+'"'+(n?' title="'+n+' reminder'+(n>1?'s':'')+'"':'')+'>'+d.getDate()+'</button>'}
    cal.querySelector('.gg').innerHTML=h;
    var l=cal.querySelector('.gl'), pk=picked||today, list=m[pk]||[];
    l.innerHTML=list.length?list.map(function(r){return '<div><b>'+esc(new Date(r.due_at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}))+'</b>'+esc(typeof remTitle==='function'?remTitle(r):(r.subject||'Reminder'))+'</div>'}).join(''):'<div class="none">'+(picked?'Nothing scheduled that day.':'Nothing scheduled today.')+'</div>';
  }
  function place(){var c=document.getElementById('clock').getBoundingClientRect(),w=340;cal.style.top=(c.bottom+12)+'px';cal.style.left=Math.max(12,Math.min(window.innerWidth-w-12,c.left+c.width/2-w/2))+'px'}
  function build(){
    cal=document.createElement('div');cal.className='glasscal';cal.setAttribute('role','dialog');cal.setAttribute('aria-label','Calendar');
    cal.innerHTML='<div class="gt"></div><div class="gd"></div><div class="gw" hidden></div><div class="gm"><button data-m="-1" aria-label="Previous month">‹</button><b></b><button data-m="1" aria-label="Next month">›</button></div><div class="gg"></div><div class="gl"></div>';
    document.body.appendChild(cal);
    cal.addEventListener('click',function(e){var b=e.target.closest('button');if(!b) return;e.stopPropagation();
      if(b.dataset.m){shown=new Date(shown.getFullYear(),shown.getMonth()+Number(b.dataset.m),1);paint()}
      else if(b.dataset.k&&b.classList.contains('has')){picked=b.dataset.k;paint()}});
    setInterval(function(){if(cal.classList.contains('on')) paintTime()},1000);
  }
  function open(){if(!cal) build();shown=new Date();picked=null;place();paint();cal.classList.add('on');if(typeof loadReminders==='function') loadReminders().then(function(){if(cal.classList.contains('on')) paint()})}
  function close(){if(cal) cal.classList.remove('on')}
  var ck=document.getElementById('clock');
  if(ck){ck.setAttribute('role','button');ck.setAttribute('tabindex','0');ck.setAttribute('title','Calendar');
    ck.addEventListener('click',function(e){e.stopPropagation();cal&&cal.classList.contains('on')?close():open()});
    ck.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();ck.click()}})}
  document.addEventListener('click',function(e){if(cal&&cal.classList.contains('on')&&!cal.contains(e.target)) close()});
  document.addEventListener('keydown',function(e){if(e.key==='Escape') close()});
  window.addEventListener('resize',function(){if(cal&&cal.classList.contains('on')) place()});
  var s=document.getElementById('tempSeg');if(s){s.addEventListener('click',function(e){var b=e.target.closest('button');if(b) setUnit(b.dataset.w)});paintSeg()}
})();
`;
