/* The dice toy: Diablo's random number generator, the same seed twice, one of the two with a single extra roll
   before the fight. Every swing rolls to hit and for damage from the stream; the fight is simplified, the stream
   is the game's. */
(function () {
  "use strict";
  var root = document.getElementById("dicetoy");
  if (!root) return;
  // The site's translation helper where the page has it (`bdT`), else the English.
  var fill = function (s, v) { return v ? s.replace(/\{(\w+)\}/g, function (m, k) { return v[k] != null ? v[k] : m; }) : s; };
  var bdT = window.bdT || fill;
  var SEED = 1996;
  var LIFE = 12;      // the skeleton's life
  var TO_HIT = 70;    // in a hundred
  var MAX_SWINGS = 10;

  // Diablo's generator: one 32-bit number, stepped by the same formula on every roll.
  function Stream(seed) { this.seed = seed | 0; }
  Stream.prototype.next = function () {
    this.seed = (Math.imul(this.seed, 0x015A4E35) + 1) | 0;
    return Math.abs(this.seed);
  };
  // A roll from 0 to v - 1, as the game makes it for small ranges.
  Stream.prototype.roll = function (v) { return (this.next() >> 16) % v; };

  function Side(extraRoll) {
    this.stream = new Stream(SEED);
    // The one extra roll: a sword swing in the air picks which of its two sounds to play.
    if (extraRoll) this.stream.roll(2);
    this.life = LIFE;
  }
  // One swing: a roll to hit, and a roll for the damage if it does.
  Side.prototype.swing = function () {
    if (this.life <= 0) return { kind: "over", text: "" };
    if (this.stream.roll(100) >= TO_HIT) return { kind: "miss", text: bdT("miss") };
    var dmg = 2 + this.stream.roll(5);
    this.life = Math.max(0, this.life - dmg);
    if (this.life === 0) return { kind: "dies", text: bdT("hit {d}, it dies", { d: dmg }) };
    return { kind: "hit", text: bdT("hit {d}, {l} life left", { d: dmg, l: this.life }) };
  };

  var body = root.querySelector("tbody");
  var btn = root.querySelector(".kill");
  var sides = {};
  var swings = 0;

  function reset() {
    sides.orig = new Side(false);
    sides.extra = new Side(true);
    swings = 0;
    body.textContent = "";
    paint();
  }
  function done() { return swings >= MAX_SWINGS || (sides.orig.life <= 0 && sides.extra.life <= 0); }
  function paint() { btn.disabled = done(); }
  function cell(r, differs) {
    var td = document.createElement("td");
    td.className = r.kind + (differs ? " differs" : "");
    td.textContent = r.text;
    return td;
  }
  function swing() {
    if (done()) return;
    swings++;
    var a = sides.orig.swing(), b = sides.extra.swing();
    var tr = document.createElement("tr");
    var th = document.createElement("th"); th.scope = "row"; th.textContent = bdT("Swing {n}", { n: swings });
    tr.append(th, cell(a, false), cell(b, a.text !== b.text));
    body.appendChild(tr);
    paint();
  }
  btn.addEventListener("click", swing);
  root.querySelector(".again").addEventListener("click", reset);
  // A few swings already made, so the two sides disagree before anyone clicks.
  reset();
  swing();
  swing();
  swing();
})();
