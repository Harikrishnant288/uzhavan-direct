/* pure:start */
var BAND = 0.10;
var CROPS = [
  {id:'tomato',  name:'Tomato',      ta:'தக்காளி',        ref:22,  cat:'Vegetables', hue:8},
  {id:'onion',   name:'Onion',       ta:'வெங்காயம்',      ref:30,  cat:'Vegetables', hue:330},
  {id:'moringa', name:'Moringa',     ta:'முருங்கைக்காய்', ref:40,  cat:'Vegetables', hue:128},
  {id:'banana',  name:'Banana',      ta:'வாழைப்பழம்',     ref:42,  cat:'Fruit',      hue:46},
  {id:'ponni',   name:'Ponni rice',  ta:'அரிசி',          ref:48,  cat:'Grains',     hue:36},
  {id:'groundnut',name:'Groundnut',  ta:'நிலக்கடலை',      ref:85,  cat:'Grains',     hue:24},
  {id:'turmeric',name:'Turmeric',    ta:'மஞ்சள்',         ref:130, cat:'Spices',     hue:42}
];
function cropById(id){ for (var i=0;i<CROPS.length;i++){ if (CROPS[i].id===id) return CROPS[i]; } return null; }
function priceStatus(price, ref){
  var pct = (price - ref) / ref * 100;
  var min = ref * (1 - BAND), max = ref * (1 + BAND);
  return { pct: pct, min: min, max: max, inBand: price >= min - 1e-9 && price <= max + 1e-9 };
}
function chainCompare(ref, directPrice, marginPct, delivery){
  var chainTotal = ref * (1 + marginPct / 100);
  var markup = chainTotal - ref;
  var directTotal = directPrice + delivery;
  var scale = Math.max(chainTotal, directTotal);
  return {
    chainTotal: chainTotal, markup: markup, directTotal: directTotal,
    farmerGain: directPrice - ref,
    buyerSaving: chainTotal - directTotal,
    w: {
      farm: ref / scale * 100, mark: markup / scale * 100,
      direct: directPrice / scale * 100, deliv: delivery / scale * 100
    }
  };
}
function totalCost(qty, price){ return Math.round(qty * price * 100) / 100; }
/* pure:end */

(function(){
  var inr = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2});
  var inr0 = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0});
  function $(id){ return document.getElementById(id); }
  function h(tag, attrs, kids){
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs){
      if (k==='class') e.className = attrs[k]; else if (k==='text') e.textContent = attrs[k]; else e.setAttribute(k, attrs[k]);
    }
    (kids||[]).forEach(function(c){ if (c) e.appendChild(typeof c==='string' ? document.createTextNode(c) : c); });
    return e;
  }
  function iso(d){ return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
  function fmtDate(s){ var p = s.split('-'); var d = new Date(+p[0], +p[1]-1, +p[2]); return d.toLocaleDateString('en-IN',{day:'numeric',month:'short'}); }
  function say(id, text, bad){
    var box = $(id); box.textContent='';
    if (text) box.appendChild(h('div',{class:'msg'+(bad?' bad':''),text:text}));
  }

  function api(url, opts){
    opts = opts || {};
    if (opts.body && typeof opts.body !== 'string'){
      opts.body = JSON.stringify(opts.body);
      opts.headers = Object.assign({'Content-Type':'application/json'}, opts.headers || {});
    }
    return fetch(url, opts).then(function(res){
      return res.json().then(function(data){
        if (!res.ok) throw new Error(data.error || 'Request failed');
        return data;
      });
    });
  }

  /* ---------- state ---------- */
  var listings = [];
  var filter = 'All';
  var photoData = '';
  var user = null;
  var activeFarmer = '';

  /* ---------- price fixer ---------- */
  var fxCrop = $('fx-crop'), fxPrice = $('fx-price'), fxMargin = $('fx-margin'), fxDeliv = $('fx-deliv');
  CROPS.forEach(function(c){ fxCrop.appendChild(h('option',{value:c.id,text:c.name+' ('+c.ta+')'})); });
  function seg(cls, w){ var s = h('span',{class:cls}); s.style.width = Math.max(0,w)+'%'; return s; }
  function setBar(id, parts){ var b = $(id); b.textContent=''; parts.forEach(function(p){ b.appendChild(seg(p[0],p[1])); }); }
  function fxSetRange(){
    var c = cropById(fxCrop.value), st = priceStatus(c.ref, c.ref);
    fxPrice.min = st.min.toFixed(1); fxPrice.max = st.max.toFixed(1); fxPrice.step = 0.5;
    fxPrice.value = c.ref;
    $('fx-ref').textContent = inr.format(c.ref)+' per kg';
    fxUpdate();
  }
  function fxUpdate(){
    var c = cropById(fxCrop.value);
    var p = parseFloat(fxPrice.value), m = parseFloat(fxMargin.value), d = parseFloat(fxDeliv.value);
    var r = chainCompare(c.ref, p, m, d), st = priceStatus(p, c.ref);
    $('fx-price-out').textContent = inr.format(p)+' ('+(st.pct>=0?'+':'')+st.pct.toFixed(1)+'%)';
    $('fx-margin-out').textContent = '+'+m+'%';
    $('fx-deliv-out').textContent = inr.format(d);
    $('fx-chain-total').textContent = 'Buyer pays '+inr.format(r.chainTotal);
    $('fx-direct-total').textContent = 'Buyer pays '+inr.format(r.directTotal);
    setBar('fx-bar-chain', [['seg-farm',r.w.farm],['seg-mark',r.w.mark]]);
    setBar('fx-bar-direct',[['seg-direct',r.w.direct],['seg-deliv',r.w.deliv]]);
    var fg = r.farmerGain, bs = r.buyerSaving;
    var a = fg >= 0 ? 'The farmer earns '+inr.format(fg)+' more per kg' : 'The farmer accepts '+inr.format(-fg)+' less per kg';
    var b = bs >= 0 ? 'the buyer pays '+inr.format(bs)+' less.' : 'the buyer pays '+inr.format(-bs)+' more.';
    $('fx-verdict').textContent = a+' and '+b;
  }
  fxCrop.addEventListener('change', fxSetRange);
  [fxPrice,fxMargin,fxDeliv].forEach(function(e){ e.addEventListener('input', fxUpdate); });

  /* ---------- listings & search ---------- */
  var cats = ['All','Vegetables','Fruit','Grains','Spices','Export-ready'];
  function renderChips(){
    var box = $('chips'); box.textContent='';
    cats.forEach(function(c){
      var b = h('button',{class:'chip',type:'button','aria-pressed':String(c===filter),text:c});
      b.addEventListener('click', function(){ filter = c; renderChips(); loadListings(); });
      box.appendChild(b);
    });
  }

  function loadListings(){
    var q = $('search-q').value.trim();
    var dist = $('search-dist').value.trim();
    var sort = $('sort').value;
    var params = new URLSearchParams({sort:sort});
    if (q) params.set('q', q);
    if (dist) params.set('district', dist);
    if (filter === 'Export-ready') params.set('category', 'Export-ready');

    api('/api/listings?' + params.toString()).then(function(data){
      listings = data.listings.filter(function(l){
        if (filter === 'All' || filter === 'Export-ready') return true;
        var c = cropById(l.crop);
        return c && c.cat === filter;
      });
      renderCards();
      fillListingSelect();
    });
  }

  function renderCards(){
    var box = $('cards'); box.textContent='';
    if (!listings.length){
      box.appendChild(h('div',{class:'empty',text:'No matching crops found. Try clearing your search or filter.'}));
      return;
    }
    listings.forEach(function(l){
      var c = cropById(l.crop) || {name:l.crop, ta:'', ref:l.price, hue:120};
      var st = priceStatus(l.price, c.ref);
      var pic = h('div',{class:'pic'});
      pic.style.setProperty('--h', c.hue);
      if (l.photo){ var im = h('img',{alt:c.name+' from '+l.farmer,loading:'lazy'}); im.src = l.photo; pic.appendChild(im); }
      var tags = h('div',{class:'tags'});
      if (l.ex) tags.appendChild(h('span',{class:'tag',text:'Example'}));
      if (l.exp) tags.appendChild(h('span',{class:'tag exp',text:'Export-ready'}));
      pic.appendChild(tags);
      pic.appendChild(h('span',{class:'tn',text:c.ta}));
      var vs = h('span',{class:'vs '+(st.pct>0?'up':'down'),text:(st.pct>=0?'+':'')+st.pct.toFixed(1)+'% vs market '+inr.format(c.ref)});
      var btn = h('button',{class:'btn sm',type:'button',text:'Request quote'});
      btn.addEventListener('click', function(){ pick(l.id, true); });

      var farmerBtn = h('button',{class:'farmer-link',type:'button',text:l.farmer});
      farmerBtn.addEventListener('click', function(){ openFarmerModal(l.farmer); });
      var ratingText = l.reviewCount > 0 ? ('★ '+l.avgRating+' ('+l.reviewCount+')') : 'No reviews';
      var who = h('div',{class:'who'},[
        farmerBtn,
        h('span',{text:', '+l.place}),
        h('span',{class:'rating-pill',text:ratingText})
      ]);

      var body = h('div',{class:'body'},[
        h('h3',{text:c.name+(l.variety?' · '+l.variety:'')}),
        who,
        h('div',{class:'price'},[h('span',{class:'p',text:inr.format(l.price)}),h('span',{class:'u',text:'per kg'})]),
        vs,
        h('div',{class:'facts'},[
          h('span',{class:'mono',text:l.qty.toLocaleString('en-IN')+' kg'}),
          h('span',{text:'Grade '+l.grade}),
          h('span',{text:'Harvested '+fmtDate(l.date)})
        ]),
        btn
      ]);
      box.appendChild(h('article',{class:'card'},[pic,body]));
    });
  }

  $('sort').addEventListener('change', loadListings);
  $('search-q').addEventListener('input', loadListings);
  $('search-dist').addEventListener('input', loadListings);

  /* ---------- farmer profile & ratings modal ---------- */
  var modal = $('farmer-modal');
  function openFarmerModal(farmerName){
    activeFarmer = farmerName;
    $('fm-name').textContent = farmerName;
    $('fm-summary').textContent = 'Loading profile...';
    $('fm-reviews').textContent = '';
    say('rev-msg', '');
    if (user && !$('rev-name').value) $('rev-name').value = user.name;
    if (modal.showModal) modal.showModal();
    api('/api/farmers/' + encodeURIComponent(farmerName)).then(function(data){
      $('fm-summary').textContent = data.reviewCount
        ? ('★ '+data.avgRating+' average from '+data.reviewCount+' review(s) · '+data.listings.length+' active listing(s)')
        : ('No reviews yet · '+data.listings.length+' active listing(s)');
      var ul = $('fm-reviews'); ul.textContent = '';
      if (!data.reviews.length){
        ul.appendChild(h('li',{class:'muted',text:'Be the first to review this farmer.'}));
      } else {
        data.reviews.forEach(function(r){
          ul.appendChild(h('li',null,[
            h('b',{text:r.reviewer_name+' · '+'★'.repeat(r.rating)}),
            h('p',{text:r.comment || 'No comment.'})
          ]));
        });
      }
    });
  }
  $('fm-close').addEventListener('click', function(){ modal.close(); });
  $('review-form').addEventListener('submit', function(e){
    e.preventDefault();
    var rname = $('rev-name').value.trim();
    var rating = parseInt($('rev-rating').value, 10);
    var comment = $('rev-comment').value.trim();
    if (!rname){ say('rev-msg', 'Enter your name.', true); return; }
    api('/api/reviews', {
      method:'POST',
      body:{farmerName:activeFarmer, reviewerName:rname, rating:rating, comment:comment}
    }).then(function(){
      $('rev-comment').value = '';
      say('rev-msg', 'Review saved!');
      openFarmerModal(activeFarmer);
      loadListings();
    }).catch(function(err){
      say('rev-msg', err.message, true);
    });
  });

  /* ---------- sell form ---------- */
  var sCrop = $('s-crop'), sPrice = $('s-price');
  CROPS.forEach(function(c){ sCrop.appendChild(h('option',{value:c.id,text:c.name+' ('+c.ta+')'})); });
  $('s-date').value = iso(new Date());
  function sHint(){
    var c = cropById(sCrop.value), st = priceStatus(c.ref, c.ref), el = $('s-hint');
    var v = parseFloat(sPrice.value);
    el.textContent = 'Allowed '+inr.format(st.min)+' to '+inr.format(st.max)+' (market '+inr.format(c.ref)+')';
    el.className = 'range-hint' + (!isNaN(v) && !priceStatus(v,c.ref).inBand ? ' bad' : '');
  }
  sCrop.addEventListener('change', function(){ sPrice.value=''; sHint(); });
  sPrice.addEventListener('input', sHint);
  $('s-photo').addEventListener('change', function(e){
    var f = e.target.files && e.target.files[0], pv = $('s-preview');
    photoData = ''; pv.style.display='none';
    if (!f) return;
    if (!/^image\//.test(f.type) || f.size > 4*1024*1024){
      say('s-msg','Choose an image file under 4 MB.',true); e.target.value=''; return;
    }
    var rd = new FileReader();
    rd.onload = function(){ photoData = rd.result; pv.src = photoData; pv.style.display='block'; };
    rd.readAsDataURL(f);
  });
  $('sell-form').addEventListener('submit', function(e){
    e.preventDefault();
    var c = cropById(sCrop.value);
    var name = $('s-name').value.trim(), place = $('s-place').value.trim();
    var qty = parseFloat($('s-qty').value), price = parseFloat(sPrice.value);
    if (!name || !place || !($('s-date').value) || !(qty>0) || isNaN(price)){
      say('s-msg','Fill in your name, place, quantity, rate and harvest date.',true); return;
    }
    var st = priceStatus(price, c.ref);
    if (!st.inBand){
      say('s-msg','Your rate is '+Math.abs(st.pct).toFixed(1)+'% '+(st.pct>0?'above':'below')+' the market price. Choose a rate between '+inr.format(st.min)+' and '+inr.format(st.max)+'.',true); return;
    }
    api('/api/listings', {
      method:'POST',
      body:{
        crop:c.id, variety:$('s-var').value.trim(), farmer:name, place:place,
        qty:qty, price:price, date:$('s-date').value, grade:$('s-grade').value,
        exp:$('s-export').checked, photo:photoData
      }
    }).then(function(data){
      say('s-msg','Published! Your listing is saved in the database.');
      e.target.reset(); $('s-date').value = iso(new Date()); $('s-preview').style.display='none'; photoData=''; sHint();
      loadListings();
      pick(data.listing.id, false);
    }).catch(function(err){
      say('s-msg', err.message, true);
    });
  });

  /* ---------- request form ---------- */
  var rList = $('r-listing');
  function fillListingSelect(keep){
    var cur = keep || rList.value;
    rList.textContent='';
    listings.forEach(function(l){
      var c = cropById(l.crop) || {name:l.crop};
      rList.appendChild(h('option',{value:String(l.id),text:c.name+' · '+l.farmer+' · '+inr.format(l.price)+'/kg'}));
    });
    if (cur) rList.value = String(cur);
    showPicked();
  }
  function current(){ var id = +rList.value; for (var i=0;i<listings.length;i++) if (listings[i].id===id) return listings[i]; return null; }
  function showPicked(){
    var l = current(), box = $('r-picked');
    if (!l){ box.textContent='Choose a listing to begin.'; return; }
    var c = cropById(l.crop) || {name:l.crop};
    box.textContent = c.name+' from '+l.farmer+', '+l.place+'. '+l.qty.toLocaleString('en-IN')+' kg at '+inr.format(l.price)+' per kg.';
  }
  function pick(id, scroll){
    rList.value = String(id); showPicked();
    if (scroll) $('request').scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto':'smooth'});
  }
  function loadRequests(){
    api('/api/requests').then(function(data){
      var box = $('reqs'); box.textContent = '';
      if (!data.requests.length){
        box.appendChild(h('li',{class:'muted',text:'No requests yet.'}));
        return;
      }
      data.requests.forEach(function(r){
        var c = cropById(r.crop) || {name:r.crop};
        box.appendChild(h('li',null,[
          h('b',{text:r.buyer_name+' ('+r.buyer_type+')'}),
          document.createTextNode(' asks for '+Number(r.qty).toLocaleString('en-IN')+' kg of '+c.name+' from '+r.farmer+', to '+r.where_to+'. Value: '+inr0.format(r.total_value)+'.')
        ]));
      });
    });
  }

  rList.addEventListener('change', showPicked);
  $('r-type').addEventListener('change', function(){
    var ab = this.value==='abroad';
    $('r-export').hidden = !ab;
    $('r-where-l').textContent = ab ? 'Destination country and port' : 'Delivery town';
  });
  $('req-form').addEventListener('submit', function(e){
    e.preventDefault();
    var l = current(), qty = parseFloat($('r-qty').value), name = $('r-name').value.trim(), where = $('r-where').value.trim();
    if (!l || !name || !where || !(qty>0)){ say('r-msg','Fill in your name, quantity and where it should go.',true); return; }
    api('/api/requests', {
      method:'POST',
      body:{
        listingId:l.id, buyerName:name, buyerType:$('r-type').selectedOptions[0].textContent,
        qty:qty, whereTo:where, note:$('r-note').value.trim()
      }
    }).then(function(){
      say('r-msg','Quote request sent and saved!');
      $('r-qty').value=''; $('r-note').value='';
      loadRequests();
    }).catch(function(err){
      say('r-msg', err.message, true);
    });
  });

  /* ---------- auth & role ---------- */
  var mode = 'login';
  function setMode(m){
    mode = m;
    var signup = m === 'signup';
    $('a-title').textContent = signup ? 'Create your account' : 'Log in';
    $('a-submit').textContent = signup ? 'Create account' : 'Log in';
    $('a-name-f').hidden = !signup;
    $('a-dist-f').hidden = !signup;
    $('a-switch-q').textContent = signup ? 'Already have an account?' : 'New here?';
    $('a-switch').textContent = signup ? 'Log in' : 'Create an account';
    $('a-pass').setAttribute('autocomplete', signup ? 'new-password' : 'current-password');
    say('a-msg', '');
  }
  function showScreen(which){
    $('gate-auth').hidden = which !== 'auth';
    $('gate-role').hidden = which !== 'role';
    $('app').hidden = which !== 'app';
    window.scrollTo(0, 0);
    var f = which === 'auth' ? $('a-title') : which === 'role' ? $('role-title') : null;
    if (f) f.focus({preventScroll:true});
  }
  function prefill(){
    if (!user) return;
    if (!$('s-name').value) $('s-name').value = user.name;
    if (user.district && !$('s-place').value) $('s-place').value = user.district;
    if (!$('r-name').value) $('r-name').value = user.name;
  }
  function enter(role){
    user.role = role;
    document.body.setAttribute('data-role', role);
    $('ub-name').textContent = user.name;
    $('ub-role').textContent = role === 'seller' ? 'Seller' : 'Buyer';
    prefill();
    showScreen('app');
    loadListings();
    loadRequests();
  }
  function chooseRole(){
    $('role-hello').textContent = user.name;
    document.body.removeAttribute('data-role');
    showScreen('role');
  }
  function logout(){
    api('/api/auth/logout', {method:'POST', body:{}}).finally(function(){
      user = null;
      document.body.removeAttribute('data-role');
      $('auth-form').reset(); setMode('login');
      showScreen('auth');
    });
  }

  $('a-switch').addEventListener('click', function(){ setMode(mode === 'login' ? 'signup' : 'login'); });
  $('auth-form').addEventListener('submit', function(e){
    e.preventDefault();
    var mobile = $('a-mobile').value.replace(/\s+/g,''), pw = $('a-pass').value;
    var name = $('a-name').value.trim(), dist = $('a-dist').value.trim();
    var endpoint = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
    api(endpoint, {method:'POST', body:{mobile:mobile, password:pw, name:name, district:dist}})
      .then(function(data){
        user = data.user;
        chooseRole();
      })
      .catch(function(err){
        say('a-msg', err.message, true);
      });
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-pick]'), function(b){
    b.addEventListener('click', function(){
      var role = b.getAttribute('data-pick');
      api('/api/auth/role', {method:'POST', body:{role:role}}).then(function(data){
        user = data.user;
        enter(role);
      });
    });
  });
  $('role-logout').addEventListener('click', logout);
  $('ub-logout').addEventListener('click', logout);
  $('ub-switch').addEventListener('click', chooseRole);

  /* ---------- init ---------- */
  fxSetRange(); renderChips(); sHint();
  api('/api/auth/me').then(function(data){
    if (data.user){
      user = data.user;
      if (user.role === 'seller' || user.role === 'buyer') enter(user.role);
      else chooseRole();
    } else {
      showScreen('auth');
    }
  }).catch(function(){ showScreen('auth'); });
})();
