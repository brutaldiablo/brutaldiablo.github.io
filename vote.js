/* The vote box: the days left until the vote closes, the box gone once it has, and a count of the clicks. */
window.bdT=window.bdT||function(s,v){return v?s.replace(/\{(\w+)\}/g,function(m,k){return v[k]!=null?v[k]:m}):s};window.bdN=window.bdN||function(n,a,b,v){var o={n:n};for(var k in v)o[k]=v[k];return window.bdT(n===1?a:b,o)};
(function(){
  var v=document.getElementById('vote');if(!v)return;
  var ms=Date.parse(v.getAttribute('data-until'))-Date.now();
  if(!(ms>0)){v.hidden=true;return}
  var d=Math.floor(ms/864e5),l=v.querySelector('.voteleft');
  if(l){var s=d<1?bdT('Last day'):bdN(d,'{n} day left','{n} days left'),n=String(d),i=d<1?-1:s.indexOf(n);
    if(i<0){l.textContent=s}else{var b=document.createElement('b');b.textContent=n;l.textContent='';l.append(s.slice(0,i),b,s.slice(i+n.length))}
    l.hidden=false}
  var a=v.querySelector('.votebtn');
  if(a)a.addEventListener('click',function(){try{if(window.goatcounter&&window.goatcounter.count)window.goatcounter.count({path:'vote-click '+location.pathname,title:'Vote now',event:true})}catch(e){}});
})();

/* The Final round strip and the box's thank-you: a click on either vote link marks the visitor, who on coming back
   (or on any later page) is thanked and asked to share the vote instead. */
(function(){
  var KEY='bd-vote2-pressed',THX=3e5,st,v,thank=function(){};  /* the thank-you lasts five minutes after the click */
  function init(){st=document.getElementById('votestrip');v=document.getElementById('vote');if(st&&st.hasAttribute('data-on'))return;if(st)st.setAttribute('data-on','');
  function count(path,title){try{if(window.goatcounter&&window.goatcounter.count)window.goatcounter.count({path:path,title:title,event:true})}catch(e){}}
  function voted(){try{var t=+localStorage.getItem(KEY);return t>0&&Date.now()-t<THX}catch(e){return false}}
  function mark(){try{localStorage.setItem(KEY,String(Date.now()))}catch(e){}}
  var open=false;
  if(st){var ms=Date.parse(st.getAttribute('data-until'))-Date.now();
    if(ms>0){open=true;var d=Math.floor(ms/864e5),l=st.querySelector('.vs-left');
      l.textContent=' · '+(d<1?bdT('Last day'):bdN(d,'{n} day left','{n} days left'));st.hidden=false;
      /* one line on a phone: the days left go first if the line does not fit */
      var fit=function(){l.hidden=false;if(st.scrollWidth>st.clientWidth+1)l.hidden=true};fit();addEventListener('resize',fit);
      st.addEventListener('click',function(){if(st.classList.contains('thx')){count('vote-strip-share '+location.pathname,'Strip share');return}mark();count('vote-strip '+location.pathname,'Strip vote')})}}
  if(v&&!v.hidden){var b=v.querySelector('.votebtn:not(.voteshare)');if(b)b.addEventListener('click',mark);
    var sh=v.querySelector('.voteshare'),tx=v.querySelector('.votesharetext');
    if(sh)sh.addEventListener('click',function(e){var url=sh.href.replace(/how-to-vote\/.*$/,'vote/');count('vote-box-share '+location.pathname,'Box share');
      if(navigator.share){e.preventDefault();navigator.share({title:document.title,text:tx?tx.textContent.trim():'',url:url}).catch(function(){})}})}
  thank=function(){if(!voted())return;
    if(st&&open){st.classList.add('thx');st.querySelector('.vs-vote').hidden=true;st.querySelector('.vs-thx').hidden=false;
      var lp=location.pathname.match(/^\/(cs|de|es|pl|pt-br|ru|fr|it|hu)\//);st.href=(lp?'/'+lp[1]:'')+'/how-to-vote/#share';st.removeAttribute('target')}
    if(v&&!v.hidden&&!v.classList.contains('thx')){v.classList.add('thx');
      Array.prototype.forEach.call(v.querySelectorAll('.votetext>.votehead,.votetext>.votenote,.votebtn:not(.voteshare),.votehow'),function(e){e.hidden=true});
      v.querySelector('.votethx').hidden=false;v.querySelector('.voteshare').hidden=false}}
  thank()}
  init();
  /* the 404 page swaps in its language's body after load: set up the strip that arrives with it */
  if(window.MutationObserver)new MutationObserver(function(){var s=document.getElementById('votestrip');if(s&&!s.hasAttribute('data-on'))init()}).observe(document.body,{childList:true});
  document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible')thank()});
  window.addEventListener('pageshow',function(e){if(e.persisted)thank()});
})();
