/* Two things the page's pictures need before devlog.js loads any video.
   The cap: a figure marked .cap2 is never drawn larger than twice its picture's pixels (--w) in device pixels.
   The narrow version: on a narrow screen a video with data-src-narrow plays that file instead (two games stacked
   rather than side by side), with its poster, size and description. */
(function () {
  "use strict";
  if (window.matchMedia && matchMedia("(max-width: 700px)").matches) {
    document.querySelectorAll("video[data-src-narrow]").forEach(function (v) {
      v.dataset.src = v.dataset.srcNarrow;
      if (v.dataset.posterNarrow) v.poster = v.dataset.posterNarrow;
      if (v.dataset.labelNarrow) v.setAttribute("aria-label", v.dataset.labelNarrow);
      var f = v.closest(".frame");
      if (v.dataset.sizeNarrow) {
        var s = v.dataset.sizeNarrow.split("x");
        v.width = +s[0]; v.height = +s[1];
        if (f) f.style.setProperty("--w", s[0]);
      }
      if (f) f.classList.add("narrow");
    });
  }
  function capAll() {
    var dpr = window.devicePixelRatio || 1;
    document.querySelectorAll(".cap2").forEach(function (el) {
      var w = +el.style.getPropertyValue("--w");
      if (w) el.style.maxWidth = (w * 2 / dpr) + "px";
    });
  }
  capAll();
  window.addEventListener("resize", capAll);
})();
