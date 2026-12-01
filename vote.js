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
